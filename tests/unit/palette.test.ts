import { describe, expect, it } from 'vitest';
import { contrast, generateSecondary, generateTertiary, makePalette, paletteCss, paletteNotes, paletteVars, readableOn, toOklch, DEFAULT_CHOICE } from '../../src/lib/palette';

const LIGHT = ['#ffffff', '#f6f7f9', '#f1f3f6', '#e6e9ee', '#eef0f3'];
const DARK = ['#0b0a09', '#1b1916', '#1f1c18', '#28251f', '#332f27'];
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

describe('palette from one color', () => {
	for (const base of ['#1e5bc6', '#ffe600', '#ff0000', '#0a7d3b', '#7f7f7f', '#000000', '#ffffff', '#c2185b']) {
		it(`${base}: every text color reads at 4.5:1 on every surface, in light and dark`, () => {
			for (const harmony of ['calm', 'split', 'contrast'] as const) {
				const p = makePalette({ ...DEFAULT_CHOICE, base, harmony });
				for (const c of [p.primary, p.second, p.third]) {
					for (const bg of LIGHT) expect(contrast(readableOn(c, 'light'), bg)).toBeGreaterThanOrEqual(4.5);
					for (const bg of DARK) expect(contrast(readableOn(c, 'dark'), bg)).toBeGreaterThanOrEqual(4.5);
				}
			}
		});
	}

	it('the second color keeps the main hue, quieter; the third turns by the harmony', () => {
		const base = toOklch('#1e5bc6');
		const sec = toOklch(generateSecondary('#1e5bc6'));
		expect(hueGap(sec.h, base.h)).toBeLessThan(6);
		expect(sec.c).toBeLessThan(base.c);
		expect(hueGap(toOklch(generateTertiary('#1e5bc6', 'calm')).h, base.h)).toBeGreaterThan(30);
		expect(hueGap(toOklch(generateTertiary('#1e5bc6', 'contrast')).h, base.h)).toBeGreaterThan(150);
	});

	it('a gray main color makes gray matches, never a random hue', () => {
		const p = makePalette({ ...DEFAULT_CHOICE, base: '#7f7f7f', harmony: 'contrast' });
		expect(toOklch(p.third).c).toBeLessThan(0.03);
	});

	it('hand-picked colors win; bad ones fall back to the generated', () => {
		const p = makePalette({ ...DEFAULT_CHOICE, secondary: '#123456', tertiary: 'nope' });
		expect(p.second).toBe('#123456');
		expect(p.third).toBe(p.generatedTertiary);
	});

	it('main buttons in the main color carry readable text; the default leaves buttons alone', () => {
		expect(paletteVars(makePalette(DEFAULT_CHOICE))['--btn']).toMatch(/^light-dark\(#15181d, /);
		const v = paletteVars(makePalette({ ...DEFAULT_CHOICE, base: '#ffe600', buttons: 'brand' }));
		expect(v['--btn']).toContain('#ffe600');
		expect(v['--btn-text']).toContain('#111111');
	});

	it('the stylesheet is one :root rule with no way out of it', () => {
		const css = paletteCss(makePalette({ ...DEFAULT_CHOICE, tint: true }));
		expect(css.startsWith(':root:root{')).toBe(true);
		expect(css.match(/}/g)).toHaveLength(1);
		expect(css).toContain('--canvas');
	});

	it('says in words when a pick is pale or looks like a status color', () => {
		expect(paletteNotes(makePalette({ ...DEFAULT_CHOICE, base: '#ffe600' })).join(' ')).toMatch(/light on white/);
		expect(paletteNotes(makePalette({ ...DEFAULT_CHOICE, tertiary: '#d32f2f' })).join(' ')).toMatch(/red used for errors/);
		expect(paletteNotes(makePalette(DEFAULT_CHOICE))).toEqual([]);
	});
});
