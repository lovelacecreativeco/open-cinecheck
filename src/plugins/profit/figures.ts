// What bookings earned, in the reports (opencinecheck.com/docs/plugins/dashboards), from the results the minute job keeps. Its margin is a booking's, all of
// it on the day the booking came back; the program's own “Profit” is a month's, each sum on its own day.
import type { Figure, FigureContext, Report, ReportList } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';
import { percentOf } from '../../lib/job-result.ts';
import { dayText } from '../../lib/format.ts';
import { fresh, stillCounting, type Kept } from './results.ts';
import { pct } from './pages.ts';
import { bookingHref, EXTRA, RES } from './store.ts';

type Cell = Awaited<ReturnType<ReportList["load"]>>[number][number];
type Row = Kept & { borrower_id: number; pickup_at: string };
const money = (r: Row) =>
	({
		...r, booking_id: Number(r.booking_id), income_cents: Number(r.income_cents), cost_cents: Number(r.cost_cents),
		margin_cents: r.margin_cents === null ? null : Number(r.margin_cents), gaps: Number(r.gaps)
	});
const inCurrency = async (ctx: FigureContext) => (await ctx.core.currency?.()) ?? 'USD';
/** Bookings that came back in these days. */
const over = async (ctx: FigureContext) => (await fresh(ctx), await ctx.db.all<Row>(
	`SELECT r.*, b.borrower_id, b.pickup_at FROM ${RES} r JOIN bookings b ON b.id = r.booking_id WHERE r.status = 'returned' AND r.currency = ? AND r.over_at >= ? AND r.over_at < ?`, await inCurrency(ctx), ...span(ctx)
)).map(money);
/** Of those, the ones of which everything is known: a margin with something missing would read too high. */
const whole = async (ctx: FigureContext) => (await over(ctx)).filter((r) => r.margin_cents !== null && !r.gaps);
/** Bookings picked up in these days, or that should be. */
const booked = async (ctx: FigureContext) => (await fresh(ctx), await ctx.db.all<Row>(
	`SELECT r.*, b.borrower_id, b.pickup_at FROM ${RES} r JOIN bookings b ON b.id = r.booking_id WHERE r.status <> 'cancelled' AND r.currency = ? AND b.pickup_at >= ? AND b.pickup_at < ? ORDER BY b.pickup_at, b.id`, await inCurrency(ctx), ...span(ctx)
)).map(money);
const at = (r: Row) => ({ at: r.over_at!, in: { booking: r.booking_id, borrower: r.borrower_id } });
const start = (r: Row) => ({ at: r.pickup_at, in: { booking: r.booking_id, borrower: r.borrower_id } });
const BY = ['booking', 'borrower'], ONLY = 'Only {bookings} of which everything is known are in it.';
const path = (key: string, label: string, about: string, of: (r: Row) => number): Figure => ({
	key, section: 'sales', label, about: `${about}, before tax, on the day of the pickup.`, unit: 'money', good: 'up', by: BY, load: async (ctx) =>
		(await booked(ctx)).map((r) => ({ ...start(r), value: Number(of(r)) }))
});

/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'income', section: 'profit', label: 'Finished {bookings} brought in',
		about: `What {bookings} that came back in these days bring in, before tax. ${ONLY}`, unit: 'money', good: 'up', by: BY,
		load: async (ctx) => (await whole(ctx)).map((r) => ({ ...at(r), value: r.income_cents }))
	},
	{
		key: 'costs', section: 'profit', label: 'Finished {bookings} cost',
		about: `What those {bookings} cost, with your own gear by the day. ${ONLY}`, unit: 'money', good: 'down', by: BY,
		load: async (ctx) => (await whole(ctx)).map((r) => ({ ...at(r), value: r.cost_cents }))
	},
	{
		key: 'margin', section: 'profit', label: 'Margin on {bookings}',
		about: `What was left of {bookings} that came back in these days. ${ONLY} “Profit” is another sum: what came in and went out in these days, whatever {booking} it was for.`,
		unit: 'money', good: 'up', by: BY, load: async (ctx) => (await whole(ctx)).map((r) => ({ ...at(r), value: r.margin_cents! }))
	},
	{
		key: 'margin_share', section: 'profit', label: 'Margin on {bookings}, percent', about: `What was left, of what they brought in. ${ONLY}`,
		unit: 'percent', good: 'up', by: BY,
		load: async (ctx) => (await whole(ctx)).filter((r) => r.income_cents > 0).map((r) => ({ ...at(r), value: r.margin_cents!, of: r.income_cents }))
	},
	{
		key: 'gaps', section: 'profit', label: '{bookings} with something missing',
		about: '{bookings} that came back in these days and aren’t in the margin, because a price or a cost of theirs isn’t known.', good: 'down',
		by: BY, load: async (ctx) => (await over(ctx)).filter((r) => r.gaps || r.margin_cents === null).map((r) => ({ ...at(r), value: 1 }))
	},
	{
		key: 'typed', section: 'profit', label: 'Other costs of {bookings}', about: 'Costs written on {bookings} by hand, on the day they were written, before tax.', unit: 'money', good: 'down', counts: 'cost', by: BY,
		load: async (ctx) => (await ctx.db.all<{ created_at: string; cents: number; booking_id: number; borrower_id: number }>(
			`SELECT x.created_at, x.cents, x.booking_id, b.borrower_id FROM ${EXTRA} x JOIN bookings b ON b.id = x.booking_id WHERE x.created_at >= ? AND x.created_at < ?`, ...span(ctx)
		)).map((r) => ({ at: r.created_at, value: Number(r.cents), in: { booking: r.booking_id, borrower: r.borrower_id } }))
	},
	path('worth', 'Booked', 'What {bookings} are worth: the invoice, else what was agreed, else an estimate', (r) => r.income_cents),
	path('agreed', 'Agreed', 'Of what is booked, what is invoiced or was said yes to', (r) => r.agreed_cents),
	path('invoiced', 'Invoiced for them', 'Of that, what was invoiced, less credit notes', (r) => r.invoiced_cents),
	path('collected', 'Collected for them', 'Of that, what was paid', (r) => r.collected_cents)
];
const people = namesFrom('SELECT id, name AS label FROM borrowers WHERE id IN (?)');
async function named(ctx: FigureContext, rows: Row[], cells: (r: Row) => Cell[]): Promise<Cell[][]> {
	const who = await people(ctx, rows.map((r) => String(r.borrower_id)));
	return rows.map((r) => [{ text: `#${r.booking_id}`, href: bookingHref(r.booking_id) }, { text: who[r.borrower_id]?.label ?? '', href: `/borrowers/${r.borrower_id}` }, ...cells(r)]);
}
/** Its reports. */
export const reports: Report[] = [
	{
		key: 'jobs', section: 'profit', title: 'What {bookings} earned', about: 'What was left of each finished {booking}, and which ones to look at. One that was called off isn’t in it.', words: 'profit margin job profitability loss cost earnings',
		figures: ['margin', 'margin_share', 'income', 'costs', 'gaps'], unfinished: stillCounting, parts: [
			{ title: 'Margin by {borrower}', figure: 'margin', by: 'borrower' }, { title: 'Margin by {booking}', figure: 'margin', by: 'booking' }
		],
		lists: [{
			key: 'low', title: 'Lowest margins', about: 'The {bookings} that kept the least of what they brought in, the worst first.', columns: [
				'{booking}', '{borrower}', 'Came in', 'Cost', 'Margin', 'Percent'
			], empty: 'No finished {booking} is fully counted in these days.',
			async load(ctx) {
				const share = (r: Row) => percentOf(r.margin_cents!, r.income_cents) ?? -Infinity;
				return named(ctx, (await whole(ctx)).sort((a, b) => share(a) - share(b)).slice(0, 100), (r) => [
					{ cents: r.income_cents }, { cents: r.cost_cents }, { cents: r.margin_cents! }, pct(percentOf(r.margin_cents!, r.income_cents))
				]);
			}
		}, {
			key: 'gaps', title: 'Not counted', about: 'They came back in these days, and something about them isn’t known. Open one to see what.', columns: [
				'{booking}', '{borrower}', 'Came back', 'Not known'
			], empty: 'Nothing is missing from the ones that are counted.',
			async load(ctx) {
				return named(ctx, (await over(ctx)).filter((r) => r.gaps || r.margin_cents === null).slice(0, 500), (r) => [dayText(r.over_at!), Math.max(1, r.gaps)]);
			}
		}]
	},
	{
		key: 'path', section: 'sales', title: 'From booked to paid', about: 'How much of what is booked was agreed, invoiced and paid, and where it stops.', words: 'pipeline funnel uninvoiced leak agreed collected', figures: [
			'worth', 'agreed', 'invoiced', 'collected'
		],
		unfinished: stillCounting,
		lists: [{
			key: 'open', title: 'Not paid in full yet', about: 'The most still to come first. Before tax.', columns: [
				'{booking}', '{borrower}', 'Booked', 'Agreed', 'Invoiced', 'Paid'
			], empty: 'Nothing booked in these days is still unpaid.',
			async load(ctx) {
				const left = (r: Row) => r.income_cents - Number(r.collected_cents);
				return named(ctx, (await booked(ctx)).filter((r) => left(r) > 0).sort((a, b) => left(b) - left(a)).slice(0, 500), (r) =>
					[{ cents: r.income_cents }, { cents: Number(r.agreed_cents) }, { cents: Number(r.invoiced_cents) }, { cents: Number(r.collected_cents) }]);
			}
		}]
	}
];
