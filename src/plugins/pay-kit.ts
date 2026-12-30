// Shared by the payment plugins. Amounts in CineCheck are hundredths of the currency; Stripe and PayPal want the
// currency's own minor unit (none for JPY, three places for KWD).
/** How many decimal places a currency has: 2 for USD, 0 for JPY, 3 for KWD. 2 for a code nobody knows. */
export function minorDigits(currency: string): number {
	try {
		return new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
	} catch {
		return 2;
	}
}
/** Hundredths → the currency's minor unit (rounded). */
export const toMinor = (cents: number, currency: string) => Math.round(cents * 10 ** (minorDigits(currency) - 2));
/** Hundredths rounded to what the currency can hold (whole yen for JPY): 1250 → 1300 in JPY. */
export const roundToCurrency = (cents: number, currency: string) => fromMinor(toMinor(cents, currency), currency);
/** The currency's minor unit → hundredths. */
export const fromMinor = (minor: number, currency: string) => Math.round(minor / 10 ** (minorDigits(currency) - 2));
/** "12.50" for 1250 hundredths, in the currency's own number of places. */
export function decimalText(cents: number, currency: string): string {
	const d = minorDigits(currency);
	return (toMinor(cents, currency) / 10 ** d).toFixed(d);
}
/** "12.50" (PayPal's amount) → hundredths. */
export function decimalCents(v: string, _currency?: string): number {
	return /^\d+(\.\d+)?$/.test(v) ? Math.round(Number(v) * 100) : NaN;
}
/** The path (and query) of the page to send someone back to: only a path in this app, else the front page. */
export function backPath(v: unknown): string {
	const t = String(v ?? '');
	return /^\/(?![/\\])[^\s]{0,400}$/.test(t) ? t : '/';
}
/** The path of a whole address, checked as `backPath` does, for the way back from the pay page. */
export function pathOf(url: string): string {
	try {
		const u = new URL(url);
		return backPath(u.pathname + u.search);
	} catch {
		return '/';
	}
}
