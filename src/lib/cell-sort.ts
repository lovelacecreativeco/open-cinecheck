// What a table's cells are sorted by, worked out from what they say: a plugin sends words, and "$1,200.00", "3 of 10",
// "2 h 15 min" and "Fri, Jan 1, 6 PM" still sort as an amount, a count, a length of time and a day. A plugin that knows
// better says `sort` on the cell. Pure: the clock is handed in.
import { calendarDays, dayAt } from './format.ts';
import type { Cell } from './plugin-api.ts';
import type { SortValue } from './list.ts';

/** A cell's words, without the quieter line under them. */
export const cellWords = (c: Cell | undefined): string => (c === undefined || c === null ? '' : typeof c === 'object' ? c.text : String(c)).trim();
/** Says that there is nothing: last, whichever way a column is sorted. */
const NOTHING = /^(|—|–|-|none|never|no|not yet|not set|nothing|n\/a)$/i;

const UNITS: Record<string, number> = { s: 1 / 60, sec: 1 / 60, second: 1 / 60, m: 1, min: 1, minute: 1, h: 60, hr: 60, hour: 60, d: 1440, day: 1440, w: 10080, week: 10080, month: 43800, year: 525600 };
const PART = /(\d[\d,]*(?:\.\d+)?)\s*([a-z]+?)s?(?=\W|\d|$)/gi;
/** "2 h 15 min", "3 days" in minutes, or null. */
function length(t: string): number | null {
	let sum = 0, left = t.toLowerCase();
	for (const [all, n, unit] of t.toLowerCase().matchAll(PART)) {
		if (!Object.hasOwn(UNITS, unit)) return null;
		sum += Number(n.replace(/,/g, '')) * UNITS[unit];
		left = left.replace(all, '');
	}
	return left !== t.toLowerCase() && /^[\s,]*(and)?[\s,]*$/.test(left) ? sum : null;
}
/** The figure something starts with: "$1,200.00", "-3", "#12", "12%", "3 of 10", "4 pieces". */
function figure(t: string): number | null {
	const m = /^(?:about |up to |~)?([(−-])?\s*(?:[A-Z]{2,3}\s?)?[$€£¥₹#]?\s?([−-])?(\d[\d,]*(?:\.\d+)?)(?=$|[\s%)/×x])/.exec(t);
	return m ? Number(m[3].replace(/,/g, '')) * (m[1] || m[2] ? -1 : 1) : null;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DATE = /^(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,? )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?:, (\d{4}))?(?:,? (?:at )?(\d{1,2})(?::(\d{2}))?\s?(am|pm))?(?=$|\W)/i;
const CLOCK = /^(\d{1,2})(?::(\d{2}))?\s?(am|pm)(?=$|\W)/i;
const clock = (h: string, mi: string | undefined, half: string) => (Number(h) % 12) + (half.toLowerCase() === 'pm' ? 12 : 0) + Number(mi ?? 0) / 60;
/** The day something starts with, as a number that grows with time. Without its year it is the nearest such day, by its weekday when it has one. */
function day(t: string, now: Date): number | null {
	const near = { today: 0, tonight: 0, tomorrow: 1, yesterday: -1 }[t.toLowerCase().split(/[\s,]/)[0]];
	if (near !== undefined) {
		const c = CLOCK.exec(t.replace(/^\w+[\s,]*(at )?/, ''));
		return dayAt(now, near, 0).getTime() / 864e5 + (c ? clock(c[1], c[2], c[3]) / 24 : 0);
	}
	if (/^no end date/i.test(t)) return Number.MAX_SAFE_INTEGER;
	const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
	if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])) / 864e5;
	const m = DATE.exec(t);
	if (!m) return null;
	const at = (y: number) => new Date(Date.UTC(y, MONTHS.indexOf(m[2].toLowerCase()), Number(m[3]), 12)), y = now.getUTCFullYear();
	const years = m[4] ? [Number(m[4])] : [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5].map((n) => y + n).filter((x) => !m[1] || at(x).getUTCDay() === DAYS.indexOf(m[1].toLowerCase()));
	if (!years.length) return null;
	const best = years.map(at).sort((a, b) => Math.abs(calendarDays(now, a)) - Math.abs(calendarDays(now, b)))[0];
	return Math.floor(best.getTime() / 864e5) + (m[5] ? clock(m[5], m[6], m[7]) / 24 : 0);
}

/** A day of the week by itself, from Monday on. */
const weekday = (t: string) => { const n = /^(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/i.test(t) ? DAYS.indexOf(t.slice(0, 3).toLowerCase()) : -1; return n < 0 ? null : (n + 6) % 7; };

/** What a column holds, when every cell that says something says it that way. */
export type ColumnKind = 'figures' | 'days' | 'times' | 'lengths' | 'words';
/**
 * A column's cells as what they are sorted by.
 * @param cells The column, one cell for each row.
 * @returns What it holds, and a value for each cell: nothing for one that says there is nothing.
 */
export function sortValues(cells: readonly (Cell | undefined)[], now = new Date()): { kind: ColumnKind; values: SortValue[] } {
	const said = cells.map((c): { own?: string | number; text: string } => ({ ...(typeof c === 'object' && c !== null && c.sort !== undefined ? { own: c.sort } : {}), text: cellWords(c) }));
	if (said.some((c) => c.own !== undefined)) return { kind: said.every((c) => c.own === undefined || typeof c.own === 'number') ? 'figures' : 'words', values: said.map((c) => c.own ?? null) };
	const words = said.map((c) => c.text).filter((t) => !NOTHING.test(t));
	const ways: Array<[ColumnKind, (t: string) => number | null]> = [
		['days', (t) => day(t, now)], ['days', weekday], ['times', (t) => { const c = CLOCK.exec(t); return c ? clock(c[1], c[2], c[3]) : null; }], ['lengths', length], ['figures', figure]
	];
	for (const [kind, of] of ways) if (words.length && words.every((t) => of(t) !== null)) return { kind, values: said.map((c) => (NOTHING.test(c.text) ? null : of(c.text))) };
	return { kind: 'words', values: said.map((c) => (NOTHING.test(c.text) ? null : c.text)) };
}
