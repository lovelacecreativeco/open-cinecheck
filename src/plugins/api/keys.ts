// API keys (opencinecheck.com/docs/developers/api): pure rules for scopes, the key's shape, checking it in constant time, and the per-key limit.
import { sha256 as secretHash } from '../../lib/server/sha256.ts';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { ApiScope } from '../../lib/plugin-api.ts';
import { SCOPES, type Scope } from '../../lib/operations/scopes.ts';
export { secretHash };

export { SCOPES, type Scope };

/** Known scopes only, each once, in the list's order: this plugin's, and those other plugins bring. */
export function cleanScopes(v: readonly unknown[], more: readonly ApiScope[] = []): string[] {
	const want = new Set(v.map(String));
	return [...SCOPES, ...more].map((s) => s.key).filter((k) => want.has(k));
}

/** The form field a scope's tick box posts. */
export const scopeField = (k: string) => `scope_${k.replace(':', '_')}`;

/** A key is `cck_<id>_<secret>`: a 12-hex public id the server looks the row up by, and a 48-hex secret only its
 *  SHA-256 of is kept. */
export const KEY_SHAPE = /^cck_([0-9a-f]{12})_([0-9a-f]{48})$/;

export function makeKey(): { kid: string; secret: string; key: string; hash: string } {
	const kid = randomBytes(6).toString('hex');
	const secret = randomBytes(24).toString('hex');
	return { kid, secret, key: `cck_${kid}_${secret}`, hash: secretHash(secret) };
}


/** The key in an `Authorization: Bearer …` header, split, or null for anything else. */
export function bearer(header: string | undefined): { kid: string; secret: string } | null {
	const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '');
	const k = m ? KEY_SHAPE.exec(m[1]) : null;
	return k ? { kid: k[1], secret: k[2] } : null;
}

/** Is this the secret whose hash was kept? Compared in constant time; a stored hash of the wrong shape never matches. */
export function secretMatches(secret: string, storedHash: string): boolean {
	const want = Buffer.from(storedHash, 'hex');
	const got = Buffer.from(secretHash(secret), 'hex');
	return want.length === 32 && got.length === 32 && timingSafeEqual(want, got);
}

/** A sliding count per key: at most `max` requests in `windowMs`. `now` is passed in so tests can move the clock. */
export class Limiter {
	private hits = new Map<string, { n: number; until: number }>();
	constructor(readonly max: number, readonly windowMs: number) {}
	take(key: string, now: number): { ok: boolean; remaining: number; retryAfter: number } {
		let h = this.hits.get(key);
		if (!h || h.until <= now) {
			h = { n: 0, until: now + this.windowMs };
			this.hits.set(key, h);
			if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.until <= now) this.hits.delete(k);
		}
		h.n++;
		return { ok: h.n <= this.max, remaining: Math.max(0, this.max - h.n), retryAfter: Math.max(1, Math.ceil((h.until - now) / 1000)) };
	}
}
