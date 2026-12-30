// Tax rates exact to three decimals: 8.875% was kept as 888 basis points and taxed $1,000.00 as
// $88.80. The rate is kept in thousandths of a percent, the tax rounds half up to the cent, the label says the rate
// as typed, and a rate with more decimals than three is refused in words, never rounded away.
import { describe, expect, it } from 'vitest';
import { mpPercent, rateMp, sumLines, sumLinesAt, taxAtMp, taxLabel, taxLabelMp, taxRateProblem, toMp } from '../../src/plugins/pricing/totals';

describe('exact tax rates', () => {
	it('8.875% of $1,000.00 is $88.75, and the label says 8.875%', () => {
		expect(toMp(8.875)).toBe(8875);
		expect(sumLinesAt([100000], toMp(8.875), 'USD')).toEqual({ amounts: [100000], subtotal: 100000, tax: 8875, total: 108875 });
		expect(taxLabelMp(toMp(8.875))).toBe('Tax (8.875%)');
	});
	it('7.25%: $1,000.00 gives $72.50; $10.00 gives $0.725, rounded half up to $0.73', () => {
		expect(sumLinesAt([100000], toMp(7.25), 'USD').tax).toBe(7250);
		expect(taxAtMp(1000, toMp(7.25))).toBe(73);
		expect(taxAtMp(1000, toMp(7.24))).toBe(72);
		expect(taxLabelMp(toMp(7.25))).toBe('Tax (7.25%)');
	});
	it('older rates in hundredths of a percent read the same as before', () => {
		expect(rateMp(null, 825)).toBe(8250);
		expect(rateMp(8875, 888)).toBe(8875);
		expect(rateMp(null, null)).toBeNull();
		expect(sumLines([30000, 1999, -500], 825, 'USD')).toEqual(sumLinesAt([30000, 1999, -500], 8250, 'USD'));
		expect(taxLabel(825)).toBe('Tax (8.25%)');
		expect(mpPercent(10000)).toBe('10%');
		expect(mpPercent(7500)).toBe('7.5%');
		expect(taxLabelMp(null)).toBe('Tax');
	});
	it('no tax on a negative subtotal, and none at a negative rate', () => {
		expect(taxAtMp(-5000, 8875)).toBe(0);
		expect(taxAtMp(5000, -100)).toBe(0);
	});
	it('a rate with more than three decimals is refused in words', () => {
		expect(taxRateProblem('8.875')).toBeNull();
		expect(taxRateProblem('8.8750')).toBeNull();
		expect(taxRateProblem('8.8755')).toMatch(/at most 3 decimals/);
		expect(taxRateProblem('abc')).toMatch(/number/);
	});
});
