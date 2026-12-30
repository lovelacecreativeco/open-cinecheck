// Where an item is and who has it, in words: the first thing a person asks of any item. The Items list, the item's
// page and their status pills all read it from here, so they can't disagree. Pure: the clock is handed in, and days
// are the program's (format.ts), so the server and the browser say the same.
import { calendarDays, currentZone, whenText } from './format.ts';
import { isNoEnd } from './no-end.ts';

/** What is known about where an item is, for the words that say it. */
export interface Whereabouts {
	/** The item's stored status: in_service, maintenance, retired or lost. */
	status: string;
	/** Who has it, and when it is due: only while it is out. */
	out_to?: string | null;
	return_at?: string | null;
	/** When it was left at the counter without a scan, if it was. */
	dropped_at?: string | null;
}

/** The status a pill shows. Gear that is out says Out (or Overdue), never "In service", whatever is stored. */
export function shownStatus(i: Whereabouts, now: Date): string {
	if (!i.out_to) return i.status;
	return i.dropped_at ? 'dropped' : isLate(i, now) ? 'overdue' : 'out';
}

/** Out past its return time, and not dropped off. */
export const isLate = (i: Whereabouts, now: Date): boolean => !!i.out_to && !i.dropped_at && !!i.return_at && new Date(i.return_at).getTime() < now.getTime();

const part = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleString('en-US', { ...o, timeZone: currentZone() });
/** "3 PM", "3:30 PM". */
const clock = (d: Date) => part(d, { hour: 'numeric', minute: '2-digit' }).replace(':00', '');
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** When it comes back, short enough for a list: "due 3 PM", "due tomorrow", "due Wed", "due Jan 4", "3 days late". */
export function dueShort(returnAt: string, now: Date): string {
	if (isNoEnd(returnAt)) return 'no end date';
	const due = new Date(returnAt);
	if (due.getTime() < now.getTime()) {
		const late = calendarDays(due, now);
		return late === 0 ? `late since ${clock(due)}` : `${days(late)} late`;
	}
	const n = calendarDays(now, due);
	if (n === 0) return `due ${clock(due)}`;
	if (n === 1) return 'due tomorrow';
	if (n < 7) return `due ${part(due, { weekday: 'short' })}`;
	return `due ${part(due, n > 300 ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' })}`;
}

/** The same in full, for the item's own page: "Due back Wed, Dec 23, 3 PM, in 2 days"; "Was due Mon, Dec 21, 9 AM, 2 days late". */
export function dueLong(returnAt: string, now: Date): string {
	if (isNoEnd(returnAt)) return 'Out with no end date';
	const due = new Date(returnAt);
	if (due.getTime() < now.getTime()) {
		const late = calendarDays(due, now);
		return `Was due ${whenText(due)}, ${late === 0 ? 'late today' : `${days(late)} late`}`;
	}
	const n = calendarDays(now, due);
	return `Due back ${whenText(due)}, ${n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${days(n)}`}`;
}
