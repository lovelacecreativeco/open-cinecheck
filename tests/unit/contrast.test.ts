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

// The neutral pairs (tokens.css): text and muted text on trays, quiet fills, the work area and
// the menu; input edges at 3:1 on a tray and a quiet fill.
describe('neutral text', () => {
	const light = { text: '#15181d', muted: '#5b6270', edge: '#868d99', surfaces: ['#ffffff', '#f1f3f6', '#eef0f3', '#e6e9ee'] };
	const dark = { text: '#f5f1ea', muted: '#9e9687', edge: '#8a8172', surfaces: ['#201d19', '#131210', '#0d0c0b', '#28251f'] };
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
// A demo server's bar (tokens.css, --stage): white and the quieter white read on it whatever the main color is.
describe('the demo’s color', async () => {
	const { readFileSync } = await import('node:fs');
	const css = readFileSync('src/lib/styles/tokens.css', 'utf8');
	const share = (name: string) => Number(css.match(new RegExp(`--${name}: color-mix\\(in srgb, [^ ]+ (\\d+)%`))![1]) / 100;
	const mix = (a: string, b: string, n: number) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * n + parseInt(b.slice(i, i + 2), 16) * (1 - n)).toString(16).padStart(2, '0')).join('');
	for (const accent of ['#1e5bc6', '#ffffff', '#ffe600', '#00ffcc', '#000000'])
		it(`with ${accent}`, () => {
			const stage = mix(accent, '#0b0e15', share('stage'));
			for (const on of [stage, mix('#ffffff', stage, share('stage-raised')), mix('#000000', stage, share('stage-groove'))]) expect(ratio('#ffffff', on)).toBeGreaterThanOrEqual(4.5);
			expect(ratio(mix('#ffffff', stage, share('on-stage-quiet')), stage)).toBeGreaterThanOrEqual(4.5);
		});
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
// The menu's areas (app.css .area-*): each color reads as an icon on the menu, on a panel and on its own fill.
describe('area colors', async () => {
	const { readFileSync } = await import('node:fs');
	const { MENU_AREAS } = await import('../../src/lib/left-bar');
	const css = readFileSync('src/lib/styles/tokens.css', 'utf8'), app = readFileSync('src/app.css', 'utf8');
	const pair = (name: string) => css.match(new RegExp(`--${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`))?.slice(1, 3);
	for (const { key } of MENU_AREAS)
		it(`${key} has one, and it reads`, () => {
			const rule = app.match(new RegExp(`\\.area-${key}\\b[^{]*\\{ --a: var\\(--([a-z-]+)\\); --af: var\\(--([a-z-]+)`));
			expect(rule).not.toBeNull();
			const ink = pair(rule![1]), fill = pair(rule![2]);
			// Home and My account wear the program's own color, which has tests of its own above.
			if (!ink || !fill) return expect(rule![1]).toBe('accent-ink');
			for (const [n, grounds] of [['#ffffff', '#eef0f3', '#e6e9ee'], ['#201d19', '#131210', '#0d0c0b']].entries()) for (const bg of [...grounds, fill[n]]) expect(ratio(ink[n], bg)).toBeGreaterThanOrEqual(4.5);
		});
	it('no two areas you go between share one', () => {
		const used = MENU_AREAS.map((a) => a.key).filter((k) => k !== 'account').map((k) => app.match(new RegExp(`\\.area-${k}\\b[^{]*\\{ --a: var\\(--([a-z-]+)`))![1]);
		expect(new Set(used).size).toBe(used.length);
	});
});
