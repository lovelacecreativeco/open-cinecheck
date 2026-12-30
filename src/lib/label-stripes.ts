// A striped barcode (Code 128) for older hand scanners, worked out here so no package is needed. Pure.

/** Every symbol of Code 128 by its value, as the widths of its bars and gaps in turn. 103 to 105 start sets A, B and C; 106 stops. */
const SYMBOLS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 '
	+ '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 '
	+ '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 '
	+ '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 '
	+ '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 '
	+ '114131 311141 411131 211412 211214 211232 2331112').split(' ');
const START_B = 104, START_C = 105, TO_C = 99, TO_B = 100, STOP = 106;
/** White on each side, in widths of the thinnest bar: a scanner needs it to find where the code starts. */
export const QUIET = 10;
/** The thinnest bar a label printer can be trusted with, in inches: two dots of a 203 dpi roll printer. */
export const MIN_BAR_ROLL = 0.0098;
/** The same on a sheet from an office printer. */
export const MIN_BAR_SHEET = 0.0075;

/** The values of the symbols that say this, without the start's sum: pairs of digits go two to a symbol. */
function valuesOf(text: string): number[] | null {
	if (!text || !/^[\x20-\x7e]+$/.test(text)) return null;
	const out: number[] = [];
	let i = 0, set: 'B' | 'C' | null = null;
	const digits = (at: number) => /^\d*/.exec(text.slice(at))![0].length;
	while (i < text.length) {
		const run = digits(i);
		// Two to a symbol pays off for four digits at either end, or six in the middle; a whole code of two digits too.
		const worth = run >= 2 && (run === text.length ? run % 2 === 0 || run >= 4 : i === 0 || i + run === text.length ? run >= 4 : run >= 6);
		if (set === 'C' ? run >= 2 : worth && run % 2 === 0) {
			if (set !== 'C') out.push(set === null ? START_C : TO_C);
			set = 'C';
			out.push(Number(text.slice(i, i + 2)));
			i += 2;
			continue;
		}
		if (set !== 'B') out.push(set === null ? START_B : TO_B);
		set = 'B';
		out.push(text.charCodeAt(i) - 32);
		i++;
	}
	return out;
}

/**
 * A text as the stripes of a barcode.
 * @param text What a scanner should read: letters, digits and the marks on a keyboard.
 * @returns The widths of its bars and gaps in turn, starting with a bar, in widths of the thinnest bar; null for a text
 * that stripes can't say.
 */
export function stripes(text: string): number[] | null {
	const values = valuesOf(text);
	if (!values) return null;
	const sum = values.reduce((n, v, i) => n + v * Math.max(1, i), 0) % 103;
	return [...values, sum, STOP].flatMap((v) => [...SYMBOLS[v]].map(Number));
}

/** How many of the thinnest bar a text takes, with the white on both sides. Null for one that stripes can't say. */
export const stripesWide = (text: string): number | null => { const s = stripes(text); return s && s.reduce((a, b) => a + b, 0) + 2 * QUIET; };
