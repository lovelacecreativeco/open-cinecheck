// The days a report counts, and the days it is held against: for Insights, Dashboards and any plugin with figures of its
// own. Pure, tested in tests/unit/report-days.test.ts.
import { dayAt, parseDay, toDay, toWall } from './kit.ts';

/** How many days back a preset counts. */
export const DAYS = [7, 30, 90, 365];
/** The days counted at most: ten years. A longer question is a typing mistake. */
export const MOST_DAYS = 3660;

/** Days with a name, as another plugin gives them ("Fall 2026"): the first and last day, both counted. */
export interface Named { name?: string; from: string; to: string }
/** What a report is asked for: the last so many days, or a first and last day. `was`: what to hold it against (the
 *  term before), instead of the same number of days just before. */
export interface Asked { days?: unknown; from?: unknown; to?: unknown; was?: unknown }
/** The days counted, `from` counted and `to` not, and the days before to hold them against. */
export interface Period {
	from: Date; to: Date;
	/** They run up to now, so today counts as far as it has got. */
	open: boolean;
	/** How many days have begun, today with them. 0: the first one is still ahead. */
	days: number;
	/** The same stretch before, and what to call it ("the 30 days before"). Null: nothing has begun. */
	before: { from: Date; to: Date; words: string } | null;
}

const isDay = (v: unknown): v is string =>
	typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().startsWith(v);
/** Days from one day to another, both counted. */
export const daysIn = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;

/**
 * A first and last day as somebody typed them.
 * @param from The first day, `2026-08-24`.
 * @param to The last day.
 * @returns The two days, or what is wrong with them.
 */
export function readDates(from: string, to: string): { ok: true; from: string; to: string } | { ok: false; message: string } {
	if (!isDay(from) || !isDay(to)) return { ok: false, message: 'Choose a first and a last day.' };
	if (to < from) return { ok: false, message: 'The last day is before the first day.' };
	if (daysIn(from, to) > MOST_DAYS) return { ok: false, message: 'Count ten years at most.' };
	return { ok: true, from, to };
}

/**
 * The days a report counts, and the days it is held against. Days that aren’t over are held against the same number of
 * days, up to the same time of day: half a term beside a whole one always looks like a drop.
 * @param a What was asked for; anything unreadable is the last 30 days.
 * @param now The time now.
 * @param zone The program’s time zone.
 * @returns The days.
 */
export function periodOf(a: Asked, now: Date, zone: string): Period {
	const typed = readDates(String(a.from ?? ''), String(a.to ?? ''));
	const [h, mi] = toWall(now, zone).slice(11).split(':').map(Number);
	// The same time of day, that many days away.
	const shift = (n: number) => new Date(dayAt(now, n, h, mi, zone).getTime() + (now.getTime() % 60_000));
	if (!typed.ok) {
		const d = DAYS.includes(Number(a.days)) ? Number(a.days) : 30;
		return { from: dayAt(now, -(d - 1), 0, 0, zone), to: now, open: true, days: d, before: { from: dayAt(now, -(2 * d - 1), 0, 0, zone), to: shift(-d), words: `the ${d} days before` } };
	}
	const today = toDay(now, zone), from = parseDay(typed.from, zone)!;
	if (typed.from > today) return { from, to: from, open: true, days: 0, before: null };
	const open = typed.to >= today, end = open ? now : dayAt(parseDay(typed.to, zone)!, 1, 0, 0, zone);
	const days = daysIn(typed.from, open ? today : typed.to);
	const w = (a.was && typeof a.was === 'object' ? a.was : {}) as Partial<Named>;
	const was = readDates(String(w.from ?? ''), String(w.to ?? ''));
	if (was.ok && was.to < typed.from) {
		const wf = parseDay(was.from, zone)!, all = daysIn(was.from, was.to), name = String(w.name ?? '').slice(0, 60) || 'the one before';
		if (!open || days > all) return { from, to: end, open, days, before: { from: wf, to: dayAt(wf, all, 0, 0, zone), words: name } };
		return { from, to: end, open, days, before: { from: wf, to: dayAt(wf, days - 1, h, mi, zone), words: days === 1 ? `the first day of ${name}` : `the first ${days} days of ${name}` } };
	}
	const start = dayAt(from, -days, 0, 0, zone);
	return { from, to: end, open, days, before: { from: start, to: open ? shift(-days) : from, words: days === 1 ? 'the day before' : `the ${days} days before` } };
}

/**
 * A number held against the one before, in words.
 * @param now The number for these days.
 * @param was The number for the days before.
 * @param words What to call those (“the 30 days before”).
 * @returns “12 more than the 30 days before (200)”.
 */
export function against(now: number, was: number, words: string): string {
	const by = Math.round(Math.abs(now - was) * 10) / 10;
	const n = (x: number) => x.toLocaleString('en-US');
	return by ? `${n(by)} ${now > was ? 'more' : 'fewer'} than ${words} (${n(was)})` : `The same as ${words}`;
}
