// The second step at sign-in: who needs one, what each person has, and whether what they gave is right. The program decides
// for each role (Settings → Roles); nothing is asked of anybody by itself. A session that still waits for it opens nothing
// (auth.ts), whichever way it was started.
import { randomInt } from 'node:crypto';
import { sql } from 'kysely';
import { appAddress, newAppKey, stepOfCode } from './app-codes.ts';
import { autoEmail } from './auto-emails.ts';
import { all, audit, get, immediate, run, type Store } from './db.ts';
import { newPasskey, passkeyAnswered, readAnswer, type Place } from './passkeys.ts';
import { qrPath } from './qr.ts';
import { seal, secretsProblem, unseal } from './secrets.ts';
import { readSettings, setSetting } from './settings.ts';
import { sha256 as sha } from './sha256.ts';
import { perPlace } from '../per-place.ts';

/** What a started session still waits for. Null: nothing, they are signed in. */
export type Waits = 'code' | 'enroll' | 'kept';
/** How many passkeys one person can have. */
export const PASSKEYS_MAX = 10;
const BACKUPS = 10;
const LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const TRIES = 10, TRY_MS = 15 * 60_000;

/** The switches of the two built-in roles, and whether a sign-in with Google or Microsoft is enough by itself. */
export interface StepRules { admin: boolean; staff: boolean; sso: boolean }
/** Who needs a second step, for the roles that have no row of their own. */
export async function stepRules(s?: Store): Promise<StepRules> {
	const rows = await all<{ key: string; value: string }>(sql`SELECT key, value FROM settings WHERE key IN ('second_step_admin', 'second_step_staff', 'second_step_sso')`, s);
	const on = (k: string) => rows.some((r) => r.key === k && r.value === '1');
	return { admin: on('second_step_admin'), staff: on('second_step_staff'), sso: on('second_step_sso') };
}

/** Does this person's role ask for a second step? */
export async function needsStep(staffId: number, s?: Store): Promise<boolean> {
	const r = await get<{ role: string; mine: number | null }>(
		sql`SELECT st.role, r.second_step AS mine FROM staff st LEFT JOIN roles r ON r.id = st.role_id AND r.removed_at IS NULL WHERE st.id = ${staffId}`, s
	);
	if (!r) return true;
	const rules = await stepRules(s);
	return r.role === 'admin' ? rules.admin : r.mine === null ? rules.staff : Number(r.mine) === 1;
}

/** What one person has set up. */
export interface Steps { app: { since: string; used: string | null; /** The server's key changed since: no code of it can be checked any more. */ lost: boolean } | null; passkeys: Array<{ id: number; name: string; since: string; used: string | null }>; backups: number }
/** What this person has for a second step. Never a key or a code. */
export async function stepsOf(staffId: number, s?: Store): Promise<Steps> {
	const rows = await all<{ id: number; kind: string; name: string; created_at: string; used_at: string | null; app_key: string | null }>(
		sql`SELECT id, kind, name, created_at, used_at, CASE WHEN kind = 'app' THEN secret END AS app_key FROM second_steps WHERE staff_id = ${staffId} ORDER BY id`, s
	);
	const app = rows.find((r) => r.kind === 'app');
	return {
		app: app ? { since: app.created_at, used: app.used_at, lost: unseal(app.app_key ?? '') === null } : null,
		passkeys: rows.filter((r) => r.kind === 'passkey').map((r) => ({ id: r.id, name: r.name || 'A passkey', since: r.created_at, used: r.used_at })),
		backups: rows.filter((r) => r.kind === 'backup').length
	};
}
/** Has this person a second step at all? */
export const hasStep = (x: Steps) => !!x.app || x.passkeys.length > 0;

/** What a new session of this person waits for, before it opens anything. */
export async function waitsFor(staffId: number, s?: Store): Promise<Waits | null> {
	if (hasStep(await stepsOf(staffId, s))) return 'code';
	return (await needsStep(staffId, s)) ? 'enroll' : null;
}

// Wrong codes, counted for each person before they are looked at, so a hundred sent at once count each other. A passkey
// isn't guessed and is never held up. In memory: a restart forgets them.
const wrong = perPlace(() => new Map<number, { n: number; until: number }>());
function mayTry(staffId: number, now: Date): boolean {
	const at = now.getTime(), w = wrong.get(staffId);
	if (!w || w.until <= at) { wrong.set(staffId, { n: 1, until: at + TRY_MS }); return true; }
	return ++w.n <= TRIES;
}

/** Right, or why not in words. */
export type Said = { ok: true } | { ok: false; message: string };
const BACKUP = /^[A-Z2-9]{12}$/;

/**
 * A code somebody typed: from their app, or one of their backup codes, which is then used up.
 * @param typed As they typed it: spaces, dashes and small letters don't matter.
 * @returns Right, or what to say.
 */
export async function codeRight(staffId: number, typed: string, now = new Date(), s?: Store): Promise<Said> {
	if (!mayTry(staffId, now)) return { ok: false, message: 'Too many wrong codes. Wait 15 minutes, or use your passkey if you have one.' };
	const plain = typed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
	let lost = false;
	const right = await immediate(async () => {
		if (BACKUP.test(plain)) {
			const gone = await run(sql`DELETE FROM second_steps WHERE staff_id = ${staffId} AND kind = 'backup' AND secret = ${sha(plain)}`, s);
			if (gone.changes !== 1) return false;
			await audit('backup_code_used', 'staff', staffId, {}, staffId, s);
			return true;
		}
		const app = await get<{ id: number; secret: string; counter: number }>(sql`SELECT id, secret, counter FROM second_steps WHERE staff_id = ${staffId} AND kind = 'app'`, s);
		const key = app ? unseal(app.secret) : null;
		lost = !!app && key === null;
		const step = key ? stepOfCode(key, plain, now, Number(app!.counter)) : null;
		if (step === null) return false;
		return (await run(sql`UPDATE second_steps SET counter = ${step}, used_at = ${now.toISOString()} WHERE id = ${app!.id} AND counter < ${step}`, s)).changes === 1;
	}, s);
	if (right) wrong.delete(staffId);
	if (lost) return { ok: false, message: 'This server has a new key, so it can’t check your app’s codes any more. Use a backup code or a passkey, or ask an administrator to take your second step away.' };
	return right ? { ok: true } : { ok: false, message: 'That code isn’t right, or it was used already. Type the one your app shows now, or a backup code.' };
}

/** Notes a question as answered. False when it was before. */
async function once(question: string, until: Date, now: Date, s?: Store): Promise<boolean> {
	await run(sql`DELETE FROM used_questions WHERE until_at <= ${now.toISOString()}`, s);
	const hash = sha(question);
	if (await get(sql`SELECT 1 AS x FROM used_questions WHERE hash = ${hash}`, s)) return false;
	await run(sql`INSERT INTO used_questions (hash, until_at) VALUES (${hash}, ${until.toISOString()})`, s);
	return true;
}

/**
 * Whose passkey signed this answer. It is both steps at once: the device is something they have, and it checked who they are.
 * @returns The person, or null for a passkey nobody has, a wrong signature, or an answer sent before.
 */
export async function passkeyOf(text: string, at: Place, now = new Date(), s?: Store): Promise<number | null> {
	const a = readAnswer(text);
	if (!a) return null;
	return immediate(async () => {
		const row = await get<{ id: number; staff_id: number; secret: string; counter: number }>(
			sql`SELECT p.id, p.staff_id, p.secret, p.counter FROM second_steps p JOIN staff st ON st.id = p.staff_id WHERE p.kind = 'passkey' AND p.credential = ${a.id} AND st.removed_at IS NULL`, s
		);
		const got = row ? passkeyAnswered(a, { key: row.secret, count: Number(row.counter) }, at, now) : null;
		if (!row || !got || !(await once(got.question, got.until, now, s))) return null;
		await run(sql`UPDATE second_steps SET counter = ${got.count}, used_at = ${now.toISOString()} WHERE id = ${row.id}`, s);
		return row.staff_id;
	}, s);
}

/** Has anybody a passkey? Only then the sign-in page offers one. */
export const anyPasskey = async (s?: Store) => !!(await get(sql`SELECT 1 AS x FROM second_steps WHERE kind = 'passkey' LIMIT 1`, s));

/** The ids of this person's passkeys, for the browser to look for or leave out. */
export const credentialsOf = async (staffId: number, s?: Store) =>
	(await all<{ credential: string }>(sql`SELECT credential FROM second_steps WHERE staff_id = ${staffId} AND kind = 'passkey' ORDER BY id`, s)).map((r) => r.credential);

/** A key for a new app, on its way through the page: the QR, the key to type, and it sealed for this person. */
export interface AppOffer { qr: { path: string; n: number }; key: string; held: string }
/** Offers a new app's key. Nothing is kept until a code from the app proves that it was read. */
export async function offerApp(staff: { id: number; email: string }, now = new Date(), s?: Store): Promise<AppOffer | { problem: string }> {
	const problem = secretsProblem();
	if (problem) return { problem };
	const key = newAppKey();
	return { qr: qrPath(appAddress(key, (await readSettings(s)).name, staff.email)), key: key.match(/.{4}/g)!.join(' '), held: seal(JSON.stringify({ u: staff.id, k: key, e: now.getTime() + 30 * 60_000 })) };
}
/** The offer that came back with a page, for its picture to show again after a wrong code. */
function heldKey(staffId: number, held: string, now: Date): string | null {
	try {
		const h = JSON.parse(unseal(held) ?? 'null') as { u: number; k: string; e: number } | null;
		return h && h.u === staffId && h.e > now.getTime() ? h.k : null;
	} catch {
		return null;
	}
}
/** The same offer again, after a wrong code: the app has read this key, so a new one would be no use to it. */
export async function sameOffer(staff: { id: number; email: string }, held: string, now = new Date(), s?: Store): Promise<AppOffer | null> {
	const key = heldKey(staff.id, held, now);
	return key ? { qr: qrPath(appAddress(key, (await readSettings(s)).name, staff.email)), key: key.match(/.{4}/g)!.join(' '), held } : null;
}

/** Added, with the backup codes when they are new, or why not. */
export type Added = { ok: true; codes: string[] | null } | { ok: false; message: string };
const LATE = 'That took too long. Start again.';

/** Ten new backup codes. The ones before stop working. */
async function newBackups(staffId: number, now: Date, s?: Store): Promise<string[]> {
	const codes = Array.from({ length: BACKUPS }, () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join(''));
	await run(sql`DELETE FROM second_steps WHERE staff_id = ${staffId} AND kind = 'backup'`, s);
	for (const c of codes) await run(sql`INSERT INTO second_steps (staff_id, kind, secret, created_at) VALUES (${staffId}, 'backup', ${sha(c)}, ${now.toISOString()})`, s);
	return codes.map((c) => `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`);
}

/**
 * Adds one, in one transaction with its backup codes.
 * @param first They are at their sign-in and have none: refused when they have one after all, since whoever else has the
 *   password could be the one adding it.
 */
async function add(staffId: number, first: boolean, what: string, now: Date, s: Store | undefined, write: () => Promise<Said>): Promise<Added> {
	const done = await immediate(async (): Promise<Added> => {
		const had = await stepsOf(staffId, s);
		if (first && hasStep(had)) return { ok: false, message: 'You have a second step already. Sign in again and use it.' };
		const r = await write();
		if (!r.ok) return r;
		const codes = had.backups ? null : await newBackups(staffId, now, s);
		await audit('second_step_added', 'staff', staffId, { what, own: true }, staffId, s);
		return { ok: true, codes };
	}, s);
	if (done.ok) await tell(staffId, `${what === 'app' ? 'An authenticator app' : 'A passkey'} was added`, s);
	return done;
}

/** Keeps the app whose key was offered, once a code from it is right. One app for each person: a new one takes its place. */
export async function addApp(staffId: number, held: string, code: string, first: boolean, now = new Date(), s?: Store): Promise<Added> {
	const key = heldKey(staffId, held, now);
	if (!key) return { ok: false, message: LATE };
	if (!mayTry(staffId, now)) return { ok: false, message: 'Too many wrong codes. Wait 15 minutes and try again.' };
	const step = stepOfCode(key, code, now);
	if (step === null) return { ok: false, message: 'That isn’t the code the app shows for this program. Type the one it shows now.' };
	wrong.delete(staffId);
	return add(staffId, first, 'app', now, s, async () => {
		await run(sql`DELETE FROM second_steps WHERE staff_id = ${staffId} AND kind = 'app'`, s);
		await run(sql`INSERT INTO second_steps (staff_id, kind, secret, counter, created_at, used_at) VALUES (${staffId}, 'app', ${seal(key)}, ${step}, ${now.toISOString()}, ${now.toISOString()})`, s);
		return { ok: true };
	});
}

/** Keeps a passkey the browser just made. */
export async function addPasskey(staffId: number, text: string, name: string, at: Place, first: boolean, now = new Date(), s?: Store): Promise<Added> {
	const a = readAnswer(text), got = a ? newPasskey(a, staffId, at, now) : null;
	if (!got) return { ok: false, message: 'The passkey wasn’t made. Try again.' };
	return add(staffId, first, 'passkey', now, s, async () => {
		if (!(await once(got.question, got.until, now, s))) return { ok: false, message: LATE };
		if (await get(sql`SELECT 1 AS x FROM second_steps WHERE credential = ${got.credential}`, s)) return { ok: false, message: 'That passkey is here already.' };
		if ((await stepsOf(staffId, s)).passkeys.length >= PASSKEYS_MAX) return { ok: false, message: `You have ${PASSKEYS_MAX} passkeys. Remove one first.` };
		await run(sql`INSERT INTO second_steps (staff_id, kind, name, secret, credential, counter, created_at)
			VALUES (${staffId}, 'passkey', ${name.slice(0, 60)}, ${got.key}, ${got.credential}, ${got.count}, ${now.toISOString()})`, s);
		return { ok: true };
	});
}

/** New backup codes for somebody who has a second step. */
export async function remakeBackups(staffId: number, now = new Date(), s?: Store): Promise<string[] | null> {
	return immediate(async () => {
		if (!hasStep(await stepsOf(staffId, s))) return null;
		await audit('backup_codes_made', 'staff', staffId, { own: true }, staffId, s);
		return newBackups(staffId, now, s);
	}, s);
}

/**
 * Takes one of a person's own away. The last one stays while their role needs one.
 * @param which `app`, or a passkey's id.
 * @returns Done, or why not in words.
 */
export async function dropStep(staffId: number, which: 'app' | number, s?: Store): Promise<Said> {
	const r = await immediate(async (): Promise<Said> => {
		const had = await stepsOf(staffId, s), left = had.passkeys.filter((p) => p.id !== which).length + (had.app && which !== 'app' ? 1 : 0);
		if (left === had.passkeys.length + (had.app ? 1 : 0)) return { ok: false, message: 'That one is gone already.' };
		if (!left && (await needsStep(staffId, s))) return { ok: false, message: 'Your role needs a second step at sign-in, and this is your only one. Add another first. For a new phone, move the app to it instead.' };
		await run(which === 'app'
			? sql`DELETE FROM second_steps WHERE staff_id = ${staffId} AND kind = 'app'`
			: sql`DELETE FROM second_steps WHERE staff_id = ${staffId} AND kind = 'passkey' AND id = ${which}`, s);
		if (!left) await run(sql`DELETE FROM second_steps WHERE staff_id = ${staffId}`, s);
		await audit('second_step_removed', 'staff', staffId, { what: which === 'app' ? 'app' : 'passkey', own: true }, staffId, s);
		return { ok: true };
	}, s);
	if (r.ok) await tell(staffId, `${which === 'app' ? 'Your authenticator app' : 'A passkey'} was removed`, s);
	return r;
}

/**
 * Takes everything away from somebody who lost their phone, and signs them out everywhere. Whether `by` may do that to
 * them is asked first (`targetProblem`).
 * @returns False when they had none.
 */
export async function clearSteps(staffId: number, by: number, s?: Store): Promise<boolean> {
	const done = await immediate(async () => {
		if (!(await run(sql`DELETE FROM second_steps WHERE staff_id = ${staffId}`, s)).changes) return false;
		await run(sql`DELETE FROM sessions WHERE staff_id = ${staffId}`, s);
		await audit('second_step_reset', 'staff', staffId, {}, by, s);
		return true;
	}, s);
	if (done) { wrong.delete(staffId); await tell(staffId, 'An administrator took your second step away, so you can set up a new one', s); }
	return done;
}

/** Tells the person by email (an automatic email with its own switch): somebody else might have done it. */
async function tell(staffId: number, what: string, s?: Store): Promise<void> {
	const st = await get<{ name: string; email: string }>(sql`SELECT name, email FROM staff WHERE id = ${staffId}`, s);
	if (st) await autoEmail('core.second_step', { to: st.email, kind: 'staff', values: { name: st.name, what } }, null, s).catch((e: Error) => console.error('[email] second step:', e.message));
}

/** What the Roles page saves. */
export interface StepChoice { admin: boolean; staff: boolean; sso: boolean; roles: number[]; /** End the sessions of those who need one from now on. */ now: boolean }
/**
 * Says who needs a second step. Refused when nobody could set up an app: without a key of its own the server can't keep one.
 * @param by Who changes it, who stays signed in.
 * @returns How many people sign in again because of it.
 */
export async function saveStepRules(c: StepChoice, by: number, s?: Store): Promise<{ ok: true; ended: number } | { ok: false; message: string }> {
	const any = c.admin || c.staff || c.roles.length > 0, problem = any ? secretsProblem() : null;
	if (problem) return { ok: false, message: problem };
	return immediate(async () => {
		for (const [k, on] of [['admin', c.admin], ['staff', c.staff], ['sso', c.sso]] as const) await setSetting(`second_step_${k}`, on ? '1' : '0', s);
		for (const r of await all<{ id: number }>(sql`SELECT id FROM roles WHERE removed_at IS NULL`, s))
			await run(sql`UPDATE roles SET second_step = ${c.roles.includes(r.id) ? 1 : 0} WHERE id = ${r.id}`, s);
		let ended = 0;
		if (c.now) for (const p of await all<{ id: number }>(sql`SELECT id FROM staff WHERE removed_at IS NULL AND id <> ${by}`, s))
			if ((await needsStep(p.id, s)) && !hasStep(await stepsOf(p.id, s)) && (await run(sql`DELETE FROM sessions WHERE staff_id = ${p.id}`, s)).changes) ended++;
		await audit('second_step_rules', 'program', null, { admin: c.admin, staff: c.staff, sso: c.sso, roles: c.roles.length, ended }, by, s);
		return { ok: true as const, ended };
	}, s);
}

/** Who has a second step, for the People page. */
export async function whoHasStep(s?: Store): Promise<Set<number>> {
	return new Set((await all<{ staff_id: number }>(sql`SELECT DISTINCT staff_id FROM second_steps WHERE kind <> 'backup'`, s)).map((r) => r.staff_id));
}
