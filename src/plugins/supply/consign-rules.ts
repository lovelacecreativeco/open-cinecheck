// Consignments: the pure half (no database, no clock). Unit-tested, with a property test, in
// tests/unit/consign.test.ts. Gear owned by someone else (a supplier or a CRM company) is rented out as ordinary
// stock; when an invoice that used it is paid, the owner's share of that gear's lines is owed to them.
//
// The rule, in whole cents:
// 1. Each line's net is its own amount less its part of the invoice's discount. The discount is split across the
//    invoice's positive lines by their own amounts (largest remainder), so the nets add up to the discounted total
//    exactly and no line goes below zero.
// 2. An owner's base on a line is the net times their units over the line's quantity, rounded down.
// 3. Their share is a percent of the base (rounded down), or a fixed amount a day for each unit, never more than the
//    base. Whatever rounding leaves over stays with the house.
// So the owners on a line never get more than the line, and owners plus house is exactly the net.

export type ShareKind = 'percent' | 'per_day';

export interface Owner { consignmentId: number; units: number; kind: ShareKind; /** Hundredths of a percent (4000 is 40%). */ bp: number; perDayCents: number }
export interface ShareLine { lineId: number; amountCents: number; qty: number; days: number; owners: Owner[] }
export interface Share { consignmentId: number; lineId: number; units: number; baseCents: number; shareCents: number }

const whole = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);

/** Split `total` across `weights` in proportion, in whole cents, by largest remainder: the parts add up to `total`
 *  exactly (when the weights add up to more than 0) and no part is more than its weight when total ≤ their sum. */
export function allocate(total: number, weights: number[]): number[] {
	const w = weights.map(whole);
	const sum = w.reduce((a, b) => a + b, 0);
	const t = Math.min(whole(total), sum);
	if (!sum || !t) return w.map(() => 0);
	const raw = w.map((x) => (x * t) / sum);
	const out = raw.map((x) => Math.floor(x));
	let left = t - out.reduce((a, b) => a + b, 0);
	const order = raw.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
	for (const o of order) {
		if (left <= 0) break;
		if (out[o.i] < w[o.i]) {
			out[o.i]++;
			left--;
		}
	}
	return out;
}

/** The owners' shares of an invoice's gear lines. `discountCents` is the invoice's discount (a negative number, or 0);
 *  `otherCents` is what its other positive lines (a service, a late fee) come to, so they take their part of it. */
export function consignShares(lines: ShareLine[], discountCents = 0, otherCents = 0): { shares: Share[]; netCents: number; ownersCents: number; houseCents: number } {
	const amounts = lines.map((l) => whole(l.amountCents));
	const off = allocate(Math.abs(Math.min(0, Math.round(discountCents))), [...amounts, whole(otherCents)]);
	const shares: Share[] = [];
	let netCents = 0;
	lines.forEach((l, i) => {
		const net = amounts[i] - off[i];
		netCents += net;
		const qty = whole(l.qty);
		let room = qty;
		for (const o of l.owners) {
			const units = Math.min(whole(o.units), room);
			room -= units;
			if (!units || !qty) continue;
			const base = Math.floor((net * units) / qty);
			const share =
				o.kind === 'percent'
					? Math.floor((base * Math.min(10_000, whole(o.bp))) / 10_000)
					: Math.min(base, whole(o.perDayCents) * whole(l.days) * units);
			shares.push({ consignmentId: o.consignmentId, lineId: l.lineId, units, baseCents: base, shareCents: share });
		}
	});
	const ownersCents = shares.reduce((a, s) => a + s.shareCents, 0);
	return { shares, netCents, ownersCents, houseCents: netCents - ownersCents };
}

/** Units a counted model's consignment puts on a line: its share of the pieces, rounded down, never more than the
 *  line. (Counted pieces carry no label, so which ones went out can't be told: the owner's share of what is on hand.) */
export function countedUnits(lineQty: number, ownerUnits: number, onHand: number): number {
	const q = whole(lineQty), o = whole(ownerUnits), h = whole(onHand);
	if (!q || !o || !h) return 0;
	return Math.min(q, Math.floor((q * Math.min(o, h)) / h));
}

// ---- Checks on a new consignment ----

export const MAX_BP = 10_000;
/** "40" or "12.5" (percent) → basis points; null for anything else. */
export function parsePercent(v: string): number | null {
	const t = String(v ?? '').replace(/[\s%]/g, '');
	if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
	const [a, b = ''] = t.split('.');
	const bp = Number(a) * 100 + Number((b + '00').slice(0, 2));
	return bp >= 1 && bp <= MAX_BP ? bp : null;
}
export const percentWords = (bp: number) => `${Number((bp / 100).toFixed(2))}%`;

export interface ConsignIn { kind: ShareKind | ''; bp: number | null; perDayCents: number | null; start: string; end: string; units: number | null; counted: boolean; codes: number }
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** What is wrong with a consignment typed in, as one field and words, or null. */
export function consignProblem(v: ConsignIn): { field: string; message: string } | null {
	if (v.kind !== 'percent' && v.kind !== 'per_day') return { field: 'kind', message: 'Choose how the owner is paid: a percent of rental income, or a fixed amount a day.' };
	if (v.kind === 'percent' && v.bp === null) return { field: 'percent', message: 'Write the owner’s share as a percent from 0.01 to 100, like 40.' };
	if (v.kind === 'per_day' && (v.perDayCents === null || v.perDayCents < 1)) return { field: 'per_day', message: 'Write what the owner gets for each piece a day, like 15.00.' };
	if (!DAY.test(v.start)) return { field: 'start', message: 'Choose the day the consignment starts.' };
	if (v.end && !DAY.test(v.end)) return { field: 'end', message: 'Choose the day it ends, or leave it empty.' };
	if (v.end && v.end < v.start) return { field: 'end', message: 'It can’t end before it starts.' };
	if (v.counted) {
		if (v.units === null || v.units < 1 || v.units > 100_000) return { field: 'units', message: 'How many of the pieces are theirs: from 1.' };
	} else if (v.codes < 1) return { field: 'codes', message: 'Scan or type the label code of each item that is theirs, one a line.' };
	else if (v.codes > 200) return { field: 'codes', message: 'At most 200 items in one consignment.' };
	return null;
}

/** Is a consignment running on this day ("YYYY-MM-DD")? */
export const runsOn = (c: { start_on: string; end_on: string | null }, dayIso: string) => dayIso >= c.start_on && (!c.end_on || dayIso <= c.end_on);

// ---- Statements ----

export interface StatementRow { at: string; shareCents: number; baseCents: number }
export interface Payout { at: string; amountCents: number }
/** A period's statement: owed before it, income and share in it, paid out in it, and the balance at its end. Days are
 *  "YYYY-MM-DD" in the program's zone; `day(at)` turns a stored time into one. */
export function statementTotals(owed: StatementRow[], paid: Payout[], from: string, to: string, day: (iso: string) => string) {
	let before = 0, income = 0, share = 0, out = 0;
	for (const r of owed) {
		const d = day(r.at);
		if (d < from) before += r.shareCents;
		else if (d <= to) {
			income += r.baseCents;
			share += r.shareCents;
		}
	}
	for (const p of paid) {
		const d = day(p.at);
		if (d < from) before -= p.amountCents;
		else if (d <= to) out += p.amountCents;
	}
	return { before, income, share, paidOut: out, balance: before + share - out };
}

/** A payout can't be more than is owed now. */
export function payoutProblem(amountCents: number | null, balanceCents: number): { field: string; message: string } | null {
	if (amountCents === null || amountCents < 1) return { field: 'amount', message: 'Write the amount paid out, like 120.00.' };
	if (balanceCents <= 0) return { field: 'amount', message: 'Nothing is owed to them now.' };
	if (amountCents > balanceCents) return { field: 'amount', message: `That is more than is owed now. Pay out at most what the statement shows.` };
	return null;
}

/** "s3" for a supplier, "c7" for a CRM company. */
export function readOwner(v: string): { kind: 's' | 'c'; id: number } | null {
	const m = /^([sc])(\d{1,9})$/.exec(String(v ?? '').trim());
	return m ? { kind: m[1] as 's' | 'c', id: Number(m[2]) } : null;
}
