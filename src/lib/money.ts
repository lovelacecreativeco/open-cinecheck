// Money typed by a person and money shown to one: the one parser and the one formatter every plugin uses (once
// Projects and Suppliers read "12,50" as 1,250.00 and Insurance and Incidents printed "$"
// whatever the currency). Amounts are whole hundredths ("cents") of the currency. Pure, unit-tested in
// tests/unit/money.test.ts.

/** The most any typed amount may be unless the caller says otherwise: 999,999,999.99. */
export const MONEY_MAX_CENTS = 99_999_999_999;

const SYMBOL = '[$€£¥₩₹]';
/** Spaces a person (or a phone keyboard, or a copied number) puts between thousands: space, no-break space, thin space,
 *  narrow no-break space, and the apostrophe used in Switzerland. */
const GROUP = /[ \u00a0\u2009\u202f'’]/g;

/** Common ISO 4217 codes, used where the runtime can't list its own (`Intl.supportedValuesOf`). */
const COMMON_CODES = 'USD EUR GBP JPY CNY CAD AUD NZD CHF SEK NOK DKK ISK PLN CZK HUF RON BGN HRK TRY RUB UAH ILS AED SAR QAR KWD BHD OMR JOD EGP MAD TND ZAR NGN KES GHS INR PKR BDT LKR NPR THB VND IDR MYR SGD PHP HKD TWD KRW MXN BRL ARS CLP COP PEN UYU'.split(' ');
let codes: Set<string> | null = null;
/** Whether three letters are a real ISO 4217 currency code (any case): "eur" yes, "off" and "pcs" no. */
export function isCurrencyCode(v: string): boolean {
	if (!codes) {
		codes = new Set(COMMON_CODES);
		try {
			for (const c of Intl.supportedValuesOf('currency')) codes.add(c.toUpperCase());
		} catch {
			/* an older runtime: the common list is enough */
		}
	}
	return /^[A-Za-z]{3}$/.test(v) && codes.has(v.toUpperCase());
}

/**
 * An amount typed by a person as whole cents, or null when it isn't one (negative, a formula, an exponent, more than
 * two decimals, over `maxCents`). Read:
 * - a point or a comma as the decimal mark: "12.50", "12,50", "0,5", ".50";
 * - a comma or a point before groups of exactly three digits as thousands: "1,234.56", "1.234,56", "1,234";
 * - a space (any kind) or an apostrophe between groups of three as thousands: "1 234,56", "1'234.56";
 * - a currency symbol or a real three-letter currency code before or after: "$85", "€85,00", "85,00 €", "EUR 12.50"
 *   ("100 off" and "5 pcs" are refused).
 * @param v What was typed.
 * @param maxCents The most it may be.
 * @returns Whole cents, or null.
 */
export function parseMoney(v: unknown, maxCents = MONEY_MAX_CENTS): number | null {
	let t = String(v ?? '').trim();
	t = t.replace(new RegExp(`^${SYMBOL}\\s*`), '').replace(new RegExp(`\\s*${SYMBOL}$`), '');
	// A three-letter code comes off only when it is a real currency. "100 off" and "5 pcs" keep theirs, so they are refused.
	const lead = /^([A-Za-z]{3})\s*(?=[\d.,])/.exec(t);
	if (lead && isCurrencyCode(lead[1])) t = t.slice(lead[0].length);
	const tail = /(?<=[\d.,])\s*([A-Za-z]{3})$/.exec(t);
	if (tail && isCurrencyCode(tail[1])) t = t.slice(0, t.length - tail[0].length);
	// Thousands written with spaces or apostrophes: only between whole groups of three, so "12 50" stays refused.
	if (/^\d{1,3}(?:[ \u00a0\u2009\u202f'’]\d{3})+(?:[.,]\d{1,2})?$/.test(t)) t = t.replace(GROUP, '');
	// "1,234.56", "1,234": commas between whole groups of three are thousands.
	if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(t)) t = t.replace(/,/g, '');
	// "1.234,56": points for thousands, a comma for the decimals.
	else if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
	// "12,50", "0,5", ",50": a comma before one or two final digits is the decimal mark.
	else if (/^\d*,\d{1,2}$/.test(t)) t = t.replace(',', '.');
	if (!/^(\d{1,12}(\.\d{1,2})?|\.\d{1,2})$/.test(t)) return null;
	const [w, f = ''] = t.split('.');
	const cents = Number(w || 0) * 100 + Number((f + '00').slice(0, 2));
	return cents <= maxCents ? cents : null;
}

/** Whole cents in the currency's own way of writing them: 125050 → "$1,250.50", or "€1,250.50" for EUR. An unknown
 *  code prints "1250.50 XYZ". */
export function formatMoney(cents: number, currency = 'USD'): string {
	const c = /^[A-Za-z]{3}$/.test(String(currency ?? '')) ? String(currency).toUpperCase() : 'USD';
	try {
		return new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).format(Math.round(cents) / 100);
	} catch {
		return `${(Math.round(cents) / 100).toFixed(2)} ${c}`;
	}
}

/** Whole cents as an amount to put back in a box: 1250 → "12.50" (no symbol, no thousands); null → ''. */
export const moneyInputText = (cents: number | null) => (cents === null ? '' : (Math.round(cents) / 100).toFixed(2));
