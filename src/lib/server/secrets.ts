// Secrets an administrator types into Settings (an SMTP password, an API key) are kept encrypted: AES-256-GCM with a
// key made from the server's key (server-key.ts: SECRET_KEY, or the server's own). Without one nothing secret can be
// saved, and the page says how to set it. A secret is never shown back, logged or put in the audit log: pages only learn whether one is
// set. Changing the key makes the stored ones unreadable (they read as not set, and must be typed again).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import { keyProblem, MIN_SECRET_KEY, secretKey } from './server-key.ts';

const PREFIX = 'enc1:';
export { MIN_SECRET_KEY };

function key(): Buffer | null {
	const raw = secretKey();
	return raw.length >= MIN_SECRET_KEY ? createHash('sha256').update('cinecheck-secrets:' + raw).digest() : null;
}

/** Why secrets can't be saved here, or null when they can. */
export const secretsProblem = (): string | null => keyProblem('so passwords and keys can be stored encrypted');

/** Is this a value `seal` made? */
export const isSealed = (v: unknown): v is string => typeof v === 'string' && v.startsWith(PREFIX);

/**
 * Encrypt. Throws when there is no key (callers check secretsProblem first and say it).
 * @throws An Error when there is no key.
 */
export function seal(plain: string): string {
	const k = key();
	if (!k) throw new Error('SECRET_KEY is not set.');
	const iv = randomBytes(12);
	const c = createCipheriv('aes-256-gcm', k, iv);
	const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
	return PREFIX + [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}

/** Decrypt, or null when it can't be (not sealed, SECRET_KEY changed or missing, tampered with). */
export function unseal(v: unknown): string | null {
	if (!isSealed(v)) return null;
	const k = key();
	if (!k) return null;
	try {
		const [iv, tag, body] = v.slice(PREFIX.length).split('.').map((p) => Buffer.from(p, 'base64url'));
		const d = createDecipheriv('aes-256-gcm', k, iv, { authTagLength: 16 });
		d.setAuthTag(tag);
		return Buffer.concat([d.update(body), d.final()]).toString('utf8');
	} catch {
		return null;
	}
}
