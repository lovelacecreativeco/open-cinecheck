// Fields plugins add to core records (a day rate on a model): reading what was typed and showing what is stored.
// Pure, so the pages, the bulk bars and the sheets read a value the same way. Stored values are text: money as whole
// cents ("2500"), a number as digits, a tick as "1", a choice as its value.
import { formatMoney, parseMoney } from './money.ts';
import type { RecordField, RecordKind } from './plugin-api.ts';

/** What a field's key may look like: it is a form's name and a sheet's heading. */
export const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/;
/** The most characters in a text field. */
export const TEXT_MAX = 500;
/** The most characters in this one: a box of several lines may say its own. */
export const textMax = (f: Pick<RecordField, 'type' | 'long' | 'max'>) => (f.type === 'text' && f.long ? Math.min(4000, Math.max(1, f.max ?? 2000)) : TEXT_MAX);
/** The kinds of field there are. */
export const FIELD_TYPES: ReadonlyArray<RecordField['type']> = ['text', 'number', 'money', 'date', 'yesno', 'select'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A typed day as 2026-07-29, or null: 2026-07-29, 2026/7/29, or 7/29/2026 (month first, as in the US). */
export function dayOf(v: string): string | null {
	let y: number, m: number, d: number;
	let x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v);
	if (x) [y, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])];
	else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v))) [m, d, y] = [Number(x[1]), Number(x[2]), Number(x[3])];
	else return null;
	const t = new Date(Date.UTC(y, m - 1, d));
	if (y < 1900 || y > 2200 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
	return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
/** A stored day as people read it: Jul 29, 2026. */
export const dayText = (stored: string) => {
	const x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(stored);
	return x ? `${MONTHS[Number(x[2]) - 1]} ${Number(x[3])}, ${x[1]}` : stored;
};

/** A declared field the core can use: a sane key, known records, options for a choice. Others are left out. */
export function usableField(f: RecordField): boolean {
	return (
		!!f &&
		typeof f.key === 'string' &&
		FIELD_KEY.test(f.key) &&
		typeof f.label === 'string' &&
		!!f.label.trim() &&
		Array.isArray(f.on) &&
		f.on.length > 0 &&
		f.on.every((k) => ['model', 'kit_model', 'item', 'borrower'].includes(k)) &&
		FIELD_TYPES.includes(f.type) &&
		(f.type !== 'select' || (Array.isArray(f.options) && f.options.length > 0))
	);
}

/** Typed money ("25", "$1,250.00", ".50", "12,50", "1 234,56") as cents through the shared parser in money.ts. */
export const moneyCents = (v: string): number | null => parseMoney(v);
/** Whole cents as money is typed: 2500 is "25.00". */
export const centsText = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;

/** What a box says to do with a field: set it, empty it, leave it as it is, or why it can't be read. */
export type Read = { set: string } | { clear: true } | { leave: true } | { error: string };

/** What a record nobody changed has: a tick that starts on is on. */
export const startOf = (f: Pick<RecordField, 'type' | 'default'>): string | undefined => (f.type === 'yesno' && f.default ? '1' : undefined);
/** What emptying keeps. Nothing, but for a tick that starts on: an emptied tick is a no, and that has to be written down. */
export const emptied = (f: Pick<RecordField, 'type' | 'default'>): string | null => (startOf(f) ? '0' : null);

/**
 * What a typed value means. `blankClears`: on a record's own page an empty box empties it; in a bulk bar or a sheet
 * an empty box leaves it alone and a dash (or the Clear tick) empties it.
 * @param f The field, which says what kind of value it takes.
 * @param raw What was typed.
 * @param blankClears An empty box empties the field.
 * @returns One of four: `set` it to this, `clear` it, `leave` it as it is, or an `error` in words.
 */
export function readValue(f: RecordField, raw: string, blankClears: boolean): Read {
	const v = raw.trim();
	if (v === '') return blankClears ? { clear: true } : { leave: true };
	if (v === '-') return { clear: true };
	switch (f.type) {
		case 'money': {
			const c = moneyCents(v);
			if (c === null) return { error: `Write ${f.label.toLowerCase()} as an amount, like 25.00.` };
			if (f.min !== undefined && c < f.min * 100) return { error: `${f.label} is at least ${f.min}.` };
			if (f.max !== undefined && c > f.max * 100) return { error: `${f.label} is at most ${f.max}.` };
			return { set: String(c) };
		}
		case 'number': {
			if (!/^-?\d{1,9}$/.test(v)) return { error: `${f.label} is a whole number.` };
			const n = Number(v);
			if (f.min !== undefined && n < f.min) return { error: `${f.label} is at least ${f.min}.` };
			if (f.max !== undefined && n > f.max) return { error: `${f.label} is at most ${f.max}.` };
			return { set: String(n) };
		}
		case 'date': {
			const day = dayOf(v);
			return day ? { set: day } : { error: `Write ${f.label.toLowerCase()} as a date, like 2026-07-29.` };
		}
		case 'yesno':
			if (/^(yes|y|1|true|on)$/i.test(v)) return { set: '1' };
			if (/^(no|n|0|false|off)$/i.test(v)) return { clear: true };
			return { error: `${f.label} is yes or no.` };
		case 'select': {
			const o = f.options!.find((x) => x.value.toLowerCase() === v.toLowerCase() || x.label.toLowerCase() === v.toLowerCase());
			return o ? { set: o.value } : { error: `${f.label} is one of: ${f.options!.map((x) => x.label).join(', ')}.` };
		}
		default:
			return v.length > textMax(f) ? { error: `${f.label} is at most ${textMax(f).toLocaleString('en-US')} characters.` } : { set: v };
	}
}

/** The value as typed into a box (and written to a sheet): 25.00, 3, yes, the choice's value, the text. */
export function inputText(f: RecordField, kept: string | undefined): string {
	const stored = kept ?? startOf(f);
	if (stored === undefined) return '';
	if (f.type === 'money') return /^\d+$/.test(stored) ? centsText(Number(stored)) : '';
	if (f.type === 'yesno') return stored === '1' ? 'yes' : f.default ? 'no' : '';
	return stored;
}

/** The value as read on a page or in a list: $25.00 (with the unit), Yes, the choice's label. */
export function shownText(f: RecordField, kept: string | undefined, unit = ''): string {
	const stored = kept ?? startOf(f);
	if (stored === undefined) return '';
	if (f.type === 'money') {
		if (!/^\d+$/.test(stored)) return '';
		return unit && /^[A-Z]{3}$/.test(unit) ? formatMoney(Number(stored), unit) : centsText(Number(stored));
	}
	if (f.type === 'yesno') return stored === '1' ? 'Yes' : f.default ? 'No' : '';
	if (f.type === 'date') return dayText(stored);
	if (f.type === 'select') return f.options!.find((o) => o.value === stored)?.label ?? stored;
	return stored;
}

/** One field as a page draws it (built on the server; the browser never sees a plugin object). */
export interface FieldView {
	name: string;
	label: string;
	type: RecordField['type'];
	options?: Array<{ value: string; label: string }>;
	hint?: string;
	value: string;
	shown: string;
	/** A box of several lines, and the most characters in it. */
	long?: boolean; max?: number;
	/** Only administrators change it, and this person isn't one. */
	locked: boolean;
	plugin: string;
	pluginName: string;
}

/** A field's name in a form. With the plugin in it, so two plugins can both have a `rate`. */
export const formName = (plugin: string, key: string) => `f_${plugin}__${key}`;
/** A field's label with what it is counted in, "Day rate (USD)". */
export const labelWithUnit = (f: RecordField, unit: string) => (unit ? `${f.label} (${unit})` : f.label);
/** The four kinds of record in words. */
export const KIND_WORD: Record<RecordKind, string> = { model: 'model', kit_model: 'kit model', item: 'item', borrower: 'borrower' };

/**
 * A record's fields as facts: each one that is filled in, and the names of those that aren't in one, so a record with many
 * fields doesn't say "Not set" many times. Sentences come after the short ones, each across the whole width.
 */
export function fieldFacts(fields: ReadonlyArray<{ label: string; shown: string }>): Array<{ label: string; value: string; row?: boolean }> {
	const empty = fields.filter((f) => !f.shown).map((f) => f.label), said = (f: { shown: string }) => f.shown.length > 48;
	const filled = fields.filter((f) => f.shown).map((f) => ({ label: f.label, value: f.shown, ...(said(f) ? { row: true } : {}) }));
	return [...filled.filter((f) => !f.row), ...filled.filter((f) => f.row), ...(empty.length ? [{ label: 'Not filled in', value: empty.join(', '), row: true }] : [])];
}
