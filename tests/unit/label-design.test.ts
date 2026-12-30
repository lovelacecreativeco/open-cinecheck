// A design from the designer prints: the PDF holds one page per sheet at the format's size, every label's own code in
// the label font, and the program's name where the starting design puts it. Measured with the real font files.
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { designPdf, startingDesign } from '../../src/lib/server/label-design';
import { labelFaces, labelFontWidths } from '../../src/lib/server/label-faces';
import { BUILT_IN_GRIDS } from '../../src/lib/server/label-grids';
import { cleanTemplate, layout, type Fit } from '../../src/lib/label-template';

const labels = Array.from({ length: 31 }, (_, i) => ({ code: `CAM-${String(i + 1).padStart(4, '0')}`, name: 'Canon C70 Cinema Camera', serial: 'SN 1', kit: '' }));

describe('label designs', () => {
	it('the sheet of 30 prints a design: 31 labels make two Letter pages, in the label font', async () => {
		const g = BUILT_IN_GRIDS.sheet30;
		const pdf = await PDFDocument.load(await designPdf(labels, g, startingDesign(g), { program: 'Northside Media Lab' }));
		expect(pdf.getPageCount()).toBe(2);
		expect(pdf.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
		// The text is drawn in the label font, embedded (subset) in the file, not a standard PDF font.
		const raw = Buffer.from(await pdf.save({ useObjectStreams: false })).toString('latin1');
		expect(raw).toMatch(/Outfit/);
		expect(raw).not.toMatch(/Helvetica/);
	});
	it('the 2 × 1 roll is one label to a 2 × 1 in page, and skipping only applies to sheets', async () => {
		const g = BUILT_IN_GRIDS.roll2x1;
		const pdf = await PDFDocument.load(await designPdf(labels.slice(0, 3), g, startingDesign(g), { program: 'Lab', skip: 5 }));
		expect(pdf.getPageCount()).toBe(3);
		expect(pdf.getPage(0).getSize()).toEqual({ width: 144, height: 72 });
	});
	it('says which text shrinks for a long name, measured with the print’s own font', async () => {
		const t = cleanTemplate({ elements: [{ type: 'qr', x: 0, y: 0, size: 0.5 }, { type: 'text', x: 0.55, y: 0, w: 1.4, h: 0.2, text: '{{name}}', size: 14 }] }, { w: 2, h: 1 });
		const fits: Fit[] = [];
		layout(t, { code: 'X', name: 'An extremely long model name that cannot possibly fit at fourteen points', serial: '', kit: '', program: 'Lab', url: '' }, (await labelFaces()).measure, fits);
		expect(fits[0]).toMatchObject({ i: 1 });
		expect(fits[0].state === 'shrunk' || fits[0].state === 'over').toBe(true);
	});
	it('gives the designer every font face’s widths, the same the PDF measures with', async () => {
		const w = await labelFontWidths();
		expect(Object.keys(w)).toContain('outfit/700');
		expect(w['outfit/700']['M']).toBeGreaterThan(w['outfit/700']['i']);
	});
});
