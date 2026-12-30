// Pricing's money documents, each case reproduced from a real report:
// names outside western Latin printed "?"; the tax rate was worked back from rounded sums; a payment could
// pass the total and a credit note the invoice; a discount could outgrow its invoice; Pricing's address
// never reached the PDF; the Total band covered the row above; no Days column; "Or pay at the
// counter." with nothing before it.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { PDFPage } from 'pdf-lib';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking } from '../../src/lib/server/custody';
import { pluginDb, saveSettings, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { renderDocument, unprintable, type Letterhead } from '../../src/lib/server/document-pdf';
import { createInvoice, invoiceRef, issueInvoice, lines, pricing, recordPayment, type Invoice } from '../../src/plugins/pricing/index';
import { invoiceSpec, totalsOf } from '../../src/plugins/pricing/document';
import { issueCredit } from '../../src/plugins/pricing/credits';
import { bpPercent, discountOver, refundable, taxLabel } from '../../src/plugins/pricing/totals';
import { pdfText } from '../helpers/pdf-text';
import { freshWhere } from '../fresh-db';

let s: Store;
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};
const BASE = { tax_pct: '0', tax_next_pct: '0', week_days: '7', min_days: '1', grace_hours: '1', late_pct: '100', damage_pct: '0', due_days: '14', quote_days: '30', waiver_pct: '0', currency: 'USD' };

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-pricing-r1'));
	useStore(s);
	setPluginSource(() => [pricing]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
});

async function bookedInvoice(o: { days?: number; borrower?: string; group?: string; settings?: Record<string, string> } = {}) {
	await setEnabled('pricing', true, 1, s);
	if (o.settings) expect((await saveSettings('pricing', form({ ...BASE, ...o.settings }), 1, s)).ok).toBe(true);
	const m = await modelId('Camera', 'Cameras', s);
	await run(sql`INSERT INTO items (model_id, code, status, created_at) VALUES (${m}, 'CAM001', 'in_service', ${new Date().toISOString()})`, s);
	for (const [field, v] of [['day_rate', '2500'], ['replacement_value', '100000']])
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', ${field}, 'model', id, created_at, ${v} FROM models WHERE id = ${m}`, s);
	const b = (await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES (${o.borrower ?? 'Avery Example'}, 'avery@example.org', ${o.group ?? ''}, ${new Date().toISOString()})`, s)).lastInsertRowid;
	const pickup = new Date(Date.now() + 86_400_000);
	const r = await createBooking({ borrowerId: b, pickupAt: pickup, returnAt: new Date(pickup.getTime() + (o.days ?? 3) * 86_400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: 1 }, s);
	if (!r.ok) throw new Error('no booking');
	const ctx = { db: pluginDb(s), settings: await settingsFor('pricing', s), now: new Date(), zone: 'UTC', core: coreFor(1, s), staffId: 1 };
	const inv = await createInvoice(ctx, r.id);
	if (!inv.ok) throw new Error(inv.message);
	return { ctx, id: inv.id, booking: r.id, model: m };
}
const invoiceRow = async (id: number) => (await get<Invoice>(sql`SELECT * FROM p_pricing_invoices WHERE id = ${id}`, s))!;
const page = (ctx: Awaited<ReturnType<typeof bookedInvoice>>['ctx'], id: number, role: string, f: Record<string, string>) =>
	({ ...ctx, url: new URL('https://x.example/p/pricing/invoice?id=' + id), staffRole: role, terms: {}, form: form({ id: String(id), ...f }) }) as never;
const act = () => pricing.pages!['invoice'].actions!;
const docText = async (pdf: Uint8Array) => (await pdfText(pdf)).map((p) => p.join('')).join('\n');

describe('names outside western Latin print', () => {
	const HEAD: Letterhead = { name: 'Harbor Camera Rentals', accent: '#1e5bc6', lines: [], logo: null };
	it('“Łukasz Dvořák-Şahin” and “Łódź Kamera Sp. z o.o.” read back from the PDF as typed', async () => {
		const pdf = await renderDocument(
			{ kind: 'invoice', title: 'Invoice', number: 'INV-1', parties: [{ label: 'Bill to', lines: ['Łukasz Dvořák-Şahin', 'Łódź Kamera Sp. z o.o.'] }], table: { columns: [{ label: 'Description' }], rows: [['Dostawa: Żółta gęś, 東京 lens, Ελληνικά']] } },
			HEAD
		);
		const all = await docText(pdf);
		expect(all).toContain('Łukasz Dvořák-Şahin');
		expect(all).toContain('Łódź Kamera Sp. z o.o.');
		expect(all).toContain('Dostawa: Żółta gęś,');
		// Chinese and Greek have no font here: a visible "?" each, never a broken file.
		expect(all).toContain('?? lens, ????????');
	});
	it('says beforehand which characters can’t print, and nothing when all can', async () => {
		expect(unprintable(['Łukasz Dvořák-Şahin', 'Łódź', '€ “quoted” • — Кирилл Việt'])).toEqual([]);
		expect(unprintable(['東京 lens, Ελληνικά', '東'])).toEqual(['東', '京', 'Ε', 'λ', 'η', 'ν', 'ι', 'κ', 'ά']);
		expect(await coreFor(1, s).unprintable!(['Ελ'])).toEqual(['Ε', 'λ']);
	});
	it('the invoice page warns before its PDF is downloaded when the borrower’s name can’t print', async () => {
		const { ctx, id } = await bookedInvoice({ borrower: 'Ελένη 東' });
		await issueInvoice(ctx, id);
		const p = await pricing.pages!["invoice"].load!({ ...ctx, url: new URL('https://x.example/p/pricing/invoice?id=' + id), staffRole: 'admin', terms: {} } as never);
		const blocks = JSON.stringify((p as { blocks: unknown[] }).blocks);
		expect(blocks).toContain('Some characters can’t print on the PDF');
		expect(blocks.indexOf('Some characters can’t print')).toBeLessThan(blocks.indexOf('Download the invoice (PDF)'));
		const { ctx: c2, id: i2 } = await (async () => {
			s = await openStore(await freshWhere('cc-pricing-r1b'));
			useStore(s);
			await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
			return bookedInvoice({ borrower: 'Łukasz Dvořák-Şahin' });
		})();
		await issueInvoice(c2, i2);
		const p2 = await pricing.pages!["invoice"].load!({ ...c2, url: new URL('https://x.example/p/pricing/invoice?id=' + i2), staffRole: 'admin', terms: {} } as never);
		expect(JSON.stringify((p2 as { blocks: unknown[] }).blocks)).not.toContain('can’t print');
	});
});

describe('the tax rate printed is the one stored', () => {
	it('these cases print the rate set, never one worked back from rounded sums', () => {
		for (const [sub, bp] of [[7666, 825], [1000, 825], [500, 825], [333, 700], [199, 1900]] as const) {
			const tax = Math.round((sub * bp) / 10000);
			const label = totalsOf({ subtotal_cents: sub, tax_cents: tax, total_cents: sub + tax, paid_cents: 0, currency: 'EUR', status: 'open', tax_rate_bp: bp }).find((r) => r.label.startsWith('Tax'))!.label;
			expect(label).toBe(`Tax (${bpPercent(bp)})`);
		}
		expect(bpPercent(825)).toBe('8.25%');
		expect(bpPercent(1000)).toBe('10%');
		expect(bpPercent(750)).toBe('7.5%');
		expect(taxLabel(null)).toBe('Tax');
	});
	it('an invoice keeps the rate it was totalled at, and its PDF prints it after the setting changes', async () => {
		const { ctx, id } = await bookedInvoice({ settings: { tax_pct: '8.25' } });
		expect((await invoiceRow(id)).tax_rate_bp).toBe(825);
		await issueInvoice(ctx, id);
		expect((await saveSettings('pricing', form({ ...BASE, tax_pct: '19' }), 1, s)).ok).toBe(true);
		const inv = await invoiceRow(id);
		const spec = await invoiceSpec(ctx.db, inv, await lines(ctx.db, id), { settings: {}, zone: 'UTC', terms: {} });
		expect(spec.table!.totals!.map((t) => t.label)).toContain('Tax (8.25%)');
	});
});

describe('never more paid than owed, never more credited than paid on it', () => {
	it('a payment above what is owed is refused in words, with no way to record it anyway', async () => {
		const { ctx, id } = await bookedInvoice();
		await issueInvoice(ctx, id);
		for (const over of [{}, { over: "yes" }] as Array<Record<string, string>>) {
			const r = await act().record(page(ctx, id, 'admin', { amount: '5000.00', how: 'cash', ref: 'R-1', ...over }));
			expect(r).toMatchObject({ ok: false, message: expect.stringContaining('more than the $75.00 still owed') });
		}
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_pricing_payments`, s))!.n).toBe(0);
		// Inside the transaction too: a hand payment past what is left is never written.
		expect(await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: id, amountCents: 7501, currency: 'USD', provider: 'cash', providerRef: 'R-2' }, 1)).toBe('over');
		expect(await act().record(page(ctx, id, 'staff', { amount: '75.00', how: 'cash', ref: 'R-3' }))).toMatchObject({ ok: true });
		expect(await invoiceRow(id)).toMatchObject({ status: 'paid', paid_cents: 7500 });
		// The page no longer offers "record it anyway".
		const p = await pricing.pages!["invoice"].load!({ ...ctx, url: new URL('https://x.example/p/pricing/invoice?id=' + id), staffRole: 'admin', terms: {} } as never);
		expect(JSON.stringify(p)).not.toContain('record it anyway');
	});
	it('a credit note is capped at what was paid on the invoice, up to its total', async () => {
		const { ctx, id } = await bookedInvoice();
		await issueInvoice(ctx, id);
		const inv = await invoiceRow(id);
		// Money that really arrived through a provider is kept, even past the total…
		expect(await recordPayment(ctx.db, ctx.core, new Date(), { invoiceId: id, amountCents: 500000, currency: 'USD', provider: 'stripe', providerRef: 'cs_x', reference: invoiceRef(inv.token) })).toBe('recorded');
		const paid = await invoiceRow(id);
		expect(paid.paid_cents).toBe(500000);
		// …but a credit note gives back at most the invoice's total.
		expect(refundable(paid)).toBe(7500);
		expect(await issueCredit(ctx, id, { amountCents: 500000, how: 'stripe', reason: 'Too much' })).toMatchObject({ ok: false, message: expect.stringContaining('$75.00') });
		expect(await issueCredit(ctx, id, { amountCents: 7500, how: 'stripe', reason: 'Cancelled' })).toMatchObject({ ok: true });
		expect(await issueCredit(ctx, id, { amountCents: 1, how: 'stripe', reason: 'More' })).toMatchObject({ ok: false });
	});
});

describe('a discount never passes its invoice', () => {
	it('removing the charge the discount leaned on is refused, and the total equals its lines', async () => {
		const { ctx, id } = await bookedInvoice();
		expect(await act().addLine(page(ctx, id, 'admin', { kind: 'other', label: 'Charge', amount: '100.00' }))).toMatchObject({ ok: true });
		expect(await act().addLine(page(ctx, id, 'admin', { kind: 'discount', label: 'Discount', amount: '100.00' }))).toMatchObject({ ok: true });
		const charge = (await get<{ id: number }>(sql`SELECT id FROM p_pricing_lines WHERE invoice_id = ${id} AND label = 'Charge'`, s))!.id;
		const r = await act().removeLine(page(ctx, id, 'admin', { line: String(charge) }));
		expect(r).toMatchObject({ ok: false, message: expect.stringContaining('$25.00 more than the charges') });
		const ls = await all<{ amount_cents: number }>(sql`SELECT amount_cents FROM p_pricing_lines WHERE invoice_id = ${id} AND proposed = 0`, s);
		const inv = await invoiceRow(id);
		expect(ls.reduce((n, l) => n + l.amount_cents, 0)).toBe(inv.subtotal_cents);
		expect(inv.total_cents).toBe(inv.subtotal_cents + inv.tax_cents);
	});
	it('recalculating to less than the discount is refused and changes nothing; so is issuing one that got past', async () => {
		const { ctx, id, model } = await bookedInvoice();
		expect(await act().addLine(page(ctx, id, 'admin', { kind: 'discount', label: 'Discount', amount: '50.00' }))).toMatchObject({ ok: true });
		await run(sql`UPDATE record_fields SET value = '1000' WHERE field = 'day_rate' AND entity_id = ${model}`, s);
		const r = await act().recalc(page(ctx, id, 'admin', {}));
		expect(r).toMatchObject({ ok: false, message: expect.stringContaining('Not recalculated') });
		expect((await invoiceRow(id)).subtotal_cents).toBe(2500);
		// A row changed outside the actions: issuing still refuses it.
		await run(sql`UPDATE p_pricing_lines SET amount_cents = -9000, unit_cents = -9000 WHERE invoice_id = ${id} AND kind = 'discount'`, s);
		expect(await issueInvoice(ctx, id)).toMatchObject({ ok: false, message: expect.stringContaining('more than the charges') });
		expect(discountOver([2000, -4000])).toBe(2000);
		expect(discountOver([2000, 4000, -4000])).toBe(0);
	});
});

describe('Pricing’s address reaches the PDF letterhead', () => {
	it('printed under the name when Settings → Documents has no lines; the Documents lines win when set', async () => {
		const { ctx, id } = await bookedInvoice({ settings: { from_details: '12 Harbor St, Long Beach CA 90802 • Tax ID 12-3456789' } });
		await issueInvoice(ctx, id);
		const spec = await invoiceSpec(ctx.db, await invoiceRow(id), await lines(ctx.db, id), { settings: await settingsFor('pricing', s), zone: 'UTC', terms: {} });
		const a = await ctx.core.document(spec);
		expect(a.ok && (await docText(a.pdf))).toContain('Tax ID 12-3456789');
		await run(sql`INSERT INTO settings (key, value) VALUES ('doc_letterhead', '1 Dock Road')`, s);
		const b = await ctx.core.document(spec);
		const t = b.ok ? await docText(b.pdf) : '';
		expect(t).toContain('1 Dock Road');
		expect(t).not.toContain('Tax ID 12-3456789');
	});
});

describe('the Total band never covers the row above it', () => {
	it('no strong band reaches the glyphs of the row drawn before it', async () => {
		const rects: Array<{ y: number; height: number }> = [];
		const texts: Array<{ y: number; size: number; t: string }> = [];
		const dr = PDFPage.prototype.drawRectangle, dt = PDFPage.prototype.drawText;
		PDFPage.prototype.drawRectangle = function (o) {
			rects.push({ y: o?.y ?? 0, height: o?.height ?? 0 });
			return dr.call(this, o);
		};
		PDFPage.prototype.drawText = function (t, o) {
			texts.push({ y: o?.y ?? 0, size: o?.size ?? 0, t });
			return dt.call(this, t, o);
		};
		try {
			await renderDocument(
				{ kind: 'invoice', title: 'Invoice', table: { columns: [{ label: 'What' }, { label: 'Amount', align: 'right' }], rows: [['Tripod', '€10.00']], totals: [{ label: 'Subtotal', value: '€10.00' }, { label: 'Tax (8.25%)', value: '€0.83' }, { label: 'Total', value: '€10.83', strong: true }] } },
				{ name: 'Harbor', accent: '#1e5bc6', lines: [], logo: null }
			);
		} finally {
			PDFPage.prototype.drawRectangle = dr;
			PDFPage.prototype.drawText = dt;
		}
		const tax = texts.find((x) => x.t.startsWith('Tax ('))!;
		const band = rects.find((r) => r.height === 20 && r.y < tax.y)!;
		// Overpass descends about a quarter of the size below the baseline: the band's top must stay below that.
		expect(band.y + band.height).toBeLessThan(tax.y - tax.size * 0.25);
	});
});

describe('Days and the day rate; how to pay', () => {
	it('a rental line prints its days and its day rate, and the amount is their product', async () => {
		const { ctx, id } = await bookedInvoice({ days: 2 });
		await issueInvoice(ctx, id);
		const spec = await invoiceSpec(ctx.db, await invoiceRow(id), await lines(ctx.db, id), { settings: {}, zone: 'UTC', terms: {} });
		expect(spec.table!.columns.map((c) => c.label)).toEqual(['Item', 'Qty', 'Days', 'Per day', 'Total']);
		expect(spec.table!.rows[0]).toMatchObject({ cells: ['Camera', '1', '2', '$25.00', '$50.00'] });
	});
	it('“Pay at the counter.” when nothing comes before it; “Or …” after a way to pay online', async () => {
		const { ctx, id } = await bookedInvoice();
		await issueInvoice(ctx, id);
		const inv = await invoiceRow(id);
		const how = async (payOnline: boolean) => (await invoiceSpec(ctx.db, inv, await lines(ctx.db, id), { settings: {}, zone: 'UTC', terms: {}, payOnline, payUrl: 'https://x.example/pay' })).sections!.find((x) => x.heading === 'How to pay')!.text;
		expect((await how(false)).startsWith('Pay at the counter.')).toBe(true);
		expect(await how(false)).not.toContain('Or pay');
		expect(await how(true)).toContain('Pay online: https://x.example/pay\n\nOr pay at the counter.');
	});
});
