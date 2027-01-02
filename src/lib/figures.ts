// The reports' arithmetic (opencinecheck.com/docs/plugins/dashboards): days gathered into weeks, months and quarters, totals, shares, the days before
// to hold them against, and how a figure is written. Pure, so the page, the API, a file and an alert say the same number.
// Tested in tests/unit/figures.test.ts.
import type { Figure, FigureRow } from './plugin-api.ts';
import { formatMoney } from './money.ts';

/** What a chart and its table count in. */
export const EVERY = { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter', year: 'Year' } as const;
/** One of them. */
export type Every = keyof typeof EVERY;
/** What the days are held against. */
export const WAS = { before: 'The days before', year: 'The same days last year', none: 'Nothing' } as const;
/** One of them. */
export type Was = keyof typeof WAS;
/** The stretches with a name, for the page's list; days typed by hand stand beside them. */
export const SPANS = {
	'1': 'Today', '7': 'Last 7 days', '30': 'Last 30 days', '90': 'Last 90 days', '365': 'Last 365 days',
	this_month: 'This month', last_month: 'Last month', this_quarter: 'This quarter', last_quarter: 'Last quarter', this_year: 'This year', last_year: 'Last year'
} as const;
/** One of them. */
export type Span = keyof typeof SPANS;

const at = (day: string) => new Date(`${day}T12:00:00Z`);
const text = (d: Date) => d.toISOString().slice(0, 10);
/** A day so many days later (or, below zero, earlier). */
export const addDays = (day: string, n: number) => text(new Date(at(day).getTime() + n * 864e5));
/** How many days from one to another, both counted. */
export const dayCount = (from: string, to: string) => Math.round((at(to).getTime() - at(from).getTime()) / 864e5) + 1;
/** The same day so many months away; the 31st of a shorter month is its last day. */
export function addMonths(day: string, n: number): string {
	const [y, m, d] = day.split('-').map(Number), first = new Date(Date.UTC(y, m - 1 + n, 1, 12)), last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0, 12)).getUTCDate();
	return text(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last), 12)));
}

/**
 * The first day of the stretch a day is in. Weeks begin on Monday.
 * @param day The day, `2026-12-26`.
 * @param every Which stretch.
 */
export function startOf(day: string, every: Every): string {
	const [y, m] = day.split('-').map(Number), two = (n: number) => String(n).padStart(2, '0');
	if (every === 'day') return day;
	if (every === 'week') return addDays(day, -((at(day).getUTCDay() + 6) % 7));
	if (every === 'month') return `${y}-${two(m)}-01`;
	if (every === 'quarter') return `${y}-${two(Math.floor((m - 1) / 3) * 3 + 1)}-01`;
	return `${y}-01-01`;
}
const nextOf = (start: string, every: Every) => (every === 'day' ? addDays(start, 1) : every === 'week' ? addDays(start, 7) : addMonths(start, every === 'month' ? 1 : every === 'quarter' ? 3 : 12));

/**
 * The first and last day of a stretch with a name.
 * @param span Its key.
 * @param today The day it is.
 * @returns Both days. One that isn’t over ends today.
 */
export function spanDays(span: Span, today: string): { from: string; to: string } {
	if (/^\d+$/.test(span)) return { from: addDays(today, 1 - Number(span)), to: today };
	const every = span.split('_')[1] as 'month' | 'quarter' | 'year', start = startOf(today, every);
	return span.startsWith('this') ? { from: start, to: today } : { from: startOf(addDays(start, -1), every), to: addDays(start, -1) };
}

/** Days up to a month, weeks up to half a year, months up to three years, then quarters. */
export const usualEvery = (from: string, to: string): Every => { const n = dayCount(from, to); return n <= 31 ? 'day' : n <= 190 ? 'week' : n <= 1100 ? 'month' : 'quarter'; };

/** One stretch of a chart: its first and last day counted (cut where the dates begin and end), and its names. */
export interface Bucket { from: string; to: string; label: string; say: string }
/**
 * The stretches from one day to another.
 * @param from The first day.
 * @param to The last day.
 * @param every What each one is.
 * @returns Them in order, 400 at most: a longer question is counted in bigger ones by the caller.
 */
export function buckets(from: string, to: string, every: Every): Bucket[] {
	const out: Bucket[] = [], many = from.slice(0, 4) !== to.slice(0, 4);
	const write = (d: string, o: Intl.DateTimeFormatOptions) => at(d).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
	for (let s = startOf(from, every); s <= to && out.length < 400; s = nextOf(s, every)) {
		const a = s < from ? from : s, end = addDays(nextOf(s, every), -1), b = end > to ? to : end;
		const [y, m] = s.split('-').map(Number), q = `Q${Math.floor((m - 1) / 3) + 1}`;
		const label = every === 'year'
			? String(y)
			: every === 'quarter'
				? (many ? `${q} ’${String(y).slice(2)}` : q)
				: every === 'month' ? write(s, many ? { month: 'short', year: '2-digit' } : { month: 'short' }) : write(a, { month: 'short', day: 'numeric' });
		const whole = a === s && b === end;
		const say = every === 'day'
			? write(a, { weekday: 'long', month: 'long', day: 'numeric' })
			: whole && every === 'month'
				? write(s, { month: 'long', year: 'numeric' })
				: whole && every === 'quarter'
					? `${q} ${y}`
					: whole && every === 'year'
						? String(y)
						: a === b ? write(a, { month: 'long', day: 'numeric' }) : `${write(a, { month: 'short', day: 'numeric' })} to ${write(b, { month: 'short', day: 'numeric' })}`;
		out.push({ from: a, to: b, label, say });
	}
	return out;
}

/** A row with its day in the program's own time. */
export type DayRow = FigureRow & { day: string | null };
/** Writes times as days in one time zone, quickly: a figure can have tens of thousands of rows. */
export function dayIn(zone: string): (at: string) => string {
	const f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }), had = new Map<string, string>();
	return (v) => {
		if (v.length === 10) return v;
		// Every zone is a whole number of quarter hours from UTC, so times in the same quarter hour fall on the same day.
		const k = `${v.slice(0, 14)}${Math.floor(Number(v.slice(14, 16)) / 15)}`;
		let d = had.get(k);
		if (!d) had.set(k, (d = f.format(new Date(v))));
		return d;
	};
}

/** What the arithmetic needs to know of a figure: what it is in, and whether it is a share or an average. */
export type Kind = Pick<Figure, 'unit' | 'average'>;
const isShare = (f: Kind) => !!f.average || f.unit === 'percent';
/**
 * What rows come to: a sum, or, when they say what they are a part of, that share or average.
 * @param rows The figure's rows.
 * @param f The figure; a percent is of a hundred.
 * @returns The number, or null for a share of nothing: “0% late” would be untrue when nothing came back.
 */
export function total(rows: Array<Pick<FigureRow, 'value' | 'of'>>, f: Kind): number | null {
	let v = 0, of = 0;
	for (const r of rows) { v += r.value; of += r.of ?? 1; }
	if (!isShare(f)) return v;
	return of ? (v / of) * (f.unit === 'percent' ? 100 : 1) : null;
}

/** The figure for each stretch, in order. */
export function series(rows: DayRow[], over: Bucket[], f: Kind): Array<number | null> {
	const held: DayRow[][] = over.map(() => []);
	for (const r of rows) {
		if (r.day === null) continue;
		let lo = 0, hi = over.length - 1;
		while (lo <= hi) { const mid = (lo + hi) >> 1; if (r.day < over[mid].from) hi = mid - 1; else if (r.day > over[mid].to) lo = mid + 1; else { held[mid].push(r); break; } }
	}
	return held.map((x) => total(x, f));
}

/** What one name in a list has. `key` is null for what has none (“No category”). */
export interface Part { key: string | null; value: number | null; share: number | null; was: number | null }
/**
 * A figure by who or what it belongs to, the most first.
 * @param rows These days’ rows, each with its `in`.
 * @param before The rows of the days it is held against, or null.
 * @param by Which of `in` to go by.
 * @param f The figure.
 * @returns Everything there is. `share` is the part of the whole, for a sum only.
 */
export function split(rows: DayRow[], before: DayRow[] | null, by: string, f: Kind): Part[] {
	const gather = (list: DayRow[]) => {
		const m = new Map<string | null, DayRow[]>();
		for (const r of list) { const k = r.in?.[by], key = k === undefined || k === null || k === '' ? null : String(k); const had = m.get(key); if (had) had.push(r); else m.set(key, [r]); }
		return m;
	};
	const now = gather(rows), was = before ? gather(before) : null, summed = !isShare(f), all = rows.reduce((t, r) => t + r.value, 0);
	return [...now].map(([key, list]) => {
		const value = total(list, f);
		return { key, value, share: summed && all > 0 && value !== null && value >= 0 ? value / all : null, was: was ? total(was.get(key) ?? [], f) : null };
	})
		.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || Number(a.key === null) - Number(b.key === null) || String(a.key).localeCompare(String(b.key), 'en', { numeric: true }));
}

/**
 * How much a figure changed, as a share of what it was.
 * @returns 0.12 for twelve percent more; null when there was nothing to hold it against.
 */
export const changed = (now: number | null, was: number | null) => (now === null || was === null || was === 0 ? null : (now - was) / Math.abs(was));
/** Whether a change is good news: up for income, down for late returns. Null when it is neither. */
export const isGood = (f: Pick<Figure, 'good'>, by: number | null) => (!f.good || !by ? null : (by > 0) === (f.good === 'up'));

/**
 * A figure as it is written everywhere.
 * @param v The number; null is “None”.
 * @param f The figure: what it is in. Money is in cents.
 * @param currency For money.
 * @param short Leave the cents off a whole amount and shorten a large one, for a chart’s side.
 * @returns The words: “$1,240.50”, “12 days”.
 */
export function written(v: number | null, f: Kind, currency: string, short = false): string {
	const unit = f.unit;
	if (v === null) return 'None';
	const n = (x: number, d: number) => x.toLocaleString('en-US', { maximumFractionDigits: d });
	if (unit === 'money') return short
		? new Intl.NumberFormat('en-US', {
			style: 'currency', currency, notation: Math.abs(v) >= 1e6 ? 'compact' : 'standard',
			maximumFractionDigits: Math.abs(v) >= 1e6 ? 1 : Math.abs(v) < 1e4 && v % 100 ? 2 : 0
		}).format(v / 100)
		: formatMoney(Math.round(v), currency);
	if (unit === 'percent') return `${n(v, 1)}%`;
	if (unit === 'hours') return `${n(v, 1)} h`;
	if (unit === 'days') return `${n(v, 1)} ${n(v, 1) === '1' ? 'day' : 'days'}`;
	return n(v, f.average ? 1 : 0);
}
/** A change as it is written: “12%”, “more than ten times”. */
export const changeWords = (by: number) => (Math.abs(by) >= 10 ? 'over 10 times' : `${Math.abs(by * 100).toLocaleString('en-US', { maximumFractionDigits: Math.abs(by) < 0.1 ? 1 : 0 })}%`);
