// Suppliers and subrentals against a real database: lent stock counts only inside its dates, shortening or
// cancelling it is refused while a booking relies on it (named), its items go out and come back by scan and are
// retired when it goes back to the supplier; a purchase order received adds items and counted stock in one step.
import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { availableFor, cancelBooking, createBooking, scanIn, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { addOrderLine, bookingCosts, cancelSubrental, changeSubrental, createOrder, createSubrental, moveOrder, orderTotals, receiveSubrental, returnSubrental, supply } from '../../src/plugins/supply/index';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const T0 = Date.now() + 48 * H;
const at = (hours: number) => new Date(T0 + hours * H);

beforeEach(async () => {
	s = await openStore(await freshWhere('supply'));
	setPluginSource(() => [supply]);
	await setEnabled('supply', true, null, s);
});

const ctx = (now = new Date()) => ({ db: pluginDb(s), core: coreFor(null, s), zone: 'UTC', now, settings: { currency: 'USD' }, staffId: null });
const person = async (name: string) => (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid as number;
const supplier = async (name = 'Lens Depot') =>
	Number((await pluginDb(s).run(`INSERT INTO p_supply_suppliers (name, email, pay_days, active, created_at, updated_at) VALUES (?, 'orders@example.org', 30, 1, ?, ?)`, name, new Date().toISOString(), new Date().toISOString())).lastInsertRowid);
const free = (m: number, a: number, z: number) => availableFor({ modelId: m }, at(a), at(z), {}, s);
const book = (who: number, m: number, qty: number, a: number, z: number) => createBooking({ borrowerId: who, pickupAt: at(a), returnAt: at(z), lines: [{ target: { modelId: m }, qty }], staffId: null }, s);

describe('subrentals', () => {
	it('count only inside their dates, and only for bookings wholly inside them', async () => {
		const m = await modelId('Supply light', 'Lights', s);
		await addItems(m, 1, [], null, s);
		const sup = await supplier();
		const r = await createSubrental(ctx(), { supplierId: sup, modelId: m, optionId: null, qty: 2, start: at(0), end: at(24), costCents: 15000 });
		expect(r.ok).toBe(true);
		expect(await free(m, 2, 10)).toBe(3);
		expect(await free(m, -5, 10)).toBe(1); // starts before the subrental
		expect(await free(m, 20, 30)).toBe(1); // ends after it
		expect(await free(m, 30, 40)).toBe(1);
		const ada = await person('Ada Park');
		expect((await book(ada, m, 2, 20, 30)).ok).toBe(false);
		expect((await book(ada, m, 3, 2, 10)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('refuses shortening or cancelling while a booking relies on it, naming the booking; lengthening is fine', async () => {
		const m = await modelId('Supply dolly', 'Grip', s);
		const sup = await supplier();
		const r = await createSubrental(ctx(), { supplierId: sup, modelId: m, optionId: null, qty: 2, start: at(0), end: at(24), costCents: 0 });
		if (!r.ok) throw new Error(r.message);
		const b = await book(await person('Bo Lee'), m, 2, 4, 12);
		if (!b.ok) throw new Error('not booked');
		const short = await changeSubrental(ctx(), r.id, { qty: 2, start: at(0), end: at(10), costCents: 0 });
		expect(short.ok).toBe(false);
		expect(short.message).toContain(`#${b.id}`);
		const fewer = await changeSubrental(ctx(), r.id, { qty: 1, start: at(0), end: at(24), costCents: 0 });
		expect(fewer.ok).toBe(false);
		const cancel = await cancelSubrental(ctx(), r.id);
		expect(cancel.ok).toBe(false);
		expect(cancel.message).toContain(`#${b.id}`);
		// Nothing changed.
		expect(await get<{ end_at: string; status: string; qty: number }>(sql`SELECT end_at, status, qty FROM p_supply_subrentals WHERE id = ${r.id}`, s)).toMatchObject({ end_at: at(24).toISOString(), status: 'planned', qty: 2 });
		expect((await changeSubrental(ctx(), r.id, { qty: 2, start: at(0), end: at(30), costCents: 500 })).ok).toBe(true);
		// The booking cancelled: the subrental can be cancelled, and the stock is gone.
		expect((await cancelBooking(b.id, null, s)).ok).toBe(true);
		expect((await cancelSubrental(ctx(), r.id)).ok).toBe(true);
		expect(await free(m, 4, 12)).toBe(0);
	});

	it('fills a booking’s line by the core’s check, or makes nothing', async () => {
		const m = await modelId('Supply stand', 'Grip', s);
		await addItems(m, 1, [], null, s);
		const sup = await supplier();
		const b = await book(await person('Cy Ng'), m, 1, 4, 12);
		if (!b.ok) throw new Error('not booked');
		// Dates that don't cover the booking are refused, and nothing is made.
		const off = await createSubrental(ctx(), { supplierId: sup, modelId: m, optionId: null, qty: 2, start: at(5), end: at(24), costCents: 100, bookingId: b.id, fill: true });
		expect(off.ok).toBe(false);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_supply_subrentals`, s))!.n)).toBe(0);
		const ok = await createSubrental(ctx(), { supplierId: sup, modelId: m, optionId: null, qty: 2, start: at(0), end: at(24), costCents: 12345, bookingId: b.id, fill: true });
		expect(ok.ok).toBe(true);
		expect((await get<{ qty: number }>(sql`SELECT qty FROM booking_lines WHERE booking_id = ${b.id}`, s))!.qty).toBe(3);
		const costs = await bookingCosts(ctx(), [b.id]);
		expect(costs.totalCents).toBe(12345);
		expect(costs.lines[0].label).toContain('2 × Supply stand from Lens Depot');
	});

	it('its costs reach job results through core.bookingCosts, and a cancelled one costs nothing', async () => {
		const m = await modelId('Cost stand', 'Grip', s);
		await addItems(m, 1, [], null, s);
		const sup = await supplier();
		const b = await book(await person('Di Ro'), m, 1, 4, 12);
		if (!b.ok) throw new Error('not booked');
		const one = await createSubrental(ctx(), { supplierId: sup, modelId: m, optionId: null, qty: 1, start: at(0), end: at(24), costCents: 5000, bookingId: b.id, fill: false });
		if (!one.ok) throw new Error(one.message);
		const core = coreFor(null, s);
		expect((await core.bookingCosts([b.id])).map((c) => [c.bookingId, c.cents, c.plugin])).toEqual([[b.id, 5000, 'supply']]);
		expect(await core.bookingCosts([b.id + 1000])).toEqual([]);
		const gone = await cancelSubrental(ctx(), one.id);
		expect(gone.ok).toBe(true);
		expect(await core.bookingCosts([b.id])).toEqual([]);
	});

	it('refuses counted gear', async () => {
		const m = await modelId('Supply sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 10 WHERE id = ${m}`, s);
		const r = await createSubrental(ctx(), { supplierId: await supplier(), modelId: m, optionId: null, qty: 2, start: at(0), end: at(24), costCents: 0 });
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.message).toContain('Counted gear');
	});

	it('its items go out only inside its dates, come back, and are retired when it goes back to the supplier', async () => {
		const m = await modelId('Supply monitor', 'Video', s);
		const [own] = await addItems(m, 1, [], null, s);
		const sup = await supplier();
		const r = await createSubrental(ctx(), { supplierId: sup, modelId: m, optionId: null, qty: 2, start: at(0), end: at(24), costCents: 9000 });
		if (!r.ok) throw new Error(r.message);
		const got = await receiveSubrental(ctx(), r.id, 'SN-1\nSN-2');
		if (!got.ok) throw new Error(got.message);
		expect(got.items).toHaveLength(2);
		expect(await free(m, 2, 10)).toBe(3);
		expect(await free(m, 30, 40)).toBe(1); // the arrived items don't count past its end
		const codes = await Promise.all(got.items.map(async (i) => (await get<{ code: string }>(sql`SELECT code, serial FROM items WHERE id = ${i}`, s))!.code));
		const ownCode = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${own}`, s))!.code;

		const inside = await book(await person('Di Ross'), m, 2, 4, 12);
		const outside = await book(await person('Ed Sol'), m, 1, 20, 30);
		if (!inside.ok || !outside.ok) throw new Error('not booked');
		// The booking that runs past the subrental can't take a subrented one, only its own.
		const wrong = await scanOut(outside.id, codes[0], null, at(20), s);
		expect(wrong.ok).toBe(false);
		expect(wrong.message).toContain('subrental');
		expect((await scanOut(outside.id, ownCode, null, at(20), s)).ok).toBe(true);
		expect((await scanOut(inside.id, codes[0], null, at(4), s)).ok).toBe(true);
		expect((await scanOut(inside.id, codes[1], null, at(4), s)).ok).toBe(true);

		// Out: it can't go back to the supplier.
		const early = await returnSubrental(ctx(at(13)), r.id);
		expect(early.ok).toBe(false);
		expect(early.message).toContain('out on a booking');
		for (const c of codes) expect((await scanIn(c, null, { now: at(11) }, s)).ok).toBe(true);
		const back = await returnSubrental(ctx(at(13)), r.id);
		expect(back.ok).toBe(true);
		for (const i of got.items) expect((await get<{ status: string }>(sql`SELECT status FROM items WHERE id = ${i}`, s))!.status).toBe('retired');
		expect(await free(m, 2, 10)).toBe(1); // only the one of our own: the subrented ones are retired
		expect(await verifyLedger(s)).toEqual([]);
	});
});

describe('purchase orders', () => {
	it('received adds items and counted stock in one step, once', async () => {
		const cam = await modelId('Supply camera', 'Cameras', s);
		const bags = await modelId('Supply bag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 4 WHERE id = ${bags}`, s);
		const o = await createOrder(ctx(), await supplier());
		if (!o.ok) throw new Error(o.message);
		expect(o.number).toMatch(/^PO-\d{4}-0001$/);
		expect((await moveOrder(ctx(), o.id, 'send')).ok).toBe(false); // no lines yet
		expect((await addOrderLine(ctx(), o.id, { modelId: cam, optionId: null, description: '', qty: 2, unitCents: 249900 })).ok).toBe(true);
		expect((await addOrderLine(ctx(), o.id, { modelId: bags, optionId: null, description: '', qty: 6, unitCents: 1250 })).ok).toBe(true);
		expect((await addOrderLine(ctx(), o.id, { modelId: null, optionId: null, description: 'Delivery', qty: 1, unitCents: 4000 })).ok).toBe(true);
		expect((await addOrderLine(ctx(), o.id, { modelId: null, optionId: null, description: '', qty: 1, unitCents: 1 })).ok).toBe(false);
		const t = await orderTotals(pluginDb(s), { id: o.id, tax_bp: 0 });
		expect(t.total).toBe(2 * 249900 + 6 * 1250 + 4000);
		expect((await moveOrder(ctx(), o.id, 'send')).ok).toBe(true);
		expect((await addOrderLine(ctx(), o.id, { modelId: null, optionId: null, description: 'Late', qty: 1, unitCents: 1 })).ok).toBe(false);
		const got = await moveOrder(ctx(), o.id, 'receive');
		expect(got.ok).toBe(true);
		expect(got.message).toContain('2 items with labels and 6 counted pieces');
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM items WHERE model_id = ${cam} AND status = 'in_service'`, s))!.n)).toBe(2);
		expect((await get<{ on_hand: number }>(sql`SELECT on_hand FROM models WHERE id = ${bags}`, s))!.on_hand).toBe(10);
		expect((await moveOrder(ctx(), o.id, 'receive')).ok).toBe(false);
		expect((await moveOrder(ctx(), o.id, 'cancel')).ok).toBe(false);
		expect((await moveOrder(ctx(), o.id, 'pay')).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('a receive that fails part way adds nothing', async () => {
		const cam = await modelId('Supply camera two', 'Cameras', s);
		const o = await createOrder(ctx(), await supplier());
		if (!o.ok) throw new Error(o.message);
		await addOrderLine(ctx(), o.id, { modelId: cam, optionId: null, description: '', qty: 2, unitCents: 100 });
		await addOrderLine(ctx(), o.id, { modelId: cam, optionId: null, description: '', qty: 1, unitCents: 100 });
		// The second line names an option of another model: refused, so the first line's items are rolled back too.
		const second = await get<{ id: number }>(sql`SELECT id FROM p_supply_order_lines WHERE order_id = ${o.id} ORDER BY id DESC LIMIT 1`, s);
		const other = await modelId('Supply other lens', 'Lenses', s);
		const opt = (await run(sql`INSERT INTO model_options (model_id, name, created_at) VALUES (${other}, 'PL', ${new Date().toISOString()})`, s)).lastInsertRowid;
		await run(sql`UPDATE p_supply_order_lines SET option_id = ${opt} WHERE id = ${second!.id}`, s);
		const r = await moveOrder(ctx(), o.id, 'receive');
		expect(r.ok).toBe(false);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM items WHERE model_id = ${cam}`, s))!.n)).toBe(0);
		expect((await get<{ status: string }>(sql`SELECT status FROM p_supply_orders WHERE id = ${o.id}`, s))!.status).toBe('draft');
	});
});
