// A small in-memory rate limit for the pages anyone can reach (public plugin pages, incoming posts): at most `max`
// hits per key in `windowMs`. One process; enough to stop a script hammering a page.
import { perPlace } from '../per-place.ts';

/** Requests come through a proxy (it says so in a header) and nothing tells the server to count the visitor behind it,
 *  so every visitor is counted as one. System status says it for an hour after the last such request: anyone can send
 *  that header, so one odd request isn't a warning that stays. */
let proxied = -Infinity;
/** Remembers that requests come through a proxy nobody told the server about. */
export const noteProxy = (h: Headers, now = Date.now()) => { if (!process.env.ADDRESS_HEADER && h.has('x-forwarded-for')) proxied = now; };
/** Are all visitors counted as one, because of such a proxy? System status then says what to set. */
export const countsTheProxy = (now = Date.now()) => now - proxied < 3_600_000;

/** One network: an IPv4 address as it is (an IPv4 address written as IPv6 too), an IPv6 address by its first 64 bits,
 *  since one home or office gets a whole /64. */
export function networkKey(address: string): string {
	const a = address.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
	const v4 = a.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
	if (v4) return `net|${v4[1]}`;
	if (!a.includes(':')) return `net|${a}`;
	const [head, tail = ''] = a.split('::');
	const h = head ? head.split(':') : [];
	const t = a.includes('::') ? (tail ? tail.split(':') : []) : [];
	const all = a.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
	return `net|${all.slice(0, 4).map((x) => (parseInt(x, 16) || 0).toString(16)).join(':')}::/64`;
}

const hits = perPlace(() => new Map<string, { n: number; until: number }>());
let swept = 0;

/**
 * Counts one hit and says whether it is within the limit. Kept in memory: a restart forgets it, and each server counts
 * for itself.
 * @param key What is counted, for example a page's name and the visitor's address.
 */
export function allow(key: string, max: number, windowMs: number, now = Date.now()): boolean {
	const h = hits.get(key);
	if (!h || h.until <= now) {
		hits.set(key, { n: 1, until: now + windowMs });
		// Cleared once a second at most, so a flood of new keys isn't a walk through all of them on every request.
		if (hits.size > 10_000 && Math.abs(now - swept) >= 1000) {
			swept = now;
			for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
		}
		return true;
	}
	h.n++;
	return h.n <= max;
}

/** `allow` for one visitor's network: whichever of its own addresses an IPv6 visitor sends from, it is counted once. */
export const allowFrom = (what: string, address: string, max: number, windowMs: number) => allow(`${what}:${networkKey(address)}`, max, windowMs);
