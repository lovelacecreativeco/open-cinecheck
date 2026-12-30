// The server's own key (server-key.ts): made once when SECRET_KEY isn't set, kept beside the database, never replaced,
// and never made where another key was used, so a server started without its SECRET_KEY by mistake loses nothing.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { keyIsLost, loadOwnKey, ownKeyPath, secretKey, startNewKey } from '../../src/lib/server/server-key';
import { seal, secretsProblem, unseal } from '../../src/lib/server/secrets';
import { checkStudentKey, findByStudentId, setStudentId, studentIdsProblem } from '../../src/lib/server/student-ids';
import { freshWhere } from '../fresh-db';

let s: Store;
let dir: string;
let file: string;
const was = { key: process.env.SECRET_KEY, path: process.env.DATABASE_PATH, url: process.env.DATABASE_URL };
const put = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v));
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-server-key'));
	dir = mkdtempSync(join(tmpdir(), 'cc-key-'));
	file = join(dir, 'secret.key');
	delete process.env.SECRET_KEY;
	delete process.env.DATABASE_URL;
	process.env.DATABASE_PATH = join(dir, 'cinecheck.db');
});
afterEach(async () => {
	put('SECRET_KEY', was.key);
	put('DATABASE_PATH', was.path);
	put('DATABASE_URL', was.url);
	process.env.SECRET_KEY = 'reset-the-module-0123456789';
	await loadOwnKey(s);
	put('SECRET_KEY', was.key);
	rmSync(dir, { recursive: true, force: true });
});
/** A start of the server, as hooks.server.ts does it. */
const start = async () => {
	const from = await loadOwnKey(s);
	return { from, cleared: await checkStudentKey(s) };
};
const person = async (id: string) => {
	const b = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', '2026-01-01')`, s)).lastInsertRowid;
	expect(await setStudentId(b, id, null, s)).toMatchObject({ ok: true });
	return b;
};

describe('the server’s own key', () => {
	it('started several times over, one key is made, whole, and nothing else is left beside it', async () => {
		const said = await Promise.all(Array.from({ length: 6 }, () => loadOwnKey(s).then((from) => ({ from, key: secretKey() }))));
		expect(said.filter((x) => x.from === 'made')).toHaveLength(1);
		expect(new Set(said.map((x) => x.key))).toEqual(new Set([readFileSync(file, 'utf8').trim()]));
		expect(readdirSync(dir)).toEqual(['secret.key']);
	});

	it('is made on a first start and still opens everything after a restart', async () => {
		expect(secretsProblem()).toMatch(/Set SECRET_KEY/);
		expect(await start()).toEqual({ from: 'made', cleared: 0 });
		expect([secretsProblem(), studentIdsProblem()]).toEqual([null, null]);
		const sealed = seal('smtp-password');
		await person('A1001');
		const kept = readFileSync(file, 'utf8');
		expect(kept.trim()).toMatch(/^[0-9a-f]{64}$/);
		if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
		expect(await start()).toEqual({ from: 'own', cleared: 0 });
		expect(readFileSync(file, 'utf8')).toBe(kept);
		expect(unseal(sealed)).toBe('smtp-password');
		expect((await findByStudentId('A1001', s))?.name).toBe('Ada Park');
	});

	it('is not used, or made, when SECRET_KEY is set', async () => {
		process.env.SECRET_KEY = 'from-the-environment-0123';
		expect((await start()).from).toBe('env');
		expect(secretKey()).toBe('from-the-environment-0123');
		expect(existsSync(file)).toBe(false);
	});

	it('a server started without the SECRET_KEY it had makes none, clears nothing and says so', async () => {
		process.env.SECRET_KEY = 'from-the-environment-0123';
		await start();
		await person('A1001');
		delete process.env.SECRET_KEY;
		expect(await start()).toEqual({ from: 'none', cleared: 0 });
		expect(existsSync(file)).toBe(false);
		expect(secretsProblem()).toMatch(/using another key before.*put back its SECRET_KEY.*start with a new key/);
		process.env.SECRET_KEY = 'from-the-environment-0123';
		expect((await start()).cleared).toBe(0);
		expect((await findByStudentId('A1001', s))?.name).toBe('Ada Park');
	});

	it('an old key file isn’t used once SECRET_KEY took over', async () => {
		await start();
		process.env.SECRET_KEY = 'from-the-environment-0123';
		await start();
		await person('A1001');
		delete process.env.SECRET_KEY;
		expect(await start()).toEqual({ from: 'none', cleared: 0 });
		expect(secretKey()).toBe('');
	});

	it('a key file that went missing or is damaged is never replaced', async () => {
		await start();
		writeFileSync(file, '\n');
		expect((await start()).from).toBe('none');
		expect(secretsProblem()).toMatch(/damaged/);
		expect(readFileSync(file, 'utf8')).toBe('\n');
		rmSync(file);
		expect((await start()).from).toBe('none');
		expect(existsSync(file)).toBe(false);
	});

	it('a copy brought back without its key starts with a new one when an administrator says so, and only then', async () => {
		await start();
		const old = readFileSync(file, 'utf8');
		const sealed = seal('smtp-password');
		await person('A1001');
		expect(keyIsLost()).toBe(false);
		expect(await startNewKey(s)).toMatchObject({ ok: false });
		expect(readFileSync(file, 'utf8')).toBe(old);
		rmSync(file);
		await start();
		expect(keyIsLost()).toBe(true);
		expect(await startNewKey(s)).toEqual({ ok: true });
		expect(await checkStudentKey(s)).toBe(1);
		expect([keyIsLost(), secretsProblem(), studentIdsProblem(), unseal(sealed)]).toEqual([false, null, null, null]);
		expect(await start()).toEqual({ from: 'own', cleared: 0 });
		await person('A2002');
		// A key that doesn't fit is set aside, never thrown away.
		const mine = readFileSync(file, 'utf8');
		writeFileSync(file, old);
		await start();
		expect(await startNewKey(s)).toEqual({ ok: true });
		const aside = readdirSync(dir).filter((f) => f.startsWith('secret.key.old-'));
		expect(aside.map((f) => readFileSync(join(dir, f), 'utf8'))).toEqual([old]);
		expect([old, mine]).not.toContain(readFileSync(file, 'utf8'));
		// Never over a SECRET_KEY, or on Postgres.
		process.env.SECRET_KEY = 'from-the-environment-0123';
		await start();
		expect(await startNewKey(s)).toMatchObject({ ok: false });
	});

	it('is never made on Postgres, or for a database in memory', async () => {
		process.env.DATABASE_URL = 'postgres://x';
		expect(ownKeyPath()).toBeNull();
		expect((await start()).from).toBe('none');
		expect(secretsProblem()).toMatch(/^Set SECRET_KEY/);
		delete process.env.DATABASE_URL;
		process.env.DATABASE_PATH = ':memory:';
		expect(ownKeyPath()).toBeNull();
	});

	it('the database never holds it', async () => {
		await start();
		const rows = await get<{ n: number }>(sql`SELECT count(*) AS n FROM settings WHERE value LIKE ${'%' + readFileSync(file, 'utf8').trim() + '%'}`, s);
		expect(Number(rows!.n)).toBe(0);
	});
});
