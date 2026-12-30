// Billing a booking in parts (pure, unit-tested with a property test in tests/unit/rental-documents.test.ts): a share
// now (50%), a period (a long rental billed month by month) or what is left. The whole is the booking's price as
// worked out once, when the first part is made (its subtotal and tax). Each part takes its share of the total and
// splits it into subtotal and tax in the same proportion; a part that would reach or pass what is left bills exactly
// what is left, so the parts never add up to more than the whole and the last one closes it to the cent, subtotal and
// tax alike.
import { roundToCurrency } from '../pay-kit.ts';

export interface Whole { subtotal: number; tax: number }
export interface Part { subtotal: number; tax: number }
export type Ask =
	| { kind: 'percent'; /** Hundredths of a percent: 5000 is 50%. */ bp: number }
	| { kind: 'period'; /** The rental's own start and end, and the period billed (ms since 1970). */ start: number; end: number; from: number; to: number }
	| { kind: 'rest' };
export type PartPlan = { ok: true; subtotal: number; tax: number; total: number; last: boolean } | { ok: false; reason: string };

export const wholeTotal = (w: Whole) => w.subtotal + w.tax;
/** What is still to bill: the whole less every part so far (voided parts left out by the caller). */
export function leftOf(w: Whole, parts: Part[]): Part {
	return { subtotal: w.subtotal - parts.reduce((n, p) => n + p.subtotal, 0), tax: w.tax - parts.reduce((n, p) => n + p.tax, 0) };
}

/** The share of the whole an ask comes to, in cents of the total (before it is held to what is left). */
function wanted(w: Whole, ask: Ask, currency: string): number | string {
	const total = wholeTotal(w);
	if (ask.kind === 'percent') {
		if (!Number.isInteger(ask.bp) || ask.bp < 1 || ask.bp > 10000) return 'A share from 0.01% to 100%.';
		return roundToCurrency(Math.round((total * ask.bp) / 10000), currency);
	}
	if (ask.kind === 'period') {
		const span = ask.end - ask.start;
		if (!(span > 0)) return 'The booking has no length to share out.';
		if (!(ask.to > ask.from)) return 'The period has to end after it starts.';
		const overlap = Math.min(ask.to, ask.end) - Math.max(ask.from, ask.start);
		if (overlap <= 0) return 'That period is outside the booking’s dates.';
		return roundToCurrency(Math.round((total * overlap) / span), currency);
	}
	return Number.POSITIVE_INFINITY;
}

/** The next part. Refused in words when nothing is left, or the share comes to nothing. */
export function planPart(w: Whole, parts: Part[], ask: Ask, currency: string): PartPlan {
	if (!(wholeTotal(w) > 0) || w.subtotal < 0 || w.tax < 0) return { ok: false, reason: 'There is nothing to bill: the booking’s price comes to nothing.' };
	const left = leftOf(w, parts);
	const leftTotal = left.subtotal + left.tax;
	if (leftTotal <= 0) return { ok: false, reason: 'Everything has been billed: the parts already add up to the whole.' };
	const want = wanted(w, ask, currency);
	if (typeof want === 'string') return { ok: false, reason: want };
	if (want <= 0) return { ok: false, reason: 'That share comes to nothing. Choose a larger one.' };
	// Reaching or passing what is left: exactly what is left, subtotal and tax, so the whole closes to the cent.
	if (want >= leftTotal) return { ok: true, subtotal: left.subtotal, tax: left.tax, total: leftTotal, last: true };
	// Otherwise the tax in the whole's proportion, held inside what is left of each.
	let tax = roundToCurrency(Math.round((want * w.tax) / wholeTotal(w)), currency);
	tax = Math.max(0, Math.min(tax, left.tax, want));
	let subtotal = want - tax;
	if (subtotal > left.subtotal) {
		subtotal = Math.max(0, left.subtotal);
		tax = want - subtotal;
	}
	return { ok: true, subtotal, tax, total: subtotal + tax, last: false };
}

/** "50%" from hundredths of a percent. */
export function shareWords(bp: number): string {
	const p = bp / 100;
	return `${Number.isInteger(p) ? p : p.toFixed(2).replace(/0$/, '')}%`;
}
/** A percent as typed ("50", "12.5%") → hundredths of a percent, or null. */
export function readShare(v: string): number | null {
	const m = /^\s*(\d{1,3})(?:[.,](\d{1,2}))?\s*%?\s*$/.exec(v);
	if (!m) return null;
	const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
	return bp >= 1 && bp <= 10000 ? bp : null;
}
