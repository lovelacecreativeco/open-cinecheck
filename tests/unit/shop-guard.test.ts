// Gear held from the website only while something stands behind the order (src/plugins/storefront/guard.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { openStore, run } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { mayPay, paymentReceived, pluginDb, runTicks, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { invoiceRef, pricing } from '../../src/plugins/pricing/index';
import { storefront } from '../../src/plugins/storefront/index';
import type { OutgoingEmail, PageContext, Plugin, PublicContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';
import { asked, testpay } from '../pretend-pay';

process.env.ORIGIN = 'http://shop.test';
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true }; } } };
const NOW = new Date('2027-03-01T18:00:00Z');
const MIN = 60_000;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); outbox.length = 0; asked.length = 0; });
afterEach(() => { vi.useRealTimers(); });

async function shop(name: string, o: { on?: string[]; settings?: Record<string, string | number | boolean>; stock?: number } = {}) {
	const s = await openStore(await freshWhere(name));
	setPluginSource(() => [pricing, storefront, mailer, testpay]);
	for (const id of ['pricing', 'storefront', ...(o.on ?? ['mailer', 'testpay'])]) await setEnabled(id, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('name', 'Lumen Rentals'), ('email_via', 'plugin:mailer'), ('email_from', 'Rentals <desk@example.org>')`, s);
	if (o.settings) await run(sql`UPDATE plugin_state SET settings = ${JSON.stringify(o.settings)} WHERE id = 'storefront'`, s);
	const m = await modelId('Cinema Camera', 'Cameras', s), db = pluginDb(s);
	await addItems(m, o.stock ?? 3, [], null, s);
	for (const [plugin, field, value] of [['pricing', 'day_rate', '4500'], ['storefront', 'online', '1']]) await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT ${plugin}, ${field}, 'model', id, created_at, ${value} FROM models WHERE id = ${m}`, s);
	const jars = new Map<string, Map<string, string>>();
	const jar = (who: string) => jars.get(who) ?? jars.set(who, new Map()).get(who)!;
	const pub = async (key: string, rest: string, who: string, net: string): Promise<PublicContext> => ({
		db, core: coreFor(null, s), settings: await settingsFor('storefront', s), url: new URL(`http://shop.test/pub/storefront/${key}`), rest, now: new Date(), zone: 'UTC', terms: {}, program: 'Lumen Rentals', network: net,
		cookies: { get: (n) => jar(who).get(n) ?? null, set: (n, v) => void jar(who).set(n, v), delete: (n) => void jar(who).delete(n) }
	});
	const act = async (key: string, name_: string, who: string, fields: Record<string, string>, rest = '', net = 'net-a') => {
		const form = new FormData();
		for (const [k, v] of Object.entries(fields)) form.set(k, v);
		return (await storefront.public![key].actions![name_]({ ...(await pub(key, rest, who, net)), form })) as Record<string, any>;
	};
	const load = async (key: string, rest: string) => (await storefront.public![key].load(await pub(key, rest, 'x', 'net-a'))) as Record<string, any>;
	/** One camera, ordered on the website by `who`. */
	const order = async (who: string, net?: string, email = `${who}@example.com`) => {
		await act('shop', 'add', who, { target: `m${m}`, qty: '1', from: '2027-03-09', to: '2027-03-11' }, '', net);
		return act('cart', 'checkout', who, { name: who, email, insurance: 'waiver' }, 'checkout', net);
	};
	/** The minute's job, `min` minutes after the start, and the emails it leads to. */
	const at = async (min: number) => { vi.setSystemTime(new Date(NOW.getTime() + min * MIN)); await runTicks(s, new Date()); await sendWaiting(s, new Date()); };
	const staff = async (): Promise<PageContext> => ({ db, core: coreFor(null, s), settings: await settingsFor('storefront', s), url: new URL('http://x/p/storefront'), staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date() });
	const press = async (action: string, id: number) => { const form = new FormData(); form.set('id', String(id)); return storefront.pages![''].actions![action]({ ...(await staff()), form }); };
	const one = <T>(q: string) => db.get<T>(q);
	const state = async () => ({ booking: (await one<{ status: string }>('SELECT status FROM bookings ORDER BY id DESC LIMIT 1'))?.status, invoice: (await one<{ status: string }>('SELECT status FROM p_pricing_invoices ORDER BY id DESC LIMIT 1'))?.status, order: (await one<{ status: string }>('SELECT status FROM p_storefront_orders ORDER BY id DESC LIMIT 1'))?.status, waits: (await one<{ pay_by: string | null }>('SELECT pay_by FROM p_storefront_orders ORDER BY id DESC LIMIT 1'))?.pay_by ?? null });
	const pay = async () => paymentReceived(s, { invoiceId: 1, amountCents: 1000, currency: 'USD', provider: 'testpay', providerRef: 'r1', reference: invoiceRef((await one<{ token: string }>('SELECT token FROM p_pricing_invoices WHERE id = 1'))!.token) });
	const free = () => coreFor(null, s).available({ modelId: m, from: new Date('2027-03-09T10:00:00Z'), to: new Date('2027-03-11T10:00:00Z') });
	const count = async (t: string) => Number((await one<{ n: number }>(`SELECT count(*) AS n FROM ${t}`))!.n);
	return { s, m, db, act, load, order, at, press, staff, one, state, pay, free, count };
}
const tokOf = (r: Record<string, any>) => String(r.redirect).split('/').pop()!;
const subjects = () => outbox.map((m) => m.subject);

describe('an order that waits for its deposit', () => {
	it('is let go when the deposit doesn’t come: canceled, nothing owed, the gear free, the customer told once', async () => {
		const t = await shop('guard-let-go');
		const r = await t.order('ada'), tok = tokOf(r);
		expect(r.redirect).toMatch(/^\/pub\/storefront\/order\//);
		expect(await t.state()).toEqual({ booking: 'reserved', invoice: 'open', order: 'confirmed', waits: '2027-03-01T18:30:00.000Z' });
		expect(await t.free()).toBe(2);
		expect(await t.load('order', tok)).toMatchObject({ state: 'confirmed', payBy: '2027-03-01T18:30:00.000Z', payByText: expect.stringMatching(/6:30\sPM/) });
		await t.at(29);
		expect((await t.state()).booking).toBe('reserved');
		expect(outbox.at(-1)).toMatchObject({ to: 'ada@example.com', subject: 'Pay the deposit to keep your booking with Lumen Rentals', text: expect.stringMatching(/until .*6:30\sPM while you pay[\s\S]*Pay the deposit: http:\/\/shop\.test\/pub\/pricing\/invoice\//) });
		await t.at(33);
		expect(await t.state()).toEqual({ booking: 'cancelled', invoice: 'void', order: 'let_go', waits: null });
		expect(await t.free()).toBe(3);
		expect(await t.load('order', tok)).toMatchObject({ state: 'let_go', pay: null });
		await t.at(34);
		expect(subjects().filter((x) => /go$/.test(x))).toHaveLength(1);
		expect(await t.count(`audit_log WHERE action = 'storefront_let_go'`)).toBe(1);
		// Nobody can pay for it any more, and the network it came from isn't kept.
		expect(await mayPay(t.s, 1)).toEqual({ ok: false, error: 'This invoice can’t be paid now.' });
		expect(await t.one('SELECT net FROM p_storefront_orders')).toEqual({ net: null });
	});
	it('stands once anything is paid, and is confirmed by email then', async () => {
		const t = await shop('guard-paid');
		const tok = tokOf(await t.order('ada'));
		vi.setSystemTime(new Date(NOW.getTime() + 20 * MIN));
		await t.pay();
		await t.at(21);
		expect(await t.state()).toMatchObject({ booking: 'reserved', order: 'confirmed', waits: null });
		expect(outbox.at(-1)?.subject).toBe('Your booking with Lumen Rentals is confirmed');
		expect((await t.load('order', tok)).payBy).toBeNull();
		await t.at(600);
		expect((await t.state()).booking).toBe('reserved');
		expect(subjects().filter((x) => /confirmed$/.test(x))).toHaveLength(1);
	});
	it('money that comes in after the time but before the minute’s job keeps the gear', async () => {
		const t = await shop('guard-close');
		await t.order('ada');
		vi.setSystemTime(new Date(NOW.getTime() + 45 * MIN));
		await t.pay();
		await t.at(46);
		expect(await t.state()).toMatchObject({ booking: 'reserved', order: 'confirmed', waits: null });
	});
	it('pressing Pay keeps the gear for the payment page, but not for ever', async () => {
		const t = await shop('guard-pressing');
		await t.order('ada');
		const start = () => coreFor(null, t.s).startPayment('testpay', { invoiceId: 1, number: 'INV-1', amountCents: 1000, currency: 'USD', description: 'x', email: 'ada@example.org', returnUrl: 'http://shop.test/a', cancelUrl: 'http://shop.test/a', reference: 'x' });
		vi.setSystemTime(new Date(NOW.getTime() + 29 * MIN));
		expect(await start()).toMatchObject({ ok: true });
		// The provider hears until when: 35 minutes from the press.
		expect(asked[0].until?.toISOString()).toBe('2027-03-01T19:04:00.000Z');
		await t.at(60);
		expect((await t.state()).booking).toBe('reserved');
		// Again and again: two hours after the first time at most.
		for (const min of [62, 95, 125, 145]) { vi.setSystemTime(new Date(NOW.getTime() + min * MIN)); expect(await start()).toMatchObject({ ok: true }); await runTicks(t.s, new Date()); }
		expect((await t.state()).waits).toBe('2027-03-01T20:30:00.000Z');
		await t.at(153);
		expect((await t.state()).booking).toBe('cancelled');
		expect(await start()).toEqual({ ok: false, error: 'This invoice can’t be paid now.' });
	});
	it('money that comes after it was let go is never lost: staff are told until they sort it out', async () => {
		const t = await shop('guard-late');
		const tok = tokOf(await t.order('ada'));
		await t.at(40);
		await t.pay();
		await t.at(41);
		expect(await t.state()).toMatchObject({ booking: 'cancelled', order: 'paid_late' });
		expect((await t.load('order', tok)).state).toBe('paid_late');
		const waiting = async () => storefront.hooks!.waiting!({ ...(await t.staff()), staffRole: 'admin' });
		expect(await waiting()).toMatchObject({ count: 1, label: 'late payment for an online order' });
		expect(await t.press('sorted', 1)).toMatchObject({ ok: true });
		await t.at(42);
		expect(await waiting()).toBeNull();
		expect(await t.count(`audit_log WHERE action = 'storefront_paid_late'`)).toBe(1);
	});
	it('is left alone once staff keep it, cancel it, hand it over or void its invoice', async () => {
		const t = await shop('guard-staff');
		await t.order('ada');
		expect(await t.press('keep', 1)).toMatchObject({ ok: true, message: 'Booking 1 stays, paid or not.' });
		await t.at(90);
		expect(await t.state()).toMatchObject({ booking: 'reserved', invoice: 'open', order: 'confirmed' });
		for (const change of [`UPDATE bookings SET status = 'out' WHERE id = 2`, `UPDATE p_pricing_invoices SET status = 'void' WHERE id = 3`]) {
			await t.order(`x${change.length}`, `net-${change.length}`);
			await t.db.run(change);
			await runTicks(t.s, new Date(Date.now() + 90 * MIN));
			expect((await t.state()).order).toBe('confirmed');
			expect((await t.state()).waits).toBeNull();
		}
		expect(await t.count(`audit_log WHERE action = 'storefront_let_go'`)).toBe(0);
	});
	it('a program answers it by the page’s rules: with the right, once, and only while it waits', async () => {
		const { s, order, at, state } = await shop('cc-guard-api'), when = NOW.toISOString();
		const person = async (name: string, kind: string, perms: string | null) => {
			const role = perms === null ? null : Number((await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES (${name}, ${perms}, ${when})`, s)).lastInsertRowid);
			return Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, role_id, created_at) VALUES (${name + '@example.org'}, 'x', ${name}, ${kind}, ${role}, ${when})`, s)).lastInsertRowid);
		};
		const boss = await person('Sam', 'admin', null), other = await person('Lee', 'staff', '["bookings"]'), core = coreFor(boss, s);
		await order('rena');
		const list = (await core.operate!('listShopOrders', {}, boss)) as { data: Array<{ id: number; status: string }> };
		expect(list.data).toHaveLength(1);
		const id = list.data[0].id;
		await expect(core.operate!('keepShopOrder', { id }, other)).rejects.toThrow();
		await expect(core.operate!('acceptShopOrder', { id }, boss)).rejects.toThrow();
		await core.operate!('keepShopOrder', { id }, boss);
		await expect(core.operate!('keepShopOrder', { id }, boss)).rejects.toThrow();
		await at(90);
		expect(await state()).toMatchObject({ booking: 'reserved' });
		await setEnabled('storefront', false, null, s);
		await expect(core.operate!('listShopOrders', {}, boss)).rejects.toThrow();
	});
	it('waits as long as the shop says, and for ever at 0', async () => {
		const t = await shop('guard-minutes', { settings: { hold_minutes: 5 } });
		await t.order('ada');
		await t.at(8);
		expect((await t.state()).order).toBe('let_go');
		const z = await shop('guard-none', { settings: { hold_minutes: 0 } });
		await z.order('ada');
		expect((await z.state()).waits).toBeNull();
	});
});

describe('with nothing to pay online', () => {
	it('somebody new proves their address before anything is booked or kept about them', async () => {
		for (const [name, o] of [['guard-link', { on: ['mailer'] }], ['guard-free', { settings: { deposit_pct: 0 } }], ['guard-first', { settings: { new_customers: 'email' } }]] as const) {
			outbox.length = 0;
			vi.setSystemTime(NOW);
			const t = await shop(name, o as Parameters<typeof shop>[1]);
			expect(await t.order('ada')).toEqual({ ok: true, redirect: '/pub/storefront/confirm/sent' });
			expect(await t.count('bookings')).toBe(0);
			expect(await t.count('borrowers')).toBe(0);
			expect(await t.free()).toBe(3);
			const tok = /\/confirm\/([a-f0-9]{48})/.exec(outbox.at(-1)!.text)![1];
			expect(await t.act('confirm', 'confirm', 'ada', { token: tok }, tok)).toMatchObject({ ok: true });
			expect(await t.state()).toMatchObject({ booking: 'reserved', order: 'confirmed', waits: name === 'guard-first' ? '2027-03-01T18:30:00.000Z' : null });
			expect(await t.one('SELECT name, email FROM borrowers')).toEqual({ name: 'ada', email: 'ada@example.com' });
			expect(await t.one('SELECT name, email FROM p_storefront_held')).toEqual({ name: '', email: '' });
		}
	});
	it('and with no way to email either, staff say yes', async () => {
		const t = await shop('guard-ask', { on: [] });
		expect(await t.order('ada')).toEqual({ ok: true, redirect: '/pub/storefront/confirm/asked' });
		expect(await t.count('bookings')).toBe(0);
		expect(await storefront.hooks!.waiting!({ ...(await t.staff()), staffRole: 'admin' })).toMatchObject({ count: 1, label: 'online order to confirm' });
		// Its secret is no link: nobody but staff can take it.
		expect(await t.press('accept', 1)).toMatchObject({ ok: true });
		expect(await t.state()).toMatchObject({ booking: 'reserved', order: 'confirmed', waits: null });
	});
});

describe('how much one place can take', () => {
	it('two orders waiting for one person, four for one network, and room again when they are settled', async () => {
		const t = await shop('guard-many', { stock: 20 });
		expect(await t.order('ada')).toMatchObject({ ok: true });
		await run(sql`UPDATE bookings SET borrower_id = 1`, t.s);
		for (const who of ['bo', 'cy', 'di']) expect(await t.order(who)).toMatchObject({ ok: true });
		const no = await t.order('ed');
		expect(no).toMatchObject({ ok: false, code: 'too_many', message: expect.stringMatching(/waiting for their deposit/) });
		// Nothing of a refused order stays, and their cart is as it was.
		expect(await t.count('bookings')).toBe(4);
		expect(await t.count(`borrowers WHERE name = 'ed'`)).toBe(0);
		expect(await t.count('p_storefront_cart_lines')).toBe(1);
		// Another network, but the same person as two that wait.
		await run(sql`UPDATE bookings SET borrower_id = 1 WHERE id = 2`, t.s);
		await run(sql`UPDATE p_storefront_held SET used_at = NULL`, t.s);
		await t.order('ada', 'net-b');
		await sendWaiting(t.s, new Date());
		const tok = /\/confirm\/([a-f0-9]{48})/.exec(outbox.findLast((m) => /\/confirm\//.test(m.text))!.text)![1];
		expect(await t.act('confirm', 'confirm', 'ada', { token: tok }, tok, 'net-b')).toMatchObject({ ok: false, code: 'too_many' });
		// The link still works once the others are settled.
		await t.at(40);
		expect(await t.act('confirm', 'confirm', 'ada', { token: tok }, tok, 'net-b')).toMatchObject({ ok: true });
	});
	it('twenty tries an hour from one network, whatever cart', async () => {
		const t = await shop('guard-tries', { stock: 30, settings: { new_customers: 'email' } });
		let refused = 0;
		for (let i = 0; i < 22; i++) {
			const r = await t.order(`p${i}`);
			if (/too many orders from your network/.test(r.message ?? '')) refused++;
		}
		expect(refused).toBe(2);
		// No more than ten emails left from there.
		expect(outbox).toHaveLength(10);
		expect(await t.order('later', 'net-b')).toMatchObject({ ok: true });
		vi.setSystemTime(new Date(NOW.getTime() + 61 * MIN));
		expect(await t.order('again')).toMatchObject({ ok: true });
		await runTicks(t.s, new Date(NOW.getTime() + 200 * MIN));
		expect(await t.count('p_storefront_tries')).toBe(0);
	});
});
