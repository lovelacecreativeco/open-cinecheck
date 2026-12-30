// A student worker's week, pure: shifts rounded to the nearest 15 minutes (7 down, 8 up), flagged shifts set apart.

/** Longer than this, a closed shift isn't counted until an administrator fixes it (or explains it) in Time tracking;
 *  an open one this old is a forgotten clock-out. */
export const FLAG_HOURS = 12;

/** Minutes rounded to the nearest quarter hour: 7 past goes down, 8 past goes up. */
export const round15 = (min: number) => Math.floor((min + 7) / 15) * 15;

export interface TimeShift { id: number; in_at: string; out_at: string | null; edit_reason: string; /** Ended by itself: nobody clocked out. */ forgot_at?: string | null }
export type ShiftState = 'counted' | 'open' | 'forgot' | 'long';

export function stateOf(s: TimeShift, now: Date): ShiftState {
	if (s.forgot_at) return 'forgot';
	const inMs = new Date(s.in_at).getTime();
	if (!s.out_at) return now.getTime() - inMs > FLAG_HOURS * 3_600_000 ? 'forgot' : 'open';
	return new Date(s.out_at).getTime() - inMs > FLAG_HOURS * 3_600_000 && !s.edit_reason ? 'long' : 'counted';
}
export const STATE_WORDS: Record<Exclude<ShiftState, 'counted'>, string> = {
	open: 'Still clocked in',
	forgot: 'Never clocked out: fix it in Time tracking',
	long: `Over ${FLAG_HOURS} hours: fix or explain it in Time tracking`
};

/** A closed shift's in and out times rounded to the quarter hour, and the minutes between them. */
export function rounded(s: { in_at: string; out_at: string }): { in: Date; out: Date; minutes: number } {
	const a = round15(Math.round(new Date(s.in_at).getTime() / 60_000));
	const b = round15(Math.round(new Date(s.out_at).getTime() / 60_000));
	return { in: new Date(a * 60_000), out: new Date(b * 60_000), minutes: Math.max(0, b - a) };
}

/** "7.25" hours, for a time card. */
export const decimalHours = (min: number) => (min / 60).toFixed(2);

/** The fields of a worker's details a time card needs, and their names in words. */
export const DETAIL_WORDS = {
	kind: 'Worker type', student_id: 'Student ID number', position: 'Assignment or position', assignment_no: 'Assignment number',
	start_on: 'Start date', end_on: 'End date', max: 'Most hours a week'
} as const;
export type DetailKey = keyof typeof DETAIL_WORDS;

export function missingOf(d: Partial<Record<Exclude<DetailKey, 'max'>, string | null>>, max: number | null): string[] {
	const out: string[] = [];
	for (const k of ['kind', 'student_id', 'position', 'assignment_no', 'start_on', 'end_on'] as const) if (!String(d[k] ?? '').trim()) out.push(DETAIL_WORDS[k]);
	if (max === null) out.push(DETAIL_WORDS.max);
	return out;
}
