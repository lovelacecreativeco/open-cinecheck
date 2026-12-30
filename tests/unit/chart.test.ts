// The charts' geometry and words (src/lib/chart.ts), and the dates a chart counts in (spans in src/plugins/kit.ts).
import { describe, expect, it } from 'vitest';
import { column, everyNth, runs, scaleOf, smooth, ticks, tones, withUnit } from '../../src/lib/chart';
import { cleanBlocks } from '../../src/lib/server/blocks-clean';
import { gearWords, spans } from '../../src/plugins/kit';

describe('the scale', () => {
	it('starts at 0, reaches the most, and has round, even steps', () => {
		for (const max of [0.07, 0.5, 1, 3, 4.4, 7, 9.99, 12, 26, 99, 101, 740, 12345]) {
			const t = ticks(max);
			expect(t[0]).toBe(0);
			expect(t[t.length - 1], String(max)).toBeGreaterThanOrEqual(max);
			expect(t[t.length - 2], String(max)).toBeLessThan(max);
			expect(t.length, String(max)).toBeGreaterThanOrEqual(4);
			expect(t.length, String(max)).toBeLessThanOrEqual(6);
			expect(['1', '2', '25', '5'], `${max}: ${t[1]}`).toContain(String(t[1]).replace(/^0\.0*|[.]|0+$/g, ''));
			for (const [i, v] of t.entries()) expect(v).toBeCloseTo(i * t[1], 9);
		}
	});
	it('counts whole things in whole steps', () => {
		for (let max = 1; max <= 60; max++) {
			const t = ticks(max, true);
			expect(t.every(Number.isInteger), String(max)).toBe(true);
			expect(t[t.length - 1]).toBeGreaterThanOrEqual(max);
			expect(t.length).toBeLessThanOrEqual(6);
		}
		expect(ticks(1, true)).toEqual([0, 1]);
		expect(ticks(3, true)).toEqual([0, 1, 2, 3]);
	});
	it('draws an empty chart when there is nothing', () => {
		for (const max of [0, -1, NaN, Infinity]) expect(ticks(max)).toEqual([0, 1]);
	});
});

describe('the line', () => {
	it('goes through every point and never past its neighbors, so it shows no number that is not there', () => {
		const p = [[0, 50], [10, 50], [20, 5], [30, 48], [40, 50], [50, 0]] as const;
		const n = [...smooth(p).matchAll(/-?[\d.]+/g)].map((m) => Number(m[0]));
		const pts = Array.from({ length: n.length / 2 }, (_, i) => [n[i * 2], n[i * 2 + 1]]);
		for (const q of p) expect(pts).toContainEqual([...q]);
		// Between two points the controls stay between their heights, and so the curve does.
		for (let i = 0; i < p.length - 1; i++) {
			const [lo, hi] = [Math.min(p[i][1], p[i + 1][1]), Math.max(p[i][1], p[i + 1][1])];
			for (const c of [pts[1 + i * 3], pts[2 + i * 3]]) { expect(c[1]).toBeGreaterThanOrEqual(lo - 0.1); expect(c[1]).toBeLessThanOrEqual(hi + 0.1); }
		}
	});
	it('takes one point or none, and closes to the baseline for the fill', () => {
		expect(smooth([])).toBe('');
		expect(smooth([[3, 4]])).toBe('M3 4');
		expect(smooth([[0, 1], [10, 1]], 20)).toMatch(/L10 20L0 20Z$/);
	});
});

it('a column stands on the baseline, and one of nothing is not drawn', () => {
	expect(column(0, 100, 20, 100)).toBe('');
	expect(column(10, 40, 20, 100, 6)).toMatch(/^M10 100V46.*V100Z$/);
	expect(column(10, 98, 20, 100, 6)).toMatch(/^M10 100V100Q10 98 12 98/);
});

it('labels never crowd: every one when they fit, else every nth', () => {
	expect(everyNth(7, 700, 50)).toBe(1);
	expect(everyNth(30, 300, 50)).toBe(5);
	expect(everyNth(5, 0, 50)).toBeGreaterThan(1);
});

it('categories take the colors in order, and the rest stays gray', () => {
	expect(tones(['A', 'Other', 'B', 'Not set', 'C', 'D', 'E', 'F'])).toEqual([1, 0, 2, 0, 3, 4, 5, 1]);
	expect(tones(['Norton lens'])).toEqual([1]);
	expect(withUnit(1, ['time', 'times'])).toBe('1 time');
	expect(withUnit(1234.567, ['time', 'times'])).toBe('1,234.57 times');
});

describe('the dates a chart counts in', () => {
	const tz = 'America/Los_Angeles';
	const at = (s: string) => new Date(s);
	it.each([
		['7 days', '2026-10-28T07:00:00Z', '2026-11-03T20:00:00Z', 7],
		['30 days, over the clock change', '2026-10-10T07:00:00Z', '2026-11-08T20:00:00Z', 30],
		['90 days, by week', '2026-09-26T07:00:00Z', '2026-12-24T20:00:00Z', 13],
		['a year, by month', '2025-12-25T08:00:00Z', '2026-12-24T20:00:00Z', 13]
	])('%s: every moment falls in one stretch, and none twice', (_, a, b, count) => {
		const s = spans(at(a), at(b), tz);
		expect(s).toHaveLength(count);
		expect(s[0].from).toEqual(at(a));
		expect(s[s.length - 1].to).toEqual(at(b));
		for (let i = 1; i < s.length; i++) expect(s[i].from).toEqual(s[i - 1].to);
		expect(new Set(s.map((x) => x.say)).size).toBe(count);
	});
	it('names a day by its date and a week by both ends', () => {
		expect(spans(at('2026-12-23T08:00:00Z'), at('2026-12-24T20:00:00Z'), tz).map((x) => [x.label, x.say])).toEqual([['Dec 23', 'Wed, Dec 23'], ['Dec 24', 'Thu, Dec 24']]);
		const w = spans(at('2026-09-26T07:00:00Z'), at('2026-12-24T20:00:00Z'), tz);
		expect(w[w.length - 1].say).toBe('Dec 18 to Dec 24');
	});
});

it('a booking in a list names its first gear and how many more, and never “and 1 more”', () => {
	const g = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `G${i + 1}`, qty: 1 }));
	expect(gearWords([])).toBe('');
	expect(gearWords(g(4))).toBe('1 × G1, 1 × G2, 1 × G3, 1 × G4');
	expect(gearWords(g(300))).toBe('1 × G1, 1 × G2, 1 × G3 and 297 more');
});

it('a plugin’s chart over time is drawn as one; any other word for it is dropped', () => {
	const one = (over: unknown) => cleanBlocks([{ type: 'bars', title: 'T', items: [{ label: 'Mon', value: 2, say: 'Monday' }, { label: 'Tue', value: 'x', say: 3 }], over }], true)[0];
	expect(one('time')).toMatchObject({ over: 'time', items: [{ label: 'Mon', value: 2, say: 'Monday' }, { label: 'Tue', value: 0 }] });
	expect(one('money')).not.toHaveProperty('over');
});

describe('a chart that goes below zero, or has a gap', () => {
	it('has even steps past both ends, with zero one of them', () => {
		for (const [min, max] of [[-5, 10], [-0.3, 0.1], [-1200, 0], [-7, 7], [-90, 3], [-1, 12345]]) {
			const t = scaleOf(min, max), step = t[1] - t[0];
			expect(t[0], `${min}..${max}`).toBeLessThanOrEqual(min);
			expect(t[t.length - 1], `${min}..${max}`).toBeGreaterThanOrEqual(max);
			expect(t).toContain(0);
			for (let i = 1; i < t.length; i++) expect(t[i] - t[i - 1]).toBeCloseTo(step, 6);
			expect(t.length).toBeLessThanOrEqual(12);
		}
		expect(scaleOf(0, 12)).toEqual(ticks(12));
	});
	it('a gap ends the line and the next number starts another', () => {
		expect(runs([1, 2, null, null, 3, null])).toEqual([[1, 2], [3]]);
		expect(runs([null, null])).toEqual([]);
		expect(runs([0, 0])).toEqual([[0, 0]]);
	});
	it('a loss hangs from the baseline, as far as a gain of the same size stands on it', () => {
		const ys = (d: string) => [...d.matchAll(/[MLHV Q]?(-?[\d.]+) (-?[\d.]+)/g)].map((m) => Number(m[2]));
		expect(Math.min(...ys(column(0, 60, 10, 100)))).toBe(60);
		expect(Math.max(...ys(column(0, 140, 10, 100)))).toBe(140);
		expect(column(0, 100, 10, 100)).toBe('');
	});
});
