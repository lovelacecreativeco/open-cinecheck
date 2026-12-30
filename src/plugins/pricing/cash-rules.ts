// Payment methods and the counter's cash drawer: the pure half (no database, no clock). Unit-tested, with a property
// test, in tests/unit/cash.test.ts. Whole cents everywhere; one function (drawerCount) gives the page, the history and
// the tests what a drawer should hold.

/** Methods recorded only automatically, by a payment plugin once the provider confirms: never typed in by hand. */
export const AUTOMATIC: Record<string, string> = { stripe: 'Stripe', paypal: 'PayPal' };
/** The method a drawer counts. */
export const CASH = 'cash';
export const MAX_FLOAT_CENTS = 100_000_000;

export interface DrawerMove { cents: number }
/** What a drawer should hold: the float, plus every cash payment taken while it was open, less every cash refund. */
export function drawerCount(floatCents: number, moves: DrawerMove[]): { cashIn: number; cashOut: number; expected: number } {
	let cashIn = 0, cashOut = 0;
	for (const m of moves) {
		const c = Math.round(Number(m.cents) || 0);
		if (c >= 0) cashIn += c;
		else cashOut -= c;
	}
	const f = Math.max(0, Math.round(Number(floatCents) || 0));
	return { cashIn, cashOut, expected: f + cashIn - cashOut };
}

/** Counted against expected: the difference (counted − expected) and what it means, in words. */
export function drawerDifference(expected: number, counted: number): { cents: number; tone: 'ok' | 'warn'; words: 'Balanced' | 'Short' | 'Over' } {
	const d = Math.round(counted) - Math.round(expected);
	return { cents: d, tone: d === 0 ? 'ok' : 'warn', words: d === 0 ? 'Balanced' : d < 0 ? 'Short' : 'Over' };
}

export function floatProblem(cents: number | null): string | null {
	if (cents === null || !Number.isInteger(cents) || cents < 0) return 'Write the float you start with, like 100.00 (0.00 for none).';
	return cents > MAX_FLOAT_CENTS ? 'That float is more than a drawer holds. Check the amount.' : null;
}
export function countedProblem(cents: number | null): string | null {
	if (cents === null || !Number.isInteger(cents) || cents < 0) return 'Write what you counted in the drawer, like 245.50.';
	return cents > MAX_FLOAT_CENTS * 10 ? 'That is more than a drawer holds. Check the amount.' : null;
}

/** A new method's name: 2 to 40 characters, not one the list (or an automatic method) already has. */
export function methodProblem(label: string, taken: string[]): string | null {
	const t = label.replace(/\s+/g, ' ').trim();
	if (t.length < 2) return 'Name the method, like “Gift card”.';
	if (t.length > 40) return 'At most 40 characters.';
	const low = t.toLowerCase();
	if ([...taken, ...Object.values(AUTOMATIC)].some((x) => x.toLowerCase() === low)) return 'That method is on the list already.';
	return null;
}
/** A key for a new method from its name: lowercase letters and digits, with a number on the end when it is taken. */
export function methodKey(label: string, taken: string[]): string {
	const base = ('m_' + label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')).slice(0, 24) || 'm_method';
	let k = base, n = 2;
	while (taken.includes(k) || k in AUTOMATIC || k === 'refund') k = `${base}_${n++}`;
	return k;
}

export interface PayRow { method: string; cents: number }
/** Payments and refunds by method: how many, money in, money out (refunds), and net. */
export function byMethod(rows: PayRow[]): Array<{ method: string; count: number; inCents: number; outCents: number; netCents: number }> {
	const m = new Map<string, { method: string; count: number; inCents: number; outCents: number; netCents: number }>();
	for (const r of rows) {
		const e = m.get(r.method) ?? { method: r.method, count: 0, inCents: 0, outCents: 0, netCents: 0 };
		const c = Math.round(r.cents);
		e.count++;
		if (c >= 0) e.inCents += c;
		else e.outCents -= c;
		e.netCents += c;
		m.set(r.method, e);
	}
	return [...m.values()].sort((a, b) => b.netCents - a.netCents || a.method.localeCompare(b.method));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A date range for the CSV: both days, the first not after the second, at most about two years. */
export function rangeProblem(from: string, to: string): string | null {
	if (!DAY.test(from) || !DAY.test(to)) return 'Choose both days.';
	if (from > to) return 'The first day is after the last.';
	if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 800 * 86_400_000) return 'At most two years at once.';
	return null;
}

/** A reference the app made up when staff typed none ("cash-dd58fca1594d"): the screen shows a dash for it. */
export const madeUpRef = (provider: string, ref: string) => ref.startsWith(`${provider}-`) && /^[a-z0-9_]+-[0-9a-f]{12}$/.test(ref);
/** A payment's reference for a spreadsheet: empty where the screen shows a dash. */
export const csvRef = (provider: string, ref: string) => (madeUpRef(provider, ref) ? '' : ref);
