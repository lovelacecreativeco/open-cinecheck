import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { pluginDb, recordParts, setEnabled, setPluginSource, settingsFor, sitemapEntries, indexablePaths } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { fieldViews, setField } from '../../src/lib/server/record-fields';
import { readSettings } from '../../src/lib/server/settings';
import { checkBorrowerInput } from '../../src/lib/server/borrowers';
import { cleanHead, jsonForHtml, robotsTxt, sitemapXml } from '../../src/lib/seo';
import { pricing } from '../../src/plugins/pricing/index';
import { hours } from '../../src/plugins/hours/index';
import { insurance } from '../../src/plugins/insurance/index';
import { storefront, products, kioskOrderOpen, closeKioskOrder, KIOSK_DONE_MINUTES } from '../../src/plugins/storefront/index';
import { localBusinessLd, openingHours, photoProblem, productLd, productRest, readDates, readProductRest, shownFree, sniffImage, slugify } from '../../src/plugins/storefront/shop';
import type { Plugin, PublicContext } from '../../src/lib/plugin-api';
import { answered } from '../../src/lib/api-kit';
import { freshWhere } from '../fresh-db';
import { pdfText } from '../helpers/pdf-text';
import { testpay } from '../pretend-pay';

describe('SEO head, sitemap and robots', () => {
	it('structured data can never close its script block', () => {
		const out = jsonForHtml({ name: '</script><script>alert(1)</script>', note: '<!-- & \u2028 \u2029' });
		expect(out).not.toMatch(/<|>|&|\u2028|\u2029/);
		expect(JSON.parse(out)).toEqual({ name: '</script><script>alert(1)</script>', note: '<!-- & \u2028 \u2029' });
		const h = cleanHead({ title: 'Cam\nera', canonical: '/pub/storefront/shop', image: '/pub/storefront/files/photo/1-aa.jpg', jsonLd: [{ a: '</script>' }] }, { plugin: 'storefront', origin: 'https://rent.example.com/', fallbackTitle: 'x' });
		expect(h.title).toBe('Cam era');
		expect(h.canonical).toBe('https://rent.example.com/pub/storefront/shop');
		expect(h.image).toBe('https://rent.example.com/pub/storefront/files/photo/1-aa.jpg');
		expect(h.jsonLd[0]).toBe('<script type="application/ld+json">{"a":"\\u003c/script\\u003e"}</script>');
	});
	it('links outside the plugin’s own addresses, and any without an origin, are dropped', () => {
		const o = { plugin: 'storefront', origin: 'https://rent.example.com', fallbackTitle: 'Shop' };
		for (const bad of ['/pub/other/x', 'https://evil.example/pub/storefront/', '//evil.example/pub/storefront/', '/pub/storefront/../../signin', '/pub/storefront/x?y=1', '/pub/storefront/"x'])
			expect(cleanHead({ canonical: bad }, o).canonical).toBeNull();
		expect(cleanHead({ canonical: '/pub/storefront/shop' }, { ...o, origin: '' }).canonical).toBeNull();
		expect(cleanHead({ image: '/pub/storefront/shop' }, o).image).toBeNull();
		expect(cleanHead(null, o).title).toBe('Shop');
		expect(cleanHead({ jsonLd: Array.from({ length: 30 }, () => ({})) }, o).jsonLd).toHaveLength(20);
	});
	it('a sitemap escapes and dedupes; robots allows only indexable pages', () => {
		const xml = sitemapXml('https://rent.example.com/', [{ path: '/pub/storefront/shop' }, { path: '/pub/storefront/shop' }, { path: '/pub/storefront/shop/gear/m1-a&b', lastmod: '2026-12-01' }]);
		expect(xml.match(/<url>/g)).toHaveLength(2);
		expect(xml).toContain('<loc>https://rent.example.com/pub/storefront/shop/gear/m1-a&amp;b</loc><lastmod>2026-12-01</lastmod>');
		expect(robotsTxt('https://rent.example.com', ['/pub/storefront/shop'], true)).toBe('User-agent: *\nAllow: /pub/storefront/shop\nDisallow: /\n\nSitemap: https://rent.example.com/sitemap.xml\n');
		expect(robotsTxt('', [], false)).toBe('User-agent: *\nDisallow: /\n');
	});
});

describe('the shop’s pure parts', () => {
	const rule = { maxDays: 30, sameDay: true };
	it('dates: real, not past, return after pick-up, within the limit', () => {
		expect(readDates('', '', '2027-03-01', rule)).toBeNull();
		expect(readDates('2027-03-02', '2027-03-04', '2027-03-01', rule)).toEqual({ ok: true, dates: { from: '2027-03-02', to: '2027-03-04' } });
		expect(readDates('2027-02-30', '2027-03-04', '2027-03-01', rule)).toMatchObject({ ok: false, errors: { from: expect.stringMatching(/calendar/) } });
		expect(readDates('2027-02-27', '2027-03-04', '2027-03-01', rule)).toMatchObject({ ok: false, errors: { from: expect.stringMatching(/passed/) } });
		expect(readDates('2027-03-04', '2027-03-02', '2027-03-01', rule)).toMatchObject({ ok: false, errors: { to: expect.stringMatching(/before the pick-up/) } });
		expect(readDates('2027-03-04', '2027-03-04', '2027-03-01', { maxDays: 30, sameDay: false })).toMatchObject({ ok: false });
		expect(readDates('9999-12-30', '9999-12-31', '2027-03-01', rule)).toMatchObject({ ok: false, errors: { from: expect.stringMatching(/two years/) } });
		expect(readDates('2029-03-01', '2029-03-02', '2027-03-01', rule)).toMatchObject({ ok: true });
		expect(readDates('2029-03-02', '2029-03-03', '2027-03-01', rule)).toMatchObject({ ok: false, errors: { from: expect.stringMatching(/two years/) } });
		expect(readDates('2028-12-23', '2028-12-24', '2026-12-24', rule)).toMatchObject({ ok: true });
		expect(readDates('2027-03-02', '2027-05-02', '2027-03-01', rule)).toMatchObject({ ok: false, errors: { to: expect.stringMatching(/at most 30 days/) } });
		expect(readDates('2027-03-02', '', '2027-03-01', rule)).toMatchObject({ ok: false, errors: { to: expect.any(String) } });
	});
	it('what is shown free never exceeds what the core says', () => {
		for (const [a, c] of [[0, 0], [3, 0], [3, 1], [3, 5], [250, 0], [-2, 0], [NaN, 0], [2.7, 0]])
			expect(shownFree(a, c)).toBeLessThanOrEqual(Math.max(0, Number.isFinite(a) ? Math.floor(a) : 0));
		expect(shownFree(5, 2)).toBe(3);
		expect(shownFree(500)).toBe(99);
	});
	it('product addresses', () => {
		expect(slugify('Cinéma Camera Kit (4K)')).toBe('cinema-camera-kit-4k');
		expect(productRest({ kind: 'm', id: 12 }, 'Cinema Camera')).toBe('m12-cinema-camera');
		expect(readProductRest('gear/m12-cinema-camera')).toEqual({ kind: 'm', id: 12 });
		expect(readProductRest('m12-cinema-camera')).toEqual({ kind: 'm', id: 12 });
		expect(readProductRest('packages/p4-interview-kit')).toEqual({ kind: 'p', id: 4 });
		expect(productRest({ kind: 'p', id: 4 }, 'Interview kit')).toBe('packages/p4-interview-kit');
		expect(readProductRest('gear/k3')).toEqual({ kind: 'k', id: 3 });
		expect(readProductRest('gear/x3')).toBeNull();
		expect(readProductRest('gear/m12/..')).toBeNull();
	});
	it('pictures: type from the bytes, size capped', () => {
		const png = new Uint8Array(24); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); new DataView(png.buffer).setUint32(16, 800); new DataView(png.buffer).setUint32(20, 600);
		expect(sniffImage(png)).toEqual({ type: 'image/png', ext: 'png', w: 800, h: 600 });
		const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x01, 0x2c, 0x01, 0x90, 3, 0, 0, 0]);
		expect(sniffImage(jpg)).toMatchObject({ type: 'image/jpeg', w: 400, h: 300 });
		expect(photoProblem(new TextEncoder().encode('<svg onload=alert(1)>'))).toMatch(/JPEG, PNG or WebP/);
		expect(photoProblem(new Uint8Array(3 * 1024 * 1024))).toMatch(/over 2 MB/);
		expect(photoProblem(png)).toBeNull();
	});
	it('LocalBusiness and Product data', () => {
		expect(openingHours({ 1: { opens: '09:00', closes: '17:00' }, 2: { opens: '09:00', closes: '17:00' }, 6: { opens: '10:00', closes: '14:00' } })).toEqual([
			{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['https://schema.org/Monday', 'https://schema.org/Tuesday'], opens: '09:00', closes: '17:00' },
			{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['https://schema.org/Saturday'], opens: '10:00', closes: '14:00' }
		]);
		const lb = localBusinessLd({ name: 'Harbor', street: '1 Pier Rd', city: 'Bayview', region: 'CA', postal: '90000', country: 'US', phone: '555 010 0100', lat: 33.1, lng: -118.2 }, { company: 'Lumen Rentals', url: 'https://x/l', week: { 1: { opens: '09:00', closes: '17:00' } } });
		expect(lb).toMatchObject({ '@type': 'LocalBusiness', name: 'Lumen Rentals, Harbor', telephone: '555 010 0100', geo: { latitude: 33.1, longitude: -118.2 }, address: { postalCode: '90000' } });
		expect(productLd({ name: 'Cam', description: '', url: 'u', sku: 'm1', brand: 'B', dayCents: 4500, currency: 'USD', available: true })).toMatchObject({ offers: { price: '45.00', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } });
		expect(productLd({ name: 'Cam', description: '', url: 'u', sku: 'm1', brand: 'B', dayCents: null, currency: 'USD', available: null })).not.toHaveProperty('offers');
	});
});

describe('core.findOrCreateBorrower and core.use', () => {
	it('checks what comes in, finds the same email again and never changes who is on file', async () => {
		expect(checkBorrowerInput({ name: '', email: 'a@b.co' })).toMatchObject({ ok: false, field: 'name' });
		expect(checkBorrowerInput({ name: 'A', email: 'nope' })).toMatchObject({ ok: false, field: 'email' });
		expect(checkBorrowerInput({ name: 'A', email: 'a@b.co', phone: 'call me' })).toMatchObject({ ok: false, field: 'phone' });
		expect(checkBorrowerInput({ name: 'A', email: 'a@b.co', group: 'x'.repeat(81) })).toMatchObject({ ok: false, field: 'group' });
		expect(checkBorrowerInput({ name: ' Ada\u0000 Park ', email: 'ADA@Example.com', phone: '+1 (555) 010-0199' })).toEqual({ ok: true, values: { name: 'Ada Park', email: 'ada@example.com', phone: '+1 (555) 010-0199', group: '' } });
		const s = await openStore(await freshWhere('shop-borrower'));
		const core = coreFor(null, s);
		const a = await core.findOrCreateBorrower({ name: 'Ada Park', email: 'ada@example.com' });
		expect(a).toMatchObject({ ok: true, created: true });
		const b = await core.findOrCreateBorrower({ name: 'Someone Else', email: 'ADA@example.com', phone: '555 010 0100' });
		expect(b).toEqual({ ok: true, id: (a as { id: number }).id, created: false });
		expect(await get(sql`SELECT name, phone FROM borrowers WHERE id = ${(a as { id: number }).id}`, s)).toEqual({ name: 'Ada Park', phone: '' });
		const audit = await get<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'borrower_created' ORDER BY id DESC LIMIT 1`, s);
		expect(audit?.data ?? '').not.toMatch(/ada|park/i);
	});
	it('use: null when the provider is off or has no such service; its answer when on', async () => {
		const s = await openStore(await freshWhere('shop-use'));
		const provider: Plugin = { id: 'prov', name: 'Prov', description: '', version: 1, migrations: [], settings: [{ key: 'x', label: 'X', type: 'number', default: 7 }], provides: { twice: (ctx, a) => Number((a as { n: number }).n) * 2 + Number(ctx.settings.x) } };
		setPluginSource(() => [provider]);
		const core = coreFor(null, s);
		expect(await core.use('prov', 'twice', { n: 2 })).toBeNull();
		await setEnabled('prov', true, null, s);
		expect(await core.use('prov', 'twice', { n: 2 })).toBe(11);
		expect(await core.use('prov', 'thrice', { n: 2 })).toBeNull();
		expect(await core.use('prov', 'toString', {})).toBeNull();
		expect(await core.use('missing', 'twice', {})).toBeNull();
		await setEnabled('prov', false, null, s);
		expect(await core.use('prov', 'twice', { n: 2 })).toBeNull();
	});
});

// ---- The whole shop, against a fresh database: Pricing, Hours and the Storefront on. ----
function nextWeekday(wd: number, zone: string, after = 2): string {
	const d = new Date(Date.now() + after * 86_400_000);
	for (let i = 0; i < 8; i++) {
		const t = new Date(d.getTime() + i * 86_400_000);
		const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(t);
		if (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(day) + 1 === wd) return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(t);
	}
	throw new Error('no day');
}
const plusDays = (day: string, n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

async function setup(name: string, settings: Record<string, string> = {}) {
	const s = await openStore(await freshWhere(name));
	setPluginSource(() => [pricing, hours, insurance, storefront, testpay]);
	for (const id of ['pricing', 'hours', 'storefront', 'testpay']) await setEnabled(id, true, null, s);
	if (Object.keys(settings).length) {
		const { saveSettings } = await import('../../src/lib/server/plugins');
		const f = new FormData();
		const now = await settingsFor('storefront', s);
		for (const [k, v] of Object.entries({ ...now, ...settings })) if (typeof v !== 'boolean' || v) f.set(k, String(v === true ? 'yes' : v));
		await saveSettings('storefront', f, null, s);
	}
	const m = await modelId('Cinema Camera', 'Cameras', s);
	await addItems(m, 3, [], null, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '4500' FROM models WHERE id = ${m}`, s);
	await pluginDb(s).run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'shop_description', 'model', id, created_at, 'A camera.' FROM models WHERE id = ?`, m);
	// What is on the shop, and its words there, are fields on the model.
	await pluginDb(s).run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '1' FROM models WHERE id = ?`, m);
	const zone = (await readSettings(s)).timeZone;
	const jar = new Map<string, string>();
	const ctx = async (key: 'shop' | 'cart' | 'order', rest = '', q = ''): Promise<PublicContext> => ({
		db: pluginDb(s), core: coreFor(null, s), settings: await settingsFor('storefront', s), url: new URL(`http://shop.test/pub/storefront/${key}${rest ? '/' + rest : ''}${q}`), rest, now: new Date(), zone, terms: {}, program: 'Lumen Rentals',
		cookies: { get: (n) => jar.get(n) ?? null, set: (n, v) => void jar.set(n, v), delete: (n) => void jar.delete(n) }
	});
	const act = async (key: 'shop' | 'cart', name: string, fields: Record<string, string>, rest = '') => {
		const form = new FormData();
		for (const [k, v] of Object.entries(fields)) form.set(k, v);
		return storefront.public![key].actions![name]({ ...(await ctx(key, rest)), form });
	};
	return { s, m, zone, ctx, act, jar };
}

describe('the Storefront, start to finish', () => {
	it('shows no more free than the core, prices the cart as the invoice comes out, and books', async () => {
		const { s, m, zone, ctx, act } = await setup('shop-flow');
		const from = nextWeekday(2, zone), to = plusDays(from, 2);
		const home = (await storefront.public!.shop.load(await ctx('shop', '', `?from=${from}&to=${to}`))) as Record<string, any>;
		const avail = await coreFor(null, s).available({ modelId: m, from: new Date(Date.now() + 86_400_000 * 30), to: new Date(Date.now() + 86_400_000 * 31) });
		expect(home.items[0].free).toBeLessThanOrEqual(avail);
		expect(home.items[0]).toMatchObject({ free: 3, dayText: '$45.00 a day' });
		expect(home.head.canonical).toBe('/gear');
		// Asking for more than is free gets the app's own words, naming the gear (the form doesn't let the browser answer).
		expect(await act('shop', 'add', { target: `m${m}`, qty: '4', from, to })).toMatchObject({ ok: false, message: 'Only 3 of Cinema Camera are free for these dates.', errors: { qty: 'Enter 3 or fewer.' } });
		expect(await act('shop', 'add', { target: `m${m}`, qty: '2', from, to })).toMatchObject({ ok: true, redirect: `/cart?added=m${m}` });
		expect(await act('shop', 'add', { target: `m${m}`, qty: '3', from, to })).toMatchObject({ ok: false, message: 'Only 1 more Cinema Camera is free for these dates (you have 2 already).', errors: { qty: 'Enter 1 or fewer.' } });
		const again = (await storefront.public!.shop.load(await ctx('shop', '', `?from=${from}&to=${to}`))) as Record<string, any>;
		expect(again.items[0]).toMatchObject({ free: 1, inCart: 2 });
		const cart = (await storefront.public!.cart.load(await ctx('cart'))) as Record<string, any>;
		expect(cart.canCheckout).toBe(true);
		// Price for the waiver choice, then book with it: the invoice's total is the cart's.
		const priced = await coreFor(null, s).use<any>('pricing', 'priceCart', { lines: [{ modelId: m, qty: 2 }], pickupAt: new Date(`${from}T18:00:00Z`).toISOString(), returnAt: new Date(`${to}T23:00:00Z`).toISOString(), waiverBp: 1000, depositBp: 2500 });
		expect(priced.rentalCents).toBe(2 * 4500 * priced.days);
		expect(priced.waiverCents).toBe(Math.round(priced.rentalCents / 10));
		const done = await act('cart', 'checkout', { name: 'Ada Park', email: 'ada@example.com', phone: '', company: 'Tide Films', insurance: 'waiver' }, 'checkout');
		expect(done).toMatchObject({ ok: true, redirect: expect.stringMatching(/^\/pub\/storefront\/order\/[a-f0-9]{48}$/) });
		const tok = String((done as { redirect: string }).redirect).split('/').pop()!;
		const order = (await storefront.public!.order.load(await ctx('order', tok))) as Record<string, any>;
		expect(order.state).toBe('confirmed');
		// The same order on paper, for who has its address; a made-up address makes none.
		const paper = (await storefront.publicFiles!.order(await ctx('order', tok))) as { filename: string; body: Uint8Array };
		expect(paper.filename).toMatch(/^booking-\d+\.pdf$/);
		const words = (await pdfText(paper.body)).flat().join(' ').replace(/\s+/g, ' ');
		for (const w of ['Booking', 'Cinema Camera', order.money.total, order.money.deposit, order.pickup]) expect(words, w).toContain(w);
		expect(await storefront.publicFiles!.order(await ctx('order', 'f'.repeat(48)))).toHaveProperty('missing');
		const waiverCart = cart.priceWaiver;
		expect(order.money.total).toBe(waiverCart.total);
		expect(order.money.deposit).toBe(waiverCart.deposit);
		expect(order.pay.href).toMatch(/^\/pub\/pricing\/invoice\/[a-f0-9]+$/);
		const inv = await get<{ total_cents: number; deposit_cents: number; status: string }>(sql`SELECT total_cents, deposit_cents, status FROM p_pricing_invoices ORDER BY id DESC LIMIT 1`, s);
		expect(inv?.status).toBe('open');
		const b = await get<{ status: string; group_name: string }>(sql`SELECT b.status, br.group_name FROM bookings b JOIN borrowers br ON br.id = b.borrower_id ORDER BY b.id DESC LIMIT 1`, s);
		expect(b).toEqual({ status: 'reserved', group_name: 'Tide Films' });
		// The audit log says an order was made, never who.
		const log = await get<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'storefront_order'`, s);
		expect(log?.data ?? '').not.toMatch(/ada|tide|example/i);
		// A made-up order address leads nowhere.
		expect(await storefront.public!.order.load(await ctx('order', 'f'.repeat(48)))).toHaveProperty('missing');		// A website order never shows on a kiosk's done screen; a kiosk order shows there only until Done or a quiet
		// while, and its emailed page stays.
		expect(await kioskOrderOpen(pluginDb(s), tok, new Date())).toBe(false);
		await pluginDb(s).run(`UPDATE p_storefront_orders SET source = 'kiosk' WHERE token_hash IS NOT NULL`);
		expect(await kioskOrderOpen(pluginDb(s), tok, new Date())).toBe(true);
		expect(await kioskOrderOpen(pluginDb(s), tok, new Date(Date.now() + (KIOSK_DONE_MINUTES + 1) * 60_000))).toBe(false);
		await closeKioskOrder(pluginDb(s), tok, new Date());
		expect(await kioskOrderOpen(pluginDb(s), tok, new Date())).toBe(false);
		expect(((await storefront.public!.order.load(await ctx('order', tok))) as Record<string, any>).state).toBe('confirmed');
	});
	it('three presses of Book now at once make one booking, and every press lands on that order', async () => {
		const { s, m, zone, act } = await setup('shop-presses');
		const from = nextWeekday(2, zone), to = plusDays(from, 2);
		expect(await act('shop', 'add', { target: `m${m}`, qty: '1', from, to })).toMatchObject({ ok: true });
		const fields = { name: 'Ada Park', email: 'ada@example.com', phone: '', company: '', insurance: 'waiver' };
		const r = await Promise.all([1, 2, 3].map(() => act('cart', 'checkout', fields, 'checkout')));
		const where = new Set(r.map((x) => (x as { redirect?: string }).redirect));
		expect(r.every((x) => (x as { ok: boolean }).ok)).toBe(true);
		expect(where.size).toBe(1);
		expect(await get(sql`SELECT count(*) AS n FROM bookings`, s)).toEqual({ n: 1 });
	});
	it('a second press that looks after the first one booked lands on that order, with no link and no second booking', async () => {
		const { s, m, zone, ctx, act } = await setup('shop-late-press');
		const from = nextWeekday(2, zone), to = plusDays(from, 2);
		await act('shop', 'add', { target: `m${m}`, qty: '2', from, to });
		const fields = { name: 'Ada Park', email: 'ada@example.com', phone: '', company: '', insurance: 'waiver' };
		const form = new FormData();
		for (const [k, v] of Object.entries(fields)) form.set(k, v);
		// The first press runs whole just before the second looks for the address: on file by then, the gear booked, the cart gone.
		let first: unknown;
		const db = pluginDb(s), slow = { ...(await ctx('cart', 'checkout')), form, db: { ...db, get: async (q: string, ...a: never[]) => {
			if (!first && q.includes('WHERE lower(email)')) first = await act('cart', 'checkout', fields, 'checkout');
			return db.get(q, ...a);
		} } } as PublicContext & { form: FormData };
		const second = await storefront.public!.cart.actions!.checkout(slow);
		expect(first).toMatchObject({ ok: true, redirect: expect.stringContaining('/order/') });
		expect(second).toEqual(first);
		expect(await get(sql`SELECT (SELECT count(*) FROM bookings) AS booked, (SELECT count(*) FROM p_storefront_held) AS held`, s)).toEqual({ booked: 1, held: 0 });
	});
	it('with no email set up, an order from a customer on file waits for staff with nothing booked, and they book it or turn it down', async () => {
		const { s, m, zone, act } = await setup('shop-away');
		const from = nextWeekday(2, zone), to = plusDays(from, 2);
		const fields = { name: 'Zoë O’Hara', email: 'zoe@example.com', phone: '', company: '', insurance: 'waiver' };
		await act('shop', 'add', { target: `m${m}`, qty: '1', from, to });
		expect(await act('cart', 'checkout', fields, 'checkout')).toMatchObject({ ok: true });
		const staff = async () => ({ db: pluginDb(s), core: coreFor(null, s), settings: await settingsFor('storefront', s), url: new URL('http://x/p/storefront'), staffId: 1, staffRole: 'admin' as const, terms: {}, zone, now: new Date() });
		const press = async (action: string, id: number) => { const form = new FormData(); form.set('id', String(id)); return storefront.pages![''].actions![action]({ ...(await staff()), form }); };
		for (let i = 0; i < 2; i++) {
			await act('shop', 'add', { target: `m${m}`, qty: '1', from, to });
			expect(await act('cart', 'checkout', fields, 'checkout')).toEqual({ ok: true, redirect: '/pub/storefront/confirm/asked' });
		}
		expect(await get(sql`SELECT count(*) AS n FROM bookings`, s)).toEqual({ n: 1 });
		const page = JSON.stringify(await storefront.pages![''].load!(await staff()));
		expect(page).toContain('Requests: nothing is booked yet');
		expect(page).toContain('zoe@example.com');
		expect(JSON.stringify(await get(sql`SELECT data, entity FROM audit_log WHERE action = 'storefront_asked'`, s))).not.toMatch(/zoe|O’Hara/i);
		const held = await pluginDb(s).all<{ id: number }>(`SELECT id FROM p_storefront_held ORDER BY id`);
		expect(await press('accept', held[0].id)).toMatchObject({ ok: true, message: expect.stringMatching(/^Booked: number 2\. No email went out/) });
		expect(await press('accept', held[0].id)).toMatchObject({ ok: false, message: 'That request was already decided.' });
		expect(await press('refuse', held[1].id)).toMatchObject({ ok: true });
		expect(await get(sql`SELECT count(*) AS n FROM bookings`, s)).toEqual({ n: 2 });
		// Staff said yes themselves: it waits for no deposit. What they typed is gone from the request.
		expect(await pluginDb(s).get(`SELECT pay_by, status FROM p_storefront_orders ORDER BY id DESC LIMIT 1`)).toEqual({ pay_by: null, status: 'confirmed' });
		expect(await pluginDb(s).all(`SELECT name, email FROM p_storefront_held`)).toEqual([{ name: '', email: '' }]);
	});
	it('a refusal from opening hours is said in its own words, and nothing is booked', async () => {
		const { s, m, zone, ctx, act } = await setup('shop-hours');
		const from = nextWeekday(3, zone), to = plusDays(from, 1), fri = plusDays(from, 2), sat = plusDays(from, 3), sun = plusDays(from, 4);
		const list = async (key: 'shop' | 'cart', a = '', z = '') => (await storefront.public![key].load(await ctx(key, '', a ? `?from=${a}&to=${z}` : ''))) as Record<string, any>;
		// Closed at the weekend: said at the dates, with the next day to use, and nothing is offered for them.
		const shut = await list('shop', sat, sun);
		expect(shut.chosen).toBeNull();
		expect(shut.dateErrors.from).toMatch(/^We’re closed on Saturdays, so the pick-up can’t be then\. The next day you can pick up is Mon, /);
		expect(shut.dateErrors.to).toMatch(/^We’re closed on Sundays, so the return can’t be then\. Use Mon, .+, or an earlier day\.$/);
		expect(shut.items[0].free).toBeNull();
		expect((await list('shop', fri, sat)).dateErrors).toEqual({ to: expect.stringMatching(/closed on Saturdays/) });
		expect(await act('shop', 'add', { target: `m${m}`, qty: '1', from: fri, to: sun })).toMatchObject({ ok: false, errors: { to: expect.stringMatching(/closed on Sundays/) } });
		expect(await act('shop', 'add', { target: `m${m}`, qty: '1', from, to })).toMatchObject({ ok: true });
		expect(await act('cart', 'dates', { from: sat, to: sun })).toMatchObject({ ok: false, errors: { from: expect.stringMatching(/closed on Saturdays/) } });
		// A day closed after it was chosen: the cart says so and can't be checked out. The closure's name is for staff.
		await pluginDb(s).run(`INSERT INTO p_hours_closures (date, from_time, to_time, name, created_at) VALUES (?, NULL, NULL, 'Burst pipe', ?)`, from, new Date().toISOString());
		const cart = await list('cart');
		expect(cart).toMatchObject({ canCheckout: false, chosen: null });
		expect(cart.dateErrors.from).toMatch(/^The pick-up is when we’re closed\. It is closed all that day\. The next day you can pick up is Thu, /);
		const r = await act('cart', 'checkout', { name: 'Bo Lee', email: 'bo@example.com', insurance: 'waiver' }, 'checkout');
		expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/^The pick-up is when we’re closed\..+Go back to your cart to choose other dates\.$/) });
		expect(await get(sql`SELECT count(*) AS n FROM bookings`, s)).toEqual({ n: 0 });
		expect(await get(sql`SELECT count(*) AS n FROM borrowers`, s)).toEqual({ n: 0 });
	});
	it('an app reads the shop: packages and gear with prices, and how many are free, by the page’s rules', async () => {
		const { s, m, zone } = await setup('shop-api');
		const from = nextWeekday(2, zone), to = plusDays(from, 2);
		const call = async (q: string) => {
			const settings = await settingsFor('storefront', s);
			return answered(() => storefront.apiRoutes![0].run({ db: pluginDb(s), core: coreFor(null, s), settings, now: new Date(), staffId: null, zone, program: 'Lumen Rentals', origin: 'https://rent.example.com' }, { id: null, query: new URLSearchParams(q), body: '', may: () => true, by: {} })) as Promise<{ status: number; json: any }>;
		};
		const plain = await call('');
		expect(plain.json).toMatchObject({ next_after: null, data: [{ key: `m${m}`, kind: 'gear', model_id: m, package_id: null, name: 'Cinema Camera', words: 'A camera.', day_cents: 4500, currency: 'USD', free: null, includes: [], url: expect.stringMatching(/^https:\/\/rent\.example\.com\/gear\/m/) }] });
		expect((await call(`from=${from}&to=${to}`)).json.data[0].free).toBe(3);
		expect((await call('kind=package')).json.data).toEqual([]);
		expect((await call('after=1')).json).toEqual({ data: [], next_after: null });
		expect(await call(`from=${plusDays(from, 4)}&to=${plusDays(from, 6)}`)).toMatchObject({ status: 400, json: { error: { field: 'from', message: expect.stringMatching(/closed on Saturdays/) } } });
	});
	it('own certificate: refused in words without the Insurance plugin; the honeypot stops robots', async () => {
		const { m, zone, act } = await setup('shop-cert');
		const from = nextWeekday(2, zone), to = plusDays(from, 1);
		await act('shop', 'add', { target: `m${m}`, qty: '1', from, to });
		expect(await act('cart', 'checkout', { name: 'Cy', email: 'cy@example.com', insurance: 'own' }, 'checkout')).toMatchObject({ ok: false, errors: { insurance: expect.stringMatching(/can’t take a certificate online/) } });
		expect(await act('cart', 'checkout', { name: 'Cy', email: 'nope', insurance: '' }, 'checkout')).toMatchObject({ ok: false, errors: { email: expect.any(String), insurance: expect.any(String) } });
		expect(await act('cart', 'checkout', { name: 'Cy', email: 'cy@example.com', insurance: 'waiver', website: 'http://spam' }, 'checkout')).toMatchObject({ ok: false });
	});
	it('with nothing on the shop it isn’t public: no page, no cart, no sitemap; an order already made still opens', async () => {
		const { s, m, zone, ctx, act } = await setup('shop-empty', { about: 'We rent cameras.' });
		const from = nextWeekday(2, zone), to = plusDays(from, 1);
		const core = () => coreFor(null, s).use('storefront', 'open');
		expect(await core()).toEqual({ open: true });
		await act('shop', 'add', { target: `m${m}`, qty: '1', from, to });
		const done = (await act('cart', 'checkout', { name: 'Ada Park', email: 'ada@example.com', insurance: 'waiver' }, 'checkout')) as { redirect: string };
		const tok = done.redirect.split('/').pop()!;
		await act('shop', 'add', { target: `m${m}`, qty: '1', from, to });
		await run(sql`UPDATE record_fields SET value = '0' WHERE plugin = 'storefront' AND field = 'online'`, s);
		expect(await core()).toEqual({ open: false });
		const closed = { missing: 'This shop isn’t open yet.' };
		for (const rest of ['', 'about', 'locations', `gear/m${m}-cinema-camera`]) expect(await storefront.public!.shop.load(await ctx('shop', rest)), rest).toEqual(closed);
		for (const rest of ['', 'checkout', 'portal/abc']) expect(await storefront.public!.cart.load(await ctx('cart', rest)), rest).toEqual(closed);
		const no = { ok: false, message: closed.missing };
		expect(await act('shop', 'add', { target: `m${m}`, qty: '1', from, to })).toEqual(no);
		for (const [name, fields] of [['dates', { from, to }], ['update', { target: `m${m}`, qty: '1' }], ['checkout', { name: 'Ada Park', email: 'bo@example.com', insurance: 'waiver' }]] as const) expect(await act('cart', name, fields as Record<string, string>), name).toEqual(no);
		const entries = await sitemapEntries(async (_p, settings) => ({ db: pluginDb(s), core: coreFor(null, s), settings, url: new URL('http://x/'), rest: '', now: new Date(), zone: 'UTC', terms: {}, program: 'P' }), s);
		expect(entries).toEqual([]);
		// The customer's own order page still works, and leads nowhere that is closed.
		const order = (await storefront.public!.order.load(await ctx('order', tok))) as Record<string, any>;
		expect(order).toMatchObject({ state: 'confirmed', head: { brand: { href: `/pub/storefront/order/${tok}` } } });
	});
	it('the sitemap and robots list the shop’s pages and photos only', async () => {
		const { s, m } = await setup('shop-sitemap');
		const entries = await sitemapEntries(async (_p, settings) => ({ db: pluginDb(s), core: coreFor(null, s), settings, url: new URL('http://x/'), rest: '', now: new Date(), zone: 'UTC', terms: {}, program: 'P' }), s);
		expect(entries.map((e) => e.path)).toEqual(['/gear', `/gear/m${m}-cinema-camera`]);
		expect(await indexablePaths(s)).toEqual(['/gear', '/packages', '/about', '/locations', '/pub/storefront/shop', '/pub/storefront/files/photo/']);
	});
});

describe('what the shop says of gear is on the gear', () => {
	// The smallest picture there is: one dot.
	const dot = () => new File([Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))], 'dot.png', { type: 'image/png' });
	const admin = { id: 1, role: 'admin', perms: [], all: true } as never, desk = { id: 2, role: 'staff', perms: ['storefront.use'], all: false } as never;
	it('its words are a field, its own picture a part of its page, and the Storefront page links there', async () => {
		const { s, m } = await setup('shop-on-gear');
		const staff = async (q = '') => ({ db: pluginDb(s), core: coreFor(1, s), settings: await settingsFor('storefront', s), url: new URL(`http://x/p/storefront${q}`), staffId: 1, staffRole: 'admin' as const, terms: {}, zone: 'UTC', now: new Date() });
		const press = async (action: string, v: Record<string, string | File>) => { const form = new FormData(); for (const [k, x] of Object.entries(v)) form.set(k, x); return (await storefront.pages![''].actions![action]({ ...(await staff()), form })) as Record<string, any>; };
		const part = async (who = admin, id = m) => (await recordParts(who, { kind: 'model', id }, s)).find((x) => x.plugin === 'storefront');
		const said = async () => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE action LIKE 'storefront_%' ORDER BY id`, s)).map((r) => r.action);
		expect(await setField('model', m, 'f_storefront__shop_description', 'A camera.\nWith two batteries.', 'admin', null, s)).toEqual({ ok: true });
		expect((await products(pluginDb(s)))[0].blurb).toBe('A camera.\nWith two batteries.');
		expect(await said()).toEqual(['storefront_listing_changed']);
		// A picture only for the shop: described, changed, taken off. Only administrators see where.
		expect(await part(desk)).toBeUndefined();
		expect((await part())!.title).toBe('Picture on the shop');
		expect(storefront.pages![''].adminActions).toContain('picture');
		expect(await press('picture', { target: `m${m}`, alt: '' })).toMatchObject({ ok: false, errors: { photo: expect.any(String) } });
		expect(await press('picture', { target: `m${m}`, photo: dot(), alt: '' })).toMatchObject({ ok: false, errors: { alt: expect.any(String) } });
		expect(await press('picture', { target: `m${m}`, photo: dot(), alt: 'A camera, side view' })).toMatchObject({ ok: true });
		expect((await part())!.blocks[0]).toMatchObject({ type: 'pictures', items: [{ alt: 'A camera, side view' }] });
		expect(await press('picture', { target: `m${m}`, alt: 'A black camera' })).toMatchObject({ ok: true });
		expect((await products(pluginDb(s)))[0].photo).toMatchObject({ alt: 'A black camera' });
		// New words through the API's button leave the picture.
		expect(await press('list', { target: `m${m}`, blurb: 'Other words.' })).toMatchObject({ ok: true, message: 'Saved.' });
		expect((await products(pluginDb(s)))[0]).toMatchObject({ blurb: 'Other words.', photo: { alt: 'A black camera' } });
		expect(await press('picture', { target: `m${m}`, alt: '', nophoto: 'on' })).toMatchObject({ ok: true, message: 'Taken off.' });
		expect(await all(sql`SELECT 1 FROM p_storefront_photos`, s)).toEqual([]);
		const page = JSON.stringify(await storefront.pages![''].load!(await staff()));
		// What is on it isn't listed there; what is kept off it is.
		expect(page).toContain('1 thing is on it.');
		expect(page).not.toContain('"action":"list"');
		expect(await storefront.pages![''].load!(await staff(`?edit=m${m}`))).toEqual({ redirect: `/models/${m}` });
		// Off the shop from there: its words go too, as the API says.
		expect(await press('unlist', { target: `m${m}` })).toMatchObject({ ok: true });
		expect(await products(pluginDb(s))).toEqual([]);
		expect(JSON.stringify(await storefront.pages![''].load!(await staff()))).toContain(`/models/${m}`);
		expect(await press('unlist', { target: `m${m}` })).toMatchObject({ ok: false, message: 'It was already off the shop.' });
		expect(await part()).toBeUndefined();
		expect((await fieldViews('model', m, 'admin', s)).find((f) => f.name === 'f_storefront__shop_description')?.value ?? '').toBe('');
	});
	it('words and pictures from before are on the gear after the update', async () => {
		const s = await openStore(await freshWhere('shop-old-words')), db = pluginDb(s), at = new Date().toISOString();
		setPluginSource(() => [{ ...storefront, migrations: storefront.migrations.slice(0, 7) }]);
		await setEnabled('storefront', true, null, s);
		const a = await modelId('Tripod', 'Grip', s), b = await modelId('Slider', 'Grip', s);
		await db.run(`INSERT INTO p_storefront_photos (type, b64, hash, w, h, alt, created_at) VALUES ('image/png', 'x', 'abcdefabcdefabcdef', 1, 1, 'A slider', ?)`, at);
		await db.run(`INSERT INTO p_storefront_products (target, blurb, photo_id, sort, created_at) VALUES (?, 'Sturdy.', NULL, 0, ?), (?, '', 1, 0, ?), ('m999', 'Gone.', NULL, 0, ?)`, `m${a}`, at, `m${b}`, at, at);
		for (const id of [a, b]) await db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '1' FROM models WHERE id = ?`, id);
		setPluginSource(() => [storefront]);
		await setEnabled('storefront', true, null, s);
		expect((await products(db)).map((p) => [p.name, p.blurb, p.photo?.alt ?? null])).toEqual([['Slider', '', 'A slider'], ['Tripod', 'Sturdy.', null]]);
		expect(await db.all('SELECT target, blurb, photo_id FROM p_storefront_products ORDER BY id')).toEqual([{ target: `m${a}`, blurb: 'Sturdy.', photo_id: null }, { target: `m${b}`, blurb: '', photo_id: 1 }]);
	});
});
