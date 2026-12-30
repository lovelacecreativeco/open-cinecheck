// Opening hours, pure: when the place is open, why a time is refused, and the next open time. Times are wall-clock
// "HH:MM" in the program's zone; a closure is a whole day, or part of one (from–to). Weekdays are 1 Monday … 7 Sunday.
import { isNoEnd } from '../../lib/no-end.ts';
import { dayAt, toWall, wall } from '../kit.ts';

export interface Span { opens: string; closes: string }
export type Week = Partial<Record<number, Span>>;
export interface Closure { date: string; from: string | null; to: string | null; name: string }

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isHm = (v: string) => HM.test(v) || v === '24:00';

/** The wall date, weekday (1–7) and "HH:MM" of an instant in the zone. */
export function local(d: Date, zone: string): { date: string; weekday: number; hm: string } {
	const w = toWall(d, zone);
	const date = w.slice(0, 10);
	const [y, m, dd] = date.split('-').map(Number);
	const wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
	return { date, weekday: wd === 0 ? 7 : wd, hm: w.slice(11, 16) };
}

/** The open spans of a date: the week's hours with the date's closures taken out. */
export function spansOn(date: string, week: Week, closures: Closure[]): Span[] {
	const [y, m, d] = date.split('-').map(Number);
	const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
	const base = week[wd];
	if (!base) return [];
	let spans: Span[] = [{ ...base }];
	for (const c of closures.filter((x) => x.date === date)) {
		if (!c.from || !c.to) return [];
		spans = spans.flatMap((s) => {
			if (c.to! <= s.opens || c.from! >= s.closes) return [s];
			const out: Span[] = [];
			if (c.from! > s.opens) out.push({ opens: s.opens, closes: c.from! });
			if (c.to! < s.closes) out.push({ opens: c.to!, closes: s.closes });
			return out;
		});
	}
	return spans;
}

/** Open at that instant: inside a span, the closing minute included (a return at closing time is fine). */
export function openAt(d: Date, zone: string, week: Week, closures: Closure[]): boolean {
	const l = local(d, zone);
	return spansOn(l.date, week, closures).some((s) => l.hm >= s.opens && l.hm <= s.closes);
}

export const clock = (hm: string) => {
	const [h, m] = hm.split(':').map(Number);
	const hh = h % 12 || 12;
	return `${hh}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 || h === 24 ? 'am' : 'pm'}`.replace('12 am', h === 24 ? 'midnight' : '12 am');
};
export const spanWords = (s: Span[]) => (s.length ? s.map((x) => `${clock(x.opens)} to ${clock(x.closes)}`).join(' and ') : 'closed');

/** Why staff can't hand gear over or take it back then, in words, or null. */
export function timeProblem(what: 'pick-up' | 'return', d: Date, zone: string, week: Week, closures: Closure[]): string | null {
	if (isNoEnd(d) || openAt(d, zone, week, closures)) return null;
	const l = local(d, zone);
	const closed = closures.find((c) => c.date === l.date && (!c.from || (l.hm >= c.from && l.hm < (c.to ?? '24:00'))));
	const spans = spansOn(l.date, week, closures);
	const dayName = WEEKDAYS[l.weekday - 1];
	if (closed) return `The ${what} is when we’re closed${closed.name ? ` (${closed.name})` : ''}. ${spans.length ? `That day it is open ${spanWords(spans)}.` : 'It is closed all that day.'}`;
	return spans.length ? `The ${what} is outside opening hours. On ${dayName}s it is open ${spanWords(spans)}.` : `We’re closed on ${dayName}s, so the ${what} can’t be then.`;
}

/** The first moment the room is open at or after `d`, within `days`; null when it never opens in that time. */
export function nextOpen(d: Date, zone: string, week: Week, closures: Closure[], days = 60): Date | null {
	const start = local(d, zone);
	for (let i = 0; i <= days; i++) {
		const day = i === 0 ? d : dayAt(d, i, 0, 0, zone);
		const l = local(day, zone);
		for (const s of spansOn(l.date, week, closures)) {
			if (i === 0 && start.hm > s.closes) continue;
			const [y, m, dd] = l.date.split('-').map(Number);
			const [h, mi] = (i === 0 && start.hm > s.opens ? start.hm : s.opens).split(':').map(Number);
			return wall(y, m, dd, h, mi, zone);
		}
	}
	return null;
}

/**
 * Until when somebody could have come for gear: time counts only from when the room was open.
 * @param pickup When it was to be picked up.
 * @param grace How long after that they may still come, in milliseconds.
 * @param toClosing Never before closing time on that day.
 * @returns The moment, or null when the room doesn't open again in the next 60 days.
 */
export function collectBy(pickup: Date, grace: number, toClosing: boolean, zone: string, week: Week, closures: Closure[]): Date | null {
	const l = local(pickup, zone);
	const open = spansOn(l.date, week, closures).some((s) => l.hm >= s.opens && l.hm < s.closes);
	// At the closing minute there is nobody left to hand it over: the next time it opens counts.
	const from = open ? pickup : nextOpen(new Date(pickup.getTime() + 60_000), zone, week, closures);
	if (!from) return null;
	const by = new Date(from.getTime() + grace);
	if (!toClosing) return by;
	const day = local(from, zone).date, last = spansOn(day, week, closures).at(-1)!.closes;
	const [y, m, d] = day.split('-').map(Number), [h, mi] = last.split(':').map(Number);
	const closing = wall(y, m, d, h, mi, zone);
	return closing > by ? closing : by;
}

/** A pick-up on a day the room is shut all day: the next day it is open at that time of day; null when there is none, or
 *  when the day itself is open. */
export function nextPickup(d: Date, zone: string, week: Week, closures: Closure[], days = 60): Date | null {
	const l = local(d, zone);
	if (spansOn(l.date, week, closures).length) return null;
	const [h, mi] = l.hm.split(':').map(Number);
	for (let i = 1; i <= days; i++) {
		const next = dayAt(d, i, h, mi, zone);
		if (openAt(next, zone, week, closures)) return next;
	}
	return null;
}

/** A return due on a day the room is shut all day moves to the next open day's closing time; null when it needn't. */
export function movedReturn(ret: Date, zone: string, week: Week, closures: Closure[], days = 60): Date | null {
	const l = local(ret, zone);
	if (spansOn(l.date, week, closures).length) return null;
	for (let i = 1; i <= days; i++) {
		const day = dayAt(ret, i, 12, 0, zone);
		const spans = spansOn(local(day, zone).date, week, closures);
		if (spans.length) {
			const [y, m, dd] = local(day, zone).date.split('-').map(Number);
			const [h, mi] = spans[spans.length - 1].closes.split(':').map(Number);
			return h === 24 ? wall(y, m, dd, 23, 59, zone) : wall(y, m, dd, h, mi, zone);
		}
	}
	return null;
}

/** Read the weekly hours form: `open_<d>` = yes with `opens_<d>`/`closes_<d>` per weekday. */
export function readWeek(form: FormData): { ok: true; week: Week } | { ok: false; errors: Record<string, string> } {
	const week: Week = {};
	const errors: Record<string, string> = {};
	for (let d = 1; d <= 7; d++) {
		if (form.get(`open_${d}`) !== 'yes') continue;
		const opens = String(form.get(`opens_${d}`) ?? '');
		const closes = String(form.get(`closes_${d}`) ?? '');
		if (!isHm(opens) || !isHm(closes)) errors[`opens_${d}`] = `Give ${WEEKDAYS[d - 1]}’s opening and closing times.`;
		else if (closes <= opens) errors[`closes_${d}`] = `${WEEKDAYS[d - 1]} closes before it opens.`;
		else week[d] = { opens, closes };
	}
	return Object.keys(errors).length ? { ok: false, errors } : { ok: true, week };
}
