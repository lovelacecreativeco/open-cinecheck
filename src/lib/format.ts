// Dates and times as people read them, always in the program's time zone (Settings → Time zone), on the
// server and in the browser alike, so a page reads the same before and after JavaScript starts and wherever the
// browser is. The server's TZ is only the fallback until a zone is chosen.

import { isNoEnd, NO_END_WORDS } from './no-end.ts';
import { perPlace } from './per-place.ts';

const held = perPlace(() => ({ zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }));

/**
 * The time zone under the name the platform knows, or null when there is no such zone. Settings only keep one that
 * passes here.
 */
export function validZone(tz: string | null | undefined): string | null {
	if (!tz || tz.length > 64) return null;
	try {
		return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone;
	} catch {
		return null;
	}
}

/** Set the program's zone: once per request on the server (hooks), once on load in the browser (root layout). */
export function setZone(tz: string | null | undefined) {
	held.zone = validZone(tz) ?? held.zone;
}
/** The program's time zone, as set at the start of the request. */
export const currentZone = () => held.zone;

function parts(d: Date, tz = held.zone) {
	const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
	const o: Record<string, number> = {};
	for (const p of f.formatToParts(d)) if (p.type !== 'literal') o[p.type] = Number(p.value);
	return { y: o.year, mo: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
}

/** Calendar days from one instant to another in the program's zone: Monday 9 AM to Wednesday 3 PM is 2. */
export function calendarDays(a: Date, b: Date, tz = held.zone): number {
	const x = parts(a, tz);
	const y = parts(b, tz);
	return Math.round((Date.UTC(y.y, y.mo - 1, y.d) - Date.UTC(x.y, x.mo - 1, x.d)) / 86_400_000);
}

/** The zone's offset from UTC at that instant, in ms. */
function offsetAt(t: number, tz = held.zone): number {
	const p = parts(new Date(t), tz);
	return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}

/** The instant a wall-clock time names in the program's zone. */
export function fromWall(y: number, mo: number, d: number, h: number, mi: number, tz = held.zone): Date {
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

const opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };

/** "Sat, Dec 5, 3 PM": the minutes only when they aren't :00, so a date fits on one line on a phone. */
export const whenText = (iso: string | Date) => {
	if (isNoEnd(iso)) return NO_END_WORDS;
	const d = new Date(iso);
	return d.toLocaleString('en-US', parts(d).mi === 0 ? { ...opts, minute: undefined, timeZone: held.zone } : { ...opts, timeZone: held.zone });
};
/** "Sat, Dec 5, 2026, 3 PM": with its year, for a paper that is signed and read again years later. */
export const whenYearText = (iso: string | Date) => {
	if (isNoEnd(iso)) return NO_END_WORDS;
	const d = new Date(iso);
	return d.toLocaleString('en-US', { ...opts, year: 'numeric', ...(parts(d).mi === 0 ? { minute: undefined } : {}), timeZone: held.zone });
};
/** "Tue, Dec 1, 2026", with its year. */
export const dayYearText = (iso: string | Date) =>
	isNoEnd(iso) ? NO_END_WORDS : new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: held.zone });
/** "3 PM", "3:30 PM", in the program's time zone. */
export const timeText = (iso: string | Date) =>
	new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', ...(parts(new Date(iso)).mi === 0 ? {} : { minute: '2-digit' as const }), timeZone: held.zone });
/** A day in a few words, "Tue, Dec 1", in the program's time zone. */
export const dayText = (iso: string | Date) => isNoEnd(iso) ? NO_END_WORDS : new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: held.zone });

/** "due back Tue, Dec 1, 3 PM", or "no end date", for the middle of a sentence. */
export const dueBack = (iso: string | Date) => (isNoEnd(iso) ? 'no end date' : `due back ${whenText(iso)}`);
/** "Tue, Dec 1, 3 PM to Wed, Dec 2, 3 PM", or "Tue, Dec 1, 3 PM on, with no end date". */
export const spanText = (from: string | Date, to: string | Date) => (isNoEnd(to) ? `${whenText(from)} on, with no end date` : `${whenText(from)} to ${whenText(to)}`);

/** 'YYYY-MM-DDTHH:mm' from a datetime-local input, read in the program's zone. Null when it isn't one. */
export function parseLocal(v: string | null | undefined): Date | null {
	const m = v ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v) : null;
	if (!m) return null;
	const [y, mo, d, h, mi] = m.slice(1).map(Number);
	if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
	const t = fromWall(y, mo, d, h, mi);
	return Number.isNaN(t.getTime()) ? null : t;
}

/** The value a datetime-local input wants, in the program's zone. */
export function toLocalInput(d: Date): string {
	const p = parts(d);
	const z = (n: number) => String(n).padStart(2, '0');
	return `${p.y}-${z(p.mo)}-${z(p.d)}T${z(p.h)}:${z(p.mi)}`;
}

/** Midnight at the start of that day in the program's zone. */
export function startOfDay(d: Date): Date {
	const p = parts(d);
	return fromWall(p.y, p.mo, p.d, 0, 0);
}

/** That day plus n days, at h:mm in the program's zone. */
export function dayAt(d: Date, addDays: number, h: number, mi = 0): Date {
	const p = parts(d);
	const base = new Date(Date.UTC(p.y, p.mo - 1, p.d + addDays));
	return fromWall(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, mi);
}

/** Every zone the runtime knows, for the time zone select. */
export function zoneList(): string[] {
	const list = Intl.supportedValuesOf('timeZone');
	return list.includes('UTC') ? list : [...list, 'UTC'];
}

/** A booking's or an item's state as people read it. */
export const STATUS_WORDS: Record<string, string> = {
	draft: 'Draft',
	reserved: 'Reserved',
	out: 'Out',
	returned: 'Returned',
	cancelled: 'Cancelled',
	in_service: 'In service',
	maintenance: 'In maintenance',
	retired: 'Retired',
	lost: 'Lost',
	overdue: 'Overdue'
};

/**
 * The color of a state, by the names StatusBadge knows: one list, so Out is the same color wherever it stands. `quiet`
 * is plain muted words, for gear that is as it should be: only an exception gets a color.
 */
export const STATUS_TONES: Record<string, 'neutral' | 'quiet' | 'ok' | 'warn' | 'danger' | 'blue' | 'teal' | 'gold'> = {
	draft: 'neutral', reserved: 'blue', out: 'gold', overdue: 'danger', returned: 'ok', cancelled: 'neutral', waiting: 'teal', dropped: 'teal',
	in_service: 'quiet', maintenance: 'warn', retired: 'neutral', lost: 'danger', signed: 'ok', unsigned: 'warn', stale: 'warn', paper: 'ok'
};

/**
 * A number with its word: "1 item", "3 items".
 * @param many The word for more than one, when it isn't `one` with an s.
 */
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
