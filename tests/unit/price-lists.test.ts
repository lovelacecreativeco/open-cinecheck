// Price lists (Pricing): a percent off day rates, with its own percent for a category; a person's own list comes
// before their company's; each rental line says which list priced it; an issued invoice keeps what it printed when the
// list changes later, while a draft takes the change when recalculated; quotes are priced the same way; only
// administrators change or give lists; a shop order is priced at the day rates the shop showed.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { borrowerNotices, pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { bulkFields, fieldViews, setField } from '../../src/lib/server/record-fields';
import { coreFor } from '../../src/lib/server/plugin-core';
import { crm, saveCompany, saveContact } from '../../src/plugins/crm/index';
import { readCompany } from '../../src/plugins/crm/crm';
import { pricing, createInvoice, issueInvoice, priceBooking } from '../../src/plugins/pricing/index';
import { createQuote, quoteActions, quoteLines } from '../../src/plugins/pricing/quotes';
import { invoiceForBooking } from '../../src/plugins/pricing/services';
import { listActions, listOf, listRate, listWords, offFor, priced, rateName, readPercent, listsPage } from '../../src/plugins/pricing/lists';
import type { HookContext, PageContext } from '../../src/lib/plugin-api';
import { pdfText } from '../helpers/pdf-text';
import { freshWhere } from '../fresh-db';

describe('the math (pure)', () => {
	it('a percent off, rounded to the cent; a category’s own percent; the words', () => {
		expect(listRate(4500, 1500)).toBe(3825);
		expect(listRate(1999, 1250)).toBe(1749); // 17.49125
		expect(listRate(4500, 0)).toBe(4500);
		expect(listRate(4500, 10000)).toBe(0);
		expect(listRate(4500, 20000)).toBe(0); // never below nothing
		expect(listRate(125000, 1500, 'JPY')).toBe(106300); // whole yen: ¥1,062.50 → ¥1,063
		const l = { off_bp: 1500, cats: { 7: 2000, 9: 0 } };
		expect(offFor(l, 7)).toBe(2000);
		expect(offFor(l, 9)).toBe(0);
		expect(offFor(l, 8)).toBe(1500);
		expect(offFor(l, null)).toBe(1500);
		expect(rateName('Production house')).toBe('the Production house rate');
		expect(rateName('Student rate')).toBe('the Student rate');
		expect(listWords('Production house', 1500, 4500, 'USD')).toBe('at the Production house rate, 15% off $45.00');
		expect(listWords('Partner 12.5%', 1250, 4500, 'USD')).toBe('at the Partner 12.5% rate, 12.5% off $45.00');
		const list = { id: 1, name: 'Production house', ...l };
		expect(priced(4500, list, 7, 'USD')).toEqual({ dayCents: 3600, words: 'at the Production house rate, 20% off $45.00' });
		expect(priced(4500, list, 9, 'USD')).toEqual({ dayCents: 4500, words: '' });
		expect(priced(null, list, 7, 'USD')).toEqual({ dayCents: null, words: '' });
		expect(priced(4500, null, 7, 'USD')).toEqual({ dayCents: 4500, words: '' });
	});
	it('a percent typed: 0 to 100, at most two decimals', () => {
		expect(readPercent('15')).toBe(1500);
		expect(readPercent('12.5')).toBe(1250);
		expect(readPercent(' 15 % ')).toBe(1500);
		expect(readPercent('0')).toBe(0);
		expect(readPercent('100')).toBe(10000);
		for (const bad of ['', '101', '-5', '1.234', 'ten', '15,5']) expect(readPercent(bad)).toBeNull();
	});
});

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('price-lists'));
	setPluginSource(() => [crm, pricing]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	await setEnabled('pricing', true, 1, s);
	await setEnabled('crm', true, 1, s);
});

const form = (v: Record<string, string | number>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, String(x));
	return f;
};
const now = () => new Date();
async function hook(): Promise<HookContext> {
	return { db: pluginDb(s), core: coreFor(1, s), now: now(), staffId: 1, settings: await settingsFor('pricing', s), zone: 'UTC' };
}
async function page(f: Record<string, string | number> = {}, role: 'admin' | 'staff' = 'admin', path = '/p/pricing/price-lists'): Promise<PageContext & { form: FormData }> {
	return { ...(await hook()), url: new URL(`http://x${path}`), staffId: 1, staffRole: role, terms: {}, form: form(f) };
}
const borrower = async (name: string) => Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, '', ${now().toISOString()})`, s)).lastInsertRowid);
const rate = (m: number, cents: number) => run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, ${String(cents)} FROM models WHERE id = ${m}`, s);

async function catalog() {
	const cam = await modelId('Cinema Camera', 'Cameras', s);
	const light = await modelId('LED Panel', 'Lighting', s);
	for (const [m, code] of [[cam, 'CAM1'], [cam, 'CAM2'], [cam, 'CAM3'], [light, 'LED1'], [light, 'LED2'], [light, 'LED3'], [light, 'LED4']] as const)
		await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${code}, 'in_service', ${now().toISOString()})`, s);
	await rate(cam, 4500);
	await rate(light, 2000);
	const lighting = (await get<{ id: number }>(sql`SELECT id FROM categories WHERE name = 'Lighting'`, s))!.id;
	return { cam, light, lighting };
}
async function booking(who: number, c: { cam: number; light: number }, days = 3) {
	const pickup = new Date(Date.now() + 2 * 86_400_000);
	pickup.setUTCMinutes(0, 0, 0);
	const r = await createBooking({ borrowerId: who, pickupAt: pickup, returnAt: new Date(pickup.getTime() + days * 86_400_000), lines: [{ target: { modelId: c.cam }, qty: 1 }, { target: { modelId: c.light }, qty: 2 }], staffId: 1 }, s);
	if (!r.ok) throw new Error(JSON.stringify(r.problems));
	return r.id;
}
async function makeList(name: string, pct: string) {
	const r = await listActions.make(await page({ name, pct }));
	const id = Number(/id=(\d+)/.exec(String(r.redirect))?.[1]);
	if (!id) throw new Error(JSON.stringify(r));
	return id;
}
async function companyWith(name: string, people: number[]) {
	const r = readCompany(form({ name, address: '1 Pier Rd', tax_id: '', phone: '', email: '', website: '' }));
	if (!r.ok) throw new Error('company');
	const co = await saveCompany(await hook(), null, r.value);
	if (!co.ok) throw new Error('company');
	for (const b of people) await saveContact(await hook(), null, { name: `Contact ${b}`, role: '', phone: '', email: '', notes: '', company_id: co.id, borrower_id: b });
	return co.id;
}
const invoiceLines = (id: number) => all<{ kind: string; label: string; qty: number; unit_cents: number; amount_cents: number }>(sql`SELECT kind, label, qty, unit_cents, amount_cents FROM p_pricing_lines WHERE invoice_id = ${id} ORDER BY sort, id`, s);
const invoice = (id: number) => get<{ subtotal_cents: number; tax_cents: number; total_cents: number; status: string; kept: string | null }>(sql`SELECT subtotal_cents, tax_cents, total_cents, status, kept FROM p_pricing_invoices WHERE id = ${id}`, s);

async function world() {
	const c = await catalog();
	const house = await makeList('Production house', '15');
	expect(await listActions.cat(await page({ id: house, category: c.lighting, pct: '20' }))).toMatchObject({ ok: true });
	const student = await makeList('Student rate', '50');
	const ada = await borrower('Ada Park');
	const ben = await borrower('Ben Ortiz');
	const cy = await borrower('Cy Walker');
	const co = await companyWith('Tide Films', [ada, ben]);
	expect(await listActions.give(await page({ holder: 'company', holder_id: co, list: house }))).toMatchObject({ ok: true });
	expect(await listActions.give(await page({ holder: 'borrower', holder_id: ada, list: student }))).toMatchObject({ ok: true });
	return { ...c, house, student, ada, ben, cy, co };
}

describe('price lists on invoices', () => {
	it('a company’s contact is priced at the company’s list, per category, and each line says so', async () => {
		const w = await world();
		const inv = await createInvoice(await hook(), await booking(w.ben, w));
		if (!inv.ok) throw new Error(inv.message);
		const ls = await invoiceLines(inv.id);
		const cam = ls.find((l) => l.label.includes('Cinema Camera'))!;
		const led = ls.find((l) => l.label.includes('LED Panel'))!;
		// 3 days: the camera at 15% off $45.00 = $38.25 a day; two lights at Lighting's own 20% off $20.00 = $16.00.
		expect(cam).toMatchObject({ kind: 'rental', qty: 1, unit_cents: 3825 * 3, amount_cents: 11475 });
		expect(cam.label).toContain('at $38.25 a day, at the Production house rate, 15% off $45.00');
		expect(led).toMatchObject({ qty: 2, unit_cents: 1600 * 3, amount_cents: 9600 });
		expect(led.label).toContain('at $16.00 a day each, at the Production house rate, 20% off $20.00');
		expect(await invoice(inv.id)).toMatchObject({ subtotal_cents: 21075, total_cents: 21075 });
	});
	it('a person’s own list comes before their company’s; nobody’s list, full day rates', async () => {
		const w = await world();
		const a = await createInvoice(await hook(), await booking(w.ada, w));
		if (!a.ok) throw new Error(a.message);
		const al = await invoiceLines(a.id);
		expect(al.find((l) => l.label.includes('Cinema Camera'))).toMatchObject({ unit_cents: 2250 * 3 });
		expect(al.find((l) => l.label.includes('Cinema Camera'))!.label).toContain('at the Student rate, 50% off $45.00');
		expect(al.find((l) => l.label.includes('LED Panel'))).toMatchObject({ unit_cents: 1000 * 3, amount_cents: 6000 });
		const c = await createInvoice(await hook(), await booking(w.cy, w));
		if (!c.ok) throw new Error(c.message);
		const cl = await invoiceLines(c.id);
		expect(cl.find((l) => l.label.includes('Cinema Camera'))).toMatchObject({ unit_cents: 4500 * 3 });
		expect(cl.every((l) => !l.label.includes(' rate, '))).toBe(true);
		// Taking Ada's own list off: her company's applies.
		expect(await listActions.give(await page({ holder: 'borrower', holder_id: w.ada, list: '' }))).toMatchObject({ ok: true });
		await priceBooking(await hook(), a.id, (await get<{ b: number }>(sql`SELECT booking_id AS b FROM p_pricing_invoices WHERE id = ${a.id}`, s))!.b);
		expect((await invoiceLines(a.id)).find((l) => l.label.includes('Cinema Camera'))).toMatchObject({ unit_cents: 3825 * 3 });
	});
	it('an issued invoice keeps what it printed when the list changes; a draft takes it when recalculated', async () => {
		const w = await world();
		const first = await createInvoice(await hook(), await booking(w.ben, w));
		const second = await createInvoice(await hook(), await booking(w.ben, w));
		if (!first.ok || !second.ok) throw new Error('no invoice');
		expect(await issueInvoice(await hook(), first.id)).toMatchObject({ ok: true });
		const linesBefore = await invoiceLines(first.id);
		const before = await invoice(first.id);
		expect(await listActions.save(await page({ id: w.house, name: 'Production house', pct: '30' }))).toMatchObject({ ok: true });
		expect(await listActions.uncat(await page({ id: w.house, category: w.lighting }))).toMatchObject({ ok: true });
		// Recalculating anything else, and the hooks, never touch an issued invoice.
		await priceBooking(await hook(), second.id, (await get<{ b: number }>(sql`SELECT booking_id AS b FROM p_pricing_invoices WHERE id = ${second.id}`, s))!.b);
		expect(await invoiceLines(first.id)).toEqual(linesBefore);
		expect(await invoice(first.id)).toEqual(before);
		// The draft: 30% off both now. Camera $31.50, lights $14.00.
		const ls = await invoiceLines(second.id);
		expect(ls.find((l) => l.label.includes('Cinema Camera'))).toMatchObject({ unit_cents: 3150 * 3 });
		expect(ls.find((l) => l.label.includes('LED Panel'))).toMatchObject({ unit_cents: 1400 * 3 });
		expect(ls.find((l) => l.label.includes('LED Panel'))!.label).toContain('30% off $20.00');
		// Deleting the list: the draft goes back to full rates when recalculated; the issued one still doesn't change.
		expect(await listActions.remove(await page({ id: w.house, sure: 'yes' }))).toMatchObject({ redirect: '/p/pricing/price-lists' });
		await priceBooking(await hook(), second.id, (await get<{ b: number }>(sql`SELECT booking_id AS b FROM p_pricing_invoices WHERE id = ${second.id}`, s))!.b);
		expect((await invoiceLines(second.id)).find((l) => l.label.includes('Cinema Camera'))).toMatchObject({ unit_cents: 4500 * 3 });
		expect(await invoiceLines(first.id)).toEqual(linesBefore);
		expect(await get(sql`SELECT count(*) AS n FROM p_pricing_list_of`, s)).toEqual({ n: 1 }); // Ada's student list stays
	});
	it('a shop order is priced at the day rates the shop showed, whatever list its customer has', async () => {
		const w = await world();
		const made = await invoiceForBooking(await hook(), { bookingId: await booking(w.ben, w), waiverBp: 0, depositBp: 0, issue: false });
		expect(made).toMatchObject({ ok: true });
		const ls = await invoiceLines((made as { id: number }).id);
		expect(ls.find((l) => l.label.includes('Cinema Camera'))).toMatchObject({ unit_cents: 4500 * 3 });
		expect(ls.every((l) => !l.label.includes(' rate, '))).toBe(true);
	});
});

describe('price lists on quotes', () => {
	it('a quote from a booking, and catalog gear added with no rate typed, are priced at the list', async () => {
		const w = await world();
		const q = await createQuote(await hook(), { bookingId: await booking(w.ben, w) });
		if (!q.ok) throw new Error(q.message);
		const ls = await quoteLines(pluginDb(s), q.id);
		expect(ls.find((l) => l.label.includes('Cinema Camera'))).toMatchObject({ rate_cents: 3825, days: 3, amount_cents: 11475 });
		expect(ls.find((l) => l.label.includes('Cinema Camera'))!.label).toContain('at the Production house rate, 15% off $45.00');
		const scratch = await createQuote(await hook(), { borrowerId: w.ben });
		if (!scratch.ok) throw new Error(scratch.message);
		const add = async (f: Record<string, string>) => quoteActions.addLine({ ...(await page({ id: String(scratch.id), qty: '1', days: '2', ...f })), url: new URL('http://x/p/pricing/quote') });
		expect(await add({ gear: `m${w.light}`, label: '', rate: '' })).toMatchObject({ ok: true });
		expect(await add({ gear: `m${w.cam}`, label: '', rate: '40.00' })).toMatchObject({ ok: true });
		const sl = await quoteLines(pluginDb(s), scratch.id);
		expect(sl[0]).toMatchObject({ rate_cents: 1600, amount_cents: 3200, label: 'LED Panel (at the Production house rate, 20% off $20.00)' });
		// A rate typed by hand is what was agreed: no list.
		expect(sl[1]).toMatchObject({ rate_cents: 4000, amount_cents: 8000, label: 'Cinema Camera' });
		const quote = await get<{ subtotal_cents: number; total_cents: number }>(sql`SELECT subtotal_cents, total_cents FROM p_pricing_quotes WHERE id = ${scratch.id}`, s);
		expect(quote).toEqual({ subtotal_cents: 11200, total_cents: 11200 });
		// Without dates the PDF says which prices these are too, as the pages do.
		const pdf = await pricing.files!['quote.pdf'].make({ ...(await page({})), url: new URL(`http://x/?id=${scratch.id}`) });
		expect((await pdfText(pdf.body as Uint8Array)).flat().join(' ')).toMatch(/Prices Production house/);
		// Nothing for nothing: a line is for a day at least.
		expect(await add({ gear: `m${w.cam}`, label: '', rate: '40.00', days: '0' })).toMatchObject({ ok: false, errors: { days: expect.any(String) } });
	});
});

describe('a person’s price list is a field of theirs', () => {
	const F = 'f_pricing__price_list';
	it('set on their page or on many at once; the page of price lists links to them', async () => {
		const w = await world(), db = pluginDb(s);
		expect((await bulkFields('borrower', 'admin', s)).find((f) => f.name === F)?.options).toEqual([{ value: String(w.house), label: 'Production house' }, { value: String(w.student), label: 'Student rate' }]);
		// What the page's old form gave is what the field says.
		expect((await fieldViews('borrower', w.ada, 'admin', s)).find((f) => f.name === F)).toMatchObject({ value: String(w.student) });
		expect(await setField('borrower', w.cy, F, String(w.house), 'staff', 1, s)).toMatchObject({ ok: false });
		expect(await setField('borrower', w.cy, F, String(w.house), 'admin', 1, s)).toEqual({ ok: true });
		expect((await listOf(db, 'borrower', w.cy))?.name).toBe('Production house');
		expect(await get(sql`SELECT entity, entity_id FROM audit_log WHERE action = 'price_list_given' ORDER BY id DESC`, s)).toMatchObject({ entity: 'borrower', entity_id: w.cy });
		const inv = await createInvoice(await hook(), await booking(w.cy, w));
		if (!inv.ok) throw new Error(inv.message);
		expect((await invoiceLines(inv.id)).find((l) => l.label.includes('Cinema Camera'))!.label).toContain('at $38.25 a day, at the Production house rate, 15% off $45.00');
		const view = JSON.stringify(await listsPage(await page()));
		expect(view).toContain(`/borrowers/${w.cy}`);
		expect(view).not.toContain('Give a borrower a price list');
		expect(await listsPage(await page({}, 'admin', `/p/pricing/price-lists?borrower=${w.cy}`))).toEqual({ redirect: `/borrowers/${w.cy}` });
		// Somebody who may not see people still gives it there.
		expect(JSON.stringify(await listsPage({ ...(await page()), can: () => false }))).toContain('Give a borrower a price list');
		// At the top of their page: only what the field doesn't say.
		const titles = async (id: number) => (await borrowerNotices({ borrowerId: id }, s)).map((n) => n.title);
		expect(await titles(w.ada)).toContain('50% off day rates');
		expect(await titles(w.ben)).toContain('Price list: Production house');
		expect(await setField('borrower', w.cy, F, '', 'admin', 1, s)).toEqual({ ok: true });
		expect(await listOf(db, 'borrower', w.cy)).toBeNull();
		// A deleted list leaves nobody with its number, which the next one may be given.
		await listActions.remove(await page({ id: w.student, sure: 'yes' }));
		expect(await all(sql`SELECT 1 FROM record_fields WHERE field = 'price_list'`, s)).toEqual([]);
	});
	it('the lists people and companies had before are theirs after the update', async () => {
		const s2 = await openStore(await freshWhere('price-lists-old')), at = new Date().toISOString(), db = pluginDb(s2);
		const before = pricing.migrations.findIndex((m) => m.name.startsWith('021_'));
		setPluginSource(() => [{ ...pricing, migrations: pricing.migrations.slice(0, before) }]);
		await setEnabled('pricing', true, null, s2);
		await run(sql`INSERT INTO p_pricing_lists (name, off_bp, created_at, updated_at) VALUES ('House', 1500, ${at}, ${at}), ('Student', 5000, ${at}, ${at})`, s2);
		const ada = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${at})`, s2)).lastInsertRowid);
		await run(sql`INSERT INTO p_pricing_list_of (holder, holder_id, made, list_id, set_at) VALUES ('borrower', ${ada}, ${at}, 2, ${at}), ('borrower', 999, 'long ago', 1, ${at}), ('company', 7, 'then', 1, ${at})`, s2);
		setPluginSource(() => [pricing]);
		await setEnabled('pricing', true, null, s2);
		expect(await db.all('SELECT holder, holder_id, made, list_id FROM p_pricing_list_of ORDER BY holder')).toEqual([{ holder: 'borrower', holder_id: ada, made: at, list_id: 2 }, { holder: 'company', holder_id: 7, made: 'then', list_id: 1 }]);
		expect((await listOf(db, 'borrower', ada))?.name).toBe('Student');
	});
});

describe('who changes price lists', () => {
	it('every action on the page is for administrators; staff see the page', async () => {
		const p = pricing.pages!['price-lists'];
		expect(new Set(p.adminActions)).toEqual(new Set(Object.keys(p.actions!)));
		expect(p.admin).toBeFalsy();
		await world();
		const view = (await listsPage(await page({}, 'staff'))) as { blocks: Array<{ type: string; action?: string }> };
		expect(JSON.stringify(view)).toContain('Production house');
		expect(JSON.stringify(view)).toContain('Only an administrator');
		expect(view.blocks.some((b) => JSON.stringify(b).includes('"type":"form"'))).toBe(false);
	});
	it('a name is needed once, and a percent from 0 to 100', async () => {
		await makeList('Partner 15%', '15');
		expect(await listActions.make(await page({ name: 'partner 15%', pct: '10' }))).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
		expect(await listActions.make(await page({ name: 'Too much', pct: '150' }))).toMatchObject({ ok: false, errors: { pct: expect.any(String) } });
		expect(await listActions.make(await page({ name: '', pct: '5' }))).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
	});
	it('a list given to a borrower doesn’t pass to a later borrower with the same id', async () => {
		const c = await catalog();
		const list = await makeList('Production house', '15');
		const gone = await borrower('Gone Person');
		expect(await listActions.give(await page({ holder: 'borrower', holder_id: gone, list }))).toMatchObject({ ok: true });
		await run(sql`UPDATE borrowers SET created_at = ${new Date(Date.now() + 1000).toISOString()} WHERE id = ${gone}`, s); // as if deleted and made again
		const inv = await createInvoice(await hook(), await booking(gone, c));
		if (!inv.ok) throw new Error(inv.message);
		expect((await invoiceLines(inv.id)).find((l) => l.label.includes('Cinema Camera'))).toMatchObject({ unit_cents: 4500 * 3 });
	});
});
