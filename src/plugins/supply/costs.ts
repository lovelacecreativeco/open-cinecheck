// What suppliers cost on a booking, for what it earns (the `bookingCosts` hook): gear rented in for it, what was ordered for
// it, and the share of whoever owns a piece that went out. Each has one figure, the strongest there is: the bill in place of
// the order, the order in place of the cost that was typed. Before tax.
import type { BookingSum, HookContext } from '../../lib/plugin-api.ts';
import { idsOf, marks } from '../kit.ts';
import { cur, poTotals, subNumber, type PoStatus, type SubStatus } from './rules.ts';
import { allocate } from './consign-rules.ts';
import { gearName } from './orders.ts';
import { ID, PL, PO, SR, SU } from './tables.ts';

const BI = 'p_supply_bills', CI = 'p_supply_consigned_items', CO = 'p_supply_consign_owed', CS = 'p_supply_consignments';
type Ctx = Pick<HookContext, 'db' | 'core' | 'settings'>;

/** The `bookingsBehind` hook: what a subrental, an order or a bill was for. */
export async function behindCosts(ctx: Pick<HookContext, 'db'>, records: Array<{ kind: string; id: number }>): Promise<number[]> {
	const subs = idsOf(records, 'subrental'), orders = idsOf(records, 'purchase_order'), bills = idsOf(records, 'bill');
	if (bills.length) for (const b of await ctx.db.all<{ order_id: number | null; subrental_id: number | null }>(
		`SELECT order_id, subrental_id FROM ${BI} WHERE id IN (${marks(bills.length)})`, ...bills
	)) {
		if (b.order_id) orders.push(Number(b.order_id));
		if (b.subrental_id) subs.push(Number(b.subrental_id));
	}
	if (orders.length) subs.push(
		...(await ctx.db.all<{ id: number }>(`SELECT subrental_id AS id FROM ${PO} WHERE subrental_id IS NOT NULL AND id IN (${marks(orders.length)})`, ...orders)).map((r) => Number(r.id))
	);
	const of = async (table: string, column: string, ids: number[]) => (ids.length
		? (await ctx.db.all<{ id: number }>(`SELECT DISTINCT booking_id AS id FROM ${table} WHERE booking_id IS NOT NULL AND ${column} IN (${marks(ids.length)})`, ...ids)).map((r) => Number(r.id))
		: []);
	return [...(await of(SR, 'id', subs)), ...(await of(PL, 'order_id', orders))];
}

/** What a line of an order comes to: what came of it, once the rest isn't coming. */
export const lineNet = (l: { qty: number; came: number; unit_cents: number; model_id: number | null }, order: PoStatus): number =>
	(l.model_id !== null && (order === 'received' || order === 'paid') ? Number(l.came) : Number(l.qty)) * Number(l.unit_cents);
/** A bill shared over what it is for, in proportion, to the cent, also when it is more than was ordered. */
export function shareBill(total: number, weights: number[]): number[] {
	const sum = weights.reduce((a, b) => a + b, 0);
	// Ordered for nothing and billed all the same: in equal parts.
	const w = sum ? weights : weights.map(() => 1), k = Math.ceil(total / Math.max(1, sum || weights.length)) || 1;
	return allocate(total, w.map((x) => x * k));
}
/**
 * One figure from what was ordered and what was billed. A paid order is settled: the bills are the cost. Until then more
 * bills may come, so it is never less than what was ordered.
 * @param billed What approved bills come to, or null with none.
 */
export function settled(ordered: number, billed: number | null, paid: boolean): { cents: number; stage: 'agreed' | 'final' } {
	if (paid) return { cents: billed ?? ordered, stage: 'final' };
	return billed !== null && billed >= ordered ? { cents: billed, stage: 'final' } : { cents: ordered, stage: 'agreed' };
}
const said = (label: string, x: { billed: number | null; stage: string }) => (x.stage === 'final' ? label : `${label}, ${x.billed === null ? 'not billed yet' : 'billed in part'}`);

interface Line { id: number; order_id: number; booking_id: number | null; ours: number; model_id: number | null; description: string; qty: number; came: number; unit_cents: number }
interface Order { id: number; number: string; status: PoStatus; subrental_id: number | null; supplier_id: number; sent_at: string | null; supplier: string }

/** Approved bills by what they are for. */
async function billedFor(ctx: Ctx, column: 'order_id' | 'subrental_id', ids: number[]): Promise<Map<number, number>> {
	const rows = ids.length
		? await ctx.db.all<{ id: number; cents: number }>(
			`SELECT ${column} AS id, sum(net_cents) AS cents FROM ${BI} WHERE status IN ('open', 'paid') AND ${column} IN (${marks(ids.length)}) GROUP BY ${column}`,
			...ids
		)
		: [];
	return new Map(rows.map((r) => [Number(r.id), Number(r.cents)]));
}
const linesOf = (ctx: Ctx, orders: number[]) =>
	(orders.length ? ctx.db.all<Line>(`SELECT * FROM ${PL} WHERE order_id IN (${marks(orders.length)}) ORDER BY id`, ...orders) : Promise.resolve([] as Line[]));

/** Gear rented in. */
async function subrentals(ctx: Ctx, ids: number[]): Promise<BookingSum[]> {
	const subs = await ctx.db.all<{ id: number; booking_id: number; model_id: number; option_id: number | null; qty: number; cost_cents: number; status: SubStatus; supplier: string }>(
		`SELECT s.id, s.booking_id, s.model_id, s.option_id, s.qty, s.cost_cents, s.status, u.name AS supplier FROM ${SR} s JOIN ${SU} u ON u.id = s.supplier_id WHERE s.status <> 'cancelled' AND s.booking_id IN (${marks(ids.length)}) ORDER BY s.id`,
		...ids
	);
	if (!subs.length) return [];
	const orders = await ctx.db.all<{ id: number; subrental_id: number; status: PoStatus }>(
		`SELECT id, subrental_id, status FROM ${PO} WHERE status <> 'cancelled' AND subrental_id IN (${marks(subs.length)}) ORDER BY id`, ...subs.map((s) => s.id)
	);
	// A bill can name the subrental, its order, or both: it is counted once.
	const at = [...subs.map((s) => Number(s.id))], os = orders.map((o) => Number(o.id));
	const bills = await ctx.db.all<{ order_id: number | null; subrental_id: number | null; cents: number }>(
		`SELECT order_id, subrental_id, net_cents AS cents FROM ${BI} WHERE status IN ('open', 'paid') AND (subrental_id IN (${marks(at.length)})${os.length ? ` OR order_id IN (${marks(os.length)})` : ''})`, ...at, ...os
	);
	const lines = await linesOf(ctx, os), out: BookingSum[] = [];
	for (const s of subs) {
		const mine = orders.filter((o) => Number(o.subrental_id) === Number(s.id));
		const bs = bills.filter((b) => (b.subrental_id !== null ? Number(b.subrental_id) === Number(s.id) : mine.some((o) => Number(o.id) === Number(b.order_id))));
		const billed = bs.length ? bs.reduce((n, b) => n + Number(b.cents), 0) : null;
		const ordered = lines.filter((l) => mine.some((o) => Number(o.id) === Number(l.order_id)));
		// Without an order there is nothing to hold a bill against: the bill is the cost.
		const x = mine.length
			? settled(ordered.length ? poTotals(ordered.map((l) => ({ qty: l.qty, unitCents: l.unit_cents }))).subtotal : Number(s.cost_cents), billed, mine.every((o) => o.status === 'paid'))
			: billed !== null ? { cents: billed, stage: 'final' as const } : { cents: Number(s.cost_cents), stage: s.status === 'planned' ? 'planned' as const : 'agreed' as const };
		out.push({
			bookingId: Number(s.booking_id), ...x, currency: cur(ctx.settings), href: `/p/${ID}/subrental?id=${s.id}`,
			label: said(`${subNumber(s.id)}: ${s.qty} × ${await gearName(ctx.db, s.model_id, s.option_id)} from ${s.supplier}`, { billed, stage: x.stage })
		});
	}
	return out;
}

/** Orders that aren't a subrental's, and hold a line for a job and not to keep. */
const FOR_JOBS = `o.status <> 'cancelled' AND o.subrental_id IS NULL AND EXISTS (SELECT 1 FROM ${PL} l WHERE l.order_id = o.id AND l.ours = 0 AND l.booking_id IS NOT NULL`;
/**
 * What each line for a job comes to on these orders: an order's bills are shared over all its lines, whoever they are for.
 * @param where SQL on the order `o`, closing what `FOR_JOBS` leaves open.
 */
async function jobLines(ctx: Ctx, where: string, args: Array<string | number>) {
	const orders = await ctx.db.all<Order>(
		`SELECT o.id, o.number, o.status, o.subrental_id, o.supplier_id, o.sent_at, u.name AS supplier FROM ${PO} o JOIN ${SU} u ON u.id = o.supplier_id WHERE ${FOR_JOBS} ${where} ORDER BY o.id`, ...args
	);
	const at = orders.map((o) => Number(o.id)), bills = await billedFor(ctx, 'order_id', at), lines = await linesOf(ctx, at);
	return orders.flatMap((order) => {
		const mine = lines.filter((l) => Number(l.order_id) === Number(order.id)), nets = mine.map((l) => lineNet(l, order.status)), billed = bills.get(Number(order.id)) ?? null;
		const x = settled(nets.reduce((n, c) => n + c, 0), billed, order.status === 'paid'), parts = shareBill(x.cents, nets);
		return mine.flatMap((line, i) => (line.booking_id !== null && !Number(line.ours) ? [{ order, line, cents: parts[i], stage: x.stage, billed }] : []));
	});
}

/** What was ordered for a booking, and isn't ours to keep. */
const ordered = async (ctx: Ctx, ids: number[]): Promise<BookingSum[]> => (await jobLines(
	ctx, `AND l.booking_id IN (${marks(ids.length)}))`, ids
)).filter((x) => ids.includes(Number(x.line.booking_id))).map((x) => ({
	bookingId: Number(x.line.booking_id), cents: x.cents, stage: x.order.status === 'draft' && x.stage !== 'final' ? 'planned' : x.stage, currency: cur(ctx.settings),
	href: `/p/${ID}/order?id=${x.order.id}`, label: said(`${x.line.description} from ${x.order.supplier}, ${x.order.number}`, x)
}));

/** What was ordered in these days for jobs and never goes into the catalog: bought gear is counted there, by what it cost. */
export const orderedForJobs = async (ctx: Ctx, from: string, to: string) =>
	(await jobLines(ctx, ') AND o.sent_at >= ? AND o.sent_at < ?', [from, to])).filter((x) => x.line.model_id === null);

/** What owners of consigned pieces get, once the invoice is paid; before that nobody can say. */
async function owners(ctx: Ctx, ids: number[]): Promise<BookingSum[]> {
	const owed = await ctx.db.all<{ booking_id: number; owner: string; label: string; share_cents: number; currency: string }>(
		`SELECT booking_id, owner, label, share_cents, currency FROM ${CO} WHERE booking_id IN (${marks(ids.length)}) ORDER BY id`, ...ids
	);
	const out: BookingSum[] = owed.map((r) =>
		({ bookingId: Number(r.booking_id), label: `${r.owner}’s share of ${r.label}`, cents: Number(r.share_cents), stage: 'final', currency: r.currency, href: `/p/${ID}/consignments` }));
	const lent = await ctx.db.all<{ booking_id: number; owner: string }>(
		`SELECT DISTINCT a.booking_id, c.owner FROM assignments a JOIN ${CI} x ON x.item_id = a.item_id JOIN ${CS} c ON c.id = x.consignment_id WHERE a.kit_id IS NULL AND a.booking_id IN (${marks(ids.length)}) ORDER BY a.booking_id, c.owner`, ...ids
	);
	if (!lent.length || !(await ctx.core.installed()).includes('pricing')) return out;
	for (const l of lent.filter((x) => !owed.some((o) => Number(o.booking_id) === Number(x.booking_id)))) {
		const inv = await ctx.core.use<{ status: string }>('pricing', 'invoiceSummary', { bookingId: Number(l.booking_id) });
		// Paid, and nothing was owed on it.
		if (inv?.status !== 'paid') out.push({ bookingId: Number(l.booking_id), label: `${l.owner}’s share isn’t known until the invoice is paid`, cents: 0, missing: true });
	}
	return out;
}

/** The `bookingCosts` hook. */
export async function bookingSums(ctx: Ctx, ids: number[]): Promise<BookingSum[]> {
	return ids.length ? [...(await subrentals(ctx, ids)), ...(await ordered(ctx, ids)), ...(await owners(ctx, ids))] : [];
}

/** How many pieces of a model on these bookings aren't ours: rented in for it, or out on it and somebody else's. Whoever
 *  counts what our own gear costs leaves them out. */
export async function notOurs(ctx: Pick<HookContext, 'db'>, ids: number[]): Promise<Array<{ bookingId: number; modelId: number; qty: number }>> {
	if (!ids.length) return [];
	const rows = await ctx.db.all<{ booking_id: number; model_id: number; n: number }>(
		`SELECT booking_id, model_id, sum(n) AS n FROM (
		   SELECT booking_id, model_id, qty AS n FROM ${SR} WHERE status <> 'cancelled' AND booking_id IN (${marks(ids.length)})
		   UNION ALL SELECT a.booking_id, i.model_id, count(DISTINCT a.item_id) FROM assignments a JOIN ${CI} x ON x.item_id = a.item_id JOIN items i ON i.id = a.item_id WHERE a.kit_id IS NULL AND a.booking_id IN (${marks(ids.length)}) GROUP BY a.booking_id, i.model_id
		 ) t GROUP BY booking_id, model_id`, ...ids, ...ids
	);
	return rows.map((r) => ({ bookingId: Number(r.booking_id), modelId: Number(r.model_id), qty: Number(r.n) }));
}
