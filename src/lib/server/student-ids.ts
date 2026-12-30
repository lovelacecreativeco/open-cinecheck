// Student IDs, kept so nobody can read them back. A school matches people by the ID its own system gives them (a
// roster, a scanned card), but an ID is personal: a database copy must not hand them over. So each ID is stored as a
// keyed hash, HMAC-SHA256 with a key made from the server's key (SECRET_KEY, or the file the server keeps: never the database),
// plus the end of it to show ("•••• 1001": four characters of a long ID, two of one under 8, none under 6, so what
// shows never gives most of a short ID away). The same ID always gives the same key, so it still finds the
// person; without a key no ID is stored, and the page says how to set it. Changing SECRET_KEY means importing
// the IDs again (the old keys no longer match). An ID is never logged or put in the audit log.
import { createHash, createHmac } from 'node:crypto';
import { sql } from 'kysely';
import { audit, get, immediate, run, type Store } from './db.ts';
import { keyFingerprint, keyProblem, MIN_SECRET_KEY, secretKey } from './server-key.ts';
import { normalizeStudentId, studentIdOk } from '../student-id-rules.ts';
import { perPlace } from '../per-place.ts';

export { normalizeStudentId, studentIdOk };

function hmacKey(): Buffer | null {
	const raw = secretKey();
	return raw.length >= MIN_SECRET_KEY ? createHash('sha256').update('cinecheck-student-id:' + raw).digest() : null;
}

/** Why IDs can't be stored here, or null when they can. */
export const studentIdsProblem = (): string | null => keyProblem('so student IDs can be stored scrambled');

/** The stored key for an ID, or null without SECRET_KEY. */
export function studentKey(raw: string): string | null {
	const k = hmacKey();
	return k ? createHmac('sha256', k).update(normalizeStudentId(raw)).digest('hex') : null;
}
/** What is shown of an ID: its last four characters, two of an ID under 8, none of one under 6. */
export function studentHint(raw: string): string {
	const id = normalizeStudentId(raw);
	return id.length >= 8 ? id.slice(-4) : id.length >= 6 ? id.slice(-2) : '';
}

/** An ID turned into what is stored, to carry instead of it ("#k:<key>:<last four>"): a plugin that must keep a list
 *  for a while (a roster waiting to be imported) keeps this, never the ID. Null for a bad ID or without SECRET_KEY. */
export function sealStudentId(raw: string): string | null {
	if (raw.startsWith('#k:')) return refOf(raw) ? raw : null;
	if (!studentIdOk(raw)) return null;
	const key = studentKey(raw);
	return key ? `#k:${key}:${studentHint(raw)}` : null;
}
/** The key and hint of an ID, typed or sealed; null when it is neither. */
function refOf(raw: string): { key: string; hint: string } | null {
	const m = /^#k:([0-9a-f]{64}):([A-Z0-9._/]{0,4})$/.exec(raw);
	if (m) return { key: m[1], hint: m[2] };
	if (!studentIdOk(raw)) return null;
	const key = studentKey(raw);
	return key ? { key, hint: studentHint(raw) } : null;
}

/** Is this an ID that can be stored here (typed or sealed, with a key to scramble it)? */
export const studentIdReadable = (raw: string): boolean => !studentIdsProblem() && !!refOf(raw);

/** The person with this ID (typed, or sealed by sealStudentId), or null. */
export async function findByStudentId(raw: string, s?: Store): Promise<{ id: number; name: string } | null> {
	const key = refOf(raw)?.key;
	if (!key) return null;
	const r = await get<{ id: number; name: string }>(sql`SELECT id, name FROM borrowers WHERE student_key = ${key}`, s);
	return r ? { id: Number(r.id), name: r.name } : null;
}

/**
 * Give a person an ID, or clear it with ''. An ID someone else holds is refused with their name, so staff can see
 * which record is right. Audited with the id of the person only.
 * @param borrowerId The person.
 * @param raw The ID as typed or scanned.
 * @returns What the page may show of it (empty when it was cleared), or why not.
 */
export async function setStudentId(borrowerId: number, raw: string, staffId: number | null, s?: Store): Promise<{ ok: true; hint: string } | { ok: false; message: string }> {
	const clear = !raw.trim();
	const problem = studentIdsProblem();
	if (problem && !clear) return { ok: false, message: problem };
	const ref = clear ? null : refOf(raw);
	if (!clear && !ref) return { ok: false, message: 'A student ID is 3 to 40 letters and digits.' };
	return immediate(async () => {
		const me = await get<{ id: number }>(sql`SELECT id FROM borrowers WHERE id = ${borrowerId}`, s);
		if (!me) return { ok: false as const, message: 'That person isn’t on file any more.' };
		if (clear) {
			await run(sql`UPDATE borrowers SET student_key = NULL, student_hint = '' WHERE id = ${borrowerId}`, s);
			await audit('student_id_cleared', 'borrower', borrowerId, {}, staffId, s);
			return { ok: true as const, hint: '' };
		}
		const { key, hint } = ref!;
		const other = await get<{ id: number; name: string }>(sql`SELECT id, name FROM borrowers WHERE student_key = ${key} AND id <> ${borrowerId}`, s);
		if (other) return { ok: false as const, message: `That student ID belongs to ${other.name}.` };
		await run(sql`UPDATE borrowers SET student_key = ${key}, student_hint = ${hint} WHERE id = ${borrowerId}`, s);
		await audit('student_id_set', 'borrower', borrowerId, {}, staffId, s);
		return { ok: true as const, hint };
	}, s);
}

/** How an ID reads on screen: dots and the end of it; an ID too short to show any of reads "On file". '' for none. */
export const shownStudentId = (hint: string, has = !!hint) => (hint ? `•••• ${hint}` : has ? 'On file (too short to show any of it)' : '');

/** Looking a person up by a typed ID is limited: ten IDs that match nobody in a minute, per staff account, and then a
 *  short pause until that minute is up. Knowing the shown end of an ID, the rest could otherwise be found by trying;
 *  ten a minute makes that take days, while a counter worker scanning a queue of students not on file yet is held up
 *  for a minute at most. In memory: a restart clears it. Setting an ID on someone's page counts too (a clash names
 *  who holds it). */
const misses = perPlace(() => new Map<number, { n: number; until: number }>());
/** How many IDs that match nobody one staff account may try in a minute: a list of guesses gets nowhere. */
export const ID_MISSES = 10;
/** How long those are counted together. */
export const ID_WINDOW_MS = 60_000;
/** May this account look up another student ID now? */
export function studentIdTriesLeft(staffId: number, now = Date.now()): boolean {
	const m = misses.get(staffId);
	return !m || m.until <= now || m.n < ID_MISSES;
}
/** Counts an ID that matched nobody. */
export function noteStudentIdMiss(staffId: number, now = Date.now()) {
	const m = misses.get(staffId);
	if (!m || m.until <= now) {
		misses.set(staffId, { n: 1, until: now + ID_WINDOW_MS });
		if (misses.size > 5_000) for (const [k, v] of misses) if (v.until <= now) misses.delete(k);
	} else m.n++;
}
/** A clash on saving, after too many lookups that missed: the ID is still refused, without naming who has it. */
export const HIDDEN_HOLDER = 'Someone else on file has that student ID. Who it is isn’t shown for the next minute, after too many student IDs that matched nobody; find them by name.';
/** What is said when there were too many. */
export const TOO_MANY_ID_TRIES = 'Too many student IDs that matched nobody in the last minute. Wait a minute, or find them by name.';

/**
 * When SECRET_KEY changes, every stored ID stops matching, and a roster import would then refuse each person ("on
 * file with another student ID"). So a fingerprint of the key (a keyed hash of a fixed word, which gives nothing
 * away) is kept; at start, a different one clears the dead IDs once and says so, and importing the rosters again
 * gives everyone theirs back. Returns how many were cleared.
 * @returns How many were cleared.
 */
export async function checkStudentKey(s?: Store): Promise<number> {
	if (!hmacKey()) return 0;
	const fp = keyFingerprint(secretKey());
	const stored = (await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'student_key_fp'`, s))?.value;
	if (stored === fp) return 0;
	return immediate(async () => {
		let n = 0;
		if (stored) {
			n = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM borrowers WHERE student_key IS NOT NULL`, s))?.n ?? 0);
			await run(sql`UPDATE borrowers SET student_key = NULL, student_hint = '' WHERE student_key IS NOT NULL`, s);
			if (n) {
				await run(sql`INSERT INTO settings (key, value) VALUES ('student_ids_reset', ${JSON.stringify({ at: new Date().toISOString(), n })}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, s);
				await audit('student_ids_cleared', 'program', null, { count: n, why: 'SECRET_KEY changed' }, null, s);
			}
		}
		await run(sql`INSERT INTO settings (key, value) VALUES ('student_key_fp', ${fp}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, s);
		return n;
	}, s);
}

/** Said on the People page after a key change cleared IDs, until an administrator dismisses it. */
export async function studentIdsReset(s?: Store): Promise<{ at: string; n: number } | null> {
	const v = (await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'student_ids_reset'`, s))?.value;
	try {
		const j = v ? (JSON.parse(v) as { at: string; n: number }) : null;
		return j && typeof j.at === 'string' && Number.isFinite(j.n) ? j : null;
	} catch {
		return null;
	}
}
