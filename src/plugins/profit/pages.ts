// Job profit's pages: every booking with what it earns, one booking with where each sum comes from, and what a day of our own
// gear costs.
import type { Block, BookingResult, Cell, FieldBlock, HookContext, PageContext, PluginNotice, PluginPage, ResultRow, ResultStage } from '../../lib/plugin-api.ts';
import { percentOf } from '../../lib/job-result.ts';
import { formatMoney, moneyInputText, parseMoney } from '../../lib/money.ts';
import { bookingRef, cap, day, inSiteWords, intOf, kept, marks, notice, refuse, str } from '../kit.ts';
import { fresh, isLow, LOW, lowOf, uncounted } from './results.ts';
import {
	addCost, bookingHref, costDays, costsNow, daysWords, gearKey, HOME, LABEL, MOST_CENTS, ownGear, RATE, readGear, removeCost, RES, saveCosts, SEE, takeToday, typedOn, type Gear
} from './store.ts';

const PER = 25;
export const STAGE: Record<ResultStage, string> = { planned: 'Planned', agreed: 'Agreed', final: 'Final' };
const MEANS: Record<ResultStage, string> = {
	planned: 'The price is still an estimate.', agreed: 'The price is agreed. Costs may still come.', final: 'It is over, and nothing is left to come.'
};
/** Part of what comes in isn't known, though the rest of it is no estimate: an invoice, and days nobody billed yet. */
const inPart = (r: Pick<BookingResult, 'income' | 'marginCents'>) =>
	r.marginCents !== null && r.income.some((x) => x.missing) && !r.income.some((x) => !x.missing && x.stage === 'planned');
const sure = (r: BookingResult) => (inPart(r) ? 'Not complete' : STAGE[r.stage]);
/** Where a booking's result stands, in a sentence or two. */
function stands(r: BookingResult, status: string): string {
	const off = status === 'cancelled', billed = r.stage === 'agreed' && r.income.some((x) => !x.missing) && r.income.every((x) => x.stage === 'final' && !x.missing);
	const why = inPart(r)
		? `Part of what comes in isn’t ${off ? 'settled' : 'known'} yet.`
		: off ? (r.stage === 'final' ? 'Nothing is left to come.' : 'Costs may still come.') : billed ? 'It is invoiced. Costs may still come.' : MEANS[r.stage];
	return `${sure(r)}. ${off ? 'It was called off. ' : ''}${why}`;
}
/** Too little is kept. Not said while part of the income isn't known: what is missing may well make it good. */
const tooLow = (r: BookingResult, low: number) =>
	isLow({ margin_cents: r.marginCents, income_cents: r.incomeCents, income_open: r.income.some((x) => x.missing) ? 1 : 0 }, low);
const cur = async (ctx: Pick<HookContext, 'core'>) => (await ctx.core.currency?.()) ?? 'USD';
/** A share in words. Past a loss ten times the income, a percentage says nothing that the sum doesn't. */
export const pct = (n: number | null) => (n === null ? '—' : n < -1000 ? 'Below -1,000%' : `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);
const gapWords = (n: number) => (n === 1 ? '1 thing isn’t known' : `${n} things aren’t known`);
/** What is missing, by its name when it is one thing. */
const gapNamed = (missing: string[]) => (missing.length === 1 ? missing[0] : gapWords(missing.length));

const tabs = (current: 'bookings' | 'costs'): Block => ({
	type: 'links', style: 'choices', label: 'Show', items: [
		{ label: 'Margins', href: HOME, current: current === 'bookings' },
		{ label: 'What our gear costs', href: `${HOME}/costs`, current: current === 'costs' }
	]
});
/** The way through a list longer than one page. */
function paging(q: URLSearchParams, page: number, total: number, sub = ''): Block[] {
	if (total <= PER) return [];
	const to = (n: number) => { const p = new URLSearchParams(q); p.delete('page'); if (n > 1) p.set('page', String(n)); const s = p.toString(); return `${HOME}${sub}${s ? `?${s}` : ''}`; };
	const last = Math.ceil(total / PER);
	return [
		{ type: 'text', muted: true, text: `${(page - 1) * PER + 1} to ${Math.min(total, page * PER)} of ${total.toLocaleString('en-US')}.` },
		{ type: 'links', items: [...(page > 1 ? [{ label: 'Previous', href: to(page - 1) }] : []), ...(page < last ? [{ label: 'Next', href: to(page + 1) }] : [])] }
	];
}
const pageOf = (q: URLSearchParams) => Math.min(100_000, Math.max(1, intOf(q, 'page') ?? 1));

const SHOWS = { now: 'On now and coming', back: 'Came back', low: 'Losing money' } as const;
type Show = keyof typeof SHOWS;

/** A margin as a cell, with what qualifies it under it. */
/** The margin, and small under it its share of the income, or how much isn't known: a share isn't said while something is missing. */
function marginCell(r: { marginCents: number | null; marginPct: number | null; missing: number }, c: string, low: boolean): Cell {
	const note = r.missing ? gapWords(r.missing) : r.marginPct === null ? undefined : pct(r.marginPct);
	if (r.marginCents === null) return { text: 'Not known yet', ...(note ? { note } : {}) };
	return { text: formatMoney(r.marginCents, c), ...(low ? { tone: 'warn' as const } : {}), ...(note ? { note } : {}) };
}

const known = (r: Pick<BookingResult, 'costs'>) => !r.costs.length || r.costs.some((x) => !x.missing);
/** What it costs, or that nothing about it is known: a zero would read as free. */
const costText = (r: Pick<BookingResult, 'costs' | 'costCents'>, c: string) => (known(r) ? formatMoney(r.costCents, c) : 'Not known');
const incomeText = (r: Pick<BookingResult, 'income' | 'incomeCents' | 'marginCents'>, c: string) =>
	(r.income.some((x) => !x.missing) || r.marginCents !== null ? formatMoney(r.incomeCents, c) : 'No price');

async function listPage(ctx: PageContext) {
	const q = ctx.url.searchParams, show: Show = q.get('show') === 'back' ? 'back' : q.get('show') === 'low' ? 'low' : 'now', low = lowOf(ctx.settings), page = pageOf(q);
	if (show !== 'now') await fresh(ctx);
	const from = `FROM bookings b JOIN borrowers p ON p.id = b.borrower_id LEFT JOIN ${RES} r ON r.booking_id = b.id`;
	const where = {
		now: `b.status IN ('reserved', 'out')`, back: `b.status = 'returned'`,
		low: `b.status <> 'draft' AND ${LOW}`
	}[show], args = show === 'low' ? [low] : [];
	const order = { now: 'b.pickup_at, b.id', back: `coalesce(r.over_at, b.return_at) DESC, b.id DESC`, low: 'r.margin_cents, b.id DESC' }[show];
	const total = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n ${from} WHERE ${where}`, ...args))?.n ?? 0);
	const rows = await ctx.db.all<{ id: number; name: string; pickup_at: string; return_at: string }>(
		`SELECT b.id, b.pickup_at, b.return_at, p.name ${from} WHERE ${where} ORDER BY ${order} LIMIT ${PER} OFFSET ${(page - 1) * PER}`, ...args
	);
	// What stands on the page is worked out now, not read from the minute job's copy.
	const by = new Map(((await ctx.core.bookingResults?.(rows.map((r) => Number(r.id)))) ?? []).map((r) => [r.bookingId, r])), c = await cur(ctx);
	const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${RATE}`))?.n ?? 0), priced = (await ctx.core.installed()).includes('pricing');
	const left = show === 'low' ? await uncounted(ctx) : 0;
	return {
		title: 'Job profit', intro: 'What each booking brings in, what it costs, and what is left, before tax.',
		blocks: [
			tabs('bookings'),
			...(priced
				? []
				: [{
					type: 'notice' as const, tone: 'info' as const, title: 'Nothing comes in yet',
					text: 'Prices come from the Pricing and invoices plugin. Without it there are only costs.',
					action: { label: 'Plugins', href: '/settings/plugins' }
				}]),
			...(n || ctx.settings.own_gear === false ? [] : [{
				type: 'notice' as const, tone: 'info' as const, title: 'Say what a day of your gear costs', text: 'Until then a margin leaves your own gear out, and says so.', action: {
					label: 'What our gear costs', href: `${HOME}/costs`
				}
			}]),
			...(show === 'low' && left ? [notice('info', 'Still counting', `${left.toLocaleString('en-US')} of your bookings aren’t looked at yet. It takes a few minutes.`)] : []),
			{
				type: 'links', style: 'choices', label: 'Which bookings',
				items: (Object.keys(SHOWS) as Show[]).map((k) => ({ label: k === 'low' && low ? `Under ${low}%` : SHOWS[k], href: k === 'now' ? HOME : `${HOME}?show=${k}`, current: k === show }))
			},
			{
				type: 'table', caption: show === 'low' && low ? `Under ${low}% margin` : SHOWS[show], columns: ['Booking', 'Comes in', 'Costs', 'Margin', 'How sure'], figures: [1, 2, 3],
				empty: { now: 'No bookings are on or coming up.', back: 'Nothing has come back yet.', low: low ? `No booking is under ${low}%.` : 'No booking loses money.' }[show],
				rows: rows.map((r) => {
					const x = by.get(Number(r.id));
					return { cells: [
						{ text: `#${r.id}, ${r.name}`, href: bookingHref(Number(r.id)), note: day(r.pickup_at, ctx.zone) },
						...(x
							? [incomeText(x, c), costText(x, c),
								marginCell(
									{ marginCents: x.marginCents, marginPct: x.marginPct, missing: x.missing.length }, c,
									tooLow(x, low)
								), sure(x)]
							: ['', '', '', ''])
					] };
				})
			},
			...paging(q, page, total)
		] as Block[]
	};
}

const rowsOf = (rows: ResultRow[], c: string): Cell[][] => rows.map((r) =>
	[
		{ text: r.label, note: r.missing ? r.from : `${r.from} • ${STAGE[r.stage]}`, ...(r.href ? { href: r.href } : {}) },
		r.missing ? { text: 'Not known', tone: 'warn' as const } : formatMoney(r.cents, c)
	]);

async function bookingPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id') ?? 0, b = await ctx.core.booking(id), up = { label: 'Job profit', href: HOME };
	const r = b && b.status !== 'draft' ? (await ctx.core.bookingResults?.([id]))?.[0] : undefined;
	if (!b || !r) return { title: 'Job profit', up, blocks: [notice('info', b ? 'It isn’t booked yet' : 'No booking has that number')] };
	const c = await cur(ctx), admin = ctx.staffRole === 'admin';
	const gear = ctx.settings.own_gear === false ? undefined : (await ownGear(ctx, [id]))[0],
		typed = await typedOn(ctx, [id]),
		low = tooLow(r, lowOf(ctx.settings));
	const now = gear ? await costsNow(ctx, gear.lines.map((l) => l.gear)) : new Map<string, number>(), moved = gear?.lines.some((l) => (now.get(gearKey(l.gear)) ?? null) !== l.dayCents);
	const blocks: Block[] = [
		{ type: 'stats', items: [
			{ label: 'Comes in', value: incomeText(r, c) }, { label: 'Costs', value: costText(r, c) },
			{
				label: r.missing.length && r.marginCents !== null ? 'Margin so far' : 'Margin', value: r.marginCents === null ? 'Not known yet' : formatMoney(r.marginCents, c),
				hint: r.missing.length ? gapWords(r.missing.length) : undefined
			}, { label: 'Of income', value: pct(r.marginPct) }
		] },
		{ type: 'text', text: stands(r, b.status) },
		...(r.missing.length ? [{ type: 'notice' as const, tone: 'warn' as const, title: 'Not in it yet', items: r.missing }] : []),
		...(low ? [notice(r.marginCents! < 0 ? 'error' : 'warn', r.marginCents! < 0 ? 'It costs more than it brings in' : `Under ${lowOf(ctx.settings)}%`)] : []),
		{
			type: 'table', caption: 'What comes in', columns: ['From', 'Before tax'], figures: [1], empty: 'Nothing yet.',
			rows: rowsOf(r.income, c).map((cells) => ({ cells })), foot: [['Together', incomeText(r, c)]]
		},
		{
			type: 'table', caption: 'What it costs', columns: ['For', 'Before tax'], figures: [1], empty: 'Nothing yet.',
			rows: rowsOf(r.costs, c).map((cells) => ({ cells })), foot: [['Together', costText(r, c)]]
		}
	];
	if (gear?.lines.length) blocks.push({
		type: 'section', id: 'gear', title: 'Our own gear', blocks: [
			{
				type: 'table', caption: `${gear.days === null ? 'No end date yet' : `Booked for ${daysWords(gear.days)}`}`, columns: ['Gear', 'Ours', 'A day', 'Days', 'Together'], figures: [1, 2, 4],
				rows: gear.lines.map((l) => ({ cells: [
					{ text: l.name, ...(l.others ? { note: `${l.others} more ${l.others === 1 ? 'isn’t' : 'aren’t'} ours` } : {}) }, l.qty - l.others,
					l.dayCents === null ? { text: 'Not said', tone: 'warn' as const } : formatMoney(l.dayCents, c),
					gear.days === null || l.qty <= l.others ? '' : costDays(gear.days, l.late, l.qty - l.others, l.lateMost), l.cents === null ? '' : formatMoney(l.cents, c)
				] }))
			},
			...(admin && moved ? [
				{ type: 'text' as const, muted: true, text: 'These are the costs it was booked with. Some are different today.' },
				{ type: 'form' as const, action: 'today', submit: 'Use today’s costs', tone: 'quiet' as const, fields: [{ name: 'booking', label: '', type: 'hidden' as const, value: id }] }
			] : [])
		]
	});
	if (admin) blocks.push({
		type: 'section', id: 'more', title: 'Another cost', blocks: [
			...(typed.length ? [{
				type: 'table' as const, caption: 'Written down here', columns: ['What for', 'Before tax'], figures: [1],
				rows: typed.map((t) =>
					({ cells: [t.label, formatMoney(Number(t.cents), c)], actions: [{ label: 'Take off', action: 'removeCost', name: `Take off: ${t.label}`.slice(0, 80), values: { cost_id: t.id } }] }))
			}] : []),
			{ type: 'form', action: 'addCost', submit: 'Add the cost', fields: [
				{ name: 'booking', label: '', type: 'hidden', value: id },
				{ name: 'label', label: 'What for', type: 'text', required: true, max: LABEL, hint: 'What nothing else here writes down: a permit, a courier.' },
				{ name: 'cost', label: `What it cost, before tax (${c})`, type: 'text', required: true, max: 20 }
			] }
		]
	});
	return {
		title: `What ${bookingRef(ctx.terms, id)} earns`, up, intro: b.borrower,
		blocks: [{ type: 'links', style: 'plain', items: [{ label: `Open ${bookingRef(ctx.terms, id)}`, href: `/bookings/${id}` }] } as Block, ...blocks]
	};
}

interface GearRow { kind: Gear['kind']; id: number; name: string; day_cents: number | null }
const EVERYWHERE: FieldBlock = {
	name: 'everywhere', label: 'A changed cost is for', type: 'select', value: '', hint: 'Bookings made before keep the cost they were booked with, so old margins stay true.',
	options: [{ value: '', label: 'Bookings made from now on' }, { value: 'yes', label: 'Every booking, old ones too (it was written down wrong)' }]
};
/** The day rates Pricing has for these, by `m12` and `k3`. */
async function rentsFor(ctx: Pick<HookContext, 'core'>, gear: Gear[]): Promise<Map<string, number>> {
	const out = new Map<string, number>();
	for (let i = 0; i < gear.length; i += 500) {
		const part = gear.slice(i, i + 500), of = (k: Gear['kind']) => part.filter((g) => g.kind === k).map((g) => g.id);
		const r = await ctx.core.use<{ models: Record<string, number>; kitModels: Record<string, number> }>('pricing', 'rates', { models: of('model'), kitModels: of('kit_model') });
		for (const [id, c] of Object.entries(r?.models ?? {})) out.set(`m${id}`, c);
		for (const [id, c] of Object.entries(r?.kitModels ?? {})) out.set(`k${id}`, c);
	}
	return out;
}
/** Every model and kind of kit, with what a day of it costs. */
const ALL = `(SELECT 'model' AS kind, m.id, m.name, r.day_cents FROM models m LEFT JOIN ${RATE} r ON r.model_id = m.id UNION ALL SELECT 'kit_model', k.id, k.name, r.day_cents FROM kit_models k LEFT JOIN ${RATE} r ON r.kit_model_id = k.id) g`;

async function costsPage(ctx: PageContext) {
	const q = ctx.url.searchParams,
		find = String(q.get('q') ?? '').trim().slice(0, 80),
		blank = q.get('show') === 'none',
		booking = intOf(q, 'booking'),
		one = readGear(String(q.get('gear') ?? '')),
		page = pageOf(q);
	const where = ['1 = 1'], args: Array<string | number> = [];
	if (find) { where.push(`lower(g.name) LIKE ? ESCAPE '\\'`); args.push(`%${find.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`); }
	if (blank) where.push('g.day_cents IS NULL');
	if (one) { where.push('g.kind = ? AND g.id = ?'); args.push(one.kind, one.id); }
	if (booking) {
		where.push(`EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = ? AND ((g.kind = 'model' AND l.model_id = g.id) OR (g.kind = 'kit_model' AND l.kit_model_id = g.id)))`);
		args.push(booking);
	}
	const total = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${ALL} WHERE ${where.join(' AND ')}`, ...args))?.n ?? 0);
	const rows = (await ctx.db.all<GearRow>(
		`SELECT g.* FROM ${ALL} WHERE ${where.join(' AND ')} ORDER BY lower(g.name), g.kind DESC, g.id LIMIT ${PER} OFFSET ${(page - 1) * PER}`,
		...args
	)).map((r) => ({ ...r, id: Number(r.id) }));
	const c = await cur(ctx), rents = await rentsFor(ctx, rows), admin = ctx.staffRole === 'admin', costWords = (r: GearRow) => {
		const rent = rents.get(gearKey(r)),
			kit = r.kind === 'kit_model' ? 'A kit, by its own cost and not what is in it. ' : '',
			share = rent && r.day_cents !== null ? percentOf(Number(r.day_cents), rent) : null;
		return `${kit}${rent ? `Rents for ${formatMoney(rent, c)}.${share !== null ? ` The cost is ${pct(share)} of that.` : ''}` : ''}`.trim() || undefined;
	};
	const blocks: Block[] = [
		tabs('costs'),
		...(booking ? [{ type: 'text' as const, text: `Only what is on ${bookingRef(ctx.terms, booking)}.` }] : []),
		{
			type: 'links', style: 'choices', label: 'Which gear',
			items: [{ label: 'All', href: `${HOME}/costs`, current: !blank && !booking && !one }, { label: 'Without a cost', href: `${HOME}/costs?show=none`, current: blank }]
		},
		{
			type: 'form', action: '', method: 'get', submit: 'Find', inline: true, tone: 'quiet',
			fields: [...(blank ? [{ name: 'show', label: '', type: 'hidden' as const, value: 'none' }] : []), { name: 'q', label: 'Find gear', type: 'text', max: 80, value: find }]
		}
	];
	if (!rows.length) blocks.push(notice(blank && !find ? 'ok' : 'info', blank && !find ? 'Everything has a cost' : 'No gear by that name'));
	else if (!admin) blocks.push({
		type: 'table', caption: 'What a day costs', columns: ['Gear', 'A day'], figures: [1],
		rows: rows.map((r) => ({ cells: [{ text: r.name, note: costWords(r) }, r.day_cents === null ? 'Not said' : formatMoney(Number(r.day_cents), c)] }))
	});
	else blocks.push({
		type: 'form', action: 'save', submit: 'Save these costs', layout: 'groups', title: `What a day costs (${c})`,
		fields: [
			...rows.map((r): FieldBlock =>
				({
					name: `c_${gearKey(r)}`, label: 'A day of one', group: r.kind === 'kit_model' ? `${r.name} (kit)` : r.name, type: 'text', max: 20,
					value: moneyInputText(r.day_cents === null ? null : Number(r.day_cents)), hint: costWords(r), optionalText: false
				})),
			EVERYWHERE
		]
	});
	blocks.push(...paging(q, page, total, '/costs'));
	if (admin && (await ctx.core.installed()).includes('pricing')) blocks.push({
		type: 'fold', id: 'fill', title: 'Fill in the blanks', blocks: [
			{ type: 'text', text: 'Gear that has a day rate and no cost yet gets a share of the rate. Change any of them after.' },
			{
				type: 'form', action: 'fill', submit: 'Fill them in',
				fields: [{ name: 'share', label: 'Percent of the day rate', type: 'number', min: 1, max: 100, required: true, hint: '20 makes a $100.00 day cost $20.00.' }]
			}
		]
	});
	return {
		title: 'What our gear costs', up: { label: 'Job profit', href: HOME }, blocks,
		intro: 'What a day out costs you for one of each: wear, repairs, insurance, and saving for the next one. A booking is charged it for every day it pays for.'
	};
}

/** Every model and kind of kit with a day rate and no cost gets this share of the rate. */
async function fillBlanks(ctx: PageContext, share: number | null) {
	if (!share || share < 1 || share > 100) return refuse('Write a percent from 1 to 100.', 'share');
	const none = (await ctx.db.all<GearRow>(`SELECT g.* FROM ${ALL} WHERE g.day_cents IS NULL`)).map((r) => ({ ...r, id: Number(r.id) })), rents = await rentsFor(ctx, none);
	const said = none.flatMap((g) => { const r = rents.get(gearKey(g)); return r ? [{ kind: g.kind, id: g.id, dayCents: Math.round((r * share) / 100) }] : []; });
	const n = said.length ? await saveCosts(ctx, said, false) : 0;
	return { ok: true, message: n ? `Filled in for ${n === 1 ? '1 thing' : `${n.toLocaleString('en-US')} things`}.` : 'Everything with a day rate has a cost already.' };
}

/** A typed cost: null for an empty box, undefined for something that isn't money. */
const typedCents = (v: string): number | null | undefined => { if (!v.trim()) return null; const n = parseMoney(v, MOST_CENTS); return n === null ? undefined : n; };

export const pages: Record<string, PluginPage> = inSiteWords({
	'': { load: listPage },
	booking: {
		load: bookingPage, adminActions: ['today', 'addCost', 'removeCost'],
		actions: {
			async today(ctx) {
				const id = intOf(ctx.form, 'booking') ?? 0;
				if (!(await ctx.core.booking(id))) return refuse('No booking has that number.');
				await takeToday(ctx, id);
				return { ok: true, message: 'It has today’s costs now.' };
			},
			async addCost(ctx) {
				const r = await addCost(ctx, intOf(ctx.form, 'booking') ?? 0, str(ctx.form, 'label', LABEL), typedCents(str(ctx.form, 'cost', 20)) ?? null);
				return r.ok ? r : refuse(r.message, r.field, kept(ctx.form, ['label', 'cost']));
			},
			async removeCost(ctx) { const r = await removeCost(ctx, intOf(ctx.form, 'cost_id') ?? 0); return r.ok ? r : refuse(r.message); }
		}
	},
	costs: {
		load: costsPage, adminActions: ['save', 'set', 'fill'],
		actions: {
			async save(ctx) {
				const said: Array<Gear & { dayCents: number | null }> = [], errors: Record<string, string> = {};
				for (const [k, v] of ctx.form) {
					const g = k.startsWith('c_') ? readGear(k.slice(2)) : null, cents = g && typeof v === 'string' ? typedCents(v) : null;
					if (cents === undefined) errors[k] = 'Write an amount, like 20.00.';
					else if (g && said.length < 200) said.push({ ...g, dayCents: cents });
				}
				if (Object.keys(errors).length) return { ok: false, message: 'One of these isn’t an amount.', errors, values: kept(ctx.form, [...ctx.form.keys()].slice(0, 200)) };
				// Everything in the form is sent: only what is different is written, whatever the choice below says.
				const had = await costsNow(ctx, said), changed = said.filter((g) => (had.get(gearKey(g)) ?? null) !== g.dayCents);
				if (changed.length && !(await thereAll(ctx, changed))) return refuse('Some of that gear isn’t here any more. Open the page again.');
				const n = changed.length ? await saveCosts(ctx, changed, str(ctx.form, 'everywhere') === 'yes') : 0;
				return { ok: true, message: n ? `Saved ${n === 1 ? '1 cost' : `${n} costs`}.` : 'Nothing was different.' };
			},
			async set(ctx) {
				const model = str(ctx.form, 'model'), kit = str(ctx.form, 'kit'), g = readGear(model || kit), cents = typedCents(str(ctx.form, 'cost', 20));
				if ((model && kit) || !g || !(await thereAll(ctx, [g]))) return refuse('Name one model or one kind of kit.', 'model');
				if (cents === undefined) return refuse('Say what a day costs, as an amount.', 'cost');
				await saveCosts(ctx, [{ ...g, dayCents: cents }], str(ctx.form, 'everywhere') === 'yes');
				return { ok: true, message: 'Saved.' };
			},
			fill: (ctx) => fillBlanks(ctx, intOf(ctx.form, 'share'))
		}
	}
});
async function thereAll(ctx: Pick<HookContext, 'db'>, gear: Gear[]): Promise<boolean> {
	for (const [kind, table] of [['model', 'models'], ['kit_model', 'kit_models']] as const) {
		const ids = [...new Set(gear.filter((g) => g.kind === kind).map((g) => g.id))];
		if (ids.length && Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE id IN (${marks(ids.length)})`, ...ids))?.n) !== ids.length) return false;
	}
	return true;
}

/** What a booking's own page says of it, to whoever may see costs. */
export async function bookingNotice(ctx: HookContext, bookingId: number): Promise<PluginNotice[]> {
	const r: BookingResult | undefined = (await ctx.core.bookingResults?.([bookingId]))?.[0];
	if (!r || (!r.income.length && !r.costs.length)) return [];
	const c = await cur(ctx), gaps = r.missing.length ? ` Not in it yet: ${r.missing.slice(0, 3).join('; ')}${r.missing.length > 3 ? `; and ${r.missing.length - 3} more` : ''}.` : '';
	const it = { permission: SEE, action: { label: 'Where it comes from', href: bookingHref(bookingId) } };
	if (r.marginCents === null) return [{
		...it, tone: 'info', title: 'Margin: not known yet', fact: { label: 'Margin', value: 'Not known yet', note: gapNamed(r.missing) },
		text: `${r.costCents ? `It costs ${formatMoney(r.costCents, c)} so far.` : 'It has no price yet.'}${gaps}`
	}];
	const share = r.marginPct === null || r.marginPct < -100 ? '' : ` (${pct(r.marginPct)})`, value = `${formatMoney(r.marginCents, c)}${r.missing.length ? ' so far' : share}`;
	return [{
		...it, tone: tooLow(r, lowOf(ctx.settings)) ? 'warn' : 'info', fact: { label: 'Margin', value, note: r.missing.length ? gapNamed(r.missing) : STAGE[r.stage] },
		title: `Margin: ${value}`, text: `${cap(sure(r), '')}: ${formatMoney(r.incomeCents, c)} comes in, ${known(r) ? `${formatMoney(r.costCents, c)} goes out` : 'what goes out isn’t known'}.${gaps}`
	}];
}
