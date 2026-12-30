// What a booking earns: money in, what it cost and what is left, from what each plugin knows. This only adds. Which sum is
// the strongest (an invoice in place of a quote, a bill in place of an order) is for the plugin that knows it to say, once.
import type { BookingResult, ResultRow, ResultStage } from './plugin-api.ts';

const sum = (rows: ResultRow[]) => rows.reduce((n, r) => n + (r.missing ? 0 : r.cents), 0);
/** A share in percent with one decimal, or null when there is nothing to share. A loss is rounded like a gain: a half away from zero. */
export const percentOf = (part: number, whole: number): number | null => (whole > 0 ? (Math.sign(part) * Math.round((Math.abs(part) / whole) * 1000)) / 10 || 0 : null);

/**
 * Adds a booking up.
 * @param status The booking's status: `returned` and `cancelled` are over.
 */
export function addUp(bookingId: number, status: string, income: ResultRow[], costs: ResultRow[]): BookingResult {
	const known = income.filter((r) => !r.missing), all = [...income, ...costs], over = status === 'returned' || status === 'cancelled';
	const incomeCents = sum(income), costCents = sum(costs);
	// A cancelled booking with no invoice brings in nothing, and that is known.
	const marginCents = known.length || status === 'cancelled' ? incomeCents - costCents : null;
	const missing = [...new Set(all.filter((r) => r.missing).map((r) => r.label))];
	const stage: ResultStage = over && marginCents !== null && !missing.length && all.every((r) => r.stage === 'final')
		? 'final' : marginCents !== null && !income.some((r) => r.missing || r.stage === 'planned') ? 'agreed' : 'planned';
	return {
		bookingId, stage, income, costs, incomeCents, costCents, marginCents, marginPct: marginCents === null || missing.length ? null : percentOf(marginCents, incomeCents), missing,
		permissions: [...new Set(all.flatMap((r) => (r.permission ? [r.permission] : [])))]
	};
}
/** The same for several bookings together: a project, a month. A booking whose income isn't known makes the sum's margin unknown too. */
export function addUpAll(results: BookingResult[]): Pick<BookingResult, 'incomeCents' | 'costCents' | 'marginCents' | 'marginPct'> & { unknown: number; unfinished: number } {
	const incomeCents = results.reduce((n, r) => n + r.incomeCents, 0), costCents = results.reduce((n, r) => n + r.costCents, 0);
	const unknown = results.filter((r) => r.marginCents === null).length, marginCents = unknown || !results.length ? null : incomeCents - costCents;
	return {
		incomeCents, costCents, marginCents,
		marginPct: marginCents === null || results.some((r) => r.missing.length) ? null : percentOf(marginCents, incomeCents), unknown,
		unfinished: results.filter((r) => r.stage !== 'final').length
	};
}
