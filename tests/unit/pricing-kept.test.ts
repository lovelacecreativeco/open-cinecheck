// An issued invoice, a sent quote and a credit note print what they printed when they were
// fixed. Renaming the borrower, changing Pricing's address, and uninstalling Terms or the CRM change none of them; a
// draft follows today's values.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { cancelBooking, changeReturn, createBooking } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { crm, saveCompany } from '../../src/plugins/crm/index';
import { readCompany } from '../../src/plugins/crm/crm';
import { terms } from '../../src/plugins/terms/index';
import { pricing, createInvoice, issueInvoice, recordPayment } from '../../src/plugins/pricing/index';
import { addQuoteLine, createQuote, quoteTotal, sendQuote } from '../../src/plugins/pricing/quotes';
import { issueCredit } from '../../src/plugins/pricing/credits';
import { readKept, withKept } from '../../src/plugins/pricing/document';
import type { PageContext } from '../../src/lib/plugin-api';
import { pdfText } from '../helpers/pdf-text';
import { freshWhere } from '../fresh-db';

let s: Store;
let settings: Record<string, unknown>;
beforeEach(async () => {
	s = await openStore(await freshWhere('pricing-kept'));
	setPluginSource(() => [crm, pricing, terms]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	for (const p of ['pricing', 'terms', 'crm']) await setEnabled(p, true, 1, s);
	settings = { ...(await settingsFor('pricing', s)), from_details: 'Rue du Quai 9, 1003 Lakeside • VAT CHE-123.456.789' };
});

const form = (v: Record<string, string>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
};
const page = (extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/p/pricing'), settings, staffId: 1, staffRole: 'admin', terms: { booking: 'Checkout' }, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...extra });
const moved = () => page({ settings: { ...settings, from_details: '1 Moved Street, Elsewhere • VAT NEW-000' } });
const words = async (file: string, id: number, ctx = page()) => {
	const out = await pricing.files![file].make({ ...ctx, url: new URL(`http://x/?id=${id}`) });
	expect(out.type).toBe('application/pdf');
	return (await pdfText(out.body as Uint8Array)).flat().join(' ');
};

async function setUp() {
	const m = await modelId('Camera', 'Cameras', s);
	for (const code of ['CAM001', 'CAM002', 'CAM003']) await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${code}, 'in_service', ${new Date().toISOString()})`, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '2500' FROM models WHERE id = ${m}`, s);
	const ada = Number((await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES ('Ada Park', 'ada@example.org', 'Video 1', ${new Date().toISOString()})`, s)).lastInsertRowid);
	const saved = await terms.pages![''].actions!.save({ ...page({ url: new URL('http://x/p/terms') }), form: form({ title: 'House rules', body: 'HOUSE-RULES: {{borrower}} returns gear clean on {{booking}}.', place_invoice: 'yes', place_quote: 'yes', 'place_credit-note': 'yes' }) });
	expect(saved).toMatchObject({ redirect: expect.stringMatching(/saved=1/) });
	const book = async (inDays: number) => {
		const pickup = new Date(Date.now() + inDays * 86_400_000);
		const b = await createBooking({ borrowerId: ada, pickupAt: pickup, returnAt: new Date(pickup.getTime() + 2 * 86_400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no booking');
		return b.id;
	};
	return { ada, book };
}

describe('what an issued record printed stays on it', () => {
	it('renaming the borrower and moving Pricing’s address leave an issued invoice, a sent quote and a credit note as they were; a draft follows', async () => {
		const { ada, book } = await setUp();
		const ctx = page();
		const inv = await createInvoice(ctx, await book(1));
		if (!inv.ok) throw new Error(inv.message);
		expect(await issueInvoice(ctx, inv.id)).toMatchObject({ ok: true });
		expect(await recordPayment(pluginDb(s), coreFor(1, s), new Date(), { invoiceId: inv.id, amountCents: 1000, currency: 'USD', provider: 'cash', providerRef: 'k1' }, 1)).toBe('recorded');
		const credit = await issueCredit(ctx, inv.id, { amountCents: 500, how: 'stripe', reason: 'One day unused' });
		if (!credit.ok) throw new Error(credit.message);
		const q = await createQuote(ctx, { borrowerId: ada });
		if (!q.ok) throw new Error(q.message);
		await addQuoteLine(pluginDb(s), q.id, { kind: 'other', label: 'Lens cleaning', qty: 1, days: 1, rate: 1500 });
		await quoteTotal(pluginDb(s), q.id);
		expect(await sendQuote(ctx, q.id)).toMatchObject({ ok: true });
		const draft = await createInvoice(ctx, await book(5));
		if (!draft.ok) throw new Error(draft.message);

		for (const [file, id] of [['invoice.pdf', inv.id], ['quote.pdf', q.id], ['credit.pdf', credit.id]] as const) {
			const w = await words(file, id);
			expect(w).toContain('Ada Park');
			expect(w).toContain('Video 1');
			expect(w).toContain('Rue du Quai 9');
		}

		// The borrower renamed and moved to another group, Pricing's address changed.
		await run(sql`UPDATE borrowers SET name = 'Ada Park-Married', group_name = 'Film 2' WHERE id = ${ada}`, s);
		for (const [file, id] of [['invoice.pdf', inv.id], ['quote.pdf', q.id], ['credit.pdf', credit.id]] as const) {
			const w = await words(file, id, moved());
			expect(w, file).toContain('Ada Park');
			expect(w, file).not.toContain('Married');
			expect(w, file).toContain('Video 1');
			expect(w, file).not.toContain('Film 2');
			expect(w, file).toContain('Rue du Quai 9');
			expect(w, file).not.toContain('Moved Street');
			expect(w, file).toContain('HOUSE-RULES: Ada Park returns gear clean');
		}
		// A draft follows today's name and address.
		const d = await words('invoice.pdf', draft.id, moved());
		expect(d).toContain('Ada Park-Married');
		expect(d).toContain('Film 2');
		expect(d).toContain('1 Moved Street');
		expect(d).not.toContain('Rue du Quai');
	});

	it('uninstalling Terms and the CRM leaves an issued invoice’s terms and company bill-to on it', async () => {
		const { book } = await setUp();
		const ctx = page();
		const r = readCompany(form({ name: 'Harbor Light Films', address: '12 Harbor St\nLong Beach CA 90802', tax_id: '12-3456789' }));
		if (!r.ok) throw new Error('company');
		const co = await saveCompany({ db: pluginDb(s), core: coreFor(1, s), now: new Date() }, null, r.value);
		if (!co.ok) throw new Error('company');
		const inv = await createInvoice(ctx, await book(1));
		if (!inv.ok) throw new Error(inv.message);
		expect(await crm.pages!.bill.actions!.bill({ ...page({ url: new URL('http://x/p/crm/bill') }), form: form({ invoice: String(inv.id), company: String(co.id) }) })).toEqual({ redirect: `/p/pricing/invoice?id=${inv.id}` });
		expect(await issueInvoice(ctx, inv.id)).toMatchObject({ ok: true });
		const draft = await createInvoice(ctx, await book(5));
		if (!draft.ok) throw new Error(draft.message);

		await setEnabled('terms', false, 1, s);
		await setEnabled('crm', false, 1, s);
		const w = await words('invoice.pdf', inv.id);
		expect(w).toContain('House rules • Version 1');
		expect(w).toContain('HOUSE-RULES: Harbor Light Films returns gear clean');
		expect(w).toContain('Harbor Light Films');
		expect(w).toContain('Long Beach CA 90802');
		expect(w).toContain('Tax ID 12-3456789');
		// The draft asks the plugins at print time: none installed, so no terms and the borrower.
		const d = await words('invoice.pdf', draft.id);
		expect(d).not.toContain('HOUSE-RULES');
		expect(d).not.toContain('Harbor Light');
		expect(d).toContain('Ada Park');
	});

	it('reads only the shapes a kept record may hold; a draft or nothing kept prints today’s values', () => {
		const spec = { kind: 'invoice', title: 'Invoice', parties: [{ label: 'Bill to', lines: ['Today'] }], fromLines: ['Now St'] };
		expect(readKept('not json')).toBeNull();
		expect(readKept(null)).toBeNull();
		expect(readKept('{"party":{"label":1},"from":[2,"Old St"],"sections":[{"text":3},{"heading":"H","text":"T"}]}')).toEqual({ party: null, from: ['Old St'], sections: [{ heading: 'H', text: 'T' }], head: null, zone: null, word: null, contact: null });
		const kept = JSON.stringify({ party: { label: 'Bill to', lines: ['Then'] }, from: ['Old St'], sections: [] });
		expect(withKept(spec, kept, false)).toBe(spec);
		expect(withKept(spec, null, true)).toBe(spec);
		expect(withKept(spec, kept, true)).toMatchObject({ parties: [{ lines: ['Then'] }], fromLines: ['Old St'], keptSections: [] });
	});
});

describe('money to give back shows on the Invoices list and the customer copy', () => {
	it('an overpaid row says Paid, refund due (not an object), and a voided invoice paid later is counted and told', async () => {
		const { book } = await setUp();
		const ctx = page();
		const a = await createInvoice(ctx, await book(1));
		const b = await createInvoice(ctx, await book(4));
		if (!a.ok || !b.ok) throw new Error('no invoice');
		await issueInvoice(ctx, a.id);
		await issueInvoice(ctx, b.id);
		await run(sql`UPDATE p_pricing_invoices SET paid_cents = total_cents * 2, status = 'paid' WHERE id = ${a.id}`, s);
		await run(sql`UPDATE p_pricing_invoices SET paid_cents = total_cents, status = 'void' WHERE id = ${b.id}`, s);
		const text = JSON.stringify(await pricing.pages![''].load!(ctx));
		expect(text).not.toContain('[object Object]');
		expect(text).toContain('Paid, refund due');
		expect(text).toContain('Void, refund due');
		expect(text).toContain('2 invoices hold money to refund');
	});
});

describe('changing an invoiced rental says what it means for the money', () => {
	it('added days, fewer days, and a cancelled rental that holds money each get a notice on the rental', async () => {
		const { book } = await setUp();
		const ctx = page();
		const id = await book(3);
		const inv = await createInvoice(ctx, id);
		if (!inv.ok) throw new Error(inv.message);
		await issueInvoice(ctx, inv.id);
		const hook = { ...ctx, staffId: 1 } as never;
		const notes = async (status = 'reserved') => pricing.hooks!.bookingNotices!(hook, { bookingId: id, borrowerId: 1, status } as never);
		expect((await notes()).some((n) => /not billed|more than the rental/.test(n.title))).toBe(false);
		const b = await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${id}`, s);
		expect(await changeReturn(id, new Date(Date.parse(b!.return_at) + 2 * 86_400_000), 1, new Date(), s)).toMatchObject({ ok: true });
		expect((await notes())[0]).toMatchObject({ tone: 'warn', title: '2 more days not billed yet', action: { href: `/p/pricing/invoice?id=${inv.id}#more` } });
		expect(await changeReturn(id, new Date(Date.parse(b!.return_at) - 86_400_000), 1, new Date(), s)).toMatchObject({ ok: true });
		expect((await notes())[0].title).toBe('Billed for 1 day more than the rental now has');
		expect(await recordPayment(pluginDb(s), coreFor(1, s), new Date(), { invoiceId: inv.id, amountCents: 2000, currency: 'USD', provider: 'cash', providerRef: 'c1' }, 1)).toBe('recorded');
		expect((await cancelBooking(id, 1, s)).ok).toBe(true);
		expect((await notes('cancelled'))[0]).toMatchObject({ tone: 'warn', title: 'Cancelled with $20.00 paid' });
	});
});
