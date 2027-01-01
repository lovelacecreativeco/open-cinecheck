// Gear hired from others and purchase orders: made, changed, received, sent back.
import { cur } from './rules.ts';
import type { HookContext, PageContext, PluginDb } from '../../lib/plugin-api.ts';
import { span, day } from '../kit.ts';
import {
	costTotal, decidePo, decideSub, inside, money, nextPoNumber, payWords, poTotals, PO_STATUS_WORDS, readSerials, subNumber,
	subrentalProblem, type CostLine, type PoAction, type PoStatus, type SubStatus
} from './rules.ts';
import { settleOrder } from './bills.ts';
import { ID, SU, SR, SI, PO, PL } from './tables.ts';


type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'zone' | 'settings'>;

/** Thrown inside a transaction to roll everything in it back and answer in words. */
class Undo extends Error {}
async function inTx<T>(ctx: Pick<HookContext, 'core'>, fn: () => Promise<T>): Promise<T | { ok: false; message: string }> {
	try {
		return await ctx.core.transaction(fn);
	} catch (e) {
		if (e instanceof Undo) return { ok: false, message: e.message };
		throw e;
	}
}

export interface Supplier { id: number; name: string; contact: string; email: string; phone: string; pay_days: number; terms: string; company_id: number | null; active: number; created_at: string }
export interface Subrental {
	id: number; supplier_id: number; model_id: number; option_id: number | null; qty: number; start_at: string; end_at: string;
	cost_cents: number; booking_id: number | null; status: SubStatus; ref: string; created_at: string; received_at: string | null;
	returned_at: string | null
}
export interface Order {
	id: number; number: string; supplier_id: number; status: PoStatus; note: string; tax_bp: number; subrental_id: number | null;
	created_at: string; sent_at: string | null; received_at: string | null; paid_at: string | null; approved_at: string | null;
	/** Made for a repair, whose cost counts there. */
	repair: number
}
interface OrderLine {
	id: number; order_id: number; model_id: number | null; option_id: number | null; description: string; qty: number; unit_cents: number; received: number; came: number;
	/** The booking it was bought for, and whether it stays ours after it: then it isn't that booking's cost. */
	booking_id: number | null; ours: number
}
/** Which booking a line is for. `ours` null: gear from the catalog stays ours, anything else is for the booking alone. */
export interface LineFor { bookingId: number | null; ours: boolean | null }

export const itemsOf = async (db: PluginDb, subId: number) =>
	(await db.all<{ item_id: number }>(`SELECT item_id FROM ${SI} WHERE subrental_id = ? ORDER BY item_id`, subId)).map((r) => Number(r.item_id));

/** What a model's name is, with its option when it has one ("Prime lens (Mount: PL)"). */
export async function gearName(db: PluginDb, modelId: number, optionId: number | null): Promise<string> {
	const m = await db.get<{ name: string; label: string }>(`SELECT name, option_label AS label FROM models WHERE id = ?`, modelId);
	if (!m) return 'A model that was deleted';
	if (optionId === null) return m.name;
	const o = await db.get<{ name: string }>(`SELECT name FROM model_options WHERE id = ?`, optionId);
	return o ? `${m.name} (${m.label.trim() || 'Option'}: ${o.name})` : m.name;
}

// ---- Subrentals ----

export interface SubrentalIn {
	supplierId: number; modelId: number; optionId: number | null; qty: number; start: Date; end: Date; costCents: number | null; ref?: string;
	bookingId?: number | null; fill?: boolean
}

/** Make a subrental (and with `fill`, add the pieces to the booking's line by the core's own checks), all or nothing. */
export async function createSubrental(ctx: Ctx & { staffId?: number | null }, v: SubrentalIn): Promise<{ ok: true; id: number } | { ok: false; message: string; field?: string }> {
	const p = subrentalProblem({ qty: v.qty, start: v.start, end: v.end, costCents: v.costCents, now: ctx.now, isNew: true });
	if (p) return { ok: false, ...p };
	const r = await inTx(ctx, async () => {
		const s = await ctx.db.get<Supplier>(`SELECT * FROM ${SU} WHERE id = ? AND active = 1`, v.supplierId);
		if (!s) throw new Undo('Choose a supplier from the list.');
		const m = await ctx.db.get<{ tracking: string; options: number }>(
			`SELECT tracking, (SELECT count(*) FROM model_options o WHERE o.model_id = models.id) AS options FROM models WHERE id = ?`, v.modelId
		);
		if (!m) throw new Undo('Choose the gear from the list.');
		if (m.tracking !== 'serial') throw new Undo('Counted gear can’t be subrented yet: only gear with a label on each piece.');
		if (v.optionId !== null && !(await ctx.db.get(`SELECT 1 AS x FROM model_options WHERE id = ? AND model_id = ?`, v.optionId, v.modelId))) throw new Undo('That option isn’t one of this model’s.');
		if (v.optionId === null && Number(m.options) > 0) throw new Undo('This model has options: choose which one you are subrenting.');
		let booking: Awaited<ReturnType<typeof ctx.core.booking>> | undefined;
		if (v.bookingId) {
			booking = await ctx.core.booking(v.bookingId);
			if (!booking) throw new Undo('That booking doesn’t exist any more.');
			if (v.fill && booking.status !== 'reserved' && booking.status !== 'out') throw new Undo(`Booking #${booking.id} is ${booking.status}, so nothing can be added to it.`);
			if (v.fill && !inside({ pickup: new Date(booking.pickup_at), ret: new Date(booking.return_at) }, { start: v.start, end: v.end }))
				throw new Undo(`The subrental’s dates have to cover booking #${booking.id} from pick-up to return (${span(booking.pickup_at, booking.return_at, ctx.zone)}) for its gear to go out on it.`);
		}
		const ins = await ctx.db.run(
			`INSERT INTO ${SR} (supplier_id, model_id, option_id, qty, start_at, end_at, cost_cents, booking_id, status, ref, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?)`,
			v.supplierId, v.modelId, v.optionId, v.qty, v.start.toISOString(), v.end.toISOString(), v.costCents, v.bookingId ?? null, String(v.ref ?? '').slice(0, 80), ctx.now.toISOString(), ctx.staffId ?? null
		);
		const id = Number(ins.lastInsertRowid);
		if (booking && v.fill) {
			const line = await ctx.db.get<{ qty: number }>(`SELECT qty FROM booking_lines WHERE booking_id = ? AND model_id = ? AND coalesce(option_id, 0) = ?`, booking.id, v.modelId, v.optionId ?? 0);
			const set = await ctx.core.setBookingLine(booking.id, { modelId: v.modelId, optionId: v.optionId }, Number(line?.qty ?? 0) + v.qty);
			if (!set.ok) throw new Undo(`Not subrented: booking #${booking.id} still can’t take ${v.qty} more. ${set.message}`);
		}
		await ctx.core.audit('supply_subrental_made', 'subrental', id, { model: v.modelId, qty: v.qty, booking: v.bookingId ?? 0, filled: !!(booking && v.fill) });
		return { ok: true as const, id };
	});
	return r;
}

/** Change a subrental's dates, quantity or cost. Refused when a booking that relies on it would be left short. */
export async function changeSubrental(
	ctx: Ctx, id: number, v: { qty: number | null; start: Date | null; end: Date | null; costCents: number | null }
): Promise<{ ok: boolean; message: string; field?: string }> {
	return inTx(ctx, async () => {
		const r = await ctx.db.get<Subrental>(`SELECT * FROM ${SR} WHERE id = ?`, id);
		if (!r) throw new Undo('That subrental doesn’t exist.');
		const d = decideSub(r.status, 'change');
		if (!d.ok) throw new Undo(d.message);
		const arrived = (await itemsOf(ctx.db, id)).length;
		const p = subrentalProblem({ ...v, now: ctx.now, arrived });
		if (p) return { ok: false, ...p };
		const before = await ctx.core.stockFits(r.model_id);
		await ctx.db.run(`UPDATE ${SR} SET qty = ?, start_at = ?, end_at = ?, cost_cents = ? WHERE id = ?`, v.qty, v.start!.toISOString(), v.end!.toISOString(), v.costCents, id);
		const after = await ctx.core.stockFits(r.model_id);
		const shrinks = v.qty! < r.qty || v.start!.toISOString() > r.start_at || v.end!.toISOString() < r.end_at;
		if (!after.fits && (before.fits || shrinks)) throw new Undo(
			`Not changed: bookings rely on ${subNumber(id)} as it is (${after.holders}). Change or cancel those bookings first, or keep its dates.`
		);
		await ctx.core.audit('supply_subrental_changed', 'subrental', id, { qty: v.qty! });
		return { ok: true, message: `${subNumber(id)} is changed.` };
	});
}

/** Cancel a subrental that hasn't arrived. Refused while bookings rely on it (named). */
export async function cancelSubrental(ctx: Ctx, id: number): Promise<{ ok: boolean; message: string }> {
	return inTx(ctx, async () => {
		const r = await ctx.db.get<Subrental>(`SELECT * FROM ${SR} WHERE id = ?`, id);
		if (!r) throw new Undo('That subrental doesn’t exist.');
		const d = decideSub(r.status, 'cancel');
		if (!d.ok) throw new Undo(d.message);
		await ctx.db.run(`UPDATE ${SR} SET status = 'cancelled', returned_at = ? WHERE id = ? AND status = 'planned'`, ctx.now.toISOString(), id);
		const after = await ctx.core.stockFits(r.model_id);
		if (!after.fits) throw new Undo(`Not cancelled: bookings rely on ${subNumber(id)} (${after.holders}). Take the gear off those bookings first.`);
		await ctx.core.audit('supply_subrental_cancelled', 'subrental', id, {});
		return { ok: true, message: `${subNumber(id)} is cancelled.` };
	});
}

/** The pieces arrived: an item with its own label for each, in one transaction. */
export async function receiveSubrental(ctx: Ctx, id: number, serialText: string): Promise<{ ok: true; message: string; items: number[] } | { ok: false; message: string }> {
	return inTx(ctx, async () => {
		const r = await ctx.db.get<Subrental & { supplier: string }>(`SELECT s.*, su.name AS supplier FROM ${SR} s JOIN ${SU} su ON su.id = s.supplier_id WHERE s.id = ?`, id);
		if (!r) throw new Undo('That subrental doesn’t exist.');
		const d = decideSub(r.status, 'receive');
		if (!d.ok) throw new Undo(d.message);
		const sn = readSerials(serialText, r.qty);
		if (!sn.ok) throw new Undo(sn.message);
		const made = await ctx.core.addItems({
			modelId: r.model_id, optionId: r.option_id, count: r.qty, serials: sn.serials,
			note: `Subrented from ${r.supplier} (${subNumber(id)}): goes back ${day(r.end_at, ctx.zone)}.`
		});
		if (!made.ok) throw new Undo(made.message);
		for (const i of made.ids) await ctx.db.run(`INSERT INTO ${SI} (subrental_id, item_id) VALUES (?, ?)`, id, i);
		if ((await ctx.db.run(
			`UPDATE ${SR} SET status = 'received', received_at = ? WHERE id = ? AND status = 'planned'`, ctx.now.toISOString(), id
		)).changes !== 1) throw new Undo('It has already arrived.');
		await ctx.core.audit('supply_subrental_received', 'subrental', id, { items: made.ids.length });
		return { ok: true as const, message: `${made.ids.length} ${made.ids.length === 1 ? 'item' : 'items'} added with labels. Print them and stick them on.`, items: made.ids };
	});
}

/** Back to the supplier: its items are retired (they keep their history) and it stops counting. Refused while one is
 *  out, or while a booking still needs them. */
export async function returnSubrental(ctx: Ctx, id: number): Promise<{ ok: boolean; message: string }> {
	return inTx(ctx, async () => {
		const r = await ctx.db.get<Subrental & { supplier: string }>(`SELECT s.*, su.name AS supplier FROM ${SR} s JOIN ${SU} su ON su.id = s.supplier_id WHERE s.id = ?`, id);
		if (!r) throw new Undo('That subrental doesn’t exist.');
		const d = decideSub(r.status, 'return');
		if (!d.ok) throw new Undo(d.message);
		const items = await itemsOf(ctx.db, id);
		const before = await ctx.core.stockFits(r.model_id);
		const gone = await ctx.core.retireItems(items, `Back with ${r.supplier} (${subNumber(id)}) on ${day(ctx.now, ctx.zone)}.`);
		if (!gone.ok) throw new Undo(`Not sent back: ${gone.message}`);
		await ctx.db.run(`UPDATE ${SR} SET status = 'returned', returned_at = ? WHERE id = ? AND status = 'received'`, ctx.now.toISOString(), id);
		const after = await ctx.core.stockFits(r.model_id);
		if (before.fits && !after.fits) throw new Undo(`Not sent back: bookings still rely on ${subNumber(id)} (${after.holders}). Change those bookings first.`);
		await ctx.core.audit('supply_subrental_returned', 'subrental', id, { items: items.length });
		return {
			ok: true,
			message: `${subNumber(id)} is back with ${r.supplier}. Its ${items.length} ${items.length === 1 ? 'item is' : 'items are'} retired, so ${items.length === 1 ? 'it no longer counts' : 'they no longer count'} as your gear.`
		};
	});
}

// ---- Costs (for Projects, job results) ----

export async function bookingCosts(ctx: Ctx, bookingIds: number[]): Promise<{ currency: string; lines: CostLine[]; totalCents: number }> {
	const ids = [...new Set(bookingIds.filter((x) => Number.isInteger(x) && x > 0))].slice(0, 500);
	if (!ids.length) return { currency: cur(ctx.settings), lines: [], totalCents: 0 };
	const rows = await ctx.db.all<Subrental & { supplier: string }>(
		`SELECT s.*, su.name AS supplier FROM ${SR} s JOIN ${SU} su ON su.id = s.supplier_id WHERE s.booking_id IN (${ids.map(() => '?').join(', ')}) ORDER BY s.id`,
		...ids
	);
	const lines: CostLine[] = [];
	for (const r of rows) lines.push({
		kind: 'subrental', id: Number(r.id), bookingId: Number(r.booking_id),
		label: `${subNumber(r.id)}: ${r.qty} × ${await gearName(ctx.db, r.model_id, r.option_id)} from ${r.supplier}`,
		cents: Number(r.cost_cents), status: r.status
	});
	return { currency: cur(ctx.settings), lines, totalCents: costTotal(lines) };
}

// ---- Purchase orders ----

async function orderLines(db: PluginDb, orderId: number) {
	return db.all<OrderLine>(`SELECT * FROM ${PL} WHERE order_id = ? ORDER BY id`, orderId);
}
export async function orderTotals(db: PluginDb, o: Pick<Order, 'id' | 'tax_bp'>) {
	const ls = await orderLines(db, o.id);
	return { lines: ls, ...poTotals(ls.map((l) => ({ qty: l.qty, unitCents: l.unit_cents })), o.tax_bp) };
}

export async function createOrder(
	ctx: Ctx & { staffId?: number | null }, supplierId: number, note = '', subrentalId: number | null = null
): Promise<{ ok: true; id: number; number: string } | { ok: false; message: string }> {
	return inTx(ctx, async () => {
		if (!(await ctx.db.get(`SELECT 1 AS x FROM ${SU} WHERE id = ? AND active = 1`, supplierId))) throw new Undo('Choose a supplier from the list.');
		const year = Number(new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: ctx.zone }).format(ctx.now));
		const last = await ctx.db.get<{ number: string }>(`SELECT number FROM ${PO} WHERE number LIKE ? ORDER BY id DESC LIMIT 1`, `PO-${year}-%`);
		const number = nextPoNumber(year, last?.number);
		const r = await ctx.db.run(
			`INSERT INTO ${PO} (number, supplier_id, status, note, tax_bp, subrental_id, created_at, created_by) VALUES (?, ?, 'draft', ?, 0, ?, ?, ?)`,
			number, supplierId, note.slice(0, 500), subrentalId, ctx.now.toISOString(), ctx.staffId ?? null
		);
		const id = Number(r.lastInsertRowid);
		await ctx.core.audit('supply_order_made', 'purchase_order', id, { supplier: supplierId });
		return { ok: true as const, id, number };
	});
}

/** The purchase order of a repair a supplier does, for Incidents and repairs (src/lib/plugin-api.md): a draft, to a supplier of
 *  that name, added if there is none yet. Nothing is sent: a person looks it over first. */
export async function repairOrder(ctx: Ctx & { staffId?: number | null }, args: unknown): Promise<{ ok: boolean; number?: string; path?: string; message?: string }> {
	const a = (args && typeof args === 'object' ? args : {}) as { supplier?: unknown; lines?: unknown; ref?: unknown };
	const name = String(a.supplier ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), lines = Array.isArray(a.lines) ? (a.lines as Array<Record<string, unknown>>).slice(0, 50) : [];
	if (!name) return { ok: false, message: 'Write on the ticket which supplier repairs it, then make the order.' };
	if (!lines.length) return { ok: false, message: 'There is nothing to order.' };
	return inTx(ctx, async () => {
		const at = ctx.now.toISOString(), had = await ctx.db.get<{ id: number }>(`SELECT id FROM ${SU} WHERE lower(name) = lower(?) AND active = 1 ORDER BY id LIMIT 1`, name);
		let supplier = Number(had?.id ?? 0);
		if (!supplier) {
			supplier = Number((await ctx.db.run(`INSERT INTO ${SU} (name, active, created_at, updated_at) VALUES (?, 1, ?, ?)`, name, at, at)).lastInsertRowid);
			await ctx.core.audit('supply_supplier_saved', 'supplier', supplier, { added: true });
		}
		const o = await createOrder(ctx, supplier, String(a.ref ?? '').replace(/-/g, ' '));
		if (!o.ok) throw new Undo(o.message);
		await ctx.db.run(`UPDATE ${PO} SET repair = 1 WHERE id = ?`, o.id);
		for (const l of lines) {
			const r = await addOrderLine(ctx, o.id, { modelId: null, optionId: null, description: String(l.label ?? ''), qty: Number(l.qty) || 1, unitCents: Number(l.unitCents) || 0 });
			if (!r.ok) throw new Undo(r.message);
		}
		return { ok: true as const, number: o.number, path: `/p/${ID}/order?id=${o.id}` };
	});
}

export async function addOrderLine(
	ctx: Ctx, orderId: number,
	v: { modelId: number | null; optionId: number | null; description: string; qty: number | null; unitCents: number | null } & Partial<LineFor>
): Promise<{ ok: boolean; message: string; field?: string }> {
	const o = await ctx.db.get<Order>(`SELECT * FROM ${PO} WHERE id = ?`, orderId);
	if (!o) return { ok: false, message: 'That order doesn’t exist.' };
	const d = decidePo(o.status, 'edit', { lines: 0, gearToReceive: 0, approved: !!o.approved_at });
	if (!d.ok) return d;
	if (v.qty === null || v.qty < 1 || v.qty > 10_000) return { ok: false, field: 'qty', message: 'How many: from 1 to 10,000.' };
	if (v.unitCents === null) return { ok: false, field: 'unit', message: 'Type the price of one, like 85.00.' };
	let desc = v.description.trim().slice(0, 200);
	if (v.modelId !== null) {
		const m = await ctx.db.get<{ tracking: string }>(`SELECT tracking FROM models WHERE id = ?`, v.modelId);
		if (!m) return { ok: false, field: 'gear', message: 'Choose the gear from the list.' };
		if (m.tracking === 'serial' && v.qty > 200) return { ok: false, field: 'qty', message: 'Gear with a label on each piece: at most 200 on one line.' };
		if (!desc) desc = await gearName(ctx.db, v.modelId, v.optionId);
	} else if (!desc) return { ok: false, field: 'description', message: 'Say what it is for (a service, a subrental’s bill), or choose gear.' };
	const bookingId = v.bookingId ?? null, wrong = await forProblem(ctx, o, bookingId);
	if (wrong) return wrong;
	const ours = bookingId !== null && (v.ours ?? v.modelId !== null) ? 1 : 0;
	await ctx.db.run(
		`INSERT INTO ${PL} (order_id, model_id, option_id, description, qty, unit_cents, received, booking_id, ours) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
		orderId, v.modelId, v.optionId, desc, v.qty, v.unitCents, bookingId, ours
	);
	await ctx.core.audit('supply_order_line_added', 'purchase_order', orderId, { qty: v.qty, ...(bookingId ? { booking: bookingId } : {}) });
	return { ok: true, message: `Line added.${bookingId ? ` ${forWords(bookingId, ours)}` : ''}` };
}

const forWords = (bookingId: number, ours: number | boolean) =>
	(ours ? `It was bought for booking #${bookingId} and stays yours, so it isn’t that booking’s cost.` : `Its cost counts on booking #${bookingId}.`);
/** Why a line can't name this booking. */
async function forProblem(ctx: Ctx, o: Order, bookingId: number | null) {
	if (bookingId === null) return null;
	// Its subrental says which booking it is for already: named twice, it would count twice.
	if (o.subrental_id) return { ok: false, field: 'booking', message: `This order pays for subrental ${subNumber(o.subrental_id)}. Its cost counts on that subrental’s booking already.` };
	if (Number(o.repair)) return { ok: false, field: 'booking', message: 'This order pays for a repair. Its cost counts on the booking of its incident already.' };
	return (await ctx.core.booking(bookingId)) ? null : { ok: false, field: 'booking', message: 'No booking has that number.' };
}
/** Say which booking a line was bought for, at any time: it is about where its cost counts, not about what was ordered. */
export async function lineFor(ctx: Ctx, orderId: number, lineId: number, v: LineFor): Promise<{ ok: boolean; message: string; field?: string }> {
	const o = await ctx.db.get<Order>(`SELECT * FROM ${PO} WHERE id = ?`, orderId), l = await ctx.db.get<OrderLine>(`SELECT * FROM ${PL} WHERE id = ? AND order_id = ?`, lineId, orderId);
	if (!o || !l) return { ok: false, field: 'line', message: 'Choose a line of this order.' };
	if (o.status === 'cancelled') return { ok: false, message: 'This order is cancelled, so it costs nothing.' };
	const wrong = await forProblem(ctx, o, v.bookingId);
	if (wrong) return wrong;
	const ours = v.bookingId !== null && (v.ours ?? l.model_id !== null) ? 1 : 0;
	await ctx.db.run(`UPDATE ${PL} SET booking_id = ?, ours = ? WHERE id = ?`, v.bookingId, ours, lineId);
	await ctx.core.audit('supply_order_line_for', 'purchase_order', orderId, {
		line: lineId, booking: v.bookingId ?? 0, ours: !!ours, ...(l.booking_id && Number(l.booking_id) !== v.bookingId ? { was_booking: Number(l.booking_id) } : {})
	});
	return { ok: true, message: v.bookingId === null ? `${l.description} isn’t for a booking. Its cost counts toward no margin.` : `${l.description}: ${forWords(v.bookingId, ours).toLowerCase()}` };
}

/** Approve, send, pay, close or cancel an order; receive it: its gear goes into the catalog in one transaction (items with
 *  labels for labeled gear, pieces on hand for counted gear), or nothing does. `came`: how many of each line came now, by
 *  the line's id; left out, everything that was still to come. */
export async function moveOrder(
	ctx: Ctx & { staffId?: number | null }, orderId: number, action: Exclude<PoAction, 'edit'>, came?: Map<number, number>
): Promise<{ ok: boolean; message: string; items?: number[] }> {
	return inTx(ctx, async () => {
		const o = await ctx.db.get<Order>(`SELECT * FROM ${PO} WHERE id = ?`, orderId);
		if (!o) throw new Undo('That order doesn’t exist.');
		const ls = await orderLines(ctx.db, orderId);
		const gear = ls.filter((l) => l.model_id !== null && !l.received);
		const d = decidePo(o.status, action, {
			lines: ls.length, gearToReceive: gear.length, approved: !!o.approved_at, needsYes: ctx.settings.approve_orders === true,
			came: ls.some((l) => Number(l.came) > 0)
		});
		if (!d.ok) throw new Undo(d.message);
		if (action === 'approve' || action === 'reopen') {
			await ctx.db.run(`UPDATE ${PO} SET approved_at = ?, approved_by = ? WHERE id = ?`, ...(action === 'approve' ? [ctx.now.toISOString(), ctx.staffId ?? null] : [null, null]), orderId);
			await ctx.core.audit(`supply_order_${action}`, 'purchase_order', orderId, {});
			return { ok: true, message: action === 'approve' ? `${o.number} is approved. Its lines can’t change unless it is opened again.` : `${o.number} is open again.` };
		}
		const items: number[] = [];
		let pieces = 0;
		if (action === 'receive') {
			for (const l of gear) {
				const left = Number(l.qty) - Number(l.came), n = came ? came.get(Number(l.id)) ?? 0 : left;
				if (n < 0 || n > left) throw new Undo(`${l.description}: ${left} ${left === 1 ? 'is' : 'are'} still to come.`);
				if (!n) continue;
				const m = await ctx.db.get<{ tracking: string }>(`SELECT tracking FROM models WHERE id = ?`, l.model_id);
				if (!m) throw new Undo(`${l.description}: that model was deleted. Remove the line first.`);
				if (m.tracking === 'serial') {
					const r = await ctx.core.addItems({ modelId: l.model_id!, optionId: l.option_id, count: n, note: `Bought on ${o.number}.` });
					if (!r.ok) throw new Undo(`${l.description}: ${r.message}`);
					items.push(...r.ids);
				} else {
					const r = await ctx.core.addCountedStock({ modelId: l.model_id!, optionId: l.option_id, qty: n });
					if (!r.ok) throw new Undo(`${l.description}: ${r.message}`);
					pieces += n;
				}
				await ctx.db.run(`UPDATE ${PL} SET came = came + ?, received = ? WHERE id = ?`, n, n === left ? 1 : 0, l.id);
			}
			if (!items.length && !pieces) throw new Undo('Say how many came.');
		}
		const added = [
			items.length ? `${items.length} ${items.length === 1 ? 'item' : 'items'} with labels` : '',
			pieces ? `${pieces} counted ${pieces === 1 ? 'piece' : 'pieces'}` : ''
		].filter(Boolean).join(' and ');
		if (action === 'receive' && (await orderLines(ctx.db, orderId)).some((l) => l.model_id !== null && !l.received)) {
			// Part of it: the order stays sent, and says what is still to come.
			await ctx.db.run(`UPDATE ${PO} SET status = 'sent', sent_at = coalesce(sent_at, ?) WHERE id = ?`, ctx.now.toISOString(), orderId);
			await ctx.core.audit('supply_order_part_received', 'purchase_order', orderId, { items: items.length, pieces });
			return { ok: true, message: `Part of ${o.number} came: ${added} added to the catalog. The rest is still on order.`, items };
		}
		const col = { send: 'sent_at', receive: 'received_at', close: 'received_at', pay: 'paid_at', cancel: 'cancelled_at' }[action];
		if ((await ctx.db.run(
			`UPDATE ${PO} SET status = ?, ${col} = ? WHERE id = ? AND status = ?`, d.to, ctx.now.toISOString(), orderId, o.status
		)).changes !== 1) throw new Undo('Someone changed this order a moment ago. Look again.');
		await ctx.core.audit(`supply_order_${action}`, 'purchase_order', orderId, action === 'receive' ? { items: items.length, pieces } : {});
		const said: Record<typeof action, string> = {
			send: `${o.number} is marked sent.`,
			receive: `${o.number} is received: ${[items.length ? `${items.length} ${items.length === 1 ? 'item' : 'items'} with labels` : '', pieces ? `${pieces} counted ${pieces === 1 ? 'piece' : 'pieces'}` : ''].filter(Boolean).join(' and ')} added to the catalog.`,
			close: `${o.number} is closed: the rest isn’t coming.`,
			pay: `${o.number} is marked paid.`,
			cancel: `${o.number} is cancelled.`
		};
		// Billed and paid ahead: now that it is all here, it is done.
		const settled = (action === 'receive' || action === 'close') && (await settleOrder({ ...ctx, staffId: ctx.staffId ?? null }, orderId));
		return { ok: true, message: `${said[action]}${settled ? ' Its bill is paid, so it is marked paid.' : ''}`, items };
	});
}

export async function orderPdf(ctx: PageContext, o: Order) {
	const s = (await ctx.db.get<Supplier>(`SELECT * FROM ${SU} WHERE id = ?`, o.supplier_id))!;
	const t = await orderTotals(ctx.db, o);
	const c = cur(ctx.settings);
	return ctx.core.document({
		kind: 'purchase-order', ref: o.id, title: 'Purchase order', number: o.number,
		stamp: o.status === 'paid' ? { text: 'PAID', tone: 'ok' } : o.status === 'cancelled' ? { text: 'CANCELLED', tone: 'danger' } : o.status === 'draft' ? { text: 'DRAFT', tone: 'info' } : undefined,
		parties: [{ label: 'Supplier', lines: [s.name, s.contact, s.email, s.phone].filter(Boolean) }],
		facts: [{ label: 'Date', value: day(o.created_at, ctx.zone) }, { label: 'Status', value: PO_STATUS_WORDS[o.status] }, { label: 'Terms', value: payWords(s.pay_days) }],
		intro: o.note || undefined,
		table: {
			columns: [{ label: 'Item', width: 4 }, { label: 'Qty', align: 'right' }, { label: 'Unit price', align: 'right', width: 1.5 }, { label: 'Amount', align: 'right', width: 1.5 }],
			rows: t.lines.map((l, i) => [l.description, String(l.qty), money(l.unit_cents, c), money(t.amounts[i], c)]),
			totals: [{ label: 'Subtotal', value: money(t.subtotal, c) }, ...(t.tax ? [{ label: 'Tax', value: money(t.tax, c) }] : []), { label: 'Total', value: money(t.total, c), strong: true }]
		},
		fill: { supplier: s.name.slice(0, 120) }
	});
}

/** Labeled models and each of their options, as one list ("12" or "12:3"). */
export async function gearChoices(db: PluginDb, opts: { counted?: boolean } = {}) {
	const ms = await db.all<{ id: number; name: string; tracking: string; label: string }>(
		`SELECT id, name, tracking, option_label AS label FROM models ${opts.counted ? '' : `WHERE tracking = 'serial'`} ORDER BY lower(name)`
	);
	const os = await db.all<{ id: number; model_id: number; name: string }>(`SELECT id, model_id, name FROM model_options ORDER BY lower(name)`);
	const out: Array<{ value: string; label: string }> = [];
	for (const m of ms) {
		const mine = os.filter((o) => o.model_id === m.id);
		if (!mine.length || opts.counted) out.push({ value: String(m.id), label: `${m.name}${m.tracking === 'bulk' ? ' (counted)' : ''}${mine.length ? ' (any option)' : ''}` });
		for (const o of mine) out.push({ value: `${m.id}:${o.id}`, label: `${m.name} (${m.label.trim() || 'Option'}: ${o.name})` });
	}
	return out;
}
export const suppliersList = (db: PluginDb) => db.all<Supplier>(`SELECT * FROM ${SU} WHERE active = 1 ORDER BY lower(name), id`);

export const readGear = (v: string): { modelId: number; optionId: number | null } | null => {
	const m = /^(\d{1,9})(?::(\d{1,9}))?$/.exec(v.trim());
	return m ? { modelId: Number(m[1]), optionId: m[2] ? Number(m[2]) : null } : null;
};
