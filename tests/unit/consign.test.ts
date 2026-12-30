// Consignments, the pure rule (src/plugins/supply/consign-rules.ts): an owner's share of a paid invoice's gear lines.
// The property test runs 2,000 random invoices: shares are never negative, the owners on a line never get more than
// the line's net, nets add up to the discounted total exactly, and owners plus house is the net to the cent.
import { describe, expect, it } from 'vitest';
import { allocate, consignProblem, consignShares, countedUnits, parsePercent, payoutProblem, percentWords, readOwner, runsOn, statementTotals, type ShareLine } from '../../src/plugins/supply/consign-rules';

/** A small seeded random, so a failure can be run again. */
function rng(seed: number) {
	let s = seed >>> 0;
	return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('consignShares', () => {
	it('gives 40% of the consigned unit’s part of a line', () => {
		// 3 × tripod at $30 = $90; one of the three is theirs at 40%: base $30, share $12.
		const r = consignShares([{ lineId: 1, amountCents: 9000, qty: 3, days: 2, owners: [{ consignmentId: 7, units: 1, kind: 'percent', bp: 4000, perDayCents: 0 }] }]);
		expect(r.shares).toEqual([{ consignmentId: 7, lineId: 1, units: 1, baseCents: 3000, shareCents: 1200 }]);
		expect(r.houseCents).toBe(7800);
	});
	it('pays a fixed amount a day for each piece, never more than its part of the line', () => {
		const line = (perDay: number): ShareLine => ({ lineId: 1, amountCents: 6000, qty: 2, days: 3, owners: [{ consignmentId: 1, units: 2, kind: 'per_day', bp: 0, perDayCents: perDay }] });
		expect(consignShares([line(500)]).shares[0].shareCents).toBe(3000); // 5 × 3 days × 2
		expect(consignShares([line(5000)]).shares[0].shareCents).toBe(6000); // capped at the line
	});
	it('rounds down and leaves the remainder to the house', () => {
		const r = consignShares([{ lineId: 1, amountCents: 1001, qty: 3, days: 1, owners: [{ consignmentId: 1, units: 1, kind: 'percent', bp: 3333, perDayCents: 0 }] }]);
		expect(r.shares[0].baseCents).toBe(333);
		expect(r.shares[0].shareCents).toBe(110);
		expect(r.ownersCents + r.houseCents).toBe(1001);
	});
	it('splits a discount across the lines by their amounts', () => {
		const r = consignShares(
			[
				{ lineId: 1, amountCents: 3000, qty: 1, days: 1, owners: [{ consignmentId: 1, units: 1, kind: 'percent', bp: 10_000, perDayCents: 0 }] },
				{ lineId: 2, amountCents: 1000, qty: 1, days: 1, owners: [] }
			],
			-1000
		);
		expect(r.shares[0].baseCents).toBe(2250);
		expect(r.netCents).toBe(3000);
	});
	it('never counts more units than the line has (refusal of an impossible count)', () => {
		const r = consignShares([{ lineId: 1, amountCents: 1000, qty: 1, days: 1, owners: [{ consignmentId: 1, units: 5, kind: 'percent', bp: 10_000, perDayCents: 0 }, { consignmentId: 2, units: 1, kind: 'percent', bp: 10_000, perDayCents: 0 }] }]);
		expect(r.shares).toHaveLength(1);
		expect(r.shares[0].units).toBe(1);
		expect(r.ownersCents).toBe(1000);
	});
	it('property: shares never exceed lines and owners plus house sum exactly', () => {
		const rand = rng(20261209);
		const n = (max: number) => Math.floor(rand() * (max + 1));
		for (let t = 0; t < 2000; t++) {
			const lines: ShareLine[] = Array.from({ length: 1 + n(5) }, (_, i) => {
				const qty = 1 + n(6);
				return {
					lineId: i + 1, amountCents: n(50_000), qty, days: 1 + n(9),
					owners: Array.from({ length: n(3) }, (_, k) => ({ consignmentId: k + 1, units: n(qty + 2), kind: rand() < 0.5 ? ('percent' as const) : ('per_day' as const), bp: n(10_000), perDayCents: n(5000) }))
				};
			});
			const other = n(3) === 0 ? n(20_000) : 0;
			const sum = lines.reduce((a, l) => a + l.amountCents, 0) + other;
			const discount = -n(sum + 1000);
			const r = consignShares(lines, discount, other);
			for (const s of r.shares) {
				expect(s.shareCents).toBeGreaterThanOrEqual(0);
				expect(s.shareCents).toBeLessThanOrEqual(s.baseCents);
				expect(Number.isInteger(s.shareCents)).toBe(true);
			}
			for (const l of lines) {
				const mine = r.shares.filter((s) => s.lineId === l.lineId);
				expect(mine.reduce((a, s) => a + s.shareCents, 0)).toBeLessThanOrEqual(l.amountCents);
				expect(mine.reduce((a, s) => a + s.units, 0)).toBeLessThanOrEqual(l.qty);
			}
			const off = allocate(-discount, [...lines.map((l) => l.amountCents), other]);
			expect(off.reduce((a, b) => a + b, 0)).toBe(Math.min(-discount, sum));
			expect(r.netCents).toBe(lines.reduce((a, l) => a + l.amountCents, 0) - off.slice(0, lines.length).reduce((a, b) => a + b, 0));
			expect(r.ownersCents + r.houseCents).toBe(r.netCents);
			expect(r.houseCents).toBeGreaterThanOrEqual(0);
		}
	});
});

describe('allocate', () => {
	it('adds up exactly and never gives a weight more than itself', () => {
		expect(allocate(100, [100, 100, 100])).toEqual([34, 33, 33]);
		expect(allocate(100, [1, 1, 1])).toEqual([1, 1, 1]);
		expect(allocate(10, [3, 0])).toEqual([3, 0]);
		expect(allocate(5, [0, 0])).toEqual([0, 0]);
	});
});

describe('countedUnits', () => {
	it('is the owner’s share of what is on hand, rounded down, never more than the line', () => {
		expect(countedUnits(10, 4, 10)).toBe(4);
		expect(countedUnits(5, 4, 10)).toBe(2);
		expect(countedUnits(3, 20, 10)).toBe(3);
		expect(countedUnits(5, 0, 10)).toBe(0);
	});
});

describe('checks', () => {
	const ok = { kind: 'percent' as const, bp: 4000, perDayCents: null, start: '2026-12-01', end: '', units: null, counted: false, codes: 2 };
	it('accepts a good consignment and refuses a bad one in words', () => {
		expect(consignProblem(ok)).toBeNull();
		expect(consignProblem({ ...ok, bp: null })?.field).toBe('percent');
		expect(consignProblem({ ...ok, kind: '' })?.field).toBe('kind');
		expect(consignProblem({ ...ok, end: '2026-11-01' })?.field).toBe('end');
		expect(consignProblem({ ...ok, codes: 0 })?.field).toBe('codes');
		expect(consignProblem({ ...ok, counted: true, units: 0 })?.field).toBe('units');
		expect(consignProblem({ ...ok, kind: 'per_day', perDayCents: 0 })?.field).toBe('per_day');
	});
	it('reads percents, owners and days', () => {
		expect(parsePercent('40')).toBe(4000);
		expect(parsePercent('12.5%')).toBe(1250);
		expect(parsePercent('101')).toBeNull();
		expect(parsePercent('0')).toBeNull();
		expect(percentWords(1250)).toBe('12.5%');
		expect(readOwner('s3')).toEqual({ kind: 's', id: 3 });
		expect(readOwner('x3')).toBeNull();
		expect(runsOn({ start_on: '2026-12-01', end_on: null }, '2027-01-01')).toBe(true);
		expect(runsOn({ start_on: '2026-12-01', end_on: '2026-12-31' }, '2027-01-01')).toBe(false);
	});
	it('refuses a payout over what is owed', () => {
		expect(payoutProblem(1200, 1200)).toBeNull();
		expect(payoutProblem(1201, 1200)?.field).toBe('amount');
		expect(payoutProblem(100, 0)?.message).toMatch(/Nothing is owed/);
		expect(payoutProblem(null, 100)?.field).toBe('amount');
	});
	it('works out a statement for a period', () => {
		const d = (s: string) => s.slice(0, 10);
		const t = statementTotals(
			[{ at: '2026-11-20T10:00:00Z', shareCents: 500, baseCents: 1000 }, { at: '2026-12-05T10:00:00Z', shareCents: 1200, baseCents: 3000 }],
			[{ at: '2026-11-25', amountCents: 500 }, { at: '2026-12-06', amountCents: 1200 }],
			'2026-12-01', '2026-12-31', d
		);
		expect(t).toEqual({ before: 0, income: 3000, share: 1200, paidOut: 1200, balance: 0 });
	});
});
