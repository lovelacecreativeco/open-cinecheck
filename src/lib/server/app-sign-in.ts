// Signing in from a phone or another app (opencinecheck.com/docs/developers/api, "A person signs in"). Someone signed in on the web asks for a code;
// the app sends it once and gets a token of its own. The token is a session in the same table as the browser's, so
// everything that ends a person's sessions (removing them, a new password, "sign out my other devices") ends it too. A
// browser's session never opens the API and an app's token is never a cookie: each is looked up as what it is.
import { sha256 as sha } from './sha256.ts';
import { randomBytes, randomInt } from 'node:crypto';
import { sql } from 'kysely';
import { all, audit, get, immediate, run, type Store } from './db.ts';
import { holderFor } from './roles.ts';
import { can } from '../permissions.ts';
import type { ApiPerson } from '../plugin-api.ts';

/** How long a code may be typed, and how long an app stays signed in without being used. */
export const CODE_MINUTES = 10;
/** How many days a phone app stays signed in. */
export const APP_DAYS = 90;
const DAY = 86400_000;
/** No letter or digit that reads as another (0 O, 1 I L, U). */
const LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 10;
/** What an app's token looks like. Anything else is turned away before the database is asked. */
export const APP_TOKEN = /^cca_[A-Za-z0-9_-]{43}$/;
/** A code as typed: capitals or not, with or without its dash or spaces. */
const plainCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A new code for this person. The one they asked for before stops working. */
export async function makeAppCode(staffId: number, now = new Date(), s?: Store): Promise<{ code: string; minutes: number }> {
	const code = Array.from({ length: CODE_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join('');
	await immediate(async () => {
		await run(sql`DELETE FROM app_codes WHERE staff_id = ${staffId} OR expires_at <= ${now.toISOString()}`, s);
		await run(sql`INSERT INTO app_codes (code_hash, staff_id, expires_at) VALUES (${sha(code)}, ${staffId}, ${new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString()})`, s);
	}, s);
	return { code: `${code.slice(0, 5)}-${code.slice(5)}`, minutes: CODE_MINUTES };
}

/**
 * Exchange a code for a token, once. Null for a code that is wrong, used or too old, without saying which.
 * @param code As typed, dashes or not.
 * @param device What the app calls itself, for the list a person turns apps off in.
 * @returns The token, which is kept only as a hash and can't be shown again.
 */
export async function connectApp(code: string, device: string, now = new Date(), s?: Store): Promise<{ token: string; expires: Date; staffId: number } | null> {
	const plain = plainCode(code);
	if (plain.length !== CODE_LENGTH) return null;
	return immediate(async () => {
		const row = await get<{ staff_id: number }>(
			sql`SELECT c.staff_id FROM app_codes c JOIN staff st ON st.id = c.staff_id WHERE c.code_hash = ${sha(plain)} AND c.expires_at > ${now.toISOString()} AND st.removed_at IS NULL`,
			s
		);
		// Taken by deleting it: of two sent at the same moment, one finds it gone.
		if (!row || (await run(sql`DELETE FROM app_codes WHERE code_hash = ${sha(plain)}`, s)).changes !== 1) return null;
		const token = `cca_${randomBytes(32).toString('base64url')}`;
		const expires = new Date(now.getTime() + APP_DAYS * DAY);
		await run(sql`DELETE FROM sessions WHERE app IS NOT NULL AND expires_at <= ${now.toISOString()}`, s);
		await run(
			sql`INSERT INTO sessions (id, staff_id, created_at, expires_at, app, seen_at) VALUES (${sha(token)}, ${row.staff_id}, ${now.toISOString()}, ${expires.toISOString()}, ${device}, ${now.toISOString()})`,
			s
		);
		await audit('app_connected', 'staff', row.staff_id, {}, row.staff_id, s);
		return { token, expires, staffId: row.staff_id };
	}, s);
}

interface StaffRow { id: number; name: string; role: 'admin' | 'staff'; role_id: number | null; role_name: string | null; role_perms: string | null }

/**
 * Who an app's token signs in, with what they may do now (a role changed a minute ago counts at once), or null. Being
 * used puts its end off again.
 * @param token What came in the `Authorization` header.
 * @returns The person and their permissions; null for a token that is wrong, too old or signed out.
 */
export async function staffForApp(token: string, now = new Date(), s?: Store): Promise<ApiPerson | null> {
	if (!APP_TOKEN.test(token)) return null;
	const r = await get<StaffRow & { device: string; seen_at: string }>(
		sql`SELECT st.id, st.name, st.role, st.role_id, r.name AS role_name, r.permissions AS role_perms, se.app AS device, se.seen_at
		    FROM sessions se JOIN staff st ON st.id = se.staff_id LEFT JOIN roles r ON r.id = st.role_id AND r.removed_at IS NULL
		    WHERE se.id = ${sha(token)} AND se.app IS NOT NULL AND se.expires_at > ${now.toISOString()} AND st.removed_at IS NULL`,
		s
	);
	if (!r) return null;
	// Written at most every ten minutes, so a busy app isn't a write on every read.
	if (now.getTime() - Date.parse(r.seen_at) > 10 * 60_000)
		await run(sql`UPDATE sessions SET seen_at = ${now.toISOString()}, expires_at = ${new Date(now.getTime() + APP_DAYS * DAY).toISOString()} WHERE id = ${sha(token)}`, s);
	return asPerson(r, r.device, refOf(sha(token)), s);
}

async function asPerson(r: StaffRow, device: string, session: string, s?: Store): Promise<ApiPerson> {
	const held = await holderFor({ role: r.role, role_id: r.role_name ? r.role_id : null, role_perms: r.role_perms }, s);
	return { id: r.id, name: r.name, role: r.role === 'admin' ? 'Administrator' : r.role_name ?? 'Staff', device, session, permissions: held.perms, can: (perm) => can(held, perm) };
}

/** Somebody on the staff with what they may do now, for work done as them; null when they are no longer on it. */
export async function staffPerson(id: number, s?: Store): Promise<ApiPerson | null> {
	const r = await get<StaffRow>(
		sql`SELECT st.id, st.name, st.role, st.role_id, r.name AS role_name, r.permissions AS role_perms FROM staff st LEFT JOIN roles r ON r.id = st.role_id AND r.removed_at IS NULL WHERE st.id = ${id} AND st.removed_at IS NULL`,
		s
	);
	return r ? asPerson(r, '', '', s) : null;
}

/** What names a connected app on a page: the start of its row's id, which opens nothing. */
const refOf = (id: string) => id.slice(0, 16);

/** An app that is signed in, for the list its person can sign it out from. The token itself is never in it. */
export interface ConnectedApp { ref: string; staffId: number; person: string; device: string; connected_at: string; seen_at: string }
/** The apps signed in now: one person's, or everyone's (null). The last used first. */
export async function connectedApps(staffId: number | null, now = new Date(), s?: Store): Promise<ConnectedApp[]> {
	const rows = await all<{ id: string; staff_id: number; person: string; device: string; created_at: string; seen_at: string }>(
		sql`SELECT se.id, se.staff_id, st.name AS person, se.app AS device, se.created_at, se.seen_at FROM sessions se JOIN staff st ON st.id = se.staff_id
		    WHERE se.app IS NOT NULL AND se.expires_at > ${now.toISOString()} AND st.removed_at IS NULL ${staffId === null ? sql`` : sql`AND se.staff_id = ${staffId}`} ORDER BY se.seen_at DESC, se.id LIMIT 500`,
		s
	);
	return rows.map((r) => ({ ref: refOf(r.id), staffId: r.staff_id, person: r.person, device: r.device, connected_at: r.created_at, seen_at: r.seen_at }));
}

/** Sign one app out: one of this person's own, or anyone's (`owner` null). */
export async function endApp(ref: string, owner: number | null, by: number | null, s?: Store): Promise<boolean> {
	if (!/^[0-9a-f]{16}$/.test(ref)) return false;
	const r = await get<{ id: string; staff_id: number }>(
		sql`SELECT id, staff_id FROM sessions WHERE app IS NOT NULL AND substr(id, 1, 16) = ${ref} ${owner === null ? sql`` : sql`AND staff_id = ${owner}`}`,
		s
	);
	if (!r || !(await run(sql`DELETE FROM sessions WHERE id = ${r.id}`, s)).changes) return false;
	await audit('app_signed_out', 'staff', r.staff_id, { own: r.staff_id === by }, by, s);
	return true;
}

/** Sign every app out and forget codes not used yet: the API is being uninstalled. */
export async function endAllApps(s?: Store): Promise<void> {
	await run(sql`DELETE FROM sessions WHERE app IS NOT NULL`, s);
	await run(sql`DELETE FROM app_codes`, s);
}
