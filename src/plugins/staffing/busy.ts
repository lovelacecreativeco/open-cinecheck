// How busy each half hour of the week has been, pure: counts only, never who. The plugin reads the times (bookings'
// pick-ups and returns, lab visits) and hands them here as local weekday and minute.
import { CELLS, STEP, cellKey, type Need } from './schedule.ts';

/** Fewer days of a weekday than this and its averages are said to rest on little data. */
export const MIN_DAYS = 4;

/** A moment in the program's time zone: the local date (YYYY-MM-DD), its weekday 1–7 and the minute of the day. */
export interface LocalTime { date: string; weekday: number; minute: number }

export interface Busy {
	/** Average per half hour: handovers (the counter) or people present (a lab), keyed by `${weekday}:${minute}`. */
	avg: Map<string, number>;
	/** How many dates of each weekday had any activity (the averages' divisor). */
	days: Map<number, number>;
}

/** Pick-ups plus returns per weekday and half hour, averaged over the dates of that weekday that had any. */
export function handoverAverages(events: LocalTime[]): Busy {
	const sums = new Map<string, number>();
	const dates = new Map<number, Set<string>>();
	for (const e of events) {
		const cell = e.minute - (e.minute % STEP);
		const k = cellKey(e.weekday, cell);
		sums.set(k, (sums.get(k) ?? 0) + 1);
		if (!dates.has(e.weekday)) dates.set(e.weekday, new Set());
		dates.get(e.weekday)!.add(e.date);
	}
	return finish(sums, dates);
}

/** People present per half hour (a visit from `from` to `to`, local times on one date), averaged the same way. A
 *  visit counts in each half hour it overlaps. */
export function presenceAverages(visits: Array<{ from: LocalTime; toMinute: number }>): Busy {
	const sums = new Map<string, number>();
	const dates = new Map<number, Set<string>>();
	for (const v of visits) {
		const { weekday, date, minute } = v.from;
		if (!dates.has(weekday)) dates.set(weekday, new Set());
		dates.get(weekday)!.add(date);
		for (let m = minute - (minute % STEP); m < v.toMinute; m += STEP) {
			const k = cellKey(weekday, m);
			sums.set(k, (sums.get(k) ?? 0) + 1);
		}
	}
	return finish(sums, dates);
}

function finish(sums: Map<string, number>, dates: Map<number, Set<string>>): Busy {
	const days = new Map([...dates].map(([wd, set]) => [wd, set.size]));
	const avg = new Map<string, number>();
	for (const [k, n] of sums) avg.set(k, n / (days.get(Number(k.split(':')[0])) ?? 1));
	return { avg, days };
}

/** The handovers in the clock hour a half hour sits in (both of its halves), the rate staff feel. */
export function hourly(b: Busy, weekday: number, minute: number): number {
	const h = minute - (minute % 60);
	return (b.avg.get(cellKey(weekday, h)) ?? 0) + (b.avg.get(cellKey(weekday, h + STEP)) ?? 0);
}

/** Whether a weekday has enough history (MIN_DAYS dates with any activity) for its averages to set needs. */
export const enoughDays = (b: Busy, weekday: number) => (b.days.get(weekday) ?? 0) >= MIN_DAYS;

/**
 * Needs from busy times. A weekday with fewer than MIN_DAYS dates of history is read as having none (one busy Monday
 * is not every Monday): the counter gets its one person in the open hours, a lab nothing. The counter: every half hour in the open hours needs at least one person, and one more for
 * each `perPerson` handovers an hour. A lab: only the half hours people were there, one person per `perPerson`
 * present, at least one. Consecutive half hours asking the same number are one need.
 */
export function needsFromBusy(place: string, kind: 'counter' | 'lab', b: Busy, days: number[], open: { from: number; until: number }, perPerson: number): Need[] {
	const out: Need[] = [];
	const per = Math.max(1, perPerson);
	for (const wd of days) {
		const known = enoughDays(b, wd);
		for (const m of CELLS) {
			if (m < open.from || m >= open.until) continue;
			const lab = known ? (b.avg.get(cellKey(wd, m)) ?? 0) : 0;
			const people = kind === 'counter' ? Math.max(1, Math.ceil((known ? hourly(b, wd, m) : 0) / per)) : lab > 0 ? Math.max(1, Math.ceil(lab / per)) : 0;
			if (!people) continue;
			const last = out[out.length - 1];
			if (last && last.weekday === wd && last.end === m && last.people === people) last.end += STEP;
			else out.push({ place, weekday: wd, start: m, end: m + STEP, people });
		}
	}
	return out;
}
