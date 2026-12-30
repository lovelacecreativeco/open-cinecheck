// Wall-clock times in the program's zone: what somebody typed ("2026-12-05T15:00") as the instant it names. Pure; the core
// and the plugins (through src/plugins/kit.ts) read times the same way.
/** A moment as the clock on the wall shows it. */
export function parts(d: Date, tz: string) {
	const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
	const o: Record<string, number> = {};
	for (const p of f.formatToParts(d)) if (p.type !== 'literal') o[p.type] = Number(p.value);
	return { y: o.year, mo: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
}
const offsetAt = (t: number, tz: string) => {
	const p = parts(new Date(t), tz);
	return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
};
/** The instant a wall-clock time names in a zone. */
export function wall(y: number, mo: number, d: number, h: number, mi: number, tz: string): Date {
	const guess = Date.UTC(y, mo - 1, d, h, mi);
	let t = guess - offsetAt(guess, tz);
	const again = guess - offsetAt(t, tz);
	if (again !== t) {
		// A time the clocks skip (2:30 the night they go forward) is moved forward, never back: a due time is
		// never earlier than what was typed.
		const p = parts(new Date(again), tz);
		t = p.h === h && p.mi === mi ? again : Math.max(t, again);
	}
	return new Date(t);
}
/** Days in a month (February 2027 has 28): a date like Feb 31 is refused, never rolled into March. */
const daysIn = (y: number, mo: number) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
/** A datetime-local value ("2026-12-05T15:00") read in the zone, or null. */
export function parseWall(v: string | null | undefined, tz: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(v ?? '').trim());
	if (!m) return null;
	const [y, mo, d, h, mi] = m.slice(1).map(Number);
	if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo) || h > 23 || mi > 59) return null;
	return wall(y, mo, d, h, mi, tz);
}
/** A date value ("2026-12-05") as the start of that day in the zone, or null. */
export function parseDay(v: string | null | undefined, tz: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? '').trim());
	if (!m) return null;
	const [y, mo, d] = m.slice(1).map(Number);
	if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
	return wall(y, mo, d, 0, 0, tz);
}
const pad = (n: number) => String(n).padStart(2, '0');
/** The value a datetime-local box shows for an instant, in the zone. */
export const toWall = (d: Date, tz: string) => {
	const p = parts(d, tz);
	return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
};
/** Is this a day of the calendar, written 2027-01-01? */
export const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
/** The day an instant falls on, in the zone (YYYY-MM-DD). */
export const toDay = (d: Date, tz: string) => toWall(d, tz).slice(0, 10);
