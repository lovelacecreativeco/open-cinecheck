// What a customer does with a paper's link: opening it is said once and never for staff; a change is asked for and dealt
// with; a contract turned down can't be signed; and a yes by phone is the same as their own press.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { PageContext, PublicContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { pricing } from '../../src/plugins/pricing/index';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam: number, ada: number, light: number, now: Date;
const form = (o: Json) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const settings = { currency: 'USD', quote_days: 30 };
const page = (at = '', o: Json = {}) =>
	({
		db: pluginDb(s), core: coreFor(sam, s), settings, now, zone: 'UTC', staffId: sam, terms: {}, url: new URL(at, 'http://x/p/pricing/'),
		staffRole: 'admin', program: 'Gear', form: form(o)
	}) as unknown as PageContext & { form: FormData };
const pub = (rest: string, o: Json = {}, staff = false) =>
	({
		db: pluginDb(s), core: coreFor(null, s), settings, now, zone: 'UTC', terms: {}, program: 'Gear', url: new URL('http://x/pub'), rest,
		staff, form: form(o)
	}) as unknown as PublicContext & { form: FormData };
const press = async (sub: string, action: string, o: Json) => (await pricing.pages![sub].actions![action](page('', o))) as Json;
const open = async (kind: string, token: string, staff = false) => JSON.stringify(await pricing.public![kind].load(pub(token, {}, staff)));
const post = async (kind: string, token: string, action: string, o: Json = {}) => (await pricing.public![kind].actions![action](pub(token, o))) as Json;
const said = async (like: string) => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE action LIKE ${like} ORDER BY id`, s)).map((a) => a.action);
const op = async (o: string, a: Json) => { const f = coreFor(sam, s).operate; if (!f) throw new Error('no operate'); return (await f(o, a, sam)) as Json; };
const token = async (table: string, id: number) => (await pluginDb(s).get<{ token: string }>(`SELECT token FROM ${table} WHERE id = ?`, id))!.token;
async function sent() {
	const q = await op('createQuote', { borrower_id: ada, pickup_at: '2026-06-20T10:00:00.000Z', return_at: '2026-06-22T10:00:00.000Z', valid_until: '2026-07-01' });
	await op('addQuoteLine', { id: q.id, model_id: light, qty: 1, days: 2, rate_cents: 5000 });
	await op('sendQuote', { id: q.id });
	return { id: q.id as number, token: await token('p_pricing_quotes', q.id) };
}

beforeEach(async () => {
	now = new Date('2026-06-10T14:00:00Z'); vi.useFakeTimers({ toFake: ['Date'], now });
	s = await openStore(await freshWhere('cc-answers')); useStore(s); setPluginSource(() => PLUGINS);
	const iso = now.toISOString();
	sam = Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES ('sam@example.net', 'x', 'Sam', 'admin', ${iso})`, s)).lastInsertRowid);
	ada = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${iso})`, s)).lastInsertRowid);
	light = await modelId('Panel light', 'Lights', s); await addItems(light, 1, [], null, s);
	for (const p of ['pricing', 'notify']) await setEnabled(p, true, sam, s);
});

describe('a quote’s link', () => {
	it('says once that it was opened, and never for staff', async () => {
		const q = await sent();
		await open('quote', q.token, true);
		expect((await op('getQuote', { id: q.id })).seen_at).toBeNull();
		await open('quote', q.token); await open('quote', q.token);
		expect(await said('quote_seen')).toEqual(['quote_seen']);
		expect((await op('getQuote', { id: q.id })).seen_at).toBe(now.toISOString());
		expect(JSON.stringify(await pricing.pages!.quote.load!(page(`?id=${q.id}`)))).toContain('and 2 times in all');
	});
	it('takes a change to make, tells the staff, and forgets it once dealt with', async () => {
		const q = await sent();
		expect(await post('quote', q.token, 'askChange')).toMatchObject({ ok: false, errors: { words: expect.any(String) } });
		expect(await post('quote', q.token, 'askChange', { words: 'Two lights, please' })).toMatchObject({ ok: true });
		expect(await post('quote', q.token, 'askChange', { words: 'Two lights, please' })).toMatchObject({ ok: true, message: expect.stringContaining('already') });
		expect(await said('quote_change_asked')).toHaveLength(1);
		expect((await all<Json>(sql`SELECT title FROM p_notify_items`, s)).map((x) => x.title)).toEqual([expect.stringMatching(/^Ada Park asks for a change: quote /)]);
		expect(await open('quote', q.token)).toContain('Two lights, please');
		for (let i = 0; i < 4; i++) await post('quote', q.token, 'askChange', { words: `More ${i}` });
		expect(await post('quote', q.token, 'askChange', { words: 'And more' })).toMatchObject({ ok: false, errors: { words: expect.stringContaining('This was not sent') }, values: { words: 'And more' } });
		expect(await op('settleQuoteChange', { id: q.id })).toMatchObject({ change_asked: null });
		expect(await press('quote', 'answered', { id: q.id })).toMatchObject({ ok: false });
	});
	it('is accepted by phone the same way, booking its gear, once', async () => {
		const q = await sent();
		const r = await op('acceptQuote', { id: q.id });
		expect(r).toMatchObject({ status: 'accepted', booking_id: expect.any(Number) });
		expect(await press('quote', 'saidYes', { id: q.id })).toMatchObject({ ok: false });
		expect(await press('quote', 'saidNo', { id: q.id })).toMatchObject({ ok: false });
		expect(await said('quote_accepted')).toEqual(['quote_accepted']);
		expect(await post('quote', q.token, 'askChange', { words: 'x' })).toMatchObject({ ok: false });
	});
	it('a draft’s changes are said; a sent one’s dates stay', async () => {
		const q = await op('createQuote', { borrower_id: ada, valid_until: '2026-07-01' });
		expect(await op('updateQuote', { id: q.id, note: 'Hello' })).toMatchObject({ note: 'Hello', valid_until: '2026-07-01' });
		await op('addQuoteLine', { id: q.id, label: 'Delivery', qty: 1, days: 1, rate_cents: 1000 });
		expect(await said('quote_changed')).toHaveLength(2);
		await op('sendQuote', { id: q.id });
		await expect(op('updateQuote', { id: q.id, note: 'No' })).rejects.toThrow();
	});
});

describe('a contract’s link', () => {
	async function made() {
		const q = await sent();
		await op('acceptQuote', { id: q.id });
		const c = await op('makeContract', { quote_id: q.id });
		return { id: c.id as number, token: await token('p_pricing_contracts', c.id) };
	}
	it('can be turned down, and then can’t be signed', async () => {
		const c = await made();
		expect(await open('contract', c.token)).toContain('Turn the contract down');
		expect(await post('contract', c.token, 'decline', { why: 'Too dear' })).toMatchObject({ ok: true });
		expect(await post('contract', c.token, 'decline')).toMatchObject({ ok: false });
		expect(await post('contract', c.token, 'sign', { name: 'Ada', agree: 'yes', no_draw: 'yes' })).toMatchObject({ ok: false, message: expect.stringContaining('turned this contract down') });
		expect(await op('getContract', { id: c.id })).toMatchObject({ declined_at: now.toISOString(), seen_at: now.toISOString(), signed_by_customer: false });
		expect(JSON.stringify(await pricing.pages!.contract.load!(page(`?id=${c.id}`)))).toContain('Too dear');
		expect(await said('contract_%')).toEqual(['contract_made', 'contract_seen', 'contract_declined']);
	});
	it('signed on paper is written down once, as paper, and can’t be turned down after', async () => {
		const c = await made();
		expect(await press('contract', 'onPaper', { id: c.id, name: 'Ada Park' })).toMatchObject({ ok: false, errors: { sure: expect.any(String) } });
		expect(await op('recordContractSignature', { id: c.id, name: 'Ada Park' })).toMatchObject({ signed_by_customer: true });
		await expect(op('recordContractSignature', { id: c.id, name: 'Ada Park' })).rejects.toThrow();
		expect(JSON.stringify(await pricing.pages!.contract.load!(page(`?id=${c.id}`)))).toContain('Customer, on paper');
		expect(await post('contract', c.token, 'decline')).toMatchObject({ ok: false });
	});
});
it('a payment written down by mistake comes off through the API too', async () => {
	const q = await sent(); await op('acceptQuote', { id: q.id });
	const i = await op('invoiceFromQuote', { id: q.id }); await op('issueInvoice', { id: i.id });
	const paid = await op('recordPayment', { id: i.id, amount_cents: 2000, how: 'cash' });
	expect(paid.paid_cents).toBe(2000);
	const p = (await all<Json>(sql`SELECT id FROM p_pricing_payments`, s))[0].id;
	expect((await op('removePayment', { id: i.id, payment_id: p })).paid_cents).toBe(0);
	await open('invoice', await token('p_pricing_invoices', i.id));
	expect(await said('invoice_seen')).toEqual(['invoice_seen']);
});
