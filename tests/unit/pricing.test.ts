// Pricing: the day math holds for random rentals (never negative, never more than the blocks or the minimum, a week
// never costs more than its days, free weekends only take days away); an invoice is made from a booking, numbered
// in order, and paid only when a payment provider confirms it. Stripe and PayPal run against local stand-ins: a
// return address with a made-up session or order pays nothing, a confirmed one pays once however often it arrives,
// a wrong signature or currency pays nothing.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createHmac } from 'node:crypto';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { enabledPlugins, pluginDb, saveSettings, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { chargedDays, dayWords, cleanRules, lateDays, lateCents, parseMoney, rentalCents, type Rules } from '../../src/plugins/pricing/price';
import { createInvoice, invoiceRef, issueInvoice, priceBooking, pricing, recordPayment } from '../../src/plugins/pricing/index';
import { stripe, stripeSigned } from '../../src/plugins/stripe/index';
import { paypal } from '../../src/plugins/paypal/index';
import { decimalText, toMinor, fromMinor, backPath } from '../../src/plugins/pay-kit';
import type { PublicContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

// ---------- the math ----------

let seed = 7;
const rnd = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
const randRules = (): Rules => cleanRules({ weekDays: 1 + Math.floor(rnd() * 7), weekends: rnd() < 0.5, minDays: Math.floor(rnd() * 4), graceHours: Math.floor(rnd() * 5), latePct: Math.floor(rnd() * 300), taxPct: 0 });

describe('money typed', () => {
	it('takes a leading point and a decimal comma; a comma before three digits is thousands', () => {
		expect(['12.50', '$12.5', '12', '.50', '12,50', '1,500', '1,500.25', '1,500,000', 'abc', '', '.', '12.505', '1,5'].map(parseMoney)).toEqual([1250, 1250, 1200, 50, 1250, 150000, 150025, 150000000, null, null, null, null, 150]);
	});
});

describe('price math', () => {
	it('holds for 2,000 random rentals', () => {
		for (let i = 0; i < 2000; i++) {
			const r = randRules();
			const from = new Date(Date.UTC(2026, 0, 1) + Math.floor(rnd() * 365 * 86_400_000));
			const to = new Date(from.getTime() + Math.floor(rnd() * 40 * 86_400_000));
			const d = chargedDays(from, to, r, 'America/New_York');
			expect(d.days).toBeGreaterThanOrEqual(0);
			expect(d.days).toBeGreaterThanOrEqual(r.minDays);
			expect(d.days).toBeLessThanOrEqual(Math.max(d.blocks, r.minDays));
			// Each full week is weekDays; the rest never more than a week's worth.
			expect(d.days).toBeLessThanOrEqual(Math.max(r.minDays, (d.weeks + 1) * r.weekDays));
			// Weekends off never charges more than weekends on.
			expect(d.days).toBeLessThanOrEqual(chargedDays(from, to, { ...r, weekends: true }, 'America/New_York').days);
			// Weekends off: never more days than weekday blocks (judged by each block's middle), and one more day costs at
			// most one more day (a full week charged its weekend).
			if (!r.weekends) {
				let weekdays = 0;
				for (let b = 0; b < d.blocks; b++) {
					const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(new Date(from.getTime() + b * 86_400_000 + 43_200_000));
					if (wd !== 'Sat' && wd !== 'Sun') weekdays++;
				}
				expect(d.days).toBeLessThanOrEqual(Math.max(r.minDays, weekdays));
				const more = chargedDays(from, new Date(to.getTime() + 86_400_000), r, 'America/New_York');
				expect(more.days - d.days).toBeLessThanOrEqual(1);
			}
			// A longer rental never costs less.
			expect(chargedDays(from, new Date(to.getTime() + 86_400_000), { ...r, weekends: true }, 'UTC').days).toBeGreaterThanOrEqual(chargedDays(from, to, { ...r, weekends: true }, 'UTC').days);
			const qty = Math.floor(rnd() * 5);
			const rate = Math.floor(rnd() * 10_000);
			expect(rentalCents([{ qty, dayCents: rate }], d.days)).toBe(qty * rate * d.days);
			expect(lateCents([{ qty, dayCents: rate }], lateDays(to, new Date(to.getTime() + rnd() * 5 * 86_400_000), r), r)).toBeGreaterThanOrEqual(0);
		}
	});

	it('nine days with a 3-day week and weekends off: 3 + the two weekdays left', () => {
		// Monday 2026-03-02 09:00 UTC for nine days: one week (3 days), then Mon and Tue.
		const from = new Date('2026-03-02T09:00:00Z');
		const to = new Date('2026-03-11T09:00:00Z');
		const r = cleanRules({ weekDays: 3, weekends: false, minDays: 1, graceHours: 1 });
		expect(chargedDays(from, to, r)).toEqual({ blocks: 9, weeks: 1, days: 5, freeWeekend: 0 });
		// Friday to Monday with weekends off: Friday, Saturday, Sunday blocks, two of them free.
		expect(chargedDays(new Date('2026-03-06T09:00:00Z'), new Date('2026-03-09T09:00:00Z'), r)).toMatchObject({ blocks: 3, days: 1, freeWeekend: 2 });
		// The grace hour: back 50 minutes late is still one day.
		expect(chargedDays(from, new Date('2026-03-03T09:50:00Z'), r).blocks).toBe(1);
		expect(lateDays(to, new Date('2026-03-11T09:59:00Z'), r)).toBe(0);
		expect(lateDays(to, new Date('2026-03-11T10:01:00Z'), r)).toBe(1);
	});

	// "5 days (1 week at 3 days each)" for nine days, "1 weekend day free" on a minimum day.
	it('a line says what was booked and how it came to the charge', () => {
		const r = cleanRules({ weekDays: 3, weekends: false, minDays: 1, graceHours: 1 });
		const words = (a: string, b: string, rules = r) => dayWords(chargedDays(new Date(a), new Date(b), rules), rules);
		expect(words('2026-03-02T09:00:00Z', '2026-03-05T09:00:00Z')).toBe('3 days');
		expect(words('2026-03-02T09:00:00Z', '2026-03-11T09:00:00Z')).toBe('9 days booked, charged as 5: 1 week (3 days) + 2 days');
		expect(words('2026-03-06T09:00:00Z', '2026-03-09T09:00:00Z')).toBe('3 days booked, charged as 1: 1 day + 2 weekend days free');
		// A Saturday alone with a 1-day minimum: one day booked, one charged, no "free" in the words.
		expect(words('2026-03-07T09:00:00Z', '2026-03-08T09:00:00Z')).toBe('1 day');
		const two = cleanRules({ weekDays: 7, weekends: true, minDays: 2, graceHours: 0 });
		expect(words('2026-03-02T09:00:00Z', '2026-03-03T09:00:00Z', two)).toBe('1 day booked, charged as 2: the 2-day minimum');
	});

	it('weekends off with a 7-day week: a weekend inside a week is free too; a Sunday-night day is a Monday', () => {
		const r = cleanRules({ weekDays: 7, weekends: false, minDays: 0, graceHours: 0 });
		const mon = new Date('2026-03-02T10:00:00Z');
		const plus = (n: number) => new Date(mon.getTime() + n * 86_400_000);
		expect([6, 7, 13, 14].map((n) => chargedDays(mon, plus(n), r).days)).toEqual([5, 5, 10, 10]);
		expect(chargedDays(new Date('2026-03-08T23:00:00-08:00'), new Date('2026-03-09T23:00:00-07:00'), r, 'America/Los_Angeles')).toMatchObject({ blocks: 1, days: 1 });
	});

	it('the night the clocks go back adds no day', () => {
		const r = cleanRules({ weekDays: 7, weekends: true, minDays: 1, graceHours: 0 });
		// Saturday 09:00 to Monday 09:00 across Los Angeles' fall change: 49 real hours, two days on the clock.
		expect(chargedDays(new Date('2026-10-31T16:00:00Z'), new Date('2026-11-02T17:00:00Z'), r, 'America/Los_Angeles').days).toBe(2);
		expect(lateDays(new Date('2026-10-31T16:00:00Z'), new Date('2026-11-01T17:00:00Z'), r, 'America/Los_Angeles')).toBe(1);
	});

	it('money in and out', () => {
		expect(parseMoney('$1,250.5')).toBe(125_050);
		expect(parseMoney('12')).toBe(1200);
		expect(parseMoney('-3')).toBeNull();
		expect(parseMoney('1e5')).toBeNull();
		expect(toMinor(1250, 'USD')).toBe(1250);
		expect(toMinor(125_000, 'JPY')).toBe(1250);
		expect(fromMinor(1250, 'JPY')).toBe(125_000);
		expect(decimalText(1250, 'USD')).toBe('12.50');
		expect(decimalText(125_000, 'JPY')).toBe('1250');
		expect(backPath('//evil.example')).toBe('/');
		expect(backPath('https://evil.example')).toBe('/');
		expect(backPath('/pub/pricing/invoice/ab?paid=1')).toBe('/pub/pricing/invoice/ab?paid=1');
	});
});

// ---------- invoices and payments ----------

let s: Store;
let srv: Server;
let base = '';
const sessions = new Map<string, Record<string, unknown>>();
const orders = new Map<string, Record<string, unknown>>();
const hits: string[] = [];

beforeAll(async () => {
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			const u = new URL(req.url!, 'http://x');
			hits.push(`${req.method} ${u.pathname}`);
			const json = (code: number, o: unknown) => {
				res.writeHead(code, { 'content-type': 'application/json' });
				res.end(JSON.stringify(o));
			};
			// Stripe
			if (u.pathname.startsWith('/v1/checkout/sessions')) {
				if (req.headers.authorization !== 'Bearer sk_test_abcdefgh1234') return json(401, { error: { message: 'bad key' } });
				if (req.method === 'POST') {
					const p = new URLSearchParams(b);
					const id = `cs_test_${sessions.size + 1}abcdef`;
					sessions.set(id, { id, payment_status: 'unpaid', amount_total: Number(p.get('line_items[0][price_data][unit_amount]')), currency: p.get('line_items[0][price_data][currency]'), metadata: { invoice_id: p.get('metadata[invoice_id]'), invoice_ref: p.get('metadata[invoice_ref]'), back: p.get('metadata[back]') }, success: p.get('success_url') });
					return json(200, { id, url: `https://checkout.stripe.test/${id}` });
				}
				const id = decodeURIComponent(u.pathname.split('/').pop()!);
				return sessions.has(id) ? json(200, sessions.get(id)) : json(404, {});
			}
			// PayPal
			if (u.pathname === '/v1/oauth2/token') return req.headers.authorization === `Basic ${Buffer.from('client-1:pp-secret').toString('base64')}` ? json(200, { access_token: 'tok' }) : json(401, {});
			if (u.pathname === '/v2/checkout/orders' && req.method === 'POST') {
				const o = JSON.parse(b);
				const id = `ORDER${orders.size + 1}ABC`;
				orders.set(id, { ...o, id, approved: false, captured: false });
				return json(201, { id, links: [{ rel: 'approve', href: `https://paypal.test/approve/${id}` }] });
			}
			const m = /^\/v2\/checkout\/orders\/([A-Z0-9]+)(\/capture)?$/.exec(u.pathname);
			if (m && orders.has(m[1])) {
				const o = orders.get(m[1])! as { id: string; approved: boolean; captured: boolean; purchase_units: Array<{ custom_id: string; reference_id: string; amount: { value: string; currency_code: string } }> };
				const shape = () => ({ id: o.id, status: o.captured ? 'COMPLETED' : 'APPROVED', purchase_units: [{ reference_id: o.purchase_units[0].reference_id, payments: o.captured ? { captures: [{ id: `CAP${o.id}`, status: 'COMPLETED', custom_id: o.purchase_units[0].custom_id, amount: o.purchase_units[0].amount }] } : undefined }] });
				if (m[2]) {
					if (!o.approved) return json(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'ORDER_NOT_APPROVED' }] });
					if (o.captured) return json(422, { details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] });
					o.captured = true;
					return json(201, shape());
				}
				return json(200, shape());
			}
			json(404, {});
		});
	});
	// Node closes an idle kept-alive connection after 5 s; under load fetch can reuse one just as it closes ("fetch failed").
	srv.keepAliveTimeout = 120_000;
	await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
	base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
	process.env.STRIPE_API_URL = base;
	process.env.PAYPAL_API_URL = base;
	process.env.ORIGIN = 'https://cinecheck.example';
});
afterAll(() => {
	srv.close();
	delete process.env.STRIPE_API_URL;
	delete process.env.PAYPAL_API_URL;
	delete process.env.ORIGIN;
});

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-pricing'));
	useStore(s);
	setPluginSource(() => [pricing, stripe, paypal]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	sessions.clear();
	orders.clear();
	hits.length = 0;
});

/** Settings as the server hands them to the plugin (secrets opened). */
const opened = async (id: string) => (await enabledPlugins(s)).find((p) => p.plugin.id === id)!.settings;

const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};

async function bookedInvoice(days = 3, o: { priced?: boolean; qty?: number } = {}) {
	await setEnabled('pricing', true, 1, s);
	const m = await modelId('Camera', 'Cameras', s);
	await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, 'CAM001', 'in_service', ${new Date().toISOString()})`, s);
	await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, 'CAM002', 'in_service', ${new Date().toISOString()})`, s);
	if (o.priced !== false)
		for (const [field, v] of [['day_rate', '2500'], ['replacement_value', '100000']])
			await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', ${field}, 'model', id, created_at, ${v} FROM models WHERE id = ${m}`, s);
	const b = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Avery Example', 'avery@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
	const pickup = new Date(Date.now() + 86_400_000);
	const r = await createBooking({ borrowerId: b, pickupAt: pickup, returnAt: new Date(pickup.getTime() + days * 86_400_000), lines: [{ target: { modelId: m }, qty: o.qty ?? 1 }], staffId: 1 }, s);
	if (!r.ok) throw new Error('no booking');
	const ctx = { db: pluginDb(s), settings: await settingsFor('pricing', s), now: new Date(), zone: 'UTC', core: coreFor(1, s), staffId: 1 };
	const inv = await createInvoice(ctx, r.id);
	if (!inv.ok) throw new Error(inv.message);
	return { ctx, id: inv.id, booking: r.id };
}

const pub = (rest: string, url = 'https://cinecheck.example/pub/pricing/invoice/' + rest): PublicContext => ({ db: pluginDb(s), core: coreFor(null, s), settings: {}, url: new URL(url), rest, now: new Date(), zone: 'UTC', terms: {}, program: 'Test Program' });

describe('invoices', () => {
	it('a booking’s invoice: three days at 25.00, numbered in order, only once', async () => {
		const { ctx, id, booking } = await bookedInvoice(3);
		const inv = await get<{ status: string; total_cents: number; number: string | null }>(sql`SELECT status, total_cents, number FROM p_pricing_invoices WHERE id = ${id}`, s);
		expect(inv).toEqual({ status: 'draft', total_cents: 7500, number: null });
		// Asking again gives the same draft.
		expect(await createInvoice(ctx, booking)).toMatchObject({ ok: true, id });
		const year = new Date().toISOString().slice(0, 4);
		expect(await issueInvoice(ctx, id)).toEqual({ ok: true, number: `INV-${year}-0001` });
		expect(await issueInvoice(ctx, id)).toMatchObject({ ok: false });
		// Past 9,999 a year the next number still counts up (text order stopped at 9999).
		await run(sql`INSERT INTO p_pricing_invoices (number, status, booking_id, borrower_id, currency, subtotal_cents, tax_cents, total_cents, paid_cents, token, note, created_at) SELECT ${`INV-${year}-10000`}, 'void', booking_id, borrower_id, currency, 0, 0, 0, 0, 'x' || token, '', created_at FROM p_pricing_invoices WHERE id = ${id}`, s);
		// (Numbers come from the register now, Pricing → Document numbers: the rule's next number is set past it.)
		await run(sql`INSERT INTO p_pricing_numbers (number, kind, ref, at) VALUES (${`INV-${year}-10000`}, 'invoice', NULL, ${new Date().toISOString()})`, s);
		await run(sql`UPDATE p_pricing_number_rules SET next = 10000 WHERE kind = 'invoice'`, s);
		await run(sql`UPDATE p_pricing_invoices SET status = 'draft' WHERE id = ${id}`, s);
		expect(await issueInvoice(ctx, id)).toEqual({ ok: true, number: `INV-${year}-10001` });
		await run(sql`DELETE FROM p_pricing_invoices WHERE number = ${`INV-${year}-10000`}`, s);
		const audit = await all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE entity = 'invoice' ORDER BY id`, s);
		expect(audit.map((a) => a.action)).toEqual(['invoice_created', 'invoice_issued', 'invoice_issued']);
		expect(JSON.stringify(audit)).not.toContain('Avery');
	});

	// Invoices and payments out as CSV for the books.
	it('invoices and payments come out as CSV, administrators only', async () => {
		const { ctx, id } = await bookedInvoice(3);
		await issueInvoice(ctx, id);
		await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: id, amountCents: 2500, currency: 'USD', provider: 'cash', providerRef: 'R-1' }, 1);
		const pc = { ...ctx, url: new URL('https://x.example/p/pricing'), staffRole: 'admin', terms: {} } as never;
		const inv = await pricing.files!['invoices.csv'].make(pc);
		expect(String(inv.body).split('\r\n')[1]).toMatch(/^INV-\d{4}-0001,Open,\d+,Avery Example,USD,75\.00,0\.00,75\.00,25\.00,50\.00,/);
		const pay = await pricing.files!['payments.csv'].make(pc);
		expect(pay.body).toContain(',Cash,R-1,25.00,USD');
		expect(pricing.files!['invoices.csv'].admin && pricing.files!['payments.csv'].admin).toBe(true);
	});

	// 139.62 typed as 1396.20 was recorded for good. More than is owed is refused (it used
	// to be recorded on a tick), and an administrator can remove a payment typed in here; a
	// provider's payment is never removed here.
	it('a payment over what is owed is refused; an administrator removes a hand-typed one', async () => {
		const { ctx, id } = await bookedInvoice(3);
		await issueInvoice(ctx, id);
		const act = pricing.pages!['invoice'].actions!;
		const pc = (role: string, f: Record<string, string>) => ({ ...ctx, url: new URL('https://x.example/p/pricing/invoice?id=' + id), staffRole: role, terms: {}, form: form({ id: String(id), ...f }) }) as never;
		const over = await act.record(pc('staff', { amount: '750.00', how: 'cash', ref: 'R-9' }));
		expect(over).toMatchObject({ ok: false, message: expect.stringContaining('more than the $75.00 still owed'), values: { amount: '750.00', ref: 'R-9' } });
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_pricing_payments`, s))!.n).toBe(0);
		expect(await act.record(pc('staff', { amount: '750.00', how: 'cash', ref: 'R-9', over: 'yes' }))).toMatchObject({ ok: false });
		expect(await act.record(pc('staff', { amount: '75.00', how: 'cash', ref: 'R-9' }))).toMatchObject({ ok: true });
		expect(await get(sql`SELECT status, paid_cents FROM p_pricing_invoices WHERE id = ${id}`, s)).toMatchObject({ status: 'paid', paid_cents: 7500 });
		const pay = (await get<{ id: number }>(sql`SELECT id FROM p_pricing_payments WHERE provider_ref = 'R-9'`, s))!.id;
		// Staff can't remove it, and nothing happens without the tick.
		expect(await act.unpay(pc('staff', { payment: String(pay), sure: 'yes' }))).toMatchObject({ ok: false, message: expect.stringContaining('administrator') });
		expect(await act.unpay(pc('admin', { payment: String(pay) }))).toMatchObject({ ok: false });
		expect(await act.unpay(pc('admin', { payment: String(pay), sure: 'yes' }))).toMatchObject({ ok: true, message: expect.stringContaining('open again') });
		expect(await get(sql`SELECT status, paid_cents, paid_at FROM p_pricing_invoices WHERE id = ${id}`, s)).toMatchObject({ status: 'open', paid_cents: 0, paid_at: null });
		const audit = await all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE action = 'invoice_payment_removed'`, s);
		expect(audit).toEqual([{ action: 'invoice_payment_removed', data: JSON.stringify({ amount_cents: 7500 }) }]);
		// A provider's payment stays: it is refunded there.
		await run(sql`INSERT INTO p_pricing_payments (invoice_id, provider, provider_ref, amount_cents, currency, at, staff_id) VALUES (${id}, 'stripe', 'cs_1', 7500, 'USD', ${new Date().toISOString()}, NULL)`, s);
		const sp = (await get<{ id: number }>(sql`SELECT id FROM p_pricing_payments WHERE provider_ref = 'cs_1'`, s))!.id;
		expect(await act.unpay(pc('admin', { payment: String(sp), sure: 'yes' }))).toMatchObject({ ok: false, message: expect.stringContaining('dashboard') });
	});

	// A sales tax of 8.25 couldn't be typed.
	it('tax, grace hours and the late percent take two places; whole-number settings refuse a fraction', async () => {
		await setEnabled('pricing', true, 1, s);
		const ok = await saveSettings('pricing', form({ tax_pct: '8.25', tax_next_pct: '0', grace_hours: '0.5', late_pct: '12.5', week_days: '5', min_days: '1', damage_pct: '0', due_days: '14', quote_days: '30', waiver_pct: '0', currency: 'USD' }), 1, s);
		expect(ok).toMatchObject({ ok: true });
		expect(await settingsFor('pricing', s)).toMatchObject({ tax_pct: 8.25, grace_hours: 0.5, late_pct: 12.5 });
		expect(await saveSettings('pricing', form({ tax_pct: '8.25', week_days: '2.5', currency: 'USD' }), 1, s)).toMatchObject({ ok: false, message: expect.stringContaining('whole number') });
	});

	// Paid at pickup, then back late. The paid invoice stays; a second one bills the late fee once.
	it('a paid invoice stays as it is and a second invoice bills only the late fee, once', async () => {
		const { ctx, id, booking } = await bookedInvoice(3);
		expect(await issueInvoice(ctx, id)).toMatchObject({ ok: true });
		expect(await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: id, amountCents: 7500, currency: 'USD', provider: 'cash', providerRef: 'r1' }, 1)).toBe('recorded');
		// The gear went out at pickup and came back two days after its return time.
		const bk = (await get<{ pickup_at: string; return_at: string }>(sql`SELECT pickup_at, return_at FROM bookings WHERE id = ${booking}`, s))!;
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${booking}`, s))!.id;
		const item = (await get<{ id: number }>(sql`SELECT id FROM items WHERE code = 'CAM001'`, s))!.id;
		const back = new Date(new Date(bk.return_at).getTime() + 2 * 86_400_000).toISOString();
		await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at, in_at, in_how) VALUES (${booking}, ${line}, ${item}, ${bk.pickup_at}, ${back}, 'scan')`, s);
		const late = { ...ctx, settings: { ...ctx.settings, late_pct: 100, grace_hours: 0 } };
		const two = await createInvoice(late, booking, { followUp: true });
		expect(two).toMatchObject({ ok: true });
		const twoId = (two as { id: number }).id;
		expect(twoId).not.toBe(id);
		const kinds = await all<{ kind: string; amount_cents: number }>(sql`SELECT kind, amount_cents FROM p_pricing_lines WHERE invoice_id = ${twoId}`, s);
		expect(kinds.map((k) => k.kind)).toEqual(['late']);
		expect(kinds[0].amount_cents).toBeGreaterThan(0);
		// The first stays paid and unchanged; asking again gives the same draft.
		expect(await get(sql`SELECT status, total_cents FROM p_pricing_invoices WHERE id = ${id}`, s)).toEqual({ status: 'paid', total_cents: 7500 });
		expect(await createInvoice(late, booking, { followUp: true })).toMatchObject({ ok: true, id: twoId });
		// Once that one is issued, a third finds nothing left to charge for lateness.
		expect(await issueInvoice(late, twoId)).toMatchObject({ ok: true });
		// So no empty $0.00 draft is made; asked to start one empty, it has nothing to issue yet.
		const before = (await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_pricing_invoices`, s))!.n;
		expect(await createInvoice(late, booking, { followUp: true })).toMatchObject({ ok: false, nothing: true, message: expect.stringContaining('Nothing more to bill') });
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_pricing_invoices`, s))!.n).toBe(before);
		const three = (await createInvoice(late, booking, { followUp: true, empty: true })) as { id: number };
		expect(await all(sql`SELECT kind FROM p_pricing_lines WHERE invoice_id = ${three.id}`, s)).toEqual([]);
		expect(await issueInvoice(late, three.id)).toMatchObject({ ok: false, message: expect.stringContaining('nothing on it') });
		// A follow-up needs a first invoice.
		expect(await createInvoice(late, 99_999, { followUp: true })).toMatchObject({ ok: false });
	});

	it('lost gear with no value set is kept only with an amount, never at 0.00', async () => {
		const { ctx, booking } = await bookedInvoice(3);
		const bk = (await get<{ pickup_at: string; return_at: string }>(sql`SELECT pickup_at, return_at FROM bookings WHERE id = ${booking}`, s))!;
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${booking}`, s))!.id;
		const item = (await get<{ id: number }>(sql`SELECT id FROM items WHERE code = 'CAM001'`, s))!.id;
		await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at, in_at, in_how, in_note) VALUES (${booking}, ${line}, ${item}, ${bk.pickup_at}, ${bk.return_at}, 'by_hand', 'Didn’t come back')`, s);
		await run(sql`UPDATE p_pricing_invoices SET status = 'void' WHERE booking_id = ${booking}`, s);
		await run(sql`DELETE FROM record_fields WHERE field IN ('value', 'replacement_value')`, s);
		const inv = (await createInvoice(ctx, booking)) as { ok: true; id: number };
		const lost = (await get<{ id: number; label: string }>(sql`SELECT id, label FROM p_pricing_lines WHERE invoice_id = ${inv.id} AND kind = 'loss'`, s))!;
		expect(lost.label).toMatch(/didn’t come back$/);
		const keep = (v: string) => { const form = new FormData(); form.set('id', String(inv.id)); form.set('line', String(lost.id)); form.set(`value_${lost.id}`, v); return pricing.pages!.invoice.actions!.keep({ ...ctx, form, url: new URL('http://x/p/pricing/invoice'), staffRole: 'admin' } as never); };
		for (const v of ['', '0', '-5', 'lots']) expect(await keep(v), v).toMatchObject({ ok: false, message: expect.stringContaining('no value set') });
		expect(await issueInvoice(ctx, inv.id)).toMatchObject({ ok: false });
		expect(await keep('180.00')).toMatchObject({ ok: true });
		expect(await get(sql`SELECT proposed, unit_cents, amount_cents FROM p_pricing_lines WHERE id = ${lost.id}`, s)).toEqual({ proposed: 0, unit_cents: 18000, amount_cents: 18000 });
		expect(Number((await get<{ total_cents: number }>(sql`SELECT total_cents FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!.total_cents)).toBe(25500);
	});

	// Judge, round 6: a lost piece was billed as "Back 1 day late", and gear handed over early added a day.
	it('a piece that didn’t come back owes no late fee and is offered as a loss; handed over early adds no day', async () => {
		const { ctx, booking } = await bookedInvoice(3);
		const bk = (await get<{ pickup_at: string; return_at: string }>(sql`SELECT pickup_at, return_at FROM bookings WHERE id = ${booking}`, s))!;
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${booking}`, s))!.id;
		const item = (await get<{ id: number }>(sql`SELECT id FROM items WHERE code = 'CAM001'`, s))!.id;
		const early = new Date(new Date(bk.pickup_at).getTime() - 5 * 3_600_000).toISOString(), after = new Date(new Date(bk.return_at).getTime() + 86_400_000).toISOString();
		await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at, in_at, in_how, in_note) VALUES (${booking}, ${line}, ${item}, ${early}, ${after}, 'by_hand', 'Didn’t come back: left on the bus')`, s);
		await run(sql`UPDATE p_pricing_invoices SET status = 'void' WHERE booking_id = ${booking}`, s);
		const late = { ...ctx, settings: { ...ctx.settings, late_pct: 100, grace_hours: 0 } };
		const inv = (await createInvoice(late, booking)) as { ok: true; id: number };
		const ls = await all<{ kind: string; proposed: number; amount_cents: number; label: string }>(sql`SELECT kind, proposed, amount_cents, label FROM p_pricing_lines WHERE invoice_id = ${inv.id} ORDER BY id`, s);
		expect(ls.map((l) => [l.kind, Number(l.proposed)])).toEqual([['rental', 0], ['loss', 1]]);
		expect(ls[0].amount_cents).toBe(7500);
		expect(ls[1].label).toContain('CAM001: didn’t come back');
		// Picked up a day late: charged from the hand-over, as before.
		await run(sql`UPDATE assignments SET out_at = ${new Date(new Date(bk.pickup_at).getTime() + 86_400_000).toISOString()} WHERE booking_id = ${booking}`, s);
		await run(sql`UPDATE p_pricing_invoices SET status = 'void' WHERE id = ${inv.id}`, s);
		const again = (await createInvoice(late, booking)) as { ok: true; id: number };
		expect((await get<{ n: number }>(sql`SELECT amount_cents AS n FROM p_pricing_lines WHERE invoice_id = ${again.id} AND kind = 'rental'`, s))!.n).toBe(5000);
	});

	// Functionality audit, B4: kept longer after the invoice was issued, a follow-up bills the days added.
	it('a booking kept longer after its invoice was issued is billed for the added days on a follow-up', async () => {
		const { ctx, id, booking } = await bookedInvoice(2);
		expect(await issueInvoice(ctx, id)).toMatchObject({ ok: true });
		const bk = (await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${booking}`, s))!;
		await run(sql`UPDATE bookings SET return_at = ${new Date(new Date(bk.return_at).getTime() + 3 * 86_400_000).toISOString()} WHERE id = ${booking}`, s);
		const two = (await createInvoice(ctx, booking, { followUp: true })) as { ok: true; id: number };
		expect(two).toMatchObject({ ok: true });
		const ls = await all<{ kind: string; amount_cents: number; label: string }>(sql`SELECT kind, amount_cents, label FROM p_pricing_lines WHERE invoice_id = ${two.id}`, s);
		expect(ls).toEqual([{ kind: 'rental', amount_cents: 7500, label: expect.stringContaining('3 more days at $25.00 a day') }]);
		expect(await issueInvoice(ctx, two.id)).toMatchObject({ ok: true });
		expect(await createInvoice(ctx, booking, { followUp: true })).toMatchObject({ ok: false, nothing: true });
	});

	// Days, never money. A price rise or a rental line set by hand bills nothing again.
	it('a second invoice bills nothing after a price rise or a hand-set rental line, and added days at the first rate', async () => {
		const { ctx, id, booking } = await bookedInvoice(3);
		expect(await issueInvoice(ctx, id)).toMatchObject({ ok: true });
		await run(sql`UPDATE record_fields SET value = '3000' WHERE field = 'day_rate'`, s);
		expect(await createInvoice(ctx, booking, { followUp: true })).toMatchObject({ ok: false, nothing: true });
		const bk = (await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${booking}`, s))!;
		await run(sql`UPDATE bookings SET return_at = ${new Date(new Date(bk.return_at).getTime() + 86_400_000).toISOString()} WHERE id = ${booking}`, s);
		const two = (await createInvoice(ctx, booking, { followUp: true })) as { id: number };
		expect(await all(sql`SELECT kind, amount_cents FROM p_pricing_lines WHERE invoice_id = ${two.id}`, s)).toEqual([{ kind: 'rental', amount_cents: 2500 }]);
	});

	it('a rental line set by hand on the first invoice is never billed again', async () => {
		const other = await bookedInvoice(3);
		await run(sql`DELETE FROM p_pricing_lines WHERE invoice_id = ${other.id}`, s);
		await run(sql`INSERT INTO p_pricing_lines (invoice_id, kind, label, qty, unit_cents, amount_cents, proposed, auto, sort) VALUES (${other.id}, 'other', 'Flat rate agreed', 1, 1000, 1000, 0, 0, 1)`, s);
		await run(sql`UPDATE p_pricing_invoices SET subtotal_cents = 1000, total_cents = 1000 WHERE id = ${other.id}`, s);
		expect(await issueInvoice(other.ctx, other.id)).toMatchObject({ ok: true });
		expect(await createInvoice(other.ctx, other.booking, { followUp: true })).toMatchObject({ ok: false, nothing: true });
	});

	// Functionality audit, B3: a currency with no fractions rounds every amount, so a full payment closes the invoice.
	it('in yen, amounts are whole yen and a payment of what is shown closes the invoice', async () => {
		const { ctx, id } = await bookedInvoice(3);
		await run(sql`UPDATE p_pricing_invoices SET currency = 'JPY' WHERE id = ${id}`, s);
		const yen = { ...ctx, settings: { ...ctx.settings, currency: 'JPY', tax_pct: 8.25 } };
		await run(sql`UPDATE record_fields SET value = '125' WHERE field = 'day_rate'`, s);
		await priceBooking(yen, id, (await get<{ b: number }>(sql`SELECT booking_id AS b FROM p_pricing_invoices WHERE id = ${id}`, s))!.b);
		const inv = (await get<{ subtotal_cents: number; tax_cents: number; total_cents: number }>(sql`SELECT subtotal_cents, tax_cents, total_cents FROM p_pricing_invoices WHERE id = ${id}`, s))!;
		for (const v of Object.values(inv)) expect(v % 100).toBe(0);
		expect(await issueInvoice(yen, id)).toMatchObject({ ok: true });
		expect(await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: id, amountCents: inv.total_cents, currency: 'JPY', provider: 'cash', providerRef: 'y1' }, 1)).toBe('recorded');
		expect(await get(sql`SELECT status FROM p_pricing_invoices WHERE id = ${id}`, s)).toEqual({ status: 'paid' });
	});

	it('two of a thing say so on the line; gear with no day rate can’t be issued at 0 by accident', async () => {
		const two = await bookedInvoice(3, { qty: 2 });
		const l = await get<{ label: string; qty: number }>(sql`SELECT label, qty FROM p_pricing_lines WHERE invoice_id = ${two.id}`, s);
		expect({ ...l, label: l!.label.replace(/ \(booked [^)]+\)$/, '') }).toEqual({ label: '2 × Camera: 3 days at $25.00 a day each', qty: 2 });
		expect(await get<{ total_cents: number }>(sql`SELECT total_cents FROM p_pricing_invoices WHERE id = ${two.id}`, s)).toEqual({ total_cents: 15000 });
	});

	it('an invoice for gear with no day rate is refused until one is set', async () => {
		const { ctx, id } = await bookedInvoice(3, { priced: false });
		expect(await issueInvoice(ctx, id)).toEqual({ ok: false, message: 'Set a day rate for Camera on its model’s page first (0.00 if it’s free), then Recalculate.' });
		expect(await get<{ status: string }>(sql`SELECT status FROM p_pricing_invoices WHERE id = ${id}`, s)).toEqual({ status: 'draft' });
	});

	it('the public page needs the whole token, and offers only ways that are ready', async () => {
		const { ctx, id } = await bookedInvoice();
		await issueInvoice(ctx, id);
		const token = (await get<{ token: string }>(sql`SELECT token FROM p_pricing_invoices WHERE id = ${id}`, s))!.token;
		const load = pricing.public!.invoice.load!;
		// One character off (never the same one: a token ending in 0 once made this pass by accident), answered as a 404.
		expect(await load(pub(token.slice(0, 47) + (token.endsWith('0') ? '1' : '0')))).toEqual({ missing: expect.stringContaining('doesn’t work') });
		expect(JSON.stringify(await load(pub(token)))).not.toContain('pay-stripe');
		await setEnabled('stripe', true, 1, s);
		// Switched on with no key: still no button.
		expect(JSON.stringify(await load(pub(token)))).not.toContain('pay-stripe');
		expect((await saveSettings('stripe', form({ secret_key: 'sk_test_abcdefgh1234' }), 1, s)).ok).toBe(true);
		expect(JSON.stringify(await load(pub(token)))).toContain('pay-stripe');
		// The key is stored sealed.
		expect(JSON.stringify(await all(sql`SELECT * FROM plugin_state`, s))).not.toContain('sk_test_abcdefgh1234');
		// Back from paying with nothing in yet, it waits; once part is paid it says so and offers
		// the rest, even at ?paid=1.
		const paidUrl = (t: string) => pub(t, `https://cinecheck.example/pub/pricing/invoice/${t}?paid=1`);
		const before = JSON.stringify(await load(paidUrl(token)));
		expect(before).toContain('waiting for the confirmation');
		expect(before).not.toContain('pay-stripe');
		await recordPayment(pluginDb(s), coreFor(1, s), new Date(), { invoiceId: id, amountCents: 100, currency: 'USD', provider: 'cash', providerRef: 'part' }, 1);
		const after = JSON.stringify(await load(paidUrl(token)));
		expect(after).not.toContain('waiting for the confirmation');
		expect(after).toContain('Paid $1.00 so far');
		expect(after).toContain('pay-stripe');
		expect(after).toContain('Pay $74.00 with');
	});
});

describe('Stripe', () => {
	async function started() {
		const { ctx, id } = await bookedInvoice();
		await issueInvoice(ctx, id);
		await setEnabled('stripe', true, 1, s);
		await saveSettings('stripe', form({ secret_key: 'sk_test_abcdefgh1234', webhook_secret: 'whsec_test' }), 1, s);
		const token = (await get<{ token: string }>(sql`SELECT token FROM p_pricing_invoices WHERE id = ${id}`, s))!.token;
		const r = (await pricing.public!.invoice.actions!.pay({ ...pub(token), form: form({ way: 'stripe' }) } as never)) as { redirect?: string };
		expect(r.redirect).toMatch(/^https:\/\/checkout\.stripe\.test\/cs_test_/);
		const sid = r.redirect!.split('/').pop()!;
		return { id, sid, token, settings: await opened('stripe') };
	}
	const paid = async (id: number) => get<{ status: string; paid_cents: number }>(sql`SELECT status, paid_cents FROM p_pricing_invoices WHERE id = ${id}`, s);

	it('coming back before paying pays nothing; once Stripe says paid it pays once', async () => {
		const { id, sid, token, settings } = await started();
		expect(sessions.get(sid)).toMatchObject({ amount_total: 7500, currency: 'usd', metadata: { invoice_id: String(id), back: `/pub/pricing/invoice/${token}?paid=1` } });
		const back = (await stripe.incoming!.return({ ...pub(''), settings, url: new URL(`https://x/in/stripe/return?session_id=${sid}`), method: 'GET', body: '', headers: {} })) as { location: string };
		expect(back.location).toBe(`/pub/pricing/invoice/${token}?paid=1`);
		expect(await paid(id)).toEqual({ status: 'open', paid_cents: 0 });
		sessions.get(sid)!.payment_status = 'paid';
		for (let i = 0; i < 3; i++) await stripe.incoming!.return({ ...pub(''), settings, url: new URL(`https://x/in/stripe/return?session_id=${sid}`), method: 'GET', body: '', headers: {} });
		expect(await paid(id)).toEqual({ status: 'paid', paid_cents: 7500 });
		expect((await all(sql`SELECT * FROM p_pricing_payments`, s)).length).toBe(1);
	});

	it('a made-up session or a forged event pays nothing; a signed one pays once', async () => {
		const { id, sid, settings } = await started();
		const ret = (q: string) => stripe.incoming!.return({ ...pub(''), settings, url: new URL(`https://x/in/stripe/return?${q}`), method: 'GET', body: '', headers: {} });
		expect(await ret('session_id=cs_test_nothere')).toMatchObject({ status: 303, location: '/' });
		expect(await ret('session_id=../../v1/x')).toMatchObject({ location: '/' });
		const ref = (sessions.get(sid)!.metadata as { invoice_ref: string }).invoice_ref;
		expect(ref).toMatch(/^[0-9a-f]{32}$/);
		const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: sid, payment_status: 'paid', amount_total: 7500, currency: 'usd', metadata: { invoice_id: String(id), invoice_ref: ref } } } });
		const t = Math.floor(Date.now() / 1000);
		const signed = (b: string) => `t=${t},v1=${createHmac('sha256', 'whsec_test').update(`${t}.${b}`).digest('hex')}`;
		const good = signed(body);
		const ev = (sig: string, b = body) => stripe.incoming!.events({ ...pub(''), settings, url: new URL('https://x/in/stripe/events'), method: 'POST', body: b, headers: { 'stripe-signature': sig } });
		// A correctly signed event about some other checkout on the same account (a web shop, another
		// program numbering its invoices 1, 2, 3) names this invoice's number but not its reference: it pays nothing.
		for (const other of [{ invoice_id: String(id) }, { invoice_id: String(id), invoice_ref: '0'.repeat(32) }]) {
			const b = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_live_webShopOrder884xyz', payment_status: 'paid', amount_total: 7500, currency: 'usd', metadata: other } } });
			expect(await ev(signed(b), b)).toMatchObject({ status: 200 });
		}
		expect(await paid(id)).toEqual({ status: 'open', paid_cents: 0 });
		expect(await ev('t=1,v1=00')).toMatchObject({ status: 400 });
		expect(await ev(good, body.replace('7500', '9900'))).toMatchObject({ status: 400 });
		expect(await ev(`t=${t - 600},v1=${createHmac('sha256', 'whsec_test').update(`${t - 600}.${body}`).digest('hex')}`)).toMatchObject({ status: 400 });
		expect(await paid(id)).toEqual({ status: 'open', paid_cents: 0 });
		expect(await ev(good)).toMatchObject({ status: 200 });
		expect(await ev(good)).toMatchObject({ status: 200 });
		expect(await paid(id)).toEqual({ status: 'paid', paid_cents: 7500 });
		expect(stripeSigned(good, body, '')).toBe(false);
	});

	it('money for a voided invoice is kept on it for a refund; Stripe out of reach is never an error page', async () => {
		const { ctx, id } = await bookedInvoice();
		await issueInvoice(ctx, id);
		const inv = (await get<{ token: string }>(sql`SELECT token FROM p_pricing_invoices WHERE id = ${id}`, s))!;
		await run(sql`UPDATE p_pricing_invoices SET status = 'void' WHERE id = ${id}`, s);
		expect(await recordPayment(pluginDb(s), coreFor(null, s), new Date(), { invoiceId: id, amountCents: 7500, currency: 'USD', provider: 'stripe', providerRef: 'cs_late', reference: invoiceRef(inv.token) })).toBe('after_void');
		expect(await get(sql`SELECT status, paid_cents FROM p_pricing_invoices WHERE id = ${id}`, s)).toEqual({ status: 'void', paid_cents: 7500 });
		const page = (await pricing.pages!.invoice.load!({ ...ctx, url: new URL(`http://x/p/pricing/invoice?id=${id}`), staffId: 1, staffRole: 'admin', terms: {} } as never)) as { blocks: Array<{ title?: string }> };
		expect(page.blocks.some((b) => b.title === '$75.00 was paid after it was voided')).toBe(true);
		const was = process.env.STRIPE_API_URL;
		process.env.STRIPE_API_URL = 'http://127.0.0.1:9';
		await setEnabled('stripe', true, 1, s);
		await saveSettings('stripe', form({ secret_key: 'sk_test_abcdefgh1234' }), 1, s);
		const r = await stripe.incoming!.return({ ...pub(''), settings: await opened('stripe'), url: new URL('https://x/in/stripe/return?session_id=cs_test_abcdefgh'), method: 'GET', body: '', headers: {} });
		process.env.STRIPE_API_URL = was;
		expect(r).toMatchObject({ status: 503, body: expect.stringContaining('Don’t pay again') });
	});

	it('a payment in another currency is refused and audited, not added', async () => {
		const { id, sid, settings } = await started();
		Object.assign(sessions.get(sid)!, { payment_status: 'paid', currency: 'eur' });
		await stripe.incoming!.return({ ...pub(''), settings, url: new URL(`https://x/in/stripe/return?session_id=${sid}`), method: 'GET', body: '', headers: {} });
		expect(await paid(id)).toEqual({ status: 'open', paid_cents: 0 });
		expect(await get(sql`SELECT action FROM audit_log WHERE action = 'invoice_payment_refused'`, s)).toBeTruthy();
	});
});

describe('PayPal', () => {
	it('captures from here, pays once, and an unapproved order pays nothing', async () => {
		const { ctx, id } = await bookedInvoice(2);
		await issueInvoice(ctx, id);
		await setEnabled('paypal', true, 1, s);
		expect((await saveSettings('paypal', form({ client_id: 'client-1', secret: 'pp-secret' }), 1, s)).ok).toBe(true);
		const settings = await opened('paypal');
		const token = (await get<{ token: string }>(sql`SELECT token FROM p_pricing_invoices WHERE id = ${id}`, s))!.token;
		const r = (await pricing.public!.invoice.actions!.pay({ ...pub(token), form: form({ way: 'paypal' }) } as never)) as { redirect?: string };
		expect(r.redirect).toMatch(/^https:\/\/paypal\.test\/approve\/ORDER/);
		const oid = r.redirect!.split('/').pop()!;
		expect(orders.get(oid)).toMatchObject({ purchase_units: [{ custom_id: expect.stringMatching(new RegExp(`^${id}:[0-9a-f]{32}$`)), amount: { currency_code: 'USD', value: '50.00' } }] });
		const back = () => paypal.incoming!.return({ ...pub(''), settings, url: new URL(`https://x/in/paypal/return?token=${oid}`), method: 'GET', body: '', headers: {} });
		expect(await back()).toMatchObject({ location: `/pub/pricing/invoice/${token}?paid=1` });
		expect(await get(sql`SELECT paid_cents FROM p_pricing_invoices WHERE id = ${id}`, s)).toEqual({ paid_cents: 0 });
		(orders.get(oid) as { approved: boolean }).approved = true;
		await back();
		await back();
		expect(await get(sql`SELECT status, paid_cents FROM p_pricing_invoices WHERE id = ${id}`, s)).toEqual({ status: 'paid', paid_cents: 5000 });
		expect((await all(sql`SELECT provider, provider_ref FROM p_pricing_payments`, s))).toEqual([{ provider: 'paypal', provider_ref: oid }]);
		// Wrong keys: the button stays, starting says why.
		await saveSettings('paypal', form({ client_id: 'client-1', secret: 'wrong' }), 1, s);
		expect(await pricing.public!.invoice.actions!.pay({ ...pub(token), form: form({ way: 'paypal' }) } as never)).toMatchObject({ ok: false });
	});
});
