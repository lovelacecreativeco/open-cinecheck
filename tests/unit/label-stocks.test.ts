// Label stocks (src/lib/label-grid.ts and the Label stocks plugin): every value range-checked in words, and the grid
// never overlapping or leaving the page, over random valid stocks. The PDF a stock makes is the page size it says.
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { checkStock, gridSlots, labelLayout, LABEL_PAD, perPage, stockWords, type LabelStock } from '../../src/lib/label-grid';
import { stockPdf, stockTestPdf } from '../../src/lib/server/labels';
import { formToStock, rowToStock } from '../../src/plugins/label-stocks/index';
import { BUILT_IN_GRIDS } from '../../src/lib/server/label-grids';
import { pdfText } from '../helpers/pdf-text';

const AVERY_5160 = { key: '1', name: 'Avery 5160', kind: 'sheet', pageW: 8.5, pageH: 11, rows: 10, cols: 3, labelW: 2.625, labelH: 1, top: 0.5, left: 0.1875, gapX: 0.125, gapY: 0, qr: 0.85, lines: ['code', 'name'] };

describe('checkStock', () => {
	it('takes a real sheet (3 × 10 like Avery 5160) and a roll', () => {
		const c = checkStock(AVERY_5160);
		expect(c.ok).toBe(true);
		if (c.ok) {
			expect(perPage(c.stock)).toBe(30);
			expect(stockWords(c.stock)).toBe('Sheet of 30 (3 across × 10 down), 2.625 × 1 in on 8.5 × 11 in');
		}
		const roll = checkStock({ key: 'r', name: 'Roll 2 × 1', kind: 'roll', labelW: 2, labelH: 1, qr: 0.8, lines: ['code'], pageW: 99, rows: 99 });
		expect(roll.ok).toBe(true);
		if (roll.ok) expect([roll.stock.pageW, roll.stock.pageH, roll.stock.rows, roll.stock.cols, roll.stock.top]).toEqual([2, 1, 1, 1, 0]);
	});

	it('reads numbers typed as text and rounds them to a thousandth of an inch', () => {
		const c = checkStock({ ...AVERY_5160, labelW: '2.62500001', rows: '10' });
		expect(c.ok && c.stock.labelW).toBe(2.625);
	});

	it('keeps the words in the order code, name, serial whatever order they came in', () => {
		const c = checkStock({ ...AVERY_5160, lines: ['serial', 'name', 'code'] });
		expect(c.ok && c.stock.lines).toEqual(['code', 'name', 'serial']);
	});

	it('refuses labels that run off the page, saying by how much', () => {
		const c = checkStock({ ...AVERY_5160, cols: 4 });
		expect(c.ok).toBe(false);
		if (!c.ok) expect(c.errors.cols).toBe('4 across don’t fit: the left margin, labels and gaps come to 11.063 in on a 8.5 in page.');
		const d = checkStock({ ...AVERY_5160, top: 1.5 });
		expect(!d.ok && d.errors.rows).toMatch(/^10 down don’t fit/);
	});

	it('the built-in sheet and roll are what is sold: 30 labels of 2.625 × 1 in, half an inch down, and one of 2 × 1 in', () => {
		const slots = gridSlots(BUILT_IN_GRIDS.sheet30).map((x) => [x.x, x.y, x.w, x.h]);
		expect(slots).toHaveLength(30);
		expect([slots[0], slots[1], slots[3], slots[29]]).toEqual([[0.1875, 0.5, 2.625, 1], [2.9375, 0.5, 2.625, 1], [0.1875, 1.5, 2.625, 1], [5.6875, 9.5, 2.625, 1]]);
		// As far from the right and the bottom edge as from the left and the top.
		expect([8.5 - 5.6875 - 2.625, 11 - 9.5 - 1]).toEqual([0.1875, 0.5]);
		expect(gridSlots(BUILT_IN_GRIDS.roll2x1)).toEqual([{ x: 0, y: 0, w: 2, h: 1 }]);
		for (const g of Object.values(BUILT_IN_GRIDS)) expect(checkStock(g).ok, g.name).toBe(true);
	});

	it('the words have what the code and three margins leave', () => {
		const c = checkStock(AVERY_5160);
		if (!c.ok) throw new Error('not a sheet');
		const l = labelLayout(c.stock);
		expect([l.qr.x, l.qr.y, l.qr.w, l.qr.h, l.text!.x, l.text!.y, l.text!.w, l.text!.h].map((n) => Math.round(n * 1000) / 1000)).toEqual([0.06, 0.075, 0.85, 0.85, 0.97, 0.06, 1.595, 0.88]);
	});

	it('works out the size of the QR code when none is given, for any label a code fits on', () => {
		const four = checkStock({ key: 'r', name: 'Four across', kind: 'roll', labelW: 0.75, labelH: 0.5, cols: 4, gapX: 0.125, left: 0.0625, rollW: 3.5, dpi: 203, qr: '', lines: ['code', 'name', 'serial'] });
		expect(four.ok && four.stock.qr).toBe(0.27);
		let seed = 7;
		const rnd = (a: number, b: number) => a + ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * (b - a);
		for (let i = 0; i < 2000; i++) {
			const labelW = rnd(0.5, 6), labelH = rnd(0.3, 4), lines = i % 2 ? ['code'] : [], c = checkStock({ key: 'r', name: 'Any roll', kind: 'roll', labelW, labelH, lines });
			// Never about a size nobody typed: the words, or the label itself.
			if (!c.ok) expect(Object.keys(c.errors), `${labelW} × ${labelH}`).toEqual([labelH - 0.12 < 0.251 ? 'labelH' : 'lines']);
			else expect(c.stock.qr).toBeGreaterThanOrEqual(0.25);
		}
	});

	it('refuses every value out of range, in words', () => {
		const bad = checkStock({ key: 'X Y', name: 'A', kind: 'tube', labelW: 0.1, labelH: 40, qr: 'big', lines: ['barcode'] });
		expect(bad.ok).toBe(false);
		if (!bad.ok) {
			expect(bad.errors.key).toMatch(/lowercase/);
			expect(bad.errors.name).toMatch(/2 to 80/);
			expect(bad.errors.kind).toBe('Choose a sheet or a roll.');
			expect(bad.errors.labelW).toBe('Label width is between 0.5 and 12 inches.');
			expect(bad.errors.labelH).toBe('Label height is between 0.3 and 12 inches.');
			expect(bad.errors.lines).toMatch(/name, the code and the serial/);
		}
		const sheet = checkStock({ ...AVERY_5160, pageW: 0, rows: 2.5, cols: 0, top: -1, gapX: 9, gapY: Number.NaN });
		expect(sheet.ok).toBe(false);
		if (!sheet.ok) expect(Object.keys(sheet.errors).sort()).toEqual(['cols', 'gapX', 'gapY', 'pageW', 'rows', 'top']);
		const many = checkStock({ ...AVERY_5160, pageW: 24, pageH: 24, rows: 50, cols: 20, labelW: 0.5, labelH: 0.3, top: 0, left: 0, gapX: 0, gapY: 0, qr: 0.25, lines: [] });
		expect(!many.ok && many.errors.rows).toBe('At most 300 labels to a page (50 × 20 is 1000).');
	});

	it('refuses a QR bigger than the label, too small to scan, or leaving no room for words', () => {
		expect(!checkStock({ ...AVERY_5160, qr: 1 }).ok && (checkStock({ ...AVERY_5160, qr: 1 }) as { errors: { qr: string } }).errors.qr).toBe('The QR code is at most 0.88 in on this label (its smaller side less a little white space).');
		expect((checkStock({ ...AVERY_5160, qr: 0.1 }) as { errors: { qr: string } }).errors.qr).toMatch(/at least 0.25/);
		const tight = checkStock({ ...AVERY_5160, labelW: 1, qr: 0.85 });
		expect((tight as { errors: { qr: string } }).errors.qr).toBe('No room beside a 0.85 in QR code for words: make it smaller, or tick no words.');
		expect(checkStock({ ...AVERY_5160, labelW: 1, qr: 0.85, lines: [] }).ok).toBe(true);
	});
});

describe('gridSlots, a property over random valid stocks', () => {
	let seed = 11;
	const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
	const pick = (lo: number, hi: number) => Math.round((lo + rnd() * (hi - lo)) * 1000) / 1000;

	it('no two labels overlap, none leaves the page, the QR and the words stay inside the label', () => {
		let valid = 0;
		for (let n = 0; n < 50000 && valid < 1000; n++) {
			const kind = rnd() < 0.8 ? 'sheet' : 'roll';
			const labelW = pick(0.5, 6), labelH = pick(0.3, 4);
			const raw = { key: 'k', name: 'Random stock', kind, pageW: pick(1, 24), pageH: pick(1, 24), rows: 1 + Math.floor(rnd() * 20), cols: 1 + Math.floor(rnd() * 8), labelW, labelH, top: pick(0, 2), left: pick(0, 2), gapX: pick(0, 0.5), gapY: pick(0, 0.5), qr: pick(0.25, Math.min(labelW, labelH)), lines: rnd() < 0.5 ? ['code', 'name'] : [] };
			const c = checkStock(raw);
			if (!c.ok) continue;
			valid++;
			const s: LabelStock = c.stock;
			const slots = gridSlots(s);
			expect(slots).toHaveLength(perPage(s));
			for (const a of slots) {
				expect(a.x).toBeGreaterThanOrEqual(-1e-9);
				expect(a.y).toBeGreaterThanOrEqual(-1e-9);
				expect(a.x + a.w).toBeLessThanOrEqual(s.pageW + 1e-6);
				expect(a.y + a.h).toBeLessThanOrEqual(s.pageH + 1e-6);
			}
			for (let i = 0; i < slots.length; i++)
				for (let j = i + 1; j < slots.length; j++) {
					const a = slots[i], b = slots[j];
					const apart = a.x + a.w <= b.x + 1e-9 || b.x + b.w <= a.x + 1e-9 || a.y + a.h <= b.y + 1e-9 || b.y + b.h <= a.y + 1e-9;
					expect(apart).toBe(true);
				}
			const lay = labelLayout(s);
			expect(lay.qr.x + lay.qr.w).toBeLessThanOrEqual(s.labelW + 1e-6);
			expect(lay.qr.y).toBeGreaterThanOrEqual(LABEL_PAD - 1e-6);
			expect(lay.qr.y + lay.qr.h).toBeLessThanOrEqual(s.labelH - LABEL_PAD + 1e-6);
			if (lay.text) {
				expect(lay.text.w).toBeGreaterThan(0.29);
				expect(lay.text.x + lay.text.w).toBeLessThanOrEqual(s.labelW + 1e-6);
			}
		}
		expect(valid).toBe(1000);
	});
});

describe('the PDF a stock makes', () => {
	it('is the stock’s page size, with the codes on it, and starts after labels already used', async () => {
		const c = checkStock(AVERY_5160);
		if (!c.ok) throw new Error('stock');
		const labels = Array.from({ length: 31 }, (_, i) => ({ code: `ABC${String(i).padStart(3, '0')}`, name: `Camera ${i}`, serial: 'S1' }));
		const pdf = await PDFDocument.load((await stockPdf(labels, c.stock))!);
		expect(pdf.getPageCount()).toBe(2);
		expect(pdf.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
		const words = (await pdfText((await stockPdf(labels, c.stock))!)).flat().join(' ');
		expect(words).toContain('ABC000');
		expect(words).toContain('ABC030');
		expect((await PDFDocument.load((await stockPdf(labels.slice(0, 2), c.stock, { skip: 29 }))!)).getPageCount()).toBe(2);
	});

	it('prints nothing for a stock that fails its check, whatever a plugin says', async () => {
		expect(await stockPdf([{ code: 'A', name: 'x' }], { ...AVERY_5160, cols: 9 } as unknown as LabelStock)).toBeNull();
		expect(await stockTestPdf({ ...AVERY_5160, qr: 5 } as unknown as LabelStock)).toBeNull();
	});

	it('a test page fills one page of a sheet, and a roll page is the label', async () => {
		const c = checkStock(AVERY_5160);
		const words = (await pdfText((await stockTestPdf(c.ok ? c.stock : (null as never)))!)).flat();
		expect(words.filter((w) => /^TEST-\d+$/.test(w))).toHaveLength(30);
		const roll = checkStock({ key: 'r', name: 'Roll', kind: 'roll', labelW: 2.25, labelH: 1.25, qr: 1, lines: ['code'] });
		const p = await PDFDocument.load((await stockTestPdf(roll.ok ? roll.stock : (null as never)))!);
		expect(p.getPage(0).getSize()).toEqual({ width: 162, height: 90 });
	});
});

describe('the plugin’s form and rows', () => {
	it('reads what a form posted, ticks for the words, and a stored row back the same', () => {
		const f = new FormData();
		for (const [k, v] of Object.entries({ name: 'Avery 5163', kind: 'sheet', pageW: '8.5', pageH: '11', rows: '5', cols: '2', labelW: '4', labelH: '2', top: '0.5', left: '0.156', gapX: '0.188', gapY: '', qr: '1.6', line_code: 'yes', line_serial: 'yes' })) f.set(k, v);
		const c = checkStock(formToStock(f, '3'));
		expect(c.ok).toBe(true);
		if (!c.ok) return;
		expect(c.stock.lines).toEqual(['code', 'serial']);
		expect(c.stock.gapY).toBe(0);
		const row = { id: 3, name: c.stock.name, kind: 'sheet', page_w: 8.5, page_h: 11, n_rows: 5, n_cols: 2, label_w: 4, label_h: 2, top_in: 0.5, left_in: 0.156, gap_x: 0.188, gap_y: 0, qr: 1.6, lines: 'code,serial' };
		const back = checkStock(rowToStock(row));
		expect(back.ok && back.stock).toEqual(c.stock);
		// Every box counts: the space between rows, and all of a roll's own.
		f.set('gapY', '0.25'); f.set('rows', '4');
		expect(formToStock(f, '3')).toMatchObject({ gapY: '0.25', rows: '4', top: '0.5', left: '0.156', gapX: '0.188' });
		for (const [k, v] of Object.entries({ kind: 'roll', cols: '3', labelW: '1', labelH: '0.5', gapX: '0.125', left: '0.0625', right: '0.1875', rollW: '3.5', bottom: '0.125', top: '0.0625', dpi: '300', feed: 'length', qr: '' })) f.set(k, v);
		const r = checkStock(formToStock(f, '3'));
		expect(r.ok && r.stock).toMatchObject({ cols: 3, gapX: 0.125, left: 0.063, rollW: 3.5, bottom: 0.125, top: 0.063, dpi: 300, feed: 'length' });
	});
});
