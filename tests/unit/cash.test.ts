// Payment methods and the cash drawer, the pure half (src/plugins/pricing/cash-rules.ts). The property test runs
// 2,000 random shifts: expected is always float + cash in − cash out, and counted − expected is the difference.
import { describe, expect, it } from 'vitest';
import { byMethod, countedProblem, drawerCount, drawerDifference, floatProblem, methodKey, methodProblem, rangeProblem } from '../../src/plugins/pricing/cash-rules';

function rng(seed: number) {
	let s = seed >>> 0;
	return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('the cash drawer', () => {
	it('expects the float plus cash in less cash out', () => {
		expect(drawerCount(10_000, [{ cents: 2500 }, { cents: -1000 }, { cents: 4000 }])).toEqual({ cashIn: 6500, cashOut: 1000, expected: 15_500 });
		expect(drawerCount(0, [])).toEqual({ cashIn: 0, cashOut: 0, expected: 0 });
	});
	it('says short, over or balanced', () => {
		expect(drawerDifference(15_500, 15_000)).toEqual({ cents: -500, tone: 'warn', words: 'Short' });
		expect(drawerDifference(15_500, 15_600).words).toBe('Over');
		expect(drawerDifference(15_500, 15_500)).toEqual({ cents: 0, tone: 'ok', words: 'Balanced' });
	});
	it('property: expected = float + cash in − cash out', () => {
		const rand = rng(42);
		for (let t = 0; t < 2000; t++) {
			const float = Math.floor(rand() * 50_000);
			const moves = Array.from({ length: Math.floor(rand() * 20) }, () => ({ cents: Math.floor((rand() - 0.3) * 20_000) }));
			const r = drawerCount(float, moves);
			const ins = moves.filter((m) => m.cents >= 0).reduce((a, m) => a + m.cents, 0);
			const outs = moves.filter((m) => m.cents < 0).reduce((a, m) => a - m.cents, 0);
			expect(r.cashIn).toBe(ins);
			expect(r.cashOut).toBe(outs);
			expect(r.expected).toBe(float + ins - outs);
			const counted = Math.max(0, r.expected + Math.floor((rand() - 0.5) * 1000));
			expect(drawerDifference(r.expected, counted).cents).toBe(counted - r.expected);
		}
	});
	it('refuses a float or a count that isn’t money', () => {
		expect(floatProblem(0)).toBeNull();
		expect(floatProblem(null)).toMatch(/float/);
		expect(floatProblem(10 ** 12)).toMatch(/more than/);
		expect(countedProblem(null)).toMatch(/counted/);
		expect(countedProblem(24_550)).toBeNull();
	});
});

describe('payment methods', () => {
	it('refuses a name that is short, long or taken', () => {
		expect(methodProblem('Gift card', ['Cash'])).toBeNull();
		expect(methodProblem('x', [])).toMatch(/Name/);
		expect(methodProblem('cash', ['Cash'])).toMatch(/already/);
		expect(methodProblem('Stripe', [])).toMatch(/already/);
		expect(methodProblem('a'.repeat(41), [])).toMatch(/40/);
	});
	it('makes a key that isn’t taken', () => {
		expect(methodKey('Gift card', [])).toBe('m_gift_card');
		expect(methodKey('Gift card', ['m_gift_card'])).toBe('m_gift_card_2');
	});
	it('adds up payments by method', () => {
		const r = byMethod([{ method: 'cash', cents: 2500 }, { method: 'card', cents: 1000 }, { method: 'cash', cents: -500 }]);
		expect(r[0]).toEqual({ method: 'cash', count: 2, inCents: 2500, outCents: 500, netCents: 2000 });
		expect(r[1].method).toBe('card');
	});
	it('checks a date range', () => {
		expect(rangeProblem('2026-12-01', '2026-12-31')).toBeNull();
		expect(rangeProblem('2026-12-31', '2026-12-01')).toMatch(/after/);
		expect(rangeProblem('', '2026-12-01')).toMatch(/both/);
		expect(rangeProblem('2020-01-01', '2026-12-01')).toMatch(/two years/);
	});
});
