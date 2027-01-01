// A copy of the whole database every night, kept in a folder on the server (opencinecheck.com/docs/hosting/overview, "Backups"). Each copy is
// opened and checked before it counts, and the oldest go once there are enough. Only on SQLite: Postgres is copied
// outside the program with pg_dump. The server's key is never in a copy.
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { sql } from 'kysely';
import { fromWall } from '../format.ts';
import { all, audit, db as here, run, type Store } from './db.ts';
import { job } from './jobs.ts';
import { readSettings, setSetting } from './settings.ts';
import { demoOn } from './place.ts';

/** Our own file names, and only those: nothing else in the folder is listed, handed out or removed. The time is UTC. */
const NAME = /^cinecheck-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.db$/;
/** The fewest and the most copies that can be kept, and how many when nobody chose. */
export const KEEP = { min: 2, max: 90, usual: 14 };
/** The hour of the night when nobody chose one. */
export const USUAL_HOUR = 3;
/** A copy that failed is tried again after this long. */
const AGAIN = 60 * 60_000;

/** One copy in the folder. */
export interface Copy { name: string; at: string; bytes: number }
/** How the nightly copy is set, and where it goes. */
export interface BackupPlan {
	on: boolean; hour: number; keep: number;
	/** The folder on the server. */
	dir: string;
	/** Whether the server's owner named the folder (BACKUP_DIR). */
	named: boolean;
}

/** The database's own file, or null when it isn't a file. */
const dbFile = (env: NodeJS.ProcessEnv) => { const at = env.DATABASE_PATH || 'data/cinecheck.db'; return env.DATABASE_URL || at.includes(':memory:') ? null : resolve(at); };

/**
 * How the nightly copy is set. It is on when the server's owner named a folder for it (`BACKUP_DIR`) and nobody turned
 * it off, or when an administrator turned it on.
 * @returns null when the database isn't one file: then it is copied outside the program.
 */
export async function backupPlan(s?: Store, env: NodeJS.ProcessEnv = process.env): Promise<BackupPlan | null> {
	if (demoOn()) return null; // a visitor's copy lasts an hour, and the server's disk isn't theirs to fill
	const st = s ?? (await here()), file = dbFile(env);
	if (st.dialect !== 'sqlite' || !file) return null;
	const m = new Map((await all<{ key: string; value: string }>(sql`SELECT key, value FROM settings WHERE key IN ('backup_nightly', 'backup_hour', 'backup_keep')`, st)).map((r) => [r.key, r.value]));
	const named = !!env.BACKUP_DIR?.trim(),
		whole = (v: string | undefined, min: number, max: number, usual: number) => (v && /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max ? Number(v) : usual);
	return {
		on: m.has('backup_nightly') ? m.get('backup_nightly') === 'on' : named,
		hour: whole(m.get('backup_hour'), 0, 23, USUAL_HOUR), keep: whole(m.get('backup_keep'), KEEP.min, KEEP.max, KEEP.usual),
		dir: named ? resolve(env.BACKUP_DIR!.trim()) : join(dirname(file), 'backups'), named
	};
}

/**
 * Whether the copies are on another disk than the database: one on the same disk is lost with it.
 * @returns false when it can't be told, such as before the folder is there.
 */
export function onAnotherDisk(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
	const file = dbFile(env);
	try {
		return !!file && statSync(dir).dev !== statSync(dirname(file)).dev;
	} catch {
		return false;
	}
}

/** The copies in a folder, newest first. None when the folder isn't there. */
export function copiesIn(dir: string): Copy[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).flatMap((name) => {
		const m = NAME.exec(name);
		if (!m) return [];
		return [{ name, at: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`, bytes: statSync(join(dir, name)).size }];
	}).sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * The full path of one copy.
 * @param name As the list gives it. Anything else, such as a path, is nothing.
 */
export async function copyPath(name: string, s?: Store): Promise<string | null> {
	const plan = await backupPlan(s);
	return plan && NAME.test(name) && existsSync(join(plan.dir, name)) ? join(plan.dir, name) : null;
}

/** Opens a copy and looks it over, as if it had to be brought back. Leaves it one file, with nothing beside it. */
function checkCopy(file: string, updates: number): void {
	const d = new Database(file);
	try {
		const said = String(d.pragma('quick_check', { simple: true }));
		if (said !== 'ok') throw new Error(`The copy is damaged: ${said}`);
		if ((d.prepare('SELECT count(*) AS n FROM _migrations').get() as { n: number }).n < updates) throw new Error('The copy isn’t complete.');
		d.pragma('journal_mode = DELETE');
	} finally {
		d.close();
	}
}

let copying = false;
/**
 * Makes a copy now, opens and checks it, and removes the oldest ones past the number to keep. Nothing is removed when the
 * new one didn't work.
 * @param staffId Who asked, or null for the nightly one.
 * @returns The copy. Null when one is being made already.
 * @throws When there is no room, the folder can't be written, or the copy is damaged. Nothing half made is left.
 */
export async function makeCopy(staffId: number | null, now = new Date(), s?: Store): Promise<Copy | null> {
	const st = s ?? (await here()), plan = await backupPlan(st);
	if (!plan) throw new Error('This database is copied outside the program.');
	if (copying) return null;
	copying = true;
	const name = `cinecheck-${now.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z.db`, file = join(plan.dir, name), part = `${file}.part`;
	try {
		mkdirSync(plan.dir, { recursive: true, mode: 0o700 });
		const size = Number((await all<{ n: number }>(sql`SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()`, st))[0].n), disk = statfsSync(plan.dir);
		if (disk.bavail * disk.bsize < size * 1.2) throw new Error('There isn’t enough room on the disk for another copy.');
		await st.backup(part);
		checkCopy(part, Number((await all<{ n: number }>(sql`SELECT count(*) AS n FROM _migrations`, st))[0].n));
		renameSync(part, file);
		const old = copiesIn(plan.dir).slice(plan.keep);
		for (const c of old) rmSync(join(plan.dir, c.name), { force: true });
		const bytes = statSync(file).size;
		await audit('backup_made', 'settings', null, { bytes, removed: old.length, by: staffId ? 'hand' : 'night' }, staffId, st);
		return { name, at: new Date(Math.floor(now.getTime() / 1000) * 1000).toISOString(), bytes };
	} finally {
		copying = false;
		for (const f of [part, `${part}-wal`, `${part}-shm`, `${part}-journal`]) rmSync(f, { force: true });
	}
}

/** Pure: whether a copy is due: the last time the clock said that hour, there was none since. A server that was off then makes it when it is back. */
export function due(last: string | null, hour: number, now: Date, zone: string): boolean {
	const day = (t: number) => { const [y, m, d] = new Date(t).toLocaleDateString('en-CA', { timeZone: zone }).split('-').map(Number); return fromWall(y, m, d, hour, 0, zone); };
	const today = day(now.getTime()), was = today <= now ? today : day(today.getTime() - 24 * 60 * 60_000);
	return !last || new Date(last) < was;
}

let tried = 0;
/**
 * The nightly copy, when it is due. Looked at every minute; one that failed is tried again an hour later, and System
 * status and Home say so until one works.
 * @returns Whether a copy was made.
 */
export async function nightly(now = new Date(), s?: Store): Promise<boolean> {
	const plan = await backupPlan(s);
	if (!plan?.on || now.getTime() - tried < AGAIN) return false;
	if (!due(copiesIn(plan.dir)[0]?.at ?? null, plan.hour, now, (await readSettings(s)).timeZone)) return false;
	tried = now.getTime();
	const ok = await job('backup', () => makeCopy(null, now, s), now, s);
	if (ok) tried = 0;
	return ok;
}

/**
 * Saves how the nightly copy is made.
 * @param keep How many copies stay. Fewer than now takes the oldest away with the next copy, not at once.
 * @returns What is wrong, or null when it is saved.
 */
export async function savePlan(p: { on: boolean; hour: number; keep: number }, staffId: number | null, s?: Store): Promise<string | null> {
	if (!Number.isInteger(p.hour) || p.hour < 0 || p.hour > 23) return 'Choose an hour.';
	if (!Number.isInteger(p.keep) || p.keep < KEEP.min || p.keep > KEEP.max) return `Keep between ${KEEP.min} and ${KEEP.max} copies.`;
	await setSetting('backup_nightly', p.on ? 'on' : 'off', s);
	await setSetting('backup_hour', String(p.hour), s);
	await setSetting('backup_keep', String(p.keep), s);
	// Off, or set another way: what failed before says nothing about now.
	await run(sql`DELETE FROM job_runs WHERE job = 'backup'`, s);
	tried = 0;
	await audit('backup_plan', 'settings', null, { on: p.on, hour: p.hour, keep: p.keep }, staffId, s);
	return null;
}
