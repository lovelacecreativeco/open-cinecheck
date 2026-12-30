// kiosk-1: a browser locked as a kiosk reaches only its own page (any post to it, a GET only with the lock's own
// query), the unlock page and the app's files. Random addresses and methods, seeded.
import { describe, expect, it } from 'vitest';
import { kioskAllows } from '../../src/lib/server/kiosk.ts';

function rng(seed: number) {
	return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}
const PATHS = ['/', '/admin', '/bookings/1', '/p/lab-checkin/kiosk', '/kiosk', '/admin/settings', '/admin/settings/plugins', '/admin/p/lab-checkin', '/admin/p/lab-checkin/kiosk', '/admin/p/lab-checkin/manage', '/admin/p/rooms', '/admin/kiosk', '/admin/signin', '/scheme', '/admin/bookings/1', '/_app/immutable/x.js', '/theme.css', '/admin/p/lab-checkin/kiosk/x', '/admin/p/lab-checkin/kiosks'];
const QUERIES = ['', '?lab=1', '?lab=2', '?lab=1&/act', '?/act', '?lab=1&x=2', '?lab=', '?lab=1&lab=2'];
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'];

describe('kiosk lock', () => {
	it('kiosk-1: a locked browser reaches only its own page, the unlock page and the app files', () => {
		const locked = '/admin/p/lab-checkin/kiosk?lab=1';
		for (let seed = 1; seed <= 20; seed++) {
			const r = rng(seed);
			const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
			for (let i = 0; i < 300; i++) {
				const url = new URL(pick(PATHS) + pick(QUERIES), 'http://x');
				const method = pick(METHODS);
				const ok = kioskAllows(locked, url, method);
				const own = url.pathname === '/admin/p/lab-checkin/kiosk';
				const free = url.pathname === '/admin/kiosk' || url.pathname.startsWith('/_app/') || url.pathname === '/theme.css';
				if (ok && !own && !free) throw new Error(`FAIL kiosk-1: ${method} ${url.pathname}${url.search} let through`);
				if (ok && own && (method === 'GET' || method === 'HEAD') && url.searchParams.get('lab') !== '1') throw new Error(`FAIL kiosk-1: GET ${url.search} changed the locked lab`);
				if (!ok && (free || (own && method !== 'GET' && method !== 'HEAD'))) throw new Error(`FAIL kiosk-1: ${method} ${url.pathname} refused though allowed`);
			}
		}
		expect(true).toBe(true);
	});
});
