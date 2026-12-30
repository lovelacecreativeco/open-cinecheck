// The six numbers an authenticator app shows (TOTP, RFC 6238, with what every such app understands: SHA-1, six digits, a
// new code each 30 seconds). Pure: what is kept and who may try is second-step.ts.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_MS = 30_000;

/** A new key for an app, in the letters an app asks for: 160 bits. */
export const newAppKey = (): string => [...randomBytes(32)].map((b) => LETTERS[b & 31]).join('');

function bytes(key: string): Buffer {
	const out: number[] = [];
	let held = 0, bits = 0;
	for (const c of key) {
		held = ((held << 5) | LETTERS.indexOf(c)) & 0xfff;
		bits += 5;
		if (bits >= 8) out.push((held >> (bits -= 8)) & 255);
	}
	return Buffer.from(out);
}

/** The code of one 30 second step. */
export function appCode(key: string, step: number): string {
	const at = Buffer.alloc(8);
	at.writeBigUInt64BE(BigInt(step));
	const h = createHmac('sha1', bytes(key)).update(at).digest(), from = h[19] & 15;
	return String((h.readUInt32BE(from) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Which 30 second step a moment is in. */
export const stepAt = (now: Date) => Math.floor(now.getTime() / STEP_MS);

/**
 * Which step a typed code belongs to: this one, the one before or the one after, since clocks differ a little.
 * @param after The step of the last code that was used. A code works once, and none from before it does.
 * @returns The step, or null when the code is wrong or used.
 */
export function stepOfCode(key: string, typed: string, now: Date, after = 0): number | null {
	const code = typed.replace(/\s/g, '');
	if (!/^\d{6}$/.test(code)) return null;
	const at = stepAt(now);
	for (const step of [at, at - 1, at + 1]) if (step > after && timingSafeEqual(Buffer.from(appCode(key, step)), Buffer.from(code))) return step;
	return null;
}

/** What the QR says to an app: whose key it is and for which program. */
export const appAddress = (key: string, program: string, email: string) => {
	const name = program.replace(/:/g, ' ').trim() || 'CineCheck';
	return `otpauth://totp/${encodeURIComponent(`${name}:${email}`)}?${new URLSearchParams({ secret: key, issuer: name }).toString().replace(/\+/g, '%20')}`;
};
