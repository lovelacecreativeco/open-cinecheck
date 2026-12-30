// How the charts are drawn (Chart.svelte, and the bars in Blocks.svelte): pure geometry and color order, so a test can
// check it. Drawn as SVG on the server: no chart library, no inline styles, and it is there without JavaScript.

/** A point in the chart's own drawing space. */
export type Pt = readonly [x: number, y: number];
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Round numbers for the scale: 0 up to at least `max`, in at most five even steps. Counts (`whole`) never get a
 *  scale of 0.2 and 0.4: there is no fifth of a checkout. */
export function ticks(max: number, whole = false): number[] {
	if (!(max > 0) || !Number.isFinite(max)) return [0, 1];
	const raw = max / 4;
	const ten = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 2.5, 5, 10, 20].map((m) => m * ten).find((s) => max / s <= 5 && (!whole || Number.isInteger(s))) ?? 1;
	const out = [0];
	while (out[out.length - 1] < max - step * 1e-9) out.push(Number((out.length * step).toPrecision(12)));
	return out;
}

/** The scale for numbers that may go below zero: even steps, with zero one of them. */
export function scaleOf(min: number, max: number, whole = false): number[] {
	if (!(min < 0)) return ticks(max, whole);
	const both = ticks(Math.max(max, -min), whole), step = both[1] - both[0], out: number[] = [];
	for (let i = Math.floor(min / step + 1e-9); i * step < Math.max(max, 0) + step * (1 - 1e-9); i++) out.push(Number((i * step).toPrecision(12)));
	return out;
}
/** The stretches of points that have a number: a share of nothing leaves a gap, never a drop to zero. */
export function runs<T>(p: readonly (T | null)[]): T[][] {
	const out: T[][] = [];
	let open: T[] | null = null;
	for (const v of p) { if (v === null) open = null; else if (open) open.push(v); else out.push((open = [v])); }
	return out;
}

/** A smooth line through every point that never rises above or dips below its neighbors, so a curve can't show a
 *  number that isn't there (monotone cubic). With `base`, closed down to it: the soft fill under the line. */
export function smooth(p: readonly Pt[], base?: number): string {
	if (!p.length) return '';
	const n = p.length;
	const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]));
	const m = p.map((_, i) => (i === 0 ? (d[0] ?? 0) : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
	let s = `M${r1(p[0][0])} ${r1(p[0][1])}`;
	for (let i = 0; i < n - 1; i++) {
		const h = (p[i + 1][0] - p[i][0]) / 3;
		s += `C${r1(p[i][0] + h)} ${r1(p[i][1] + m[i] * h)} ${r1(p[i + 1][0] - h)} ${r1(p[i + 1][1] - m[i + 1] * h)} ${r1(p[i + 1][0])} ${r1(p[i + 1][1])}`;
	}
	return base === undefined ? s : `${s}L${r1(p[n - 1][0])} ${r1(base)}L${r1(p[0][0])} ${r1(base)}Z`;
}

/** The same points with straight lines between them: for a share, where a curve would show days there never were. */
export function straight(p: readonly Pt[], base?: number): string {
	if (!p.length) return '';
	const s = p.map((q, i) => `${i ? 'L' : 'M'}${r1(q[0])} ${r1(q[1])}`).join('');
	return base === undefined ? s : `${s}L${r1(p[p.length - 1][0])} ${r1(base)}L${r1(p[0][0])} ${r1(base)}Z`;
}

/** A column with a rounded end, square on the baseline. One below the baseline (a loss) hangs from it. */
export function column(x: number, y: number, w: number, base: number, r = 4): string {
	const h = base - y;
	if (!h) return '';
	if (h < 0) {
		const k = Math.min(r, -h, w / 2);
		return `M${r1(x)} ${r1(base)}V${r1(y - k)}Q${r1(x)} ${r1(y)} ${r1(x + k)} ${r1(y)}H${r1(x + w - k)}Q${r1(x + w)} ${r1(y)} ${r1(x + w)} ${r1(y - k)}V${r1(base)}Z`;
	}
	const k = Math.min(r, h, w / 2);
	return `M${r1(x)} ${r1(base)}V${r1(y + k)}Q${r1(x)} ${r1(y)} ${r1(x + k)} ${r1(y)}H${r1(x + w - k)}Q${r1(x + w)} ${r1(y)} ${r1(x + w)} ${r1(y + k)}V${r1(base)}Z`;
}

/** Which labels to write under the plot: every one when they fit, else every nth, always from the first. */
export const everyNth = (count: number, width: number, labelWidth: number) => Math.max(1, Math.ceil((count * labelWidth) / Math.max(1, width)));

/** Categories take the chart colors in order, one each (--series-1…5 in tokens.css, ordered so neighbors stay apart for
 *  a color-blind reader); one that gathers the rest stays gray. The name and number always stand beside the color. */
export const SERIES = 5;
const REST = /^(everything else|other|not set|unknown|none|no [a-z].*)$/i;
/**
 * Which of the series colors each label gets. "Other" and the like get 0, the gray, so the colors go to what has a
 * name.
 */
export function tones(labels: string[]): number[] {
	let n = 0;
	return labels.map((l) => (REST.test(l.trim()) ? 0 : (n++ % SERIES) + 1));
}

/** A number as a chart writes it, with at most two decimals. */
export const number = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
/**
 * A number with its unit.
 * @param unit One word, or [one, many] when it changes with the number.
 */
export const withUnit = (v: number, unit?: string | [string, string]) => `${number(v)}${unit ? ` ${Array.isArray(unit) ? (v === 1 ? unit[0] : unit[1]) : unit}` : ''}`;
