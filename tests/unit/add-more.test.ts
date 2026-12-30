// Adding gear to a booking that already holds some: the refusal names what more can be added, as the add list does.
import { describe, expect, it } from 'vitest';
import { decideSetLine } from '../../src/lib/custody-rules';

describe('adding to a line', () => {
	it('says how many more, not how many in all', () => {
		expect(decideSetLine({ status: 'reserved', lineQty: 2, outNow: 0, qty: 10, free: () => 8 })).toEqual({ ok: false, message: 'Only 6 more free for these dates (this booking already has 2).' });
		expect(decideSetLine({ status: 'reserved', lineQty: 2, outNow: 0, qty: 3, free: () => 2 })).toEqual({ ok: false, message: 'No more free for these dates (this booking already has 2).' });
		expect(decideSetLine({ status: 'reserved', lineQty: 0, outNow: 0, qty: 3, free: () => 2 })).toEqual({ ok: false, message: 'Only 2 free for these dates.' });
		expect(decideSetLine({ status: 'reserved', lineQty: 2, outNow: 0, qty: 8, free: () => 8 })).toEqual({ ok: true });
	});
});
