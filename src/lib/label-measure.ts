// How wide words are on a label, from the fonts' own numbers: the page and the print break and shrink text in the same
// places because both measure with these. Pure.
import type { Measure } from './label-template.ts';

/** Look-alikes the label fonts have, for marks they lack ("40″" would print as "40"). */
export const LOOKALIKE: Record<string, string> = { '′': "'", '″': '"', '\u2011': '-', '\u2010': '-', '−': '-', '‒': '-', '\u00a0': ' ', '\u202f': ' ' };
/** A text with the marks the fonts lack turned into the ones they have. */
export const alike = (text: string) => text.replace(/[′″\u2011\u2010−‒\u00a0\u202f]/g, (c) => LOOKALIKE[c] ?? c);
/** The width of every letter at 1 point, by `font/weight` and letter. */
export type Widths = Record<string, Record<string, number>>;
/**
 * Measures with a table of widths.
 * @param widths The table.
 * @param otherwise For a face that isn't in it.
 */
export const measureWith = (widths: Widths, otherwise: Measure = (text, _font, _weight, size) => text.length * size * 0.55): Measure => (text, font, weight, size) => {
	const table = widths[`${font}/${weight}`];
	if (!table) return otherwise(text, font, weight, size);
	let w = 0;
	for (const ch of alike(text)) w += table[ch] ?? 0;
	return w * size;
};
