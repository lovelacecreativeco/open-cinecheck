// The key that encrypts passwords in Settings and scrambles student IDs. SECRET_KEY in the environment is it when set.
// Without one, a server on a SQLite file makes its own the first time it starts and keeps it beside the database
// (`secret.key`), so a program works with nothing to set up. It is a file, not a row, so a copy of the database alone
// gives nothing away. Once made it is never replaced, and none is made where another key was used before: a server
// started without its SECRET_KEY by mistake must say so, not clear the student IDs that key made. A copy brought back
// from a backup has no key (backups leave it out): an administrator can start with a new one on Settings → Backup
// (startNewKey), which keeps the old file under another name.
// On Postgres the server's folder may not outlive it, so SECRET_KEY is still asked for there.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sql } from 'kysely';
import { get, type Store } from './db.ts';

/** The fewest characters a key may have. */
export const MIN_SECRET_KEY = 16;
const FILE = 'secret.key';

let own = '';
let trouble = '';
/** The key is gone or doesn't fit, and this server could keep a new one: Settings → Backup offers it. */
let lost = false;
/** Were things saved with a key that is gone? Then Settings → Backup offers a new one. */
export const keyIsLost = () => lost && !process.env.SECRET_KEY;

/** The server's key: SECRET_KEY, else its own, else ''. */
export const secretKey = (): string => process.env.SECRET_KEY || own;

const ASK = 'Set SECRET_KEY in the server’s environment (any long random text, at least 16 characters; for example the output of “openssl rand -hex 32”) and restart';
/** Why there is no key to use, or null when there is one. `so`: what it is for ("so passwords can be stored encrypted"). */
export function keyProblem(so: string): string | null {
	const raw = secretKey();
	if (raw.length >= MIN_SECRET_KEY) return null;
	if (raw) return `SECRET_KEY is too short: use at least ${MIN_SECRET_KEY} characters and restart.`;
	if (keyIsLost()) return `${trouble} Or start with a new key: Settings → Backup.`;
	return `${trouble ? `${trouble} ` : ''}${ASK}, ${so}.`;
}

/** What is kept of a key to tell whether it changed: it gives nothing away. */
export const keyFingerprint = (raw: string) =>
	createHmac('sha256', createHash('sha256').update('cinecheck-student-id:' + raw).digest()).update('cinecheck-student-id-fingerprint').digest('hex').slice(0, 24);

/**
 * Where the server keeps its own key: beside the database, but not in it. Null when it can't keep one (Postgres, or a
 * database in memory).
 */
export function ownKeyPath(env: NodeJS.ProcessEnv = process.env): string | null {
	const at = env.DATABASE_PATH || 'data/cinecheck.db';
	return env.DATABASE_URL || at.includes(':memory:') ? null : resolve(dirname(at), FILE);
}

/** Is the key in use the server's own file (Settings → Backup says to keep it with the copies)? */
export const keyIsOwn = () => !process.env.SECRET_KEY && !!own;

/**
 * At start, before anything reads the key: find the server's own, or make it. Says where the key comes from.
 * @param anew Make a new one although the old one was in use.
 * @returns `env` for SECRET_KEY, `own` for the server's file, `made` for a file written now, `none` when there is no
 *   place for one.
 */
export async function loadOwnKey(s?: Store, anew = false): Promise<'env' | 'own' | 'made' | 'none'> {
	own = '';
	trouble = '';
	lost = false;
	if (process.env.SECRET_KEY) return 'env';
	const path = ownKeyPath();
	if (!path) return 'none';
	const used = anew ? undefined : (await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'student_key_fp'`, s))?.value;
	const other = `This server was using another key before, and it isn’t here now. Whoever runs the server can put back its SECRET_KEY, or the ${FILE} file that was beside the database, and restart.`;
	try {
		let made = false;
		if (!existsSync(path)) {
			if (used) {
				trouble = other;
				lost = true;
				return 'none';
			}
			mkdirSync(dirname(path), { recursive: true });
			// Written whole under another name first, then given its name, which never replaces a file: two servers
			// starting at once end up with one key, and neither reads it half written.
			const draft = `${path}.${randomBytes(6).toString('hex')}`;
			try {
				const f = openSync(draft, 'wx', 0o600);
				writeSync(f, randomBytes(32).toString('hex') + '\n');
				fsyncSync(f);
				closeSync(f);
				try {
					linkSync(draft, path);
					made = true;
				} catch (e) {
					// A disk without links (some shared folders): rename, if nobody got there first.
					if ((e as NodeJS.ErrnoException).code !== 'EEXIST' && !existsSync(path)) {
						renameSync(draft, path);
						made = true;
					}
				}
			} finally {
				rmSync(draft, { force: true });
			}
		}
		const key = readFileSync(path, 'utf8').trim();
		if (key.length < MIN_SECRET_KEY) {
			trouble = `The server’s own key file (${FILE}, beside the database) is damaged. Whoever runs the server can put a copy of it back and restart.`;
			lost = true;
			return 'none';
		}
		if (used && used !== keyFingerprint(key)) {
			trouble = other;
			lost = true;
			return 'none';
		}
		own = key;
		return made ? 'made' : 'own';
	} catch (e) {
		console.error('[key] the server couldn’t keep its own key:', (e as Error).message);
		trouble = `The server couldn’t keep a key of its own (${FILE}, beside the database).`;
		return 'none';
	}
}

/** An administrator's "Start with a new key", only when the old one is lost: a file that didn't fit is kept under another
 *  name, and a new key is made. Passwords saved with the old key read as not set, and the student IDs it scrambled are
 *  cleared by checkStudentKey, which the caller runs next. */
export async function startNewKey(s?: Store, now = new Date()): Promise<{ ok: true } | { ok: false; message: string }> {
	const path = ownKeyPath();
	if (!keyIsLost() || !path) return { ok: false, message: 'This server has its key. Nothing was changed.' };
	try {
		if (existsSync(path)) renameSync(path, `${path}.old-${now.toISOString().replace(/[:.]/g, '-')}`);
	} catch (e) {
		console.error('[key] the old key file couldn’t be set aside:', (e as Error).message);
		return { ok: false, message: `The old ${FILE} couldn’t be set aside, so nothing was changed.` };
	}
	const from = await loadOwnKey(s, true);
	return from === 'made' || from === 'own' ? { ok: true } : { ok: false, message: trouble || 'The server couldn’t keep a new key.' };
}
