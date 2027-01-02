// The program's colors, worked out from the one chosen in Settings, and whether words can be read on them.

/**
 * The program's colors from one choice. The main color (primary) is the one picked in Settings; the second
 * (secondary) is a quieter shade of the same hue, for selected rows, the current menu item and tinted fills; the
 * third (tertiary) is another hue in step with it, for tags and a few highlights. Either can be chosen by hand.
 * Every color that text is drawn in is darkened or lightened until it reads at 4.5:1 on each surface of
 * tokens.css, so a pale pick never makes a link unreadable. Status colors (ok, warning, error) never come from here.
 * Shared by the server (/theme.css) and the Settings page's live preview, so both draw the same thing.
 */

/** How the second and third color follow from the main one. */
export type Harmony = 'calm' | 'contrast' | 'split';
/** The three harmonies: their names, and how far around the color wheel each one turns. */
export const HARMONIES: Record<Harmony, { label: string; hint: string; turn: number }> = {
	calm: { label: 'Calm', hint: 'A neighbor of the main color', turn: 45 },
	split: { label: 'Lively', hint: 'Near the opposite of the main color', turn: 150 },
	contrast: { label: 'Contrast', hint: 'The opposite of the main color', turn: 180 }
};
/** Is this one of the harmonies? It comes from a form or a stored setting. */
export const isHarmony = (s: unknown): s is Harmony => typeof s === 'string' && s in HARMONIES;
/** The main color of a new program. */
export const DEFAULT_ACCENT = '#1e5bc6';
/** Is this a color as `#rrggbb`? Checked before it is written into a style sheet. */
export const isHex = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);

/** What an administrator chose under Settings → Colors. */
export interface PaletteChoice {
	base: string;
	harmony: Harmony;
	/** A hand-picked second or third color, or null for the generated one. */
	secondary: string | null;
	tertiary: string | null;
	/** dark: the standard near-black main buttons in light (the accent in dark); brand: the main color in both. */
	buttons: 'dark' | 'brand';
	/** Tint the canvas, sidebar and lines a little toward the main color. */
	tint: boolean;
}

/** The colors of a new program. */
export const DEFAULT_CHOICE: PaletteChoice = { base: DEFAULT_ACCENT, harmony: 'calm', secondary: null, tertiary: null, buttons: 'dark', tint: false };

/** The choice with every color worked out. */
export interface Palette extends PaletteChoice {
	primary: string;
	generatedSecondary: string;
	generatedTertiary: string;
	/** The colors used: hand-picked when chosen, generated otherwise. */
	second: string;
	third: string;
}

// ---- Color maths: sRGB hex ⇄ OKLCH (Björn Ottosson's OKLab). ----
type RGB = [number, number, number];
const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLin = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const hexRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB;
const rgbHex = (rgb: RGB) => '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

/**
 * A color as lightness, chroma and hue, where equal steps look equal, so a color can be made lighter without changing
 * its character.
 */
export function toOklch(hex: string): { l: number; c: number; h: number } {
	const [r, g, b] = hexRgb(hex).map(toLin);
	const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
	const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
	const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
	const c = Math.hypot(A, B);
	const h = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
	return { l: L, c, h };
}

/** A color from OKLCH (lightness, chroma, hue) to the red, green and blue a screen takes. */
function oklchRgb(l: number, c: number, h: number): RGB {
	const A = c * Math.cos((h * Math.PI) / 180);
	const B = c * Math.sin((h * Math.PI) / 180);
	const l_ = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
	const m_ = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
	const s_ = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
	return [
		fromLin(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
		fromLin(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
		fromLin(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_)
	];
}

/** An OKLCH color as hex, its chroma lowered until it fits in sRGB (so the hue holds instead of clipping). */
export function fromOklch(l: number, c: number, h: number): string {
	let cc = c;
	for (let i = 0; i < 40; i++) {
		const rgb = oklchRgb(l, cc, h);
		if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return rgbHex(rgb);
		cc *= 0.92;
	}
	return rgbHex(oklchRgb(l, 0, h));
}

// ---- Contrast ----
/** How bright a color is, as the contrast rules of WCAG count it. */
export function luminance(hex: string): number {
	const [r, g, b] = hexRgb(hex).map(toLin);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** The contrast between two colors, from 1 to 21. Text needs 4.5. */
export function contrast(a: string, b: string): number {
	const [x, y] = [luminance(a), luminance(b)];
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Near-black or white text on a color, whichever reads better. */
export function onColor(hex: string): string {
	const L = luminance(hex);
	return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '#111111' : '#ffffff';
}

// tokens.css's surfaces text sits on: panels, canvas and quiet fills, light then dark.
const SURFACES = {
	light: ['#ffffff', '#f6f7f9', '#f1f3f6', '#e6e9ee', '#eef0f3'],
	dark: ['#0b0a09', '#131210', '#1b1916', '#1f1c18', '#201d19', '#24211c', '#28251f', '#2a2620', '#2e2a23', '#332f27']
};

/** Darken (light theme) or lighten (dark theme) until the color reads as text at 4.5:1 on every surface. */
export function readableOn(hex: string, background: 'light' | 'dark'): string {
	const worst = (h: string) => Math.min(...SURFACES[background].map((bg) => contrast(h, bg)));
	let [r, g, b] = hexRgb(hex).map((v) => Math.round(v * 255));
	const target = background === 'light' ? 0 : 255;
	let out = hex.toLowerCase();
	for (let i = 0; i < 60 && worst(out) < 4.6; i++) {
		r = Math.round(r + (target - r) * 0.08);
		g = Math.round(g + (target - g) * 0.08);
		b = Math.round(b + (target - b) * 0.08);
		out = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
	}
	return out;
}

// ---- The palette ----
/** The second color: the main hue, quieter (less chroma) and mid-dark, so it tints without shouting. */
export function generateSecondary(base: string): string {
	const { c, h } = toOklch(base);
	return fromOklch(0.5, Math.min(c * 0.45, 0.07), h);
}

/** The third color: the main hue turned by the harmony, at a lightness and strength that read as a highlight. */
export function generateTertiary(base: string, harmony: Harmony): string {
	const { l, c, h } = toOklch(base);
	// A gray main color has no hue to turn: the third stays a quiet gray too, never a random color.
	const strength = c < 0.03 ? c : Math.max(0.09, Math.min(c, 0.16));
	return fromOklch(Math.min(0.62, Math.max(0.48, l)), strength, (h + HARMONIES[harmony].turn) % 360);
}

/**
 * All the colors from one choice. Anything wrong in it falls back to the default, so a bad setting never leaves a page
 * without colors.
 * @param choice The main color and what was chosen with it, as stored.
 * @returns Every color with what it was made from, so the settings page can show the same choice again.
 */
export function makePalette(choice: PaletteChoice): Palette {
	const base = isHex(choice.base) ? choice.base.toLowerCase() : DEFAULT_ACCENT;
	const harmony = isHarmony(choice.harmony) ? choice.harmony : 'calm';
	const generatedSecondary = generateSecondary(base);
	const generatedTertiary = generateTertiary(base, harmony);
	const secondary = isHex(choice.secondary) ? choice.secondary.toLowerCase() : null;
	const tertiary = isHex(choice.tertiary) ? choice.tertiary.toLowerCase() : null;
	return {
		base,
		harmony,
		secondary,
		tertiary,
		buttons: choice.buttons === 'brand' ? 'brand' : 'dark',
		tint: !!choice.tint,
		primary: base,
		generatedSecondary,
		generatedTertiary,
		second: secondary ?? generatedSecondary,
		third: tertiary ?? generatedTertiary
	};
}

/**
 * The custom properties /theme.css sets (and the preview sets on its own box).
 * @param p From `makePalette`.
 * @returns Values by property name, for light and dark.
 */
export function paletteVars(p: Palette): Record<string, string> {
	const accentLight = readableOn(p.primary, 'light');
	const accentDark = readableOn(p.primary, 'dark');
	const secLight = readableOn(p.second, 'light');
	const secDark = readableOn(p.second, 'dark');
	const terLight = readableOn(p.third, 'light');
	const terDark = readableOn(p.third, 'dark');
	const v: Record<string, string> = {
		'--accent': p.primary,
		'--on-accent': onColor(p.primary),
		'--accent-dark': accentDark,
		'--on-accent-dark': onColor(accentDark),
		'--accent-ink': `light-dark(${accentLight}, ${accentDark})`,
		'--secondary': p.second,
		'--secondary-ink': `light-dark(${secLight}, ${secDark})`,
		'--selected': `light-dark(color-mix(in srgb, ${p.second} 13%, #ffffff), color-mix(in srgb, ${secDark} 16%, transparent))`,
		'--accent-tint': `color-mix(in srgb, light-dark(${secLight}, ${secDark}) 12%, var(--panel))`,
		'--tertiary': p.third,
		'--tertiary-ink': `light-dark(${terLight}, ${terDark})`,
		'--tertiary-bg': `light-dark(color-mix(in srgb, ${p.third} 12%, #ffffff), color-mix(in srgb, ${terDark} 14%, transparent))`,
		'--on-tertiary': onColor(p.third)
	};
	// Tokens worked out from the accent are written out here too, so a preview box (its own variables) is true to them.
	v['--selected-text'] = `light-dark(#15181d, ${accentDark})`;
	v['--focus'] = `light-dark(${accentLight}, ${accentDark})`;
	v['--info'] = `light-dark(#1e4fa8, ${accentDark})`;
	v['--info-bg'] = `light-dark(#eaf1fd, color-mix(in srgb, ${accentDark} 8%, transparent))`;
	v['--btn'] = `light-dark(#15181d, ${accentDark})`;
	v['--btn-text'] = `light-dark(#ffffff, ${onColor(accentDark)})`;
	v['--btn-hover'] = `light-dark(#2c313a, color-mix(in srgb, ${accentDark} 85%, #ffffff))`;
	if (p.buttons === 'brand') {
		// The main button in the main color in both themes; its text is whichever of near-black or white reads.
		v['--btn'] = `light-dark(${p.primary}, ${accentDark})`;
		v['--btn-text'] = `light-dark(${onColor(p.primary)}, ${onColor(accentDark)})`;
		v['--btn-hover'] = `light-dark(color-mix(in oklab, ${p.primary} 86%, #000000), color-mix(in oklab, ${accentDark} 86%, #ffffff))`;
	}
	if (p.tint) {
		v['--canvas'] = `light-dark(color-mix(in oklab, #eef0f3 93%, ${p.primary}), color-mix(in oklab, #0b0a09 94%, ${accentDark}))`;
		v['--sidebar'] = `light-dark(color-mix(in oklab, #e6e9ee 92%, ${p.primary}), color-mix(in oklab, #0d0c0b 95%, ${accentDark}))`;
		v['--line'] = `light-dark(color-mix(in oklab, #dfe2e8 90%, ${p.primary}), color-mix(in oklab, #3b362f 88%, ${accentDark}))`;
	}
	return v;
}

/** The style sheet with these colors, served as its own file. */
export function paletteCss(p: Palette): string {
	// :root:root outranks tokens.css's :root defaults whatever order the two stylesheets load in.
	return `:root:root{${Object.entries(paletteVars(p)).map(([k, v]) => `${k}:${v}`).join(';')}}\n`;
}

/**
 * Words for choices that will look different from what was picked, or that may be misread.
 * @param p From `makePalette`.
 * @returns A sentence for each. Empty when nothing needs saying.
 */
export function paletteNotes(p: Palette): string[] {
	const notes: string[] = [];
	const pale = (hex: string, name: string) => {
		// Only a pick far off is worth a word: mid tones are always nudged a little in one theme, by design.
		if (contrast(hex, '#ffffff') < 3) notes.push(`Your ${name} is light on white, so text in it is drawn darker to stay readable.`);
		if (contrast(hex, '#201d19') < 1.6) notes.push(`Your ${name} is very dark on the dark theme, so text in it is drawn lighter there.`);
	};
	pale(p.primary, 'main color');
	if (p.tertiary) pale(p.tertiary, 'third color');
	// Red and green carry meaning here (errors, all clear): a third color near them can be misread as a status.
	const t = toOklch(p.third);
	const near = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) < 18;
	if (t.c > 0.06 && near(t.h, 27)) notes.push('Your third color is close to the red used for errors, so tags in it may read as warnings.');
	if (t.c > 0.06 && near(t.h, 145)) notes.push('Your third color is close to the green used for “all clear”, so tags in it may read as a status.');
	if (contrast(p.primary, p.third) < 1.3 && near(toOklch(p.primary).h, t.h)) notes.push('Your main and third colors are nearly the same, so tags won’t stand apart from links.');
	return notes;
}
