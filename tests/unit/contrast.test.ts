import { describe, expect, it } from 'vitest';
import { readableOn } from '../../src/lib/server/settings';

const lum = (h: string) => {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
	const [x, y] = [lum(a), lum(b)];
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

// Links in the accent color pass AA on the canvas and the quiet fills too, not only on white.
describe('accent links', () => {
	for (const accent of ['#ffffff', '#7f7f7f', '#ff0000', '#ffe600', '#000000', '#2a6df4']) {
		it(`${accent} reads on every light and dark surface`, async () => {
			const light = readableOn(accent, 'light');
			for (const bg of ['#ffffff', '#f4f5f7', '#f6f7f9', '#f1f3f6', '#e6e9ee']) expect(ratio(light, bg)).toBeGreaterThanOrEqual(4.5);
			const dark = readableOn(accent, 'dark');
			for (const bg of ['#0b0a09', '#131210', '#1b1916', '#201d19', '#24211c', '#28251f', '#2a2620', '#332f27']) expect(ratio(dark, bg)).toBeGreaterThanOrEqual(4.5);
		});
	}
});

// The Workbench's neutral pairs (tokens.css): text and muted text on the work area, the menu, panels and quiet
// fills; input edges at 3:1 on the work area and the menu.
describe('neutral text', () => {
	const light = { text: '#15181d', muted: '#5b6270', edge: '#868d99', surfaces: ['#ffffff', '#f4f5f7', '#f1f3f6', '#e6e9ee'] };
	const dark = { text: '#f5f1ea', muted: '#9e9687', edge: '#8a8172', surfaces: ['#1b1916', '#131210', '#1f1c18', '#28251f'] };
	for (const [name, s] of Object.entries({ light, dark })) {
		it(`${name}: text and muted text pass AA, edges 3:1`, () => {
			for (const bg of s.surfaces) {
				expect(ratio(s.text, bg)).toBeGreaterThanOrEqual(4.5);
				expect(ratio(s.muted, bg)).toBeGreaterThanOrEqual(4.5);
			}
			for (const bg of s.surfaces.slice(0, 2)) expect(ratio(s.edge, bg)).toBeGreaterThanOrEqual(3);
		});
	}
});
// The category tints (tokens.css): each ink reads on its own fill, in light and in dark.
describe('category tints', async () => {
	const { readFileSync } = await import('node:fs');
	const css = readFileSync('src/lib/styles/tokens.css', 'utf8');
	const pair = (name: string) => css.match(new RegExp(`--${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`))!.slice(1, 3);
	const names = [...css.matchAll(/--tint-([a-z]+)-fill:/g)].map((m) => m[1]);
	it('has eight', () => expect(names).toHaveLength(8));
	for (const n of names)
		it(`${n} is AA on its fill`, () => {
			const [inkL, inkD] = pair(`tint-${n}`), [fillL, fillD] = pair(`tint-${n}-fill`);
			expect(ratio(inkL, fillL)).toBeGreaterThanOrEqual(4.5);
			expect(ratio(inkD, fillD)).toBeGreaterThanOrEqual(4.5);
		});
});