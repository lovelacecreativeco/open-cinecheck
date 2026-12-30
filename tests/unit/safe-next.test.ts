// After signing in, the app goes only to a path on this site, never to another site however the address is dressed up.
import { describe, expect, it } from 'vitest';
import { safeNext } from '../../src/lib/server/sso';

describe('where sign-in sends you next', () => {
	it('keeps a path on this site, an old one at its place under /admin', () => {
		expect(safeNext('/admin/bookings/4?x=1')).toBe('/admin/bookings/4?x=1');
		expect(safeNext('/bookings/4?x=1')).toBe('/admin/bookings/4?x=1');
		expect(safeNext('/')).toBe('/admin');
	});
	it('refuses another site, written any of the ways a browser would still follow', () => {
		for (const n of ['//example.com/x', '/\\example.com', '/\t/example.com/x', '/\n/example.com/x', '/\r/example.com', 'https://example.com', '/ /example.com', '', null]) expect(safeNext(n)).toBe('/admin');
	});
});
