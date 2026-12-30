import { describe, expect, it } from 'vitest';
import { cleanTemplate, elBox, turn, fieldsIn, fillText, fitText, worstFits, layout, starterTemplate, templateWarnings, type Measure, type Size, type TextEl } from '../../src/lib/label-template';

// The label designer's pure half: templates are checked on
// every read, text fits its box, fields fill in, and what can't fit is flagged.
// A fixed-width "font": every character is 0.6 of the size wide. Enough to test fitting without a real font.
const measure: Measure = (text, _f, _w, size) => text.length * size * 0.6;
const stock = (o: Partial<Size> = {}): Size => ({ w: 2, h: 1, ...o });
const item = { name: 'Aputure LS 300d II LED Light', code: 'K7QM4X', serial: 'SN-0042', kit: 'Lighting kit B', program: 'Northside Media Lab', url: 'K7QM4X' };

describe('templates', () => {
	it('keeps only known elements, inside the label, and never more than forty', () => {
		const t = cleanTemplate({ elements: [{ type: 'qr', x: 1.9, y: 0, size: 3 }, { type: 'script', x: 0, y: 0 }, { type: 'text', x: -4, y: 0.2, w: 99, h: 99, font: 'comic-sans', weight: 'black', text: 'hi\u0007', size: 900, rot: 0, fit: 'wrap' }, ...Array(60).fill({ type: 'box', x: 0, y: 0, w: 1, h: 1 })] }, stock());
		expect(t.elements).toHaveLength(40);
		// The QR that would hang off the edge is dropped (0.1″ left is under the smallest that scans).
		expect(t.elements[0]).toMatchObject({ type: 'text', x: 0, y: 0, w: 2, h: 1, text: 'hi ', font: 'outfit', weight: 900, size: 96, rot: 0, fit: 'wrap' });
		expect(cleanTemplate('nonsense', stock()).elements).toEqual([]);
	});
	it('a starter layout fits every shape of label and always has a QR', () => {
		for (const [w, h] of [[0.5, 0.25], [1, 0.5], [2, 0.5], [2, 1], [3, 1], [2, 3], [1, 3], [4, 6], [0.2, 0.2], [8.5, 0.5]]) {
			const s = stock({ w, h });
			const t = starterTemplate(s);
			expect(t.elements.some((e) => e.type === 'qr'), `${w}×${h}`).toBe(true);
			expect(templateWarnings(t, s).filter((x) => /edge/.test(x)), `${w}×${h}`).toEqual([]);
			for (const e of t.elements) {
				const b = elBox(e);
				expect(b.x + b.w, `${w}×${h} right`).toBeLessThanOrEqual(w + 0.001);
				expect(b.y + b.h, `${w}×${h} bottom`).toBeLessThanOrEqual(h + 0.001);
			}
		}
		// A 2″ × 1″ label has room for the program’s name, the name and the code; a 0.5″ × 0.25″ one only for the code.
		expect(starterTemplate(stock()).elements.filter((e) => e.type === 'text').map((e) => (e as TextEl).text)).toEqual(['{{program}}', '{{name}}', '{{code}}']);
		expect(starterTemplate(stock({ w: 0.5, h: 0.25 })).elements.filter((e) => e.type === 'text').map((e) => (e as TextEl).text)).toEqual(['{{code}}']);
	});
	it('warns about a missing or tiny QR', () => {
		expect(templateWarnings({ elements: [] }, stock())[0]).toMatch(/no QR/);
		expect(templateWarnings({ elements: [{ type: 'qr', x: 0, y: 0, size: 0.22 }] }, stock())[0]).toMatch(/may not scan/);
	});
});

describe('fitting text', () => {
	const el = { size: 12, font: 'outfit' as const, weight: 700, fit: 'shrink' as const };
	it('leaves short text at its size and shrinks long text to the box', () => {
		expect(fitText('ABCD', el, 100, 20, measure)).toEqual({ lines: ['ABCD'], size: 12, fits: true });
		const long = fitText('A very long model name indeed', el, 100, 20, measure);
		expect(long.lines).toHaveLength(1);
		expect(measure(long.lines[0], 'outfit', 700, long.size)).toBeLessThanOrEqual(100.01);
		expect(long.size).toBeLessThan(12);
	});
	it('wraps before it shrinks, and never goes below 4 pt', () => {
		const w = fitText('Aputure LS 300d II LED Light', { ...el, fit: 'wrap' }, 100, 40, measure);
		expect(w.lines.length).toBeGreaterThan(1);
		expect(w.lines.join(' ')).toBe('Aputure LS 300d II LED Light');
		for (const l of w.lines) expect(measure(l, 'outfit', 700, w.size)).toBeLessThanOrEqual(100);
		expect(w.lines.length * w.size * 1.16).toBeLessThanOrEqual(40);
		expect(fitText('x'.repeat(400), el, 10, 5, measure)).toMatchObject({ size: 4, fits: false });
	});
});

describe('layout', () => {
	it('puts the item’s own link in the QR, whatever the template says', () => {
		const t = cleanTemplate({ elements: [{ type: 'qr', x: 0.1, y: 0.1, size: 0.8, url: 'https://evil.example' }] }, stock());
		expect(layout(t, item, measure)).toEqual([{ op: 'qr', x: 0.1, y: 0.1, size: 0.8, url: 'K7QM4X' }]);
	});
	it('draws every line inside its box, and skips a field the item doesn’t have', () => {
		const s = stock();
		const ops = layout(starterTemplate(s), { ...item, serial: '' }, measure);
		const texts = ops.filter((o) => o.op === 'text');
		expect(texts.map((t) => t.text).join(' ')).toContain('K7QM4X');
		for (const t of texts) {
			if (t.op !== 'text') continue;
			expect(t.x).toBeGreaterThanOrEqual(0);
			expect(t.x + measure(t.text, t.font, t.weight, t.size) / 72).toBeLessThanOrEqual(s.w + 0.001);
			expect(t.y).toBeGreaterThan(0);
			expect(t.y).toBeLessThanOrEqual(s.h);
		}
		const none = layout(cleanTemplate({ elements: [{ type: 'text', x: 0, y: 0, w: 1, h: 0.3, text: 'Serial # {{serial}}', size: 8 }] }, s), { ...item, serial: '' }, measure);
		expect(none).toEqual([]);
	});
	it('text turned a quarter reads upward and stays inside the space it takes up', () => {
		// A box 1″ long and 0.15″ thick, turned 90°: on the label it stands 0.15″ wide and 1″ tall.
		const t = cleanTemplate({ elements: [{ type: 'text', x: 0, y: 0, w: 1, h: 0.15, text: '{{code}}', size: 10, rot: 90 }] }, stock());
		const el = t.elements[0];
		const b = elBox(el);
		expect(b.w).toBeCloseTo(0.15);
		expect(b.h).toBeCloseTo(1);
		expect(b.x).toBeGreaterThanOrEqual(-0.001);
		expect(b.y).toBeGreaterThanOrEqual(-0.001);
		const [op] = layout(t, item, measure);
		if (op.op !== 'text') throw new Error('expected text');
		const run = measure(op.text, op.font, op.weight, op.size) / 72;
		expect(op.rot).toBe(90);
		// Reading bottom to top: it starts at the low end (y) and ends `run` inches higher, inside the box.
		expect(op.y).toBeLessThanOrEqual(b.y + b.h + 0.001);
		expect(op.y - run).toBeGreaterThanOrEqual(b.y - 0.001);
		expect(op.x).toBeGreaterThan(b.x);
		expect(op.x).toBeLessThanOrEqual(b.x + b.w + 0.001);
	});
	it('turns in steps of 15°, keeps the turned box on the label, and wraps turned text too', () => {
		const t = cleanTemplate({ elements: [{ type: 'text', x: 1.6, y: 0.7, w: 0.8, h: 0.2, text: 'Scan if found', size: 9, rot: 52, fit: 'wrap' }, { type: 'text', x: 0, y: 0, w: 1, h: 0.2, text: 'a', rot: -15 }, { type: 'text', x: 0, y: 0, w: 1, h: 0.2, text: 'b', rot: 720 }] }, stock());
		expect(t.elements.map((e) => (e.type === 'text' ? e.rot : null))).toEqual([45, 345, 0]);
		expect(t.elements[0]).toMatchObject({ fit: 'wrap' });
		for (const e of t.elements) {
			const b = elBox(e);
			expect(b.x).toBeGreaterThanOrEqual(-0.001);
			expect(b.y).toBeGreaterThanOrEqual(-0.001);
			expect(b.x + b.w).toBeLessThanOrEqual(2.001);
			expect(b.y + b.h).toBeLessThanOrEqual(1.001);
		}
		// A quarter turn sends a point to the right of the middle straight up.
		const [x, y] = turn(1.5, 0.5, 1, 0.5, 90);
		expect(x).toBeCloseTo(1);
		expect(y).toBeCloseTo(0);
		// Every line of turned, wrapped text carries the box's turn.
		const ops = layout({ elements: [t.elements[0]] }, item, measure);
		expect(ops.length).toBeGreaterThan(0);
		for (const o of ops) expect(o.op === 'text' && o.rot).toBe(45);
	});
});

describe('text with item fields', () => {
	it('fills the fields it knows and drops anything else', () => {
		expect(fillText('{{ Name }} • {{code}} {{password}}', item)).toBe('Aputure LS 300d II LED Light • K7QM4X');
		expect(fieldsIn('Serial # {{serial}} {{nope}}')).toEqual(['serial']);
	});
	it('prints nothing when every field it uses is blank, and keeps plain words', () => {
		expect(fillText('Serial # {{serial}}', { ...item, serial: '' })).toBe('');
		expect(fillText('{{name}} {{serial}}', { ...item, serial: '' })).toBe('Aputure LS 300d II LED Light');
		expect(fillText('Scan if found', item)).toBe('Scan if found');
	});
	it('reads a layout saved with the old single source, and picks a weight the font has', () => {
		const t = cleanTemplate({ elements: [{ type: 'text', x: 0, y: 0, w: 1, h: 0.3, source: 'name', weight: 'black', size: 9 }, { type: 'text', x: 0, y: 0.4, w: 1, h: 0.3, text: 'Hi', font: 'atkinson-hyperlegible', weight: 900 }] }, stock());
		expect(t.elements[0]).toMatchObject({ text: '{{name}}', font: 'outfit', weight: 900 });
		expect(t.elements[1]).toMatchObject({ text: 'Hi', font: 'atkinson-hyperlegible', weight: 700 });
	});
});

describe('the too-big flag', () => {
	const t = cleanTemplate({ elements: [{ type: 'qr', x: 0, y: 0, size: 0.5 }, { type: 'text', x: 0.6, y: 0, w: 1.4, h: 0.3, text: '{{name}}', size: 10 }, { type: 'text', x: 0.6, y: 0.5, w: 0.1, h: 0.06, text: '{{code}}', size: 10 }] }, stock());
	it('says which text shrank and which can’t fit at all, by the worst item', () => {
		const short = { ...item, name: 'C-stand' };
		const one = worstFits(t, [short], measure);
		expect(one.get(1)).toMatchObject({ state: 'ok', size: 10, want: 10 });
		expect(one.get(2)).toMatchObject({ state: 'over', size: 4 });
		const both = worstFits(t, [short, item], measure);
		expect(both.get(1)!.state).toBe('shrunk');
		expect(both.get(1)!.size).toBeLessThan(10);
		// The QR is never in the list: only text can be too big.
		expect(both.has(0)).toBe(false);
	});
});

describe('arrows, the logo and kits', () => {
	it('words that start with an arrow get a drawn arrow, on upright one-line text only', () => {
		const t = cleanTemplate({ elements: [{ type: 'text', x: 0, y: 0, w: 1.5, h: 0.2, text: '← Scan if found', size: 8 }, { type: 'text', x: 0, y: 0.4, w: 0.8, h: 0.2, text: '<- Turned', size: 8, rot: 90 }] }, stock());
		const ops = layout(t, item, measure);
		expect(ops.map((o) => o.op)).toEqual(['arrow', 'text', 'text']);
		expect(ops.filter((o) => o.op === 'text').map((o) => (o.op === 'text' ? o.text : ''))).toEqual(['Scan if found', 'Turned']);
		const [arrow, words] = ops;
		// The arrow sits just left of the words.
		expect(arrow.op === 'arrow' && words.op === 'text' && arrow.x < words.x).toBe(true);
	});
	it('the logo keeps only its box, on the label', () => {
		const t = cleanTemplate({ elements: [{ type: 'image', x: 1.5, y: 0.2, w: 9, h: 9, image: '7', href: 'https://example.com/x.png' }] }, stock());
		expect(t.elements).toEqual([{ type: 'image', x: 1.5, y: 0.2, w: 0.5, h: 0.8 }]);
		expect(layout(t, item, measure)).toEqual([{ op: 'image', x: 1.5, y: 0.2, w: 0.5, h: 0.8 }]);
	});
	it('the kit and program fields fill in, and the kit list prints only on a kit’s label', () => {
		expect(fillText('{{program}}: in {{kit}}', item)).toBe('Northside Media Lab: in Lighting kit B');
		const t = cleanTemplate({ elements: [{ type: 'items', x: 0, y: 0, w: 2, h: 1 }] }, stock());
		expect(layout(t, item, measure)).toEqual([]);
		const ops = layout(t, { ...item, contents: [{ code: 'CAM-1', name: 'Camera' }, { code: 'BAT-2', name: 'Battery' }] }, measure);
		expect(ops.filter((o) => o.op === 'text').map((o) => (o.op === 'text' ? o.text : '')).join(' ')).toMatch(/CAM-1.*Camera.*BAT-2.*Battery/);
	});
});
