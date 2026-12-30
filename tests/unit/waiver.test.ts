// The damage waiver on any invoice (Pricing): a percent of the rental lines, rounded to the cent and taxed with the
// rest; added and taken off on a draft, worked out again when the rental changes; added by itself to a new invoice
// only for a customer with no valid certificate of insurance; kept as printed once issued; and the Storefront's
// waiver is the same line, so a shop order's invoice still adds up to what its cart showed.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pricing, createInvoice, issueInvoice, priceBooking } from '../../src/plugins/pricing/index';
import { insurance } from '../../src/plugins/insurance/index';
import { invoiceForBooking, priceCart, type CartPrice } from '../../src/plugins/pricing/services';
import { autoWaiver, waiverCents, waiverLabel, waiverSetting } from '../../src/plugins/pricing/waiver';
import { sumLinesAt, taxAtMp } from '../../src/plugins/pricing/totals';
import type { HookContext, PageContext } from '../../src/lib/plugin-api';
import { shopFor } from '../../src/plugins/storefront/index';
import { freshWhere } from '../fresh-db';

describe('the waiver (pure)', () => {
	it('a percent of the rental, rounded to the cent', () => {
		expect(waiverCents(27000, 1000)).toBe(2700);
		expect(waiverCents(12345, 1000)).toBe(1235); // 1234.5 rounds up
		expect(waiverCents(12345, 750)).toBe(926); // 925.875
		expect(waiverCents(-500, 1000)).toBe(0);
		expect(waiverCents(10000, 20000)).toBe(10000); // never more than 100%
		expect(waiverLabel('Damage waiver', 1000, 27000, 'USD')).toBe('Damage waiver (10% of the rental, $270.00)');
		expect(waiverLabel('  ', 1250, 27000, 'USD')).toBe('Damage waiver (12.5% of the rental, $270.00)');
	});
	it('the setting: off by default; added by itself only when asked and only without a valid certificate', () => {
		expect(waiverSetting({})).toEqual({ bp: 0, name: 'Damage waiver', auto: false });
		const on = waiverSetting({ waiver_pct: 10, waiver_label: 'Loss and damage waiver', waiver_auto: true });
		expect(on).toEqual({ bp: 1000, name: 'Loss and damage waiver', auto: true });
		expect(autoWaiver(on, null)).toBe(true); // no Insurance plugin: no certificate
		expect(autoWaiver(on, false)).toBe(true);
		expect(autoWaiver(on, true)).toBe(false);
		expect(autoWaiver({ ...on, auto: false }, false)).toBe(false);
		expect(autoWaiver({ ...on, bp: 0 }, false)).toBe(false);
	});
});

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('waiver'));
	setPluginSource(() => [pricing, insurance]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	await setEnabled('pricing', true, 1, s);
	await setEnabled('insurance', true, 1, s);
});

const SETTINGS = { tax_pct: 8.25, waiver_pct: 10, waiver_label: 'Damage waiver', waiver_auto: false };
async function hook(extra: Record<string, unknown> = {}): Promise<HookContext> {
	return { db: pluginDb(s), core: coreFor(1, s), now: new Date(), staffId: 1, settings: { ...(await settingsFor('pricing', s)), ...SETTINGS, ...extra }, zone: 'UTC' };
}
async function page(f: Record<string, string | number>, extra: Record<string, unknown> = {}): Promise<PageContext & { form: FormData }> {
	const form = new FormData();
	for (const [k, v] of Object.entries(f)) form.set(k, String(v));
	return { ...(await hook(extra)), url: new URL('http://x/p/pricing/invoice'), staffId: 1, staffRole: 'admin', terms: {}, form };
}
const act = pricing.pages!.invoice.actions!;
const borrower = async (name: string) => Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, '', ${new Date().toISOString()})`, s)).lastInsertRowid);
async function setup() {
	const m = await modelId('Cinema Camera', 'Cameras', s);
	for (const code of Array.from({ length: 12 }, (_, i) => `CAM${i + 1}`)) await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${code}, 'in_service', ${new Date().toISOString()})`, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '4115' FROM models WHERE id = ${m}`, s);
	return m;
}
const pickupAt = () => {
	const d = new Date(Date.now() + 2 * 86_400_000);
	d.setUTCMinutes(0, 0, 0);
	return d;
};
async function booking(who: number, m: number, qty = 2, days = 3) {
	const pickup = pickupAt();
	const r = await createBooking({ borrowerId: who, pickupAt: pickup, returnAt: new Date(pickup.getTime() + days * 86_400_000), lines: [{ target: { modelId: m }, qty }], staffId: 1 }, s);
	if (!r.ok) throw new Error(JSON.stringify(r.problems));
	return { id: r.id, pickup, ret: new Date(pickup.getTime() + days * 86_400_000) };
}
const linesOf = (id: number) => all<{ kind: string; label: string; unit_cents: number; amount_cents: number }>(sql`SELECT kind, label, unit_cents, amount_cents FROM p_pricing_lines WHERE invoice_id = ${id} AND proposed = 0 ORDER BY sort, id`, s);
const inv = (id: number) => get<{ subtotal_cents: number; tax_cents: number; total_cents: number; waiver_bp: number | null }>(sql`SELECT subtotal_cents, tax_cents, total_cents, waiver_bp FROM p_pricing_invoices WHERE id = ${id}`, s);
const cert = (who: number, expires: string) =>
	run(sql`INSERT INTO p_insurance_certs (holder, holder_id, insurer, policy, coverage_cents, expires_on, file_name, added_at) VALUES ('borrower', ${who}, 'Harbor Mutual', 'P-1', 10000000, ${expires}, '', ${new Date().toISOString()})`, s);
/** The sums every invoice must hold to: its lines add up to the subtotal, the tax is the rate on that, the total both. */
async function addsUp(id: number) {
	const ls = await linesOf(id);
	const i = (await inv(id))!;
	const sub = ls.reduce((n, l) => n + l.amount_cents, 0);
	expect(i.subtotal_cents).toBe(sub);
	expect(i.tax_cents).toBe(taxAtMp(sub, 8250));
	expect(i.total_cents).toBe(sub + i.tax_cents);
}

describe('the waiver on an invoice', () => {
	it('staff add it to a draft: 10% of the rental, taxed with it; worked out again when the rental changes; taken off', async () => {
		const m = await setup();
		const who = await borrower('Cy Walker');
		const made = await createInvoice(await hook(), (await booking(who, m)).id);
		if (!made.ok) throw new Error(made.message);
		expect((await linesOf(made.id)).some((l) => l.kind === 'waiver')).toBe(false); // off unless asked
		expect(await act.waiver(await page({ id: made.id, on: 'yes' }))).toMatchObject({ ok: true, message: 'Damage waiver added.' });
		// 2 × 3 days × $41.15 = $246.90; the waiver $24.69; tax 8.25% on $271.59 = $22.41 (22.406…).
		let w = (await linesOf(made.id)).find((l) => l.kind === 'waiver')!;
		expect(w).toMatchObject({ unit_cents: 2469, amount_cents: 2469, label: 'Damage waiver (10% of the rental, $246.90)' });
		expect(await inv(made.id)).toMatchObject({ subtotal_cents: 27159, tax_cents: 2241, total_cents: 29400, waiver_bp: 1000 });
		await addsUp(made.id);
		// A day rate changed and the draft recalculated: the waiver follows the rental.
		await run(sql`UPDATE record_fields SET value = '5000' WHERE field = 'day_rate'`, s);
		expect(await act.recalc(await page({ id: made.id }))).toMatchObject({ ok: true });
		w = (await linesOf(made.id)).find((l) => l.kind === 'waiver')!;
		expect(w).toMatchObject({ amount_cents: 3000, label: 'Damage waiver (10% of the rental, $300.00)' });
		await addsUp(made.id);
		// Taken off with its own button, or by removing its line: either way it stays off when recalculated.
		expect(await act.waiver(await page({ id: made.id, on: 'no' }))).toMatchObject({ ok: true });
		expect((await linesOf(made.id)).some((l) => l.kind === 'waiver')).toBe(false);
		expect(await act.waiver(await page({ id: made.id, on: 'yes' }))).toMatchObject({ ok: true });
		const line = await get<{ id: number }>(sql`SELECT id FROM p_pricing_lines WHERE invoice_id = ${made.id} AND kind = 'waiver'`, s);
		expect(await act.removeLine(await page({ id: made.id, line: line!.id }))).toMatchObject({ ok: true });
		expect(await act.recalc(await page({ id: made.id }))).toMatchObject({ ok: true });
		expect(await inv(made.id)).toMatchObject({ waiver_bp: null, subtotal_cents: 30000 });
		expect((await linesOf(made.id)).some((l) => l.kind === 'waiver')).toBe(false);
		// It can't be typed in as an ordinary charge, and needs a percent set.
		expect(await act.addLine(await page({ id: made.id, kind: 'waiver', amount: '10.00' }))).toMatchObject({ ok: false });
		expect(await act.waiver(await page({ id: made.id, on: 'yes' }, { waiver_pct: 0 }))).toMatchObject({ ok: false });
	});
	it('a second invoice for added days carries the first one’s waiver; counter staff can’t take the rental line off', async () => {
		const m = await setup();
		const who = await borrower('Di Lane');
		const bk = await booking(who, m, 2, 3);
		const made = await createInvoice(await hook(), bk.id);
		if (!made.ok) throw new Error(made.message);
		const rental = await get<{ id: number }>(sql`SELECT id FROM p_pricing_lines WHERE invoice_id = ${made.id} AND kind = 'rental'`, s);
		const staff = { ...(await page({ id: made.id, line: rental!.id })), staffRole: 'staff' as const };
		expect(await act.removeLine(staff)).toMatchObject({ ok: false, message: expect.stringContaining('Only an administrator') });
		expect(await act.waiver(await page({ id: made.id, on: 'yes' }))).toMatchObject({ ok: true });
		expect((await issueInvoice(await page({ id: made.id }), made.id)).ok).toBe(true);
		// Brought back 3 days later: the second invoice bills those days and the same 10% waiver on them.
		await run(sql`UPDATE bookings SET return_at = ${new Date(bk.ret.getTime() + 3 * 86_400_000).toISOString()} WHERE id = ${bk.id}`, s);
		const more = await createInvoice(await hook(), bk.id, { followUp: true });
		if (!more.ok) throw new Error(more.message);
		expect(more.id).not.toBe(made.id);
		const ls = await linesOf(more.id);
		const rent = ls.filter((l) => l.kind === 'rental').reduce((n, l) => n + l.amount_cents, 0);
		expect(rent).toBeGreaterThan(0);
		expect(ls.find((l) => l.kind === 'waiver')?.amount_cents).toBe(Math.round(rent / 10));
		await addsUp(more.id);
	});
	it('added by itself to new invoices, but not for a customer with a valid certificate of insurance', async () => {
		const m = await setup();
		const auto = { waiver_auto: true };
		const none = await borrower('No Certificate');
		const covered = await borrower('Valid Certificate');
		const lapsed = await borrower('Expired Certificate');
		await cert(covered, '2099-12-31');
		await cert(lapsed, '2020-01-31');
		const a = await createInvoice(await hook(auto), (await booking(none, m, 1)).id);
		const b = await createInvoice(await hook(auto), (await booking(covered, m, 1)).id);
		const c = await createInvoice(await hook(auto), (await booking(lapsed, m, 1)).id);
		if (!a.ok || !b.ok || !c.ok) throw new Error('no invoice');
		expect((await linesOf(a.id)).find((l) => l.kind === 'waiver')).toMatchObject({ amount_cents: 1235 }); // 10% of $123.45
		expect((await linesOf(b.id)).some((l) => l.kind === 'waiver')).toBe(false);
		expect((await linesOf(c.id)).find((l) => l.kind === 'waiver')).toMatchObject({ amount_cents: 1235 });
		for (const id of [a.id, b.id, c.id]) await addsUp(id);
		// Off in the settings: nobody gets it by itself.
		const d = await createInvoice(await hook({ waiver_auto: false }), (await booking(none, m, 1)).id);
		if (!d.ok) throw new Error(d.message);
		expect((await linesOf(d.id)).some((l) => l.kind === 'waiver')).toBe(false);
	});
	it('an issued invoice keeps its waiver as printed', async () => {
		const m = await setup();
		const who = await borrower('Cy Walker');
		const bk = await booking(who, m);
		const made = await createInvoice(await hook({ waiver_auto: true }), bk.id);
		if (!made.ok) throw new Error(made.message);
		expect(await issueInvoice(await hook(), made.id)).toMatchObject({ ok: true });
		const before = { lines: await linesOf(made.id), sums: await inv(made.id) };
		await run(sql`UPDATE record_fields SET value = '9999' WHERE field = 'day_rate'`, s);
		await priceBooking(await hook({ waiver_pct: 25 }), made.id, bk.id).catch(() => null);
		// priceBooking is never offered on an issued invoice; even run, the totals pass leaves the waiver alone.
		const after = await linesOf(made.id);
		expect(after.find((l) => l.kind === 'waiver')).toEqual(before.lines.find((l) => l.kind === 'waiver'));
		expect(await act.waiver(await page({ id: made.id, on: 'no' }))).toMatchObject({ ok: false });
	});
});

describe('the Storefront’s waiver is the same line', () => {
	it('a shop order’s invoice has the cart’s waiver and total, and matches the waiver staff add', async () => {
		const m = await setup();
		const shopper = await borrower('Shop Customer');
		const counter = await borrower('Counter Customer');
		const bk = await booking(shopper, m);
		const args = { lines: [{ modelId: m, qty: 2 }], pickupAt: bk.pickup.toISOString(), returnAt: bk.ret.toISOString(), waiverBp: 1000, depositBp: 2500 };
		const cart = (await priceCart(await hook(), args)) as CartPrice;
		const made = await invoiceForBooking(await hook({ waiver_auto: true, waiver_pct: 15 }), { bookingId: bk.id, waiverBp: 1000, waiverLabel: 'Damage waiver', depositBp: 2500 });
		expect(made).toMatchObject({ ok: true, issued: true, totalCents: cart.totalCents, depositCents: cart.depositCents });
		const shop = await linesOf((made as { id: number }).id);
		const w = shop.filter((l) => l.kind === 'waiver');
		expect(w).toHaveLength(1); // the shop's choice, never the counter's setting as well
		expect(w[0]).toMatchObject({ amount_cents: cart.waiverCents, label: 'Damage waiver (10% of the rental, $246.90)' });
		expect(sumLinesAt(shop.map((l) => l.amount_cents), 8250, 'USD').total).toBe(cart.totalCents);
		// The same gear for the same days at the counter, with the 10% waiver added by staff: the same line, the same total.
		const other = await createInvoice(await hook(), (await booking(counter, m)).id);
		if (!other.ok) throw new Error(other.message);
		expect(await act.waiver(await page({ id: other.id, on: 'yes' }))).toMatchObject({ ok: true });
		const counterLine = (await linesOf(other.id)).find((l) => l.kind === 'waiver')!;
		expect({ amount: counterLine.amount_cents, label: counterLine.label }).toEqual({ amount: w[0].amount_cents, label: w[0].label });
		expect((await inv(other.id))!.total_cents).toBe(cart.totalCents);
		// Chosen their own certificate at the shop: no waiver at all, even with the counter setting on by itself.
		const own = await invoiceForBooking(await hook({ waiver_auto: true }), { bookingId: (await booking(shopper, m)).id, waiverBp: 0, depositBp: 0 });
		expect((await linesOf((own as { id: number }).id)).some((l) => l.kind === 'waiver')).toBe(false);
	});

	it('one waiver: the shop and its kiosks use Pricing’s percent and name; an old shop setting is moved once', async () => {
		const shopCtx = () => ({ settings: {}, core: coreFor(null, s) });
		// Pricing's waiver at 0 (off): the shop offers none, whatever it charged before by default.
		expect(await shopFor(shopCtx(), 'Shop')).toMatchObject({ waiverPct: 0, waiverLabel: 'Damage waiver' });
		// Set in Pricing: the shop charges the same.
		await run(sql`UPDATE plugin_state SET settings = ${JSON.stringify({ waiver_pct: 12, waiver_label: 'Loss and damage waiver' })} WHERE id = 'pricing'`, s);
		expect(await shopFor(shopCtx(), 'Shop')).toMatchObject({ waiverPct: 12, waiverLabel: 'Loss and damage waiver' });
		// An old Storefront setting (from before it had none) is moved into Pricing's when Pricing's is 0, then gone.
		await run(sql`UPDATE plugin_state SET settings = ${JSON.stringify({ waiver_pct: 0 })} WHERE id = 'pricing'`, s);
		await run(sql`INSERT INTO plugin_state (id, enabled, settings, migrated, updated_at) VALUES ('storefront', 0, ${JSON.stringify({ company: 'Tide', waiver_pct: 7.5, waiver_label: 'Cover' })}, '[]', ${new Date().toISOString()})`, s);
		expect(await shopFor(shopCtx(), 'Shop')).toMatchObject({ waiverPct: 7.5, waiverLabel: 'Cover' });
		expect(waiverSetting(await settingsFor('pricing', s))).toMatchObject({ bp: 750, name: 'Cover' });
		expect(JSON.parse((await get<{ settings: string }>(sql`SELECT settings FROM plugin_state WHERE id = 'storefront'`, s))!.settings)).toEqual({ company: 'Tide' });
		// Read once: Pricing's own change wins from then on, 0 included.
		await run(sql`UPDATE plugin_state SET settings = ${JSON.stringify({ waiver_pct: 0 })} WHERE id = 'pricing'`, s);
		expect(await shopFor(shopCtx(), 'Shop')).toMatchObject({ waiverPct: 0 });
		// Pricing not installed: the shop's own default, none.
		await setEnabled('pricing', false, 1, s);
		expect((await shopFor(shopCtx(), 'Shop')).waiverPct).toBe(0);
	});
});
