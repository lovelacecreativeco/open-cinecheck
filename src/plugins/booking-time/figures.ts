// Staff time in the reports (opencinecheck.com/docs/plugins/dashboards): by booking, by customer, by what was done and by gear. Never by who: hurried
// work costs more in broken gear than it saves, and these numbers aren't good enough to hold against a person.
import type { Dimension, Figure, FigureContext, Report, ReportList } from '../../lib/plugin-api.ts';
import { inParts, namesFrom, span } from '../../lib/figure-names.ts';
import { toDay } from '../kit.ts';
import { costOf, timeWords } from './scans.ts';
import { bookingTime, SEE_COST, TIME, WORK, type Work } from './store.ts';

type Cell = Awaited<ReturnType<ReportList['load']>>[number][number];
const BY = ['booking', 'borrower', 'work'];
const rows = async (ctx: FigureContext) => {
	return ctx.db.all<{ at: string; seconds: number; hour_cents: number | null; booking_id: number; borrower_id: number; staff_id: number; work: Work }>(
		`SELECT t.started_at AS at, t.seconds, t.hour_cents, t.booking_id, t.staff_id, t.work, b.borrower_id FROM ${TIME} t JOIN bookings b ON b.id = t.booking_id
		 WHERE t.removed_at IS NULL AND t.seconds > 0 AND t.started_at >= ? AND t.started_at < ?`, ...span(ctx)
	);
};
const inIt = (r: { booking_id: number; borrower_id: number; work: Work }) => ({ booking: r.booking_id, borrower: r.borrower_id, work: r.work });

/** Finished bookings of these days with time on them. */
interface Done { id: number; borrower_id: number; back_at: string; seconds: number; cents: number; unpriced: number; pieces: number }
async function finished(ctx: FigureContext): Promise<Done[]> {
	const found = await ctx.db.all<Record<keyof Done, string | number>>(
		`SELECT b.id, b.borrower_id, o.back_at, t.seconds, t.cents, t.unpriced, coalesce((SELECT sum(l.qty) FROM booking_lines l WHERE l.booking_id = b.id), 0) AS pieces
		 FROM (SELECT x.booking_id, max(x.at) AS back_at FROM (SELECT booking_id, in_at AS at FROM assignments UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind <> 'out') x GROUP BY x.booking_id) o
		 JOIN bookings b ON b.id = o.booking_id AND b.status = 'returned'
		 JOIN (SELECT booking_id, sum(seconds) AS seconds, sum(1.0 * seconds * coalesce(hour_cents, 0) / 3600) AS cents, sum(CASE WHEN hour_cents IS NULL THEN 1 ELSE 0 END) AS unpriced
		       FROM ${TIME} WHERE removed_at IS NULL AND seconds > 0 GROUP BY booking_id) t ON t.booking_id = b.id
		 WHERE o.back_at >= ? AND o.back_at < ? ORDER BY b.id`, ...span(ctx)
	);
	return found.map((r) => ({
		id: Number(r.id), borrower_id: Number(r.borrower_id), back_at: String(r.back_at), seconds: Number(r.seconds), cents: Math.round(Number(r.cents)), unpriced: Number(r.unpriced), pieces: Number(r.pieces)
	}));
}
/** Each person's day at work: what they were clocked in for, and how much of it was on bookings. Seconds. */
async function days(ctx: FigureContext): Promise<Array<{ at: string; shift: number; on: number }>> {
	const shifts = await ctx.core.use<Array<{ staffId: number; in: string; out: string }>>('time-tracking', 'worked', { from: ctx.from.toISOString(), to: ctx.to.toISOString() });
	if (!shifts?.length) return [];
	const by = new Map<string, { at: string; shift: number; on: number }>(), key = (who: number, at: string) => `${who}:${toDay(new Date(at), ctx.zone)}`;
	for (const s of shifts) {
		const k = key(s.staffId, s.in), d = by.get(k) ?? { at: s.in, shift: 0, on: 0 };
		d.shift += (Date.parse(s.out) - Date.parse(s.in)) / 1000;
		by.set(k, d);
	}
	for (const r of await rows(ctx)) { const d = by.get(key(Number(r.staff_id), r.at)); if (d) d.on += Number(r.seconds); }
	return [...by.values()].map((d) => ({ ...d, on: Math.min(d.on, d.shift) }));
}

/** What was done: prep, checking in. */
export const dimensions: Dimension[] = [{ key: 'work', label: 'Kind of work', names: async (_ctx, keys) => Object.fromEntries(keys.map((k) => [k, { label: WORK[k as Work]?.label ?? k }])) }];
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'hours', section: 'staff', label: 'Hours on {bookings}', about: 'Staff time on {bookings}, on the day it was worked. Where nobody wrote it down it is read from their scans, which mostly reads too low.',
		unit: 'hours', by: BY, load: async (ctx) => (await rows(ctx)).map((r) => ({ at: r.at, value: Number(r.seconds) / 3600, in: inIt(r) }))
	},
	{
		key: 'cost', section: 'staff', label: 'What that time cost',
		about: 'Those hours, at what an hour of each person cost then. Hours of somebody whose cost isn’t known aren’t in it. It isn’t in “Profit”, which is only money in and out.',
		unit: 'money', permission: SEE_COST, by: BY, load: async (ctx) => (await rows(ctx)).filter((r) => r.hour_cents !== null).map((r) => ({ at: r.at, value: costOf(Number(r.seconds), Number(r.hour_cents)), in: inIt(r) }))
	},
	{
		key: 'piece', section: 'staff', label: 'Minutes for each piece', about: 'Staff time on {bookings} that came back in these days, shared over the pieces of {gear} on them.', average: true, good: 'down', by: ['booking', 'borrower'],
		load: async (ctx) => (await finished(ctx)).filter((r) => r.pieces > 0).map((r) => ({ at: r.back_at, value: r.seconds / 60, of: r.pieces, in: { booking: r.id, borrower: r.borrower_id } }))
	},
	{
		key: 'share', section: 'staff', label: 'Of clocked hours, on {bookings}', about: 'How much of the hours people clocked was on a {booking}. The rest is everything else there is to do, and quiet hours. Needs Time tracking.',
		unit: 'percent', good: 'up', load: async (ctx) => (await days(ctx)).map((d) => ({ at: d.at, value: d.on, of: d.shift }))
	},
	{
		key: 'elsewhere', section: 'staff', label: 'Clocked hours on nothing booked', about: 'Hours people clocked that weren’t on any {booking}. Needs Time tracking.',
		unit: 'hours', load: async (ctx) => (await days(ctx)).map((d) => ({ at: d.at, value: (d.shift - d.on) / 3600 }))
	}
];

const people = namesFrom('SELECT id, name AS label FROM borrowers WHERE id IN (?)');
async function named(ctx: FigureContext, list: Done[], cells: (r: Done) => Cell[]): Promise<Cell[][]> {
	const who = await people(ctx, list.map((r) => String(r.borrower_id)));
	return list.map((r) => [{ text: `#${r.id}`, href: bookingTime(r.id) }, { text: who[r.borrower_id]?.label ?? '', href: `/borrowers/${r.borrower_id}` }, ...cells(r)]);
}
const minutes = (r: { seconds: number; pieces: number }) => (r.pieces ? (Math.round((r.seconds / 60 / r.pieces) * 10) / 10).toLocaleString('en-US') : '—');

/** Gear by how long the bookings it was on took for each piece. */
async function byGear(ctx: FigureContext): Promise<Cell[][]> {
	const done = new Map((await finished(ctx)).filter((r) => r.pieces > 0).map((r) => [r.id, r]));
	const lines = await inParts([...done.keys()].map(String), (part, marks) => ctx.db.all<{ booking_id: number; kind: string; id: number; name: string }>(
		`SELECT DISTINCT l.booking_id, CASE WHEN l.model_id IS NULL THEN 'kit' ELSE 'model' END AS kind, coalesce(l.model_id, l.kit_model_id) AS id, coalesce(m.name, k.name) AS name
		 FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models k ON k.id = l.kit_model_id WHERE l.booking_id IN (${marks})`, ...part
	));
	const by = new Map<string, { name: string; kind: string; id: number; n: number; seconds: number; pieces: number }>();
	for (const l of lines) {
		const k = `${l.kind}:${Number(l.id)}`, b = done.get(Number(l.booking_id))!, g = by.get(k) ?? { name: l.name, kind: l.kind, id: Number(l.id), n: 0, seconds: 0, pieces: 0 };
		g.n++; g.seconds += b.seconds; g.pieces += b.pieces;
		by.set(k, g);
	}
	return [...by.values()].filter((g) => g.n >= 3).sort((a, b) => b.seconds / b.pieces - a.seconds / a.pieces).slice(0, 200)
		.map((g) => [{ text: g.name, href: g.kind === 'kit' ? `/kits/models/${g.id}` : `/models/${g.id}` }, g.n, minutes(g)]);
}
/** What each hour of work on a finished booking left over. */
async function perHour(ctx: FigureContext): Promise<Cell[][]> {
	const done = (await finished(ctx)).slice(-1000), left = new Map<number, number>();
	for (let i = 0; i < done.length; i += 100) for (const r of (await ctx.core.bookingResults?.(done.slice(i, i + 100).map((x) => x.id))) ?? []) if (r.marginCents !== null && !r.missing.length) left.set(r.bookingId, r.marginCents);
	const rate = (r: Done) => (left.get(r.id)! * 3600) / r.seconds;
	return named(ctx, done.filter((r) => left.has(r.id)).sort((a, b) => rate(a) - rate(b)).slice(0, 200), (r) => [timeWords(r.seconds), { cents: left.get(r.id)! }, { cents: Math.round(rate(r)) }]);
}

/** Its reports. */
export const reports: Report[] = [
	{
		key: 'time', section: 'staff', title: 'Staff time on {bookings}', about: 'Which {bookings}, {borrowers} and {gear} take the most work, and what an hour of it leaves over.', words: 'labor labour wages prep hours efficiency profitability',
		figures: ['hours', 'cost', 'piece'],
		parts: [{ title: 'Hours by kind of work', figure: 'hours', by: 'work' }, { title: 'Hours by {borrower}', figure: 'hours', by: 'borrower' }, { title: 'Hours by {booking}', figure: 'hours', by: 'booking' }],
		lists: [{
			key: 'slow', title: 'The most work for each piece', about: 'Finished {bookings}, the slowest first.', columns: ['{booking}', '{borrower}', 'Pieces', 'Time', 'Minutes a piece'], empty: 'No finished {booking} of these days has time on it.',
			load: async (ctx) => named(ctx, (await finished(ctx)).filter((r) => r.pieces > 0).sort((a, b) => b.seconds / b.pieces - a.seconds / a.pieces).slice(0, 200), (r) => [r.pieces, timeWords(r.seconds), minutes(r)])
		}, {
			key: 'gear', title: '{gear} on the slowest {bookings}', about: 'The time of a {booking} is shared evenly over its pieces, so this shows what to look into, not what one piece takes. Only what was on three or more.',
			columns: ['{gear}', '{bookings}', 'Minutes a piece'], empty: 'Nothing was on three finished {bookings} with time on them.', load: byGear
		}, {
			key: 'left', title: 'What each hour of work left over', about: 'The margin of a finished {booking}, for each hour staff spent on it, the least first. Only {bookings} of which everything is known.',
			columns: ['{booking}', '{borrower}', 'Time', 'Margin', 'For each hour'], empty: 'No finished {booking} of these days is fully known.', permission: 'profit.use', load: perHour
		}]
	},
	{
		key: 'paid', section: 'staff', title: 'Where paid hours go', about: 'The hours people clocked each day, and how much of that time they had on {bookings} the same day.', words: 'utilization utilisation idle overhead payroll efficiency capacity growth',
		figures: ['share', 'elsewhere', 'time-tracking.hours'], unfinished: async (ctx) => ((await ctx.core.installed()).includes('time-tracking') ? null : 'Clocked hours come from the Time tracking plugin, which isn’t installed.')
	}
];
