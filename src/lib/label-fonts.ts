// The fonts a label can use, their weights, and the file each one is read from.

/**
 * Fonts a label can use: easy to read, each with several weights. Each is an open font kept in the app itself (`@fontsource/<key>`): the page and the PDF read the same files, and
 * nothing is fetched from Google. Adding one: install its package, add it here and to the imports in
 * `LabelFonts.svelte`; `label-fonts.test.ts` checks the files exist.
 */
export const LABEL_FONTS = {
	outfit: { name: 'Outfit', weights: [400, 600, 700, 900], about: 'Round and bold. The starting layouts use it.' },
	inter: { name: 'Inter', weights: [400, 600, 700, 900], about: 'Plain and very clear at small sizes.' },
	'roboto-condensed': { name: 'Roboto Condensed', weights: [400, 600, 700, 900], about: 'Narrow: fits long names on small labels.' },
	'barlow-condensed': { name: 'Barlow Condensed', weights: [400, 600, 700, 900], about: 'Narrower still, like equipment case lettering.' },
	'atkinson-hyperlegible': { name: 'Atkinson Hyperlegible', weights: [400, 700], about: 'Made so similar letters and numbers can’t be mixed up.' },
	'ibm-plex-mono': { name: 'IBM Plex Mono', weights: [400, 600, 700], about: 'Every character the same width: good for codes and serial numbers.' }
} as const;
/** A font a label can use, by the name a design keeps. */
export type FontKey = keyof typeof LABEL_FONTS;
/** The font of the built-in layout and of a new text. */
export const DEFAULT_FONT: FontKey = 'outfit';
/** A font's weights as the designer names them. */
export const WEIGHT_NAMES: Record<number, string> = { 400: 'Regular', 600: 'Semibold', 700: 'Bold', 900: 'Black' };
/** Is this one of the fonts? A design comes from a form, so its font is checked here. */
export const isFont = (v: unknown): v is FontKey => typeof v === 'string' && Object.hasOwn(LABEL_FONTS, v);
/** The weight this font has that's nearest the one asked for. */
export function nearestWeight(font: FontKey, want: number): number {
	const list = LABEL_FONTS[font].weights as readonly number[];
	return list.reduce((best, w) => (Math.abs(w - want) < Math.abs(best - want) ? w : best), list[0]);
}
/** Where a font's file is inside its package, for the PDF. */
export const fontFile = (font: FontKey, weight: number) => `@fontsource/${font}/files/${font}-latin-${weight}-normal.woff`;
