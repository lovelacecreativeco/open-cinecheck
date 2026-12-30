// What a step's boxes are filled with: words, with {{…}} where something from the trigger or an earlier step goes in
// ("Hi {{trigger.booking.borrower.name}}"). And the conditions that choose a way. Pure: nothing here reads or changes
// anything, and nothing is ever run as code.
import { parseDay, parseWall } from '../../lib/wall.ts';

/** Everything a run knows so far: the trigger, what each step gave, and the values it set. */
export type Data = Record<string, unknown>;

/** How a value is written, for `{{path | how}}`. */
export interface Format { zone: string; currency: string }

const HOLE = /\{\{([^{}]{1,300})\}\}/g;
const PATH = /^[A-Za-z_][\w]*(?:\.[\w]+)*$/;
/** What can stand after the bar, and what it does. */
export const WAYS: Array<{ key: string; label: string }> = [
	{ key: 'date', label: 'as a date and time' },
	{ key: 'day', label: 'as a day' },
	{ key: 'time', label: 'as a time of day' },
	{ key: 'money', label: 'as money (it is in cents)' },
	{ key: 'count', label: 'how many there are' },
	{ key: 'names', label: 'the names, with commas' },
	{ key: 'lines', label: 'the names, a line each' },
	{ key: 'upper', label: 'in capitals' },
	{ key: 'or', label: 'or these words when it is empty' }
];

/** One `{{…}}`, taken apart: where it looks, and how it is written. */
export interface Hole { path: string; way: string | null; words: string; raw: string }

/**
 * The holes in a box's words.
 * @param text What was typed.
 * @returns Each one, in order. One that can't be read has an empty `path`.
 */
export function holesIn(text: string): Hole[] {
	return [...text.matchAll(HOLE)].map((m) => {
		const [path, ...rest] = m[1].split('|').map((x) => x.trim());
		const way = rest.join('|'), or = /^or\s*:?\s*(.*)$/s.exec(way);
		const key = or ? 'or' : way || null;
		return { path: PATH.test(path) && (key === null || WAYS.some((w) => w.key === key)) ? path : '', way: key, words: or?.[1] ?? '', raw: m[0] };
	});
}

/**
 * What stands at a path. Only what the data itself holds: nothing inherited, no functions.
 * @param data What the run knows.
 * @param path Like `trigger.booking.borrower.name`, `s2.data.0.code`, or `s2.data.last.code` for the last of a list.
 * @returns The value; undefined when there is nothing there.
 */
export function at(data: unknown, path: string): unknown {
	let v = data;
	for (const k of path.split('.')) {
		if (k === 'last' && Array.isArray(v)) { v = v.at(-1); continue; }
		if (v === null || typeof v !== 'object' || !Object.hasOwn(v, k)) return undefined;
		v = (v as Record<string, unknown>)[k];
	}
	return v;
}

/** Nothing there: no value, no words, an empty list. */
export const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

const NAMES = ['name', 'title', 'label', 'model', 'number', 'code', 'id'];
/** One thing in a few words: its name, else its number or code. */
export function nameOf(v: unknown): string {
	if (v === null || v === undefined) return '';
	if (Array.isArray(v)) return v.map(nameOf).filter(Boolean).join(', ');
	if (typeof v !== 'object') return typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
	const o = v as Record<string, unknown>;
	// A booking, or a line of a day's list, is known by who has it.
	if (typeof o.borrower === 'string' && o.borrower && !o.name) { const n = o.booking_id ?? o.id; return n === undefined ? o.borrower : `${o.borrower} (#${n})`; }
	for (const k of NAMES) if (typeof o[k] === 'string' || typeof o[k] === 'number') return String(o[k]);
	return JSON.stringify(v);
}

const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
/** A moment, when a value is one (ISO 8601); else null. A day, and a time that doesn't say its zone, are the program's own
 *  (`zone`). A bare number is never one. */
export function moment(v: unknown, zone: string): Date | null {
	if (v instanceof Date) return v;
	if (typeof v !== 'string') return null;
	const own = parseDay(v, zone) ?? parseWall(v.trim().slice(0, /T\d{2}:\d{2}:\d{2}$/.test(v.trim()) ? 16 : undefined), zone);
	if (own) return own;
	if (!TIME.test(v.trim())) return null;
	const d = new Date(v.trim());
	return Number.isNaN(d.getTime()) ? null : d;
}
const said = (d: Date, zone: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...o }).format(d);

function written(v: unknown, h: Hole, f: Format): unknown {
	const t = moment(v, f.zone);
	switch (h.way) {
		case 'date': return t ? said(t, f.zone, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : nameOf(v);
		case 'day': return t ? said(t, f.zone, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : nameOf(v);
		case 'time': return t ? said(t, f.zone, { hour: 'numeric', minute: '2-digit' }) : nameOf(v);
		case 'money': return Number.isFinite(Number(v)) && !isEmpty(v) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: f.currency }).format(Number(v) / 100) : nameOf(v);
		case 'count': return Array.isArray(v) ? v.length : isEmpty(v) ? 0 : 1;
		case 'names': return (Array.isArray(v) ? v : [v]).map(nameOf).filter(Boolean).join(', ');
		case 'lines': return (Array.isArray(v) ? v : [v]).map(nameOf).filter(Boolean).join('\n');
		case 'upper': return nameOf(v).toUpperCase();
		case 'or': return isEmpty(v) ? h.words : v;
		default: return v;
	}
}

/**
 * A box's words with every hole filled.
 * @param text What was typed in the box.
 * @param data What the run knows.
 * @param f The program's time zone and currency.
 * @returns A box that is one hole and nothing else keeps the value as it is (a number, a list); else words. `empty`
 * names the holes that had nothing to put in.
 */
export function fill(text: string, data: Data, f: Format): { value: unknown; empty: string[] } {
	const holes = holesIn(text), empty: string[] = [];
	const get = (h: Hole) => {
		const v = h.path ? at(data, h.path) : undefined;
		if (isEmpty(v) && h.way !== 'or' && h.way !== 'count') empty.push(h.path || h.raw);
		return written(v, h, f);
	};
	if (holes.length === 1 && holes[0].raw === text.trim()) return { value: get(holes[0]) ?? '', empty };
	let i = 0;
	return { value: text.replace(HOLE, () => nameOf(get(holes[i++]))), empty };
}

// ---------- conditions ----------

/** One condition: a box, how to compare it, and what with. */
export interface Cond { left: string; op: string; right?: string }
/** Several: all of them have to hold, or any one. */
export interface Conds { join: 'all' | 'any'; list: Cond[] }

/** The ways to compare, with their words. `bare` ones need nothing on the right. */
export const COMPARE: Array<{ key: string; label: string; bare?: true }> = [
	{ key: 'is', label: 'is' },
	{ key: 'is_not', label: 'is not' },
	{ key: 'has', label: 'contains' },
	{ key: 'has_not', label: 'doesn’t contain' },
	{ key: 'starts', label: 'starts with' },
	{ key: 'one_of', label: 'is one of (with commas)' },
	{ key: 'more', label: 'is more than, or after' },
	{ key: 'least', label: 'is at least' },
	{ key: 'less', label: 'is less than, or before' },
	{ key: 'most', label: 'is at most' },
	{ key: 'full', label: 'has something in it', bare: true },
	{ key: 'empty', label: 'is empty', bare: true },
	{ key: 'yes', label: 'is yes', bare: true },
	{ key: 'no', label: 'is no', bare: true }
];

const words = (v: unknown) => nameOf(v).trim().toLowerCase();
/** A number, or words that say one. “007” is a code, not seven: a label or a postcode never matches another by its value. */
const number = (v: unknown): number | null => (typeof v === 'number' ? v : typeof v === 'string' && /^\s*-?(?:0|[1-9]\d*)(?:\.\d+)?\s*$/.test(v) ? Number(v) : null);
/** Below zero when `a` comes first; null when the two can't be compared (words and a number). */
export function order(a: unknown, b: unknown, zone: string): number | null {
	const [x, y] = [number(a), number(b)];
	if (x !== null && y !== null) return x - y;
	const [s, t] = [moment(a, zone), moment(b, zone)];
	if (s && t) return s.getTime() - t.getTime();
	if (x !== null || y !== null || s || t || isEmpty(a) || isEmpty(b)) return null;
	return words(a).localeCompare(words(b));
}
const truthy = (v: unknown) => v === true || v === 1 || ['yes', 'true', '1', 'on'].includes(words(v));
const same = (a: unknown, b: unknown, zone: string) => { const n = order(a, b, zone); return n !== null ? n === 0 : words(a) === words(b); };

/**
 * Does one condition hold?
 * @param c Its two sides, filled already.
 * @param zone The program's, for a day or a time that doesn't say its own.
 */
export function holds(c: { left: unknown; op: string; right: unknown }, zone: string): boolean {
	const n = () => order(c.left, c.right, zone);
	switch (c.op) {
		case 'is': return same(c.left, c.right, zone);
		case 'is_not': return !same(c.left, c.right, zone);
		case 'has': return Array.isArray(c.left) ? c.left.some((x) => same(x, c.right, zone)) : !isEmpty(c.right) && words(c.left).includes(words(c.right));
		case 'has_not': return !holds({ ...c, op: 'has' }, zone);
		case 'starts': return !isEmpty(c.right) && words(c.left).startsWith(words(c.right));
		case 'one_of': return (Array.isArray(c.right) ? c.right : String(c.right ?? '').split(',')).some((x) => !isEmpty(x) && same(c.left, typeof x === 'string' ? x.trim() : x, zone));
		case 'more': return (n() ?? 0) > 0;
		case 'least': return n() !== null && n()! >= 0;
		case 'less': return (n() ?? 0) < 0;
		case 'most': return n() !== null && n()! <= 0;
		case 'full': return !isEmpty(c.left);
		case 'empty': return isEmpty(c.left);
		case 'yes': return truthy(c.left);
		case 'no': return !truthy(c.left);
		default: return false;
	}
}

/** What stands there, or what would have: “Email (empty)”. */
const nameOr = (v: unknown, asked: string) => {
	const word = /\{\{\s*([^}|]*?)\s*(?:\|[^}]*)?\}\}/.exec(asked)?.[1].split('.').at(-1)?.replace(/_/g, ' ');
	return nameOf(v) || (word ? `${word[0].toUpperCase()}${word.slice(1)} (empty)` : 'nothing');
};

/**
 * Do these conditions hold? With none, yes.
 * @param cs The conditions.
 * @param data What the run knows.
 * @param f The program's time zone and currency.
 * @returns `why` says each one in words with what stood there, for the run's page.
 */
export function check(cs: Conds | undefined, data: Data, f: Format): { ok: boolean; why: string[] } {
	const each = (cs?.list ?? []).map((c) => {
		const left = fill(c.left, data, f).value, right = fill(c.right ?? '', data, f).value, how = COMPARE.find((x) => x.key === c.op);
		const ok = holds({ left, op: c.op, right }, f.zone);
		return { ok, why: `${nameOr(left, c.left)} ${how?.label ?? c.op}${how?.bare ? '' : ` ${nameOr(right, c.right ?? '')}`}: ${ok ? 'yes' : 'no'}` };
	});
	return { ok: !each.length || (cs!.join === 'any' ? each.some((x) => x.ok) : each.every((x) => x.ok)), why: each.map((x) => x.why) };
}
