// Where an item is, in words: the list, the item's page and their pills all read it from item-where.ts. Cases are
// worked by hand for a program in New York; "now" is Wednesday, December 23, 2026, 2 PM there (19:00 UTC).
import { beforeAll, describe, expect, it } from 'vitest';
import { setZone } from '../../src/lib/format';
import { dueLong, dueShort, isLate, shownStatus } from '../../src/lib/item-where';

beforeAll(() => setZone('America/New_York'));
const now = new Date('2026-12-23T19:00:00Z');
const out = (return_at: string, status = 'in_service') => ({ status, out_to: 'Ada Park', return_at });

describe('the status a pill shows', () => {
	it('out gear says Out or Overdue, whatever is stored; the rest says what is stored', () => {
		expect(shownStatus(out('2026-12-24T19:00:00Z'), now)).toBe('out');
		expect(shownStatus(out('2026-12-23T18:59:59Z'), now)).toBe('overdue');
		// Sent to maintenance, or marked lost, while somebody still has it.
		expect(shownStatus(out('2026-12-24T19:00:00Z', 'maintenance'), now)).toBe('out');
		expect(shownStatus(out('2026-12-23T18:00:00Z', 'lost'), now)).toBe('overdue');
		expect(shownStatus({ status: 'in_service', out_to: null, return_at: null }, now)).toBe('in_service');
		expect(shownStatus({ status: 'lost' }, now)).toBe('lost');
	});
	it('late starts the moment after it is due, and never for gear that is here', () => {
		expect(isLate(out('2026-12-23T19:00:00Z'), now)).toBe(false);
		expect(isLate(out('2026-12-23T18:59:59.999Z'), now)).toBe(true);
		expect(isLate({ status: 'in_service', out_to: null, return_at: '2020-01-01T00:00:00Z' }, now)).toBe(false);
	});
});

describe('when it comes back', () => {
	it('is short in a list', () => {
		expect(dueShort('2026-12-23T20:00:00Z', now)).toBe('due 3 PM');
		expect(dueShort('2026-12-23T20:30:00Z', now)).toBe('due 3:30 PM');
		expect(dueShort('2026-12-24T14:00:00Z', now)).toBe('due tomorrow');
		expect(dueShort('2026-12-29T14:00:00Z', now)).toBe('due Tue');
		// A week away is a date: "due Wed" on a Wednesday would read as today.
		expect(dueShort('2026-12-30T14:00:00Z', now)).toBe('due Dec 30');
		expect(dueShort('2027-12-24T14:00:00Z', now)).toBe('due Dec 24, 2027');
	});
	it('says how late', () => {
		expect(dueShort('2026-12-23T14:00:00Z', now)).toBe('late since 9 AM');
		expect(dueShort('2026-12-22T23:00:00Z', now)).toBe('1 day late');
		expect(dueShort('2026-12-20T14:00:00Z', now)).toBe('3 days late');
	});
	it('counts days in the program’s zone, not UTC', () => {
		// 2 AM UTC on the 24th is still 9 PM on the 23rd in New York: today.
		expect(dueShort('2026-12-24T02:00:00Z', now)).toBe('due 9 PM');
	});
	it('is whole on the item’s page', () => {
		expect(dueLong('2026-12-25T20:00:00Z', now)).toBe('Due back Fri, Dec 25, 3 PM, in 2 days');
		expect(dueLong('2026-12-23T20:00:00Z', now)).toBe('Due back Wed, Dec 23, 3 PM, today');
		expect(dueLong('2026-12-21T14:00:00Z', now)).toBe('Was due Mon, Dec 21, 9 AM, 2 days late');
		expect(dueLong('2026-12-23T14:00:00Z', now)).toBe('Was due Wed, Dec 23, 9 AM, late today');
	});
});
