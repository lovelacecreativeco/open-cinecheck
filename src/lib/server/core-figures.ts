// The program's own figures, what they can be told apart by, and its own reports (opencinecheck.com/docs/plugins/dashboards), written to the same
// contract as a plugin's (Figure, Dimension and Report in plugin-api.ts). Counted from the records, never from the activity
// log, so a record brought in from an older program counts too.
import { dayText } from '../format.ts';
import { isNoEnd } from '../no-end.ts';
import { parseDay, toDay } from '../wall.ts';
import { addDays } from '../figures.ts';
import { leadFrom, namesFrom, span } from '../figure-names.ts';
import type { Dimension, Figure, FigureContext, FigureRow, HookContext, Report } from '../plugin-api.ts';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hourText = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const said = (of: Record<string, string>): Dimension['names'] => async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: of[k] ?? k }]));
const STATUS: Record<string, string> = { in_service: 'Ready to use', maintenance: 'In maintenance', lost: 'Lost', retired: 'Retired' };

/** What the program's own records can be told apart by. `weekday` and `hour` come from a row's time. */
export const DIMENSIONS: Dimension[] = [
	{ key: 'weekday', label: 'Day of the week', names: said(Object.fromEntries(WEEKDAYS.map((w, i) => [String(i + 1), w]))) },
	{ key: 'hour', label: 'Hour', names: said(Object.fromEntries(Array.from({ length: 24 }, (_, h) => [String(h), hourText(h)]))) },
	{ key: 'booking', label: '{booking}', permission: 'bookings', names: async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: `#${k}`, href: `/bookings/${k}` }])) },
	{
		key: 'borrower', label: '{borrower}', permission: 'borrowers', through: 'booking',
		lead: leadFrom('SELECT id, borrower_id AS v FROM bookings WHERE id IN (?)'),
		names: namesFrom('SELECT id, name AS label FROM borrowers WHERE id IN (?)', (id) => `/borrowers/${id}`)
	},
	{
		key: 'group', label: '{group}', through: 'borrower', lead: leadFrom('SELECT id, group_name AS v FROM borrowers WHERE id IN (?)'),
		names: async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: k }]))
	},
	{ key: 'item', label: 'Item', names: namesFrom('SELECT i.id, m.name || \' \' || i.code AS label FROM items i JOIN models m ON m.id = i.model_id WHERE i.id IN (?)', (id) => `/items/${id}`) },
	{
		key: 'model', label: 'Model', through: 'item', lead: leadFrom('SELECT id, model_id AS v FROM items WHERE id IN (?)'),
		names: namesFrom('SELECT id, name AS label FROM models WHERE id IN (?)', (id) => `/models/${id}`)
	},
	{
		key: 'category', label: 'Category', through: 'model', lead: leadFrom('SELECT id, category_id AS v FROM models WHERE id IN (?)'),
		names: namesFrom('SELECT id, name AS label FROM categories WHERE id IN (?)')
	},
	{
		key: 'location', label: 'Place', through: 'item', lead: leadFrom('SELECT id, location_id AS v FROM items WHERE id IN (?)'),
		names: namesFrom('SELECT id, name AS label FROM locations WHERE id IN (?)')
	},
	{ key: 'status', label: 'State', names: said(STATUS) },
	{ key: 'staff', label: 'Staff member', permission: 'staff', names: namesFrom('SELECT id, name AS label FROM staff WHERE id IN (?)') }
];

type Made = { id: number; borrower_id: number; at: string };
const bookingRow = (b: Made, more: Partial<FigureRow> = {}): FigureRow => ({ at: b.at, value: 1, in: { booking: b.id, borrower: b.borrower_id }, ...more });
/** Pieces handed over or taken back: one row for each scanned one, and one for each count of counted stock. */
async function moves(ctx: FigureContext, way: 'out' | 'in'): Promise<FigureRow[]> {
	const [a, b] = span(ctx), at = way === 'out' ? 'out_at' : 'in_at', who = way === 'out' ? 'out_by' : 'in_by';
	const items = await ctx.db.all<{ at: string; item_id: number; booking_id: number; staff: number | null }>(
		`SELECT ${at} AS at, item_id, booking_id, ${who} AS staff FROM assignments WHERE ${at} >= ? AND ${at} < ?`, a, b
	);
	const counted = await ctx.db.all<{ at: string; model_id: number; booking_id: number; staff: number | null; qty: number }>(
		`SELECT at, model_id, booking_id, staff_id AS staff, qty FROM bulk_moves WHERE kind = ? AND at >= ? AND at < ?`,
		way === 'out' ? 'out' : 'back', a, b
	);
	return [
		...items.map((r) => ({ at: r.at, value: 1, in: { item: r.item_id, booking: r.booking_id, staff: r.staff } })),
		...counted.map((r) => ({ at: r.at, value: Number(r.qty), in: { model: r.model_id, booking: r.booking_id, staff: r.staff } }))
	];
}
/** Everything on the register that isn't retired: single pieces, and counted stock by model. */
async function register(ctx: HookContext): Promise<{
	items: Array<{ id: number; model_id: number; location_id: number | null; status: string }>;
	stock: Array<{ id: number; on_hand: number; in_repair: number; location_id: number | null }>
}> {
	return {
		items: await ctx.db.all(`SELECT id, model_id, location_id, status FROM items WHERE status <> 'retired'`),
		stock: await ctx.db.all(`SELECT id, on_hand, in_repair, location_id FROM models WHERE tracking = 'bulk' AND on_hand > 0`)
	};
}
/** What pieces and one of each counted model are worth, asked a thousand at a time. */
async function worthOf(ctx: HookContext, items: number[], models: number[]): Promise<{ items: Record<number, number>; models: Record<number, number>; known: boolean }> {
	let known = false;
	const all = async (ids: number[], ask: (part: number[]) => Promise<{ values: Record<number, number>; known: boolean }>) => {
		const out: Record<number, number> = {};
		for (let i = 0; i < ids.length; i += 1000) { const r = await ask(ids.slice(i, i + 1000)); known ||= r.known; Object.assign(out, r.values); }
		return out;
	};
	return { items: await all(items, (p) => ctx.core.itemValues(p)), models: await all(models, (p) => ctx.core.modelValues(p)), known };
}
/** The last moment something came back on each finished booking whose last piece came back in these days. */
const finished = (ctx: FigureContext) => ctx.db.all<{ id: number; borrower_id: number; return_at: string; at: string }>(
	`SELECT b.id, b.borrower_id, b.return_at, x.at FROM bookings b JOIN (SELECT booking_id, max(at) AS at FROM (SELECT booking_id, in_at AS at FROM assignments WHERE in_at IS NOT NULL UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind = 'back') AS y GROUP BY booking_id) AS x ON x.booking_id = b.id
	 WHERE b.status = 'returned' AND x.at >= ? AND x.at < ?`, ...span(ctx));
/** The first time each person took something out in these days, and whether they ever had before. */
const cameBy = (ctx: FigureContext) => ctx.db.all<{ borrower_id: number; at: string; first: string }>(
	`SELECT b.borrower_id, min(CASE WHEN x.at >= ? THEN x.at END) AS at, min(x.at) AS first FROM (SELECT booking_id, out_at AS at FROM assignments WHERE out_at < ? UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind = 'out' AND at < ?) AS x JOIN bookings b ON b.id = x.booking_id GROUP BY b.borrower_id`, span(ctx)[0], span(ctx)[1], span(ctx)[1]).then((r) => r.filter((x) => x.at));

/** The program's own figures. */
export const FIGURES: Figure[] = [
	{ key: 'booked', section: 'bookings', label: '{bookings} made', about: 'Made in these days, for whenever they are. Cancelled ones aren’t counted.', good: 'up', by: [
		'booking', 'borrower', 'weekday', 'hour'
	], load: async (ctx) =>
		(await ctx.db.all<Made>(`SELECT id, borrower_id, created_at AS at FROM bookings WHERE status <> 'cancelled' AND created_at >= ? AND created_at < ?`, ...span(ctx))).map((b) => bookingRow(b)) },
	{ key: 'picked_up', section: 'bookings', label: '{bookings} picked up', about: 'Something was handed over in these days. Each counts once, on the first of them.', good: 'up', by: [
		'booking', 'borrower', 'weekday', 'hour'
	], load: async (ctx) =>
		(await ctx.db.all<Made>(
			`SELECT b.id, b.borrower_id, x.at FROM (SELECT booking_id, min(at) AS at FROM (SELECT booking_id, out_at AS at FROM assignments WHERE out_at >= ? AND out_at < ? UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind = 'out' AND at >= ? AND at < ?) AS y GROUP BY booking_id) AS x JOIN bookings b ON b.id = x.booking_id`,
			...span(ctx), ...span(ctx)
		)).map((b) => bookingRow(b)) },
	{
		key: 'returned', section: 'bookings', label: '{bookings} returned',
		about: 'Everything on them came back, and the last of it in these days.', by: ['booking', 'borrower', 'weekday', 'hour'],
		load: async (ctx) => (await finished(ctx)).map((b) => bookingRow(b))
	},
	{ key: 'late', section: 'bookings', label: 'Returned late', about: 'Out of what was returned in these days, how much came back on a later day than it was due. A few minutes late on the day isn’t late.', unit: 'percent', good: 'down', by: ['booking', 'borrower', 'weekday'], load: async (ctx) =>
		(await finished(ctx)).filter((b) => !isNoEnd(b.return_at)).map((b) => bookingRow(b, { value: toDay(new Date(b.at), ctx.zone) > toDay(new Date(b.return_at), ctx.zone) ? 1 : 0, of: 1 })) },
	{ key: 'cancelled', section: 'bookings', label: '{bookings} cancelled', about: 'Cancelled in these days. One removed by a clean-up of old records is no longer here to count.', good: 'down', by: ['booking', 'borrower', 'weekday'], load: async (ctx) =>
		(await ctx.db.all<Made>(
			`SELECT b.id, b.borrower_id, x.at FROM (SELECT entity_id, max(at) AS at FROM audit_log WHERE action = 'booking_cancelled' AND entity = 'booking' AND at >= ? AND at < ? GROUP BY entity_id) AS x JOIN bookings b ON b.id = x.entity_id WHERE b.status = 'cancelled'`,
			...span(ctx)
		)).map((b) => bookingRow(b)) },
	{ key: 'no_show', section: 'bookings', label: 'Never picked up', about: 'They were to be picked up in these days, their time has gone by, and nobody came.', good: 'down', by: ['booking', 'borrower', 'weekday'], load: async (ctx) =>
		(await ctx.db.all<Made>(
			`SELECT id, borrower_id, pickup_at AS at FROM bookings b WHERE status = 'reserved' AND return_at <= ? AND pickup_at >= ? AND pickup_at < ? AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id) AND NOT EXISTS (SELECT 1 FROM bulk_moves m WHERE m.booking_id = b.id)`,
			ctx.now.toISOString(), ...span(ctx)
		)).map((b) => bookingRow(b)) },
	{ key: 'lead_days', section: 'bookings', label: 'Booked ahead', about: 'How long before pickup, on average, for what was made in these days.', unit: 'days', average: true, by: ['booking', 'borrower', 'weekday'], load: async (ctx) =>
		(await ctx.db.all<Made & { pickup_at: string }>(
			`SELECT id, borrower_id, created_at AS at, pickup_at FROM bookings WHERE status <> 'cancelled' AND created_at >= ? AND created_at < ?`,
			...span(ctx)
		)).map((b) => bookingRow(b, { value: Math.max(0, +new Date(b.pickup_at) - +new Date(b.at)) / 864e5, of: 1 })) },
	{ key: 'length_days', section: 'bookings', label: 'How long they are', about: 'From pickup to return, on average, for what was made in these days. One with no end date isn’t in it.', unit: 'days', average: true, by: ['booking', 'borrower', 'weekday'], load: async (ctx) =>
		(await ctx.db.all<Made & { pickup_at: string; return_at: string }>(
			`SELECT id, borrower_id, created_at AS at, pickup_at, return_at FROM bookings WHERE status <> 'cancelled' AND created_at >= ? AND created_at < ?`,
			...span(ctx)
		)).filter((b) => !isNoEnd(b.return_at)).map((b) => bookingRow(b, { value: (+new Date(b.return_at) - +new Date(b.pickup_at)) / 864e5, of: 1 })) },
	{ key: 'coming', section: 'bookings', label: '{bookings} ahead', about: 'Reserved now, with their pickup still to come.', now: true, by: ['booking', 'borrower'], load: async (ctx) =>
		(await ctx.db.all<{ id: number; borrower_id: number }>(
			`SELECT id, borrower_id FROM bookings WHERE status = 'reserved' AND pickup_at > ?`, ctx.now.toISOString()
		)).map((b) => ({ value: 1, in: { booking: b.id, borrower: b.borrower_id } })) },
	{ key: 'overdue', section: 'bookings', label: 'Overdue now', about: 'Out, and past the time they were due. What was dropped off and still has to be scanned isn’t in it.', now: true, good: 'down', by: ['booking', 'borrower'], load: async (ctx) =>
		(await ctx.db.all<{ id: number; borrower_id: number }>(
			`SELECT id, borrower_id FROM bookings WHERE status = 'out' AND dropped_at IS NULL AND return_at < ?`, ctx.now.toISOString()
		)).map((b) => ({ value: 1, in: { booking: b.id, borrower: b.borrower_id } })) },

	{
		key: 'pieces_out', section: 'gear', label: 'Pieces handed over',
		about: 'Every piece handed over in these days, and the pieces of counted stock. One that went out twice counts twice.', good: 'up',
		by: ['item', 'booking', 'staff', 'weekday', 'hour'], load: (ctx) => moves(ctx, 'out')
	},
	{
		key: 'pieces_back', section: 'gear', label: 'Pieces taken back',
		about: 'Every piece that came back in these days, and the pieces of counted stock.',
		by: ['item', 'booking', 'staff', 'weekday', 'hour'], load: (ctx) => moves(ctx, 'in')
	},
	{
		key: 'time_out', section: 'gear', label: 'Share of the time out',
		about: 'Of all the hours each piece was here to use in these days, nights and weekends too, how many it was with somebody. Counted stock isn’t in it.',
		unit: 'percent', good: 'up', by: ['model', 'weekday'], load: timeOut
	},
	{
		key: 'none_left', section: 'gear', label: 'Days with none left',
		about: 'Days on which every piece of a model was with somebody at the same moment. Each model counts by itself, one in repair counts as here, and counted stock isn’t in it.',
		good: 'down', by: ['model', 'weekday'], load: noneLeft
	},
	{ key: 'out_now', section: 'gear', label: 'Pieces out now', about: 'With somebody at this moment, counted stock with them.', now: true, by: ['item', 'booking'], async load(ctx) {
		const items = await ctx.db.all<{ item_id: number; booking_id: number }>('SELECT item_id, booking_id FROM assignments WHERE in_at IS NULL');
		const stock = await ctx.db.all<{ model_id: number; booking_id: number; n: number }>(
			`SELECT model_id, booking_id, sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END) AS n FROM bulk_moves GROUP BY model_id, booking_id HAVING sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END) > 0`
		);
		return [...items.map((r) => ({ value: 1, in: { item: r.item_id, booking: r.booking_id } })), ...stock.map((r) => ({ value: Number(r.n), in: { model: r.model_id, booking: r.booking_id } }))];
	} },
	{ key: 'pieces', section: 'gear', label: 'Pieces', about: 'Everything on the register that isn’t retired, counted stock with it.', now: true, by: ['item', 'status'], async load(ctx) {
		const r = await register(ctx);
		return [
			...r.items.map((i) => ({ value: 1, in: { item: i.id, model: i.model_id, location: i.location_id, status: i.status } })),
			...r.stock.flatMap((m) =>
				[
					{ value: Number(m.on_hand) - Number(m.in_repair), in: { model: m.id, location: m.location_id, status: 'in_service' } },
					...(Number(m.in_repair) ? [{ value: Number(m.in_repair), in: { model: m.id, location: m.location_id, status: 'maintenance' } }] : [])
				])
		];
	} },
	{ key: 'worth', section: 'gear', label: 'What it is worth', about: 'At replacement value: the Value kept for each piece or its model. What is lost or retired isn’t in it, nor what has no value set.', unit: 'money', now: true, permission: 'catalog', by: ['item', 'status'], async load(ctx) {
		const r = await register(ctx), here = r.items.filter((i) => i.status !== 'lost'), w = await worthOf(ctx, here.map((i) => Number(i.id)), r.stock.map((m) => Number(m.id)));
		return [
			...here.flatMap((i) => (w.items[Number(i.id)] === undefined ? [] : [{ value: w.items[Number(i.id)], in: { item: i.id, model: i.model_id, location: i.location_id, status: i.status } }])),
			...r.stock.flatMap((m) => (w.models[Number(m.id)] === undefined ? [] : [{ value: w.models[Number(m.id)] * Number(m.on_hand), in: { model: m.id, location: m.location_id, status: 'in_service' } }]))
		];
	} },

	{ key: 'new_people', section: 'people', label: 'New {borrowers}', about: 'Added in these days, by hand, from a spreadsheet or by themselves.', good: 'up', by: ['borrower'], load: async (ctx) =>
		(await ctx.db.all<{ id: number; at: string }>(
			'SELECT id, created_at AS at FROM borrowers WHERE created_at >= ? AND created_at < ?', ...span(ctx)
		)).map((b) => ({ at: b.at, value: 1, in: { borrower: b.id } })) },
	{
		key: 'active_people', section: 'people', label: '{borrowers} who took something out',
		about: 'Each counts once, on the first day they did in these days.', good: 'up', by: ['borrower'],
		load: async (ctx) => (await cameBy(ctx)).map((b) => ({ at: b.at, value: 1, in: { borrower: b.borrower_id } }))
	},
	{
		key: 'came_back', section: 'people', label: 'Who had been before',
		about: 'Of the people who took something out in these days, how many had done so before them.', unit: 'percent', good: 'up',
		by: ['borrower'],
		load: async (ctx) => (await cameBy(ctx)).map((b) => ({ at: b.at, value: b.first < span(ctx)[0] ? 1 : 0, of: 1, in: { borrower: b.borrower_id } }))
	}
];

/** Income, costs and what is left: made of what every installed plugin says is one of them (`counts`), so their `sum` is
 *  filled in when the reports are read. */
const PROFIT: Figure[] = [
	{ key: 'income', section: 'profit', label: 'Income', about: 'What was invoiced for the work, before tax and less credit notes.', unit: 'money', good: 'up', sum: [] },
	{
		key: 'costs', section: 'profit', label: 'What the work cost',
		about: 'Gear rented in, owners’ shares, project and service costs, deliveries and repairs. Wages and gear you bought aren’t in it.',
		unit: 'money', good: 'down', sum: []
	},
	{ key: 'profit', section: 'profit', label: 'Profit', about: 'Income less what the work cost. Wages and gear you bought aren’t in it.', unit: 'money', good: 'up', sum: [] },
	{ key: 'margin', section: 'profit', label: 'Margin', about: 'Profit as a share of the income of the same days.', unit: 'percent', good: 'up', sum: [['profit', 1]], over: 'income', needs: 'costs' }
];
FIGURES.push(...PROFIT);

/** Hours out of hours here, for each day: by model when somebody asks for it, in one sum otherwise. */
async function timeOut(ctx: FigureContext): Promise<FigureRow[]> {
	const [a, b] = span(ctx), H = 36e5, byModel = ctx.by.includes('model'), to = Math.min(+ctx.to, +ctx.now);
	if (to <= +ctx.from) return [];
	const pieces = await ctx.db.all<{ id: number; model_id: number; created_at: string }>(
		`SELECT id, model_id, created_at FROM items WHERE status IN ('in_service', 'maintenance') AND created_at < ?`, b
	);
	const out = await ctx.db.all<{ item_id: number; out_at: string; in_at: string | null }>('SELECT item_id, out_at, in_at FROM assignments WHERE out_at < ? AND (in_at IS NULL OR in_at > ?)', b, a);
	// The days as moments: midnight on the wall, so a day when the clocks change has 23 or 25 hours.
	const edges: Array<{ day: string; from: number; to: number }> = [];
	for (let d = toDay(ctx.from, ctx.zone); edges.length < 4000; ) {
		const next = addDays(d, 1), from = Math.max(+ctx.from, +parseDay(d, ctx.zone)!), end = Math.min(to, +parseDay(next, ctx.zone)!);
		if (from >= to) break;
		edges.push({ day: d, from, to: end });
		d = next;
	}
	const sums = new Map<string, FigureRow>(), model = new Map(pieces.map((p) => [Number(p.id), Number(p.model_id)]));
	const add = (from: number, until: number, m: number, as: 'value' | 'of') => {
		let lo = 0, hi = edges.length - 1;
		while (lo < hi) { const mid = (lo + hi) >> 1; if (edges[mid].to <= from) lo = mid + 1; else hi = mid; }
		for (let i = lo; i < edges.length && edges[i].from < until; i++) {
			const e = edges[i], n = (Math.min(until, e.to) - Math.max(from, e.from)) / H, k = byModel ? `${i} ${m}` : String(i);
			if (n <= 0) continue;
			let row = sums.get(k);
			if (!row) sums.set(k, (row = { at: e.day, value: 0, of: 0, in: byModel ? { model: m } : {} }));
			row[as] = (row[as] ?? 0) + n;
		}
	};
	const since = new Map(pieces.map((p) => [Number(p.id), Math.max(+new Date(p.created_at), +ctx.from)]));
	for (const p of pieces) add(since.get(Number(p.id))!, to, Number(p.model_id), 'of');
	for (const x of out) if (model.has(Number(x.item_id))) add(
		Math.max(+new Date(x.out_at), since.get(Number(x.item_id))!), Math.min(x.in_at ? +new Date(x.in_at) : to, to),
		model.get(Number(x.item_id))!, 'value'
	);
	return [...sums.values()];
}

/** The days on which a model had a moment with nothing of it on the shelf: one row for each model and day. */
async function noneLeft(ctx: FigureContext): Promise<FigureRow[]> {
	const [a, b] = span(ctx), to = Math.min(+ctx.to, +ctx.now);
	if (to <= +ctx.from) return [];
	const pieces = await ctx.db.all<{ id: number; model_id: number; created_at: string }>(
		`SELECT id, model_id, created_at FROM items WHERE status IN ('in_service', 'maintenance') AND created_at < ?`, b
	);
	const out = await ctx.db.all<{ item_id: number; out_at: string; in_at: string | null }>('SELECT item_id, out_at, in_at FROM assignments WHERE out_at < ? AND (in_at IS NULL OR in_at > ?)', b, a);
	const from = +ctx.from, model = new Map(pieces.map((p) => [Number(p.id), Number(p.model_id)]));
	// For each model, when one more is on the shelf and when one fewer.
	const changes = new Map<number, Array<[at: number, by: 1 | -1]>>();
	const note = (m: number, at: number, by: 1 | -1) => { const l = changes.get(m); if (l) l.push([at, by]); else changes.set(m, [[at, by]]); };
	const since = new Map(pieces.map((p) => [Number(p.id), Math.max(+new Date(p.created_at), from)]));
	for (const p of pieces) note(Number(p.model_id), since.get(Number(p.id))!, 1);
	for (const x of out) {
		const m = model.get(Number(x.item_id)), start = Math.max(+new Date(x.out_at), since.get(Number(x.item_id)) ?? 0), end = x.in_at ? +new Date(x.in_at) : to;
		if (m === undefined || end <= start || start >= to) continue;
		note(m, start, -1);
		if (end < to) note(m, end, 1);
	}
	const rows: FigureRow[] = [];
	for (const [m, list] of changes) {
		// At the same moment what comes back counts before what goes out: one piece handed on at once was there.
		list.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
		let here = 0, last = '';
		for (const [i, [at, by]] of list.entries()) {
			here += by;
			const until = list[i + 1]?.[0] ?? to;
			if (here > 0 || until <= at) continue;
			const end = toDay(new Date(until - 1), ctx.zone);
			for (let d = toDay(new Date(at), ctx.zone); d <= end; d = addDays(d, 1)) if (d > last) { rows.push({ at: d, value: 1, in: { model: m } }); last = d; }
		}
	}
	return rows;
}

/** Gear that was here before these days began and that nobody took out in them, the most valuable first. */
async function idle(ctx: FigureContext) {
	const [a, b] = span(ctx);
	const r = await register(ctx),
		used = new Set((await ctx.db.all<{ m: number }>(
			`SELECT DISTINCT i.model_id AS m FROM assignments a JOIN items i ON i.id = a.item_id WHERE a.out_at < ? AND (a.in_at IS NULL OR a.in_at > ?) UNION SELECT DISTINCT model_id FROM bulk_moves WHERE kind = 'out' AND at >= ? AND at < ?`,
			b, a, a, b
		)).map((x) => Number(x.m)));
	const old = new Set((await ctx.db.all<{ id: number }>(`SELECT id FROM items WHERE status = 'in_service' AND created_at < ?`, a)).map((x) => Number(x.id)));
	const stock = new Set((await ctx.db.all<{ id: number }>(`SELECT id FROM models WHERE tracking = 'bulk' AND on_hand > 0 AND created_at < ?`, a)).map((x) => Number(x.id)));
	const last = new Map((await ctx.db.all<{ m: number; at: string }>(
		`SELECT x.m, max(x.at) AS at FROM (SELECT i.model_id AS m, a.out_at AS at FROM assignments a JOIN items i ON i.id = a.item_id UNION ALL SELECT model_id, at FROM bulk_moves WHERE kind = 'out') AS x GROUP BY x.m`
	)).map((x) => [Number(x.m), x.at]));
	const models = new Map((await ctx.db.all<{ id: number; name: string; category: string | null }>(
		'SELECT m.id, m.name, c.name AS category FROM models m LEFT JOIN categories c ON c.id = m.category_id'
	)).map((m) => [Number(m.id), m]));
	const held = new Map<number, { n: number; items: number[] }>();
	for (const i of r.items) {
		const m = Number(i.model_id);
		if (used.has(m) || !old.has(Number(i.id))) continue;
		const h = held.get(m) ?? { n: 0, items: [] };
		h.n++;
		h.items.push(Number(i.id));
		held.set(m, h);
	}
	for (const m of r.stock) if (!used.has(Number(m.id)) && stock.has(Number(m.id))) held.set(Number(m.id), { n: Number(m.on_hand), items: [] });
	const w = await worthOf(ctx, [...held.values()].flatMap((h) => h.items), [...held].filter(([, h]) => !h.items.length).map(([id]) => id));
	return [...held].map(([id, h]) => ({ m: models.get(id)!, id, n: h.n, last: last.get(id), cents: h.items.length ? h.items.reduce((t, i) => t + (w.items[i] ?? 0), 0) : (w.models[id] ?? 0) * h.n }))
		.sort((x, y) => y.cents - x.cents || y.n - x.n || x.m.name.localeCompare(y.m.name))
		.map((x) => [{ text: x.m.name, href: `/models/${x.id}` }, x.m.category ?? 'None', x.n, x.last ? dayText(x.last) : 'Never', x.cents ? { cents: x.cents } : 'Not set']);
}

/** The program's own reports. */
export const REPORTS: Report[] = [
	{ key: 'bookings', section: 'bookings', title: 'Overview', about: 'How many were made, picked up and cancelled, when, and for whom.', words: 'busy week hour day checkout rental reservation no-show',
		figures: ['booked', 'picked_up', 'cancelled', 'no_show', 'coming'],
		parts: [
			{ title: 'Picked up by day of the week', figure: 'picked_up', by: 'weekday' },
			{ title: 'Picked up by hour', figure: 'picked_up', by: 'hour' }, { title: 'Picked up by {group}', figure: 'picked_up', by: 'group' },
			{ title: 'Picked up by {borrower}', figure: 'picked_up', by: 'borrower' }
		] },
	{ key: 'returns', section: 'bookings', title: 'Returns and lateness', about: 'What came back, how much of it late, and who with.', words: 'overdue on time punctual',
		figures: ['late', 'returned', 'pieces_back', 'overdue'],
		parts: [
			{ title: 'Late by {group}', figure: 'late', by: 'group' }, { title: 'Late by {borrower}', figure: 'late', by: 'borrower' },
			{ title: 'Late by day of the week', figure: 'late', by: 'weekday' }
		],
		lists: [{ key: 'late', title: 'Returned late', columns: [
			'{booking}', '{borrower}', 'Due', 'Came back', 'Days late'
		], permission: 'borrowers', empty: 'Nothing came back late in these days.', async load(ctx) {
			const rows = (await finished(ctx)).filter((b) => !isNoEnd(b.return_at) && toDay(new Date(b.at), ctx.zone) > toDay(new Date(b.return_at), ctx.zone));
			const names = await namesFrom('SELECT id, name AS label FROM borrowers WHERE id IN (?)')(ctx, rows.map((r) => String(r.borrower_id)));
			const days = (b: { at: string; return_at: string }) =>
				Math.round((Date.parse(`${toDay(new Date(b.at), ctx.zone)}T12:00:00Z`) - Date.parse(`${toDay(new Date(b.return_at), ctx.zone)}T12:00:00Z`)) / 864e5);
			return rows.sort((x, y) => days(y) - days(x) || y.at.localeCompare(x.at)).map((b) =>
				[{ text: `#${b.id}`, href: `/bookings/${b.id}` }, { text: names[String(b.borrower_id)]?.label ?? '', href: `/borrowers/${b.borrower_id}` }, dayText(b.return_at), dayText(b.at), days(b)]);
		} }] },
	{ key: 'planning', section: 'bookings', title: 'How far ahead, how long', about: 'How long before pickup people book, and for how many days.', words: 'lead time duration average', figures: ['lead_days', 'length_days', 'booked'],
		parts: [{ title: 'Booked ahead by {group}', figure: 'lead_days', by: 'group' }, { title: 'How long by {group}', figure: 'length_days', by: 'group' }] },
	{ key: 'use', section: 'gear', title: 'What is used', about: 'What goes out most, and how much of the time it is out.', words: 'utilization occupancy popular most borrowed top',
		figures: ['pieces_out', 'time_out', 'out_now'],
		parts: [
			{ title: 'Handed over by model', figure: 'pieces_out', by: 'model' },
			{ title: 'Handed over by category', figure: 'pieces_out', by: 'category' },
			{ title: 'Share of the time out, by model', figure: 'time_out', by: 'model' },
			{ title: 'Share of the time out, by category', figure: 'time_out', by: 'category' }
		] },
	{ key: 'short', section: 'gear', title: 'What is often all out', about: 'Gear with nothing left on the shelf, and on how many days: what to buy more of.', words: 'shortage buy more demand fully booked bottleneck too few', figures: ['none_left', 'time_out'],
		parts: [
			{ title: 'Days with none left, by model', figure: 'none_left', by: 'model' }, { title: 'Days with none left, by category', figure: 'none_left', by: 'category' },
			{ title: 'Days with none left, by day of the week', figure: 'none_left', by: 'weekday' }
		] },
	{ key: 'idle', section: 'gear', title: 'What nobody takes out', about: 'Gear that stood on the shelf all these days, the most valuable first.', words: 'never unused sell surplus dead stock', figures: ['pieces_out', 'pieces'],
		lists: [{
			key: 'idle', title: 'Nobody took these out', about: 'What was here before these days began, and is ready to go out now.',
			columns: ['Model', 'Category', 'Here', 'Last out', 'Worth'],
			empty: 'Everything went out at least once, or came after these days began.', load: idle
		}] },
	{ key: 'stock', section: 'gear', title: 'What there is', about: 'How many pieces there are, where, in what state, and what they are worth.', words: 'inventory value insurance asset count location', figures: ['pieces', 'worth', 'out_now'],
		parts: [
			{ title: 'Pieces by category', figure: 'pieces', by: 'category' }, { title: 'Pieces by state', figure: 'pieces', by: 'status' },
			{ title: 'Pieces by place', figure: 'pieces', by: 'location' }, { title: 'Worth by category', figure: 'worth', by: 'category' },
			{ title: 'Worth by model', figure: 'worth', by: 'model' }
		] },
	{ key: 'people', section: 'people', title: 'Who comes', about: 'New people, people who come back, and who takes out most.', words: 'customers clients students recurring retention', figures: [
		'active_people', 'new_people', 'came_back'
	],
		parts: [
			{ title: 'Who took something out, by {group}', figure: 'active_people', by: 'group' },
			{ title: 'Pieces handed over by {borrower}', figure: 'pieces_out', by: 'borrower' },
			{ title: 'New by {group}', figure: 'new_people', by: 'group' }
		] },
	{ key: 'quiet', section: 'people', title: 'Who stopped coming', about: 'People who used to take gear out and haven’t in these days.', words: 'inactive lapsed lost churn win back', figures: ['active_people', 'came_back'],
		lists: [{ key: 'quiet', title: 'Not here in these days', permission: 'borrowers', columns: [
			'{borrower}', '{group}', 'Times before', 'Last time'
		], empty: 'Everybody who came before came again in these days.', async load(ctx) {
			const rows = await ctx.db.all<{ id: number; name: string; group_name: string; n: number; at: string }>(
				`SELECT br.id, br.name, br.group_name, count(DISTINCT b.id) AS n, max(x.at) AS at FROM (SELECT booking_id, out_at AS at FROM assignments UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind = 'out') AS x JOIN bookings b ON b.id = x.booking_id JOIN borrowers br ON br.id = b.borrower_id GROUP BY br.id, br.name, br.group_name HAVING max(x.at) < ? ORDER BY count(DISTINCT b.id) DESC, max(x.at) DESC LIMIT 5000`,
				span(ctx)[0]
			);
			return rows.map((r) => [{ text: r.name, href: `/borrowers/${r.id}` }, r.group_name || 'None', Number(r.n), dayText(r.at)]);
		} }] },
	{ key: 'profit', section: 'profit', title: 'Overview', about: 'What came in for the work, what it cost, and what is left.', words: 'margin profitability net gross result', figures: ['profit', 'income', 'costs', 'margin'],
		parts: [
			{ title: 'Profit by {borrower}', figure: 'profit', by: 'borrower' }, { title: 'Profit by {group}', figure: 'profit', by: 'group' },
			{ title: 'Profit by {booking}', figure: 'profit', by: 'booking' }, { title: 'Margin by {borrower}', figure: 'margin', by: 'borrower' }
		] },
	{ key: 'counter', section: 'staff', title: 'At the counter', about: 'How much is handed over and taken back, by whom and at what hour: when to have more people there.', words: 'employees team workload shift hours busiest', figures: ['pieces_out', 'pieces_back'],
		parts: [
			{ title: 'Handed over by hour', figure: 'pieces_out', by: 'hour' },
			{ title: 'Taken back by hour', figure: 'pieces_back', by: 'hour' },
			{ title: 'Handed over by staff member', figure: 'pieces_out', by: 'staff' },
			{ title: 'Taken back by staff member', figure: 'pieces_back', by: 'staff' }
		] }
];
