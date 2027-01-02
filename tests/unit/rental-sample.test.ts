// A new rental house's sample (Setup → Rental house → "Start with sample gear, one company and one open invoice"):
// it installs Pricing, CRM and Storefront and makes gear with day rates, a customer at a company, a rental going out
// today and one issued invoice. "Remove the sample" takes away exactly that: what was there before stays.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { dayAt } from '../../src/lib/format';
import { enabledPlugins, setPluginSource } from '../../src/lib/server/plugins';
import { installRentalPlugins, makeGearSample, makeRentalSample, removeRentalSample, sampleOf, sampleRemovalPlan, sampleTimes, SAMPLE_COMPANY, SAMPLE_CUSTOMER, SAMPLE_GEAR } from '../../src/lib/server/sample';
import { setSetting } from '../../src/lib/server/settings';
import { crm } from '../../src/plugins/crm/index';
import { pricing } from '../../src/plugins/pricing/index';
import { storefront } from '../../src/plugins/storefront/index';
import { templateFor } from '../../src/lib/templates';
import { freshWhere } from '../fresh-db';

let s: Store;
let staff: number;
beforeEach(async () => {
	s = await openStore(await freshWhere('sample'));
	setPluginSource(() => [crm, pricing, storefront]);
	staff = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Owner', 'o@example.org', 'x', 'admin', ${new Date().toISOString()})`, s)).lastInsertRowid);
	await setSetting('terms', JSON.stringify(templateFor('rental')!.terms), s);
	for (const m of templateFor('rental')!.models) await modelId(m.name, m.category, s);
});

const n = async (q: ReturnType<typeof sql>) => Number((await get<{ n: number }>(q, s))?.n ?? 0);
const on = async () => (await enabledPlugins(s)).map((p) => p.plugin.id).sort();

describe('the rental sample', () => {
	it('without the tick, the rental template installs Pricing and CRM only', async () => {
		await installRentalPlugins(false, staff, s);
		expect(await on()).toEqual(['crm', 'pricing']);
	});

	it('makes gear with day rates, a customer at a company, a rental going out today and one issued invoice', async () => {
		const made = await makeRentalSample(staff, new Date(), s);
		expect(await on()).toEqual(['crm', 'pricing', 'storefront']);
		expect(made.items.length).toBe(SAMPLE_GEAR.reduce((x, g) => x + g.items, 0));
		expect(await n(sql`SELECT count(*) AS n FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate'`)).toBe(SAMPLE_GEAR.length);
		const b = await get<{ status: string; pickup_at: string; borrower: string }>(sql`SELECT b.status, b.pickup_at, br.name AS borrower FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ${made.booking}`, s);
		expect(b?.status).toBe('reserved');
		expect(b?.borrower).toBe(SAMPLE_CUSTOMER);
		expect(b!.pickup_at).toBe(sampleTimes(new Date()).pickupAt.toISOString());
		expect((await get<{ name: string }>(sql`SELECT name FROM p_crm_companies WHERE id = ${made.company}`, s))?.name).toBe(SAMPLE_COMPANY);
		expect((await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM p_crm_contacts WHERE id = ${made.contact}`, s))?.borrower_id).toBe(made.borrower);
		const inv = await get<{ status: string; number: string; total_cents: number; booking_id: number }>(sql`SELECT status, number, total_cents, booking_id FROM p_pricing_invoices WHERE id = ${made.invoice}`, s);
		expect(inv?.status).toBe('open');
		expect(inv?.number).toMatch(/^INV-/);
		expect(inv!.total_cents).toBeGreaterThan(0);
		expect(inv?.booking_id).toBe(made.booking);
		// Billed to the company, through the CRM.
		expect((await get<{ name: string }>(sql`SELECT name FROM p_crm_bills WHERE invoice_id = ${made.invoice}`, s))?.name).toBe(SAMPLE_COMPANY);
		expect(await sampleOf(s)).toEqual(made);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('books the sample rental at 9 AM today and back at 5 PM two days on, not at the minute of setup', () => {
		const at = new Date('2026-12-10T02:39:17Z');
		const { pickupAt, returnAt } = sampleTimes(at);
		expect(pickupAt.toISOString()).toBe(dayAt(at, 0, 9).toISOString());
		expect(returnAt.toISOString()).toBe(dayAt(at, 2, 17).toISOString());
		expect(pickupAt.getUTCMinutes()).toBe(0);
		expect(returnAt.getTime() - pickupAt.getTime()).toBeGreaterThan(86_400_000);
	});

	it('removes all of it when nothing else uses it: the owner’s own gear, customer and rental stay', async () => {
		// The owner's own things: a model of their own, an item and a rental of it.
		const tripod = await modelId('Tripod', 'Grip', s);
		const [mine] = await addItems(tripod, 1, [], null, s);
		const ada = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s)).lastInsertRowid);
		const made = await makeRentalSample(staff, new Date(), s);
		const own = await createBooking({ borrowerId: ada, pickupAt: new Date(Date.now() + 5 * 86_400_000), returnAt: new Date(Date.now() + 6 * 86_400_000), lines: [{ target: { modelId: tripod }, qty: 1 }], staffId: staff }, s);
		expect(own.ok).toBe(true);
		const plan = (await sampleRemovalPlan(s))!;
		expect(plan.invoices.going).toHaveLength(1);
		expect(plan.invoices.kept).toEqual([]);
		expect(plan.models.map((m) => m.going.length)).toEqual(SAMPLE_GEAR.map((g) => g.items));
		expect(plan.models.every((m) => m.rate?.going && !m.kept.length && !m.why.length)).toBe(true);
		expect(plan.customer).toEqual({ name: SAMPLE_CUSTOMER, going: true });
		expect(plan.company).toEqual({ name: SAMPLE_COMPANY, going: true });
		const r = await removeRentalSample(staff, s);
		expect(r.ok).toBe(true);
		expect(r.message).toMatch(/^The sample is removed: 16 items, 5 day rates, 5 listings on the shop, invoice INV-\S+, Bright Lane Films \(sample\), rental #\d+, Jordan Lee \(sample\)\. Pricing/);
		expect(await sampleOf(s)).toBeNull();
		expect(await n(sql`SELECT count(*) AS n FROM bookings WHERE id = ${made.booking}`)).toBe(0);
		expect(await n(sql`SELECT count(*) AS n FROM borrowers WHERE id = ${made.borrower}`)).toBe(0);
		expect(await n(sql`SELECT count(*) AS n FROM p_pricing_invoices`)).toBe(0);
		expect(await n(sql`SELECT count(*) AS n FROM p_crm_companies`)).toBe(0);
		expect(await n(sql`SELECT count(*) AS n FROM p_crm_contacts`)).toBe(0);
		expect(await n(sql`SELECT count(*) AS n FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate'`)).toBe(0);
		// What was the owner's is all still here, and the template's models too.
		expect((await all<{ id: number }>(sql`SELECT id FROM items`, s)).map((x) => x.id)).toEqual([mine]);
		expect(await n(sql`SELECT count(*) AS n FROM borrowers WHERE id = ${ada}`)).toBe(1);
		expect(await n(sql`SELECT count(*) AS n FROM bookings`)).toBe(1);
		expect(await n(sql`SELECT count(*) AS n FROM models`)).toBe(6);
		expect(await on()).toEqual(['crm', 'pricing', 'storefront']);
		expect(await removeRentalSample(staff, s)).toEqual({ ok: false, message: 'There is no sample to remove.' });
		expect(await sampleRemovalPlan(s)).toBeNull();
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('puts its gear on the shop, and takes those listings off again with the sample', async () => {
		const made = await makeRentalSample(staff, new Date(), s);
		expect(made.listed).toHaveLength(SAMPLE_GEAR.length);
		const shop = await all<{ target: string; blurb: string }>(sql`SELECT target, blurb FROM p_storefront_products ORDER BY id`, s);
		expect(shop.map((r) => r.blurb)).toEqual(SAMPLE_GEAR.map((g) => g.blurb));
		const plan = (await sampleRemovalPlan(s))!;
		expect(plan.models.every((m) => m.shop && !m.why.length)).toBe(true);
		const r = await removeRentalSample(staff, s);
		expect(r.ok && r.message).toContain(`${SAMPLE_GEAR.length} listings on the shop`);
		expect(await n(sql`SELECT count(*) AS n FROM p_storefront_products`)).toBe(0);
	});

	it('keeps the items and day rate of a model another rental books or the shop lists, and says why', async () => {
		const made = await makeRentalSample(staff, new Date(), s);
		const ada = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s)).lastInsertRowid);
		const stand = await modelId('C-stand', 'Grip', s);
		const panel = await modelId('LED panel kit', 'Lighting', s);
		const own = await createBooking({ borrowerId: ada, pickupAt: new Date(Date.now() + 5 * 86_400_000), returnAt: new Date(Date.now() + 6 * 86_400_000), lines: [{ target: { modelId: stand }, qty: 2 }], staffId: staff }, s);
		if (!own.ok) throw new Error('own rental not booked');
		// The owner rewrote the panel's listing on the shop: it is theirs now.
		await run(sql`UPDATE record_fields SET value = 'Our own words' WHERE plugin = 'storefront' AND field = 'shop_description' AND entity_id = ${panel}`, s);
		// A day rate changed since is the owner's now, and stays.
		const lens = await modelId('Prime lens set', 'Lenses', s);
		await run(sql`UPDATE record_fields SET value = '17500' WHERE plugin = 'pricing' AND field = 'day_rate' AND entity = 'model' AND entity_id = ${lens}`, s);
		const plan = (await sampleRemovalPlan(s))!;
		const by = (name: string) => plan.models.find((m) => m.name === name)!;
		expect(by('C-stand')).toMatchObject({ going: [], rate: { cents: 1000, going: false } });
		expect(by('C-stand').kept).toHaveLength(6);
		expect(by('C-stand').why).toEqual([`rental #${own.id} books it`]);
		expect(by('LED panel kit')).toMatchObject({ going: [], why: ['it is on the shop'], rate: { going: false } });
		expect(by('Prime lens set')).toMatchObject({ rate: { cents: 17500, going: false }, why: ['its day rate was changed since'] });
		expect(by('Prime lens set').going).toHaveLength(1);
		expect(by('Cinema camera body')).toMatchObject({ why: [], rate: { going: true } });
		const r = await removeRentalSample(staff, s);
		expect(r.ok).toBe(true);
		expect(r.message).toContain(`C-stand: 6 items and its day rate (rental #${own.id} books it)`);
		expect(r.message).toContain('LED panel kit: 3 items and its day rate (it is on the shop)');
		expect(r.message).toContain('Prime lens set: its day rate (its day rate was changed since)');
		// The rental, its invoice, the customer and the company went; the C-stands and panels stay with their prices.
		expect(await n(sql`SELECT count(*) AS n FROM bookings WHERE id = ${made.booking}`)).toBe(0);
		expect(await n(sql`SELECT count(*) AS n FROM items WHERE model_id = ${stand}`)).toBe(6);
		expect(await n(sql`SELECT count(*) AS n FROM items WHERE model_id = ${panel}`)).toBe(3);
		expect(await n(sql`SELECT count(*) AS n FROM items WHERE model_id = ${lens}`)).toBe(0);
		expect(await n(sql`SELECT count(*) AS n FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate'`)).toBe(3);
		expect(await n(sql`SELECT count(*) AS n FROM items`)).toBe(9);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('keeps an invoice with a payment on it, and the rental, customer, company and gear it bills', async () => {
		const made = await makeRentalSample(staff, new Date(), s);
		// The sample camera handed over, then $100.00 taken on the sample invoice.
		const cam = await get<{ code: string }>(sql`SELECT i.code FROM items i JOIN models m ON m.id = i.model_id WHERE m.name = 'Cinema camera body' ORDER BY i.code LIMIT 1`, s);
		expect((await scanOut(made.booking, cam!.code, staff, new Date(Math.max(Date.now(), sampleTimes(new Date()).pickupAt.getTime())), s)).ok).toBe(true);
		await run(sql`INSERT INTO p_pricing_payments (invoice_id, provider, provider_ref, amount_cents, currency, at) VALUES (${made.invoice}, 'cash', 'x1', 10000, 'USD', ${new Date().toISOString()})`, s);
		const plan = (await sampleRemovalPlan(s))!;
		expect(plan.bookingKept).toBe(true);
		expect(plan.invoices.going).toEqual([]);
		expect(plan.invoices.kept).toHaveLength(1);
		expect(plan.invoices.kept[0].payments).toBe(1);
		expect(plan.customer?.going).toBe(false);
		expect(plan.company?.going).toBe(false);
		// The sample rental stays, so the models on it are in use: their items and rates stay.
		expect(plan.models.find((m) => m.name === 'Cinema camera body')!.why).toEqual([`rental #${made.booking} books it`]);
		expect(plan.models.find((m) => m.name === 'C-stand')!.why).toEqual([]);
		const r = await removeRentalSample(staff, s);
		expect(r.ok).toBe(true);
		expect(r.message).toMatch(/Kept: invoice INV-\S+, with \$\d[\d,.]* paid on it; rental #\d+, Jordan Lee \(sample\) and Bright Lane Films \(sample\), which that invoice bills; Cinema camera body: 2 items and its day rate/);
		expect(await n(sql`SELECT count(*) AS n FROM p_pricing_payments`)).toBe(1);
		expect(await n(sql`SELECT count(*) AS n FROM p_pricing_invoices WHERE id = ${made.invoice}`)).toBe(1);
		expect(await n(sql`SELECT count(*) AS n FROM bookings WHERE id = ${made.booking} AND status = 'out'`)).toBe(1);
		expect(await n(sql`SELECT count(*) AS n FROM assignments WHERE booking_id = ${made.booking} AND in_at IS NULL`)).toBe(1);
		expect(await n(sql`SELECT count(*) AS n FROM borrowers WHERE id = ${made.borrower}`)).toBe(1);
		expect(await n(sql`SELECT count(*) AS n FROM p_crm_companies WHERE id = ${made.company}`)).toBe(1);
		// Camera and battery (on the kept rental) stay; the other three models' sample items and rates go.
		expect(await n(sql`SELECT count(*) AS n FROM items`)).toBe(6);
		expect(await n(sql`SELECT count(*) AS n FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate'`)).toBe(2);
		expect(await sampleOf(s)).toBeNull();
		expect(await verifyLedger(s)).toEqual([]);
	});
});

describe('a sample for a school or a library', () => {
	it('two labeled items of each starter model and a checkout going out today; removing it leaves what is theirs', async () => {
		const tpl = templateFor('high_school')!;
		await setSetting('terms', JSON.stringify(tpl.terms), s);
		const made = (await makeGearSample('high_school', staff, new Date(), s))!;
		expect(await on()).toEqual([]);
		expect(made.items).toHaveLength(tpl.models.length * 2);
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${made.items[0]}`, s))!.code;
		expect(await scanOut(made.booking, code, staff, undefined, s)).toMatchObject({ ok: true });
		const mine = await modelId('My own camera', 'Cameras', s);
		await addItems(mine, 1, [], null, s);
		const r = await removeRentalSample(staff, s);
		expect(r.ok && r.message).toBe(`The sample is removed: ${made.items.length} items, ${tpl.terms.booking.toLowerCase()} #${made.booking}, ${SAMPLE_CUSTOMER}.`);
		expect([await n(sql`SELECT count(*) AS n FROM items`), await n(sql`SELECT count(*) AS n FROM bookings`), await n(sql`SELECT count(*) AS n FROM borrowers`)]).toEqual([1, 0, 0]);
		expect(await sampleOf(s)).toBeNull();
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('an empty start has nothing to make a sample from', async () => {
		expect(await makeGearSample('empty', staff, new Date(), s)).toBeNull();
	});
});
