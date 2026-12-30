import { describe, expect, it } from 'vitest';
import { available, peakConcurrentDemand } from '../../src/lib/availability';

const d = (h: number) => new Date(Date.UTC(2030, 0, 1, h));

describe('availability', () => {
	it('bookings that do not overlap each other do not add up', async () => {
		const demands = [
			{ qty: 1, start: d(0), end: d(4) },
			{ qty: 1, start: d(4), end: d(8) }
		];
		expect(peakConcurrentDemand(demands, { start: d(0), end: d(10) }).peak).toBe(1);
		expect(available(1, demands, { start: d(2), end: d(6) })).toBe(0);
		expect(available(2, demands, { start: d(2), end: d(6) })).toBe(1);
	});
	it('half-open: ending at 4 frees for a start at 4', async () => {
		expect(available(1, [{ qty: 1, start: d(0), end: d(4) }], { start: d(4), end: d(5) })).toBe(1);
	});
	it('overdue gear still out holds stock with no end, even for a window that starts after now', async () => {
		// Ben's checkout ran past its return time at hour 4 and is still out at hour 20: a booking from hour 20:02 on
		// must not see it as free.
		const now = d(20);
		const late = [{ qty: 1, start: d(0), end: d(4), out: true }];
		expect(available(1, late, { start: new Date(now.getTime() + 2 * 60_000), end: d(24) }, { now })).toBe(0);
		expect(available(1, late, { start: d(24 * 365), end: d(24 * 366) }, { now })).toBe(0);
		// Not yet overdue: it holds only its own window.
		expect(available(1, late, { start: d(5), end: d(6) }, { now: d(3) })).toBe(1);
	});
	it('overdue gear still out holds stock until now', async () => {
		const now = d(20);
		expect(available(1, [{ qty: 1, start: d(0), end: d(4), out: true }], { start: d(10), end: d(12) }, { now })).toBe(0);
		expect(available(1, [{ qty: 1, start: d(0), end: d(4), out: false }], { start: d(10), end: d(12) }, { now })).toBe(1);
	});
	it('a property: the sweep matches brute force over random bookings', async () => {
		let seed = 7;
		const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
		for (let trial = 0; trial < 300; trial++) {
			const demands = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => {
				const a = Math.floor(rnd() * 40);
				return { qty: 1 + Math.floor(rnd() * 3), start: d(a), end: d(a + 1 + Math.floor(rnd() * 10)) };
			});
			const ws = Math.floor(rnd() * 40);
			const we = ws + 1 + Math.floor(rnd() * 10);
			let brute = 0;
			for (let t = ws; t < we; t++) {
				const at = d(t).getTime();
				brute = Math.max(brute, demands.filter((x) => x.start.getTime() <= at && at < x.end.getTime()).reduce((n, x) => n + x.qty, 0));
			}
			expect(peakConcurrentDemand(demands, { start: d(ws), end: d(we) }).peak).toBe(brute);
		}
	});
});
