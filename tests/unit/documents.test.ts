// Business documents as PDFs (ctx.core.document): every line of a long invoice is in the file, money that needs
// a font beyond Latin-1 (€) prints, a name longer than a line wraps instead of being cut, pages are numbered, and
// the totals are the stored ones, which a hand count checks.
import { decodePDFRawStream, PDFArray, PDFDocument, type PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { seeThrough } from '../../src/lib/server/settings';
import { renderDocument, DOC_MAX_ROWS, type Letterhead } from '../../src/lib/server/document-pdf';
import { cleanLetterheadLines } from '../../src/lib/server/documents';
import { invoiceSpec, totalsOf } from '../../src/plugins/pricing/document';
import { taxLabel } from '../../src/plugins/pricing/totals';
import type { Invoice } from '../../src/plugins/pricing/index';
import { money } from '../../src/plugins/pricing/price';
import { pdfText } from '../helpers/pdf-text';

const HEAD: Letterhead = { name: 'Harbor Camera Rentals', accent: '#1e5bc6', lines: ['12 Harbor St, Long Beach CA 90802', 'Tax ID 12-3456789'], logo: null };
const LONG = 'ARRI Alexa Mini LF camera body with the long-named accessory package, matte box, follow focus and three batteries!';

/** A stand-in for the plugin's database handle: the rows an invoice reads, nothing else. */
function fakeDb(lines: Array<{ kind: string; label: string; qty: number; unit_cents: number; amount_cents: number }>) {
	return {
		all: async () => lines,
		get: async (q: string) => (q.includes('FROM borrowers') ? { name: 'Dana Reyes', email: 'dana@example.com', group_name: 'Night shoot crew' } : q.includes('FROM bookings') ? { id: 42, pickup_at: '2026-12-01T17:00:00Z', return_at: '2026-12-08T17:00:00Z' } : undefined),
		run: async () => ({ changes: 0 }),
		dialect: () => 'sqlite'
	} as never;
}

function invoice(lines: Array<{ amount_cents: number }>, over: Partial<Invoice> = {}): Invoice {
	const sub = lines.reduce((n, l) => n + l.amount_cents, 0);
	const tax = Math.round(sub * 0.0825);
	return { tax_rate_bp: 825, id: 7, number: 'INV-2026-0042', booking_id: 42, borrower_id: 3, status: 'open', currency: 'EUR', subtotal_cents: sub, tax_cents: tax, total_cents: sub + tax, paid_cents: 0, token: 'x'.repeat(48), note: 'Bank transfer: IBAN DE89 3704 0044 0532 0130 00.', due_on: '2026-12-22', created_at: '2026-12-08T18:00:00Z', issued_at: '2026-12-08T18:00:00Z', paid_at: null, ...over };
}

describe('invoice PDF', () => {
	it('carries all 60 lines, a 120-character name whole, € amounts, page numbers and the hand-counted totals', async () => {
		const rows = Array.from({ length: 60 }, (_, i) => {
			const qty = (i % 3) + 1, unit = 1250 + i * 37;
			return { kind: i === 0 ? 'rental' : i === 59 ? 'late' : 'rental', label: i === 0 ? LONG : `Line ${String(i + 1).padStart(2, '0')}: lens kit ${i + 1}`, qty, unit_cents: unit, amount_cents: qty * unit };
		});
		expect(LONG.length).toBeGreaterThanOrEqual(110);
		const inv = invoice(rows);
		// The hand count: sum of qty × unit, tax at 8.25%, rounded to the cent.
		let sub = 0;
		for (let i = 0; i < 60; i++) sub += ((i % 3) + 1) * (1250 + i * 37);
		const tax = Math.round(sub * 0.0825);
		expect(inv.subtotal_cents).toBe(sub);
		expect(inv.total_cents).toBe(sub + tax);

		const spec = await invoiceSpec(fakeDb(rows), inv, rows, { settings: { contact: 'desk@example.com' }, zone: 'America/Los_Angeles', terms: { booking: 'rental' }, payOnline: true, payUrl: 'https://rent.example.com/pub/pricing/invoice/abc' });
		const pdf = await renderDocument(spec, HEAD);
		const pages = await pdfText(pdf);
		expect(pages.length).toBeGreaterThanOrEqual(2);
		const all = pages.map((p) => p.join(' ')).join('\n');
		for (let i = 2; i <= 60; i++) expect(all).toContain(`Line ${String(i).padStart(2, '0')}`);
		// The long name is wrapped, not cut: every word of it is there, in order.
		const words = all.replace(/\s+/g, ' ');
		let at = 0;
		for (const w of LONG.split(' ')) {
			const next = words.indexOf(w, at);
			expect(next, `"${w}" of the long name`).toBeGreaterThanOrEqual(0);
			at = next + w.length;
		}
		expect(all).toContain('€');
		expect(all).toContain(money(sub, 'EUR'));
		expect(all).toContain(money(tax, 'EUR'));
		expect(all).toContain(money(sub + tax, 'EUR'));
		expect(all).toContain('Tax (8.25%)');
		pages.forEach((p, i) => expect(p.join(' ')).toContain(`Page ${i + 1} of ${pages.length}`));
		// The table's header is repeated on the next page.
		expect(pages[1].join(' ')).toContain('Description');
		expect(all).toContain('Harbor Camera Rentals');
		expect(all).toContain('INV-2026-0042');
		expect(all).toContain('IBAN DE89');
		expect(all).toContain('Pay online: https://rent.example.com/pub/pricing/invoice/abc');
	});

	it('stamps a paid invoice and shows what was paid and the balance', async () => {
		const rows = [{ kind: 'rental', label: 'Tripod', qty: 1, unit_cents: 1000, amount_cents: 1000 }];
		const inv = invoice(rows, { status: 'paid', paid_cents: 1083, paid_at: '2026-12-09T18:00:00Z', currency: 'USD' });
		const t = totalsOf(inv);
		expect(t.map((x) => x.label)).toEqual(['Subtotal', 'Tax (8.25%)', 'Total', 'Paid', 'Balance due']);
		const pdf = await renderDocument(await invoiceSpec(fakeDb(rows), inv, rows, { settings: {}, zone: 'UTC', terms: {} }), HEAD);
		const all = (await pdfText(pdf)).flat().join(' ');
		expect(all).toContain('PAID');
		expect(all).toContain('$0.00');
		expect(all).not.toContain('How to pay');
	});

	it('says the tax rate the invoice was made with (stored, never worked back from the sums)', () => {
		expect(taxLabel(825)).toBe('Tax (8.25%)');
		expect(taxLabel(1000)).toBe('Tax (10%)');
		expect(taxLabel(null)).toBe('Tax');
	});

	it('refuses more rows than one document holds, in words', async () => {
		const rows = Array.from({ length: DOC_MAX_ROWS + 1 }, () => ['x']);
		await expect(renderDocument({ kind: 'invoice', title: 'Invoice', table: { columns: [{ label: 'What' }], rows } }, HEAD)).rejects.toThrow(/more than 2000 lines/);
	});

	it('paints its own white paper on every page, so nothing behind it shows through (a dark page, a picture made of it)', async () => {
		const rows = Array.from({ length: 120 }, (_, i) => [`Line ${i}`]);
		const doc = await PDFDocument.load(await renderDocument({ kind: 'invoice', title: 'Invoice', table: { columns: [{ label: 'What' }], rows } }, HEAD));
		expect(doc.getPageCount()).toBeGreaterThan(1);
		for (const page of doc.getPages()) {
			const all = page.node.Contents() as PDFArray | PDFRawStream;
			const first = all instanceof PDFArray ? all.lookup(0) : all;
			const drawn = Buffer.from(decodePDFRawStream(first as PDFRawStream).decode()).toString('latin1');
			const { width, height } = page.getSize();
			// The first thing filled is the whole page, in white.
			const before = drawn.slice(0, drawn.search(/\nf\b/));
			expect(before).toMatch(/\b1 1 1 rg\b/);
			expect(before).toContain(`${width} ${height} l`);
		}
	});

	it('knows a logo that may be see-through, which gets white behind it in the dark theme', () => {
		const url = (type: string, b: number[]) => `data:image/${type};base64,${Buffer.from([...b, ...Array(40).fill(0)]).toString('base64')}`.slice(0, 80);
		const png = (color: number) => url('png', [...Array(24).fill(1), 8, color]);
		const webp = (kind: string, flags = 0) => url('webp', [...Buffer.from('RIFF0000WEBP' + kind + '0000', 'latin1'), flags]);
		for (const x of [png(3), png(4), png(6), webp('VP8L'), webp('VP8X', 0x10)]) expect(seeThrough(x)).toBe(true);
		for (const x of [png(0), png(2), webp('VP8 '), webp('VP8X', 0), url('jpeg', Array(26).fill(6)), '', 'nonsense']) expect(seeThrough(x)).toBe(false);
	});

	it('nobody signs a page with nothing on it: the last lines go over with the sums and the signatures', async () => {
		const pages = async (n: number) => (await pdfText(await renderDocument({ kind: 'x', ref: 1, title: 'Checkout list', table: { columns: [{ label: 'Qty', align: 'right' }, { label: 'Item', width: 4 }], rows: Array.from({ length: n }, (_, i) => ['1', `Thing ${i + 1}`]), totals: [{ label: 'Pieces', value: String(n), strong: true }] }, signatures: [{ label: 'Received by', name: '', blank: true }] }, HEAD)));
		let turned = 0;
		for (let n = 1; n < 75; n++) {
			const p = await pages(n), last = p.at(-1)!;
			expect(last.includes('Received by'), `${n} lines`).toBe(true);
			expect(last.some((x) => /^Thing \d+$/.test(x)), `${n} lines: gear on the page that is signed`).toBe(true);
			expect(last.includes('Pieces'), `${n} lines: the sums beside them`).toBe(true);
			expect(p.flat().filter((x) => /^Thing \d+$/.test(x))).toHaveLength(n);
			if (p.length > 1) turned++;
		}
		expect(turned).toBeGreaterThan(20);
	});
	it('a few closing words, signed or not, never stand on a page without gear', async () => {
		for (const signatures of [undefined, [{ label: 'Customer', name: '', blank: true as const }]]) {
			let turned = 0;
			for (let n = 4; n < 60; n++) {
				const p = await pdfText(await renderDocument({ kind: 'x', ref: 1, title: 'Invoice', table: { columns: [{ label: 'Item', width: 4 }, { label: 'Total' }], rows: Array.from({ length: n }, (_, i) => [`Thing ${i + 1}`, '1']), totals: [{ label: 'Sum', value: '9', strong: true }] }, sections: [{ heading: 'How to pay', text: 'At the counter.' }], signatures }, HEAD));
				expect(p.at(-1)!.some((x) => /^Thing/.test(x)), `${n} lines`).toBe(true);
				expect(p.at(-1), `${n} lines`).toEqual(expect.arrayContaining(['Sum', 'At the counter.']));
				expect(p.flat().filter((x) => /^Thing \d+$/.test(x))).toHaveLength(n);
				if (p.length > 1) turned++;
			}
			expect(turned).toBeGreaterThan(5);
		}
	});
	it('a group is never cut in two for the sums, and ten lines with their codes stay on one page', async () => {
		const rows = (groups: number[]) => groups.flatMap((n, g) => [{ group: `Group ${g + 1}`, value: '$1.00' }, ...Array.from({ length: n }, (_, i) => ({ cells: [`Thing ${g + 1}.${i + 1}`, '1'], sub: ['CAM001'] }))]);
		const draw = async (groups: number[]) => pdfText(await renderDocument({ kind: 'x', ref: 1, title: 'Invoice', parties: [{ label: 'Bill to', lines: ['Avery Example'] }], table: { columns: [{ label: 'Item', width: 4 }, { label: 'Total', align: 'right' }], rows: rows(groups), totals: [{ label: 'Subtotal', value: '$3.00' }, { label: 'Tax', value: '$1.00' }, { label: 'Total', value: '$4.00', strong: true }] }, sections: [{ heading: 'How to pay', text: 'At the counter.' }] }, HEAD));
		expect(await draw([4, 3, 3])).toHaveLength(1);
		let turned = 0;
		for (let n = 5; n < 20; n++) {
			const p = await draw([n, 4, 4]);
			if (p.length === 1) continue;
			turned++;
			const last = p.at(-1)!.filter((x) => /^Thing 3\./.test(x));
			expect([0, 4], `${n}: the last group whole on one page`).toContain(p[0].filter((x) => /^Thing 3\./.test(x)).length);
			expect(last.length, `${n}: gear beside the sums`).toBeGreaterThan(0);
			expect(p.flat().filter((x) => /^Thing/.test(x)).length).toBe(n + 8);
		}
		expect(turned).toBeGreaterThan(3);
	});
	it('dates with a year stay on one line, all in one size', async () => {
		const p = (await pdfText(await renderDocument({ kind: 'x', ref: 1, title: 'List', facts: [{ label: 'Due back', value: 'Wed, Sep 30, 2026, 10:30 AM' }, { label: 'Was due', value: 'Wed, Sep 30, 2026, 12:30 PM' }, { label: 'Printed', value: 'Mon, Sep 28, 2026' }] }, HEAD))).flat();
		for (const w of ['Wed, Sep 30, 2026, 10:30 AM', 'Wed, Sep 30, 2026, 12:30 PM', 'Mon, Sep 28, 2026']) expect(p).toContain(w);
	});
	it('the last words of long terms, with their heading, stand on the page that is signed', async () => {
		let turned = 0;
		for (let n = 1; n < 60; n++) {
			const p = await pdfText(await renderDocument({ kind: 'x', ref: 1, title: 'Contract', table: { columns: [{ label: 'Item' }], rows: Array.from({ length: n }, (_, i) => [`Thing ${i + 1}`]) }, sections: [{ heading: 'Care', text: Array(16).fill('Keep it dry.').join('\n\n') }, { heading: 'Signing', text: 'First words.\n\nLast words.' }], signatures: [{ label: 'Customer', name: '', blank: true }] }, HEAD));
			expect(p.at(-1), `${n} lines`).toEqual(expect.arrayContaining(['Last words.', 'Customer']));
			expect(p.flat().filter((x) => x === 'Last words.')).toHaveLength(1);
			if (p.length > 1 && !p.at(-1)!.some((x) => /^Thing/.test(x))) turned++;
		}
		expect(turned).toBeGreaterThan(0);
	});
	it('a third party stands under the first two', async () => {
		const p = (await pdfText(await renderDocument({ kind: 'x', ref: 1, title: 'Contract', parties: [{ label: 'Between', lines: ['A'] }, { label: 'And', lines: ['B'] }, { label: 'For rental #1', lines: ['from here', 'to there'] }] }, HEAD))).flat();
		for (const w of ['Between', 'And', 'For rental #1', 'from here', 'to there']) expect(p).toContain(w);
	});
	it('draws a character the font lacks as "?" instead of failing', async () => {
		const pdf = await renderDocument({ kind: 'x', title: 'Note', sections: [{ text: 'Rental 東京 ok' }] }, HEAD);
		expect((await pdfText(pdf)).flat().join(' ')).toContain('Rental ?? ok');
	});

	it('keeps the letterhead to five cleaned lines', () => {
		expect(cleanLetterheadLines('  12 Harbor St  \n\n Tax ID 1\n3\n4\n5\n6')).toEqual(['12 Harbor St', 'Tax ID 1', '3', '4', '5']);
	});
});
