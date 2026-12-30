// Rolls for a label printer: labels side by side, margins and gaps that add up to the roll, and codes drawn in whole
// dots of the printer, read back from the PDF itself.
import { beforeEach, describe, expect, it } from 'vitest';
import { decodePDFRawStream, PDFDocument, PDFRawStream, PDFStream } from 'pdf-lib';
import QRCode from 'qrcode';
import { minBarAt, qrInDots, wholeDots } from '../../src/lib/label-dots';
import { checkStock, gridSlots, stockWords, type LabelStock } from '../../src/lib/label-grid';
import { buildLook, startOf } from '../../src/lib/label-looks';
import { layout } from '../../src/lib/label-template';
import { openStore, useStore, type Store } from '../../src/lib/server/db';
import { sizeOf } from '../../src/lib/server/label-grids';
import { planPrint, readChoice, testPage } from '../../src/lib/server/label-print';
import { builtInFaces, builtInLayout, stockPdf } from '../../src/lib/server/labels';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { formatChoices } from '../../src/lib/server/label-formats';
import { coreFor } from '../../src/lib/server/plugin-core';
import { labelStocks } from '../../src/plugins/label-stocks/index';
import { formToStock } from '../../src/plugins/label-stocks/stocks';
import { freshWhere } from '../fresh-db';
import { pdfText } from '../helpers/pdf-text';

const TWO_UP = { key: '1', name: 'Two across', kind: 'roll', labelW: 1.5, labelH: 0.75, cols: 2, gapX: 0.125, left: 0.0625, right: '', top: 0.0625, bottom: 0.0625, rollW: 3.25, feed: 'gap', dpi: 203, qr: 0.6, lines: ['code', 'name'] };
const good = (raw: unknown): LabelStock => { const c = checkStock(raw); if (!c.ok) throw new Error(JSON.stringify(c.errors)); return c.stock; };
const bad = (raw: unknown) => { const c = checkStock(raw); return c.ok ? {} : c.errors; };

describe('a roll by its numbers', () => {
	it('works out the margin that is left over, or the roll’s width', () => {
		expect(good(TWO_UP)).toMatchObject({ pageW: 3.25, pageH: 0.75, rows: 1, cols: 2, right: 0.062 });
		expect(good({ ...TWO_UP, rollW: '', right: 0.1 })).toMatchObject({ rollW: 3.288, pageW: 3.288 });
		expect(stockWords(good(TWO_UP))).toBe('Roll, 2 side by side, 1.5 × 0.75 in on a 3.25 in roll, 203 dpi');
	});
	it('says what doesn’t add up, beside the number that is wrong', () => {
		expect(bad({ ...TWO_UP, cols: 3 })).toEqual({ cols: '3 side by side don’t fit: the left margin, labels and gaps come to 4.813 in on a 3.25 in roll.' });
		expect(bad({ ...TWO_UP, right: 0.5 }).right).toMatch(/^These don’t add up: margins, labels and gaps come to 3\.688 in, and the roll is 3\.25 in/);
		expect(Object.keys(bad({ ...TWO_UP, cols: 0, dpi: 20, left: -1, top: 9, gapX: 4 })).sort()).toEqual(['cols', 'dpi', 'gapX', 'left', 'top']);
		expect(bad({ ...TWO_UP, rollW: 0.2 }).rollW).toMatch(/^Roll width is between/);
	});
	it('a printer that finds the gap gets a page as long as the label; one that counts gets the space too', () => {
		expect(gridSlots(good(TWO_UP)).map((s) => [s.x, s.y])).toEqual([[0.063, 0], [1.688, 0]]);
		const counts = good({ ...TWO_UP, feed: 'length', top: 0.1, bottom: 0.05 });
		expect(counts.pageH).toBe(0.9);
		expect(gridSlots(counts)[1].y).toBe(0.1);
	});
	it('a roll from before all this is one label to a page, whatever else it holds', () => {
		expect(good({ key: 'r', name: 'Old roll', kind: 'roll', labelW: 2, labelH: 1, qr: 0.8, lines: ['code'], pageW: 99, cols: 4, left: 3 })).toEqual({
			key: 'r', name: 'Old roll', kind: 'roll', pageW: 2, pageH: 1, rows: 1, cols: 1, labelW: 2, labelH: 1, top: 0, left: 0, gapX: 0, gapY: 0, qr: 0.8, lines: ['code']
		});
	});
	it('over random rolls: no label leaves the roll or lies on another, and checking it again changes nothing', () => {
		let seed = 3, seen = 0;
		const rnd = (lo: number, hi: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return Math.round((lo + (seed / 2 ** 31) * (hi - lo)) * 1000) / 1000; };
		for (let k = 0; k < 20000 && seen < 800; k++) {
			const c = checkStock({ ...TWO_UP, labelW: rnd(0.5, 4), labelH: rnd(0.4, 3), cols: Math.floor(rnd(1, 5)), gapX: rnd(0, 0.3), left: rnd(0, 0.4), rollW: rnd(0, 1) < 0.3 ? '' : rnd(1, 9), top: rnd(0, 0.3), bottom: rnd(0, 0.3), feed: rnd(0, 1) < 0.5 ? 'gap' : 'length', qr: 0.25, lines: [] });
			if (!c.ok) continue;
			seen++;
			const s = c.stock, slots = gridSlots(s);
			slots.forEach((a, i) => {
				expect(a.x + a.w).toBeLessThanOrEqual(s.pageW + 1e-6);
				expect(a.y + a.h).toBeLessThanOrEqual(s.pageH + 1e-6);
				if (i) expect(a.x).toBeGreaterThanOrEqual(slots[i - 1].x + s.labelW - 1e-6);
			});
			expect(s.left + s.cols * s.labelW + (s.cols - 1) * s.gapX + s.right!).toBeCloseTo(s.rollW!, 2);
			expect(checkStock(s)).toEqual({ ok: true, stock: s });
		}
		expect(seen).toBe(800);
	});
});

const whole = (v: number, dpi: number) => Math.abs(v * dpi - Math.round(v * dpi)) < 0.02;
/** Every rectangle a page draws, in inches: its corner from the page's bottom left, and its size. */
async function rects(bytes: Uint8Array, n = 0): Promise<Array<{ x: number; y: number; w: number; h: number }>> {
	const doc = await PDFDocument.load(bytes), page = doc.getPage(n), out: Array<{ x: number; y: number; w: number; h: number }> = [];
	const refs = page.node.normalizedEntries().Contents!;
	let text = '';
	for (let i = 0; i < refs.size(); i++) {
		const s = doc.context.lookup(refs.get(i)) as PDFStream;
		text += Buffer.from(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : (s as unknown as { getContents(): Uint8Array }).getContents()).toString('latin1') + '\n';
	}
	for (const q of text.split(/\bq\b/)) {
		const at = /1 0 0 1 (-?[\d.]+) (-?[\d.]+) cm/.exec(q), size = [...q.matchAll(/(-?[\d.]+) (-?[\d.]+) l\b/g)].map((m) => [Number(m[1]), Number(m[2])]);
		if (at && size.length >= 3) out.push({ x: Number(at[1]) / 72, y: Number(at[2]) / 72, w: Math.max(...size.map((s) => s[0])) / 72, h: Math.max(...size.map((s) => s[1])) / 72 });
	}
	return out;
}

describe('whole dots', () => {
	it('a square of a code is never half a dot, and never a single one', () => {
		for (const dpi of [203, 300, 600]) for (const n of [21, 25, 29]) for (let size = 0.25; size < 2; size += 0.037) {
			const at = qrInDots({ x: 0.1, y: 0.2, size }, n, dpi), dots = (at.size / n) * dpi;
			if ((size / n) * dpi < 2) { expect(at.size).toBe(size); continue; }
			expect(Math.abs(dots - Math.round(dots))).toBeLessThan(1e-6);
			expect(at.size).toBeLessThanOrEqual(size + 1e-9);
			expect(at.x - 0.1).toBeCloseTo((size - at.size) / 2, 9);
		}
		expect(qrInDots({ x: 0, y: 0, size: 1 }, 21)).toEqual({ x: 0, y: 0, size: 1 });
		expect([203, 300, 600].map((d) => Math.round(minBarAt(d) * d))).toEqual([2, 2, 3]);
		expect(wholeDots(0.0123, 203)).toBeCloseTo(2 / 203, 9);
	});
	it.each([203, 300, 600])('the PDF for a %i dpi printer has every bar and square on a dot', async (dpi) => {
		const s = await openStore(await freshWhere('cc-dots'));
		useStore(s);
		const g = good({ ...TWO_UP, labelW: 3, labelH: 1.5, rollW: 6.4, dpi }), size = sizeOf(g), t = buildLook(size, startOf('stripes')).template;
		const both = { elements: [...t.elements, ...buildLook(size, startOf('code')).template.elements.filter((e) => e.type === 'qr')] };
		const plan = (await planPrint([{ kind: 'item', code: 'CAM001', name: 'Camera' }, { kind: 'item', code: 'CAM002', name: 'Camera' }], { id: 'x', stock: g }, { design: { template: both }, fit: false }, 'Lab', s))!;
		const all = await rects(await plan.file());
		expect(all.length).toBeGreaterThan(300);
		for (const r of all) {
			expect(whole(r.x, dpi), `x ${r.x * dpi}`).toBe(true);
			// The hair that keeps white lines out of a code is under a tenth of a dot.
			expect(Math.abs(r.w * dpi - Math.round(r.w * dpi))).toBeLessThan(0.1);
		}
		// The screen draws the same bars.
		const bars = layout(t, plan.data(plan.labels[0]), () => 0).find((o) => o.op === 'bars')!;
		expect(bars.op === 'bars' && bars.bars.every((b) => whole(b.w, dpi))).toBe(true);
	});
	it('without a design the code is never cut, whatever its letters, and a name gets smaller before it is', async () => {
		const faces = await builtInFaces(), letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', g = good({ ...TWO_UP, dpi: 300, qr: 0.55 });
		for (let k = 0; k < 400; k++) {
			const code = Array.from({ length: 5 + (k % 3) }, (_, i) => letters[(k * 7 + i * (k + 3)) % letters.length]).join('');
			for (const on of ['sheet30', 'roll2x1', g, { ...g, dpi: undefined }] as const) expect(builtInLayout({ code, name: 'Tripod', serial: '' }, on, '', faces).lines[0], code).toMatchObject({ text: code, field: 'code' });
		}
		const lost = (on: LabelStock) => builtInLayout({ code: 'F5FH9A', name: 'Camera battery', serial: 'KIT-CAM-A' }, on, '', faces).lines.filter((l) => l.lost).map((l) => l.field);
		expect([lost(g), lost({ ...g, dpi: undefined })]).toEqual([[], ['name']]);
	});
	it('labels without a design are drawn in dots too, and a printer nobody named changes nothing', async () => {
		const n = QRCode.create('CAM001', { errorCorrectionLevel: 'M' }).modules.size;
		const all = await rects((await stockPdf([{ code: 'CAM001', name: 'x' }], good(TWO_UP)))!);
		expect(all.length).toBeGreaterThan(n);
		for (const r of all) expect(whole(r.x, 203)).toBe(true);
		const { dpi: _d, ...unknown } = TWO_UP;
		expect(await rects((await stockPdf([{ code: 'CAM001', name: 'x' }], good(unknown)))!)).toHaveLength(0);
	});
});

describe('the Label stocks plugin with a roll', () => {
	let s: Store;
	beforeEach(async () => { s = await openStore(await freshWhere('cc-rolls')); useStore(s); setPluginSource(() => [labelStocks]); });
	const page = labelStocks.pages![''], edit = labelStocks.pages!.edit;
	const post = async (action: 'add' | 'save', v: Record<string, unknown>) => {
		const f = new FormData();
		for (const [k, x] of Object.entries(v)) f.set(k, String(x));
		const { pluginDb } = await import('../../src/lib/server/plugins');
		return (await (action === 'add' ? page : edit).actions![action]({ form: f, db: pluginDb(s), core: coreFor(null, s), now: new Date() } as never)) as { ok: boolean; message: string; errors?: Record<string, string> };
	};
	const roll = { ...TWO_UP, line_code: 'yes', line_name: 'yes' };

	it('is offered to print on once it is saved, two to a page, and starts after a label that was used', async () => {
		expect((await formatChoices(s)).off).toEqual([{ id: 'label-stocks', name: 'Label stocks' }]);
		await setEnabled('label-stocks', true, null, s);
		const r = await post('add', roll);
		expect(r.message).toBe('Added Two across. Print a test page to check it against a real roll. In the printer’s settings, make the label 3.25 in wide and 0.75 in high, and print at 100%.');
		const { formats, off } = await formatChoices(s), f = formats.at(-1)!;
		expect([off, f.perPage, f.sheet]).toEqual([[], 2, false]);
		const labels = ['A1', 'A2', 'A3'].map((code) => ({ kind: 'item' as const, code, name: 'Cable' }));
		const plan = (await planPrint(labels, f, readChoice('look:large')!, 'Lab', s))!;
		const pages = (await pdfText(await plan.file({ skip: 1 }))).map((p) => p.filter((w) => /^A\d$/.test(w)));
		expect(pages).toEqual([['A1'], ['A2', 'A3']]);
		expect((await pdfText((await testPage(f.id, f.stock!, null, s))!)).map((p) => p.filter((w) => /^TEST-/.test(w)).length)).toEqual([2, 2]);
	});
	it('refuses one that doesn’t add up, beside the box, and keeps what was typed', async () => {
		await setEnabled('label-stocks', true, null, s);
		const r = await post('add', { ...roll, cols: 3 }) as unknown as { errors: Record<string, string>; values: Record<string, string> };
		expect(r.errors.cols).toMatch(/^3 side by side don’t fit/);
		expect(r.values).toMatchObject({ cols: '3', rollW: '3.25', dpi: '203' });
		const f = new FormData();
		f.set('kind', 'roll');
		expect(formToStock(f)).toMatchObject({ cols: '1', rollW: '', dpi: '' });
	});
	it('the API makes, reads, changes and deletes one by the same rules', async () => {
		await setEnabled('label-stocks', true, null, s);
		const { operate } = await import('../../src/lib/server/operate');
		const { run } = await import('../../src/lib/server/db');
		const { sql } = await import('kysely');
		await run(sql`INSERT INTO staff (name, email, role, password_hash, created_at) VALUES ('Sam', 'sam@example.org', 'admin', 'x', ${new Date().toISOString()})`, s);
		const made = (await operate('addLabelStock', { kind: 'roll', name: 'Three across', label_width: 1, label_height: 0.5, across: 3, gap_across: 0.1, left: 0.1, roll_width: 3.4, dpi: 300, qr_size: 0.35, prints_code: true }, 1, s)) as Record<string, unknown>;
		expect(made).toMatchObject({ format: 'label-stocks:1', kind: 'roll', across: 3, right: 0.1, dpi: 300, feed: 'gap', roll_width: 3.4 });
		expect(await operate('changeLabelStock', { id: 1, across: 2 }, 1, s)).toMatchObject({ across: 2, right: 1.2, name: 'Three across' });
		await expect(operate('changeLabelStock', { id: 1, across: 4 }, 1, s)).rejects.toThrow(/4 side by side don’t fit/);
		expect(((await operate('listLabelStocks', {}, 1, s)) as { data: unknown[] }).data).toHaveLength(1);
		expect(((await operate('getLabelStockTest', { id: 1 }, 1, s)) as { base64: string }).base64.length).toBeGreaterThan(500);
		// The code's size may be left out: it is worked out.
		expect(await operate('addLabelStock', { kind: 'roll', name: 'Four across', label_width: 0.75, label_height: 0.5, across: 4, gap_across: 0.125, left: 0.0625, roll_width: 3.5, dpi: 203, prints_code: true }, 1, s)).toMatchObject({ qr_size: 0.27 });
		await operate('deleteLabelStock', { id: 2 }, 1, s);
		await operate('deleteLabelStock', { id: 1 }, 1, s);
		expect(((await operate('listLabelStocks', {}, 1, s)) as { data: unknown[] }).data).toHaveLength(0);
	});
});
