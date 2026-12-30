// Rental price math, pure (tested with random bookings in tests/unit/pricing.test.ts). Money is whole cents.
//
// A rental is counted in days of the program's clock from pickup (a grace period off the end first), at least one.
//   - Each full 7 blocks is a week, charged as `weekDays` days ("a week counts as 3 days"); with weekends off, never
//     more than its 5 weekdays.
//   - The blocks left over are charged as days, but never more than a week's worth.
//   - With weekends off, a left-over block whose middle falls on a Saturday or Sunday (in the program's time zone) is
//     free: Sunday night to Monday night is a Monday.
//   - At least `minDays` days are charged.
// Late: each 24 hours (after the grace period) past the return time is a late day, charged at `latePct` percent of
// the booking's day total.
import { plural as n } from '../../lib/format.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { formatMoney, parseMoney as readMoney } from '../../lib/money.ts';

export interface Rules {
	/** A full week (7 days) is charged as this many days, 1 to 7. */
	weekDays: number;
	/** Saturdays and Sundays count as days. */
	weekends: boolean;
	minDays: number;
	/** Hours off the end before another day (or a late day) counts. */
	graceHours: number;
	/** Each late day costs this percent of the booking's day total. */
	latePct: number;
	taxPct: number;
}

const DAY = 86_400_000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

export function cleanRules(r: Partial<Record<keyof Rules, unknown>>): Rules {
	return {
		weekDays: Math.round(clamp(Number(r.weekDays ?? 7), 1, 7)),
		weekends: r.weekends !== false,
		minDays: Math.round(clamp(Number(r.minDays ?? 1), 0, 365)),
		graceHours: clamp(Number(r.graceHours ?? 1), 0, 24),
		latePct: clamp(Number(r.latePct ?? 100), 0, 1000),
		taxPct: clamp(Number(r.taxPct ?? 0), 0, 50)
	};
}

function weekdayAt(t: number, tz: string): number {
	const d = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(new Date(t));
	return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(d);
}

export interface Days { blocks: number; weeks: number; days: number; freeWeekend: number }

/** How many days a rental from `pickup` to `ret` is charged. */
/** A moment as its wall-clock time in `tz`, counted as if that zone were UTC: days are counted on the program's clock,
 *  so the night the clocks go back (a 25-hour day) doesn't add one. */
function wallMs(t: Date, tz: string): number {
	const p: Record<string, number> = {};
	for (const x of new Intl.DateTimeFormat('en-US', {
		timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'
	}).formatToParts(t))
		if (x.type !== 'literal') p[x.type] = Number(x.value);
	return Date.UTC(p.year, p.month - 1, p.day, p.hour === 24 ? 0 : p.hour, p.minute, p.second) + t.getUTCMilliseconds();
}

/** Why a loan with no end date can't be priced yet. */
export const NO_DAYS = 'It has no end date, so there is no number of days to charge. Give it a return time first.';

/** The pickup a price counts from, in a query on bookings: the one that was booked, when gear was handed over early. */
export const BOOKED_PICKUP = 'coalesce(booked_pickup_at, pickup_at) AS pickup_at';

/** When the charged time starts: the booked pickup, or the first hand-over when that was later. Gear handed over early
 *  is no extra day: the price said while booking is the price charged. */
export const chargedFrom = (pickup: string, out: string | null | undefined) => new Date(out && out > pickup ? out : pickup);

export function chargedDays(pickup: Date, ret: Date, r: Rules, tz = 'UTC'): Days {
	// No end date: no number of days to charge. Papers are refused before they get here (NO_DAYS).
	if (isNoEnd(ret)) return { blocks: 0, weeks: 0, days: 0, freeWeekend: 0 };
	const ms = Math.max(0, wallMs(ret, tz) - wallMs(pickup, tz) - r.graceHours * 3_600_000);
	const blocks = Math.max(1, Math.ceil(ms / DAY));
	const weeks = Math.floor(blocks / 7);
	const rest = blocks - weeks * 7;
	let restDays = rest;
	let freeWeekend = 0;
	if (!r.weekends)
		for (let i = 0; i < rest; i++) {
			const wd = weekdayAt(pickup.getTime() + (weeks * 7 + i) * DAY + DAY / 2, tz);
			if (wd === 0 || wd === 6) {
				restDays--;
				freeWeekend++;
			}
		}
	const week = r.weekends ? r.weekDays : Math.min(r.weekDays, 5);
	const days = Math.max(r.minDays, weeks * week + Math.min(restDays, week));
	return { blocks, weeks, days, freeWeekend };
}

/** How a line says its days: "3 days" when every day booked is charged; otherwise what was booked and
 *  how it came to the charge: "9 days booked, charged as 5: 1 week (3 days) + 2 days", "3 days booked, charged as 1:
 *  1 day + 2 weekend days free", "1 day booked, charged as 2: the 2-day minimum". */
export function dayWords(d: Days, r: Rules): string {
	if (d.days === d.blocks) return n(d.days, 'day');
	const week = r.weekends ? r.weekDays : Math.min(r.weekDays, 5);
	const rest = d.blocks - d.weeks * 7;
	const restCharged = Math.min(rest - d.freeWeekend, week);
	const plain = d.weeks * week + restCharged;
	const head = `${n(d.blocks, 'day')} booked, charged as ${d.days}`;
	if (d.days > plain) return `${head}: the ${r.minDays}-day minimum`;
	const parts = [
		...(d.weeks ? [`${n(d.weeks, 'week')} (${n(d.weeks * week, 'day')})`] : []),
		...(restCharged ? [`${n(restCharged, 'day')}${rest - d.freeWeekend > week ? `, the most a part week costs` : ''}`] : []),
		...(d.freeWeekend ? [`${n(d.freeWeekend, 'weekend day')} free`] : [])
	];
	return `${head}: ${parts.join(' + ')}`;
}

/** The same in few words, said once above an invoice's lines: "4 days", "5 days booked, 4 charged (1 weekend day free)". */
export function daysCharged(d: Days, r: Rules): string {
	if (d.days === d.blocks) return n(d.days, 'day');
	const week = r.weekends ? r.weekDays : Math.min(r.weekDays, 5);
	const plain = d.weeks * week + Math.min(d.blocks - d.weeks * 7 - d.freeWeekend, week);
	const part = d.blocks - d.weeks * 7 - d.freeWeekend > week;
	const why = d.days > plain
		? [`the ${r.minDays}-day minimum`]
		: [...(d.weeks || part ? [`a week counts as ${n(week, 'day')}`] : []), ...(d.freeWeekend ? [`${n(d.freeWeekend, 'weekend day')} free`] : [])];
	return `${n(d.blocks, 'day')} booked, ${d.days} charged${why.length ? ` (${why.join(', ')})` : ''}`;
}

/** Late days: whole 24 hours past the return time, after the grace period. */
export function lateDays(due: Date, back: Date, r: Rules, tz = 'UTC'): number {
	const ms = wallMs(back, tz) - wallMs(due, tz) - r.graceHours * 3_600_000;
	return ms > 0 ? Math.ceil(ms / DAY) : 0;
}

export interface Line { qty: number; dayCents: number }
export const rentalCents = (lines: Line[], days: number) => lines.reduce((n, l) => n + Math.max(0, l.qty) * Math.max(0, l.dayCents) * days, 0);
export const lateCents = (lines: Line[], late: number, r: Rules) => Math.round((rentalCents(lines, 1) * late * r.latePct) / 100);
export const taxCents = (subtotal: number, r: Rules) => Math.round((Math.max(0, subtotal) * r.taxPct) / 100);

/** Typed money as cents (the shared parser in lib/money.ts, at most 9,999,999.99 here); null when it isn't an amount. */
export const parseMoney = (v: string): number | null => readMoney(v, 999_999_999);
export const money = formatMoney;

/** A 3-letter currency code Intl knows, or null. */
export function validCurrency(v: string): string | null {
	const c = v.trim().toUpperCase();
	if (!/^[A-Z]{3}$/.test(c)) return null;
	try {
		new Intl.NumberFormat('en-US', { style: 'currency', currency: c });
		return c;
	} catch {
		return null;
	}
}
