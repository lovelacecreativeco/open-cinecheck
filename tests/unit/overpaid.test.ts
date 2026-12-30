// Two Pay tabs both paid online: the invoice keeps the money and says, on the PDF too, how much to refund.
import { describe, expect, it } from 'vitest';
import { overpaidCents } from '../../src/plugins/pricing/totals.ts';
import { totalsOf } from '../../src/plugins/pricing/document.ts';

const inv = { subtotal_cents: 9000, tax_cents: 0, total_cents: 9000, paid_cents: 18000, currency: 'USD', status: 'paid' as const, deposit_cents: 0, credited_cents: 0, tax_rate_bp: 0, tax_rate_mp: 0 };

describe('an overpaid invoice', () => {
	it('is overpaid by what was paid beyond the total, less refunds', () => {
		expect(overpaidCents(inv)).toBe(9000);
		expect(overpaidCents({ ...inv, credited_cents: 9000 })).toBe(0);
		expect(overpaidCents({ ...inv, paid_cents: 9000 })).toBe(0);
		expect(overpaidCents({ ...inv, status: 'void' as const })).toBe(0);
	});
	it('prints the amount to refund under the balance', () => {
		const t = totalsOf(inv);
		expect(t.find((r) => r.label === 'Balance due')?.value).toBe('$0.00');
		expect(t.find((r) => r.label === 'Overpaid, to be refunded')?.value).toBe('$90.00');
		expect(totalsOf({ ...inv, paid_cents: 9000 }).some((r) => r.label.startsWith('Overpaid'))).toBe(false);
	});
});
