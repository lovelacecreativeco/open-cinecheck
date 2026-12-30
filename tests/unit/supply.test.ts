// Suppliers and subrentals: the pure rules (src/plugins/supply/rules.ts) and lent stock in the core's exact stock
// search (src/lib/stock.ts with lotHolds from custody.ts). The property test compares the search with a brute force
// over 1,000 random sets of bookings: a lent unit is only ever used by a booking wholly inside its dates.
import { describe, expect, it } from 'vitest';
import { KIN, stockFits, stockFree, type Caps, type StockDemand } from '../../src/lib/stock';
import { lotHolds, type Lot } from '../../src/lib/server/custody';
import { costTotal, decidePo, decideSub, inside, nextPoNumber, parseMoney, poTotals, readSerials, shortBy, sniffDoc, subrentalProblem, supplierProblem } from '../../src/plugins/supply/rules';

const h = (n: number) => new Date(Date.UTC(2031, 0, 1, n));
const NOW = h(0);
const dem = (qty: number, option: number | null, a: number, z: number): StockDemand => ({ qty, option, start: h(a), end: h(z) });
const lot = (bucket: number, kin: number, count: number, a: number, z: number): Lot => ({ bucket, kin, count, start: h(a), end: h(z), items: new Map() });
const withLots = (own: Record<number, number>, lots: Lot[]): Caps => {
	const caps: Caps = { ...own };
	for (const l of lots) caps[l.bucket] = l.count;
	caps[KIN] = Object.fromEntries(lots.map((l) => [l.bucket, l.kin]));
	return caps;
};

/** The definition, by brute force: each booking takes its units from buckets it may use (its option's own stock, or a
 *  lot standing in for that option whose dates hold the whole booking; any bucket for an "any" line), one split for
 *  its whole time, and no bucket goes over at any hour. */
function bruteFits(own: Record<number, number>, lots: Lot[], demands: StockDemand[]): boolean {
	const buckets = [...Object.keys(own).map(Number), ...lots.map((l) => l.bucket)];
	const cap = (b: number) => (b in own ? own[b] : lots.find((l) => l.bucket === b)!.count);
	const allowed = demands.map((d) =>
		buckets.filter((b) => {
			const l = lots.find((x) => x.bucket === b);
			const base = l ? l.kin : b;
			if (d.option !== null && base !== d.option) return false;
			return !l || (d.start >= l.start && d.end <= l.end);
		})
	);
	const splits = (q: number, k: number): number[][] => (k === 0 ? (q === 0 ? [[]] : []) : k === 1 ? [[q]] : Array.from({ length: q + 1 }, (_, i) => splits(q - i, k - 1).map((r) => [i, ...r])).flat());
	const choice: number[][] = [];
	const go = (i: number): boolean => {
		if (i === demands.length) {
			for (let hour = 0; hour < 30; hour++)
				for (const b of buckets) {
					let load = 0;
					demands.forEach((d, j) => {
						if (d.start <= h(hour) && d.end > h(hour)) load += choice[j][allowed[j].indexOf(b)] ?? 0;
					});
					if (load > cap(b)) return false;
				}
			return true;
		}
		for (const s of splits(demands[i].qty, allowed[i].length)) {
			choice[i] = s;
			if (go(i + 1)) return true;
		}
		return false;
	};
	return go(0);
}

function rng(seed: number) {
	return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

describe('lent stock in the stock search', () => {
	it('a booking can use a subrented unit only inside its dates', () => {
		// No stock of our own; 2 subrented from hour 5 to hour 15.
		const lots = [lot(-1, 0, 2, 5, 15)];
		const caps = withLots({ 0: 0 }, lots);
		expect(stockFree(caps, lotHolds(lots), { option: null, start: h(6), end: h(10) }, NOW)).toBe(2);
		expect(stockFree(caps, lotHolds(lots), { option: null, start: h(5), end: h(15) }, NOW)).toBe(2);
		expect(stockFree(caps, lotHolds(lots), { option: null, start: h(4), end: h(10) }, NOW)).toBe(0); // starts before
		expect(stockFree(caps, lotHolds(lots), { option: null, start: h(10), end: h(16) }, NOW)).toBe(0); // ends after
		expect(stockFree(caps, lotHolds(lots), { option: null, start: h(20), end: h(22) }, NOW)).toBe(0);
	});
	it('two bookings that straddle the dates never share one unit (a per-hour count would overbook)', () => {
		// Own 1, lent 1 for [2, 8]. Bookings [0, 5] and [4, 10] each stick out of the lot, so only one can be held.
		const lots = [lot(-1, 0, 1, 2, 8)];
		const caps = withLots({ 0: 1 }, lots);
		expect(stockFits(caps, [dem(1, null, 0, 5), dem(1, null, 4, 10), ...lotHolds(lots)], NOW)).toBe('no');
		expect(stockFits(caps, [dem(1, null, 0, 5), dem(1, null, 3, 8), ...lotHolds(lots)], NOW)).toBe('yes');
	});
	it('a lot stands in for its own option only', () => {
		// PL (1) and EF (2), none owned; one PL lent for [0, 20].
		const lots = [lot(-1, 1, 1, 0, 20)];
		const caps = withLots({ 1: 0, 2: 0 }, lots);
		expect(stockFree(caps, lotHolds(lots), { option: 1, start: h(2), end: h(4) }, NOW)).toBe(1);
		expect(stockFree(caps, lotHolds(lots), { option: 2, start: h(2), end: h(4) }, NOW)).toBe(0);
		expect(stockFree(caps, lotHolds(lots), { option: null, start: h(2), end: h(4) }, NOW)).toBe(1);
	});
	it('shortening or cancelling a lot a booking relies on no longer fits (refused by the plugin)', () => {
		const booked = [dem(2, null, 6, 10)];
		const full = [lot(-1, 0, 2, 5, 15)];
		expect(stockFits(withLots({ 0: 0 }, full), [...booked, ...lotHolds(full)], NOW)).toBe('yes');
		const shorter = [lot(-1, 0, 2, 5, 9)];
		expect(stockFits(withLots({ 0: 0 }, shorter), [...booked, ...lotHolds(shorter)], NOW)).toBe('no');
		const fewer = [lot(-1, 0, 1, 5, 15)];
		expect(stockFits(withLots({ 0: 0 }, fewer), [...booked, ...lotHolds(fewer)], NOW)).toBe('no');
		expect(stockFits({ 0: 0 }, booked, NOW)).toBe('no'); // cancelled
	});
	it('agrees with brute force on 1,000 random sets of bookings, with and without options', () => {
		const r = rng(7);
		const n = (k: number) => Math.floor(r() * k);
		for (let t = 0; t < 1000; t++) {
			const options = r() < 0.5;
			const own: Record<number, number> = options ? { 1: n(2), 2: n(2) } : { 0: n(2) };
			const kins = options ? [1, 2] : [0];
			const lots: Lot[] = Array.from({ length: 1 + n(2) }, (_, i) => {
				const a = n(20);
				return lot(-(i + 1), kins[n(kins.length)], 1 + n(2), a, a + 2 + n(10));
			});
			const demands: StockDemand[] = Array.from({ length: 1 + n(4) }, () => {
				const a = n(24);
				return dem(1 + n(2), options && r() < 0.6 ? kins[n(2)] : null, a, a + 1 + n(6));
			});
			const fast = stockFits(withLots(own, lots), [...demands, ...lotHolds(lots)], NOW);
			const slow = bruteFits(own, lots, demands);
			expect(fast, JSON.stringify({ own, lots: lots.map((l) => [l.bucket, l.kin, l.count, l.start.getUTCHours(), l.end.getUTCHours()]), demands: demands.map((d) => [d.qty, d.option, d.start.getUTCHours(), d.end.getUTCHours()]) })).toBe(slow ? 'yes' : 'no');
		}
	});
});

describe('subrental rules', () => {
	const now = h(1);
	it('checks quantity, dates and cost, refusing each in words', () => {
		expect(subrentalProblem({ qty: 2, start: h(2), end: h(5), costCents: 0, now, isNew: true })).toBeNull();
		expect(subrentalProblem({ qty: 0, start: h(2), end: h(5), costCents: 0, now })?.field).toBe('qty');
		expect(subrentalProblem({ qty: 201, start: h(2), end: h(5), costCents: 0, now })?.field).toBe('qty');
		expect(subrentalProblem({ qty: 2, start: h(5), end: h(5), costCents: 0, now })?.field).toBe('end');
		expect(subrentalProblem({ qty: 2, start: null, end: h(5), costCents: 0, now })?.field).toBe('start');
		expect(subrentalProblem({ qty: 2, start: h(2), end: h(5), costCents: null, now })?.field).toBe('cost');
		expect(subrentalProblem({ qty: 2, start: h(0), end: h(1), costCents: 0, now, isNew: true })?.message).toContain('already passed');
		expect(subrentalProblem({ qty: 3, start: h(2), end: h(5), costCents: 0, now, arrived: 2 })?.message).toContain('2 arrived');
	});
	it('moves only along planned → received → returned, or planned → cancelled', () => {
		expect(decideSub('planned', 'receive').ok).toBe(true);
		expect(decideSub('received', 'receive').ok).toBe(false);
		expect(decideSub('planned', 'return').ok).toBe(false);
		expect(decideSub('received', 'return').ok).toBe(true);
		expect(decideSub('received', 'cancel').ok).toBe(false);
		expect(decideSub('returned', 'change').ok).toBe(false);
	});
	it('inside, shortBy and serials', () => {
		expect(inside({ pickup: h(2), ret: h(4) }, { start: h(2), end: h(4) })).toBe(true);
		expect(inside({ pickup: h(1), ret: h(4) }, { start: h(2), end: h(4) })).toBe(false);
		expect(shortBy(5, 3)).toBe(2);
		expect(shortBy(2, 3)).toBe(0);
		expect(readSerials('A1\n\n B2 \n', 2)).toEqual({ ok: true, serials: ['A1', 'B2'] });
		expect(readSerials('A\nB\nC', 2).ok).toBe(false);
	});
	it('costs: cancelled subrentals cost nothing', () => {
		expect(costTotal([{ kind: 'subrental', id: 1, bookingId: 1, label: '', cents: 15000, status: 'received' }, { kind: 'subrental', id: 2, bookingId: 1, label: '', cents: 999, status: 'cancelled' }])).toBe(15000);
	});
});

describe('purchase orders', () => {
	it('totals in whole cents', () => {
		expect(poTotals([{ qty: 3, unitCents: 1999 }, { qty: 1, unitCents: 1 }], 825)).toEqual({ amounts: [5997, 1], subtotal: 5998, tax: 495, total: 6493 });
		expect(poTotals([], 0).total).toBe(0);
	});
	it('statuses, with refusals in words', () => {
		expect(decidePo('draft', 'send', { lines: 1, gearToReceive: 0 })).toEqual({ ok: true, to: 'sent' });
		expect(decidePo('draft', 'send', { lines: 0, gearToReceive: 0 }).ok).toBe(false);
		expect(decidePo('sent', 'receive', { lines: 1, gearToReceive: 1 })).toEqual({ ok: true, to: 'received' });
		expect(decidePo('sent', 'receive', { lines: 1, gearToReceive: 0 }).ok).toBe(false);
		expect(decidePo('received', 'receive', { lines: 1, gearToReceive: 0 }).ok).toBe(false);
		expect(decidePo('received', 'cancel', { lines: 1, gearToReceive: 0 }).ok).toBe(false);
		expect(decidePo('draft', 'pay', { lines: 1, gearToReceive: 0 }).ok).toBe(false);
		expect(decidePo('received', 'pay', { lines: 1, gearToReceive: 0 })).toEqual({ ok: true, to: 'paid' });
		expect(decidePo('sent', 'edit', { lines: 1, gearToReceive: 0 }).ok).toBe(false);
	});
	it('numbers', () => {
		expect(nextPoNumber(2031, null)).toBe('PO-2031-0001');
		expect(nextPoNumber(2031, 'PO-2031-0041')).toBe('PO-2031-0042');
		expect(nextPoNumber(2032, 'PO-2031-0041')).toBe('PO-2032-0001');
	});
});

describe('suppliers and money', () => {
	it('parses amounts, refusing anything else', () => {
		expect(parseMoney('1,250.50')).toBe(125050);
		expect(parseMoney('$0')).toBe(0);
		expect(parseMoney('12.5')).toBe(1250);
		expect(parseMoney('-3')).toBeNull();
		expect(parseMoney('1.234')).toBeNull();
		expect(parseMoney('abc')).toBeNull();
	});
	it('checks a supplier', () => {
		const ok = { name: 'Lens Depot', contact: '', email: 'orders@example.org', phone: '555 0100', payDays: 30, terms: '', companyId: null };
		expect(supplierProblem(ok)).toBeNull();
		expect(supplierProblem({ ...ok, name: ' ' })?.field).toBe('name');
		expect(supplierProblem({ ...ok, email: 'nope' })?.field).toBe('email');
		expect(supplierProblem({ ...ok, payDays: 400 })?.field).toBe('pay_days');
	});
	it('documents are what their bytes say', () => {
		expect(sniffDoc(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe('application/pdf');
		expect(sniffDoc(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c]))).toBeNull();
	});
});
