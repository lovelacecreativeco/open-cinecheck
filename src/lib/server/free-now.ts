// What is free, now and between two times: what is in service, less what is out, promised or set aside. Reads only.
// One of the parts of custody.ts, which everything else imports from.
import { sql } from 'kysely';
import { all, get, type Store } from './db.ts';
import { type Demand } from '../availability.ts';
import { freeUnits } from '../custody-rules.ts';
import { KIN, NO_OPTION, stockFree, type Caps, type StockDemand } from '../stock.ts';
import type { BookingStatus } from '../types/booking.ts';
import { availabilityLimit, gearSets, stockSupply } from './plugins.ts';
import { gapMinutes } from './rules.ts';
import { BACK_ON_LINE, OUT_ON_LINE } from './out-sql.ts';


/** What a line asks for: a model (with one of its options, or `optionId` null/left out for any option), or a kit
 *  model. Calls from before options (no `optionId`) mean "any option", which for a model without options is all of it. */
export type Target = { modelId: number; optionId?: number | null } | { kitModelId: number };
/** Whether a line asks for a model, not a kit. */
export const isModel = (t: Target): t is { modelId: number; optionId?: number | null } => 'modelId' in t;
/** The option a line asks for; null for any. */
export const optOf = (t: Target) => (isModel(t) ? (t.optionId ?? null) : null);

/** A booking refused in words. `field`: the time it is about (a plugin's opening hours), for the form to mark. */
export class Refusal extends Error {
	field?: 'pickup' | 'return';
	/** The rules (core and plugins) that refused, each named: staff who may can allow these once. */
	refused?: RuleRefusal[];
	constructor(message: string, field?: 'pickup' | 'return', refused?: RuleRefusal[]) {
		super(message);
		this.field = field;
		this.refused = refused;
	}
}

/** One rule that refused a booking: which (a core rule's name or a plugin's), and what it said. */
export interface RuleRefusal { source: string; message: string; field?: 'pickup' | 'return' | 'gear'; /** A plugin whose check failed: never allowed once. */ failed?: true }

/** How a model is kept (opencinecheck.com/docs/catalog/counted-stock): each piece labeled, or counted; its options and their group's name. */
export interface ModelStock { id: number; name: string; tracking: 'serial' | 'bulk'; label: string; options: number; code: string | null }
/** How a model is kept: each with a label or by count, and whether it has options. */
export async function modelStock(modelId: number, s?: Store): Promise<ModelStock | undefined> {
	return await get<ModelStock>(
		sql`SELECT m.id, m.name, m.tracking, m.option_label AS label, m.code, (SELECT count(*) FROM model_options o WHERE o.model_id = m.id) AS options FROM models m WHERE m.id = ${modelId}`,
		s
	);
}

/** Stock lent to a labeled model for a time (plugins' `stockSupply`, src/lib/plugin-api.md "Stock lent for a time"): each
 *  lot is a bucket of its own (`-key`) standing in for its option (`kin`). `count` is what of it counts now: units not
 *  arrived yet, plus its items that are in service and loose. `items` maps each of its live items to the bucket the
 *  item would otherwise be counted in. Counted models are never lent. No plugin lending: []. */
export interface Lot { bucket: number; kin: number; count: number; start: Date; end: Date; items: Map<number, number> }
/**
 * Gear that is here only for some of the time, such as a subrental, as the count needs to see it.
 * @param modelId A model.
 * @returns One for each lot, with its times. Empty for counted stock, and when none of it is here for a time only.
 */
export async function lotsOf(modelId: number, s?: Store): Promise<Lot[]> {
	const sup = await stockSupply(s, modelId);
	if (!sup.length) return [];
	if ((await get<{ t: string }>(sql`SELECT tracking AS t FROM models WHERE id = ${modelId}`, s))?.t !== 'serial') return [];
	const ids = [...new Set(sup.flatMap((e) => e.itemIds))];
	const live = new Map<number, number>();
	if (ids.length)
		for (const r of await all<{ id: number; b: number }>(
			sql`SELECT id, coalesce(option_id, 0) AS b FROM items WHERE id IN (${sql.join(ids)}) AND model_id = ${modelId} AND status = 'in_service' AND kit_id IS NULL`,
			s
		))
			live.set(Number(r.id), Number(r.b));
	const seen = new Set<number>();
	return sup.map((e) => {
		const items = new Map<number, number>();
		for (const id of e.itemIds) if (live.has(id) && !seen.has(id)) { seen.add(id); items.set(id, live.get(id)!); }
		return { bucket: -e.key, kin: e.optionId ?? NO_OPTION, count: Math.max(0, e.qty - e.itemIds.length) + items.size, start: new Date(e.start), end: new Date(e.end), items };
	});
}
/** The far ends of time, for the demands that hold a lot outside its dates. */
const EPOCH = new Date(0);
const FOREVER = new Date(8.64e15);
/** A lot held outside its dates, as two demands fixed to its bucket: only a line wholly inside the dates can take it. */
export function lotHolds(lots: Lot[]): StockDemand[] {
	return lots.flatMap((l) => (l.count > 0 ? [{ qty: l.count, option: l.bucket, start: EPOCH, end: l.start }, { qty: l.count, option: l.bucket, start: l.end, end: FOREVER }] : []));
}
/** The bucket an item counts in: its lot's when it is lent, else its option's. */
export async function bucketOfItem(itemId: number, modelId: number, optionId: number | null, s?: Store): Promise<number> {
	for (const l of await lotsOf(modelId, s)) if (l.items.has(itemId)) return l.bucket;
	return optionId ?? NO_OPTION;
}

/**
 * In service per bucket (an option's id, or NO_OPTION): loose in-service items, or what is counted on hand less
 * what is in repair. Every option of the model is listed, with 0 when it has none. Stock lent for a time is in
 * buckets of its own (lotsOf), with `caps[KIN]` saying what each stands in for.
 * @param modelId A model counted by number or by label.
 * @returns How many by bucket. Empty for a model that isn't there.
 */
export async function capsOf(modelId: number, s?: Store): Promise<Caps> {
	const m = await get<{ tracking: string; on_hand: number; in_repair: number }>(sql`SELECT tracking, on_hand, in_repair FROM models WHERE id = ${modelId}`, s);
	if (!m) return {};
	const caps: Caps = {};
	const opts = await all<{ id: number; on_hand: number; in_repair: number }>(sql`SELECT id, on_hand, in_repair FROM model_options WHERE model_id = ${modelId}`, s);
	if (m.tracking === 'bulk') {
		if (m.on_hand > 0 || !opts.length) caps[NO_OPTION] = Math.max(0, m.on_hand - m.in_repair);
		for (const o of opts) caps[o.id] = Math.max(0, o.on_hand - o.in_repair);
		return caps;
	}
	for (const o of opts) caps[o.id] = 0;
	for (const r of await all<{ b: number; n: number }>(
		sql`SELECT coalesce(option_id, 0) AS b, count(*) AS n FROM items WHERE model_id = ${modelId} AND status = 'in_service' AND kit_id IS NULL GROUP BY coalesce(option_id, 0)`,
		s
	))
		caps[Number(r.b)] = Number(r.n);
	if (!opts.length && caps[NO_OPTION] === undefined) caps[NO_OPTION] = 0;
	const lots = await lotsOf(modelId, s);
	if (lots.length) {
		const kin: Record<number, number> = {};
		for (const l of lots) {
			for (const b of l.items.values()) caps[b] = Math.max(0, (caps[b] ?? 0) - 1);
			caps[l.bucket] = l.count;
			kin[l.bucket] = l.kin;
		}
		caps[KIN] = kin;
	}
	return caps;
}

/** What is out now on each live line of a model, by bucket: open items, or counted pieces not back. */
async function openByBucket(modelId: number, s?: Store): Promise<Map<number, Record<number, number>>> {
	const rows = await all<{ line_id: number; b: number; n: number }>(
		sql`SELECT a.line_id, coalesce(i.option_id, 0) AS b, count(*) AS n FROM assignments a JOIN items i ON i.id = a.item_id JOIN booking_lines l ON l.id = a.line_id
		    WHERE l.model_id = ${modelId} AND a.in_at IS NULL GROUP BY a.line_id, coalesce(i.option_id, 0)
		    UNION ALL
		    SELECT bm.line_id, coalesce(bm.option_id, 0) AS b, sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END) AS n FROM bulk_moves bm
		    WHERE bm.model_id = ${modelId} GROUP BY bm.line_id, coalesce(bm.option_id, 0)`,
		s
	);
	const out = new Map<number, Record<number, number>>();
	for (const r of rows) {
		if (!(Number(r.n) > 0)) continue;
		const m = out.get(r.line_id) ?? {};
		m[Number(r.b)] = (m[Number(r.b)] ?? 0) + Number(r.n);
		out.set(r.line_id, m);
	}
	return out;
}

/**
 * Every live line of a model, as what it still holds (booked less what came back), its option and what of it is
 * out now, by bucket.
 * @param modelId A model counted by number or by label.
 * @param gap Minutes each keeps free after it comes back.
 * @returns Late gear counts as held until it is back.
 */
export async function stockDemands(modelId: number, s?: Store, now = new Date(), gap = 0): Promise<StockDemand[]> {
	const rows = await all<{ id: number; booking_id: number; option_id: number | null; qty: number; pickup_at: string; return_at: string; status: BookingStatus }>(
		sql`SELECT l.id, l.booking_id, l.option_id, l.qty - ${BACK_ON_LINE} AS qty, b.pickup_at, b.return_at, b.status
		    FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE l.model_id = ${modelId} AND b.status IN ('reserved', 'out')`,
		s
	);
	const open = rows.some((r) => r.status === 'out') ? await openByBucket(modelId, s) : new Map();
	const lots = await lotsOf(modelId, s);
	// A lent item that is out stays in its lot's bucket.
	const lent = new Map<number, { lot: number; was: number }>();
	for (const l of lots) for (const [id, b] of l.items) lent.set(id, { lot: l.bucket, was: b });
	if (lent.size && open.size)
		for (const a of await all<{ line_id: number; item_id: number }>(sql`SELECT line_id, item_id FROM assignments WHERE in_at IS NULL AND item_id IN (${sql.join([...lent.keys()])})`, s)) {
			const m = open.get(a.line_id);
			const x = lent.get(Number(a.item_id))!;
			if (!m || !(m[x.was] > 0)) continue;
			m[x.was] -= 1;
			m[x.lot] = (m[x.lot] ?? 0) + 1;
		}
	const holds = lotHolds(lots);
	return [...rows.flatMap((r) => pastDue<StockDemand>({
		qty: Number(r.qty),
		option: r.option_id ?? null,
		// With stock lent for a time, an option line's pieces out are fixed too: lent stock stands in for the option.
		fixed: r.option_id === null || lots.length ? open.get(r.id) : undefined,
		start: new Date(r.pickup_at),
		end: new Date(r.return_at),
		out: r.status === 'out',
		bookingId: r.booking_id,
		lineId: r.id,
		...(gap ? { gap } : {})
	}, Object.values(open.get(r.id) ?? {}).reduce((n: number, x) => n + Number(x), 0), now)), ...holds];
}

/** In-service units: loose items of a model (items inside a kit go out with the kit), what is counted on hand less
 *  repairs, or in-service kits. With an option: that option's. */
export async function capacityOf(t: Target, s?: Store): Promise<number> {
	if (isModel(t)) {
		const caps = await capsOf(t.modelId, s);
		const o = optOf(t);
		return o === null ? Object.values(caps).reduce((n, x) => n + x, 0) : (caps[o] ?? 0);
	}
	const r = // A kit with nothing in it can't go out (decideScanOutUnit's empty_kit), so it isn't counted.
			await get<{ n: number }>(
				sql`SELECT count(*) AS n FROM kits k WHERE k.kit_model_id = ${t.kitModelId} AND k.status = 'in_service'
				      AND EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost'))`,
				s
			);
	return r?.n ?? 0;
}
/** A line of a booking past its return time is two things: what is out holds until it is back; what never left the shelf
 *  held it for the booking's own dates only (nothing more goes out on a booking that is past due). */
export function pastDue<D extends { qty: number; end: Date; out?: boolean }>(d: D, gone: number, now: Date): D[] {
	if (!d.out || d.end >= now || gone >= d.qty) return [d];
	return [...(gone > 0 ? [{ ...d, qty: gone }] : []), { ...d, qty: d.qty - gone, out: false, fixed: undefined }];
}

/** Lines of live bookings that could overlap [start, end). Overdue gear still out counts until it is back. */
export async function demandsFor(t: Target, start: Date, end: Date, s?: Store, now = new Date(), gap = 0): Promise<Demand[]> {
	const from = new Date(start.getTime() - gap * 60_000), to = new Date(end.getTime() + gap * 60_000);
	const col = isModel(t) ? sql`l.model_id = ${t.modelId}` : sql`l.kit_model_id = ${t.kitModelId}`;
	const rows = await all<{ booking_id: number; qty: number; gone: number; pickup_at: string; return_at: string; status: BookingStatus }>(
		sql`SELECT l.booking_id, l.qty - ${BACK_ON_LINE} AS qty, ${OUT_ON_LINE} AS gone, b.pickup_at, b.return_at, b.status
		    FROM booking_lines l JOIN bookings b ON b.id = l.booking_id
		    WHERE ${col} AND b.status IN ('reserved', 'out')
		      AND b.pickup_at < ${to.toISOString()} AND (b.return_at > ${from.toISOString()} OR b.status = 'out')`,
		s
	);
	return rows.flatMap((r) =>
		pastDue({ qty: Number(r.qty), start: new Date(r.pickup_at), end: new Date(r.return_at), out: r.status === 'out', bookingId: r.booking_id, ...(gap ? { gap } : {}) }, Number(r.gone), now));
}

/** Bookings past their return time with some of this target still out (they hold it until it is checked in). */
export async function overdueHolders(t: Target, now: Date = new Date(), s?: Store): Promise<Array<{ booking_id: number; borrower: string }>> {
	const col = isModel(t) ? sql`l.model_id = ${t.modelId}` : sql`l.kit_model_id = ${t.kitModelId}`;
	return await all<{ booking_id: number; borrower: string }>(
		sql`SELECT b.id AS booking_id, br.name AS borrower FROM booking_lines l JOIN bookings b ON b.id = l.booking_id
		    JOIN borrowers br ON br.id = b.borrower_id
		    WHERE ${col} AND b.status = 'out' AND b.return_at < ${now.toISOString()} AND ${OUT_ON_LINE} > 0 ORDER BY b.return_at`,
		s
	);
}

/**
 * How many of something are free from `start` to `end`. Everything that shows or promises a number asks this, so the
 * page and the booking never disagree.
 * @param t The model, option or kit model.
 * @param start From when.
 * @param end Until when.
 * @param opts What to leave out of the count, for a page that changes a booking and must not count it twice.
 * @returns 0 for something that isn't there.
 */
export async function availableFor(t: Target, start: Date, end: Date, opts: FreeOptions = {}, s?: Store): Promise<number> {
	return await (await freeBetween(t, start, end, opts, s))(start, end);
}

/** What `availableFor` may be told. */
export interface FreeOptions {
	gap?: number; excludeBookingId?: number; excludeLineId?: number; now?: Date; borrowerId?: number; extra?: StockDemand[]
}
/**
 * The same answer for many times inside one span (each day of two weeks), with the stock and the bookings read once.
 * @param t The model, option or kit model.
 * @param from Where the span starts.
 * @param to Where it ends.
 * @param opts As for `availableFor`.
 * @returns A question to ask for each start and end inside the span.
 */
export async function freeBetween(t: Target, from: Date, to: Date, opts: FreeOptions = {}, s?: Store): Promise<(start: Date, end: Date) => Promise<number>> {
	const now = opts.now ?? new Date();
	const gap = opts.gap ?? (await gapMinutes(t, s));
	let count: (start: Date, end: Date) => number;
	const ms = isModel(t) ? await modelStock(t.modelId, s) : undefined;
	if (isModel(t) && !ms) return async () => 0;
	if (ms && (ms.options > 0 || optOf(t) !== null || (await lotsOf(ms.id, s)).length > 0)) {
		// Options: an "any" line and a line for one option compete for the same stock, so the whole set is searched.
		const o = optOf(t);
		const all_ = await stockDemands(ms.id, s, now, gap);
		const gone = (d: StockDemand) =>
			(opts.excludeLineId !== undefined
				? d.lineId === opts.excludeLineId
				: opts.excludeBookingId !== undefined && d.bookingId === opts.excludeBookingId && (d.option ?? NO_OPTION) === (o ?? NO_OPTION));
		// The line being changed keeps what of it is out where it is.
		const was = all_.find(gone);
		const caps = await capsOf(ms.id, s), held = [...all_.filter((d) => !gone(d)), ...(opts.extra ?? [])];
		count = (start, end) => stockFree(caps, held, { option: o, start, end, fixed: was?.fixed, out: was?.out, gap }, now);
	} else {
		const cap = await capacityOf(t, s), held = [...(await demandsFor(t, from, to, s, now, gap)), ...(opts.extra ?? [])];
		count = (start, end) => freeUnits(cap, held, { start, end }, { now, excludeBookingId: opts.excludeBookingId, gap });
	}
	// Plugins' availability rules can only lower it. Who it is for: given, or the booking's borrower.
	const borrowerId = opts.borrowerId ?? (opts.excludeBookingId ? (await get<{ b: number }>(sql`SELECT borrower_id AS b FROM bookings WHERE id = ${opts.excludeBookingId}`, s))?.b : undefined) ?? null;
	return async (start, end) => {
		const free = count(start, end);
		const limit = await availabilityLimit(s, {
			bookingId: opts.excludeBookingId ?? null, borrowerId, modelId: isModel(t) ? t.modelId : null,
			kitModelId: isModel(t) ? null : t.kitModelId, optionId: optOf(t), pickupAt: start, returnAt: end
		});
		return limit === null ? free : Math.min(free, limit);
	};
}

/** One live booking that holds some of a model or a kit model. */
export interface Holder { id: number; borrower: string; qty: number; pickup_at: string; return_at: string; late: boolean }
/**
 * Who holds some of it between two times: booked for them, or out and not back.
 * @param t The model, option or kit model.
 * @param from From when.
 * @param to Until when.
 * @returns The live bookings, the earliest first, each with how many it holds.
 */
export async function holdersBetween(t: Target, from: Date, to: Date, s?: Store, now = new Date()): Promise<Holder[]> {
	const o = optOf(t);
	const col = isModel(t) ? sql`l.model_id = ${t.modelId}${o === null ? sql`` : sql` AND l.option_id = ${o}`}` : sql`l.kit_model_id = ${t.kitModelId}`;
	const rows = await all<{ id: number; borrower: string; qty: number; gone: number; pickup_at: string; return_at: string; status: BookingStatus }>(
		sql`SELECT b.id, br.name AS borrower, sum(l.qty - ${BACK_ON_LINE}) AS qty, sum(${OUT_ON_LINE}) AS gone, b.pickup_at, b.return_at, b.status
		    FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN borrowers br ON br.id = b.borrower_id
		    WHERE ${col} AND b.status IN ('reserved', 'out') AND b.pickup_at < ${to.toISOString()} AND (b.return_at > ${from.toISOString()} OR b.status = 'out')
		    GROUP BY b.id, br.name, b.pickup_at, b.return_at, b.status ORDER BY b.pickup_at, b.id`,
		s
	);
	return rows.flatMap((r) => {
		const late = r.status === 'out' && new Date(r.return_at) < now;
		// Past due, only what really went out is still held.
		const qty = Number(late ? r.gone : r.qty);
		return qty > 0 ? [{ id: Number(r.id), borrower: r.borrower, qty, pickup_at: r.pickup_at, return_at: r.return_at, late }] : [];
	});
}

/** Something to book, and how many. */
export interface LineInput {
	target: Target;
	qty: number;
}

/**
 * Gear sets chosen on a booking (a package), as the gear in them, or a refusal in words when one isn't offered any more.
 * @throws Refusal, with words for the page, when one isn’t offered any more.
 */
export async function openSets(chosen: Array<{ id: number; qty: number }>, s?: Store) {
	const want = chosen.filter((x) => x.qty > 0);
	const offered = want.length ? await gearSets(s) : [];
	return want.map((x) => {
		const set = offered.find((o) => o.id === x.id);
		if (!set) throw new Refusal('A package you chose isn’t offered any more. Choose again.');
		const lines: LineInput[] = set.parts.map((p) => ({ target: p.modelId !== null ? { modelId: p.modelId, optionId: p.optionId } : { kitModelId: p.kitModelId! }, qty: p.qty * x.qty }));
		return { id: x.id, qty: x.qty, name: set.name, parts: set.parts, lines };
	});
}

/**
 * Bookings that are closer together than a new time between bookings would allow, counted before it is saved.
 * @param after What the time would be for a model or kit type.
 * @returns Their numbers. They stay as they are: only new bookings and changes keep the time.
 */
export async function closerThan(after: (t: Target) => Promise<number>, now = new Date(), s?: Store): Promise<number[]> {
	const rows = await all<{ id: number; model_id: number | null; kit_model_id: number | null; option_id: number | null; qty: number; pickup_at: string; return_at: string }>(
		sql`SELECT b.id, l.model_id, l.kit_model_id, l.option_id, l.qty - ${BACK_ON_LINE} AS qty, b.pickup_at, b.return_at FROM booking_lines l JOIN bookings b ON b.id = l.booking_id
		    WHERE b.status IN ('reserved', 'out') AND b.return_at > ${now.toISOString()} ORDER BY b.pickup_at, b.id`,
		s
	);
	const out = new Set<number>(), gaps = new Map<string, number>();
	for (const r of rows) {
		if (out.has(Number(r.id)) || !(Number(r.qty) > 0)) continue;
		const t: Target = r.model_id ? { modelId: r.model_id, optionId: r.option_id } : { kitModelId: r.kit_model_id! };
		const k = r.model_id ? `m${r.model_id}` : `k${r.kit_model_id}`;
		if (!gaps.has(k)) gaps.set(k, await after(t));
		const gap = gaps.get(k)!;
		if (!gap) continue;
		const free = (g: number) => availableFor(t, new Date(r.pickup_at), new Date(r.return_at), { excludeBookingId: Number(r.id), now, gap: g }, s);
		if ((await free(gap)) < Number(r.qty) && (await free(0)) >= Number(r.qty)) out.add(Number(r.id));
	}
	return [...out];
}

/**
 * Before an item or kit leaves service (maintenance or retired): refused while it is out, and refused when the live
 * bookings of its model would then hold more than is left in service. Runs inside the caller's transaction.
 */
/** What is free for a target over every live booking of it, from the earliest live pickup (or now) on. */
export async function freeFromNow(t: Target, s?: Store, now = new Date()): Promise<number> {
	const col = isModel(t) ? sql`l.model_id = ${t.modelId}` : sql`l.kit_model_id = ${t.kitModelId}`;
	const span = await get<{ a: string | null; z: string | null }>(
		sql`SELECT min(b.pickup_at) AS a, max(b.return_at) AS z FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE ${col} AND b.status IN ('reserved','out')`,
		s
	);
	const start = span?.a && new Date(span.a) < now ? new Date(span.a) : now;
	// Up to the latest live return (overdue gear still out holds with no end, so any end past now sees it).
	const end = new Date(Math.max(span?.z ? new Date(span.z).getTime() : 0, now.getTime()) + 60_000);
	return await availableFor(t, start, end, { now, gap: 0 }, s);
}
