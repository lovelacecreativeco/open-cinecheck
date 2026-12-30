// Hours from shifts: pure, so the sum can be checked by hand (tests/unit/department-plugins.test.ts).
export interface Shift { staff_id: number; in_at: string; out_at: string | null }

/** Milliseconds of a closed shift inside [from, to). An open shift counts nothing until it is closed. */
export function inRange(s: Shift, from: Date, to: Date): number {
	if (!s.out_at) return 0;
	const a = Math.max(new Date(s.in_at).getTime(), from.getTime());
	const b = Math.min(new Date(s.out_at).getTime(), to.getTime());
	return Math.max(0, b - a);
}

/** Hours per staff member over [from, to), closed shifts only, to two decimals. */
/** A closed shift under a minute (a double press) is kept but not counted. */
export const tooShort = (s: Shift) => !!s.out_at && new Date(s.out_at).getTime() - new Date(s.in_at).getTime() < 60_000;

export function hoursOf(shifts: Shift[], from: Date, to: Date): Map<number, number> {
	const ms = new Map<number, number>();
	for (const s of shifts) if (!tooShort(s)) ms.set(s.staff_id, (ms.get(s.staff_id) ?? 0) + inRange(s, from, to));
	return new Map([...ms].map(([k, v]) => [k, Math.round((v / 3_600_000) * 100) / 100]));
}

/** "7 h 30 min" for a number of hours. */
export function hoursText(h: number): string {
	const m = Math.round(h * 60);
	return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

export { csvCell } from '../kit.ts';
