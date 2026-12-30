// A link that lets somebody on the staff choose their own password, once: for a new person, or one who is locked out.
// Whoever makes it never learns the password, and nobody has to say one out loud.
import { sha256 as sha } from './sha256.ts';
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { targetProblem } from '../permissions.ts';
import type { AutoEmailAnswer } from '../plugin-api.ts';
import { whenText } from '../format.ts';
import { clearTries, hashPassword, passwordProblem, setPassword } from './auth.ts';
import { autoEmail } from './auto-emails.ts';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { holderOfStaff, knownPermissions } from './roles.ts';

/** How long a link works: over a weekend. */
export const LINK_HOURS = 72;


/** A new password nobody knows, for an account whose owner chooses theirs by link. */
export const unknownPassword = (): Promise<string> => hashPassword(randomBytes(32).toString('base64url'));

/**
 * Makes a link for someone, in place of any they had, and emails it when email is on and that email is.
 * @param by Who makes it. The link works only while they may manage that person.
 * @param origin This program's own address, for the link.
 * @returns The link, once, and what became of the email. Null when that person isn't here.
 */
export async function givePasswordLink(staffId: number, by: number, origin: string, now = new Date(), s?: Store): Promise<{
	link: string; until: string; name: string; email: string; did: AutoEmailAnswer['did']
}
	| null> {
	const st = await get<{ name: string; email: string; password_hash: string }>(sql`SELECT name, email, password_hash FROM staff WHERE id = ${staffId} AND removed_at IS NULL`, s);
	if (!st) return null;
	const token = randomBytes(32).toString('base64url'), until = new Date(now.getTime() + LINK_HOURS * 3600_000);
	await run(
		sql`INSERT INTO password_links (staff_id, token_hash, was_hash, made_by, created_at, expires_at) VALUES (${staffId}, ${sha(token)}, ${sha(st.password_hash)}, ${by}, ${now.toISOString()}, ${until.toISOString()})
		    ON CONFLICT (staff_id) DO UPDATE SET token_hash = excluded.token_hash, was_hash = excluded.was_hash, made_by = excluded.made_by, created_at = excluded.created_at, expires_at = excluded.expires_at`,
		s
	);
	await audit('password_link', 'staff', staffId, {}, by, s);
	const link = `${origin}/admin/signin/password/${token}`;
	const r = await autoEmail(
		'core.choose_password',
		{ to: st.email, kind: 'staff_password', secret: true, until, about: { entity: 'staff', id: staffId }, values: { link, name: st.name, until: whenText(until) } },
		by, s
	);
	return { link, until: until.toISOString(), name: st.name, email: st.email, did: r.did };
}

/**
 * Whose link this is, if it still works. Looking doesn't use it up: a mail program may open it before the person does.
 * @returns Null when it was used, ran out or was replaced, when their password has changed since, or when whoever made it
 * has left or may no longer manage this person.
 */
export async function personOfLink(token: string, now = new Date(), s?: Store): Promise<{ id: number; name: string; email: string } | null> {
	if (!/^[\w-]{43}$/.test(token)) return null;
	const r = await get<{ id: number; name: string; email: string; password_hash: string; was_hash: string; made_by: number }>(
		sql`SELECT st.id, st.name, st.email, st.password_hash, p.was_hash, p.made_by FROM password_links p JOIN staff st ON st.id = p.staff_id
		    WHERE p.token_hash = ${sha(token)} AND p.expires_at > ${now.toISOString()} AND st.removed_at IS NULL`,
		s
	);
	if (!r || sha(r.password_hash) !== r.was_hash) return null;
	const maker = await holderOfStaff(r.made_by, s), them = await holderOfStaff(r.id, s);
	if (!maker || !them || !(maker.all || maker.perms.includes('staff')) || targetProblem(maker, them, await knownPermissions(s))) return null;
	return { id: r.id, name: r.name, email: r.email };
}

/**
 * Uses a link up and sets the password. Everywhere they were signed in is signed out.
 * @returns Who it was, or what to put right. `gone` when the link no longer works.
 */
export async function choosePassword(token: string, pw: string, now = new Date(), s?: Store): Promise<{ ok: true; id: number; email: string } | { ok: false; gone: boolean; message: string }> {
	const wrong = passwordProblem(pw);
	if (wrong) return { ok: false, gone: false, message: wrong };
	return immediate(async () => {
		// Asked again inside the write: of two presses at once, one sets it.
		const who = await personOfLink(token, now, s);
		if (!who) return { ok: false as const, gone: true, message: 'This link doesn’t work any more.' };
		await run(sql`DELETE FROM password_links WHERE staff_id = ${who.id} OR expires_at <= ${nowIso()}`, s);
		await setPassword(who.id, pw, undefined, s);
		clearTries(who.email);
		await audit('password_chosen', 'staff', who.id, {}, who.id, s);
		return { ok: true as const, id: who.id, email: who.email };
	}, s);
}

/** Who has a link that still waits for them, for the list of people. */
export async function linksWaiting(now = new Date(), s?: Store): Promise<Map<number, string>> {
	return new Map((await all<{ staff_id: number; expires_at: string }>(
		sql`SELECT staff_id, expires_at FROM password_links WHERE expires_at > ${now.toISOString()}`, s
	)).map((r) => [Number(r.staff_id), r.expires_at]));
}
