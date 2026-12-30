// Pricing's widgets for Home: what is owed, what came in, and the quotes and drafts still to act on.
import { cur } from './figures.ts';
import type { HomeWidget, WidgetContext } from '../../lib/plugin-api.ts';
import { startOfDay } from '../../lib/format.ts';
import { AHEAD, countOf, daysOf, figure, listOf, PAST } from '../home-kit.ts';
import { day, toDay } from '../kit.ts';
import { money } from './price.ts';

const I = 'p_pricing_invoices', P = 'p_pricing_payments', Q = 'p_pricing_quotes';
type Inv = { id: number; number: string | null; name: string; owed: number; currency: string; due_on: string | null; created_at: string };
const OWED = `status = 'open' AND total_cents > paid_cents`;
/** Open invoices with something left to pay, the oldest first. */
const owing = (ctx: WidgetContext, more: string, ...params: string[]) =>
	ctx.db.all<Inv>(
		`SELECT i.id, i.number, br.name, i.total_cents - i.paid_cents AS owed, i.currency, i.due_on, i.created_at FROM ${I} i JOIN borrowers br ON br.id = i.borrower_id WHERE i.status = 'open' AND i.total_cents > i.paid_cents${more} ORDER BY coalesce(i.due_on, i.created_at), i.id LIMIT 500`,
		...params
	);
const dueOn = (v: string) => day(`${v}T12:00:00Z`, 'UTC');
const line = (r: Inv) =>
	({ ref: r.number ?? `Draft ${r.id}`, text: r.name, href: `/p/pricing/invoice?id=${r.id}`, note: r.due_on ? `due ${dueOn(r.due_on)}` : '', value: money(Number(r.owed), r.currency) });

export const homeWidgets: HomeWidget[] = [
	{ key: 'owed', title: 'Owed to you', about: 'What open invoices still have to bring in, and how much of it is past due.', group: 'finances', icon: 'receipt', sizes: ['quarter', 'third', 'half'], async load(ctx) {
		const today = toDay(ctx.now, ctx.zone),
			one = async (more: string, ...p: string[]) => countOf(ctx.db, `SELECT coalesce(sum(total_cents - paid_cents), 0) AS n FROM ${I} WHERE ${OWED} AND currency = ?${more}`, cur(ctx), ...p);
		const all = await one(''), late = await one(' AND due_on < ?', today);
		return { number: { value: money(all, cur(ctx)), href: '/p/pricing', hint: late ? `${money(late, cur(ctx))} of it past due` : 'None of it past due', ...(late ? { tone: 'warn' as const } : {}) } };
	} },
	{ key: 'overdue', title: 'Past due invoices', about: 'Open invoices whose due day has gone by, the oldest first.', group: 'finances', icon: 'alert', sizes: ['half', 'third', 'full'], async load(ctx) {
		return listOf(ctx, 'Past due invoices', (await owing(ctx, ' AND i.due_on < ?', toDay(ctx.now, ctx.zone))).map((r) => line(r)), { empty: 'No invoice is past due.', all: '/p/pricing' });
	} },
	{ key: 'due', title: 'Invoices coming due', about: 'What should be paid in the days ahead.', group: 'finances', icon: 'calendar', choices: AHEAD, async load(ctx) {
		const today = toDay(ctx.now, ctx.zone), until = toDay(new Date(ctx.now.getTime() + (daysOf(ctx, 7) - 1) * 864e5), ctx.zone);
		return listOf(
			ctx, 'Invoices coming due', (await owing(ctx, ' AND i.due_on >= ? AND i.due_on <= ?', today, until)).map((r) => line(r)),
			{ empty: 'Nothing comes due in these days.', all: '/p/pricing' }
		);
	} },
	{ key: 'paid', title: 'Paid in', about: 'What came in over the last days, refunds taken off.', group: 'finances', icon: 'ok', sizes: ['quarter', 'third'], choices: PAST, async load(ctx) {
		const from = startOfDay(new Date(ctx.now.getTime() - (daysOf(ctx) - 1) * 864e5)).toISOString();
		const n = await countOf(
			ctx.db,
			`SELECT coalesce(sum(CASE WHEN provider = 'refund' AND amount_cents > 0 THEN -amount_cents ELSE amount_cents END), 0) AS n FROM ${P} WHERE currency = ? AND at >= ?`,
			cur(ctx), from
		);
		return { number: { value: money(n, cur(ctx)), hint: `in the last ${daysOf(ctx)} days`, href: '/p/pricing' } };
	} },
	{ key: 'by_week', title: 'Paid in, week by week', about: 'What came in over the last 12 weeks.', group: 'finances', icon: 'chart', sizes: ['half', 'full', 'third'], slow: true, async load(ctx) {
		const start = startOfDay(new Date(ctx.now.getTime() - 83 * 864e5)),
			rows = await ctx.db.all<{ at: string; c: number }>(
				`SELECT at, CASE WHEN provider = 'refund' AND amount_cents > 0 THEN -amount_cents ELSE amount_cents END AS c FROM ${P} WHERE currency = ? AND at >= ? LIMIT 20000`,
				cur(ctx), start.toISOString()
			);
		const items = Array.from({ length: 12 }, (_, i) => {
			const from = new Date(start.getTime() + i * 7 * 864e5),
				to = from.getTime() + 7 * 864e5,
				cents = rows.filter((r) => +new Date(r.at) >= +from && +new Date(r.at) < to).reduce((s, r) => s + Number(r.c), 0);
			return {
				label: from.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: ctx.zone }),
				say: `Week of ${day(from, ctx.zone)}`, value: Math.round(cents / 100), shown: money(cents, cur(ctx))
			};
		});
		return items.some((x) => x.value) ? { chart: { items, over: 'time', unit: cur(ctx) } } : { empty: 'Nothing came in over these weeks.' };
	} },
	{ key: 'quotes', title: 'Quotes waiting for an answer', about: 'Quotes that were sent and neither accepted nor declined.', group: 'finances', icon: 'chat', async load(ctx) {
		const rows = await ctx.db.all<{ id: number; number: string | null; name: string; total_cents: number; currency: string; valid_until: string }>(
			`SELECT q.id, q.number, br.name, q.total_cents, q.currency, q.valid_until FROM ${Q} q JOIN borrowers br ON br.id = q.borrower_id WHERE q.status = 'sent' AND q.valid_until >= ? ORDER BY q.valid_until, q.id LIMIT 500`,
			toDay(ctx.now, ctx.zone)
		);
		return listOf(
			ctx, 'Quotes waiting for an answer',
			rows.map((r) =>
				({
					ref: r.number ?? `#${r.id}`, text: r.name, href: `/p/pricing/quote?id=${r.id}`,
					note: `good until ${dueOn(r.valid_until.slice(0, 10))}`, value: money(Number(r.total_cents), r.currency)
				})),
			{ empty: 'No quote is waiting.', all: '/p/pricing/quotes' }
		);
	} },
	{ key: 'drafts', title: 'Drafts to finish', about: 'Invoices not issued yet and quotes not sent yet.', group: 'finances', icon: 'receipt', sizes: ['third', 'half', 'full'], async load(ctx) {
		const inv = await countOf(ctx.db, `SELECT count(*) AS n FROM ${I} WHERE status = 'draft'`), q = await countOf(ctx.db, `SELECT count(*) AS n FROM ${Q} WHERE status = 'draft'`);
		return { tiles: [{ label: 'Invoices', value: figure(inv), href: '/p/pricing' }, { label: 'Quotes', value: figure(q), href: '/p/pricing/quotes' }] };
	} }
];
