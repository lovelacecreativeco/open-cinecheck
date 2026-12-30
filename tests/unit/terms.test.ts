import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { coreFor } from '../../src/lib/server/plugin-core';
import { openStore, run, all, type Store } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource, saveSettings } from '../../src/lib/server/plugins';
import { terms } from '../../src/plugins/terms/index';
import { pricing } from '../../src/plugins/pricing/index';
import { bookingRef } from '../../src/plugins/kit';
import { fillTerms, headingOf, inForce, readTerms, unknownPlaceholders } from '../../src/plugins/terms/terms';
import { userAgreement, userRecordPdf } from '../../src/plugins/user-agreement/index';
import { checkoutAgreement, recordPdf } from '../../src/plugins/checkout-agreement/index';
import { createInvoice, issueInvoice } from '../../src/plugins/pricing/index';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { settingsFor } from '../../src/lib/server/plugins';
import type { PageContext } from '../../src/lib/plugin-api';
import { pdfText } from '../helpers/pdf-text';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('terms'));
	setPluginSource(() => [terms, pricing, userAgreement, checkoutAgreement]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
});
const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
const ctx = (extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/p/terms'), settings: {}, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...extra });
const save = (v: Record<string, string>) => terms.pages![''].actions!.save({ ...ctx(), form: form(v) });

describe('terms', () => {
	it('fills placeholders, leaves unknown ones out, and refuses them on save', () => {
		expect(fillTerms('Hi {{ borrower }}, see {{number}}.{{nope}}', { borrower: 'Ada', number: 'INV-1' })).toBe('Hi Ada, see INV-1.');
		expect(unknownPlaceholders('{{borrower}} {{Price}} {{price}}')).toEqual(['price']);
		const r = readTerms(form({ title: 'Rental terms', body: 'Pay {{price}}', place_invoice: 'yes' }));
		expect(r.ok === false && r.errors.body).toMatch(/isn’t a placeholder/);
	});

	it('prints on the documents chosen, filled in, and a new version replaces the old on new PDFs', async () => {
		await setEnabled('terms', true, null, s);
		expect(await save({ title: 'Rental terms', body: '{{borrower}} pays late fees on {{number}}.', place_invoice: 'yes' })).toMatchObject({ redirect: expect.stringMatching(/saved=1/) });
		const core = coreFor(1, s);
		const doc = (kind: string) => core.document({ kind, title: kind === 'invoice' ? 'Invoice' : 'Quote', number: 'INV-0007', parties: [{ label: 'Bill to', lines: ['Ada Park'] }] });
		const inv = await doc('invoice');
		const words = (await pdfText((inv as { pdf: Uint8Array }).pdf)).flat().join(' ');
		expect(words).toContain('Rental terms');
		expect(words).toContain('Ada Park pays late fees on INV-0007.');
		const q = await doc('quote');
		expect((await pdfText((q as { pdf: Uint8Array }).pdf)).flat().join(' ')).not.toContain('Rental terms');
		// A second version: same id, version 2, and the old one is kept and can't be changed.
		const id = (await all<{ id: number }>(sql`SELECT id FROM p_terms_docs`, s))[0].id;
		expect(await save({ id: String(id), title: 'Rental terms', body: 'Changed.', place_invoice: 'yes', place_quote: 'yes' })).toMatchObject({ redirect: expect.stringMatching(/saved=2/) });
		expect(await save({ id: String(id), title: 'Rental terms', body: 'Changed.', place_invoice: 'yes', place_quote: 'yes' })).toMatchObject({ redirect: expect.stringMatching(/saved=same/) });
		expect((await all(sql`SELECT * FROM p_terms_versions`, s)).length).toBe(2);
		await expect(run(sql`UPDATE p_terms_versions SET body = 'x'`, s)).rejects.toThrow(/never changed/);
		expect((await pdfText(((await doc('quote')) as { pdf: Uint8Array }).pdf)).flat().join(' ')).toContain('Changed.');
		// Removed: no longer printed, versions kept; the audit log holds no words of the terms.
		await terms.pages![''].actions!.remove({ ...ctx(), form: form({ id: String(id) }) });
		expect((await pdfText(((await doc('invoice')) as { pdf: Uint8Array }).pdf)).flat().join(' ')).not.toContain('Changed.');
		const audit = (await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action LIKE 'terms_%'`, s)).map((a) => a.data).join(' ');
		expect(audit).not.toMatch(/Rental|Changed|late fees/);
	});

	it('does nothing while switched off, and only an admin may save', async () => {
		await setEnabled('terms', true, null, s);
		await save({ title: 'Rental terms', body: 'x y z', place_invoice: 'yes' });
		await setEnabled('terms', false, null, s);
		const pdf = await coreFor(1, s).document({ kind: 'invoice', title: 'Invoice' });
		expect((await pdfText((pdf as { pdf: Uint8Array }).pdf)).flat().join(' ')).not.toContain('Rental terms');
		expect(terms.pages![''].adminActions).toEqual(['save', 'remove']);
	});

	it('a textarea plugin setting keeps its lines and refuses past its length', async () => {
		const p = { ...terms, id: 'tx', settings: [{ key: 'note', label: 'Note', type: 'textarea' as const, default: '', maxLength: 20 }] };
		setPluginSource(() => [p]);
		expect(await saveSettings('tx', form({ note: 'line one\r\nline two' }), null, s)).toMatchObject({ ok: true });
		expect((await all<{ settings: string }>(sql`SELECT settings FROM plugin_state WHERE id = 'tx'`, s))[0].settings).toContain('line one\\nline two');
		expect(await saveSettings('tx', form({ note: 'x'.repeat(21) }), null, s)).toMatchObject({ ok: false, message: /under 20/ });
	});

	it('placeholders: the due date, the booking’s and invoice’s own numbers, {{program}} as {{business}}', () => {
		expect(fillTerms('{{program}} • {{booking}} • {{invoice}} • due {{due}} • {{number}}', { business: 'Northside', booking: 'Booking #3', invoice: 'INV-2026-0001', due: 'Dec 23, 2026', number: 'INV-2026-0001' })).toBe('Northside • Booking #3 • INV-2026-0001 • due Dec 23, 2026 • INV-2026-0001');
		// Where a document has none, it prints nothing; old placeholders still work.
		expect(fillTerms('Pay by {{due}}.', { number: 'Booking #3' })).toBe('Pay by.');
		// An empty placeholder takes its comma with it.
		expect(fillTerms('Accepted on {{number}}, {{booking}}, dated {{date}}.', { number: 'Q-2026-0003', date: 'December 9, 2026' })).toBe('Accepted on Q-2026-0003, dated December 9, 2026.');
		expect(fillTerms('For {{number}}, {{booking}}.', { number: 'Q-1' })).toBe('For Q-1.');
		expect(fillTerms('Hi {{borrower}}, welcome ({{booking}}).', {})).toBe('Hi, welcome.');
		expect(fillTerms('{{booking}}, then return it.', {})).toBe('then return it.');
		expect(readTerms(form({ title: 'Rental terms', body: 'Due {{due}} on {{invoice}} for {{booking}}', place_invoice: 'yes' })).ok).toBe(true);
	});

	it('bookingRef: the program’s own word for a booking, on every document', () => {
		expect(bookingRef({ booking: 'checkout' }, 5)).toBe('Checkout #5');
		expect(bookingRef(undefined, 5)).toBe('Booking #5');
	});

	it('inForce: the version saved by then, of documents that existed and weren’t removed, printing on that kind', () => {
		const docs = [{ id: 1, created_at: '2026-01-01T00:00:00Z', removed_at: null }, { id: 2, created_at: '2026-03-01T00:00:00Z', removed_at: '2026-05-01T00:00:00Z' }];
		const v = (doc_id: number, version: number, created_at: string, places: string[]) => ({ doc_id, version, title: `T${doc_id}`, body: `v${version}`, places: JSON.stringify(places), created_at });
		const versions = [v(1, 1, '2026-01-01T00:00:00Z', ['invoice']), v(1, 2, '2026-04-01T00:00:00Z', ['invoice', 'quote']), v(2, 1, '2026-03-01T00:00:00Z', ['invoice'])];
		expect(inForce(docs, versions, 'invoice', '2026-02-01T00:00:00Z').map((x) => `${x.doc_id}:${x.version}`)).toEqual(['1:1']);
		expect(inForce(docs, versions, 'invoice', '2026-04-15T00:00:00Z').map((x) => `${x.doc_id}:${x.version}`)).toEqual(['1:2', '2:1']);
		expect(inForce(docs, versions, 'invoice', '2026-06-01T00:00:00Z').map((x) => `${x.doc_id}:${x.version}`)).toEqual(['1:2']);
		// Refusals: before any terms, a kind not ticked then, and nonsense times get nothing.
		expect(inForce(docs, versions, 'invoice', '2025-12-31T00:00:00Z')).toEqual([]);
		expect(inForce(docs, versions, 'quote', '2026-02-01T00:00:00Z')).toEqual([]);
		expect(inForce(docs, versions, 'invoice', 'not a time')).toEqual([]);
		expect(headingOf({ title: 'Rental terms', version: 2 })).toBe('Rental terms • Version 2');
	});

	it('terms changed after an invoice is issued and an agreement signed leave both PDFs on version 1', async () => {
		for (const p of ['terms', 'pricing', 'checkout-agreement', 'user-agreement']) await setEnabled(p, true, 1, s);
		expect(await save({ title: 'Rental terms', body: 'TERMS-ALPHA: {{borrower}} pays within 14 days of {{booking}}, by {{due}}.', place_invoice: 'yes', 'place_checkout-record': 'yes', 'place_user-agreement-record': 'yes' })).toMatchObject({ redirect: expect.stringMatching(/saved=1/) });
		// A booking, its invoice issued, its checkout agreement signed.
		const m = await modelId('Camera', 'Cameras', s);
		await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, 'CAM001', 'in_service', ${new Date().toISOString()})`, s);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '2500' FROM models WHERE id = ${m}`, s);
		const who = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid);
		const pickup = new Date(Date.now() + 3_600_000);
		const b = await createBooking({ borrowerId: who, pickupAt: pickup, returnAt: new Date(pickup.getTime() + 2 * 86_400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: 1 }, s);
		if (!b.ok) throw new Error('no booking');
		const pctx = { db: pluginDb(s), settings: await settingsFor('pricing', s), now: new Date(), zone: 'UTC', core: coreFor(1, s), staffId: 1 };
		const inv = await createInvoice(pctx, b.id);
		if (!inv.ok) throw new Error(inv.message);
		expect(await issueInvoice(pctx, inv.id)).toMatchObject({ ok: true });
		const load = (await checkoutAgreement.pages!.sign.load!(ctx({ url: new URL(`http://x/p/checkout-agreement/sign?booking=${b.id}`) }))) as { print: string; termsPrint: string; termsCount: number; text: { version: number }; sections: Array<{ heading: string; body: string }> };
		// The page to sign shows the terms that will be pinned, filled as the record fills them, each with its tick.
		expect(load.termsCount).toBe(1);
		expect(load.sections.at(-1)).toMatchObject({ heading: 'Rental terms • Version 1', body: `TERMS-ALPHA: Ada Park pays within 14 days of Booking #${b.id}, by.` });
		const f: Record<string, string> = { booking: String(b.id), print: load.print, terms_print: load.termsPrint, version: String(load.text.version), name: 'Ada Park', no_draw: 'yes' };
		load.sections.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
		// The terms' own tick is needed, and a print that isn't what would be pinned now is refused, nothing written.
		const noTick = { ...f };
		delete noTick[`agree_${load.sections.length - 1}`];
		expect(await checkoutAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form(noTick) })).toMatchObject({ ok: false, errors: { [`agree_${load.sections.length - 1}`]: expect.any(String) } });
		expect(await checkoutAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form({ ...f, terms_print: '' }) })).toMatchObject({ ok: false, changed: true, redirect: expect.stringContaining('changed=terms') });
		expect((await all(sql`SELECT 1 FROM p_checkout_agreement_signatures`, s)).length).toBe(0);
		expect(await checkoutAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form(f) })).toMatchObject({ ok: true });
		const sig = (await all<{ terms_print: string | null }>(sql`SELECT terms_print FROM p_checkout_agreement_signatures`, s))[0];
		expect(sig.terms_print).toMatch(/^[0-9a-f]{64}$/);

		const fctx = { ...ctx(), url: new URL(`http://x/?id=${inv.id}`) };
		const invoiceWords = async (id: number) => (await pdfText((await pricing.files!['invoice.pdf'].make({ ...fctx, url: new URL(`http://x/?id=${id}`) })).body as Uint8Array)).flat().join(' ');
		const recordWords = async () => {
			const r = await recordPdf({ db: pluginDb(s), core: coreFor(1, s), zone: 'UTC' }, b.id);
			if (!r.ok) throw new Error(r.message);
			return (await pdfText(r.pdf)).flat().join(' ');
		};
		const before = { inv: await invoiceWords(inv.id), rec: await recordWords() };
		expect(before.inv).toContain('TERMS-ALPHA: Ada Park pays within 14 days of Booking #');
		expect(before.inv).toContain('Rental terms • Version 1');
		expect(before.rec).toContain('TERMS-ALPHA');
		const printOf = (w: string) => /Fingerprint ([0-9a-f ]{19})/.exec(w)?.[1];
		expect(printOf(before.rec)).toBeTruthy();

		// Version 2.
		const id = (await all<{ id: number }>(sql`SELECT id FROM p_terms_docs`, s))[0].id;
		expect(await save({ id: String(id), title: 'Rental terms', body: 'TERMS-BETA: {{borrower}} pays within 3 days, plus a 20% late charge.', place_invoice: 'yes', 'place_checkout-record': 'yes', 'place_user-agreement-record': 'yes' })).toMatchObject({ redirect: expect.stringMatching(/saved=2/) });
		const after = { inv: await invoiceWords(inv.id), rec: await recordWords() };
		for (const w of [after.inv, after.rec]) {
			expect(w).toContain('TERMS-ALPHA');
			expect(w).toContain('Rental terms • Version 1');
			expect(w).not.toContain('TERMS-BETA');
		}
		expect(after.inv).toBe(before.inv);
		expect(printOf(after.rec)).toBe(printOf(before.rec));
		// A new invoice (a draft, then issued) carries version 2.
		const two = await createInvoice(pctx, b.id, { followUp: true, empty: true });
		if (!two.ok) throw new Error(two.message);
		const draft = await invoiceWords(two.id);
		expect(draft).toContain('TERMS-BETA');
		expect(draft).toContain('Rental terms • Version 2');
		// A user agreement signed now pins version 2, and keeps it after a version 3.
		const uload = (await userAgreement.pages!.sign.load!(ctx({ url: new URL(`http://x/?borrower=${who}`) }))) as { text: { version: number }; sections: Array<{ heading: string }>; termsPrint: string };
		// The user agreement's page shows the terms it would pin too, and refuses a print that isn't theirs.
		expect(uload.sections.at(-1)?.heading).toBe('Rental terms • Version 2');
		const uf: Record<string, string> = { borrower: String(who), version: String(uload.text.version), name: 'Ada Park', no_draw: 'yes', terms_print: uload.termsPrint };
		uload.sections.forEach((_, i) => (uf[`agree_${i}`] = 'yes'));
		expect(await userAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form({ ...uf, terms_print: 'stale' }) })).toMatchObject({ ok: false, changed: true });
		expect(await userAgreement.pages!.sign.actions!.sign({ ...ctx(), form: form(uf) })).toMatchObject({ ok: true });
		await save({ id: String(id), title: 'Rental terms', body: 'TERMS-GAMMA.', place_invoice: 'yes', 'place_user-agreement-record': 'yes' });
		const usig = (await all<{ id: number; terms_print: string | null }>(sql`SELECT id, terms_print FROM p_user_agreement_signatures`, s))[0];
		expect(usig.terms_print).toMatch(/^[0-9a-f]{64}$/);
		const u = await userRecordPdf({ db: pluginDb(s), core: coreFor(1, s), zone: 'UTC' }, usig.id);
		const uw = (await pdfText((u as { pdf: Uint8Array }).pdf)).flat().join(' ');
		expect(uw).toContain('TERMS-BETA');
		expect(uw).toContain('Rental terms • Version 2');
		expect(uw).not.toContain('TERMS-GAMMA');
		await terms.pages![''].actions!.remove({ ...ctx(), form: form({ id: String(id) }) });
		expect(await invoiceWords(inv.id)).toContain('TERMS-ALPHA');
		expect(await invoiceWords(two.id)).not.toContain('TERMS-');
	});

	it('a record fixed before pins were kept prints what was in force at its time; pins are once per record', async () => {
		await setEnabled('terms', true, null, s);
		await save({ title: 'House rules', body: 'RULES-ONE', place_quote: 'yes' });
		const id = (await all<{ id: number }>(sql`SELECT id FROM p_terms_docs`, s))[0].id;
		const early = new Date(Date.now() - 1000).toISOString();
		const mid = new Date().toISOString();
		await new Promise((r) => setTimeout(r, 5));
		await save({ id: String(id), title: 'House rules', body: 'RULES-TWO', place_quote: 'yes' });
		const core = coreFor(1, s);
		const words = async (fixedAt: string | null, ref = 77) => (await pdfText(((await core.document({ kind: 'quote', ref, title: 'Quote', number: 'Q-1', fixedAt })) as { pdf: Uint8Array }).pdf)).flat().join(' ');
		expect(await words(early)).not.toContain('RULES-');
		expect(await words(mid)).toContain('RULES-ONE');
		expect(await words(null)).toContain('RULES-TWO');
		// Pinned: the same answer however often it is asked, and refused for nonsense.
		const a = await core.use<{ docs: unknown[]; print: string }>('terms', 'pin', { kind: 'quote', ref: 9, at: mid });
		const b2 = await core.use<{ docs: unknown[]; print: string }>('terms', 'pin', { kind: 'quote', ref: 9, at: mid });
		expect(a).toEqual(b2);
		expect(a!.docs).toEqual([{ id, version: 1 }]);
		expect(await core.use('terms', 'pin', { kind: 'nope', ref: 9, at: mid })).toBeNull();
		expect(await core.use('terms', 'pin', { kind: 'quote', ref: 0, at: mid })).toBeNull();
		await expect(run(sql`DELETE FROM p_terms_pins`, s)).rejects.toThrow(/never deleted/);
	});
});

describe('placeholders blank on signed agreements', async () => {
	const { blankOnAgreements, blankWarning } = await import('../../src/plugins/terms/terms.ts');
	it('names what prints nothing where the terms are ticked', () => {
		const body = '{{borrower}} pays {{invoice}} by {{due}} for {{booking}}.';
		expect(blankOnAgreements(body, ['checkout-record'])).toEqual([
			{ key: 'invoice', places: ['checkout-record'] },
			{ key: 'due', places: ['checkout-record'] }
		]);
		expect(blankOnAgreements(body, ['user-agreement-record']).map((b) => b.key)).toEqual(['invoice', 'due', 'booking']);
		const w = blankWarning(body, ['invoice', 'checkout-record'])!;
		expect(w).toContain('{{invoice}} prints nothing on signed checkout agreements');
		expect(w).toContain('{{due}}');
		expect(w).not.toContain('{{borrower}}');
	});
	it('says nothing when every placeholder fills, or no agreement is ticked', () => {
		expect(blankWarning('{{borrower}} signs for {{booking}} on {{date}}.', ['checkout-record'])).toBeNull();
		expect(blankWarning('Pay {{invoice}} by {{due}}.', ['invoice', 'quote'])).toBeNull();
	});
});
