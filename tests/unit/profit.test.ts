// What a booking earned, with the real plugins that know a part of it: Pricing, Suppliers, Repairs and Job profit. What must
// hold: no sum counts twice, nothing that isn't known passes for a zero, last year's margin stays what it was, and nobody
// without the right sees a cost.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, changeReturn, createBooking, scanIn, scanOut, setLine } from '../../src/lib/server/custody';
import { bookingResults } from '../../src/lib/server/booking-results';
import { bulkFields, fieldViews, listColumns, saveFields, setField } from '../../src/lib/server/record-fields';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { apiRequest, recordParts, hookContext, pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import type { FigureContext, PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { makeKey } from '../../src/plugins/api/keys';
import { createInvoice, issueInvoice, recordPayment } from '../../src/plugins/pricing/index';
import { issueCredit } from '../../src/plugins/pricing/credits';
import { onePage } from '../../src/plugins/pricing/invoice-page';
import { acceptQuote, createQuote, quoteActions, sendQuote } from '../../src/plugins/pricing/quotes';
import { addOrderLine, createOrder, createSubrental, lineFor, moveOrder } from '../../src/plugins/supply/orders';
import { approveBill, payBill, saveBill } from '../../src/plugins/supply/bills';
import { shareBill } from '../../src/plugins/supply/costs';
import { profit } from '../../src/plugins/profit/index';
import { countDue } from '../../src/plugins/profit/results';
import { costDays } from '../../src/plugins/profit/store';
import { figures } from '../../src/plugins/profit/figures';
import { homeWidgets } from '../../src/plugins/profit/home';
import { coreFor } from '../../src/lib/server/plugin-core';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
const DAY = 864e5;
let s: Store, cam: number, tripod: number, ada: number, sup: number, tests = 0;
const base = Date.now() + DAY;
const from = async (id: string, now = new Date()) => ({ ...(await hookContext(s, await settingsFor(id, s), 1)), now });
const set = (id: string, v: Json) => run(sql`UPDATE plugin_state SET settings = ${JSON.stringify(v)} WHERE id = ${id}`, s);
async function press(sub: string, action: string, form: Json, role = 'admin'): Promise<Json> {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, String(v));
	return await profit.pages![sub].actions![action]({ ...(await pageCtx(sub, '', role)), form: f } as never) as Json;
}
async function pageCtx(sub: string, q = '', role = 'admin'): Promise<PageContext> {
	return { ...(await from('profit')), staffId: 1, staffRole: role, terms: {}, can: () => role === 'admin', url: new URL(`http://x/p/profit/${sub}${q}`) } as unknown as PageContext;
}
const load = async (sub: string, q = '', role = 'admin') => JSON.stringify(await profit.pages![sub].load!(await pageCtx(sub, q, role)));
const cost = async (key: string, cents: string, everywhere = '') =>
	expect(await press('costs', 'set', { [key[0] === 'k' ? 'kit' : 'model']: key, cost: cents, everywhere })).toMatchObject({ ok: true });
/** Three days, `far` weeks from now so stock never runs out. */
async function booking(lines: Array<[number, number]> = [[cam, 1]], far = 0) {
	const pickupAt = new Date(base + far * 7 * DAY),
		b = await createBooking({ borrowerId: ada, pickupAt, returnAt: new Date(pickupAt.getTime() + 3 * DAY), lines: lines.map(([m, qty]) => ({ target: { modelId: m }, qty })), staffId: 1 }, s);
	if (!b.ok) throw new Error(JSON.stringify(b));
	return b.id;
}
const result = async (id: number) => (await bookingResults([id], s)).get(id)!;
const costs = async (id: number) => (await result(id)).costs.map((c) => [c.label, c.cents, c.stage, c.missing] as const);
const invoice = async (id: number) => {
	const c = await from('pricing'), i = await createInvoice(c, id);
	if (!i.ok) throw new Error(i.message);
	expect(await issueInvoice(c, i.id)).toMatchObject({ ok: true });
	return i.id;
};
const bill = async (v: Json) => {
	const c = (await from('supply')) as never,
		r = await saveBill(c, null, { supplierId: sup, number: `B${Math.random()}`, what: '', billedOn: '2026-06-01', dueOn: '', net: 0, tax: 0, orderId: null, subrentalId: null, ...v }) as Json;
	expect(r).toMatchObject({ ok: true });
	expect(await approveBill(c, r.id)).toMatchObject({ ok: true });
	return r.id as number;
};

beforeEach(async () => {
	tests++;
	s = await openStore(await freshWhere('cc-profit'));
	useStore(s); setPluginSource(() => PLUGINS);
	const at = '2026-01-01T00:00:00.000Z';
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${at})`, s);
	for (const p of ['pricing', 'supply', 'incidents', 'profit']) await setEnabled(p, true, 1, s);
	cam = await modelId('Camera', 'Cameras', s); tripod = await modelId('Tripod', 'Grip', s);
	await addItems(cam, 3, [], null, s); await addItems(tripod, 3, [], null, s);
	for (const [m, c] of [[cam, 10000], [tripod, 2000]]) await run(
		sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, ${String(c)} FROM models WHERE id = ${m}`,
		s
	);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', '', ${at})`, s)).lastInsertRowid);
	sup = Number((await pluginDb(s).run(`INSERT INTO p_supply_suppliers (name, pay_days, active, created_at, updated_at) VALUES ('Lens Depot', 14, 1, ?, ?)`, at, at)).lastInsertRowid);
});

describe('what our own gear costs', () => {
	it('is the cost of a day, for every day the booking pays for, and unknown until somebody says', async () => {
		const b = await booking([[cam, 2], [tripod, 1]]);
		expect(await costs(b)).toEqual([['What a day of Camera costs', 0, 'agreed', true], ['What a day of Tripod costs', 0, 'agreed', true]]);
		// Never a margin of everything.
		expect(await result(b)).toMatchObject({ incomeCents: 66000, missing: ['What a day of Camera costs', 'What a day of Tripod costs'] });
		await cost(`m${cam}`, '20.00');
		expect(await costs(b)).toEqual([['Our own gear: 2 pieces, 3 days', 12000, 'planned', false], ['What a day of Tripod costs', 0, 'agreed', true]]);
		await cost(`m${tripod}`, '5');
		expect(await result(b)).toMatchObject({ incomeCents: 66000, costCents: 13500, marginCents: 52500, missing: [], stage: 'planned' });
		// A cost of nothing is a cost.
		await cost(`m${tripod}`, '0', 'yes');
		expect(await result(b)).toMatchObject({ costCents: 12000, missing: [] });
	});
	it('stays what it was when the cost changes, unless it was written down wrong', async () => {
		await cost(`m${cam}`, '20');
		const old = await booking();
		await cost(`m${cam}`, '50');
		const now = await booking([[cam, 1]], 2);
		expect([(await result(old)).costCents, (await result(now)).costCents]).toEqual([6000, 15000]);
		// Clearing it doesn't touch them either, and one with no cost of its own is unknown again.
		await cost(`m${cam}`, '');
		const later = await booking([[cam, 1]], 4);
		expect([(await result(old)).costCents, (await result(now)).costCents, (await result(later)).missing.length]).toEqual([6000, 15000, 1]);
		await cost(`m${cam}`, '30', 'yes');
		expect([(await result(old)).costCents, (await result(now)).costCents, (await result(later)).costCents]).toEqual([9000, 9000, 9000]);
		// One booking can take today's.
		await cost(`m${cam}`, '40');
		expect((await result(old)).costCents).toBe(9000);
		expect(await press('booking', 'today', { booking: old })).toMatchObject({ ok: true });
		expect([(await result(old)).costCents, (await result(now)).costCents]).toEqual([12000, 9000]);
	});
	it('counts what went out once it is back, and nothing for one that was called off', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking([[cam, 2]]), off = await booking([[cam, 1]], 3), code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${cam} ORDER BY id LIMIT 1`, s))!.code;
		const out = new Date(base + 1000);
		expect(await scanOut(b, code, 1, out, s)).toMatchObject({ ok: true });
		expect((await result(b)).costCents).toBe(12000);
		await run(sql`UPDATE booking_lines SET qty = 1 WHERE booking_id = ${b}`, s);
		expect(await scanIn(code, 1, { now: new Date(base + 2 * DAY) }, s)).toMatchObject({ ok: true });
		await run(sql`UPDATE booking_lines SET qty = 2 WHERE booking_id = ${b}`, s);
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${b}`, s))!.status).toBe('returned');
		expect(await costs(b)).toEqual([['Our own gear: 1 piece, 3 days', 6000, 'final', false]]);
		await cancelBooking(off, 1, s);
		expect(await result(off)).toMatchObject({ costCents: 0, marginCents: 0, stage: 'final' });
	});
	it('leaves out gear that was rented in, and can be left out altogether', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking([[cam, 2]]), at = new Date(base), c = await from('supply');
		expect(
			await createSubrental(c as never, {
				supplierId: sup, modelId: cam, optionId: null, qty: 1, start: new Date(at.getTime() - 3600_000), end: new Date(base + 4 * DAY),
				costCents: 9000, bookingId: b
			})
		).toMatchObject({ ok: true });
		expect((await costs(b)).map((x) => x[1]).sort((x, y) => x - y)).toEqual([6000, 9000]);
		await set('profit', { own_gear: false });
		expect((await costs(b)).map((x) => x[1])).toEqual([9000]);
	});
});

describe('what a supplier costs', () => {
	it('is the order, then the bill in its place, and never both', async () => {
		const b = await booking(), c = (await from('supply')) as never;
		const sub = await createSubrental(c, {
			supplierId: sup, modelId: tripod, optionId: null, qty: 1, start: new Date(base - 3600_000), end: new Date(base + 4 * DAY),
			costCents: 5000, bookingId: b
		}) as Json;
		const mine = async () => (await costs(b)).filter((x) => x[0].includes('Lens Depot'));
		expect(await mine()).toMatchObject([[expect.any(String), 5000, 'planned', false]]);
		const po = await createOrder(c, sup, '', sub.id) as Json;
		expect(await addOrderLine(c, po.id, { modelId: null, optionId: null, description: 'Tripod for the week', qty: 1, unitCents: 6000 })).toMatchObject({ ok: true });
		expect((await mine()).map((x) => x[1])).toEqual([6000]);
		// The bill names both the order and what was rented in. It is one bill.
		await bill({ net: 6500, tax: 500, orderId: po.id, subrentalId: null });
		expect(await mine()).toMatchObject([[expect.any(String), 6500, 'final', false]]);
	});
	it('is only what was ordered for the job, and never what is ours to keep', async () => {
		const b = await booking(), other = await booking([[cam, 1]], 2), c = (await from('supply')) as never, o = await createOrder(c, sup) as Json;
		const add = async (v: Json) => expect(await addOrderLine(c, o.id, { modelId: null, optionId: null, description: 'x', qty: 1, unitCents: 0, ...v } as never)).toMatchObject({ ok: true });
		await add({ description: 'Gel rolls', qty: 2, unitCents: 1500, bookingId: b });
		await add({ description: 'Courier', unitCents: 7000, bookingId: other });
		// Gear from the catalog stays here after: it isn't this job's cost.
		await add({ modelId: tripod, description: '', unitCents: 90000, bookingId: b });
		const say = async (id: number) => (await costs(id)).filter((x) => x[0].includes('Lens Depot')).map((x) => [x[1], x[2]]);
		expect([await say(b), await say(other)]).toEqual([[[3000, 'planned']], [[7000, 'planned']]]);
		const kept = (await all<Json>(sql`SELECT id FROM p_supply_order_lines WHERE model_id = ${tripod}`, s))[0].id;
		expect(await lineFor(c, o.id, Number(kept), { bookingId: b, ours: false })).toMatchObject({ ok: true });
		expect((await say(b)).map((x) => x[0])).toEqual([3000, 90000]);
		await lineFor(c, o.id, Number(kept), { bookingId: b, ours: true });
		// A bill for less than the order is a part of it; when it is all there it is shared over the lines, to the cent.
		expect(await moveOrder(c, o.id, 'send')).toMatchObject({ ok: true });
		await bill({ net: 1000, orderId: o.id });
		expect(await say(b)).toEqual([[3000, 'agreed']]);
		await bill({ net: 100001, orderId: o.id });
		const all3 = [...(await say(b)), ...(await say(other))].reduce((n, x) => n + Number(x[0]), 0);
		expect(all3).toBe(Math.round((101001 * 10000) / 100000));
		expect((await say(b))[0][1]).toBe('final');
	});
	it('takes the bills as the cost once an order is paid, also when they came to less', async () => {
		const b = await booking(), c = (await from('supply')) as never, o = await createOrder(c, sup) as Json;
		await addOrderLine(c, o.id, { modelId: null, optionId: null, description: 'Generator', qty: 1, unitCents: 10000, bookingId: b });
		await moveOrder(c, o.id, 'send');
		const id = await bill({ net: 8000, orderId: o.id });
		expect((await costs(b)).filter((x) => x[0].includes('Generator')).map((x) => x[1])).toEqual([10000]);
		await run(sql`UPDATE p_supply_orders SET status = 'received' WHERE id = ${o.id}`, s);
		expect(await payBill(c, id, { cents: 8000, paidOn: '2026-06-02', how: '' })).toMatchObject({ ok: true });
		await run(sql`UPDATE p_supply_orders SET status = 'paid' WHERE id = ${o.id}`, s);
		expect((await costs(b)).filter((x) => x[0].includes('Generator')).map((x) => [x[1], x[2]])).toEqual([[8000, 'final']]);
	});
});

describe('what comes in, and when a result is final', () => {
	it('is the invoice in place of the estimate, less what was given back, before tax', async () => {
		await set('pricing', { tax_pct: 10 });
		const b = await booking();
		expect(await result(b)).toMatchObject({ incomeCents: 30000, stage: 'planned' });
		const i = await invoice(b), row = (await get<Json>(sql`SELECT subtotal_cents, total_cents FROM p_pricing_invoices WHERE id = ${i}`, s))!;
		expect(await result(b)).toMatchObject({ incomeCents: 30000, stage: 'agreed' });
		const c = await from('pricing');
		expect(await recordPayment(c.db, c.core, new Date(), { invoiceId: i, amountCents: Number(row.total_cents), currency: 'USD', provider: 'cash', providerRef: 'a', byHand: true })).toBe('recorded');
		const credit = await issueCredit(c as never, i, { amountCents: Math.round(Number(row.total_cents) / 3), how: 'cash', reason: 'Late' });
		expect(credit).toMatchObject({ ok: true });
		expect((await result(b)).incomeCents).toBe(20000);
	});
	it('names the days a booking was kept longer than its invoice charges, and gives no percentage until they are billed', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking();
		await invoice(b);
		expect(await result(b)).toMatchObject({ missing: [], marginPct: 80 });
		expect(await changeReturn(b, new Date(base + 5 * DAY), 1, new Date(), s)).toMatchObject({ ok: true });
		expect(await result(b)).toMatchObject({ incomeCents: 30000, costCents: 10000, marginCents: 20000, marginPct: null, missing: ['2 more days, not billed yet'] });
		expect(await load('')).toContain('1 thing isn’t known');
	});
	it('is final when it is back, invoiced and everything is known, and says so once', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking(), code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${cam} ORDER BY id LIMIT 1`, s))!.code;
		await invoice(b);
		const said = async (a: string) => (await all(sql`SELECT id FROM audit_log WHERE action = ${a}`, s)).length, tick = async (n: number) => countDue(await from('profit', new Date(base + n * DAY)));
		await scanOut(b, code, 1, new Date(base + 1000), s);
		await tick(1);
		expect(await said('profit_final')).toBe(0);
		await scanIn(code, 1, { now: new Date(base + 2 * DAY) }, s);
		expect(await result(b)).toMatchObject({ stage: 'final', incomeCents: 30000, costCents: 6000, marginCents: 24000, marginPct: 80 });
		await tick(2.1); await tick(4); await tick(6);
		expect([await said('profit_final'), await said('profit_low')]).toEqual([1, 0]);
		// The report has it, on the day it came back, and leaves out what isn't fully known.
		const ctx = { ...(await from('profit')), from: new Date(base), to: new Date(base + 3 * DAY) } as unknown as FigureContext;
		const figure = async (key: string) => (await figures.find((f) => f.key === key)!.load!(ctx) as Array<{ value: number }>).map((r) => r.value);
		expect([await figure('margin'), await figure('costs'), await figure('gaps')]).toEqual([[24000], [6000], []]);
		await run(sql`DELETE FROM p_profit_kept`, s); await run(sql`DELETE FROM record_fields WHERE plugin = 'profit'`, s);
		await tick(9);
		expect([await figure('margin'), await figure('gaps')]).toEqual([[], [1]]);
	});
	it('says in a report what isn’t counted yet, until it is: no sum of nothing passes for an answer', async () => {
		const now = new Date(Date.now() + 10 * 60_000), read = async () => (await coreFor(1, s).reports!(1))!;
		await booking();
		// A booking of this minute waits for the job, and isn't worth a word.
		const { stillCounting } = await import('../../src/plugins/profit/results');
		expect(await stillCounting(await from('profit'))).toBeNull();
		expect(await stillCounting(await from('profit', now))).toBe('Still counting: 1 {booking} isn’t in these sums yet. It takes a few minutes.');
		await run(sql`UPDATE bookings SET created_at = ${new Date(Date.now() - DAY).toISOString()}`, s);
		for (const name of ['profit.jobs', 'profit.path']) expect((await (await read()).report(name))!.unfinished, name).toBe('Still counting: 1 booking isn’t in these sums yet. It takes a few minutes.');
		await countDue(await from('profit', now));
		for (const name of ['profit.jobs', 'profit.path']) expect((await (await read()).report(name))!.unfinished, name).toBeNull();
	});
	it('says when a job loses money, also on its estimate, when a price can still be changed, and once', async () => {
		const b = await booking();
		expect(await press('booking', 'addCost', { booking: b, label: 'Crane', cost: '900' })).toMatchObject({ ok: true });
		const low = async () => (await all(sql`SELECT id FROM audit_log WHERE action = 'profit_low'`, s)).length;
		await countDue(await from('profit'));
		expect(await low()).toBe(1);
		expect(await load('', '?show=low')).toContain(`#${b}, Ada Park`);
		expect((await homeWidgets[0].load({ ...(await from('profit')), rows: 5, choice: null } as never))!.rows).toHaveLength(1);
		await invoice(b);
		await countDue(await from('profit', new Date(Date.now() + DAY / 2))); await countDue(await from('profit', new Date(Date.now() + DAY)));
		expect(await low()).toBe(1);
		expect(await load('', '?show=low')).toContain(`#${b}, Ada Park`);
	});
});

describe('the lists, right after something changed', () => {
	const low = async () => await load('', '?show=low'), told = () => all<Json>(sql`SELECT staff_id, entity_id FROM audit_log WHERE action = 'profit_low' ORDER BY id`, s);
	/** An order's line of 900.00, and a way to say which booking it is for. */
	const crane = async () => {
		const c = (await from('supply')) as never, o = await createOrder(c, sup) as Json;
		expect(await addOrderLine(c, o.id, { modelId: null, optionId: null, description: 'Crane', qty: 1, unitCents: 90000 })).toMatchObject({ ok: true });
		const line = Number((await get<Json>(sql`SELECT id FROM p_supply_order_lines WHERE order_id = ${o.id}`, s))!.id);
		return { c, order: o.id as number, line, goes: async (b: number | null) => expect(await lineFor(c, o.id, line, { bookingId: b, ours: false })).toMatchObject({ ok: true }) };
	};
	it('have a loss at once, also when an order moved from one booking to the other, and leave the news to the minute job', async () => {
		const a = await booking(), b = await booking([[cam, 1]], 2), k = await crane();
		await invoice(a); await invoice(b);
		await countDue(await from('profit'));
		expect(await low()).not.toContain('Ada Park');
		await k.goes(a);
		expect(await low()).toContain(`#${a}, Ada Park`);
		await k.goes(b);
		const now = await low();
		expect([now.includes(`#${a}, Ada Park`), now.includes(`#${b}, Ada Park`)]).toEqual([false, true]);
		// Opening a list says nothing to anybody in the reader's name; a minute later the job says it, once.
		expect(await told()).toEqual([]);
		await countDue(await from('profit')); await countDue(await from('profit'));
		expect((await told()).map((r) => Number(r.entity_id))).toEqual([b]);
		expect((await homeWidgets[0].load({ ...(await from('profit')), rows: 5, choice: null } as never))!.rows).toMatchObject([{ text: `#${b}, Ada Park` }]);
		const { supply } = await import('../../src/plugins/supply/index'), f = new FormData();
		f.set('order', String(k.order)); f.set('id', String(k.line));
		expect(
			await supply.pages!.order.actions!.removeLine({
				...(await from('supply')), staffId: 1, staffRole: 'admin', terms: {}, can: () => true, url: new URL('http://x/p/supply/order'),
				form: f
			} as never)
		).toMatchObject({ ok: true });
		expect(await low()).not.toContain('Ada Park');
	});
	it('have one that was booked a moment ago, before the minute job ever saw it', async () => {
		const b = await booking();
		await press('booking', 'addCost', { booking: b, label: 'Crane', cost: '900' });
		await invoice(b);
		expect(await low()).toContain(`#${b}, Ada Park`);
		expect(await told()).toEqual([]);
	});
	it('go by the percent in the settings, all of them the same', async () => {
		await cost(`m${cam}`, '40');
		const b = await booking(), named = `#${b}, Ada Park`;
		await invoice(b);
		const widget = async () => (await homeWidgets[0].load({ ...(await from('profit')), rows: 5, choice: null } as never))!.rows;
		// 300.00 less 120.00: it keeps 60 percent.
		expect([(await low()).includes(named), (await widget())!.length]).toEqual([false, 0]);
		await set('profit', { low_pct: 60 });
		expect((await low()).includes(named)).toBe(false);
		await set('profit', { low_pct: 61 });
		const list = await low();
		for (const w of [named, 'Under 61% margin', '"tone":"warn"']) expect(list).toContain(w);
		expect(await widget()).toMatchObject([{ text: named, note: '$180.00' }]);
		expect(await load('booking', `?id=${b}`)).toContain('Under 61%');
		await countDue(await from('profit', new Date(Date.now() + 11 * 60_000)));
		expect((await told()).map((r) => Number(r.entity_id))).toEqual([b]);
	});
	it('leave out one whose price isn’t whole yet, as its own page does', async () => {
		await cost(`m${cam}`, '90');
		const b = await booking();
		await invoice(b);
		expect(await low()).not.toContain('Ada Park');
		expect(await changeReturn(b, new Date(base + 9 * DAY), 1, new Date(), s)).toMatchObject({ ok: true });
		expect(await result(b)).toMatchObject({ incomeCents: 30000, marginPct: null });
		expect((await result(b)).marginCents).toBeLessThan(0);
		expect(await low()).not.toContain('Ada Park');
		expect(await load('booking', `?id=${b}`)).not.toContain('It costs more than it brings in');
	});
	it('and a report too, when the bill comes after everything was back and done', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking(), k = await crane(), code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${cam} ORDER BY id LIMIT 1`, s))!.code;
		await invoice(b); await k.goes(b);
		expect(await moveOrder(k.c, k.order, 'send')).toMatchObject({ ok: true });
		await scanOut(b, code, 1, new Date(base + 1000), s); await scanIn(code, 1, { now: new Date(base + 2 * DAY) }, s);
		await countDue(await from('profit'));
		const ctx = { ...(await from('profit')), from: new Date(base), to: new Date(base + 3 * DAY) } as unknown as FigureContext;
		const spent = async () => (await figures.find((f) => f.key === 'costs')!.load!(ctx) as Array<{ value: number }>).map((r) => r.value);
		expect(await spent()).toEqual([96000]);
		await bill({ net: 95000, orderId: k.order });
		expect(await spent()).toEqual([101000]);
		// A gear cost put right for every booking, old ones too.
		await cost(`m${cam}`, '30', 'yes');
		expect(await spent()).toEqual([104000]);
	});
	it('asks every plugin whose sums a record is a part of, and passes over one that isn’t anybody’s', async () => {
		const b = await booking(), i = await invoice(b), k = await crane(), core = coreFor(1, s);
		await k.goes(b);
		const behind = async (...r: Array<[string, number]>) => (await core.bookingsBehind!(r.map(([kind, id]) => ({ kind, id })))).sort();
		expect([await behind(['invoice', i]), await behind(['purchase_order', k.order]), await behind(['booking', 77]), await behind(['invoice', 999], ['nonsense', 1], ['booking', 0], ['booking', -1], ['booking', 1.5])]).toEqual([[b], [b], [77], []]);
	});
});

describe('what a day of gear costs', () => {
	it('is counted for the days Pricing charges, not the ones on the calendar', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking();
		expect((await result(b)).costCents).toBe(6000);
		await set('pricing', { min_days: 5 });
		expect(await costs(b)).toEqual([['Our own gear: 1 piece, 5 days', 10000, 'planned', false]]);
	});
	it('can be put right on old bookings also when today’s cost is right already', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking();
		await cost(`m${cam}`, '30');
		expect((await result(b)).costCents).toBe(6000);
		await cost(`m${cam}`, '30');
		expect((await result(b)).costCents).toBe(6000);
		await cost(`m${cam}`, '30', 'yes');
		expect((await result(b)).costCents).toBe(9000);
	});
	it('is written on the model itself, and what bookings hold stays whoever changes it, and how', async () => {
		const field = 'f_profit__day_cost', staff = { role: 'staff' as const, perms: [] as string[], all: false };
		await cost(`m${cam}`, '20');
		const b = await booking();
		const views = await fieldViews('model', cam, 'admin', s);
		expect(views.find((f) => f.name === field)).toMatchObject({ value: '20.00' });
		// Nobody without the right learns that there is such a field: not on the page, in the list, in bulk, or in a file.
		expect((await fieldViews('model', cam, staff, s)).some((f) => f.name === field)).toBe(false);
		expect((await listColumns('model', [cam], staff, s)).cols.some((x) => x.name === field)).toBe(false);
		expect((await bulkFields('model', staff, s)).some((x) => x.name === field)).toBe(false);
		expect([(await exportSheet('models', s)).includes('day_cost'), (await exportSheet('models', s, 1)).includes('day_cost')]).toEqual([false, true]);
		expect(await setField('model', cam, field.slice(2), '1', staff, 2, s)).toMatchObject({ ok: false, field: 'field' });
		// On its page, over a file, and the file undone: the booking keeps the cost it was booked with.
		const f = new FormData(); f.set(field, '30');
		expect(await saveFields('model', cam, f, 'admin', 1, s, undefined)).toMatchObject({ errors: {}, changed: 1 });
		expect((await result(b)).costCents).toBe(6000);
		const csv = 'name,day_cost\nCamera,40\n', plan = await checkSheet('models', csv, 1, new Date(), s), done = await applySheet('models', csv, plan.print, 1, new Date(), s);
		expect(done.ok).toBe(true);
		const next = await booking([[cam, 1]], 1);
		expect([(await result(b)).costCents, (await result(next)).costCents]).toEqual([6000, 12000]);
		await undoSheet((done as { id: number }).id, 1, new Date(), s);
		const last = await booking([[cam, 1]], 2);
		expect([(await result(b)).costCents, (await result(next)).costCents, (await result(last)).costCents]).toEqual([6000, 12000, 9000]);
		expect(Number((await get<Json>(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'profit_gear_cost'`, s))!.n)).toBe(4);
		// The model says how many keep another one, with one button for when that one was wrong.
		const part = (await recordParts({ id: 1, role: 'admin', perms: [], all: true } as never, { kind: 'model', id: cam }, s)).find((x) => x.plugin === 'profit')!;
		expect(JSON.stringify(part)).toContain('2 bookings keep');
		await cost(`m${cam}`, '30', 'yes');
		expect((await recordParts({ id: 1, role: 'admin', perms: [], all: true } as never, { kind: 'model', id: cam }, s)).some((x) => x.plugin === 'profit')).toBe(false);
		expect((await result(b)).costCents).toBe(9000);
	});
	it('keeps every cost somebody wrote before it moved onto the records', async () => {
		const s2 = await openStore(await freshWhere('cc-profit-old'));
		const at = '2026-01-01T00:00:00.000Z', old = { ...profit, migrations: profit.migrations.slice(0, 1) };
		useStore(s2);
		try {
			setPluginSource(() => [old]);
			await setEnabled('profit', true, null, s2);
			const m = await modelId('Crane', 'Grip', s2), k = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Crane kit', ${at})`, s2)).lastInsertRowid);
			await run(sql`INSERT INTO p_profit_rates (model_id, day_cents) VALUES (${m}, 1250)`, s2);
			await run(sql`INSERT INTO p_profit_rates (kit_model_id, day_cents) VALUES (${k}, 0)`, s2);
			await setEnabled('profit', false, null, s2);
			setPluginSource(() => PLUGINS);
			await setEnabled('profit', true, null, s2);
			expect((await all<Json>(sql`SELECT model_id, kit_model_id, day_cents FROM p_profit_rates ORDER BY day_cents`, s2)).map((r) => [r.model_id, r.kit_model_id, Number(r.day_cents)])).toEqual([[null, k, 0], [m, null, 1250]]);
			expect((await fieldViews('kit_model', k, 'admin', s2)).find((f) => f.name === 'f_profit__day_cost')?.value).toBe('0.00');
		} finally { useStore(s); setPluginSource(() => PLUGINS); }
	});
	it('has no page of its own, and every page has only blocks and boxes that can be drawn', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking();
		expect([await load('costs'), await load('costs', `?gear=m${cam}`), await load('costs', `?booking=${b}`)]).toEqual(['/models', `/models/${cam}`, `/p/profit/booking?id=${b}`].map((redirect) => JSON.stringify({ redirect })));
		await cost(`m${cam}`, '30');
		const kinds = new Set<string>();
		const walk = (v: unknown): void => {
			if (Array.isArray(v)) v.forEach(walk);
			else if (v && typeof v === 'object') { if ('type' in v) kinds.add(String(v.type)); Object.values(v).forEach(walk); }
		};
		for (const [sub, q] of [['', ''], ['', '?show=low'], ['', '?show=back'], ['booking', `?id=${b}`]]) walk(JSON.parse(await load(sub, q)));
		expect([...kinds].filter((k) => !['heading', 'text', 'notice', 'facts', 'stats', 'table', 'form', 'links', 'section', 'fold', 'hidden', 'select', 'boolean', 'number', 'checkbox'].includes(k))).toEqual([]);
		expect(await load('booking', `?id=${b}`)).toContain('"type":"hidden"');
	});
});

describe('a bill', () => {
	it('is shared over what it is for to the cent, in equal parts when that was ordered for nothing', () => {
		expect([shareBill(100, [1, 1, 1]), shareBill(100, [0, 0]), shareBill(90000, [10000, 20000])].map((x) => x.reduce((a, b) => a + b, 0))).toEqual([100, 100, 90000]);
		expect([shareBill(100, [0, 0]), shareBill(90000, [10000, 20000])]).toEqual([[50, 50], [30000, 60000]]);
	});
});

describe('the harder money', () => {
	const priced = async (actions: Record<string, any>, name: string, form: Json) => {
		const f = new FormData();
		for (const [k, v] of Object.entries(form)) f.set(k, String(v));
		const r = await actions[name]({ ...(await from('pricing')), staffId: 1, staffRole: 'admin', terms: {}, can: () => true, url: new URL('http://x/p/pricing/quote'), form: f });
		expect(r).toMatchObject({ ok: true });
	};
	const row = async (id: number) => {
		await countDue({ ...(await from('profit')), now: new Date(Date.now() + 11 * 60_000) }, 5000);
		return (await get<Json>(sql`SELECT * FROM p_profit_results WHERE booking_id = ${id}`, s))!;
	};
	/** An accepted quote for the booking, 50.00 off it, with a quarter to pay first. */
	const quoted = async (b: number) => {
		const c = await from('pricing') as never, q = await createQuote(c, { bookingId: b });
		if (!q.ok) throw new Error(q.message);
		await priced(quoteActions, 'addLine', { id: q.id, gear: '', discount: 'yes', label: 'Off', qty: 1, days: 1, rate: '50.00' });
		await priced(quoteActions, 'deposit', { id: q.id, deposit_kind: 'percent', deposit_value: '25' });
		expect(await sendQuote(c, q.id)).toMatchObject({ ok: true });
		return q.id;
	};
	const say = async (id: number) => (await get<{ token: string }>(sql`SELECT token FROM p_pricing_quotes WHERE id = ${id}`, s))!.token;

	it('a quote counts once it is accepted, at its own price, and gives way to the invoice made from it', async () => {
		await set('pricing', { tax_pct: 10 });
		await cost(`m${cam}`, '20');
		const b = await booking(), q = await quoted(b);
		expect(await result(b)).toMatchObject({ incomeCents: 30000, stage: 'planned' });
		expect((await result(b)).income[0].label).toContain('isn’t accepted yet');
		expect(await acceptQuote(await from('pricing') as never, await say(q))).toMatchObject({ ok: true });
		await run(sql`UPDATE record_fields SET value = '99900' WHERE field = 'day_rate'`, s);
		expect(await result(b)).toMatchObject({ incomeCents: 25000, costCents: 6000, marginCents: 19000, marginPct: 76, stage: 'agreed', missing: [] });
		await invoice(b);
		const after = await result(b);
		expect(after).toMatchObject({ incomeCents: 25000, marginCents: 19000 });
		expect(after.income).toHaveLength(1);
	});
	it('a deposit is money come in, and never income beside the invoice', async () => {
		const b = await booking(), q = await quoted(b), c = await from('pricing');
		expect(await acceptQuote(c as never, await say(q))).toMatchObject({ ok: true });
		const i = await invoice(b), dep = Number((await get<Json>(sql`SELECT deposit_cents FROM p_pricing_invoices WHERE id = ${i}`, s))!.deposit_cents);
		expect(dep).toBe(6250);
		expect(await recordPayment(c.db, c.core, new Date(), { invoiceId: i, amountCents: dep, currency: 'USD', provider: 'cash', providerRef: 'd', byHand: true })).toBe('recorded');
		expect((await result(b)).incomeCents).toBe(25000);
		expect(await row(b)).toMatchObject({ income_cents: 25000, agreed_cents: 25000, invoiced_cents: 25000, collected_cents: 6250 });
	});
	it('a discount on an invoice is taken off before tax', async () => {
		await set('pricing', { tax_pct: 10 });
		const b = await booking(), made = await createInvoice(await from('pricing'), b);
		if (!made.ok) throw new Error(made.message);
		await priced(onePage.actions!, 'addLine', { id: made.id, kind: 'discount', label: 'Off', amount: '30.00' });
		expect((await result(b)).incomeCents).toBe(27000);
		expect(await issueInvoice(await from('pricing'), made.id)).toMatchObject({ ok: true });
		expect((await result(b)).incomeCents).toBe(27000);
	});
	it('a booking called off counts only what was paid, and says so while its invoice is open', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking(), i = await invoice(b);
		expect(await cancelBooking(b, 1, s)).toMatchObject({ ok: true });
		const number = (await get<{ number: string }>(sql`SELECT number FROM p_pricing_invoices WHERE id = ${i}`, s))!.number;
		const open = await result(b);
		expect(open).toMatchObject({ incomeCents: 0, costCents: 0, marginPct: null, missing: [`Called off, and invoice ${number} isn’t paid`] });
		expect(open.stage).not.toBe('final');
		const page = await load('booking', `?id=${b}`);
		expect(page).toContain('It was called off.');
		expect(page).not.toMatch(/nothing is left to come|100%/i);
		// A deposit is money that came in; the rest may never be owed.
		await run(sql`UPDATE p_pricing_invoices SET paid_cents = 10000 WHERE id = ${i}`, s);
		expect(await result(b)).toMatchObject({ incomeCents: 10000, marginCents: 10000, marginPct: null, missing: [`Called off, and invoice ${number} isn’t paid in full`] });
		await run(sql`UPDATE p_pricing_invoices SET paid_cents = total_cents, status = 'paid' WHERE id = ${i}`, s);
		expect(await result(b)).toMatchObject({ incomeCents: 30000, marginPct: 100, missing: [], stage: 'final' });
		await run(sql`UPDATE p_pricing_invoices SET status = 'void' WHERE id = ${i}`, s);
		expect(await result(b)).toMatchObject({ incomeCents: 0, costCents: 0, missing: [], stage: 'final' });
	});
	it('gear put on after the invoice went out is a cost at once, and says that it isn’t billed', async () => {
		await cost(`m${cam}`, '20'); await cost(`m${tripod}`, '5');
		const b = await booking();
		await invoice(b);
		expect(await setLine(b, { modelId: tripod }, 1, 1, s)).toMatchObject({ ok: true });
		const r = await result(b);
		expect(r).toMatchObject({ incomeCents: 30000, costCents: 7500, marginPct: null });
		expect(r.missing).toEqual(['Tripod: put on since the invoice, not billed yet']);
		const page = await load('booking', `?id=${b}`);
		expect(page).toContain('Not complete. Part of what comes in isn’t known yet.');
		expect(page).toContain('Margin so far');
		expect(page).not.toContain('estimate');
		// Billed by hand on a second invoice, it is settled; a line taken off a draft on purpose never comes up.
		const c = await from('pricing'), more = await createInvoice(c, b, { followUp: true, empty: true });
		expect(more).toMatchObject({ ok: true });
		await priced(onePage.actions!, 'addLine', { id: (more as Json).id, kind: 'other', label: 'Tripod', amount: '60.00' });
		expect(await issueInvoice(c, (more as Json).id)).toMatchObject({ ok: true });
		expect(await result(b)).toMatchObject({ incomeCents: 36000, costCents: 7500, missing: [] });
	});
	it('gear that came back late costs its extra days too', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking(), code = String((await get<Json>(sql`SELECT code FROM items WHERE model_id = ${cam} LIMIT 1`, s))!.code);
		await run(sql`UPDATE bookings SET pickup_at = ${new Date(Date.now() - 5 * DAY).toISOString()}, return_at = ${new Date(Date.now() - 2 * DAY).toISOString()} WHERE id = ${b}`, s);
		expect(await scanOut(b, code, 1, new Date(Date.now() - 5 * DAY), s)).toMatchObject({ ok: true });
		expect(await scanIn(code, 1, {}, s)).toMatchObject({ ok: true });
		await invoice(b);
		// Three days and a late fee of two, against five days of the camera's own cost.
		expect(await result(b)).toMatchObject({ incomeCents: 50000, costCents: 10000, marginPct: 80, missing: [], stage: 'final' });
		expect((await costs(b))[0][0]).toBe('Our own gear: 1 piece, 5 days (3 booked, 2 late)');
		expect([costDays(3, 0, 3, 0), costDays(3, 6, 3, 2), costDays(1, 3, 3, 1), costDays(3, 3, 3, 2)]).toEqual([
			'3 days', '5 days (3 booked, 2 late)', '2 days (1 booked, 1 late)', '3 days booked, up to 2 more late'
		]);
	});
});

describe('who sees it', () => {
	it('is an administrator’s until a role is given the right', async () => {
		const { pluginPermissions, grantFor } = await import('../../src/lib/permissions');
		const known = pluginPermissions(profit);
		expect(known.filter((p) => p.key === 'profit.use')).toHaveLength(1);
		expect(grantFor('staff', null, known).perms).toEqual([]);
		// Every other plugin's pages stay open to staff.
		expect(grantFor('staff', null, pluginPermissions({ id: 'x', name: 'X' })).perms).toEqual(['x.use']);
	});
	it('marks its notice and every sum with that right', async () => {
		await cost(`m${cam}`, '20');
		const b = await booking(), c = await from('profit');
		const said = await profit.hooks!.bookingNotices!(c, { bookingId: b } as never);
		expect(said).toHaveLength(1);
		expect(said[0]).toMatchObject({ permission: 'profit.use', title: 'Margin: $240.00 (80%)', fact: { label: 'Margin', value: '$240.00 (80%)' } });
		expect((await result(b)).permissions).toEqual(['profit.use']);
		// Its history says that a cost changed, never what it is.
		expect(JSON.stringify(await all(sql`SELECT data FROM audit_log WHERE action LIKE 'profit%'`, s))).not.toContain('2000');
	});
	it('lets only an administrator write costs down', () => {
		for (const [sub, page] of Object.entries(profit.pages!)) expect([sub, Object.keys(page.actions ?? {}).filter((a) => !page.adminActions?.includes(a))]).toEqual([sub, []]);
	});
});

describe('its pages and its API', () => {
	const key = async (scopes: string[]) => {
		const x = makeKey();
		await run(sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_at) VALUES (${x.kid}, ${x.hash}, 'K', ${JSON.stringify(scopes)}, ${new Date().toISOString()})`, s);
		return x.key;
	};
	it('open, with everything and with nothing', async () => {
		expect(await load('')).toContain('No bookings are on or coming up.');
		const b = await booking([[cam, 1], [tripod, 1]]);
		// What isn't known is never a zero, which would read as free.
		for (const at of [await load(''), await load('booking', `?id=${b}`)]) { expect(at).toContain('Not known'); expect(at).not.toMatch(/"\$0\.00"/); }
		await cost(`m${cam}`, '20');
		expect(await load('')).toContain('1 thing isn’t known');
		const one = await load('booking', `?id=${b}`);
		for (const w of ['Our own gear: 1 piece, 3 days', 'What a day of Tripod costs', '$360.00', '$60.00', '$300.00']) expect(one).toContain(w);
		expect(await load('booking', '?id=999')).toContain('No booking has that number');
		expect(one).toContain(`/models/${tripod}`);
		expect([(await load('')).includes('Fill in what a day costs for 1 thing'), (await load('', '', 'staff')).includes('Fill in')]).toEqual([true, false]);
	});
	it('fills in blanks from the day rate', async () => {
		await cost(`m${cam}`, '20'); await cost(`m${tripod}`, '4');
		expect(await press('costs', 'fill', { share: 25 })).toMatchObject({ message: 'Everything with a day rate has a cost already.' });
		await cost(`m${tripod}`, '');
		expect(await press('', 'fill', { share: 25 })).toEqual({ ok: true, message: 'Filled in for 1 thing.' });
		expect((await all<Json>(sql`SELECT day_cents FROM p_profit_rates WHERE model_id = ${tripod}`, s))[0]).toEqual({ day_cents: 500 });
		expect(await press('costs', 'set', { model: 'm999', cost: '1' })).toMatchObject({ ok: false });
	});
	it('answers a program that may, and nobody else', async () => {
		await setEnabled('api', true, 1, s);
		const call = async (k: string, method: string, path: string, body?: unknown, q = '') =>
			(await apiRequest(
				{ method, path, query: new URLSearchParams(q), headers: { authorization: `Bearer ${k}` }, body: body ? JSON.stringify(body) : '', network: `p${tests}` },
				'https://x.example.org', s
			))! as { status: number; json: Json };
		const boss = await key(['profit:read', 'profit:manage']), clerk = await key(['bookings:read']), b = await booking();
		expect((await call(clerk, 'GET', `/job-results/${b}`)).status).toBe(403);
		expect((await call(boss, 'GET', `/job-results/${b}`)).json).toMatchObject({ id: b, income_cents: 30000, missing: ['What a day of Camera costs'], stage: 'planned' });
		expect((await call(boss, 'POST', '/gear-costs', { model_id: cam, day_cents: 2000 })).status).toBe(200);
		const added = await call(boss, 'POST', '/job-costs', { booking_id: b, label: 'Permit', cents: 4500 });
		expect(added.json).toMatchObject({ booking_id: b, label: 'Permit', cents: 4500 });
		expect((await call(boss, 'GET', `/job-results/${b}`)).json).toMatchObject({ cost_cents: 10500, margin_cents: 19500, margin_percent: 65, missing: [] });
		expect((await call(boss, 'DELETE', `/job-costs/${added.json.id}`)).status).toBeLessThan(300);
		expect((await call(boss, 'GET', '/job-results', undefined, 'status=reserved')).json.data).toHaveLength(1);
		expect((await call(boss, 'POST', `/job-results/${b}/todays-costs`)).json).toMatchObject({ id: b, cost_cents: 6000 });
		expect((await call(await key(['profit:read']), 'POST', '/gear-costs', { model_id: cam, day_cents: 1 })).status).toBe(403);
		// One thing at a time, and refused in words that fit whole cents too.
		const kit = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Camera kit', '2026-01-01T00:00:00.000Z')`, s)).lastInsertRowid);
		expect((await call(boss, 'POST', '/gear-costs', { model_id: cam, kit_model_id: kit, day_cents: 5 })).json.error.message).toBe('Name one model or one kind of kit.');
		expect((await get<Json>(sql`SELECT day_cents FROM p_profit_rates WHERE model_id = ${cam}`, s))!.day_cents).toBe(2000);
		expect(JSON.stringify((await call(boss, 'POST', '/job-costs', { booking_id: b, label: 'Permit', cents: 0 })).json)).not.toContain('45.00');
		// It never went out, so it never came back.
		expect(await cancelBooking(b, 1, s)).toMatchObject({ ok: true });
		await countDue({ ...(await from('profit')), now: new Date(Date.now() + 11 * 60_000) }, 5000);
		expect((await call(boss, 'GET', `/job-results/${b}`)).json.came_back_at).toBeNull();
	});
	it('gives a key for reports no margin, by any address, until it may read those too', async () => {
		await setEnabled('api', true, 1, s); await setEnabled('dashboards', true, 1, s); await cost(`m${cam}`, '20');
		const b = await booking();
		await countDue(await from('profit'), 5000);
		const reader = async (scopes: string[]) => {
			const k = await key(scopes);
			return (path: string, q = '') =>
				apiRequest({ method: 'GET', path, query: new URLSearchParams(q), headers: { authorization: `Bearer ${k}` }, body: '', network: `r${tests}` }, 'https://x.example.org', s) as Promise<Json>;
		};
		const plain = await reader(['reports:read']), both = await reader(['reports:read', 'profit:read']);
		for (const [path, q] of [['/report', 'name=profit.jobs'], ['/report', 'name=profit.path'], ['/report-file', 'name=profit.jobs&by=booking'], ['/figure', 'figure=profit.margin']]) {
			const no = await plain(path, q), yes = await both(path, q);
			expect([path, q, no.status >= 400, yes.status]).toEqual([path, q, true, 200]);
		}
		expect(JSON.stringify((await plain('/reports')).json)).not.toContain('profit.');
		expect(JSON.stringify((await both('/reports')).json)).toContain('profit.jobs');
		// The program's own profit is made of figures it may see, and stays.
		expect(JSON.stringify((await plain('/reports')).json)).toContain('core.');
		expect(b).toBeGreaterThan(0);
	});
});
