// CRM: deleting a contact leaves nothing of them in the CRM's tables; the audit log never holds a name, phone number,
// email address or note; the timeline lists bookings, invoices and payments newest first; CSV export guards formula
// cells and an import reads them back; an invoice billed to a company prints its name, address and tax ID.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { crm, billInvoice, companyMoney, deleteContact, importSheet, saveCompany, saveContact, timeline } from '../../src/plugins/crm/index';
import { csvCell, inOrder, parseCsv, readCompany, readSheet, CONTACT_COLUMNS } from '../../src/plugins/crm/crm';
import { pricing, createInvoice, issueInvoice, recordPayment } from '../../src/plugins/pricing/index';
import { createQuote } from '../../src/plugins/pricing/quotes';
import type { PageContext } from '../../src/lib/plugin-api';
import { pdfText } from '../helpers/pdf-text';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('crm'));
	setPluginSource(() => [crm, pricing]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	await setEnabled('crm', true, 1, s);
});

const form = (v: Record<string, string>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
};
const hook = () => ({ db: pluginDb(s), core: coreFor(1, s), now: new Date(), staffId: 1, settings: {}, zone: 'UTC' });
const page = (path: string, extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL(`http://x${path}`), settings: {}, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...extra });
const borrower = async (name: string, email = '') => Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, ${email}, ${new Date().toISOString()})`, s)).lastInsertRowid);
const company = async (name = 'Harbor Light Films') => {
	const r = readCompany(form({ name, address: '12 Harbor St\nLong Beach CA 90802', tax_id: '12-3456789', phone: '+1 562 555 0100', email: 'billing@harborlight.example', website: 'harborlight.example' }));
	if (!r.ok) throw new Error(JSON.stringify(r.errors));
	const c = await saveCompany(hook(), null, r.value);
	if (!c.ok) throw new Error('no company');
	return c.id;
};
async function crmTables(): Promise<string[]> {
	return (await pluginDb(s).dialect()) === 'postgres'
		? (await all<{ n: string }>(sql`SELECT table_name AS n FROM information_schema.tables WHERE table_name LIKE 'p_crm_%'`, s)).map((r) => r.n)
		: (await all<{ n: string }>(sql`SELECT name AS n FROM sqlite_master WHERE type = 'table' AND name LIKE 'p_crm_%'`, s)).map((r) => r.n);
}
async function everything(): Promise<string> {
	const out: unknown[] = [];
	for (const t of await crmTables()) out.push(await pluginDb(s).all(`SELECT * FROM ${t}`));
	return JSON.stringify(out);
}
const SECRET = { name: 'Zelda Quillfeather', phone: '+1 562 555 0199', email: 'zelda@quill.example', role: 'Head of accounts', notes: 'Prefers calls before noon', note: 'Asked about a weekly rate for the jib' };

async function camera() {
	const m = await modelId('Camera', 'Cameras', s);
	for (const code of ['CAM001', 'CAM002']) await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, ${code}, 'in_service', ${new Date().toISOString()})`, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '2500' FROM models WHERE id = ${m}`, s);
	return m;
}
async function book(who: number, m: number, inDays: number) {
	const pickup = new Date(Date.now() + inDays * 86_400_000);
	const r = await createBooking({ borrowerId: who, pickupAt: pickup, returnAt: new Date(pickup.getTime() + 2 * 86_400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: 1 }, s);
	if (!r.ok) throw new Error('no booking');
	return r.id;
}

describe('crm', () => {
	it('deleting a contact leaves nothing of them in the CRM’s tables, and the audit log never holds their details', async () => {
		const co = await company();
		const b = await borrower('Zelda Q.', 'zq@example.org');
		const saved = await saveContact(hook(), null, { name: SECRET.name, role: SECRET.role, phone: SECRET.phone, email: SECRET.email, notes: SECRET.notes, company_id: co, borrower_id: b });
		if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
		const id = saved.id;
		// A note, an export of them and a borrower link, as staff would.
		expect(await crm.pages!.contact.actions!.addNote({ ...page('/p/crm/contact'), form: form({ contact: String(id), body: SECRET.note }) })).toMatchObject({ redirect: expect.stringContaining('saved=note') });
		const json = await crm.files!['contact.json'].make(page(`/p/crm/files/contact.json?id=${id}`));
		expect(String(json.body)).toContain(SECRET.note);
		expect(String((await crm.files!['contact.csv'].make(page(`/p/crm/files/contact.csv?id=${id}`))).body)).toContain(SECRET.email);
		await crm.files!['contacts.csv'].make(page('/p/crm/files/contacts.csv'));
		// The borrower's page says who they are in the CRM.
		const notices = await crm.hooks!.borrowerNotices!(hook(), { borrowerId: b });
		expect(notices[0]).toMatchObject({ title: expect.stringContaining(SECRET.name), action: { href: `/p/crm/contact?id=${id}` } });
		expect(await everything()).toContain(SECRET.name);
		// One borrower is one contact.
		expect(await saveContact(hook(), null, { name: 'Someone else', role: '', phone: '', email: '', notes: '', company_id: null, borrower_id: b })).toMatchObject({ ok: false, errors: { borrower: expect.stringContaining('already the contact') } });

		// Only an administrator deletes.
		expect(crm.pages!.contact.adminActions).toContain('deleteContact');
		expect(await crm.pages!.contact.actions!.deleteContact({ ...page('/p/crm/contact', { staffRole: 'staff' }), form: form({ id: String(id) }) })).toMatchObject({ ok: false });
		expect(await crm.pages!.contact.actions!.deleteContact({ ...page('/p/crm/contact'), form: form({ id: String(id) }) })).toEqual({ redirect: '/p/crm?deleted=contact' });
		expect(await deleteContact(hook(), id)).toBe(false);
		const left = await everything();
		for (const v of Object.values(SECRET)) expect(left).not.toContain(v);
		expect(await crm.hooks!.borrowerNotices!(hook(), { borrowerId: b })).toEqual([]);
		// The company and the borrower are still there.
		expect(left).toContain('Harbor Light Films');

		const audit = (await all<{ action: string; entity: string; data: string }>(sql`SELECT action, entity, data FROM audit_log`, s)).map((a) => JSON.stringify(a)).join('\n');
		expect(audit).toContain('crm_contact_deleted');
		expect(audit).toContain('crm_exported');
		for (const v of [...Object.values(SECRET), 'Harbor', '555', '12-3456789', 'billing@']) expect(audit).not.toContain(v);
	});

	it('the timeline lists bookings, invoices and payments newest first, and notes', async () => {
		await setEnabled('pricing', true, 1, s);
		const m = await camera();
		const ada = await borrower('Ada Park', 'ada@example.org');
		const co = await company();
		await saveContact(hook(), null, { name: 'Ada Park', role: 'Producer', phone: '', email: '', notes: '', company_id: co, borrower_id: ada });
		const early = await book(ada, m, 1);
		const later = await book(ada, m, 10);
		const pctx = { ...hook(), settings: await settingsFor('pricing', s) };
		const inv = await createInvoice(pctx, early);
		if (!inv.ok) throw new Error(inv.message);
		const issued = await issueInvoice(pctx, inv.id);
		expect(issued.ok).toBe(true);
		await new Promise((r) => setTimeout(r, 5));
		expect(await recordPayment(pluginDb(s), coreFor(1, s), new Date(), { invoiceId: inv.id, amountCents: 1000, currency: 'USD', provider: 'cash', providerRef: 'r1' }, 1)).toBe('recorded');
		const t = await timeline(pluginDb(s), { companyId: co }, 'UTC');
		// Bookings by their pickup (both ahead), then the payment taken after the invoice was issued.
		expect(t.map((x) => x.kind)).toEqual(['booking', 'booking', 'payment', 'invoice']);
		expect(t[0].href).toBe(`/bookings/${later}`);
		expect(t[1].href).toBe(`/bookings/${early}`);
		expect(t[3].text).toMatch(/^Invoice INV-\d{4}-0001: \$\d/);
		expect(t.map((x) => x.at)).toEqual([...t.map((x) => x.at)].sort().reverse());
		// The contact's own timeline is the same here (one person), and inOrder puts a note first on a tie.
		expect((await timeline(pluginDb(s), { contactId: 1 }, 'UTC')).length).toBe(4);
		expect(inOrder([{ at: '2026-01-01T00:00:00.000Z', kind: 'booking', text: 'b' }, { at: '2026-01-01T00:00:00.000Z', kind: 'note', text: 'n' }, { at: '2027-01-01T00:00:00.000Z', kind: 'invoice', text: 'i' }]).map((x) => x.kind)).toEqual(['invoice', 'note', 'booking']);
		// The company page says what it owes and has paid, the same invoices as the timeline.
		const total = Number((await get<{ t: number }>(sql`SELECT total_cents AS t FROM p_pricing_invoices WHERE id = ${inv.id}`, s))!.t);
		expect(await companyMoney(pluginDb(s), co)).toEqual({ owed: `$${((total - 1000) / 100).toFixed(2)}`, paid: '$10.00', open: 1 });
		// Pricing off: no invoices on the timeline, and nothing breaks.
		await setEnabled('pricing', false, 1, s);
		expect(await companyMoney(pluginDb(s), co)).toBeNull();
		expect((await timeline(pluginDb(s), { companyId: co }, 'UTC')).map((x) => x.kind)).toEqual(['booking', 'booking']);
		expect(await crm.hooks!.billTo!(hook(), { kind: 'invoice', ref: inv.id, borrowerId: ada })).toBeNull();
	});

	it('CSV export guards formula cells, and an import reads them back as typed', async () => {
		expect(['=SUM(A1)', '+1 555', '-2', '@x', 'plain', 'a,b', 'say "hi"'].map(csvCell)).toEqual(["'=SUM(A1)", "'+1 555", '-2', "'@x", 'plain', '"a,b"', '"say ""hi"""']);
		const co = await company('=HYPERLINK("http://evil.example")');
		await saveContact(hook(), null, { name: '@Sam', role: '-Boss', phone: '+1 555 0100', email: 'sam@example.org', notes: '=1+1', company_id: co, borrower_id: null });
		const body = String((await crm.files!['contacts.csv'].make(page('/p/crm/files/contacts.csv'))).body);
		const rows = parseCsv(body);
		expect(rows[0]).toEqual(['id', ...CONTACT_COLUMNS]);
		expect(rows[1]).toEqual(['1', "'@Sam", "'-Boss", `'=HYPERLINK("http://evil.example")`, "'+1 555 0100", 'sam@example.org', "'=1+1", '']);
		const companies = String((await crm.files!['companies.csv'].make(page('/p/crm/files/companies.csv'))).body);
		expect(companies).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
		expect(companies).toContain('12 Harbor St\\nLong Beach CA 90802');
		// Exported, changed and pasted back: matched by email, the guard taken off, nothing added twice.
		const sheet = readSheet(body.replace('-Boss', '-Owner'), CONTACT_COLUMNS);
		expect(sheet.rows[0].cells.role).toBe('-Owner');
		const check = await importSheet(hook(), 'contacts', body.replace("'-Boss", "'-Owner"), false);
		expect(check).toMatchObject({ ok: true, message: expect.stringContaining('0 to add, 1 to change') });
		expect((await all<{ role: string }>(sql`SELECT role FROM p_crm_contacts`, s))[0].role).toBe('-Boss');
		expect(await importSheet(hook(), 'contacts', body.replace("'-Boss", "'-Owner"), true)).toMatchObject({ ok: true, message: expect.stringContaining('1 changed') });
		expect((await all<{ role: string; notes: string }>(sql`SELECT role, notes FROM p_crm_contacts`, s))[0]).toEqual({ role: '-Owner', notes: '=1+1' });
		// A wrong row stops the whole file.
		const bad = await importSheet(hook(), 'companies', 'name,email\nGood Co,good@example.org\nBad Co,not-an-email\n', true);
		expect(bad).toMatchObject({ ok: false, message: expect.stringContaining('Row 3, email') });
		expect((await all(sql`SELECT * FROM p_crm_companies WHERE name = 'Good Co'`, s)).length).toBe(0);
		expect(await importSheet(hook(), 'companies', 'Company name\tPhone\nGood Co\t555 0100\n', true)).toMatchObject({ ok: true, message: expect.stringContaining('1 added') });
		// Exports are for administrators.
		expect(crm.files!['contacts.csv'].admin && crm.files!['companies.csv'].admin && crm.files!['contact.json'].admin).toBe(true);
		expect(crm.pages!.import.admin).toBe(true);
	});

	it('an invoice billed to a company prints its name, address and tax ID', async () => {
		await setEnabled('pricing', true, 1, s);
		const m = await camera();
		const ada = await borrower('Ada Park', 'ada@example.org');
		const co = await company();
		const booking = await book(ada, m, 1);
		const pctx = { ...hook(), settings: await settingsFor('pricing', s) };
		const inv = await createInvoice(pctx, booking);
		if (!inv.ok) throw new Error(inv.message);
		// Before: the borrower, with a link to bill a company instead.
		expect(await coreFor(1, s).billTo('invoice', inv.id, ada)).toEqual({ party: null, actions: [{ label: 'Bill a company instead', href: `/admin/p/crm/bill?invoice=${inv.id}` }] });
		expect(await crm.pages!.bill.actions!.bill({ ...page('/p/crm/bill'), form: form({ invoice: String(inv.id), company: String(co) }) })).toEqual({ redirect: `/p/pricing/invoice?id=${inv.id}` });
		const bill = await coreFor(1, s).billTo('invoice', inv.id, ada);
		expect(bill.party).toEqual({ label: 'Bill to', lines: ['Harbor Light Films', '12 Harbor St', 'Long Beach CA 90802', 'Tax ID 12-3456789', 'Attn: Ada Park'] });
		// A change to the company while the invoice is a draft follows it; once issued the invoice keeps what it printed.
		const r = readCompany(form({ name: 'Harbor Light Pictures', address: '12 Harbor St\nLong Beach CA 90802', tax_id: '12-3456789' }));
		if (r.ok) await saveCompany(hook(), co, r.value);
		expect(await issueInvoice(pctx, inv.id)).toMatchObject({ ok: true });
		if (r.ok) await saveCompany(hook(), co, { ...r.value, name: 'Renamed Later Inc' });
		const pdf = await pricing.files!['invoice.pdf'].make(page(`/p/pricing/files/invoice.pdf?id=${inv.id}`, { settings: await settingsFor('pricing', s) }));
		expect(pdf.type).toBe('application/pdf');
		const words = (await pdfText(pdf.body as Uint8Array)).flat().join(' ');
		expect(words).toContain('Harbor Light Pictures');
		expect(words).toContain('Long Beach CA 90802');
		expect(words).toContain('Tax ID 12-3456789');
		expect(words).toContain('Attn: Ada Park');
		expect(words).not.toContain('Renamed Later');
		// Issued: no longer changeable from the CRM.
		expect(await crm.pages!.bill.actions!.bill({ ...page('/p/crm/bill'), form: form({ invoice: String(inv.id), company: 'none' }) })).toMatchObject({ ok: false });
		expect(await billInvoice(hook(), inv.id, null)).toMatchObject({ ok: false, message: expect.stringContaining('issued invoice') });
		expect((await coreFor(1, s).billTo('invoice', inv.id, ada)).actions).toEqual([]);
		// The company's timeline has the invoice billed to it.
		expect((await timeline(pluginDb(s), { companyId: co }, 'UTC')).some((x) => x.kind === 'invoice' && x.text.includes('billed to Harbor Light Pictures'))).toBe(true);
		// The CRM switched off: the invoice is billed to the borrower again, and the PDF still prints.
		await setEnabled('crm', false, 1, s);
		expect((await coreFor(1, s).billTo('invoice', inv.id, ada)).party).toBeNull();
		const plain = await pricing.files!['invoice.pdf'].make(page(`/p/pricing/files/invoice.pdf?id=${inv.id}`, { settings: await settingsFor('pricing', s) }));
		expect((await pdfText(plain.body as Uint8Array)).flat().join(' ')).toContain('Ada Park');
	});
});

describe('a company contact’s invoices and quotes are billed to the company', () => {
	it('a new invoice from their booking is billed to the company, can be billed to the person, and a quote follows', async () => {
		await setEnabled('pricing', true, 1, s);
		const m = await camera();
		const ada = await borrower('Ada Park', 'ada@example.org');
		const co = await company();
		const c = await saveContact(hook(), null, { name: 'Ada Park', role: 'Producer', phone: '', email: 'ada@example.org', notes: '', company_id: co, borrower_id: ada });
		if (!c.ok) throw new Error('no contact');
		const booking = await book(ada, m, 1);
		const pctx = { ...hook(), settings: await settingsFor('pricing', s) };
		const inv = await createInvoice(pctx, booking);
		if (!inv.ok) throw new Error(inv.message);
		const bill = await coreFor(1, s).billTo('invoice', inv.id, ada);
		expect(bill.party).toEqual({ label: 'Bill to', lines: ['Harbor Light Films', '12 Harbor St', 'Long Beach CA 90802', 'Tax ID 12-3456789', 'Attn: Ada Park'] });
		expect(bill.actions).toEqual([{ label: 'Bill Ada Park instead, or another company', href: `/admin/p/crm/bill?invoice=${inv.id}` }]);
		const pdf = await pricing.files!['invoice.pdf'].make(page(`/p/pricing/files/invoice.pdf?id=${inv.id}`, { settings: await settingsFor('pricing', s) }));
		const words = (await pdfText(pdf.body as Uint8Array)).flat().join(' ');
		expect(words).toContain('Harbor Light Films');
		expect(words).toContain('Long Beach CA 90802');
		expect(words).toContain('Tax ID 12-3456789');
		expect((await timeline(pluginDb(s), { companyId: co }, 'UTC')).some((x) => x.kind === 'invoice' && x.text.includes('billed to Harbor Light Films'))).toBe(true);
		// The bill page offers the person, chosen as the company now; choosing the person bills the person.
		const pageOut = (await crm.pages!.bill.load!(page(`/p/crm/bill?invoice=${inv.id}`))) as { blocks: Array<{ type: string; fields?: Array<{ name: string; value: unknown }> }> };
		expect(pageOut.blocks.find((b) => b.type === 'form')!.fields!.find((f) => f.name === 'company')!.value).toBe(co);
		expect(await crm.pages!.bill.actions!.bill({ ...page('/p/crm/bill'), form: form({ invoice: String(inv.id), company: 'none' }) })).toEqual({ redirect: `/p/pricing/invoice?id=${inv.id}` });
		expect((await coreFor(1, s).billTo('invoice', inv.id, ada)).party).toBeNull();
		// A quote for them starts billed to the company too, and its invoice keeps the quote's choice.
		const q = await createQuote(pctx, { borrowerId: ada });
		if (!q.ok) throw new Error(q.message);
		expect((await coreFor(1, s).billTo('quote', q.id, ada)).party?.lines[0]).toBe('Harbor Light Films');
		expect(await crm.pages!.bill.actions!.bill({ ...page('/p/crm/bill'), form: form({ quote: String(q.id), company: 'none' }) })).toEqual({ redirect: `/p/pricing/quote?id=${q.id}` });
		expect((await coreFor(1, s).billTo('quote', q.id, ada)).party).toBeNull();
		// The audit log holds ids only.
		expect(JSON.stringify(await all(sql`SELECT data FROM audit_log WHERE action LIKE 'crm_%billed'`, s))).not.toContain('Harbor');
	});

	it('with the CRM off, a new invoice is billed to the person', async () => {
		await setEnabled('pricing', true, 1, s);
		const m = await camera();
		const ada = await borrower('Ada Park', 'ada@example.org');
		const co = await company();
		await saveContact(hook(), null, { name: 'Ada Park', role: '', phone: '', email: '', notes: '', company_id: co, borrower_id: ada });
		await setEnabled('crm', false, 1, s);
		const pctx = { ...hook(), settings: await settingsFor('pricing', s) };
		const inv = await createInvoice(pctx, await book(ada, m, 1));
		if (!inv.ok) throw new Error(inv.message);
		expect((await coreFor(1, s).billTo('invoice', inv.id, ada)).party).toBeNull();
		const pdf = await pricing.files!['invoice.pdf'].make(page(`/p/pricing/files/invoice.pdf?id=${inv.id}`, { settings: await settingsFor('pricing', s) }));
		const words = (await pdfText(pdf.body as Uint8Array)).flat().join(' ');
		expect(words).toContain('Ada Park');
		expect(words).not.toContain('Harbor Light Films');
		// Switched on again later, the draft made while it was off stays billed to the person.
		await setEnabled('crm', true, 1, s);
		expect((await coreFor(1, s).billTo('invoice', inv.id, ada)).party).toBeNull();
	});
});

describe('timeline payment lines', async () => {
	const { paymentLine } = await import('../../src/plugins/crm/crm.ts');
	it('a refund reads as a refund, a payment as a payment', () => {
		expect(paymentLine({ amount_cents: -10000, currency: 'EUR', provider: 'refund', number: 'INV-2026-0001', invoice_id: 1 })).toBe('Refund of €100.00 on invoice INV-2026-0001');
		expect(paymentLine({ amount_cents: 13020, currency: 'EUR', provider: 'cash', number: 'INV-2026-0001', invoice_id: 1 })).toBe('Payment of €130.20 on invoice INV-2026-0001 • Cash');
	});
});
