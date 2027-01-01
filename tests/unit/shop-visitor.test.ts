// A shop on somebody else's page (opencinecheck.com/docs/developers/shop-api): what a website key opens, from where, and that nothing else does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { openStore, run } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { apiParts, apiRequest, paymentReceived, pluginDb, runTicks, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { operations } from '../../src/lib/server/operate';
import { api } from '../../src/plugins/api/index';
import { PER_VISITOR, readOrigin } from '../../src/plugins/api/sites';
import { insurance } from '../../src/plugins/insurance/index';
import { portal } from '../../src/plugins/portal/index';
import { invoiceRef, pricing } from '../../src/plugins/pricing/index';
import { storefront } from '../../src/plugins/storefront/index';
import type { OutgoingEmail, PageContext, Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';
import { testpay } from '../pretend-pay';

process.env.ORIGIN = 'https://desk.test';
process.env.SECRET_KEY = 'test-secret-key-0123456789';
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true }; } } };
const NOW = new Date('2027-03-01T18:00:00Z');
const SITE = 'https://www.rentals.example', OTHER = 'https://evil.example';
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); outbox.length = 0; });
afterEach(() => { vi.useRealTimers(); });

type Out = { status: number; json: any; headers: Record<string, string> };
let nets = 0;
async function world(name: string, o: { on?: string[]; settings?: Record<string, unknown>; origins?: string; app?: boolean } = {}) {
	const s = await openStore(await freshWhere(`visitor-${name}`)), db = pluginDb(s), net = `net-${++nets}`;
	setPluginSource(() => [api, pricing, storefront, portal, insurance, mailer, testpay]);
	for (const id of ['api', 'pricing', 'storefront', ...(o.on ?? ['portal', 'insurance', 'mailer', 'testpay'])]) await setEnabled(id, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('name', 'Lumen Rentals'), ('time_zone', 'UTC'), ('email_via', 'plugin:mailer'), ('email_from', 'Rentals <desk@example.org>')`, s);
	await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES ('sam@example.org', 'x', 'Sam', 'admin', '2027-01-01T00:00:00Z')`, s);
	if (o.settings) await run(sql`UPDATE plugin_state SET settings = ${JSON.stringify(o.settings)} WHERE id = 'storefront'`, s);
	const m = await modelId('Cinema Camera', 'Cameras', s), light = await modelId('Light', 'Lights', s);
	await addItems(m, 3, [], null, s);
	await addItems(light, 5, [], null, s);
	for (const [plugin, field, value] of [['pricing', 'day_rate', '4500'], ['storefront', 'online', '1']]) await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT ${plugin}, ${field}, 'model', id, created_at, ${value} FROM models`, s);
	const page = async (): Promise<PageContext> => ({ db, core: coreFor(1, s), settings: await settingsFor('api', s), url: new URL('https://desk.test/p/api'), staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date() });
	const press = async (action: string, fields: Record<string, string>) => {
		const form = new FormData();
		for (const [k, v] of Object.entries(fields)) form.set(k, v);
		return (await api.pages![action.startsWith('site') ? 'websites' : ''].actions![action]({ ...(await page()), form })) as any;
	};
	const key = (await press('sitemake', { name: 'Our website', origins: o.origins ?? SITE, ...(o.app ? { no_origin: 'yes' } : {}) })).reveal.value as string;
	const call = async (method: string, path: string, x: { body?: unknown; h?: Record<string, string>; origin?: string | null; key?: string | null; net?: string } = {}): Promise<Out> => {
		const [p, q] = path.split('?'), origin = x.origin === undefined ? SITE : x.origin;
		const r = (await apiRequest({ method, path: p, query: new URLSearchParams(q ?? ''), headers: { ...(x.key === null ? {} : { authorization: `Bearer ${x.key ?? key}` }), ...(origin === null ? {} : { origin }), ...x.h }, body: x.body === undefined ? '' : JSON.stringify(x.body), network: x.net ?? net }, 'https://desk.test', s))!;
		return { status: r.status, json: r.json as any, headers: r.headers ?? {} };
	};
	const cart = async (body: Record<string, unknown> = { from: '2027-03-09', to: '2027-03-11', items: [{ key: `m${m}`, qty: 1 }] }, h: Record<string, string> = {}) => (await call('POST', 'shop/cart', { body, h })).json;
	const mail = async () => { await sendWaiting(s, new Date()); return outbox.at(-1)!; };
	const one = <T>(q: string) => db.get<T>(q), count = async (t: string) => Number((await one<{ n: number }>(`SELECT count(*) AS n FROM ${t}`))!.n);
	/** Sign a customer in as a website does. */
	const signIn = async (email: string) => {
		await call('POST', 'shop/sign-in', { body: { email, return_to: `${SITE}/account?lang=en` } });
		await vi.waitFor(async () => { await sendWaiting(s, new Date()); if (!outbox.some((x) => x.to === email && /code=/.test(x.text))) throw new Error('not yet'); });
		const code = /[?&]code=([a-f0-9]{48})/.exec(outbox.filter((x) => x.to === email).at(-1)!.text)![1];
		return { code, session: (await call('POST', 'shop/session', { body: { code } })).json.token as string };
	};
	return { s, db, m, light, key, press, page, call, cart, mail, one, count, signIn };
}
const ADA = { name: 'Ada Park', email: 'ada@example.com', phone: '555 010 0100', insurance: 'waiver' };

describe('a website key', () => {
	it('works from its own site and is refused from any other, or from none', async () => {
		const t = await world('origin');
		const good = await t.call('GET', 'shop/info');
		expect(good).toMatchObject({ status: 200, json: { open: true, name: 'Lumen Rentals', pay_online: true, sign_in: true, hold_minutes: 30, pages: { account: 'https://desk.test/account' } }, headers: { 'access-control-allow-origin': SITE, vary: 'Origin' } });
		expect(good.headers).not.toHaveProperty('access-control-allow-credentials');
		const bad = await t.call('GET', 'shop/info', { origin: OTHER });
		expect(bad).toMatchObject({ status: 403, json: { error: { code: 'site' } } });
		expect(bad.headers).not.toHaveProperty('access-control-allow-origin');
		expect((await t.call('GET', 'shop/info', { origin: null })).status).toBe(403);
		expect((await t.call('GET', 'shop/info', { origin: 'null' })).status).toBe(403);
		expect((await t.call('GET', 'shop/info', { key: `ccs_${'0'.repeat(32)}` })).status).toBe(401);
		const app = await world('origin-app', { origins: '', app: true });
		expect((await app.call('GET', 'shop/info', { origin: null })).status).toBe(200);
	});
	it('opens only what a visitor may do: never an address of the staff’s, whatever is asked', async () => {
		const t = await world('scope');
		const { routes } = await import('../../src/lib/operations/routes').then(async (r) => ({ routes: r.allRoutes(await apiParts(t.s)) }));
		const visitors = routes.filter((r) => r.visitor), rest = routes.filter((r) => !r.visitor);
		expect(visitors.every((r) => r.path.startsWith('/shop/'))).toBe(true);
		expect(rest.length).toBeGreaterThan(100);
		for (const [i, r] of rest.entries()) {
			const out = await t.call(r.method, r.path.replace('{id}', '1').slice(1), { body: r.body ? {} : undefined, net: `scope-${Math.floor(i / 100)}` });
			expect([r.op, out.status]).toEqual([r.op, 403]);
		}
		// An assistant's address isn't one of them either.
		expect((await t.call('POST', 'mcp', { origin: null, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).status).toBe(401);
	});
	const ONLY = ['getShopInfo', 'startShopCart', 'getShopCart', 'changeShopCart', 'checkOutShopCart', 'confirmShopOrder', 'getShopOrder'];
	it('keeps its addresses to itself: no key of the staff’s, no tool and no workflow step reaches them', async () => {
		const t = await world('only');
		const form: Record<string, string> = { name: 'Everything' };
		for (const f of ((await api.pages![''].load!(await t.page())) as any).blocks.find((b: any) => b.id === 'make').fields) if (f.type === 'checkbox') form[f.name] = 'yes';
		const staffKey = (await t.press('make', form)).reveal.value as string;
		for (const [m, p] of [['GET', 'shop/info'], ['GET', 'shop/me'], ['GET', 'shop/order']]) expect(await t.call(m, p, { key: staffKey, origin: null })).toMatchObject({ status: 403, json: { error: { message: expect.stringContaining('website key') } } });
		const tools = await t.call('POST', 'mcp', { key: staffKey, origin: null, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
		const names = tools.json.result.tools.map((x: { name: string }) => x.name);
		expect(names).toContain('list_shop_products');
		expect(names.filter((n: string) => ONLY.includes(n.replace(/_./g, (x) => x[1].toUpperCase())))).toEqual([]);
		expect((await operations(t.s)).map((x) => x.op).filter((x) => ONLY.includes(x))).toEqual([]);
	});
	it('a browser’s question is answered for a listed site and a visitor’s address, and for nothing else', async () => {
		const t = await world('preflight');
		const ask = (path: string, method: string, origin: string | null = SITE) => t.call('OPTIONS', path, { key: null, origin, h: { 'access-control-request-method': method, 'access-control-request-headers': 'authorization,x-cart' } });
		const yes = await ask('shop/cart', 'PATCH');
		expect(yes).toMatchObject({ status: 204, headers: { 'access-control-allow-origin': SITE, 'access-control-allow-headers': expect.stringContaining('x-cart'), 'access-control-allow-methods': expect.stringContaining('PATCH') } });
		expect(yes.json).toBeUndefined();
		for (const [p, m, o] of [['shop/cart', 'PATCH', OTHER], ['bookings', 'POST', SITE], ['shop/cart', 'DELETE', SITE], ['nowhere', 'GET', SITE], ['shop/cart', 'PATCH', null]] as const) {
			const no = await ask(p, m, o);
			expect(no.status).toBe(403);
			expect(no.headers).not.toHaveProperty('access-control-allow-origin');
		}
		await t.press('siteoff', { id: '1' });
		expect((await ask('shop/cart', 'PATCH')).status).toBe(403);
		expect((await t.call('GET', 'shop/info')).status).toBe(401);
	});
	it('takes real sites only', () => {
		expect(readOrigin('www.example.com/shop?x=1')).toEqual({ origin: 'https://www.example.com' });
		expect(readOrigin('http://localhost:5173')).toEqual({ origin: 'http://localhost:5173' });
		for (const x of ['http://www.example.com', 'https://*.example.com', 'ftp://example.com', 'https://a:b@example.com', 'null', 'javascript:alert(1)']) if (x !== 'null') expect(readOrigin(x)).toHaveProperty('problem');
	});
	it('each visitor’s network has its own minute', async () => {
		const t = await world('limit');
		for (let i = 0; i < PER_VISITOR; i++) await t.call('GET', 'nowhere', { net: 'busy' });
		expect(await t.call('GET', 'shop/info', { net: 'busy' })).toMatchObject({ status: 429, headers: { 'retry-after': expect.any(String), 'access-control-allow-origin': SITE } });
		expect((await t.call('GET', 'shop/info', { net: 'calm' })).status).toBe(200);
	});
	it('is shown again on its page, changed there, and goes off with whoever made it or the plugin', async () => {
		const t = await world('page');
		const page = JSON.stringify(await api.pages!.websites.load!(await t.page()));
		expect(page).toContain(t.key);
		expect(await t.press('sitechange', { id: '1', name: 'New', origins: 'http://www.example.com' })).toMatchObject({ ok: false, errors: { origins: expect.any(String) } });
		expect(await t.press('sitechange', { id: '1', name: 'New', origins: OTHER })).toMatchObject({ ok: true });
		expect((await t.call('GET', 'shop/info')).status).toBe(403);
		expect((await t.call('GET', 'shop/info', { origin: OTHER })).status).toBe(200);
		await api.hooks!.staffLeaves!({ db: t.db, core: coreFor(1, t.s), settings: {}, now: new Date(), zone: 'UTC' } as never, { staffId: 1 } as never);
		expect((await t.call('GET', 'shop/info', { origin: OTHER })).status).toBe(401);
	});
});

describe('ordering from another page', () => {
	it('browse, fill a cart, order, pay: the whole way, at the shop’s own prices', async () => {
		const t = await world('whole');
		const list = await t.call('GET', 'shop/products?from=2027-03-09&to=2027-03-11&q=camera');
		expect(list.json.data).toEqual([expect.objectContaining({ key: `m${t.m}`, name: 'Cinema Camera', day_cents: 4500, free: 3 })]);
		const c = await t.cart();
		expect(c).toMatchObject({ token: expect.stringMatching(/^[a-f0-9]{48}$/), from: '2027-03-09', items: [{ key: `m${t.m}`, qty: 1, free: 3, day_cents: 4500 }], ready: true, problem: null });
		const h = { 'x-cart': c.token };
		const more = await t.call('PATCH', 'shop/cart', { h, body: { items: [{ key: `m${t.light}`, qty: 2 }, { key: `m${t.m}`, qty: 2 }] } });
		expect(more.json.items.map((i: any) => [i.key, i.qty])).toEqual([[`m${t.m}`, 2], [`m${t.light}`, 2]]);
		expect(more.json).not.toHaveProperty('token');
		expect(more.json.price_with_waiver.total_cents).toBeGreaterThanOrEqual(more.json.price.total_cents);
		const r = await t.call('POST', 'shop/checkout', { h, body: ADA });
		expect(r).toMatchObject({ status: 201, json: { state: 'placed', order: { number: 1, state: 'confirmed', pickup_at: '2027-03-09T10:00:00.000Z', pay_by: '2027-03-01T18:30:00.000Z', pay_url: expect.stringMatching(/^https:\/\/desk\.test\/pub\/pricing\/invoice\//), invoice: { total_cents: more.json.price_with_waiver.total_cents, paid_cents: 0 } } } });
		// Pressed twice: the same order.
		const again = await t.call('POST', 'shop/checkout', { h, body: ADA });
		expect(again.json.order_token).toBe(r.json.order_token);
		expect(await t.count('bookings')).toBe(1);
		await paymentReceived(t.s, { invoiceId: 1, amountCents: r.json.order.invoice.deposit_cents, currency: 'USD', provider: 'testpay', providerRef: 'r1', reference: invoiceRef((await t.one<{ token: string }>('SELECT token FROM p_pricing_invoices'))!.token) });
		await runTicks(t.s, new Date());
		expect((await t.call('GET', 'shop/order', { h: { 'x-order': r.json.order_token } })).json).toMatchObject({ state: 'confirmed', pay_by: null, invoice: { paid_cents: r.json.order.invoice.deposit_cents } });
		expect((await t.call('GET', 'shop/order', { h: { 'x-order': 'a'.repeat(48) } })).status).toBe(404);
	});
	it('a change is all or nothing, and says what is wrong with which part', async () => {
		const t = await world('change'), c = await t.cart(), h = { 'x-cart': c.token };
		const no = await t.call('PATCH', 'shop/cart', { h, body: { from: '2027-03-10', items: [{ key: `m${t.light}`, qty: 99 }] } });
		expect(no).toMatchObject({ status: 400, json: { error: { field: 'items', message: expect.stringContaining('Only 5') } } });
		expect((await t.call('GET', 'shop/cart', { h })).json).toMatchObject({ from: '2027-03-09', items: [{ qty: 1 }] });
		expect((await t.call('PATCH', 'shop/cart', { h, body: { items: [{ key: `m${t.m}`, qty: 0 }] } })).json).toMatchObject({ items: [], ready: false, problem: 'The cart is empty.' });
		expect((await t.call('PATCH', 'shop/cart', { h: { 'x-cart': 'b'.repeat(48) }, body: { from: '2027-03-10' } })).status).toBe(404);
		const two = await t.cart();
		expect(await t.call('POST', 'shop/checkout', { h: { 'x-cart': two.token }, body: { name: '', email: 'nope', insurance: 'own' } })).toMatchObject({ status: 400, json: { error: { fields: { name: expect.any(String), email: expect.any(String), certificate: expect.any(String) } } } });
		expect(await t.count('bookings')).toBe(0);
	});
	it('an address already on file is emailed a link that opens the site; nothing is booked until its code comes back, once', async () => {
		const t = await world('confirm');
		await coreFor(null, t.s).findOrCreateBorrower({ name: 'Ada Park', email: ADA.email, phone: '', group: '' });
		const c = await t.cart();
		expect(await t.call('POST', 'shop/checkout', { h: { 'x-cart': c.token }, body: { ...ADA, return_to: `${OTHER}/x` } })).toMatchObject({ status: 400, json: { error: { field: 'return_to' } } });
		const r = await t.call('POST', 'shop/checkout', { h: { 'x-cart': c.token }, body: { ...ADA, return_to: `${SITE}/done?a=1` } });
		expect(r.json).toMatchObject({ state: 'check_email', order_token: null, order: null });
		expect(await t.count('bookings')).toBe(0);
		const code = /https:\/\/www\.rentals\.example\/done\?a=1&confirm=([a-f0-9]{48})/.exec((await t.mail()).text)![1];
		expect((await t.call('POST', 'shop/confirm', { body: { code } })).json).toMatchObject({ state: 'placed', order: { number: 1 } });
		expect((await t.call('POST', 'shop/confirm', { body: { code } })).status).toBe(409);
		expect(await t.count('bookings')).toBe(1);
	});
	it('with nothing to pay online and no email, staff decide: the website holds nothing', async () => {
		const t = await world('ask', { on: [] }), c = await t.cart();
		await run(sql`DELETE FROM settings WHERE key LIKE 'email%'`, t.s);
		expect((await t.call('POST', 'shop/checkout', { h: { 'x-cart': c.token }, body: ADA })).json).toMatchObject({ state: 'asked' });
		expect(await t.count('bookings')).toBe(0);
		expect((await t.call('GET', 'shop/info')).json).toMatchObject({ sign_in: false, pay_online: false, pages: { account: null } });
	});
	it('one network can’t hold the shelf with orders it doesn’t pay for', async () => {
		const t = await world('flood');
		const out = [];
		for (let i = 0; i < 6; i++) out.push((await t.call('POST', 'shop/checkout', { h: { 'x-cart': (await t.cart({ from: `2027-04-0${i + 1}`, to: `2027-04-0${i + 2}`, items: [{ key: `m${t.light}`, qty: 1 }] })).token }, body: { ...ADA, email: `p${i}@example.com` } })).status);
		expect(out).toEqual([201, 201, 201, 201, 429, 429]);
		expect(await t.count('bookings')).toBe(4);
	});
});

describe('signing in from another page', () => {
	it('never says who is a customer, and sends the link to a listed site only', async () => {
		const t = await world('ask-in');
		await coreFor(null, t.s).findOrCreateBorrower({ name: 'Ada Park', email: ADA.email, phone: '', group: '' });
		const known = await t.call('POST', 'shop/sign-in', { body: { email: ADA.email, return_to: `${SITE}/account` } });
		const not = await t.call('POST', 'shop/sign-in', { body: { email: 'nobody@example.com', return_to: `${SITE}/account` } });
		expect(known).toEqual({ ...not, headers: known.headers });
		for (const return_to of [`${OTHER}/a`, 'https://www.rentals.example.evil.example/', 'https://www.rentals.example@evil.example/', 'javascript:alert(1)', '/account', undefined]) expect(await t.call('POST', 'shop/sign-in', { body: { email: ADA.email, return_to } })).toMatchObject({ status: 400, json: { error: { field: 'return_to' } } });
	});
	it('a code works once; the session is that site’s own, sees that customer only, and ends', async () => {
		const t = await world('session');
		const ada = await coreFor(null, t.s).findOrCreateBorrower({ name: 'Ada Park', email: ADA.email, phone: '', group: '' }), ben = await coreFor(null, t.s).findOrCreateBorrower({ name: 'Ben', email: 'ben@example.com', phone: '', group: '' });
		if (!ada.ok || !ben.ok) throw new Error('x');
		for (const id of [ada.id, ben.id]) await coreFor(null, t.s).createBooking({ borrowerId: id, pickupAt: new Date('2027-03-20T10:00:00Z'), returnAt: new Date('2027-03-21T10:00:00Z'), lines: [{ modelId: t.m, qty: 1 }], note: '' });
		const { code, session } = await t.signIn(ADA.email), h = { 'x-session': session };
		expect((await t.call('POST', 'shop/session', { body: { code } })).status).toBe(409);
		expect((await t.call('GET', 'shop/me', { h })).json).toMatchObject({ name: 'Ada Park', email: ADA.email, company: null, hold: null });
		const mine = (await t.call('GET', 'shop/me/rentals', { h })).json.data;
		expect(mine).toEqual([expect.objectContaining({ id: 1, state: 'upcoming', gear: [{ name: 'Cinema Camera', qty: 1 }], booked_by: null })]);
		// Another website with a key of its own can't use it, and nor can this portal's own pages.
		const other = (await t.press('sitemake', { name: 'Other', origins: OTHER })).reveal.value;
		expect((await t.call('GET', 'shop/me', { h, key: other, origin: OTHER })).status).toBe(401);
		const { sessionOf } = await import('../../src/plugins/portal/index');
		expect(await sessionOf({ db: t.db, now: new Date() }, session, null)).toBeNull();
		// Signed in, an order is booked at once; somebody else's rental can't be copied.
		expect((await t.call('POST', 'shop/cart', { h, body: { again: 2 } })).status).toBe(400);
		const c = (await t.call('POST', 'shop/cart', { h, body: { again: 1, from: '2027-03-09', to: '2027-03-11' } })).json;
		expect(c.items).toEqual([expect.objectContaining({ key: `m${t.m}`, qty: 1 })]);
		expect((await t.call('POST', 'shop/checkout', { h: { ...h, 'x-cart': c.token }, body: { insurance: 'waiver' } })).json).toMatchObject({ state: 'placed', order: { number: 3 } });
		expect((await t.call('GET', 'shop/me/documents', { h })).json).toMatchObject({ invoices: [{ rental_id: 3, pay_url: expect.stringContaining('/pub/pricing/invoice/') }], quotes: [] });
		expect((await t.call('PATCH', 'shop/me', { h, body: { phone: '555 010 0199' } })).json).toMatchObject({ name: 'Ada Park', phone: '555 010 0199' });
		expect((await t.call('POST', 'shop/me/rentals/2/more-time', { h, body: { until: '2027-03-25T10:00:00Z' } })).status).toBe(409);
		expect((await t.call('DELETE', 'shop/session', { h })).json).toMatchObject({ done: true });
		expect((await t.call('GET', 'shop/me', { h })).status).toBe(401);
	});
	it('a link that led to the site is no use on the portal’s own page', async () => {
		const t = await world('link');
		await coreFor(null, t.s).findOrCreateBorrower({ name: 'Ada Park', email: ADA.email, phone: '', group: '' });
		await t.call('POST', 'shop/sign-in', { body: { email: ADA.email, return_to: `${SITE}/a` } });
		await vi.waitFor(async () => { await sendWaiting(t.s, new Date()); if (!outbox.length) throw new Error('not yet'); });
		const code = /code=([a-f0-9]{48})/.exec(outbox.at(-1)!.text)![1];
		const page = (await portal.public!.link.load({ db: t.db, core: coreFor(null, t.s), settings: {}, url: new URL('https://desk.test/x'), rest: code, now: new Date(), zone: 'UTC', terms: {}, program: 'x' } as never)) as { state: string };
		expect(page.state).toBe('missing');
	});
});
