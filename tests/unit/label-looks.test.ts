// The ready-made looks, at every size of label and with awkward gear: the code reads back off the drawn label, stripes
// included, nothing leaves the label or covers the code, and what can't be printed is always said.
import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import { readQr } from '../../src/lib/qr-read';
import { applyChoice, buildLook, LOOKS, looksFor, startOf, switchesOf, SWITCHES, type CodeSize, type LookId, type Place, type Switch } from '../../src/lib/label-looks';
import { MIN_BAR_ROLL, MIN_BAR_SHEET, QUIET, stripes, stripesWide } from '../../src/lib/label-stripes';
import { canScan, cleanTemplate, elBox, layout, type Fit, type LabelData, type Measure, type Op, type Size } from '../../src/lib/label-template';
import { labelFaces } from '../../src/lib/server/label-faces';

let seed = 20;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const one = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
const word = (n: number) => Array.from({ length: n }, () => one([...'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'])).join('');
const SIZES: Size[] = [{ w: 2.625, h: 1, bar: MIN_BAR_SHEET }, { w: 2, h: 1, bar: MIN_BAR_ROLL }, { w: 1, h: 0.5, bar: MIN_BAR_ROLL }, { w: 0.5, h: 0.5, bar: MIN_BAR_ROLL }, { w: 4, h: 6, bar: MIN_BAR_ROLL }, { w: 1, h: 3, bar: MIN_BAR_SHEET }, { w: 4, h: 2, bar: MIN_BAR_ROLL }];
const gear = (): LabelData => ({
	code: one([word(6), `CAM-${1000 + Math.floor(rnd() * 9000)}`, word(4), `GRIP-STAND-${word(5)}`]), url: '', program: one(['Harbor Rentals', 'The Department of Moving Pictures']),
	name: one(['Tripod', 'Aputure LS 300d II LED Light', `Extremely long name of a thing ${word(9)} that goes on and on`, 'C-stand 40″ with arm']), serial: one(['', word(8), word(24)]), kit: one(['', 'Lighting kit B'])
});
const contents = (n: number) => Array.from({ length: n }, (_, i) => ({ code: word(6), name: `Thing number ${i}` }));

/** The label as a printer sees it: 300 dots an inch, letters as solid blocks, so words over a code spoil it. */
function print(ops: Op[], size: Size, code: string, measure: Measure) {
	const dpi = 300, W = Math.round(size.w * dpi) + 80, H = Math.round(size.h * dpi) + 80, data = new Uint8Array(W * H).fill(255);
	const fill = (x: number, y: number, w: number, h: number) => { for (let r = Math.round(y * dpi); r < Math.round((y + h) * dpi); r++) for (let c = Math.round(x * dpi); c < Math.round((x + w) * dpi); c++) if (r >= -40 && c >= -40 && r < H - 40 && c < W - 40) data[(r + 40) * W + c + 40] = 0; };
	const m = QRCode.create(code, { errorCorrectionLevel: 'M' }).modules;
	for (const o of ops) {
		if (o.op === 'qr') { const k = o.size / m.size; for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.get(r, c)) fill(o.x + c * k, o.y + r * k, k, k); }
		else if (o.op === 'bars') for (const b of o.bars) fill(b.x, b.y, b.w, b.h);
		else if (o.op === 'text' && !o.rot) fill(o.x, o.y - (o.size * 0.72) / 72, measure(o.text, o.font, o.weight, o.size) / 72, (o.size * 0.72) / 72);
	}
	return { data, width: W, height: H };
}

/** Reads stripes back, from the widths of what is dark and light along them: written from the standard's rules, not our table's order. */
function readStripes(bars: Extract<Op, { op: 'bars' }>['bars']): string {
	const along = bars[0].w > bars[0].h === bars[0].h < 0.05 && bars.length > 1 && bars[1].y !== bars[0].y ? 'y' : 'x', far = along === 'x' ? 'w' : 'h';
	const sorted = [...bars].sort((a, b) => a[along] - b[along]), thin = Math.min(...sorted.map((b) => b[far])), widths: number[] = [];
	sorted.forEach((b, i) => { widths.push(Math.round(b[far] / thin)); if (sorted[i + 1]) widths.push(Math.round((sorted[i + 1][along] - b[along] - b[far]) / thin)); });
	const table = new Map<string, number>();
	// Each value's own shape, learnt from codes that hold only it: pairs of digits 00 to 99 say every value below 100.
	for (let v = 0; v < 100; v++) table.set(stripes(String(v).padStart(2, '0'))!.slice(6, 12).join(''), v);
	table.set('114131', 100).set('211412', 103).set('211214', 104).set('211232', 105);
	const got: number[] = [];
	for (let i = 0; i + 7 < widths.length; i += 6) got.push(table.get(widths.slice(i, i + 6).join('')) ?? -1);
	expect(widths.slice(-7).join('')).toBe('2331112');
	const sum = got.pop()!;
	expect(got.reduce((n, v, i) => n + v * Math.max(1, i), 0) % 103 === sum || sum === -1).toBe(true);
	let set = got[0] === 105 ? 'C' : 'B', text = '';
	for (const v of got.slice(1)) {
		if (set === 'C' && v === 100) set = 'B';
		else if (set === 'B' && v === 99) set = 'C';
		else text += set === 'C' ? String(v).padStart(2, '0') : String.fromCharCode(v + 32);
	}
	return text;
}

describe('stripes', () => {
	it('keep the rules every Code 128 symbol keeps: eleven wide, an even count of black, no two the same', () => {
		const shapes = Array.from({ length: 100 }, (_, v) => stripes(String(v).padStart(2, '0'))!.slice(6, 12));
		for (const p of shapes) { expect(p.reduce((a, b) => a + b)).toBe(11); expect((p[0] + p[2] + p[4]) % 2).toBe(0); }
		expect(new Set(shapes.map(String)).size).toBe(100);
		// Known by heart from the standard: value 0, "A" (33) and the check sum of this word (88).
		expect(shapes[0].join('')).toBe('212222');
		expect(shapes[33].join('')).toBe('111323');
		expect(stripes('Wikipedia')!.slice(-13, -7).join('')).toBe(shapes[88].join(''));
	});
	it('read back whatever they say, and refuse what they can’t', () => {
		for (let i = 0; i < 400; i++) {
			const text = one([word(1 + Math.floor(rnd() * 14)), String(Math.floor(rnd() * 1e9)), `${word(2)}-${String(Math.floor(rnd() * 1e7))}`, `${Math.floor(rnd() * 1e6)}${word(3)}`, '~ {x} |']), s = stripes(text)!;
			let x = 0;
			const bars = s.flatMap((w, j) => { const at = x; x += w; return j % 2 ? [] : [{ x: at, y: 0, w, h: 90 }]; });
			expect(readStripes(bars), text).toBe(text);
			expect(stripesWide(text)).toBe(x + 2 * QUIET);
		}
		for (const bad of ['', 'é', '電池', 'a\tb']) expect(stripes(bad)).toBeNull();
	});
});

describe('looks', () => {
	it('print a code that reads back, at every size, place and code size, with awkward gear', async () => {
		const { measure } = await labelFaces();
		let read = 0, striped = 0;
		for (const size of SIZES) for (const look of looksFor(size, 'any')) for (let n = 0; n < 12; n++) {
			const base = startOf(look), on = Object.fromEntries((Object.keys(SWITCHES) as Switch[]).map((k) => [k, n ? rnd() < 0.7 : base.on[k]])) as Record<Switch, boolean>;
			const choice = { ...base, on, words: n ? one<Place>(['auto', 'right', 'left', 'under']) : base.words, size: n ? one<CodeSize>(['small', 'medium', 'large']) : base.size };
			const { template } = buildLook(size, choice), d = gear(), fits: Fit[] = [];
			expect(canScan(template)).toBe(true);
			// It is what the store keeps: cleaning changes nothing.
			expect(cleanTemplate(template, size).elements).toEqual(template.elements);
			for (const e of template.elements) { const b = elBox(e); expect(Math.min(b.x, b.y), look).toBeGreaterThanOrEqual(-0.001); expect(b.x + b.w).toBeLessThanOrEqual(size.w + 0.002); expect(b.y + b.h).toBeLessThanOrEqual(size.h + 0.002); }
			const ops = layout(template, { ...d, url: d.code, ...(look === 'case' ? { contents: contents(9) } : {}) }, measure, fits);
			if (ops.some((o) => o.op === 'qr')) { expect(readQr(print(ops, size, d.code, measure)), `${look} ${size.w}×${size.h} ${JSON.stringify(choice)} ${d.code}`).toBe(d.code); read++; }
			const bars = ops.find((o) => o.op === 'bars'), i = template.elements.findIndex((e) => e.type === 'stripes'), fit = fits.find((f) => f.i === i);
			// Stripes are thick enough for the printer and read back, or it is said that they aren't.
			if (bars?.op === 'bars' && fit?.state !== 'over') { expect(readStripes(bars.bars)).toBe(d.code); expect(Math.min(...bars.bars.map((b) => Math.min(b.w, b.h)))).toBeGreaterThanOrEqual(size.bar! - 1e-6); striped++; }
		}
		expect(read).toBeGreaterThan(250);
		expect(striped).toBeGreaterThan(15);
	});

	it('never cut a code’s letters without saying so', async () => {
		const { measure } = await labelFaces();
		for (const size of SIZES) for (const look of looksFor(size, 'any')) for (let n = 0; n < 10; n++) {
			const d = gear(), fits: Fit[] = [], t = buildLook(size, startOf(look)).template, ops = layout(t, d, measure, fits);
			const i = t.elements.findIndex((e) => e.type === 'text' && e.text === '{{code}}');
			if (i < 0) continue;
			const whole = ops.some((o) => o.op === 'text' && o.text === d.code) || ops.filter((o) => o.op === 'text').map((o) => (o.op === 'text' ? o.text : '')).join('').includes(d.code);
			expect(whole || fits.find((f) => f.i === i)?.state === 'over', `${look} ${size.w}×${size.h} ${d.code}`).toBe(true);
		}
	});

	it('a switch changes only its own part once things were moved by hand; a new place lays it all out again', () => {
		const size = SIZES[0], start = startOf('classic'), t = buildLook(size, start).template;
		const moved = cleanTemplate({ ...t, from: { ...start, hand: true }, elements: t.elements.map((e) => (e.type === 'text' && e.text === '{{name}}' ? { ...e, y: 0.7 } : e)) }, size);
		const off = applyChoice(moved, size, { ...start, hand: true, on: { ...start.on, serial: false } });
		expect(off.elements).toHaveLength(moved.elements.length - 1);
		expect(off.elements.find((e) => e.type === 'text' && e.text === '{{name}}')).toMatchObject({ y: 0.7 });
		const under = applyChoice(moved, size, { ...start, hand: true, words: 'under' });
		expect(under.from).toMatchObject({ words: 'under' });
		expect(under.elements.find((e) => e.type === 'text' && e.text === '{{name}}')).not.toMatchObject({ y: 0.7 });
	});

	it('stripes that would be too thin say so, and every look has a name and its switches', () => {
		const t = buildLook({ w: 1, h: 0.5, bar: MIN_BAR_ROLL }, startOf('stripes')).template, fits: Fit[] = [];
		layout(t, { ...gear(), code: 'GRIP-STAND-40-INCH' }, (s, _f, _w, z) => s.length * z * 0.5, fits);
		expect(fits.find((f) => f.stripes)).toMatchObject({ state: 'over', stripes: 'thin' });
		for (const l of Object.keys(LOOKS) as LookId[]) expect(switchesOf(l).length).toBeGreaterThan(2);
	});
});
