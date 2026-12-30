// Bills from suppliers, and orders that are approved first or come in parts: written once, paid once, never more than is owed.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { coreFor } from '../../src/lib/server/plugin-core';
import { hookContext, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { FigureContext, PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { supply } from '../../src/plugins/supply/index';
import { figures } from '../../src/plugins/supply/figures';
import { billOf, billRest, sayBillsDue } from '../../src/plugins/supply/bills';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam: number, now: Date, settings: Json, sup: number, light: number, sand: number;
const page = (at = '', form: Json = {}, role = 'admin') => {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, v instanceof File ? v : String(v));
	return {
		db: pluginDb(s), core: coreFor(sam, s), settings, now, zone: 'UTC', staffId: sam, terms: {}, url: new URL(at, 'http://x/p/supply/'),
		staffRole: role, form: f
	} as unknown as PageContext & { form: FormData };
};
const press = async (sub: string, action: string, form: Json) => (await supply.pages![sub].actions![action](page('', form))) as Json;
const load = async (sub: string, at = '') => JSON.stringify(await supply.pages![sub].load!(page(at)));
const idIn = (r: Json) => { if (!r.redirect) throw new Error(JSON.stringify(r)); return Number(/id=(\d+)/.exec(r.redirect)![1]); };
const bill = async (form: Json = {}) => idIn(await press('add-bill', 'add', { supplier: sup, number: 'A-17', billed_on: '2026-06-01', net: '100.00', tax: '8.25', ...form }));
const of = async (id: number) => (await billOf(page(), id))!;
const said = async (like: string) => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE action LIKE ${like} ORDER BY id`, s)).map((a) => a.action);
const order = async (gear: Array<[number | null, number, string]>) => {
	const id = idIn(await press('orders', 'newOrder', { supplier: sup }));
	for (const [m, qty, unit] of gear) expect(await press('order', 'addLine', { order: id, gear: m ?? '', description: m ? '' : 'Delivery', qty, unit })).toMatchObject({ ok: true });
	return id;
};
const status = async (id: number) => (await all<Json>(sql`SELECT status FROM p_supply_orders WHERE id = ${id}`, s))[0].status;
const lines = (id: number) => all<Json>(sql`SELECT id, came, received FROM p_supply_order_lines WHERE order_id = ${id} ORDER BY id`, s);

beforeEach(async () => {
	now = new Date('2026-06-10T14:00:00Z'); settings = { currency: 'USD', bill_days: 3 };
	vi.useFakeTimers({ toFake: ['Date'], now });
	s = await openStore(await freshWhere('cc-bills')); useStore(s); setPluginSource(() => PLUGINS);
	const iso = now.toISOString();
	sam = Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES ('sam@example.net', 'x', 'Sam', 'admin', ${iso})`, s)).lastInsertRowid);
	for (const p of ['supply', 'notify']) await setEnabled(p, true, sam, s);
	sup = Number((await pluginDb(s).run(`INSERT INTO p_supply_suppliers (name, pay_days, active, created_at, updated_at) VALUES ('Lens Depot', 14, 1, ?, ?)`, iso, iso)).lastInsertRowid);
	light = await modelId('Panel light', 'Lights', s); await addItems(light, 1, [], null, s);
	sand = Number((await run(sql`INSERT INTO models (name, category_id, tracking, on_hand, created_at) VALUES ('Sandbag', (SELECT id FROM categories LIMIT 1), 'bulk', 5, ${iso})`, s)).lastInsertRowid);
});

describe('a bill', () => {
	it('is written down, due by the supplier’s terms, changed while a draft, approved, and then can’t change', async () => {
		const id = await bill();
		expect(await of(id)).toMatchObject({ status: 'draft', due_on: '2026-06-15', net_cents: 10000, tax_cents: 825 });
		expect(await press('bill', 'save', { id, supplier: sup, number: 'A-17', billed_on: '2026-06-01', net: '120', tax: '' })).toMatchObject({ redirect: expect.any(String) });
		expect(await press('bill', 'pay', { id, amount: '10', paid_on: '2026-06-10' })).toMatchObject({ ok: false, message: 'Approve it first.' });
		expect(await press('bill', 'approve', { id })).toEqual({ ok: true, message: 'Bill A-17 is approved: $120.00 to pay by Mon, Jun 15.' });
		expect(await press('bill', 'save', { id, supplier: sup, number: 'A-17', billed_on: '2026-06-01', net: '1' })).toMatchObject({ ok: false });
		expect(await press('bill', 'remove', { id })).toMatchObject({ ok: false });
		expect((await of(id)).net_cents).toBe(12000);
	});
	it('isn’t written down twice, unless the first was void', async () => {
		const id = await bill();
		expect(
			await press('add-bill', 'add', { supplier: sup, number: 'a-17', billed_on: '2026-06-02', net: '100' })
		).toMatchObject({ ok: false, errors: { number: 'Bill A-17 from Lens Depot is here already (draft).' } });
		await press('bill', 'approve', { id });
		expect(await press('bill', 'void', { id, why: '' })).toMatchObject({ errors: { why: expect.any(String) } });
		expect(await press('bill', 'void', { id, why: 'Wrong amount' })).toMatchObject({ ok: true });
		expect(billRest(await of(id))).toBe(0);
		await bill();
	});
	it('is paid in parts, never more than is left, and says when it is done', async () => {
		const id = await bill(); await press('bill', 'approve', { id });
		expect(await press('bill', 'pay', { id, amount: '58.25', paid_on: '2026-06-10' })).toEqual({ ok: true, message: '$58.25 written down. $50.00 is left.' });
		expect(await press('bill', 'pay', { id, amount: '50.01', paid_on: '2026-06-10' })).toMatchObject({ ok: false, errors: { amount: 'Only $50.00 is left to pay.' } });
		expect(await press('bill', 'pay', { id, amount: '50', paid_on: '2027-06-10' })).toMatchObject({ ok: false, errors: { paid_on: expect.stringContaining('still to come') } });
		expect(await press('bill', 'pay', { id, amount: '50', paid_on: '2026-06-10', how: 'Card' })).toEqual({ ok: true, message: 'Bill A-17 is paid.' });
		expect(await press('bill', 'pay', { id, amount: '1', paid_on: '2026-06-10' })).toMatchObject({ ok: false });
		expect(await said('supply_bill%')).toEqual(['supply_bill_added', 'supply_bill_approved', 'supply_bill_part_paid', 'supply_bill_paid']);
	});
	it('is said once before its day', async () => {
		const id = await bill({ due_on: '2026-06-14' }), c = async () => ({ ...(await hookContext(s, settings, null)), now });
		await press('bill', 'approve', { id });
		expect(await sayBillsDue(await c())).toBe(0);
		now = new Date('2026-06-11T14:00:00Z');
		expect([await sayBillsDue(await c()), await sayBillsDue(await c())]).toEqual([1, 0]);
		expect(await said('due_supply%')).toEqual(['due_supply_bill_due']);
	});
	it('keeps the supplier’s paper, a real one', async () => {
		const id = await bill();
		expect(await press('bill', 'paper', { id, file: new File(['hello'], 'a.pdf') })).toMatchObject({ ok: false });
		expect(await press('bill', 'paper', { id, file: new File(['%PDF-1.4 x'], 'a.pdf') })).toMatchObject({ ok: true });
		const p = page(`?id=${id}`); expect(await supply.files!.bill.make(p)).toMatchObject({ filename: 'a.pdf', type: 'application/pdf' });
	});
});

describe('an order', () => {
	it('waits for an administrator when that is asked, and is locked once approved', async () => {
		settings.approve_orders = true;
		const id = await order([[light, 2, '80']]);
		for (const a of ['send', 'receive']) expect(await press('order', a, { id })).toEqual({ ok: false, message: 'An administrator approves it first.' });
		expect(await press('order', 'approve', { id })).toMatchObject({ ok: true });
		expect(await press('order', 'addLine', { order: id, description: 'More', qty: 1, unit: '1' })).toMatchObject({ ok: false, message: expect.stringContaining('approved') });
		expect(await press('order', 'reopen', { id })).toMatchObject({ ok: true });
		expect(await press('order', 'send', { id })).toMatchObject({ ok: false });
		await press('order', 'approve', { id });
		expect(await press('order', 'send', { id })).toMatchObject({ ok: true });
	});
	it('comes in parts: each piece is added once, and the rest is still to come', async () => {
		const id = await order([[light, 3, '80'], [sand, 10, '4'], [null, 1, '20']]); await press('order', 'send', { id });
		const [a, b] = await lines(id);
		expect(await press('order', 'receive', { id, part: 'yes', [`came_${a.id}`]: 4 })).toMatchObject({ ok: false, message: 'Panel light: 3 are still to come.' });
		expect(await press('order', 'receive', { id, part: 'yes', [`came_${a.id}`]: 0 })).toMatchObject({ ok: false, message: 'Say how many came.' });
		expect(
			await press('order', 'receive', { id, part: 'yes', [`came_${a.id}`]: 2, [`came_${b.id}`]: 10 })
		).toMatchObject({ ok: true, message: expect.stringContaining('The rest is still on order.') });
		expect(await status(id)).toBe('sent');
		expect(await load('order', `?id=${id}`)).toContain('2 of 3 came');
		for (const x of ['cancelOrder', 'pay']) expect(await press('order', x, { id })).toMatchObject({ ok: false });
		expect(await press('order', 'receive', { id })).toMatchObject({ ok: true });
		expect(await status(id)).toBe('received');
		expect((await all(sql`SELECT id FROM items WHERE model_id = ${light}`, s)).length).toBe(4);
		expect((await all<Json>(sql`SELECT on_hand FROM models WHERE id = ${sand}`, s))[0].on_hand).toBe(15);
		expect(await said('supply_order_%received')).toEqual(['supply_order_part_received']);
	});
	it('can be closed when the rest isn’t coming', async () => {
		const id = await order([[light, 3, '80']]), [a] = await lines(id);
		expect(await press('order', 'close', { id })).toMatchObject({ ok: false });
		await press('order', 'receive', { id, part: 'yes', [`came_${a.id}`]: 1 });
		expect(await press('order', 'close', { id })).toMatchObject({ ok: true });
		expect(await status(id)).toBe('received');
	});
	it('is marked paid when its bill is: at once when it is here, later when it isn’t yet', async () => {
		const here = await order([[light, 1, '80']]); await press('order', 'receive', { id: here });
		expect(await load('add-bill', `?order=${here}`)).toContain('"value":"80.00"');
		const b = await bill({ order: here, number: '1' }); await press('bill', 'approve', { id: b });
		expect(await press('bill', 'pay', { id: b, amount: '108.25', paid_on: '2026-06-10' })).toMatchObject({ message: expect.stringMatching(/PO-2026-0001 is marked paid too/) });
		const ahead = await order([[light, 1, '80']]); await press('order', 'send', { id: ahead });
		const c = await bill({ order: ahead, number: '2' }); await press('bill', 'approve', { id: c }); await press('bill', 'pay', { id: c, amount: '108.25', paid_on: '2026-06-10' });
		expect(await status(ahead)).toBe('sent');
		expect(await press('order', 'receive', { id: ahead })).toMatchObject({ message: expect.stringContaining('marked paid') });
		expect(await status(ahead)).toBe('paid');
	});
});

describe('figures and the API', () => {
	it('count a bill once: billed by its date, open by what is left, and its order no longer beside it', async () => {
		const o = await order([[light, 1, '80']]); await press('order', 'receive', { id: o });
		const c = { ...(await hookContext(s, settings, null)), now, from: new Date('2026-06-01T00:00:00Z'), to: new Date('2026-06-02T00:00:00Z') } as unknown as FigureContext;
		const sum = async (k: string) => (await figures.find((f) => f.key === k)!.load!(c)).reduce((n, r) => n + r.value, 0);
		expect([await sum('to_pay'), await sum('billed'), await sum('bills_open')]).toEqual([8000, 0, 0]);
		const b = await bill({ order: o, net: '80', tax: '5' }); await press('bill', 'approve', { id: b }); await press('bill', 'pay', { id: b, amount: '25', paid_on: '2026-06-10' });
		expect([await sum('to_pay'), await sum('billed'), await sum('bills_open')]).toEqual([0, 8000, 6000]);
	});
	it('do the same by the same rules', async () => {
		const op = async (o: string, a: Json) => { const f = coreFor(sam, s).operate; if (!f) throw new Error('no operate'); return (await f(o, a, sam)) as Json; };
		const b = await op('addSupplierBill', { supplier_id: sup, number: 'B-1', billed_on: '2026-06-01', net_cents: 5000 });
		expect(b).toMatchObject({ status: 'draft', supplier: 'Lens Depot', due_on: '2026-06-15', paid_cents: 0 });
		expect(await op('updateSupplierBill', { id: b.id, tax_cents: 400 })).toMatchObject({ net_cents: 5000, tax_cents: 400, number: 'B-1' });
		await op('approveSupplierBill', { id: b.id });
		expect(await op('paySupplierBill', { id: b.id })).toMatchObject({ status: 'paid', paid_cents: 5400 });
		const o = await op('createPurchaseOrder', { supplier_id: sup }), l = await op('addPurchaseOrderLine', { id: o.id, model_id: light, qty: 2, unit_cents: 100 });
		expect(await op('receivePartOfPurchaseOrder', { id: o.id, line_id: l.lines[0].id, qty: 1 })).toMatchObject({ status: 'sent', lines: [{ came: 1 }] });
		// The list and the supplier's page say it as its own page does.
		expect([await load('orders'), await load('supplier', `?id=${sup}`), await load('order', `?id=${o.id}`)].map((x) => x.includes('Sent, part of it came'))).toEqual([true, true, true]);
		expect(await op('closePurchaseOrder', { id: o.id })).toMatchObject({ status: 'received' });
		expect((await op('listSupplierBills', { status: 'paid' })).data).toHaveLength(1);
	});
});
