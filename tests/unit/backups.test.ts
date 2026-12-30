// The nightly copy: it holds everything and opens by itself, is made once a night or as soon as the server is back,
// never costs a good copy when a new one fails, and touches no file that isn't its own.
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupPlan, copiesIn, copyPath, due, KEEP, makeCopy, nightly, onAnotherDisk, savePlan } from '../../src/lib/server/backups';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { systemStatus } from '../../src/lib/server/status';
import { setZone } from '../../src/lib/format';

const pg = !!process.env.TEST_PG;
let s: Store, dir = '';
const was = { ...process.env };
beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), 'cc-night-'));
	process.env.DATABASE_PATH = join(dir, 'gear.db');
	delete process.env.DATABASE_URL;
	delete process.env.BACKUP_DIR;
	s = await openStore(process.env.DATABASE_PATH);
	useStore(s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', 'UTC')`, s);
	setZone('UTC'); // as each request does from that setting
	await addItems(await modelId('Light', 'Lights', s), 2, [], null, s);
});
afterEach(async () => {
	await s.close();
	useStore(null);
	for (const k of ['DATABASE_PATH', 'DATABASE_URL', 'BACKUP_DIR']) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k];
	rmSync(dir, { recursive: true, force: true });
});
const at = (t: string) => new Date(`2027-03-${t}:00Z`);
const copies = async () => copiesIn((await backupPlan(s))!.dir);

describe.skipIf(pg)('the nightly copy', () => {
	it('is due once the hour has come round since the last one, wherever the clock is', () => {
		expect(due(null, 3, at('10T12:00'), 'UTC')).toBe(true);
		expect(due(at('10T03:00').toISOString(), 3, at('11T02:59'), 'UTC')).toBe(false);
		expect(due(at('10T03:00').toISOString(), 3, at('11T03:00'), 'UTC')).toBe(true);
		// Off all night: made in the morning, and the next one at the usual hour again.
		expect(due(at('10T03:00').toISOString(), 3, at('11T09:00'), 'UTC')).toBe(true);
		expect(due(at('11T09:00').toISOString(), 3, at('12T02:00'), 'UTC')).toBe(false);
		// 3 AM in New York is 7 or 8 AM UTC. On March 14, 2027 its clocks skip from 2 to 3.
		expect(due(at('10T08:00').toISOString(), 3, at('11T07:59'), 'America/New_York')).toBe(false);
		expect(due(at('10T08:00').toISOString(), 3, at('11T08:00'), 'America/New_York')).toBe(true);
		expect(due(at('13T07:00').toISOString(), 2, at('14T07:00'), 'America/New_York')).toBe(true);
	});

	it('is off until chosen, unless the server names a folder; then it is on until turned off', async () => {
		expect(await backupPlan(s)).toMatchObject({ on: false, hour: 3, keep: KEEP.usual, named: false, dir: join(dir, 'backups') });
		expect(await nightly(at('10T12:00'), s)).toBe(false);
		expect(existsSync(join(dir, 'backups'))).toBe(false);
		process.env.BACKUP_DIR = join(dir, 'elsewhere');
		expect(await backupPlan(s)).toMatchObject({ on: true, named: true, dir: join(dir, 'elsewhere') });
		await savePlan({ on: false, hour: 3, keep: 14 }, null, s);
		expect((await backupPlan(s))!.on).toBe(false);
		process.env.DATABASE_URL = 'postgres://x';
		expect(await backupPlan(s)).toBeNull();
	});

	it('holds everything, is one file that opens, and is made once a night', async () => {
		await savePlan({ on: true, hour: 3, keep: 3 }, null, s);
		expect(await nightly(at('10T12:00'), s)).toBe(true);
		expect(await nightly(at('10T12:01'), s)).toBe(false);
		const [c] = await copies();
		expect(readdirSync(join(dir, 'backups'))).toEqual([c.name]);
		const d = new Database(join(dir, 'backups', c.name), { readonly: true });
		expect(d.prepare('SELECT count(*) AS n FROM items').get()).toEqual({ n: 2 });
		d.close();
		expect(await get(sql`SELECT ok_at IS NOT NULL AS ok, failing_since FROM job_runs WHERE job = 'backup'`, s)).toMatchObject({ ok: 1, failing_since: null });
	});

	it('keeps as many as asked, the newest, and leaves every other file alone', async () => {
		await savePlan({ on: true, hour: 3, keep: 2 }, null, s);
		for (const n of [10, 11, 12]) {
			expect(await nightly(at(`${n}T03:00`), s)).toBe(true);
			if (n === 10) for (const f of ['cinecheck-old.db', 'cinecheck.db', 'notes.txt']) writeFileSync(join(dir, 'backups', f), 'mine');
		}
		expect((await copies()).map((c) => c.at.slice(8, 10))).toEqual(['12', '11']);
		expect(readdirSync(join(dir, 'backups')).filter((f) => !/T/.test(f))).toEqual(['cinecheck-old.db', 'cinecheck.db', 'notes.txt']);
	});

	it('one that fails leaves the good ones, says so, and is tried again an hour later', async () => {
		await savePlan({ on: true, hour: 3, keep: 2 }, null, s);
		await nightly(at('10T03:00'), s);
		await nightly(at('11T03:00'), s);
		const good = (await copies()).map((c) => c.name);
		const broken: Store = Object.assign(Object.create(s), { backup: async (f: string) => writeFileSync(f, 'not a database, but long enough to be taken for one'.repeat(200)) });
		expect(await nightly(at('12T03:00'), broken)).toBe(false);
		expect((await copies()).map((c) => c.name)).toEqual(good);
		expect(readdirSync(join(dir, 'backups')).sort()).toEqual([...good].sort());
		const line = (await systemStatus(at('12T03:10'), s)).find((c) => c.key === 'backup')!;
		expect(line).toMatchObject({ state: 'error', today: true, name: 'The nightly backup' });
		expect(await nightly(at('12T03:30'), s)).toBe(false);
		expect(await nightly(at('12T04:00'), s)).toBe(true);
		expect(await get(sql`SELECT failing_since FROM job_runs WHERE job = 'backup'`, s)).toEqual({ failing_since: null });
	});

	it('two at once make one', async () => {
		const both = await Promise.all([makeCopy(null, at('10T12:00'), s), makeCopy(null, at('10T12:00'), s)]);
		expect(both.filter(Boolean)).toHaveLength(1);
		expect(await copies()).toHaveLength(1);
	});

	it('System status says when the last one is too old, and that the same disk is no safe place', async () => {
		await savePlan({ on: true, hour: 3, keep: 5 }, null, s);
		await nightly(at('10T03:00'), s);
		const now = async (t: string) => (await systemStatus(at(t), s)).find((c) => c.key === 'backup')!;
		expect(onAnotherDisk(join(dir, 'backups'))).toBe(false);
		expect(await now('10T09:00')).toMatchObject({ state: 'warn', says: expect.stringContaining('on the same disk') });
		expect(await now('13T09:00')).toMatchObject({ state: 'error', today: true, says: expect.stringMatching(/^The last nightly copy is from Wed, Mar 10/) });
	});

	it('hands out only its own copies, by name', async () => {
		const c = (await makeCopy(null, at('10T12:00'), s))!;
		expect(await copyPath(c.name, s)).toBe(join(dir, 'backups', c.name));
		for (const bad of ['../gear.db', '..\\gear.db', 'gear.db', '', 'cinecheck-20270310T120001Z.db', `${c.name}/../../gear.db`]) expect(await copyPath(bad, s)).toBeNull();
	});

	it('refuses an hour or a number that makes no sense, and saves nothing', async () => {
		for (const p of [{ on: true, hour: 24, keep: 5 }, { on: true, hour: NaN, keep: 5 }, { on: true, hour: 3, keep: 1 }, { on: true, hour: 3, keep: 91 }]) expect(await savePlan(p, null, s)).toBeTruthy();
		expect(await all(sql`SELECT key FROM settings WHERE key LIKE 'backup%'`, s)).toEqual([]);
	});
});
