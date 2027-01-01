// Job profit: what each booking earned after its costs. What comes in and what is spent is told by the other plugins; this
// one adds what a day of our own gear costs, keeps every result for the lists and reports, and says when one is too low.
import type { HookContext, Plugin, ResultRow } from '../../lib/plugin-api.ts';
import { nullable, S } from '../../lib/api-kit.ts';
import { centsBox, idBox, textBox, wholeBox, withPageApi, yesBox } from '../../lib/page-api.ts';
import { figures, reports } from './figures.ts';
import { homeWidgets } from './home.ts';
import { bookingNotice, gearPart, pages } from './pages.ts';
import { countDue, fresh } from './results.ts';
import { bookingSums, costChanging, EXTRA, FIELD, HOME, ID, keepCosts, LABEL, migrations, RATE, RES, SEE } from './store.ts';
import { marks } from '../kit.ts';

const CENTS = { type: 'integer', description: 'Whole cents, before tax.' };
const MAYBE = { type: 'integer', nullable: true, description: 'Whole cents, before tax. Null while it isn’t known.' };
const COUNTED = { type: 'integer', nullable: true, description: 'Whole cents, before tax, when it was last counted. Null for one that wasn’t counted yet.' };
const SUMS = {
	type: 'array', items: {
		type: 'object', properties: {
			from: { type: 'string', description: 'The plugin that says so.' }, label: S.str, cents: CENTS,
			stage: { type: 'string', enum: ['planned', 'agreed', 'final'] },
			missing: { type: 'boolean', description: 'Nobody can say yet how much.' }
		},
		required: ['from', 'label', 'cents', 'stage', 'missing']
	}
};
const row = (r: ResultRow) => ({ from: r.from, label: r.label, cents: r.cents, stage: r.stage, missing: r.missing });
/** Every booking that isn't a draft, with what the minute job kept of it. */
const BOOKINGS = `(SELECT b.id, b.status, b.borrower_id, CASE WHEN b.status = 'returned' THEN r.over_at END AS over_at, r.agreed_cents, r.invoiced_cents, r.collected_cents FROM bookings b LEFT JOIN ${RES} r ON r.booking_id = b.id WHERE b.status <> 'draft')`;

async function sums(ctx: HookContext, rows: Array<Record<string, unknown> & { id: number }>): Promise<void> {
	// What the minute job kept is read again, once whatever changed is counted.
	await fresh(ctx);
	const kept = new Map((rows.length
		? await ctx.db.all<{ booking_id: number; agreed_cents: number; invoiced_cents: number; collected_cents: number }>(
				`SELECT booking_id, agreed_cents, invoiced_cents, collected_cents FROM ${RES} WHERE booking_id IN (${marks(rows.length)})`, ...rows.map((r) => r.id)
			)
		: []).map(({ booking_id, ...k }) => [Number(booking_id), Object.fromEntries(Object.entries(k).map(([key, v]) => [key, Number(v)]))]));
	const by = new Map(((await ctx.core.bookingResults?.(rows.map((r) => r.id))) ?? []).map((r) => [r.bookingId, r]));
	for (const r of rows) {
		const x = by.get(r.id);
		Object.assign(r, kept.get(r.id) ?? {}, {
			stage: x?.stage ?? 'planned', income_cents: x?.incomeCents ?? 0, cost_cents: x?.costCents ?? 0, margin_cents: x?.marginCents ?? null, margin_percent: x?.marginPct ?? null,
			missing: x?.missing ?? [], income: (x?.income ?? []).map(row), costs: (x?.costs ?? []).map(row)
		});
	}
}

export const profit: Plugin = withPageApi({
	id: ID,
	name: 'Job profit',
	description: 'What each booking earned after its costs: its invoices, less what was rented in, ordered, driven, repaired, and what a day of your own gear costs you.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	icon: 'chart',
	adds: [
		'The margin on every booking’s page, and where each sum comes from', 'What isn’t known yet, said beside the margin and never left out in silence',
		'What a day of your own gear costs, on each model and kit model, kept with each booking so old margins stay true', 'Reports: what bookings earned, and how much of what is booked is paid'
	],
	worksWith: [{ id: 'pricing', line: 'what comes in, and the days a booking pays for' }, { id: 'supply', line: 'gear you rented in isn’t charged as your own' }],
	migrations,
	permissions: [{ key: SEE, label: 'See what bookings earn', hint: 'Costs and margins, on bookings, projects and in reports.', admin: true }],
	settings: [
		{ key: 'on_booking', label: 'Show the margin on a booking’s page', type: 'boolean', default: true, hint: 'Only to staff who may see what bookings earn.' },
		{ key: 'own_gear', label: 'Count what your own gear costs', type: 'boolean', default: true, hint: 'Off: only money that goes out for a booking is a cost.' },
		{ key: 'low_pct', label: 'Say so when a margin is under this percent', type: 'number', default: 0, min: 0, max: 90, hint: '0: only when a booking costs more than it brings in.' }
	],
	events: [
		{ type: 'final', label: 'What a booking earned is final (Job profit plugin)', actions: ['profit_final'], about: 'booking', permission: SEE },
		{ type: 'low', label: 'A booking keeps too little (Job profit plugin)', actions: ['profit_low'], about: 'booking', permission: SEE },
		{ type: 'cost_added', label: 'A cost is written on a booking (Job profit plugin)', actions: ['profit_cost_added'], about: 'booking', permission: SEE },
		{ type: 'cost_removed', label: 'A cost is taken off a booking (Job profit plugin)', actions: ['profit_cost_removed'], about: 'booking', permission: SEE },
		{ type: 'gear_cost', label: 'What a day of gear costs is changed (Job profit plugin)', actions: ['profit_gear_cost'], permission: SEE }
	],
	// Who may see what bookings earn sees these; only who may change them does.
	fields: [{
		key: FIELD, on: ['model', 'kit_model'], label: 'What a day costs us', type: 'money', unitSetting: 'currency', column: true, admin: true, permission: SEE,
		aliases: ['day cost', 'cost per day', 'daily cost', 'our cost'],
		hint: 'Wear, repairs, insurance, and saving for the next one. Bookings made before keep the cost they were booked with.'
	}],
	menu: [{
		label: 'Job profit', href: HOME, group: 'finances', icon: 'chart', words: 'margin margins profitability cost earnings loss money'
	}],
	figures, reports, homeWidgets,
	hooks: {
		bookingCosts: (ctx, e) => bookingSums(ctx, e.bookingIds),
		bookingNotices: (ctx, e) => (ctx.settings.on_booking === false ? [] : bookingNotice(ctx, e.bookingId)),
		afterBooking: (ctx, e) => keepCosts(ctx, e.bookingId),
		fieldChanging: (ctx, e) => costChanging(ctx, { kind: e.kind as 'model' | 'kit_model', id: e.id }, e.to === null),
		recordParts: (ctx, e) => gearPart(ctx, e),
		tick: (ctx) => countDue(ctx)
	},
	pages
}, {
	scope: ID,
	scopes: [
		{ key: `${ID}:read`, label: 'Read what bookings earn', hint: 'Income, costs and margins, and what a day of gear costs.', permission: SEE },
		{ key: `${ID}:manage`, label: 'Write down costs', hint: 'What a day of gear costs, and other costs of a booking.', permission: `${ID}.admin` }
	],
	records: [
		{
			schema: 'JobResult', word: 'booking', table: BOOKINGS, path: '/job-results',
			fields: {
				status: ['t.status', { type: 'string', description: 'The booking’s.' }], borrower_id: ['t.borrower_id', S.id], came_back_at: ['t.over_at', nullable(S.time)],
				agreed_cents: ['t.agreed_cents', COUNTED], invoiced_cents: ['t.invoiced_cents', COUNTED], collected_cents: ['t.collected_cents', COUNTED]
			},
			more: {
				fields: {
					stage: { type: 'string', enum: ['planned', 'agreed', 'final'], description: 'How sure it is.' }, income_cents: CENTS, cost_cents: CENTS, margin_cents: MAYBE,
					margin_percent: { type: 'number', nullable: true, description: 'The margin as a percent of the income. Null while `missing` holds anything.' },
					missing: { type: 'array', items: S.str, description: 'What isn’t in it, in words. While this holds anything, the margin reads too high or too low.' }, income: SUMS, costs: SUMS
				},
				read: sums
			},
			list: {
				op: 'listJobResults', summary: 'What bookings earn', only: {
					status: { sql: 't.status = ?', param: { type: 'string', values: ['reserved', 'out', 'returned', 'cancelled'], description: 'Only bookings in this state.' } },
					borrower_id: { sql: 't.borrower_id = ?', param: { type: 'integer', description: 'Only this borrower’s.' } }
				}
			},
			get: { op: 'getJobResult', summary: 'What one booking earns', description: 'The id is the booking’s. Each sum, where it comes from, and what isn’t known yet.' }
		},
		{
			schema: 'GearCost', word: 'gear cost', table: RATE, path: '/gear-costs',
			fields: {
				model_id: ['t.model_id', nullable(S.id)], kit_model_id: ['t.kit_model_id', nullable(S.id)],
				day_cents: ['t.day_cents', { type: 'integer', description: 'What a day of one costs, in whole cents.' }]
			},
			list: { op: 'listGearCosts', summary: 'What a day of gear costs', description: 'Gear that isn’t in the list has no cost written down.' }
		},
		{
			schema: 'JobCost', word: 'cost', table: EXTRA, path: '/job-costs',
			fields: { booking_id: ['t.booking_id', S.id], label: ['t.label', S.str], cents: ['t.cents', CENTS], created_at: ['t.created_at', S.time] },
			list: { op: 'listJobCosts', summary: 'Costs written on bookings by hand', only: { booking_id: { sql: 't.booking_id = ?', param: { type: 'integer', description: 'Only this booking’s.' } } } },
			get: { op: 'getJobCost', summary: 'One cost written by hand' }
		}
	],
	acts: [
		{
			op: 'setGearCost', path: '/gear-costs', page: 'costs', action: 'set', summary: 'Say what a day of a model or a kind of kit costs',
			description: 'Name one of the two. Without `day_cents` its cost is taken away. Bookings made before keep the cost they were booked with, unless `every_booking` is true.',
			takes: {
				model_id: idBox('model', 'A model.', false, 'm'), kit_model_id: idBox('kit', 'A kind of kit.', false, 'k'), day_cents: centsBox('cost', 'What a day of one costs, in whole cents.'),
				every_booking: yesBox('everywhere', 'Old bookings take the new cost too.')
			}
		},
		{
			op: 'fillGearCosts', path: '/gear-costs/fill', page: 'costs', action: 'fill', summary: 'Give gear without a cost a share of its day rate',
			takes: { percent: wholeBox('share', 1, 100, 'Percent of the day rate.', true) }
		},
		{
			op: 'addJobCost', path: '/job-costs', page: 'booking', action: 'addCost', summary: 'Write another cost on a booking', answers: 'JobCost', which: 'made',
			takes: { booking_id: idBox('booking', 'The booking.', true), label: textBox('label', LABEL, 'What it was for.', true), cents: centsBox('cost', 'What it cost, before tax: more than 0.', true) }
		},
		{
			op: 'deleteJobCost', path: '/job-costs/{id}', method: 'DELETE', page: 'booking', action: 'removeCost', id: 'cost_id',
			idOf: 'The cost.', summary: 'Take off a cost written by hand', undoes: true
		},
		{
			op: 'useTodaysGearCosts', path: '/job-results/{id}/todays-costs', page: 'booking', action: 'today', id: 'booking', idOf: 'The booking.', answers: 'JobResult',
			summary: 'Give a booking today’s gear costs', description: 'In place of the ones it was booked with.'
		}
	]
});
