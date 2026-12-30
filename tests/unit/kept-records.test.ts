// An issued invoice and a signed record print what they printed when they were fixed.
// Changing Settings → Documents' lines, renaming the program, renaming the borrower, changing the time zone and
// uninstalling Terms change none of them. A signature made before this was kept keeps its fingerprint.
import { beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { openStore, run, all, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { setSetting } from '../../src/lib/server/settings';
import { setLetterheadLines } from '../../src/lib/server/documents';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { terms } from '../../src/plugins/terms/index';
import { pricing, createInvoice, issueInvoice, recordPayment, removePayment } from '../../src/plugins/pricing/index';
import { blankPdf, checkoutAgreement, recordPdf } from '../../src/plugins/checkout-agreement/index';
import { userAgreement, userRecordPdf } from '../../src/plugins/user-agreement/index';
import { keptExtra, readKeptRecord, recordSpec, withKeptRecord } from '../../src/plugins/signoff-kit';
import { readKept } from '../../src/plugins/pricing/document';
import { receiptFor } from '../../src/plugins/pricing/documents';
import { creditPdf, issueCredit, type Credit } from '../../src/plugins/pricing/credits';
import type { PageContext } from '../../src/lib/plugin-api';
import { pdfText } from '../helpers/pdf-text';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('kept-r3'));
	setPluginSource(() => [terms, pricing, checkoutAgreement, userAgreement]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	for (const p of ['terms', 'pricing', 'checkout-agreement', 'user-agreement']) await setEnabled(p, true, 1, s);
	await setSetting('name', 'Northside High Media', s);
	await setLetterheadLines('1 First Street, Oldtown\nVAT OLD-111', s);
});

const form = (v: Record<string, string>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
};
const page = (extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/p/x'), settings: {}, staffId: 1, staffRole: 'admin', terms: { booking: 'Checkout' }, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...extra });
const text = async (pdf: Uint8Array) => (await pdfText(pdf)).flat().join(' ');

async function setUp() {
	const saved = await terms.pages![''].actions!.save({ ...page(), form: form({ title: 'House terms', body: 'T-ONE: {{borrower}} signs for {{booking}} with {{business}}.', place_invoice: 'yes', 'place_checkout-record': 'yes', 'place_user-agreement-record': 'yes' }) });
	expect(saved).toMatchObject({ redirect: expect.stringMatching(/saved=1/) });
	const m = await modelId('Camera', 'Cameras', s);
	await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, 'CAM001', 'in_service', ${new Date().toISOString()})`, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '2500' FROM models WHERE id = ${m}`, s);
	const who = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid);
	const pickup = new Date(Date.UTC(2027, 0, 18, 11, 30));
	const b = await createBooking({ borrowerId: who, pickupAt: pickup, returnAt: new Date(pickup.getTime() + 2 * 86_400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: 1 }, s);
	if (!b.ok) throw new Error('no booking');
	return { who, bookingId: b.id };
}

/** The rename, the new lines, the new zone, the borrower renamed and Terms uninstalled. */
async function changeEverything(who: number) {
	await setSetting('name', 'Renamed Rentals LLC', s);
	await setLetterheadLines('9 Moved Road, Newtown\nVAT NEW-999', s);
	await run(sql`UPDATE borrowers SET name = 'Ada Park-Married' WHERE id = ${who}`, s);
	await setEnabled('terms', false, 1, s);
}

describe('records keep what they printed', () => {
	it('an issued invoice keeps its letterhead and its time zone; a draft follows today', async () => {
		const { who, bookingId } = await setUp();
		const pctx = { db: pluginDb(s), settings: await settingsFor('pricing', s), now: new Date(), zone: 'UTC', core: coreFor(1, s), staffId: 1 };
		const inv = await createInvoice(pctx, bookingId);
		if (!inv.ok) throw new Error(inv.message);
		expect(await issueInvoice(pctx, inv.id)).toMatchObject({ ok: true });
		const draft = await createInvoice(pctx, bookingId, { followUp: true, empty: true });
		if (!draft.ok) throw new Error(draft.message);
		const words = async (id: number, zone: string) => text((await pricing.files!['invoice.pdf'].make({ ...page({ zone, settings: pctx.settings }), url: new URL(`http://x/?id=${id}`) })).body as Uint8Array);
		const before = await words(inv.id, 'UTC');
		expect(before).toContain('Northside High Media');
		expect(before).toContain('VAT OLD-111');
		expect(before).toContain('Jan 18, 2027');
		const kept = readKept((await all<{ kept: string }>(sql`SELECT kept FROM p_pricing_invoices WHERE id = ${inv.id}`, s))[0].kept);
		expect(kept?.head).toEqual({ name: 'Northside High Media', lines: ['1 First Street, Oldtown', 'VAT OLD-111'] });
		expect(kept?.zone).toBe('UTC');

		await changeEverything(who);
		const after = await words(inv.id, 'Pacific/Auckland');
		expect(after).toBe(before);
		expect(after).not.toContain('Renamed Rentals');
		expect(after).not.toContain('NEW-999');
		// Refusal of the old behavior: a draft is not fixed, so it follows today's letterhead and zone.
		const d = await words(draft.id, 'Pacific/Auckland');
		expect(d).toContain('Renamed Rentals LLC');
		expect(d).toContain('VAT NEW-999');
	});

	it('a receipt and a credit note say what was so when they were made, whatever is paid or changed after', async () => {
		const { who, bookingId } = await setUp();
		const at = (zone = 'UTC', id = 0) => ({ ...page({ zone, terms: { booking: 'Rental' }, settings: {} }), url: new URL(`http://x/?id=${id}`) });
		const inv = await createInvoice(at(), bookingId);
		if (!inv.ok) throw new Error(inv.message);
		await issueInvoice(at(), inv.id);
		const pay = async (cents: number, ref: string) => { await recordPayment(at().db, at().core, new Date(), { invoiceId: inv.id, amountCents: cents, currency: 'USD', provider: 'cash', providerRef: ref }, 1); return (await all<{ id: number }>(sql`SELECT id FROM p_pricing_payments WHERE provider_ref = ${ref}`, s))[0].id; };
		await receiptFor(at(), await pay(1000, 'c-1'), 1);
		const credit = await issueCredit(at(), inv.id, { amountCents: 200, how: 'cash', reason: 'A dented case.' });
		if (!credit.ok) throw new Error(credit.message);
		const row = (await all<Credit>(sql`SELECT * FROM p_pricing_credits WHERE id = ${credit.id}`, s))[0];
		const papers = async (zone = 'UTC') => {
			const c = await creditPdf(at(zone), row);
			if (!c.ok) throw new Error(c.message);
			return [await text((await pricing.files!['receipt.pdf'].make(at(zone, 1))).body as Uint8Array), await text(c.pdf)];
		};
		const before = await papers();
		expect(before[0]).toContain('Still owed on the invoice $40.00');
		expect(before[1]).toContain('Paid on it $10.00');
		await pay(1500, 'c-2');
		await changeEverything(who);
		expect(await papers('Pacific/Auckland')).toEqual(before);
		// One made before receipts were kept follows today's name, but never says a later payment; from its first printing on
		// it is kept too.
		await run(sql`UPDATE p_pricing_receipts SET kept = NULL`, s);
		const old = (await papers())[0];
		expect(old).toContain('Still owed on the invoice $40.00');
		expect(old).toContain('Ada Park-Married');
		await run(sql`UPDATE borrowers SET name = 'Somebody Else'`, s);
		expect((await papers())[0]).toBe(old);
	});

	it('a payment taken off changes no credit note, and its receipt is void, not gone', async () => {
		const { bookingId } = await setUp();
		const at = (id = 0) => ({ ...page({ zone: 'UTC', terms: { booking: 'Rental' }, settings: {} }), url: new URL(`http://x/?id=${id}`) });
		const inv = await createInvoice(at(), bookingId);
		if (!inv.ok) throw new Error(inv.message);
		await issueInvoice(at(), inv.id);
		const pay = async (cents: number, ref: string) => {
			await recordPayment(at().db, at().core, new Date(), { invoiceId: inv.id, amountCents: cents, currency: 'USD', provider: 'cash', providerRef: ref }, 1);
			const id = Number((await all<{ id: number }>(sql`SELECT max(id) AS id FROM p_pricing_payments`, s))[0].id);
			await run(sql`UPDATE p_pricing_payments SET staff_id = 1 WHERE id = ${id}`, s);
			return id;
		};
		const first = await pay(1000, 'c-1'), second = await pay(500, 'c-2');
		await receiptFor(at(), first, 1);
		const number = await receiptFor(at(), second, 1);
		const credit = await issueCredit(at(), inv.id, { amountCents: 200, how: 'cash', reason: 'A dented case.' });
		if (!credit.ok) throw new Error(credit.message);
		const note = async () => {
			const r = await creditPdf(at(), (await all<Credit>(sql`SELECT * FROM p_pricing_credits WHERE id = ${credit.id}`, s))[0]);
			if (!r.ok) throw new Error(r.message);
			return text(r.pdf);
		};
		const receipt = async (id: number) => text((await pricing.files!['receipt.pdf'].make(at(id))).body as Uint8Array);
		const before = [await note(), await receipt(1)], taken = await receipt(2);
		expect(before[0]).toContain('Paid on it $15.00');
		expect(await removePayment(at().db, at().core, inv.id, second, { now: new Date('2027-01-20T12:00:00Z'), zone: 'UTC', staffId: 1 })).toMatchObject({ ok: true });
		expect([await note(), await receipt(1)]).toEqual(before);
		// The customer has the paper: the same number answers, with the same sum, and says it is void.
		const gone = await receipt(2);
		expect(gone).toContain(number!);
		expect(gone).toContain('$5.00');
		expect(gone).toContain('VOID');
		expect(gone).toContain('Void since Wed, Jan 20, 2027');
		expect(taken).not.toContain('VOID');
		// A credit note from before the whole page was kept adds up once more, then stays.
		const kept = JSON.parse((await all<{ kept: string }>(sql`SELECT kept FROM p_pricing_credits`, s))[0].kept);
		delete kept.spec;
		await run(sql`UPDATE p_pricing_credits SET kept = ${JSON.stringify(kept)}`, s);
		const old = await note();
		await run(sql`UPDATE p_pricing_payments SET amount_cents = 100 WHERE id = ${first}`, s);
		expect(await note()).toBe(old);
	});

	it('an issued invoice keeps the word for a booking and whom to ask, on the PDF and on the customer’s page', async () => {
		const { bookingId } = await setUp();
		const now = { ...page({ terms: { booking: 'Rental' }, settings: { ...(await settingsFor('pricing', s)), contact: 'desk@old.example' } }) };
		const inv = await createInvoice(now, bookingId);
		if (!inv.ok) throw new Error(inv.message);
		expect(await issueInvoice(now, inv.id)).toMatchObject({ ok: true });
		const token = (await all<{ token: string }>(sql`SELECT token FROM p_pricing_invoices WHERE id = ${inv.id}`, s))[0].token;
		const later = { ...now, terms: { booking: 'Loan' }, zone: 'Pacific/Auckland', program: 'Renamed', settings: { ...now.settings, contact: 'desk@new.example' }, rest: token, url: new URL(`http://x/?id=${inv.id}`) };
		const words = async (c: object) => text((await pricing.files!['invoice.pdf'].make({ ...now, url: later.url, ...c } as never)).body as Uint8Array);
		const before = await words({});
		expect(before).toMatch(/For rental #\d+/);
		expect(before).toContain('desk@old.example');
		expect(await words(later)).toBe(before);
		const pub = JSON.stringify(await pricing.public!.invoice.load(later as never));
		expect(pub).toContain('For the rental');
		expect(pub).toContain('hours of the rental counts as a day');
		expect(pub).toContain('Northside High Media\\n1 First Street, Oldtown');
		expect(pub).toContain('Jan 18, 2027');
		// Whom to ask today is still today's.
		expect(pub).toContain('desk@new.example');
	});

	it('a record says Student where the program did, and one signed before that was kept is laid out as it was', async () => {
		const { bookingId } = await setUp();
		const school = { terms: { booking: 'Checkout', borrower: 'Student' } };
		const load = (await checkoutAgreement.pages!.sign.load!(page({ url: new URL(`http://x/?booking=${bookingId}`), ...school }))) as { print: string; termsPrint: string; text: { version: number }; sections: unknown[] };
		const f: Record<string, string> = { booking: String(bookingId), print: load.print, terms_print: load.termsPrint, version: String(load.text.version), name: 'Ada Park', no_draw: 'yes' };
		load.sections.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
		expect(await checkoutAgreement.pages!.sign.actions!.sign({ ...page(school), form: form(f) })).toMatchObject({ ok: true });
		const drawn = async () => {
			const r = await recordPdf({ db: pluginDb(s), core: coreFor(1, s), zone: 'UTC', terms: { booking: 'Loan', borrower: 'Person' } }, bookingId);
			if (!r.ok) throw new Error(r.message);
			return (await pdfText(r.pdf)).flat();
		};
		const now = await drawn();
		expect(now).toContain('Student');
		// Signed as Checkout #1, whatever the program calls a booking since.
		expect(now).toContain(`Checkout #${bookingId}`);
		expect(now.join(' ')).not.toContain('Loan');
		const blank = await blankPdf({ db: pluginDb(s), core: coreFor(1, s), zone: 'UTC', now: new Date(), ...school }, bookingId);
		expect(blank.ok && (await pdfText(blank.pdf)).flat().filter((x) => x === 'Student').length).toBe(2);
		// As a row kept before 0.30.0: no word, no table.
		const k = JSON.parse((await all<{ kept: string }>(sql`SELECT kept FROM p_checkout_agreement_signatures`, s))[0].kept);
		delete k.word; delete k.table;
		const old = recordSpec({ kind: 'x', ref: 1, title: 'T', version: 1, sections: [{ heading: 'Care', body: 'Bring it back.' }], borrower: 'Ada', name: 'Ada', drawing: null, signedAt: '2026-01-01T00:00:00Z', fingerprint: 'f', zone: 'UTC' });
		expect(recordSpec({ kind: 'x', ref: 1, title: 'T', version: 1, sections: [{ heading: 'Care', body: 'Bring it back.' }], borrower: 'Ada', name: 'Ada', drawing: null, signedAt: '2026-01-01T00:00:00Z', fingerprint: 'f', zone: 'UTC', word: 'Student' }).sections?.[0].text).toBe('Bring it back.\u00a0Agreed.');
		expect(old.parties?.[0].label).toBe('Borrower');
		expect(old.sections?.[0].text).toBe('Bring it back.\n\nAgreed.');
		expect((await withKeptRecord(coreFor(1, s), old, readKeptRecord(JSON.stringify(k)), false)).keptSections?.[0].text).toMatch(/\n\nAgreed\.$/);
	});

	it('a signed checkout record keeps the filled terms, the borrower’s name, the letterhead and the zone; terms say Agreed', async () => {
		const { who, bookingId } = await setUp();
		const load = (await checkoutAgreement.pages!.sign.load!(page({ url: new URL(`http://x/p/checkout-agreement/sign?booking=${bookingId}`) }))) as { print: string; termsPrint: string; text: { version: number }; sections: Array<{ heading: string; body: string }>; ref: string };
		expect(load.ref).toBe(`Checkout #${bookingId}`);
		const f: Record<string, string> = { booking: String(bookingId), print: load.print, terms_print: load.termsPrint, version: String(load.text.version), name: 'Ada Park', no_draw: 'yes' };
		load.sections.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
		expect(await checkoutAgreement.pages!.sign.actions!.sign({ ...page(), form: form(f) })).toMatchObject({ ok: true });
		const row = (await all<{ kept: string }>(sql`SELECT kept FROM p_checkout_agreement_signatures`, s))[0];
		const k = readKeptRecord(row.kept);
		expect(k).toMatchObject({ borrower: 'Ada Park', zone: 'UTC', head: { name: 'Northside High Media' }, terms: [{ heading: 'House terms • Version 1', text: `T-ONE: Ada Park signs for Checkout #${bookingId} with Northside High Media.` }] });
		const words = async (zone: string, booking = 'Checkout') => {
			const r = await recordPdf({ db: pluginDb(s), core: coreFor(1, s), zone, terms: { booking, borrower: 'Person' } }, bookingId);
			if (!r.ok) throw new Error(r.message);
			return text(r.pdf);
		};
		const before = await words('UTC');
		expect(before).toContain(`T-ONE: Ada Park signs for Checkout #${bookingId} with Northside High Media.`);
		expect(before).toMatch(/House terms • Version 1 .*T-ONE.*Agreed\./);
		expect(before).toContain('VAT OLD-111');
		// The record page counts the terms' tick in the total.
		const rec = (await checkoutAgreement.pages!.record.load!(page({ url: new URL(`http://x/?booking=${bookingId}`) }))) as { signatures: Array<{ ticks: number; total: number }>; ref: string };
		expect(rec.signatures[0].ticks).toBe(rec.signatures[0].total);
		expect(rec.ref).toBe(`Checkout #${bookingId}`);

		await changeEverything(who);
		const after = await words('Pacific/Auckland', 'Loan');
		expect(after).toBe(before);
		expect(after).not.toContain('Married');
		expect(after).not.toContain('Renamed Rentals');
	});

	it('a signed user agreement keeps the same, paper or signed', async () => {
		const { who } = await setUp();
		const uload = (await userAgreement.pages!.sign.load!(page({ url: new URL(`http://x/?borrower=${who}`) }))) as { text: { version: number }; sections: Array<{ heading: string }>; termsPrint: string };
		const uf: Record<string, string> = { borrower: String(who), version: String(uload.text.version), name: 'Ada Park', no_draw: 'yes', terms_print: uload.termsPrint };
		uload.sections.forEach((_, i) => (uf[`agree_${i}`] = 'yes'));
		expect(await userAgreement.pages!.sign.actions!.sign({ ...page(), form: form(uf) })).toMatchObject({ ok: true });
		const id = (await all<{ id: number }>(sql`SELECT id FROM p_user_agreement_signatures`, s))[0].id;
		const words = async () => text(((await userRecordPdf({ db: pluginDb(s), core: coreFor(1, s), zone: 'UTC' }, id)) as { pdf: Uint8Array }).pdf);
		const before = await words();
		expect(before).toContain('T-ONE: Ada Park signs for');
		await changeEverything(who);
		expect(await words()).toBe(before);
	});

	it('keptExtra: a row with nothing kept adds nothing to its fingerprint; a kept one does, and changes with the terms', () => {
		expect(keptExtra(null)).toBe('');
		expect(readKeptRecord('not json')).toBeNull();
		expect(readKeptRecord(JSON.stringify({ terms: 'x' }))).toBeNull();
		const a = readKeptRecord(JSON.stringify({ terms: [{ heading: 'H', text: 'one' }], borrower: 'Ada', head: null, zone: 'Not/AZone' }));
		expect(a?.zone).toBeNull();
		const b = readKeptRecord(JSON.stringify({ terms: [{ heading: 'H', text: 'two' }], borrower: 'Ada', head: null, zone: 'UTC' }));
		expect(keptExtra(a)).toMatch(/^\|kept:[0-9a-f]{32}$/);
		expect(keptExtra(a)).not.toBe(keptExtra(b));
	});
});

describe('the gear on a signed agreement', () => {
	const sign = async (bookingId: number, change?: (f: Record<string, string>) => void) => {
		const load = (await checkoutAgreement.pages!.sign.load!(page({ url: new URL(`http://x/?booking=${bookingId}`) }))) as { print: string; tablePrint: string; termsPrint: string; text: { version: number }; sections: unknown[] };
		const f: Record<string, string> = { booking: String(bookingId), print: load.print, table_print: load.tablePrint, terms_print: load.termsPrint, version: String(load.text.version), name: 'Ada Park', no_draw: 'yes' };
		load.sections.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
		change?.(f);
		return checkoutAgreement.pages!.sign.actions!.sign({ ...page(), form: form(f) });
	};
	const words = async (id: number) => {
		const r = await recordPdf({ db: pluginDb(s), core: coreFor(1, s), zone: 'UTC', terms: { booking: 'Checkout' } }, id);
		if (!r.ok) throw new Error(r.message);
		return text(r.pdf);
	};
	it('prints in groups as it was shown, and stays so when the catalog changes', async () => {
		const { bookingId } = await setUp();
		expect(await sign(bookingId)).toMatchObject({ ok: true });
		const before = await words(bookingId);
		expect(before).toMatch(/Qty Item 1 Camera(?! In all)/);
		await run(sql`UPDATE models SET name = 'Renamed'`, s);
		await run(sql`UPDATE categories SET name = 'Elsewhere'`, s);
		expect(await words(bookingId)).toBe(before);
	});
	it('a table that changed while they read is refused; a page that showed none keeps the plain list', async () => {
		const { bookingId } = await setUp();
		expect(await sign(bookingId, (f) => (f.table_print = 'another'))).toMatchObject({ ok: false, changed: true });
		expect(await sign(bookingId, (f) => delete f.table_print)).toMatchObject({ ok: true });
		expect(readKeptRecord((await all<{ kept: string }>(sql`SELECT kept FROM p_checkout_agreement_signatures`, s))[0].kept)?.table).toBeUndefined();
	});
	it('a record from before the table was kept has the same fingerprint as before', () => {
		const old = { terms: [{ heading: 'H', text: 'one' }], borrower: 'Ada', head: null, zone: 'UTC' };
		const print = keptExtra(readKeptRecord(JSON.stringify(old)));
		// Fixed: worked out by the program as it was before the table (0.29.1).
		expect(print).toBe(`|kept:${createHash('sha256').update(JSON.stringify(['Ada', [['H', 'one']]])).digest('hex').slice(0, 32)}`);
		expect(keptExtra(readKeptRecord(JSON.stringify({ ...old, table: { columns: [{ label: 'Item' }], rows: [['Camera']] } })))).not.toBe(print);
	});
	it('signed on paper: a blank to print, recorded with where it is, for the gear the paper was printed for', async () => {
		const { bookingId } = await setUp();
		const ctx = { db: pluginDb(s), core: coreFor(1, s), zone: 'UTC', now: new Date(), terms: { booking: 'Checkout' } };
		const load = async () => (await checkoutAgreement.pages!.paper.load!(page({ url: new URL(`http://x/?booking=${bookingId}`) }))) as { code: string; state: string; any: boolean };
		const { code, state, any } = await load();
		expect([state, any]).toEqual(['none', true]);
		const blank = await blankPdf(ctx, bookingId);
		if (!blank.ok) throw new Error(blank.message);
		const said = await text(blank.pdf);
		for (const w of [code, 'Initials:', 'Name in print, and the date', 'T-ONE: Ada Park signs for']) expect(said).toContain(w);
		const record = (f: Record<string, string>, over = {}) => checkoutAgreement.pages!.paper.actions!.paper({ ...page(over), form: form({ booking: String(bookingId), code, ...f }) });
		expect(await record({ reason: '' })).toMatchObject({ ok: false, errors: { reason: expect.any(String) } });
		expect(await record({ reason: 'Blue binder' }, { kiosk: true })).toMatchObject({ ok: false });
		// More gear is booked after the paper was printed: that paper is not for this booking any more.
		await run(sql`UPDATE booking_lines SET qty = 2 WHERE booking_id = ${bookingId}`, s);
		expect(await record({ reason: 'Blue binder' })).toMatchObject({ ok: false, message: expect.stringContaining('changed') });
		await run(sql`UPDATE booking_lines SET qty = 1 WHERE booking_id = ${bookingId}`, s);
		expect(await record({ reason: 'Blue binder' })).toMatchObject({ ok: true });
		expect(await record({ reason: 'Blue binder' })).toMatchObject({ ok: true });
		expect(await all(sql`SELECT how, reason, drawing FROM p_checkout_agreement_signatures`, s)).toEqual([{ how: 'paper', reason: 'Blue binder', drawing: null }]);
		expect((await load()).state).toBe('signed');
		expect(await words(bookingId)).toContain('Blue binder');
	});
});
