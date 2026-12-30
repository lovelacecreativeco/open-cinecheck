// Passwords, staff sessions and the limit on wrong tries.
import { sha256 as sha } from './sha256.ts';
import { randomBytes, scrypt, timingSafeEqual, createHmac } from 'node:crypto';
import { sql } from 'kysely';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { waitsFor, type Waits } from './second-step.ts';
import { secretKey } from './server-key.ts';
import { perPlace } from '../per-place.ts';

export { networkKey } from './rate.ts';

const KEYLEN = 64;
/** What a password costs to check: OWASP's scrypt setting that keeps to 16 MB a check, so a burst of sign-ins never
 *  fills a small server's memory. Hashes made before 0.26 cost `p: 1`; they still open, and are made again at the
 *  next good sign-in. scripts/reset-admin.mjs writes the same. */
const COST = { N: 16384, r: 8, p: 5 };
/** The longest password read, so nobody can make the server hash a whole upload. */
export const PASSWORD_MAX = 1000;
/** What is wrong with a new password, in words, or null. */
export const passwordProblem = (pw: string) => (pw.length < 10 ? 'Use at least 10 characters.' : pw.length > PASSWORD_MAX ? `Keep it under ${PASSWORD_MAX} characters.` : null);

/** scrypt on Node's worker threads, so checking a password never stalls other pages. */
const derive = (pw: string, salt: Buffer, len: number, cost: typeof COST) =>
	new Promise<Buffer>((ok, no) => scrypt(pw, salt, len, { ...cost, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));

/** A hash as kept: `scrypt$N:r:p$salt$key`, or `scrypt$N$salt$key` from before 0.26. Null for anything else. */
function readHash(stored: string): { cost: typeof COST; salt: Buffer; key: Buffer } | null {
	const [kind, cost = '', salt, key] = stored.split('$');
	const m = /^(\d{4,7})(?::(\d{1,2}):(\d{1,2}))?$/.exec(cost);
	if (kind !== 'scrypt' || !m || !salt || !key) return null;
	return { cost: { N: Number(m[1]), r: Number(m[2] ?? 8), p: Number(m[3] ?? 1) }, salt: Buffer.from(salt, 'base64'), key: Buffer.from(key, 'base64') };
}

/**
 * Turns a password into what is stored: scrypt, with a salt of its own. The cost is stored with it, so it can be
 * raised later without locking anybody out.
 */
export async function hashPassword(pw: string): Promise<string> {
	const salt = randomBytes(16);
	const key = await derive(pw, salt, KEYLEN, COST);
	return `scrypt$${COST.N}:${COST.r}:${COST.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
/** Was this hash made at less than today's cost? */
export const oldHash = (stored: string) => {
	const h = readHash(stored);
	return !!h && h.cost.p < COST.p;
};

/** Is this the password? No account (`null`), an account with no usable hash, and an older, cheaper hash all take the
 *  time a current one does, so how long the answer takes never says who has an account. */
export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
	const h = stored === null ? null : readHash(stored);
	const given = pw.length > PASSWORD_MAX ? '' : pw;
	if (!h) {
		await derive(given, randomBytes(16), KEYLEN, COST);
		return false;
	}
	const got = await derive(given, h.salt, h.key.length, h.cost);
	if (h.cost.p < COST.p) await derive(given, h.salt, KEYLEN, { ...COST, p: COST.p - h.cost.p });
	return pw.length <= PASSWORD_MAX && h.key.length === got.length && timingSafeEqual(h.key, got);
}

/** The cookie that holds a sign-in. */
export const SESSION_COOKIE = 'cc_session';
const SESSION_DAYS = 7;
/** How long somebody has to give their second step after the first. */
const WAIT_MS = 15 * 60_000;

/**
 * Signs somebody in. Only a hash of the token is stored, so a copy of the database opens no session.
 * @param device What it was made on, as `deviceName` says it; their own list of devices shows it.
 * @param passed Their second step was given already: with a passkey, or a moment ago.
 * @returns The token for the cookie, when it ends, and what it still waits for: such a session opens nothing but the page
 *   that asks for the second step, and ends after a quarter of an hour.
 */
export async function createSession(staffId: number, s?: Store, device = '', passed = false): Promise<{ token: string; expires: Date; waits: Waits | null }> {
	const token = randomBytes(32).toString('base64url'), waits = passed ? null : await waitsFor(staffId, s);
	const expires = new Date(Date.now() + (waits ? WAIT_MS : SESSION_DAYS * 86400_000));
	await run(sql`INSERT INTO sessions (id, staff_id, created_at, expires_at, seen_at, device, waits)
		VALUES (${sha(token)}, ${staffId}, ${nowIso()}, ${expires.toISOString()}, ${nowIso()}, ${device.slice(0, 80)}, ${waits})`, s);
	return { token, expires, waits };
}

/** Where a sign-in goes next: on, or to the page that asks for the second step. */
export const afterSignIn = (waits: Waits | null, next: string): string =>
	!waits ? next : `/admin/signin/second${next && next !== '/admin' ? `?next=${encodeURIComponent(next)}` : ''}`;

/** Whose session waits for a second step, and for what. Null for one that is signed in, or ended. */
export async function whoWaits(token: string | undefined, s?: Store): Promise<{ id: number; name: string; email: string; waits: Waits } | null> {
	if (!token) return null;
	return (await get<{ id: number; name: string; email: string; waits: Waits }>(
		sql`SELECT st.id, st.name, st.email, se.waits FROM sessions se JOIN staff st ON st.id = se.staff_id
		    WHERE se.id = ${sha(token)} AND se.app IS NULL AND se.waits IS NOT NULL AND se.expires_at > ${nowIso()} AND st.removed_at IS NULL`, s
	)) ?? null;
}
/** The second step is set up and its backup codes are on the screen: this session goes on when they say they kept them. */
export async function keptStep(token: string, s?: Store): Promise<void> {
	await run(sql`UPDATE sessions SET waits = 'kept' WHERE id = ${sha(token)} AND waits = 'enroll'`, s);
}
/** When this session was started, for what asks to have signed in just now. */
export async function signedInAt(token: string | undefined, s?: Store): Promise<Date | null> {
	const r = token ? await get<{ created_at: string }>(sql`SELECT created_at FROM sessions WHERE id = ${sha(token)} AND waits IS NULL`, s) : undefined;
	return r ? new Date(r.created_at) : null;
}
/** Puts a session that was signed in back to waiting: a kiosk is unlocked by somebody who still owes a second step. */
export async function askAgain(token: string, waits: Waits, s?: Store): Promise<void> {
	await run(sql`UPDATE sessions SET waits = ${waits}, kiosk = NULL, expires_at = ${new Date(Date.now() + WAIT_MS).toISOString()} WHERE id = ${sha(token)}`, s);
}
/**
 * The second step was right: a new session takes the place of the one that waited, with a token of its own.
 * @param from What it has to have been waiting for.
 * @returns Null when it ended in the meantime.
 */
export async function letIn(token: string, from: Waits, s?: Store): Promise<{ id: number; token: string; expires: Date } | null> {
	return immediate(async () => {
		const was = await get<{ staff_id: number; device: string | null }>(
			sql`SELECT staff_id, device FROM sessions WHERE id = ${sha(token)} AND app IS NULL AND waits = ${from} AND expires_at > ${nowIso()}`, s
		);
		if (!was || (await run(sql`DELETE FROM sessions WHERE id = ${sha(token)}`, s)).changes !== 1) return null;
		const next = await createSession(was.staff_id, s, was.device ?? '', true);
		await audit('signin', 'staff', was.staff_id, { second: true }, was.staff_id, s);
		return { id: was.staff_id, token: next.token, expires: next.expires };
	}, s);
}

/**
 * Who a cookie's token belongs to, with their role and the page their screen is locked to.
 * @param token What the cookie holds.
 * @returns Null when it ended, was signed out, still waits for a second step, belongs to an app, or its person was removed.
 */
export async function staffForSession(token: string | undefined, s?: Store) {
	if (!token) return null;
	const id = sha(token), r = (
		await get<{ seen_at: string | null; id: number; name: string; email: string; role: 'admin' | 'staff'; kiosk: string | null; role_id: number | null; role_name: string | null; role_perms: string | null }>(
			sql`SELECT se.seen_at, st.id, st.name, st.email, st.role, se.kiosk, st.role_id, r.name AS role_name, r.permissions AS role_perms
			    FROM sessions se JOIN staff st ON st.id = se.staff_id LEFT JOIN roles r ON r.id = st.role_id AND r.removed_at IS NULL
			    WHERE se.id = ${id} AND se.app IS NULL AND se.waits IS NULL AND se.expires_at > ${nowIso()} AND st.removed_at IS NULL`,
			s
		) ?? null
	);
	if (!r) return null;
	const { seen_at, ...who } = r;
	// "Last used", to the quarter of an hour: not a write for every page.
	if (!seen_at || Date.now() - Date.parse(seen_at) > 15 * 60_000) await run(sql`UPDATE sessions SET seen_at = ${nowIso()} WHERE id = ${id}`, s);
	return who;
}

/** A browser somebody is signed in on. `ref` names it on a page and opens nothing; `here` is the one that asks. */
export interface SignedInOn { ref: string; device: string; since: string; seen_at: string; kiosk: boolean; here: boolean }
/**
 * The browsers this person is signed in on now, this one first, then the last used.
 * @param token The cookie of the browser that asks, which marks its row.
 * @returns At most 100, without the apps connected to the account.
 */
export async function browsersOf(staffId: number, token?: string, s?: Store): Promise<SignedInOn[]> {
	const mine = token ? sha(token) : '';
	const rows = await all<{ id: string; device: string | null; created_at: string; seen_at: string | null; kiosk: string | null }>(
		sql`SELECT id, device, created_at, seen_at, kiosk FROM sessions WHERE staff_id = ${staffId} AND app IS NULL AND waits IS NULL AND expires_at > ${nowIso()} ORDER BY coalesce(seen_at, created_at) DESC, id LIMIT 100`, s
	);
	return rows.map((r) => ({
		ref: r.id.slice(0, 16), device: r.device || 'A browser', since: r.created_at, seen_at: r.seen_at ?? r.created_at, kiosk: !!r.kiosk, here: r.id === mine
	})).sort((a, b) => Number(b.here) - Number(a.here));
}
/** Signs this person out of one of their browsers. False when it is signed out already, or isn't theirs. */
export async function endBrowser(staffId: number, ref: string, s?: Store): Promise<boolean> {
	if (!/^[0-9a-f]{16}$/.test(ref)) return false;
	return (await run(sql`DELETE FROM sessions WHERE staff_id = ${staffId} AND app IS NULL AND substr(id, 1, 16) = ${ref}`, s)).changes > 0;
}

/** Lock this session to a kiosk page, or unlock it (null). Kept on the server, so no cookie can undo it. */
export async function setSessionKiosk(token: string | undefined, target: string | null, s?: Store) {
	if (token) await run(sql`UPDATE sessions SET kiosk = ${target} WHERE id = ${sha(token)}`, s);
}

/** Signs a session out. */
export async function endSession(token: string | undefined, s?: Store) {
	if (token) await run(sql`DELETE FROM sessions WHERE id = ${sha(token)}`, s);
}

/** Is there an administrator? Until there is one, every page leads to setup. */
export const hasAdmin = async (s?: Store) => (await all(sql`SELECT 1 FROM staff WHERE role = 'admin' AND removed_at IS NULL LIMIT 1`, s)).length > 0;

/** Sign-in tries. Ten wrong passwords lock only the browser that typed them (keyed on its own cookie and the email),
 *  so someone else can't keep the right person out. After thirty wrong passwords from one network (an IPv4 address,
 *  or an IPv6 /64), whatever cookie it sends, that network's tries are answered one at a time, 3 s apart, for 15
 *  minutes: guessing from it slows to 20 a minute, and the right password still gets in. Wrong passwords for an email
 *  from anywhere slow its answers the same way, one after another. A line longer than 10 s is refused for now. In
 *  memory: a restart clears it. */
const tries = perPlace(() => new Map<string, { n: number; until: number }>());
const WINDOW = 15 * 60_000;
const NETWORK_MAX = 30;
const trim = (now: number) => {
	if (tries.size > 10_000) for (const [k, v] of tries) if (v.until <= now) tries.delete(k);
};
/**
 * Has this browser typed too many wrong passwords in the last while?
 * @param key This browser's own mark (the cookie `cc_try`) and the email, as the sign-in page puts them together.
 */
export function tooManyTries(key: string): boolean {
	const t = tries.get(key);
	return !!t && t.until > Date.now() && t.n >= 10;
}
/** Counts a wrong password against this browser. */
export function noteFailure(key: string) {
	const now = Date.now();
	const t = tries.get(key);
	if (!t || t.until < now) {
		tries.set(key, { n: 1, until: now + WINDOW });
		trim(now);
	} else t.n++;
}
/** A try is counted when it starts and taken back when the password was right: counted at the end, a hundred sent at
 *  once would all be answered before the first one counted. */
export function forgiveTry(key: string) {
	const t = tries.get(key);
	if (t && --t.n <= 0) tries.delete(key);
}
const queue = perPlace(() => new Map<string, number>());
/** A line for one key: each answer `step` ms after the one before it; null when the line is over 10 s. */
export function line(key: string, step: number, now: number): number | null {
	const at = Math.max(now, queue.get(key) ?? 0) + step;
	if (at - now > 10_000) return null;
	queue.set(key, at);
	if (queue.size > 10_000) for (const [k, v] of queue) if (v <= now) queue.delete(k);
	return at - now;
}
/** How long this network's next try waits: 0 until it has had thirty wrong passwords, then 3 s after the one before. */
export function networkWaitMs(net: string, now = Date.now()): number | null {
	const t = tries.get(net);
	if (!t || t.until < now || t.n < NETWORK_MAX) return 0;
	return line(net, 3000, now);
}
/** When this email's next sign-in may be answered: each wrong password so far (past three) adds 300 ms, at most 3 s,
 *  after the one before it, so parallel tries queue. Null when the queue is over 10 s: refuse instead of waiting. */
export function slowdownMs(email: string, now = Date.now()): number | null {
	const t = tries.get(`email|${email}`);
	if (!t || t.until < now) return 0;
	const step = Math.min(3000, Math.max(0, t.n - 3) * 300);
	return step ? line(email, step, now) : 0;
}
/** A browser that has signed in to this account before carries a mark for it (an HMAC of the email, kept in a
 *  cookie at a good sign-in); it skips that email's line, so a stranger's wrong passwords can't keep the owner out. */
const RANDOM_SALT = randomBytes(32).toString('hex');
/**
 * The cookie that says a browser has signed in here before. A known browser still gets in while somebody else is
 * guessing at the account.
 */
export const KNOWN_COOKIE = 'cc_known';
/**
 * The mark in that cookie for one email. It is signed with the server's key, so it can't be made up, and it names
 * nobody.
 */
export function knownMark(email: string): string {
	return createHmac('sha256', secretKey() || RANDOM_SALT).update(`known|${email.toLowerCase()}`).digest('base64url').slice(0, 22);
}
/** Is this browser known for this email? The cookie holds up to five marks, joined by dots. */
export function knownBrowser(cookie: string | undefined, email: string): boolean {
	return !!cookie && cookie.split('.').includes(knownMark(email));
}
/** The cookie after a good sign-in: this email's mark first, at most five kept. */
export function withKnown(cookie: string | undefined, email: string): string {
	const mark = knownMark(email);
	return [mark, ...(cookie ?? '').split('.').filter((m) => /^[\w-]{22}$/.test(m) && m !== mark)].slice(0, 5).join('.');
}
/** Forgets the wrong tries for an email, after the right password or a new one. */
export function clearTries(email: string) {
	for (const k of [...tries.keys()]) if (k.endsWith(`|${email}`)) tries.delete(k);
	queue.delete(email);
}

/** Sign someone out everywhere else: every session of theirs but this one (none kept when it is someone else's). A
 *  screen locked as a kiosk under their name is one of them. Answers how many ended. */
export async function endOtherSessions(staffId: number, keepToken?: string, s?: Store): Promise<number> {
	return (await run(sql`DELETE FROM sessions WHERE staff_id = ${staffId} AND id <> ${keepToken ? sha(keepToken) : ''}`, s)).changes;
}

/** Change a password and end that person's other sessions. */
export async function setPassword(staffId: number, pw: string, keepToken?: string, s?: Store) {
	await run(sql`UPDATE staff SET password_hash = ${await hashPassword(pw)} WHERE id = ${staffId}`, s);
	if (keepToken) await run(sql`DELETE FROM sessions WHERE staff_id = ${staffId} AND id <> ${sha(keepToken)}`, s);
	else await run(sql`DELETE FROM sessions WHERE staff_id = ${staffId}`, s);
}
