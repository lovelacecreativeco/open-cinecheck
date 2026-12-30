// The Kiosks plugin: offers come only from installed plugins, one choice opens straight to it while several make a
// start screen, a kiosk rental is the same booking and invoice a website order is, the lock opens only its choices'
// pages, uninstalling releases them, and the plugin API and docs/plugins.md name the same members.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { readSettings } from '../../src/lib/server/settings';
import { kioskLock, kioskPlace, kioskTarget } from '../../src/lib/server/kiosk';
import { pricing } from '../../src/plugins/pricing/index';
import { hours } from '../../src/plugins/hours/index';
import { storefront } from '../../src/plugins/storefront/index';
import { labCheckin } from '../../src/plugins/lab-checkin/index';
import { userAgreement } from '../../src/plugins/user-agreement/index';
import { kiosks, findBooking, keptChoices, owedWords, readChoices } from '../../src/plugins/kiosks/index';
import { lockPaths, resolve, screenOf, type Chosen } from '../../src/plugins/kiosks/rules';
import type { KioskOffer, PageContext, PublicContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';
import { testpay } from '../pretend-pay';

const offer = (o: Partial<KioskOffer>): KioskOffer => ({ plugin: 'p', pluginName: 'P', key: 'k', label: 'L', description: 'D', prompt: '', blocked: null, path: '/p/p/kiosk', also: [], icon: 'box', ready: true, missing: [], choose: null, ...o });

describe('what a kiosk shows (pure)', () => {
	const offers = [
		offer({ plugin: 'storefront', key: 'rent', label: 'Rent gear', path: '/p/storefront/kiosk' }),
		offer({ plugin: 'lab-checkin', key: 'checkin', label: 'Check in to a lab', path: '/p/lab-checkin/kiosk', choose: { label: 'Which lab', param: 'lab', options: [{ value: '2', label: 'Edit bay' }] } }),
		offer({ plugin: 'user-agreement', key: 'sign', label: 'Sign', path: '/p/user-agreement/kiosk', also: ['/p/user-agreement/sign'], ready: false, missing: ['User agreement'] })
	];
	const c = (id: number, plugin: string, mode: string, value = '', sort = id): Chosen => ({ id, plugin, mode, value, sort });
	it('ready choices show in order, with a picked option in the address and the label; the rest wait with a reason', () => {
		const r = resolve([c(1, 'lab-checkin', 'checkin', '2', 5), c(2, 'storefront', 'rent', '', 1), c(3, 'user-agreement', 'sign'), c(4, 'gone', 'x')], offers);
		expect(r.shown.map((s) => [s.label, s.href])).toEqual([['Rent gear', '/p/storefront/kiosk'], ['Check in to a lab: Edit bay', '/p/lab-checkin/kiosk?lab=2']]);
		expect(r.waiting.map((w) => w.why)).toEqual(['Install User agreement to use this.', 'The plugin that offered this is no longer in this build.']);
		expect(resolve([c(1, 'lab-checkin', 'checkin', '9')], offers).waiting[0].why).toMatch(/which lab picked for it is gone/);
	});
	it('a choice installed but with nothing to do yet (no day rates) waits with its reason and never shows', () => {
		const blocked = offers.map((o) => (o.key === 'rent' ? { ...o, blocked: 'No gear on the shop has a day rate yet. Set day rates in Pricing.' } : o));
		const r = resolve([c(1, 'storefront', 'rent')], blocked);
		expect(r.shown).toEqual([]);
		expect(r.waiting).toEqual([{ id: 1, label: 'Rent gear', why: expect.stringMatching(/day rate/) }]);
	});
	it('a button carries the customer’s short line, never the setup page’s description', () => {
		const r = resolve([c(1, 'storefront', 'rent')], [offer({ plugin: 'storefront', key: 'rent', label: 'Rent gear', path: '/p/storefront/kiosk', description: 'Customers pick their dates…', prompt: 'Pick your dates, choose gear, see the price and book.' })]);
		expect(r.shown[0]).toMatchObject({ prompt: 'Pick your dates, choose gear, see the price and book.' });
		expect(JSON.stringify(r.shown)).not.toContain('Customers pick');
	});
	it('one choice opens straight to it, several make a start screen, none says so', () => {
		expect(screenOf(resolve([], offers).shown)).toBe('none');
		expect(screenOf(resolve([c(1, 'storefront', 'rent')], offers).shown)).toBe('one');
		expect(screenOf(resolve([c(1, 'storefront', 'rent'), c(2, 'lab-checkin', 'checkin', '2')], offers).shown)).toBe('many');
	});
	it('the lock opens each choice’s page and the pages it moves between, nothing else', () => {
		const ready = offers.map((o) => ({ ...o, ready: true, missing: [] }));
		expect(lockPaths(resolve([c(1, 'storefront', 'rent'), c(2, 'user-agreement', 'sign')], ready).shown)).toEqual(['/p/storefront/kiosk', '/p/user-agreement/kiosk', '/p/user-agreement/sign']);
	});
	it('the setup form keeps only ready choices, asks for a picked option, and caps how many', () => {
		const f = new FormData();
		f.set('use_storefront__rent', 'yes');
		f.set('use_lab-checkin__checkin', 'yes');
		f.set('use_user-agreement__sign', 'yes');
		expect(readChoices(f, offers)).toEqual({ ok: false, errors: { 'pick_lab-checkin__checkin': expect.stringMatching(/Choose which lab/) } });
		f.set('pick_lab-checkin__checkin', '2');
		f.set('at_lab-checkin__checkin', '1');
		const r = readChoices(f, offers);
		expect(r.ok && r.rows.map((x) => [x.plugin, x.value, x.sort])).toEqual([['storefront', '', 50], ['lab-checkin', '2', 1]]);
	});
	it('a refused save keeps every tick, pick and place', () => {
		const f = new FormData();
		f.set('use_storefront__rent', 'yes');
		f.set('use_lab-checkin__checkin', 'yes');
		f.set('at_storefront__rent', '2');
		expect(readChoices(f, offers).ok).toBe(false);
		expect(keptChoices(f, offers)).toEqual({ use_storefront__rent: 'yes', at_storefront__rent: '2', 'use_lab-checkin__checkin': 'yes', 'pick_lab-checkin__checkin': '', 'at_lab-checkin__checkin': '' });
	});
	it('Find my booking says the deposit and the rest as the done page does', () => {
		const inv = { owedCents: 10841, depositCents: 2710, paidCents: 0, currency: 'USD', status: 'open' };
		expect(owedWords(inv, 'reserved', true)).toBe(' Deposit to pay now: $27.10. The rest, $81.31, when you pick up. Pay at the counter or from the invoice we emailed you.');
		// With email off nothing was emailed: the counter only, as the thanks page says.
		expect(owedWords(inv, 'reserved', false)).toBe(' Deposit to pay now: $27.10. The rest, $81.31, when you pick up. Pay at the counter.');
		expect(owedWords({ ...inv, paidCents: 2710, owedCents: 8131 }, 'reserved')).toBe(' Still to pay: $81.31. Pay at the counter.');
		expect(owedWords({ ...inv, paidCents: 2710, owedCents: 8131 }, 'reserved')).toMatch(/^ Still to pay: \$81\.31\./);
		expect(owedWords(inv, 'out')).toMatch(/^ Still to pay: \$108\.41\./);
		expect(owedWords({ ...inv, depositCents: 0 }, 'reserved')).toMatch(/^ Still to pay: \$108\.41\./);
		expect(owedWords({ ...inv, status: 'paid' }, 'reserved')).toBe(' Its invoice is paid.');
	});
});

// ---- Against a fresh database. ----
const PLUGINS = [pricing, hours, storefront, labCheckin, userAgreement, kiosks];
async function setup(name: string, on: string[]) {
	const s = await openStore(await freshWhere(name));
	useStore(s);
	setPluginSource(() => PLUGINS);
	for (const id of on) await setEnabled(id, true, null, s);
	const zone = (await readSettings(s)).timeZone;
	const staffId = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'admin', ${new Date().toISOString()})`, s)).lastInsertRowid);
	const page = async (plugin: string, url: string, kiosk: string | null = null): Promise<PageContext> => ({
		db: pluginDb(s), url: new URL(url, 'http://k.test'), settings: await settingsFor(plugin, s), staffId, staffRole: 'admin', terms: {}, zone, now: new Date(), core: coreFor(staffId, s), kiosk, program: 'Lumen Rentals'
	});
	const act = async (plugin: typeof kiosks, sub: string, url: string, action: string, fields: Record<string, string>, kiosk: string | null = null) => {
		const form = new FormData();
		for (const [k, v] of Object.entries(fields)) form.set(k, v);
		return plugin.pages![sub].actions![action]({ ...(await page(plugin.id, url, kiosk)), form });
	};
	return { s, zone, staffId, page, act };
}
async function gear(s: Store) {
	const m = await modelId('Cinema Camera', 'Cameras', s);
	await addItems(m, 3, [], null, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '4500' FROM models WHERE id = ${m}`, s);
	await pluginDb(s).run(`INSERT INTO p_storefront_products (target, blurb, sort, created_at) VALUES (?, 'A camera.', 0, ?)`, `m${m}`, new Date().toISOString());
	// On the shop is a field on the model now.
	await pluginDb(s).run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '1' FROM models WHERE id = ?`, m);
	return m;
}
function nextWeekday(wd: number, zone: string, after = 2): string {
	for (let i = 0; i < 8; i++) {
		const t = new Date(Date.now() + (after + i) * 86_400_000);
		const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(t);
		if (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(day) + 1 === wd) return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(t);
	}
	throw new Error('no day');
}
const plusDays = (day: string, n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

describe('kiosk choices from plugins', () => {
	it('every plugin’s choices are listed, ready only when it and what it needs are installed', async () => {
		const { s } = await setup('kiosks-offers', ['kiosks']);
		const list = async () => Object.fromEntries((await coreFor(null, s).kioskModes!()).map((o) => [`${o.plugin}:${o.key}`, o]));
		let o = await list();
		expect(Object.keys(o).sort()).toEqual(['kiosks:status', 'lab-checkin:checkin', 'storefront:rent', 'user-agreement:sign']);
		expect(o['kiosks:status']).toMatchObject({ ready: true, missing: [] });
		expect(o['storefront:rent']).toMatchObject({ ready: false, missing: ['Storefront', 'Pricing and invoices'] });
		expect(o['lab-checkin:checkin'].choose).toEqual({ label: 'Which lab', param: 'lab', options: [] });
		await setEnabled('storefront', true, null, s);
		expect((await list())['storefront:rent'].missing).toEqual(['Pricing and invoices']);
		await setEnabled('pricing', true, null, s);
		await setEnabled('lab-checkin', true, null, s);
		await pluginDb(s).run(`INSERT INTO p_lab_checkin_labs (name, created_at) VALUES ('Edit bay', ?)`, new Date().toISOString());
		o = await list();
		expect(o['storefront:rent'].ready).toBe(true);
		expect(o['lab-checkin:checkin'].choose?.options).toEqual([{ value: expect.any(String), label: 'Edit bay' }]);
	});
});

describe('a kiosk, set up and used', () => {
	it('one choice opens straight to it once locked; two make a start screen; a press is counted and audited', async () => {
		const { s, page, act } = await setup('kiosks-screen', ['pricing', 'storefront', 'kiosks']);
		await gear(s);
		const made = await act(kiosks, '', '/p/kiosks', 'add', { name: 'Front counter' });
		expect(made).toMatchObject({ ok: true, redirect: expect.stringMatching(/^\/p\/kiosks\/setup\?k=\d+$/) });
		const k = Number(String((made as { redirect: string }).redirect).split('=')[1]);
		const setupUrl = `/p/kiosks/setup?k=${k}`, openUrl = `/p/kiosks/open?k=${k}`;
		// Uninstalled choices are grayed on the setup page.
		const setupPage = JSON.stringify(await kiosks.pages!.setup.load!(await page('kiosks', setupUrl)));
		expect(setupPage).toContain('Install Lab check in and out to use this');
		expect(await act(kiosks, 'setup', setupUrl, 'choices', { use_storefront__rent: 'yes' })).toMatchObject({ ok: true, message: expect.stringMatching(/opens straight to it/) });
		expect(await kiosks.pages!.open.load!(await page('kiosks', openUrl, openUrl))).toEqual({ redirect: '/p/storefront/kiosk' });
		const unlocked = (await kiosks.pages!.open.load!(await page('kiosks', openUrl))) as Record<string, any>;
		expect(unlocked).toMatchObject({ view: 'start', preview: { one: true } });
		expect(await act(kiosks, 'setup', setupUrl, 'choices', { use_storefront__rent: 'yes', use_kiosks__status: 'yes', at_kiosks__status: '1' })).toMatchObject({ ok: true, message: 'Saved. The start screen shows 2 choices.' });
		const start = (await kiosks.pages!.open.load!(await page('kiosks', openUrl, openUrl))) as Record<string, any>;
		expect(start.choices.map((c: { label: string }) => c.label)).toEqual(['Find my booking', 'Rent gear']);
		expect(start.choices[1].prompt).toBe('Pick your dates, choose gear, see the price and book.');
		expect(JSON.stringify(start)).not.toContain('Customers pick');
		expect(start.preview).toBeNull();
		const pressed = await act(kiosks, 'open', openUrl, 'open', { choice: String(start.choices[1].id) }, openUrl);
		expect(pressed).toEqual({ ok: true, redirect: '/p/storefront/kiosk' });
		expect(await act(kiosks, 'open', openUrl, 'open', { choice: '9999' }, openUrl)).toMatchObject({ ok: false });
		expect((await get<{ uses: number }>(sql`SELECT uses FROM p_kiosks_kiosks WHERE id = ${k}`, s))?.uses).toBe(1);
		const actions = (await pluginDb(s).all<{ action: string }>(`SELECT action FROM audit_log WHERE action LIKE 'kiosks_%' ORDER BY id`)).map((a) => a.action);
		expect(actions).toEqual(['kiosks_created', 'kiosks_changed', 'kiosks_changed', 'kiosks_used']);
	});

	it('the lock opens the start screen and its choices’ pages only; uninstalling releases them', async () => {
		const { s, staffId, act } = await setup('kiosks-lock', ['pricing', 'storefront', 'kiosks', 'lab-checkin']);
		await gear(s);
		const k = Number(String(((await act(kiosks, '', '/p/kiosks', 'add', { name: 'Door' })) as { redirect: string }).redirect).split('=')[1]);
		const openUrl = `/p/kiosks/open?k=${k}`;
		// A refused save (a lab ticked with no lab to pick) keeps every tick and gives one message.
		const refused = (await act(kiosks, 'setup', `/p/kiosks/setup?k=${k}`, 'choices', { use_storefront__rent: 'yes', use_kiosks__status: 'yes', 'use_lab-checkin__checkin': 'yes' })) as Record<string, any>;
		expect(refused).toMatchObject({ ok: false, errors: { 'use_lab-checkin__checkin': expect.any(String) }, values: { use_storefront__rent: 'yes', use_kiosks__status: 'yes', 'use_lab-checkin__checkin': 'yes' } });
		await act(kiosks, 'setup', `/p/kiosks/setup?k=${k}`, 'choices', { use_storefront__rent: 'yes', use_kiosks__status: 'yes' });
		const lock = (await kioskLock(openUrl, staffId))!;
		expect(lock).toEqual({ home: `/admin${openUrl}`, also: ['/admin/p/storefront/kiosk', '/admin/p/kiosks/status'] });
		// A lock saved before staff pages moved under /admin (0.26) is the same lock.
		expect(await kioskLock(`/admin${openUrl}`, staffId)).toEqual(lock);
		const at = (p: string, m = 'GET') => kioskPlace(lock, new URL(p, 'http://k.test'), m);
		expect(at(`/admin/p/storefront/kiosk?cart=${'a'.repeat(48)}&step=gear`)).toBe('/admin/p/storefront/kiosk');
		expect(at('/admin/p/storefront/kiosk?/act', 'POST')).toBe('/admin/p/storefront/kiosk');
		expect(at(`/admin${openUrl}&x=1`)).toBe(`/admin${openUrl}`);
		for (const refused of ['/admin/p/kiosks/open?k=999', '/admin/p/kiosks/setup?k=1', '/admin/p/kiosks', '/admin/p/storefront', '/admin/p/lab-checkin/kiosk?lab=1', '/admin/settings', '/admin/bookings/1', '/pub/storefront/shop']) expect(at(refused), refused).toBeNull();
		expect(at('/admin/p/lab-checkin/manage', 'POST')).toBeNull();
		// Storefront off: its page leaves the lock. Kiosks off: the lock itself goes.
		await setEnabled('storefront', false, null, s);
		expect((await kioskLock(openUrl, staffId))!.also).toEqual(['/admin/p/kiosks/status']);
		await setEnabled('kiosks', false, null, s);
		expect(await kioskLock(openUrl, staffId)).toBeNull();
		expect(await kioskTarget('/p/kiosks/status')).toBeNull();
		// Its kiosks and choices are kept for when it is installed again.
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_kiosks_choices`, s))?.n)).toBe(2);
		await setEnabled('kiosks', true, null, s);
		await setEnabled('storefront', true, null, s);
		expect((await kioskLock(openUrl, staffId))!.also).toHaveLength(2);
	});

	it('a rental at the kiosk is the same booking and invoice as a website order, marked as from the kiosk', async () => {
		const { s, zone, page, act } = await setup('kiosks-rent', ['pricing', 'hours', 'storefront', 'kiosks']);
		setPluginSource(() => [...PLUGINS, testpay]);
		await setEnabled('testpay', true, null, s);
		const m = await gear(s);
		const from = nextWeekday(2, zone), to = plusDays(from, 2);
		const K = '/p/storefront/kiosk';
		const shop = (sub: string, url: string, action: string, fields: Record<string, string>) => act(storefront as typeof kiosks, sub, url, action, fields, '/p/kiosks/open?k=1');
		const load = async (url: string) => (await storefront.pages!.kiosk.load!(await page('storefront', url, '/p/kiosks/open?k=1'))) as Record<string, any>;
		expect((await load(K)).view).toBe('dates');
		const started = (await shop('kiosk', K, 'start', { from, to })) as { redirect: string };
		expect(started.redirect).toMatch(/^\/p\/storefront\/kiosk\?cart=[a-f0-9]{48}&step=gear$/);
		const tok = new URL(started.redirect, 'http://k').searchParams.get('cart')!;
		const at = (step: string) => `${K}?cart=${tok}&step=${step}`;
		const g = await load(at('gear'));
		expect(g.items[0]).toMatchObject({ free: 3, dayText: '$45.00 a day' });
		expect(await shop('kiosk', at('gear'), 'add', { target: `m${m}`, qty: '4', from, to })).toMatchObject({ ok: false, message: 'Only 3 of Cinema Camera are free for these dates.', errors: { qty: 'Enter 3 or fewer.' } });
		// After Add the page lands back on that card.
		expect(await shop('kiosk', at('gear'), 'add', { target: `m${m}`, qty: '2', from, to })).toEqual({ ok: true, redirect: `${at('gear')}&added=m${m}#item-m${m}` });
		expect(await load(`${at('gear')}&added=m${m}`)).toMatchObject({ addedKey: `m${m}`, count: 2 });
		const inv = await load(at('invoice'));
		expect(inv).toMatchObject({ view: 'invoice', canCheckout: true });
		const details = await load(at('details'));
		expect(details.terms).toBeNull();
		// Email is off on a fresh install: the details step doesn't promise the invoice by email.
		expect(details.emailed).toBe(false);
		// No certificate is taken on a shared screen: own insurance is shown at pick-up.
		expect(await shop('kiosk', at('details'), 'checkout', { name: 'Ada Park', email: 'nope', insurance: '' })).toMatchObject({ ok: false, errors: { email: expect.any(String), insurance: expect.any(String) } });
		const done = (await shop('kiosk', at('details'), 'checkout', { name: 'Ada Park', email: 'ada@example.com', phone: '555 010 0100', company: '', insurance: 'waiver' })) as { redirect: string };
		expect(done.redirect).toMatch(/^\/p\/storefront\/kiosk\?done=[a-f0-9]{48}$/);
		// A second press lands on the same order.
		expect(await shop('kiosk', at('details'), 'checkout', { name: 'Ada Park', email: 'ada@example.com', insurance: 'waiver' })).toEqual({ ok: true, redirect: done.redirect });
		const shown = await load(done.redirect);
		expect(shown).toMatchObject({ view: 'done', payPhone: null, order: { state: 'confirmed', money: { total: inv.priceWaiver.total, deposit: inv.priceWaiver.deposit } } });
		// Done ends that address: Back shows the start, never this customer's booking. Done goes to the start screen.
		expect(await shop('kiosk', done.redirect, 'over', { home: '/p/kiosks/open?k=1' })).toEqual({ ok: true, redirect: '/p/kiosks/open?k=1' });
		const back = await load(done.redirect);
		expect(back.view).toBe('dates');
		expect(JSON.stringify(back)).not.toContain('Ada');
		// A home that isn't one of this app's plugin pages is never followed.
		expect(await shop('kiosk', K, 'over', { home: 'https://example.com/x' })).toEqual({ ok: true, redirect: K });
		const order = await get<{ source: string; booking_id: number }>(sql`SELECT source, booking_id FROM p_storefront_orders ORDER BY id DESC LIMIT 1`, s);
		expect(order?.source).toBe('kiosk');
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))?.n)).toBe(1);
		const invoice = await get<{ total_cents: number; status: string }>(sql`SELECT total_cents, status FROM p_pricing_invoices WHERE booking_id = ${order!.booking_id}`, s);
		expect(invoice?.status).toBe('open');

		// The same gear and dates through the website price and invoice the same.
		const jar = new Map<string, string>();
		const pub = async (key: 'shop' | 'cart', rest = ''): Promise<PublicContext> => ({ db: pluginDb(s), core: coreFor(null, s), settings: await settingsFor('storefront', s), url: new URL(`http://shop.test/pub/storefront/${key}`), rest, now: new Date(), zone, terms: {}, program: 'Lumen Rentals', cookies: { get: (n) => jar.get(n) ?? null, set: (n, v) => void jar.set(n, v), delete: (n) => void jar.delete(n) } });
		const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
		// (A week later: the kiosk's order holds two of the three.)
		const wFrom = plusDays(from, 7), wTo = plusDays(to, 7);
		await storefront.public!.shop.actions!.add({ ...(await pub('shop')), form: form({ target: `m${m}`, qty: '1', from: wFrom, to: wTo }) });
		await storefront.public!.shop.actions!.add({ ...(await pub('shop')), form: form({ target: `m${m}`, qty: '1', from: wFrom, to: wTo }) });
		expect(await storefront.public!.cart.actions!.checkout({ ...(await pub('cart', 'checkout')), form: form({ name: 'Bo Lee', email: 'bo@example.com', insurance: 'waiver' }) })).toMatchObject({ ok: true });
		const web = await get<{ total_cents: number; source: string }>(sql`SELECT i.total_cents, o.source FROM p_storefront_orders o JOIN p_pricing_invoices i ON i.id = o.invoice_id ORDER BY o.id DESC LIMIT 1`, s);
		expect(web).toEqual({ total_cents: invoice!.total_cents, source: 'online' });
		// The audit log says it came from a kiosk, never who.
		const log = await get<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'storefront_order' ORDER BY id LIMIT 1`, s);
		expect(JSON.parse(log!.data)).toMatchObject({ source: 'kiosk' });
		expect(log!.data).not.toMatch(/ada|example/i);
		// Start over clears the list; a made-up cart leads back to the dates.
		const again = (await shop('kiosk', K, 'start', { from, to })) as { redirect: string };
		const t2 = new URL(again.redirect, 'http://k').searchParams.get('cart')!;
		expect(await shop('kiosk', `${K}?cart=${t2}`, 'over', {})).toEqual({ ok: true, redirect: K });
		expect(await load(`${K}?cart=${t2}&step=gear`)).toMatchObject({ view: 'dates', gone: true });
	});

	it('Rent gear waits off the start screen while no gear on the shop has a day rate, and the setup page says why', async () => {
		const { s, page, act } = await setup('kiosks-norates', ['pricing', 'storefront', 'kiosks']);
		const k = Number(String(((await act(kiosks, '', '/p/kiosks', 'add', { name: 'Door' })) as { redirect: string }).redirect).split('=')[1]);
		const setupUrl = `/p/kiosks/setup?k=${k}`, openUrl = `/p/kiosks/open?k=${k}`;
		const rent = async () => (await coreFor(null, s).kioskModes!()).find((o) => o.key === 'rent')!;
		expect((await rent()).blocked).toMatch(/Nothing is on the shop yet/);
		const m = await modelId('Tripod', 'Grip', s);
		await pluginDb(s).run(`INSERT INTO p_storefront_products (target, blurb, sort, created_at) VALUES (?, '', 0, ?)`, `m${m}`, new Date().toISOString());
		// On the shop is a field on the model now.
		await pluginDb(s).run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '1' FROM models WHERE id = ?`, m);
		expect((await rent()).blocked).toMatch(/No gear on the shop has a day rate yet/);
		await act(kiosks, 'setup', setupUrl, 'choices', { use_storefront__rent: 'yes', use_kiosks__status: 'yes' });
		const start = (await kiosks.pages!.open.load!(await page('kiosks', openUrl, null))) as Record<string, any>;
		expect(start.choices.map((c: { label: string }) => c.label)).toEqual(['Find my booking']);
		expect(start.preview.waiting.join(' ')).toMatch(/Rent gear: No gear on the shop has a day rate/);
		expect(JSON.stringify(await kiosks.pages!.setup.load!(await page('kiosks', setupUrl)))).toContain('Can’t show now: No gear on the shop has a day rate yet');
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '1250' FROM models WHERE id = ${m}`, s);
		expect((await rent()).blocked).toBeNull();
	});

	it('without Pricing the rental screen says so', async () => {
		const { page } = await setup('kiosks-closed', ['storefront', 'kiosks']);
		expect(((await storefront.pages!.kiosk.load!(await page('storefront', '/p/storefront/kiosk'))) as Record<string, any>).view).toBe('closed');
	});

	it('Find my booking answers the same for a wrong number or a wrong email, and slows guessing', async () => {
		const { s, zone, staffId } = await setup('kiosks-find', ['kiosks']);
		const core = coreFor(staffId, s);
		const who = (await core.findOrCreateBorrower({ name: 'Ada Park', email: 'ada@example.com' })) as { id: number };
		const from = new Date(Date.now() + 3 * 86_400_000), to = new Date(Date.now() + 5 * 86_400_000);
		const b = await core.createBooking({ borrowerId: who.id, pickupAt: from, returnAt: to });
		expect(b).toMatchObject({ ok: true });
		const id = (b as { id: number }).id;
		const ctx = { db: pluginDb(s), core, zone, staffId: staffId + 1000 };
		const wrongNumber = await findBooking(ctx, id + 50, 'ada@example.com');
		const wrongEmail = await findBooking(ctx, id, 'bo@example.com');
		expect(wrongNumber).toEqual(wrongEmail);
		expect(wrongNumber.ok).toBe(false);
		const right = await findBooking(ctx, id, ' ADA@example.com ');
		expect(right.ok).toBe(true);
		expect(right.message).toMatch(new RegExp(`^Booking ${id} is booked`));
		// A fresh install has email off: the page promises no confirmation email, and the answer no emailed invoice.
		expect(await core.emailReady()).toBe(false);
		const status = JSON.stringify(await kiosks.pages!.status.load!({ db: pluginDb(s), core, zone, staffId } as unknown as PageContext));
		expect(status).toContain('Shown when you booked, and on your receipt.');
		expect(status).not.toMatch(/email or receipt/);
		expect(right.message).not.toMatch(/emailed/);
		const t = Date.now();
		for (let i = 0; i < 8; i++) await findBooking({ ...ctx, staffId: staffId + 2000 }, 999999, 'x@example.com', t);
		expect((await findBooking({ ...ctx, staffId: staffId + 2000 }, id, 'ada@example.com', t)).message).toMatch(/too many times/);
	});
});

describe('the plugin API and docs/plugins.md', () => {
	it('every member of Plugin, its hooks, PluginPage and CoreApi is named in the docs', () => {
		const api = readFileSync('src/lib/plugin-api.ts', 'utf8');
		const docs = readFileSync('docs/plugins.md', 'utf8');
		const body = (name: string) => {
			const i = api.indexOf(`export interface ${name} {`);
			let depth = 0;
			for (let k = api.indexOf('{', i); k < api.length; k++) {
				if (api[k] === '{') depth++;
				else if (api[k] === '}' && --depth === 0) return api.slice(api.indexOf('{', i) + 1, k);
			}
			return '';
		};
		const members = (b: string, tabs: string) => [...b.matchAll(new RegExp(`^${tabs}([a-zA-Z]+)\\??[(:<]`, 'gm'))].map((x) => x[1]);
		const plugin = body('Plugin');
		const names = [...members(plugin, '\t'), ...members(plugin.slice(plugin.indexOf('hooks?: {')), '\t\t'), ...members(body('PluginPage'), '\t'), ...members(body('CoreApi'), '\t')];
		expect(names.length).toBeGreaterThan(60);
		expect(names.filter((n) => !docs.includes(n))).toEqual([]);
		expect(names).toContain('kioskModes');
		expect(names).toContain('kioskPaths');
	});
});

describe('kiosk pages as drawn', () => {
	it('share one top row, let the app answer “how many”, and keep staff names off the unlock page', () => {
		const rent = readFileSync('src/plugins/storefront/Kiosk.svelte', 'utf8');
		const plugin = readFileSync('src/routes/admin/p/[plugin]/[[sub]]/+page.svelte', 'utf8');
		// The rent flow and every other kiosk page (start screen, Find my booking, a check-in) draw the same top row.
		expect(rent).toContain('<KioskTop name={d.shop.name}>');
		expect(plugin).toContain('<KioskTop name={data.program.name}>');
		expect(plugin).not.toContain('class="kiosk-home"');
		// Too many asked for: the form posts and the page answers (no browser bubble from max=).
		for (const f of ['kiosk-views/Gear', 'views/AddToCart']) expect(readFileSync(`src/plugins/storefront/${f}.svelte`, 'utf8'), f).toMatch(/class="add" novalidate/);
		// The public unlock page asks for "your password", never a named person's, and keeps the cookie advice for staff.
		const unlock = readFileSync('src/routes/admin/kiosk/+page.svelte', 'utf8') + readFileSync('src/routes/admin/kiosk/+page.server.ts', 'utf8');
		expect(unlock).toContain('Staff: type your password to unlock it.');
		expect(unlock).not.toMatch(/staff!?\??\.name|cookies signs/);
	});
});
