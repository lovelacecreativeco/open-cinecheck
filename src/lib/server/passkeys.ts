// Passkeys (WebAuthn): what a browser sends back when a person makes one or signs in with it, checked with node's own
// crypto. No certificate of the device is asked for: whoever makes a passkey is signed in already, and any device will do.
// Pure but for the questions, which are signed here and answered once (second-step.ts keeps which were).
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify, type KeyObject } from 'node:crypto';
import { secretKey } from './server-key.ts';

const MINUTES = 5;
const HERE = randomBytes(32).toString('hex');
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest();
const mark = (text: string) => createHmac('sha256', secretKey() || HERE).update(`passkey|${text}`).digest('base64url').slice(0, 32);

/**
 * A question for the browser's passkey to sign. It says itself until when it counts and what for, so nothing is written
 * down for somebody who only opens the page.
 * @param what `in` for signing in, `add:<staff id>` for a new passkey.
 */
export function askPasskey(what: string, now = new Date()): string {
	const said = `${now.getTime() + MINUTES * 60_000}.${randomBytes(16).toString('base64url')}`;
	return Buffer.from(`${said}.${mark(`${what}|${said}`)}`).toString('base64url');
}
/** Until when a question counts, when it is one of ours for this; null otherwise. */
function questionUntil(question: string, what: string, now: Date): Date | null {
	const [until, rand, sign] = Buffer.from(question, 'base64url').toString().split('.');
	if (!until || !rand || !sign) return null;
	const want = Buffer.from(mark(`${what}|${until}.${rand}`)), got = Buffer.from(sign);
	return want.length === got.length && timingSafeEqual(want, got) && Number(until) > now.getTime() ? new Date(Number(until)) : null;
}

/** What the browser sends, each part in base64url. `key` comes with a new passkey, `signature` with a sign-in. */
export interface PasskeyAnswer { id: string; client: string; device: string; key?: string; signature?: string }
/** Reads the answer a page posted. Null when it isn't one. */
export function readAnswer(text: string): PasskeyAnswer | null {
	try {
		const a = JSON.parse(text.slice(0, 20_000)) as Record<string, unknown>;
		for (const k of ['id', 'client', 'device']) if (typeof a[k] !== 'string' || !a[k]) return null;
		return { id: String(a.id), client: String(a.client), device: String(a.device), key: String(a.key ?? ''), signature: String(a.signature ?? '') };
	} catch {
		return null;
	}
}

/** The address the program is opened at: a passkey belongs to it and works nowhere else. */
export interface Place { origin: string; host: string }
/** Can a browser make a passkey here? Only over https or on this computer, and never at a bare number. */
export const passkeysWork = (url: URL): boolean =>
	(url.protocol === 'https:' || url.hostname === 'localhost') && !/^[\d.]+$|^\[/.test(url.hostname);

/** What both kinds of answer must be: to our question, from our address, by a person the device knew. */
function said(a: PasskeyAnswer, type: 'webauthn.create' | 'webauthn.get', what: string, at: Place, now: Date): { question: string; until: Date; device: Buffer; count: number } | null {
	let c: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
	try { c = JSON.parse(Buffer.from(a.client, 'base64url').toString()); } catch { return null; }
	if (!c || c.type !== type || c.origin !== at.origin || c.crossOrigin === true || typeof c.challenge !== 'string') return null;
	const until = questionUntil(c.challenge, what, now), device = Buffer.from(a.device, 'base64url');
	if (!until || device.length < 37 || !timingSafeEqual(device.subarray(0, 32), sha(at.host))) return null;
	// Bit 0: somebody was there. Bit 2: the device checked who (a finger, a face, its PIN), so this is two steps by itself.
	if ((device[32] & 5) !== 5) return null;
	return { question: c.challenge, until, device, count: device.readUInt32BE(33) };
}

/** A key a passkey may have: the kinds the page asks for, and no weak one. */
function readKey(spki: string): KeyObject | null {
	try {
		const k = createPublicKey({ key: Buffer.from(spki, 'base64url'), format: 'der', type: 'spki' }), d = k.asymmetricKeyDetails ?? {};
		const fine = k.asymmetricKeyType === 'ed25519' || (k.asymmetricKeyType === 'ec' && d.namedCurve === 'prime256v1') || (k.asymmetricKeyType === 'rsa' && (d.modulusLength ?? 0) >= 2048);
		return fine ? k : null;
	} catch {
		return null;
	}
}

/**
 * A new passkey, as the browser made it for somebody who is signed in.
 * @param staffId Whose question it has to answer.
 * @returns What to keep of it, or null when anything about it is wrong.
 */
export function newPasskey(a: PasskeyAnswer, staffId: number, at: Place, now = new Date()): { credential: string; key: string; count: number; question: string; until: Date } | null {
	const s = said(a, 'webauthn.create', `add:${staffId}`, at, now);
	if (!s || !(s.device[32] & 64) || s.device.length < 55 || !a.key || !readKey(a.key)) return null;
	const n = s.device.readUInt16BE(53), credential = s.device.subarray(55, 55 + n).toString('base64url');
	if (!n || n > 1023 || credential !== a.id) return null;
	return { credential, key: a.key, count: s.count, question: s.question, until: s.until };
}

/**
 * A sign-in with a passkey we know.
 * @param kept Its public key and its last count.
 * @returns Its new count and the question it answered, or null when the signature or anything else is wrong.
 */
export function passkeyAnswered(a: PasskeyAnswer, kept: { key: string; count: number }, at: Place, now = new Date()): { count: number; question: string; until: Date } | null {
	const s = said(a, 'webauthn.get', 'in', at, now), key = readKey(kept.key);
	if (!s || !key || !a.signature) return null;
	const over = Buffer.concat([s.device, sha(Buffer.from(a.client, 'base64url'))]);
	try {
		if (!verify(key.asymmetricKeyType === 'ed25519' ? null : 'sha256', over, key, Buffer.from(a.signature, 'base64url'))) return null;
	} catch {
		return null;
	}
	// A device that counts its sign-ins never goes back: one that does is a copy. Most passkeys always say 0.
	if (s.count && kept.count && s.count <= kept.count) return null;
	return { count: s.count, question: s.question, until: s.until };
}
