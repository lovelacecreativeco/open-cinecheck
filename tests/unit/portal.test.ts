// The customer portal (src/plugins/portal) and the Storefront's held orders: sign-in links used once and expiring,
// the same answer for an unknown address, sessions that end, every record checked against who is signed in, the CRM's
// company scope, and an order whose email is already on file held until that address confirms it.
import { sendWaiting } from '../../src/lib/server/email-queue';
import { describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { readSettings } from '../../src/lib/server/settings';
import { pricing } from '../../src/plugins/pricing/index';
import { hours } from '../../src/plugins/hours/index';
import { insurance } from '../../src/plugins/insurance/index';
import { storefront } from '../../src/plugins/storefront/index';
import { wayFor } from '../../src/plugins/storefront/guard';
import { crm, saveCompany, saveContact, companyScope } from '../../src/plugins/crm/index';
import { portal } from '../../src/plugins/portal/index';
import { linkState, mayOpen, rentalState, scopeOf, sessionLive, underLimit, SENT_WORDS, PER_ADDRESS_HOUR } from '../../src/plugins/portal/portal';
import type { OutgoingEmail, Plugin, PublicContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';
import { testpay } from '../pretend-pay';

process.env.ORIGIN = 'http://shop.test';
const outbox: OutgoingEmail[] = [];
let mailTakes = 0;
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { if (mailTakes) await new Promise((r) => setTimeout(r, mailTakes)); outbox.push(m); return { ok: true, id: String(outbox.length) }; } } };
const PLUGINS: Record<string, Plugin> = { portal, storefront };

function nextWeekday(wd: number, zone: string, after = 2): string {
	for (let i = 0; i < 8; i++) {
		const t = new Date(Date.now() + (after + i) * 86_400_000);
		const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(t);
		if (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(day) + 1 === wd) return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(t);
	}
	throw new Error('no day');
}
const plusDays = (day: string, n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

/** A browser: its own cookies (per plugin, as the core scopes them) and network. */
type Browser = { jar: Map<string, string>; net: string };
const browser = (net = 'net-a'): Browser => ({ jar: new Map(), net });

async function setup(name: string) {
	const s: Store = await openStore(await freshWhere(name));
	outbox.length = 0;
	setPluginSource(() => [pricing, hours, insurance, storefront, portal, crm, mailer, testpay]);
	for (const id of ['mailer', 'testpay', 'pricing', 'hours', 'insurance', 'storefront', 'portal']) await setEnabled(id, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Rentals <desk@example.org>')`, s);
	const m = await modelId('Cinema Camera', 'Cameras', s);
	await addItems(m, 6, [], null, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '4500' FROM models WHERE id = ${m}`, s);
	await pluginDb(s).run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'shop_description', 'model', id, created_at, 'A camera.' FROM models WHERE id = ?`, m);
	// What is on the shop, and its words there, are fields on the model.
	await pluginDb(s).run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '1' FROM models WHERE id = ?`, m);
	const zone = (await readSettings(s)).timeZone;
	const ctx = async (plugin: string, key: string, rest: string, b: Browser, q = ''): Promise<PublicContext> => ({
		db: pluginDb(s), core: coreFor(null, s), settings: await settingsFor(plugin, s), url: new URL(`http://shop.test/pub/${plugin}/${key}${rest ? '/' + rest : ''}${q}`), rest, now: new Date(), zone, terms: {}, program: 'Lumen Rentals', network: b.net,
		cookies: { get: (n) => b.jar.get(`${plugin}:${n}`) ?? null, set: (n, v) => void b.jar.set(`${plugin}:${n}`, v), delete: (n) => void b.jar.delete(`${plugin}:${n}`) }
	});
	const load = async (plugin: string, key: string, b: Browser, rest = '', q = '') => (await PLUGINS[plugin].public![key].load(await ctx(plugin, key, rest, b, q))) as Record<string, any>;
	const act = async (plugin: string, key: string, name: string, b: Browser, fields: Record<string, string> = {}, rest = '', mailComes = true) => {
		const form = new FormData();
		for (const [k, v] of Object.entries(fields)) form.set(k, v);
		const before = outbox.length;
		const out = (await PLUGINS[plugin].public![key].actions![name]({ ...(await ctx(plugin, key, rest, b)), form })) as Record<string, any>;
		// A sign-in link goes out after the answer. For somebody on file it is waited for; nobody else gets one.
		if (plugin === 'portal' && name === 'send') {
			const known = mailComes && await get(sql`SELECT 1 AS x FROM borrowers WHERE lower(email) = ${String(fields.email).toLowerCase()}`, s);
			for (let i = 0; i < (known ? 50 : 1) && outbox.length === before; i++) await new Promise((r) => setTimeout(r, 30));
		}
		return out;
	};
	const file = async (key: string, rest: string, b: Browser) => (await portal.publicFiles![key](await ctx('portal', 'files', rest, b))) as Record<string, any>;
	const from = nextWeekday(2, zone), to = plusDays(from, 2);
	/** Order on the shop from a browser: add a camera for the dates, check out. */
	const order = async (b: Browser, who: { name: string; email: string }) => {
		await act('storefront', 'shop', 'add', b, { target: `m${m}`, qty: '1', from, to });
		return act('storefront', 'cart', 'checkout', b, { ...who, phone: '', company: '', insurance: 'waiver' }, 'checkout');
	};
	const lastLink = () => /\/pub\/portal\/link\/([a-f0-9]{48})/.exec(outbox.at(-1)?.text ?? '')?.[1] ?? '';
	/** Sign in from a browser: ask for a link, press it. */
	const signIn = async (b: Browser, email: string) => {
		await act('portal', 'signin', 'send', b, { email });
		const t = lastLink();
		return act('portal', 'link', 'use', b, { token: t }, t);
	};
	const count = async (table: string) => Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM ${sql.table(table)}`, s))!.n);
	return { s, m, zone, from, to, ctx, load, act, file, order, lastLink, signIn, count };
}

describe('the portal’s pure parts', () => {
	it('links, sessions, limits, scope and words', () => {
		const now = new Date('2027-03-01T12:00:00Z');
		expect(linkState(undefined, now)).toBe('missing');
		expect(linkState({ used_at: null, expires_at: '2027-03-01T12:10:00Z' }, now)).toBe('ok');
		expect(linkState({ used_at: '2027-03-01T11:59:00Z', expires_at: '2027-03-01T12:10:00Z' }, now)).toBe('used');
		expect(linkState({ used_at: null, expires_at: '2027-03-01T11:59:59Z' }, now)).toBe('expired');
		expect(sessionLive({ revoked_at: null, expires_at: '2027-03-30T00:00:00Z' }, now)).toBe(true);
		expect(sessionLive({ revoked_at: '2027-03-01T00:00:00Z', expires_at: '2027-03-30T00:00:00Z' }, now)).toBe(false);
		expect(sessionLive({ revoked_at: null, expires_at: '2027-02-28T00:00:00Z' }, now)).toBe(false);
		expect(underLimit(['2027-03-01T11:30:00Z', '2027-03-01T11:40:00Z'], now, 3)).toBe(true);
		expect(underLimit(['2027-03-01T11:30:00Z', '2027-03-01T11:40:00Z', '2027-03-01T11:50:00Z'], now, 3)).toBe(false);
		expect(underLimit(['2027-03-01T10:30:00Z', '2027-03-01T10:40:00Z', '2027-03-01T10:50:00Z'], now, 3)).toBe(true);
		const own = scopeOf(7, null);
		expect(own).toEqual({ me: 7, borrowerIds: [7], invoiceIds: [], company: null });
		expect(mayOpen(own, 7)).toBe(true);
		expect(mayOpen(own, 8)).toBe(false);
		expect(mayOpen(own, 8, 3)).toBe(false);
		const co = scopeOf(7, { company: { id: 1, name: 'Tide Films' }, borrowerIds: [8, 7, 8], invoiceIds: [3] });
		expect(co.borrowerIds).toEqual([7, 8]);
		expect(mayOpen(co, 9, 3)).toBe(true);
		expect(mayOpen(co, 9, 4)).toBe(false);
		expect(rentalState({ status: 'out', pickup_at: '2027-02-27T00:00:00Z', return_at: '2027-02-28T00:00:00Z' }, now)).toMatchObject({ bucket: 'out', words: 'Out with you: overdue' });
		expect(rentalState({ status: 'reserved', pickup_at: '2027-03-02T00:00:00Z', return_at: '2027-03-03T00:00:00Z' }, now)).toMatchObject({ bucket: 'upcoming', words: 'Booked' });
		expect(rentalState({ status: 'returned', pickup_at: '2027-02-02T00:00:00Z', return_at: '2027-02-03T00:00:00Z' }, now).bucket).toBe('past');
	});
	it('the held-order rule: a new email books, one on file waits unless signed in as that customer', () => {
		const o = { signedIn: false, onFile: false, first: 'pay' as const, paysOnline: true, mails: true, approval: false };
		// Somebody new pays the deposit, and that is what stands behind it.
		expect(wayFor(o)).toBe('book');
		// Nothing to pay online, staff approving, or a shop that asks for the address first: a link.
		for (const x of [{ paysOnline: false }, { approval: true }, { first: 'email' as const }]) expect(wayFor({ ...o, ...x })).toBe('link');
		// On file: the address has to say so itself, whatever could be paid, unless they are signed in as that customer.
		expect(wayFor({ ...o, onFile: true })).toBe('link');
		expect(wayFor({ ...o, onFile: true, signedIn: true })).toBe('book');
		expect(wayFor({ ...o, signedIn: true, paysOnline: false, mails: false, approval: true })).toBe('book');
		// No link can go out: staff say yes, and nothing is booked before.
		expect(wayFor({ ...o, onFile: true, mails: false })).toBe('ask');
		expect(wayFor({ ...o, paysOnline: false, mails: false })).toBe('ask');
	});
});

describe('signing in', () => {
	it('the same answer for an unknown address; the link is kept as a hash, works once and expires', async () => {
		const t = await setup('portal-signin');
		const a = browser();
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, t.s);
		const known = await t.act('portal', 'signin', 'send', a, { email: 'ADA@example.com' });
		const unknown = await t.act('portal', 'signin', 'send', browser('net-b'), { email: 'nobody@example.com' });
		expect(known).toEqual({ ok: true, sent: true, message: SENT_WORDS });
		expect(unknown).toEqual(known);
		expect(outbox.map((m) => m.to)).toEqual(['ada@example.com']);
		const tok = t.lastLink();
		// Only the hash is kept; the email holds the token.
		const row = await get<{ token_hash: string }>(sql`SELECT token_hash FROM p_portal_links`, t.s);
		expect(row!.token_hash).not.toBe(tok);
		expect(row!.token_hash).toMatch(/^[a-f0-9]{64}$/);
		// Opening the link changes nothing (a mail scanner may open it).
		expect(await t.load('portal', 'link', a, tok)).toMatchObject({ view: 'link', state: 'ok' });
		expect(await t.load('portal', 'link', a, tok)).toMatchObject({ state: 'ok' });
		expect(await get(sql`SELECT used_at FROM p_portal_links`, t.s)).toEqual({ used_at: null });
		expect(await t.count('p_portal_sessions')).toBe(0);
		// Pressing it signs in once.
		expect(await t.act('portal', 'link', 'use', a, { token: tok }, tok)).toEqual({ ok: true, redirect: '/account' });
		expect(a.jar.get('portal:session')).toMatch(/^[a-f0-9]{48}$/);
		expect(await t.act('portal', 'link', 'use', browser(), { token: tok }, tok)).toMatchObject({ ok: false });
		expect(await t.load('portal', 'link', a, tok)).toMatchObject({ state: 'used' });
		expect(await t.count('p_portal_sessions')).toBe(1);
		// A link past its 15 minutes doesn't work.
		await t.act('portal', 'signin', 'send', browser('net-c'), { email: 'ada@example.com' });
		const late = t.lastLink();
		await run(sql`UPDATE p_portal_links SET expires_at = ${new Date(Date.now() - 1000).toISOString()} WHERE used_at IS NULL`, t.s);
		expect(await t.load('portal', 'link', a, late)).toMatchObject({ state: 'expired' });
		expect(await t.act('portal', 'link', 'use', browser(), { token: late }, late)).toMatchObject({ ok: false });
		// A made-up token, or one that isn't this page's, is refused.
		expect(await t.load('portal', 'link', a, 'f'.repeat(48))).toMatchObject({ state: 'missing' });
		expect(await t.act('portal', 'link', 'use', browser(), { token: 'f'.repeat(48) }, tok)).toMatchObject({ ok: false });
		// The audit log names nobody.
		const log = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action LIKE 'portal_%'`, t.s);
		expect(log.length).toBeGreaterThan(0);
		for (const l of log) expect(l.data).not.toMatch(/ada|example/i);
	});
	it('per address and per network limits keep the same answer and send nothing more', async () => {
		const t = await setup('portal-limits');
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, t.s);
		for (let i = 0; i < PER_ADDRESS_HOUR + 2; i++) expect(await t.act('portal', 'signin', 'send', browser(`n${i}`), { email: 'ada@example.com' })).toMatchObject({ ok: true, message: SENT_WORDS });
		expect(outbox).toHaveLength(PER_ADDRESS_HOUR);
		const one = browser('busy');
		for (let i = 0; i < 10; i++) await t.act('portal', 'signin', 'send', one, { email: `x${i}@example.com` });
		expect(await t.act('portal', 'signin', 'send', one, { email: 'y@example.com' })).toMatchObject({ ok: false, message: expect.stringMatching(/Too many/) });
		expect(await t.act('portal', 'signin', 'send', one, { email: 'not an email' })).toMatchObject({ ok: false, errors: { email: expect.any(String) } });
	});
});

describe('mail nobody asked for', () => {
	it('the answer never waits for the mail server, which would say who is on file', async () => {
		const t = await setup('portal-slow-mail');
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, t.s);
		mailTakes = 400;
		expect(await t.act('portal', 'signin', 'send', browser(), { email: 'ada@example.com' }, '', false)).toMatchObject({ ok: true, message: SENT_WORDS });
		expect(outbox).toHaveLength(0);
		await vi.waitFor(() => expect(outbox).toHaveLength(1), { timeout: 5000 });
		mailTakes = 0;
	});
	it('one customer gets three orders to confirm in an hour, from however many carts', async () => {
		const t = await setup('portal-flood');
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, t.s);
		outbox.length = 0;
		for (let i = 0; i < 6; i++) {
			const r = await t.order(browser(`f${i}`), { name: 'A Stranger', email: 'ada@example.com' });
			if (i < 3) expect(r).toEqual({ ok: true, redirect: '/pub/storefront/confirm/sent' });
			else expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/already emailed several orders/) });
		}
		expect(outbox).toHaveLength(3);
		// An hour on, there is room again.
		await run(sql`UPDATE p_storefront_tries SET at = ${new Date(Date.now() - 3_700_000).toISOString()}`, t.s);
		expect(await t.order(browser('later'), { name: 'Ada Park', email: 'ada@example.com' })).toMatchObject({ ok: true });
	});
	it('an address that only looks different is refused, not booked in a second name and mailed to the first', async () => {
		const t = await setup('portal-lookalike');
		outbox.length = 0;
		expect(await t.order(browser(), { name: 'A Stranger', email: '1,ada@example.com' })).toMatchObject({ ok: false, errors: { email: expect.any(String) } });
		expect(await t.count('bookings')).toBe(0);
		expect(outbox).toHaveLength(0);
	});
});

describe('sessions', () => {
	it('sign out ends this one; sign out everywhere and staff end them all; an ended or expired session sees nothing', async () => {
		const t = await setup('portal-sessions');
		const id = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, t.s)).lastInsertRowid);
		const a = browser('a'), b = browser('b');
		await t.signIn(a, 'ada@example.com');
		await t.signIn(b, 'ada@example.com');
		expect(await t.load('portal', 'me', a)).toMatchObject({ view: 'account', who: { name: 'Ada Park' } });
		expect(await t.load('portal', 'signin', a)).toEqual({ redirect: '/account' });
		expect(await t.act('portal', 'me', 'signout', a)).toEqual({ ok: true, redirect: '/account/signin?out=1' });
		expect(a.jar.has('portal:session')).toBe(false);
		expect(await t.load('portal', 'me', b)).toMatchObject({ view: 'account' });
		// The old cookie, kept by someone, no longer works.
		const stolen = browser('c');
		stolen.jar.set('portal:session', b.jar.get('portal:session')!);
		expect(await t.act('portal', 'me', 'signoutAll', b)).toEqual({ ok: true, redirect: '/account/signin?ended=1' });
		expect(await t.load('portal', 'me', stolen)).toEqual({ redirect: '/account/signin?again=1' });
		// Staff sign them out from the borrower's page.
		await t.signIn(a, 'ada@example.com');
		const page = { db: pluginDb(t.s), core: coreFor(1, t.s), settings: {}, url: new URL('http://x/p/portal'), staffId: 1, staffRole: 'admin', terms: {}, zone: t.zone, now: new Date() } as never;
		const form = new FormData();
		form.set('borrower', String(id));
		expect(await portal.pages![''].actions!.signout({ ...(page as object), form } as never)).toMatchObject({ ok: true, message: 'Signed out of 1 device.' });
		expect(await t.load('portal', 'me', a)).toMatchObject({ redirect: expect.stringMatching(/signin/) });
		// Thirty days on, a session ends by itself.
		await t.signIn(a, 'ada@example.com');
		await run(sql`UPDATE p_portal_sessions SET expires_at = ${new Date(Date.now() - 1000).toISOString()}`, t.s);
		expect(await t.load('portal', 'me', a)).toMatchObject({ redirect: expect.stringMatching(/signin/) });
		// Staff see whether they have used it.
		const notes = await portal.hooks!.borrowerNotices!({ db: pluginDb(t.s), core: coreFor(1, t.s), settings: {}, now: new Date(), zone: t.zone, staffId: 1 } as never, { borrowerId: id });
		expect(notes[0].title).toBe('Has used the portal');
		// A second customer with the same email (any case) is told the portal goes to the first.
		const twin = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Twin', 'ADA@example.com', ${new Date().toISOString()})`, t.s)).lastInsertRowid);
		const ctxN = { db: pluginDb(t.s), core: coreFor(1, t.s), settings: {}, now: new Date(), zone: t.zone, staffId: 1, terms: { borrower: 'Student', borrowers: 'Students' } } as never;
		const second = await portal.hooks!.borrowerNotices!(ctxN, { borrowerId: twin });
		expect(second[0]).toMatchObject({ tone: 'warn', title: 'Portal sign-ins go to another record', action: { href: `/borrowers/${id}` } });
		expect((await portal.hooks!.borrowerNotices!(ctxN, { borrowerId: id }))[0].title).toBe('Another student has the same email'); // in the program's own words
	});
});

describe('only their own records', () => {
	it('one customer can’t open another’s rental, invoice, quote, record or certificate by changing an id', async () => {
		const t = await setup('portal-own');
		const ada = browser('a'), bo = browser('b');
		expect(await t.order(ada, { name: 'Ada Park', email: 'ada@example.com' })).toMatchObject({ ok: true });
		expect(await t.order(bo, { name: 'Bo Lee', email: 'bo@example.com' })).toMatchObject({ ok: true });
		const ids = await all<{ id: number; email: string }>(sql`SELECT id, email FROM borrowers ORDER BY id`, t.s);
		const adaId = ids[0].id, boId = ids[1].id;
		const boBooking = (await get<{ id: number }>(sql`SELECT id FROM bookings WHERE borrower_id = ${boId}`, t.s))!.id;
		await t.signIn(ada, 'ada@example.com');
		const rentals = await t.load('portal', 'me', ada);
		expect([...rentals.upcoming, ...rentals.out, ...rentals.past].map((r: { id: number }) => r.id)).not.toContain(boBooking);
		expect(rentals.upcoming).toHaveLength(1);
		const inv = await t.load('portal', 'me', ada, 'invoices');
		expect(inv.invoices).toHaveLength(1);
		expect(inv.invoices[0].booking).not.toBe(boBooking);
		expect(inv.invoices[0].pay.href).toMatch(/^\/pub\/pricing\/invoice\/[a-f0-9]{48}$/);
		// The signed record of Bo's rental: as if it didn't exist.
		expect(await t.file('agreement', String(boBooking), ada)).toHaveProperty('missing');
		// Book again from Bo's rental: refused.
		expect(await t.act('portal', 'me', 'again', ada, { booking: String(boBooking) })).toMatchObject({ ok: false });
		// Bo's certificate: not Ada's to see; her own is.
		const core = coreFor(null, t.s);
		const pdf = new TextEncoder().encode('%PDF-1.4 test');
		const expires = plusDays(t.from, 300);
		const boCert = await core.use<{ id: number }>('insurance', 'addCertificate', { insurer: 'Harbor Mutual', policy: 'P-1', coverage: '100000', expires, file: { name: 'c.pdf', bytes: pdf }, borrowerId: boId });
		expect(await t.file('cert', String(boCert!.id), ada)).toHaveProperty('missing');
		expect(await t.act('portal', 'me', 'cert', ada, { insurer: 'Bay Insurance', policy: 'A-9', coverage: '50,000.00', expires })).toMatchObject({ ok: false, errors: { certificate: expect.any(String) } });
		const adaCert = await core.use<{ id: number }>('insurance', 'addCertificate', { insurer: 'Bay Insurance', policy: 'A-9', coverage: '50000', expires, file: { name: 'a.pdf', bytes: pdf }, borrowerId: adaId });
		expect(await t.file('cert', String(adaCert!.id), ada)).toMatchObject({ type: 'application/pdf' });
		const certs = await t.load('portal', 'me', ada, 'insurance');
		expect(certs.certs.map((c: { insurer: string }) => c.insurer)).toEqual(['Bay Insurance']);
		// Signed out, nothing at all.
		expect(await t.file('cert', String(adaCert!.id), browser('z'))).toHaveProperty('missing');
		expect(await t.file('records', 'all', browser('z'))).toHaveProperty('missing');
		// A quote of Bo's can't be accepted by Ada; Bo can.
		const q = Number((await run(sql`INSERT INTO p_pricing_quotes (number, borrower_id, status, currency, token, note, valid_until, created_at) VALUES ('Q-1', ${boId}, 'sent', 'USD', ${'a'.repeat(48)}, '', ${plusDays(t.from, 30)}, ${new Date().toISOString()})`, t.s)).lastInsertRowid);
		expect((await t.load('portal', 'me', ada, 'invoices')).quotes).toEqual([]);
		expect(await t.act('portal', 'me', 'accept', ada, { quote: String(q) })).toMatchObject({ ok: false, message: expect.stringMatching(/isn’t one of yours/) });
		expect(await get(sql`SELECT status FROM p_pricing_quotes WHERE id = ${q}`, t.s)).toEqual({ status: 'sent' });
		await t.signIn(bo, 'bo@example.com');
		expect((await t.load('portal', 'me', bo, 'invoices')).quotes[0]).toMatchObject({ canAccept: true, status: 'Waiting for your answer' });
		expect(await t.act('portal', 'me', 'accept', bo, { quote: String(q) })).toMatchObject({ ok: true });
		expect(await get(sql`SELECT status FROM p_pricing_quotes WHERE id = ${q}`, t.s)).toEqual({ status: 'accepted' });
		// Records: hers only.
		const rec = JSON.parse(String((await t.file('records', 'all', ada)).body));
		expect(rec.about.email).toBe('ada@example.com');
		expect(JSON.stringify(rec)).not.toMatch(/bo@example|Bo Lee/);
		expect(rec.rentals).toHaveLength(1);
		expect(rec.certificates).toHaveLength(1);
		// Details: name and phone are hers to change; an email change is proved by a link to the new address.
		expect(await t.act('portal', 'me', 'details', ada, { name: 'Ada Park-Lee', phone: 'call me' })).toMatchObject({ ok: false, errors: { phone: expect.any(String) } });
		expect(await t.act('portal', 'me', 'details', ada, { name: 'Ada Park-Lee', phone: '555 010 0199' })).toMatchObject({ ok: true });
		expect(await t.act('portal', 'me', 'email', ada, { new_email: 'bo@example.com' })).toMatchObject({ ok: true });
		const change = t.lastLink();
		expect(outbox.at(-1)!.to).toBe('bo@example.com');
		expect(await get(sql`SELECT email FROM borrowers WHERE id = ${adaId}`, t.s)).toEqual({ email: 'ada@example.com' });
		// Bo's address belongs to Bo: refused when pressed.
		expect(await t.act('portal', 'link', 'use', ada, { token: change }, change)).toMatchObject({ ok: false });
		await t.act('portal', 'me', 'email', ada, { new_email: 'ada.new@example.com' });
		const ok = t.lastLink();
		expect(await t.act('portal', 'link', 'use', ada, { token: ok }, ok)).toEqual({ ok: true, redirect: '/account/details?email=changed' });
		expect(await get(sql`SELECT name, email, phone FROM borrowers WHERE id = ${adaId}`, t.s)).toEqual({ name: 'Ada Park-Lee', email: 'ada.new@example.com', phone: '555 010 0199' });
		await sendWaiting(t.s);
		expect(outbox.at(-1)!.to).toBe('ada@example.com');
	});
});

describe('with the CRM', () => {
	it('a contact at a company sees colleagues’ rentals and the company’s invoices, and is told so', async () => {
		const t = await setup('portal-crm');
		await setEnabled('crm', true, null, t.s);
		const ada = browser('a'), bo = browser('b'), cy = browser('c');
		await t.order(ada, { name: 'Ada Park', email: 'ada@example.com' });
		await t.order(bo, { name: 'Bo Lee', email: 'bo@example.com' });
		await t.order(cy, { name: 'Cy Moss', email: 'cy@example.com' });
		const [adaId, boId, cyId] = (await all<{ id: number }>(sql`SELECT id FROM borrowers ORDER BY id`, t.s)).map((r) => r.id);
		const hook = { db: pluginDb(t.s), core: coreFor(null, t.s), now: new Date() };
		const co = await saveCompany(hook, null, { name: 'Tide Films', address: '', tax_id: '', phone: '', email: '', website: '', notes: '' } as never);
		const coId = (co as { id: number }).id;
		for (const [name, id] of [['Ada Park', adaId], ['Bo Lee', boId]] as const)
			expect(await saveContact(hook, null, { name, role: '', phone: '', email: '', notes: '', company_id: coId, borrower_id: id } as never)).toMatchObject({ ok: true });
		expect(await companyScope(pluginDb(t.s), adaId)).toMatchObject({ company: { id: coId, name: 'Tide Films' }, borrowerIds: [adaId, boId] });
		expect(await companyScope(pluginDb(t.s), cyId)).toMatchObject({ company: null, borrowerIds: [cyId] });
		await t.signIn(ada, 'ada@example.com');
		const r = await t.load('portal', 'me', ada);
		expect(r.company).toBe('Tide Films');
		expect(r.upcoming.map((x: { bookedBy: string | null }) => x.bookedBy).sort()).toEqual(['Bo Lee', null].sort());
		expect((await t.load('portal', 'me', ada, 'invoices')).invoices).toHaveLength(2);
		// Cy isn't at the company: never listed.
		expect(JSON.stringify(r)).not.toMatch(/Cy Moss/);
		await t.signIn(cy, 'cy@example.com');
		const c = await t.load('portal', 'me', cy);
		expect(c.company).toBeNull();
		expect(c.upcoming).toHaveLength(1);
	});
});

describe('the Storefront’s held orders', () => {
	it('an email on file is held until that address confirms; signed in it books at once; a new email books as before', async () => {
		const t = await setup('portal-held');
		const first = browser('a');
		expect(await t.order(first, { name: 'Ada Park', email: 'ada@example.com' })).toMatchObject({ ok: true, redirect: expect.stringMatching(/^\/pub\/storefront\/order\//) });
		expect(await t.count('bookings')).toBe(1);
		const invoices = await t.count('p_pricing_invoices');
		// Someone else types Ada's address: nothing booked or invoiced, a link to Ada's address.
		const other = browser('b');
		expect(await t.order(other, { name: 'Not Ada', email: 'Ada@Example.com' })).toEqual({ ok: true, redirect: '/pub/storefront/confirm/sent' });
		expect(await t.count('bookings')).toBe(1);
		expect(await t.count('p_pricing_invoices')).toBe(invoices);
		expect(await get(sql`SELECT name FROM borrowers WHERE lower(email) = 'ada@example.com'`, t.s)).toEqual({ name: 'Ada Park' });
		expect(other.jar.has('storefront:cart')).toBe(false);
		const mail = outbox.at(-1)!;
		expect(mail.to).toBe('ada@example.com');
		const held = /\/pub\/storefront\/confirm\/([a-f0-9]{48})/.exec(mail.text)![1];
		expect(await t.load('storefront', 'confirm', other, 'sent')).toMatchObject({ state: 'sent' });
		// Opening it changes nothing; pressing books it once.
		expect(await t.load('storefront', 'confirm', other, held)).toMatchObject({ state: 'ready', items: [{ name: 'Cinema Camera', qty: 1 }] });
		expect(await t.count('bookings')).toBe(1);
		expect(await t.act('storefront', 'confirm', 'confirm', other, { token: held }, held)).toMatchObject({ ok: true, redirect: expect.stringMatching(/^\/pub\/storefront\/order\/[a-f0-9]{48}$/) });
		expect(await t.count('bookings')).toBe(2);
		expect(await t.act('storefront', 'confirm', 'confirm', other, { token: held }, held)).toMatchObject({ ok: false });
		expect(await t.count('bookings')).toBe(2);
		expect(await t.load('storefront', 'confirm', other, held)).toMatchObject({ state: 'used' });
		// The link expires.
		await t.order(browser('c'), { name: 'Ada Park', email: 'ada@example.com' });
		const late = /\/pub\/storefront\/confirm\/([a-f0-9]{48})/.exec(outbox.at(-1)!.text)![1];
		await run(sql`UPDATE p_storefront_held SET expires_at = ${new Date(Date.now() - 1000).toISOString()} WHERE used_at IS NULL`, t.s);
		expect(await t.load('storefront', 'confirm', other, late)).toMatchObject({ state: 'expired' });
		expect(await t.act('storefront', 'confirm', 'confirm', other, { token: late }, late)).toMatchObject({ ok: false });
		expect(await t.count('bookings')).toBe(2);
		// Signed in to the portal as Ada, the shop books at once (once the two that wait for a deposit are settled).
		await run(sql`UPDATE p_storefront_orders SET pay_by = NULL`, t.s);
		const me = browser('d');
		await t.signIn(me, 'ada@example.com');
		const go = await t.act('portal', 'me', 'shop', me);
		expect(go.redirect).toMatch(/^\/pub\/storefront\/cart\/portal\/[a-f0-9]{48}$/);
		const hand = go.redirect.split('/').pop();
		expect(await t.load('storefront', 'cart', me, `portal/${hand}`)).toEqual({ redirect: '/gear' });
		// A handoff works once.
		expect(await t.load('storefront', 'cart', browser('e'), `portal/${hand}`)).toHaveProperty('missing');
		expect(await t.order(me, { name: 'Ada Park', email: 'ada@example.com' })).toMatchObject({ ok: true, redirect: expect.stringMatching(/\/order\//) });
		expect(await t.count('bookings')).toBe(3);
		// Signed in as Ada, an order in another customer's name is still held.
		await t.order(browser('f'), { name: 'Bo Lee', email: 'bo@example.com' });
		await t.act('portal', 'me', 'shop', me).then((r) => t.load('storefront', 'cart', me, `portal/${r.redirect.split('/').pop()}`));
		expect(await t.order(me, { name: 'Bo Lee', email: 'bo@example.com' })).toEqual({ ok: true, redirect: '/pub/storefront/confirm/sent' });
		// Signed out everywhere, the linked cart no longer books at once.
		await t.act('portal', 'me', 'shop', me).then((r) => t.load('storefront', 'cart', me, `portal/${r.redirect.split('/').pop()}`));
		await t.act('portal', 'me', 'signoutAll', me);
		expect(await t.order(me, { name: 'Ada Park', email: 'ada@example.com' })).toEqual({ ok: true, redirect: '/pub/storefront/confirm/sent' });
		// A new email books as before.
		expect(await t.order(browser('g'), { name: 'Dee Ray', email: 'dee@example.com' })).toMatchObject({ redirect: expect.stringMatching(/\/order\//) });
	});
	it('Book again fills the cart with the same gear, for new dates', async () => {
		const t = await setup('portal-again');
		const a = browser('a');
		await t.order(a, { name: 'Ada Park', email: 'ada@example.com' });
		const booking = (await get<{ id: number }>(sql`SELECT id FROM bookings`, t.s))!.id;
		await t.signIn(a, 'ada@example.com');
		expect((await t.load('portal', 'me', a)).upcoming[0]).toMatchObject({ id: booking, again: true });
		const go = await t.act('portal', 'me', 'again', a, { booking: String(booking) });
		expect(await t.load('storefront', 'cart', a, `portal/${go.redirect.split('/').pop()}`)).toEqual({ redirect: '/cart?again=1' });
		const cart = await t.load('storefront', 'cart', a, '', '?again=1');
		expect(cart.lines.map((l: { name: string; qty: number }) => [l.name, l.qty])).toEqual([['Cinema Camera', 1]]);
		expect(cart.dates).toBeNull();
		expect(cart.again).toMatch(/Choose your new dates/);
		expect(cart.account).toMatchObject({ name: 'Ada Park', email: 'ada@example.com' });
	});
});
