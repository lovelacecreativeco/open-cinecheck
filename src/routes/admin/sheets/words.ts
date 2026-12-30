// Small words the Spreadsheets page and its parts say alike.
import type { SheetPlan } from '$lib/server/sheets';

/** "1 row", "1,204 rows". */
export const n = (k: number, one: string, many = one + 's') => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`;

/** "a" or "an", for the word that comes after it. */
export const anA = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
/** A word with a capital first. */
export const label = (k: string) => k.charAt(0).toUpperCase() + k.slice(1);

/** "rows 14, 88 and 140" (a problem on row 1 is about the whole file, not a row). A plain list says lines, one lower: it was given a heading row. */
export function rowsText(lines: number[], plain: boolean, max = 6) {
	const u = [...new Set(lines.filter((l) => l > 1))];
	if (!u.length) return '';
	const shown = u.slice(0, max).map((l) => l - (plain ? 1 : 0));
	const list = shown.length === 1 ? String(shown[0]) : `${shown.slice(0, -1).join(', ')}${u.length > max ? ', ' : ' and '}${shown.at(-1)}`;
	return `${plain ? 'line' : 'row'}${u.length === 1 ? '' : 's'} ${list}${u.length > max ? ` and ${u.length - max} more` : ''}`;
}

/** A check's answer, as the page gets it: what the file would do, and the number it is kept under until Apply. */
export type Plan = SheetPlan & { check?: number; problemTotal?: number; listTotal?: number };
/** What a post on this page answered. */
export type SheetAnswer = {
	sheet?: string; plan?: Plan; looksLike?: string | null; error?: string; undoId?: number;
	undid?: { removed: number; restored: number; kept: number; notes: string[] };
} | null;
