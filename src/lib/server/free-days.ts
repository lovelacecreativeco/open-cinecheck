// "Is it free next week?": how many of a model or kit model are free on each day, and which bookings hold the rest. It asks
// the same question a booking is checked with (freeBetween), so the days and the booking never disagree.
import { dayAt, parseLocal, startOfDay, toLocalInput } from '../format.ts';
import { capacityOf, freeBetween, holdersBetween, type Holder, type Target } from './custody.ts';
import type { Store } from './db.ts';

/** How many days the pages show at once, and how far ahead they go. */
export const DAYS_SHOWN = 14, DAYS_AHEAD = 370;
/** A day and the fewest free at any time in it. */
export interface FreeDay { date: string; free: number }

/**
 * The fewest free on each day.
 * @param t The model, option or kit model.
 * @param from Any time on the first day. Home counts from now on.
 * @param days How many days.
 * @returns A day each, in order. Dates are in the program's zone.
 */
export async function freeDays(t: Target, from: Date, days: number, s?: Store, now = new Date()): Promise<FreeDay[]> {
	const first = startOfDay(from), n = Math.min(Math.max(1, Math.floor(days)), 62);
	const free = await freeBetween(t, first, dayAt(first, n, 0), { now }, s);
	const out: FreeDay[] = [];
	for (let i = 0; i < n; i++) {
		const start = dayAt(first, i, 0), end = dayAt(first, i + 1, 0);
		out.push({ date: toLocalInput(start).slice(0, 10), free: await free(start < now && now < end ? now : start, end) });
	}
	return out;
}

/** What the "Free" card of a gear page shows. */
export interface FreeView {
	from: string; days: FreeDay[]; holders: Holder[]; more: number; earlier: string | null; later: string | null; option: number | null;
	of: number
}

/**
 * The card's two weeks, from the day in the address.
 * @param t The model or kit model.
 * @param url The page's address: `?free` is the first day, `?free_option` one option of the model.
 * @param options The model's options, so only one of them can be asked for.
 * @returns The days, who holds it in them (the first ten bookings, and how many more), and the weeks beside them.
 */
export async function freeView(t: Target, url: URL, options: number[] = [], s?: Store, now = new Date()): Promise<FreeView> {
	const today = startOfDay(now), last = dayAt(today, DAYS_AHEAD, 0);
	const said = url.searchParams.get('free') ?? '';
	const asked = (/^\d{4}-\d\d-\d\d$/.test(said) && parseLocal(`${said}T00:00`)) || today;
	const from = asked < today ? today : asked > last ? last : asked;
	const want = Number(url.searchParams.get('free_option')), option = options.includes(want) ? want : null;
	const target: Target = 'modelId' in t && option !== null ? { modelId: t.modelId, optionId: option } : t;
	const day = (d: Date) => toLocalInput(d).slice(0, 10), to = dayAt(from, DAYS_SHOWN, 0);
	const holders = await holdersBetween(target, from < now ? now : from, to, s, now);
	const back = dayAt(from, -DAYS_SHOWN, 0);
	return {
		from: day(from), days: await freeDays(target, from, DAYS_SHOWN, s, now), holders: holders.slice(0, 10), more: Math.max(0, holders.length - 10), option, of: await capacityOf(target, s),
		earlier: from > today ? day(back < today ? today : back) : null, later: to <= last ? day(to) : null
	};
}
