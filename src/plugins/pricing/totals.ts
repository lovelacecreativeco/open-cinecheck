// The sums every money document of Pricing shares, pure (tests/unit/pricing-money.test.ts): an invoice and a quote
// add up their lines with the same function, so a quote's total is the invoice's total for the same lines. Money is
// whole hundredths of the currency (cents); a rate is kept in hundredths of a percent ("basis points": 8.25% is 825),
// so no total ever goes through a float that isn't rounded straight away.
import { roundToCurrency } from '../pay-kit.ts';

/** One line: how many, at what each. A rental's "each" is its day rate times its days. */
export const lineAmount = (qty: number, unitCents: number) => Math.round(qty) * Math.round(unitCents);
/** A rental line's "each": the day rate times the days charged. */
export const rentalUnit = (rateCents: number, days: number) => Math.round(rateCents) * Math.max(0, Math.round(days));

/** A percent setting (8.25) as hundredths of a percent (825). Older rows keep this; see `toMp` for the exact rate. */
export const toBp = (pct: number) => Math.round((Number.isFinite(pct) ? pct : 0) * 100);

// A tax rate is exact to three decimals (8.875% once was stored as 888 basis points and taxed $1,000
// as $88.80): kept in thousandths of a percent ("mp"), so 8.875% is 8875 and 8.25% is 8250. Integer math throughout.
/** The most decimals a tax rate may have. */
export const TAX_DECIMALS = 3;
/** A percent (8.875) as thousandths of a percent (8875). */
export const toMp = (pct: number) => Math.round((Number.isFinite(pct) ? pct : 0) * 1000);
/** A rate kept either way: the exact one (`mp`) when there is one, else the older hundredths (`bp`) times ten. */
export const rateMp = (mp: number | null | undefined, bp?: number | null | undefined): number | null =>
	mp !== null && mp !== undefined ? Math.round(Number(mp)) : bp !== null && bp !== undefined ? Math.round(Number(bp)) * 10 : null;
/** Tax on a subtotal at `mp` thousandths of a percent, rounded half up to the cent (none on a negative subtotal):
 *  $1,000.00 at 8.875% is $88.75; $10.00 at 7.25% is $0.725, so $0.73. */
export function taxAtMp(subtotal: number, mp: number): number {
	const n = Math.max(0, Math.round(subtotal)) * Math.max(0, Math.round(mp));
	return Math.floor((n + 50000) / 100000);
}
/** What is wrong with a tax rate typed as a percent, in words, or null: more than three decimals is refused, never
 *  rounded without a word. */
export function taxRateProblem(raw: unknown): string | null {
	const t = String(raw ?? '').trim();
	if (!t) return null;
	if (!/^\d+(\.\d+)?$/.test(t)) return 'Type the tax rate as a number, like 8.875.';
	const dec = t.split('.')[1] ?? '';
	if (dec.replace(/0+$/, '').length > TAX_DECIMALS) return `A tax rate can have at most ${TAX_DECIMALS} decimals, like 8.875. Check the rate on your tax notice.`;
	return null;
}

/** "8.875%", "8.25%", "10%" for a rate in thousandths of a percent: the stored rate, never one worked back from sums. */
export function mpPercent(mp: number): string {
	const p = (Math.round(mp) / 1000).toFixed(3).replace(/\.?0+$/, '');
	return `${p}%`;
}
/** "8.25%", "10%" for a rate kept in hundredths of a percent. */
export const bpPercent = (bp: number): string => mpPercent(Math.round(bp) * 10);
/** The tax row's words: "Tax (8.25%)" with the rate the document was totalled at (hundredths of a percent), "Tax"
 *  when none was kept (an invoice made before rates were kept). */
export const taxLabel = (bp: number | null | undefined) => (bp === null || bp === undefined ? 'Tax' : `Tax (${bpPercent(bp)})`);
/** The same for a rate in thousandths of a percent: "Tax (8.875%)". */
export const taxLabelMp = (mp: number | null | undefined) => (mp === null || mp === undefined ? 'Tax' : `Tax (${mpPercent(mp)})`);

/** How much the discounts (negative amounts) take off past what the charges add up to: 0 when the lines are fine. A
 *  document whose discounts pass its charges would print lines summing below zero under a total of 0.00, so every
 *  change that could get there (removing a charge, recalculating, issuing) asks this first and refuses in words. */
export function discountOver(amounts: number[]): number {
	const charges = amounts.filter((a) => a > 0).reduce((n, a) => n + a, 0);
	const off = -amounts.filter((a) => a < 0).reduce((n, a) => n + a, 0);
	return Math.max(0, off - charges);
}
/** The refusal for `discountOver`, in words, with the amounts in the document's currency. */
export const discountWords = (over: number, fmt: (c: number) => string, what = 'invoice') =>
	`The discount would be ${fmt(over)} more than the charges on the ${what}. Remove or lower the discount first, then try again.`;

export interface Sums { amounts: number[]; subtotal: number; tax: number; total: number }
/** Lines' amounts (each rounded to what the currency can hold), their subtotal, the tax and the total (never below 0),
 *  with the rate in hundredths of a percent (older callers; `sumLinesAt` takes the exact rate). */
export const sumLines = (amounts: number[], taxBp: number, currency: string): Sums => sumLinesAt(amounts, Math.round(taxBp) * 10, currency);
/** The same with the rate in thousandths of a percent (8.875% is 8875): what every Pricing document adds up with. */
export function sumLinesAt(amounts: number[], taxMp: number, currency: string): Sums {
	const rounded = amounts.map((a) => roundToCurrency(Math.round(a), currency));
	const subtotal = rounded.reduce((n, a) => n + a, 0);
	const tax = roundToCurrency(taxAtMp(subtotal, taxMp), currency);
	return { amounts: rounded, subtotal, tax, total: Math.max(0, subtotal + tax) };
}

export type DepositKind = 'none' | 'amount' | 'percent';
export const DEPOSIT_KINDS: DepositKind[] = ['none', 'amount', 'percent'];
/** The deposit asked for: a fixed amount (never more than the total), or a percent of the total (`value` in hundredths
 *  of a percent: 2500 is 25%), rounded to what the currency can hold. */
export function depositCents(kind: string, value: number, total: number, currency: string): number {
	const t = Math.max(0, Math.round(total));
	if (kind === 'amount') return Math.min(t, Math.max(0, Math.round(value)));
	if (kind === 'percent') return Math.min(t, roundToCurrency(Math.round((t * Math.min(10000, Math.max(0, Math.round(value)))) / 10000), currency));
	return 0;
}
/** "25%" or "$40.00" for a deposit's rule, as people read it. */
export function depositRule(kind: string, value: number, fmt: (c: number) => string): string {
	if (kind === 'percent') {
		const p = value / 100;
		return `${Number.isInteger(p) ? p : p.toFixed(2).replace(/0$/, '')}% of the total`;
	}
	return kind === 'amount' ? fmt(value) : '';
}

/** What a document's money says: owed (the total less payments), the deposit still to pay first, and what can still be
 *  refunded. A refund (a credit note) gives money back that was paid, so it lowers what was charged and what was paid
 *  alike: what is owed doesn't change. */
export interface Money { total_cents: number; paid_cents: number; deposit_cents?: number | null; credited_cents?: number | null; status: string }
/** Paid (less refunds) beyond the total: two Pay tabs both paid online. Kept, as money that arrived, and shown so
 *  staff refund it. */
export const overpaidCents = (m: Money) => (m.status === 'void' ? 0 : Math.max(0, m.paid_cents - (m.credited_cents ?? 0) - m.total_cents));
/** Money that came in and has to go back: paid beyond the total, or anything paid (less refunds) on a voided invoice
 *  (a pay page left open after it was voided). */
export const toRefundCents = (m: Money) => (m.status === 'void' ? Math.max(0, m.paid_cents - (m.credited_cents ?? 0)) : overpaidCents(m));
export const owedCents = (m: Money) => (m.status === 'void' ? 0 : Math.max(0, m.total_cents - m.paid_cents));
export const depositDue = (m: Money) => (m.status === 'open' ? Math.min(owedCents(m), Math.max(0, (m.deposit_cents ?? 0) - m.paid_cents)) : 0);
/** What can still be refunded: what was paid on it, up to its total, less earlier credit notes. A voided invoice that
 *  took money after it was voided gives all of that back. */
export const refundable = (m: Money) => Math.max(0, (m.status === 'void' ? m.paid_cents : Math.min(m.paid_cents, Math.max(0, m.total_cents))) - (m.credited_cents ?? 0));
/** A payment staff record by hand can't be more than is still owed: refused in words, never kept. */
export function overpayWords(amount: number, owed: number, fmt: (c: number) => string): string | null {
	if (amount <= owed) return null;
	return owed > 0
		? `That is more than the ${fmt(owed)} still owed. Record ${fmt(owed)} or less: a payment can’t be more than the invoice.`
		: 'Nothing is owed on this invoice, so there is no payment to record.';
}
/** "Refunded" once every payment was given back, "Partly refunded" after some; '' with no refund. */
export function refundWord(m: Money): '' | 'Refunded' | 'Partly refunded' {
	const c = m.credited_cents ?? 0;
	if (c <= 0) return '';
	return c >= m.paid_cents ? 'Refunded' : 'Partly refunded';
}

/** A quote's state on a day: a sent quote past its valid-until day is expired, whatever is stored. `today` and
 *  `validUntil` are YYYY-MM-DD in the program's time zone. */
export function quoteState(status: string, validUntil: string, today: string): string {
	return status === 'sent' && validUntil < today ? 'expired' : status;
}
