// Where a test keeps its data: a new SQLite file, or with TEST_PG set (a Postgres address the tests may create
// databases on, e.g. postgres://postgres:pw@localhost:55441/postgres) a new, empty Postgres database. The unit tests,
// the property checks and their worker processes all take the answer as an address, so one suite runs on both.
//   TEST_PG=postgres://… npx vitest run
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';

export const onPostgres = () => !!process.env.TEST_PG;

export async function freshWhere(prefix = 'cc'): Promise<string> {
	const admin = process.env.TEST_PG;
	if (!admin) {
		const dir = mkdtempSync(join(process.env.CC_TEST_TMP || tmpdir(), `${prefix}-`));
		made.push({ dir });
		return join(dir, 'test.db');
	}
	const name = `t_${prefix.replace(/\W/g, '')}_${randomBytes(5).toString('hex')}`;
	const pg = postgres(admin, { max: 1, onnotice: () => {} });
	try {
		await pg.unsafe(`CREATE DATABASE ${name}`);
	} finally {
		await pg.end();
	}
	made.push({ db: name });
	const u = new URL(admin);
	u.pathname = `/${name}`;
	return u.toString();
}

/** Every column of every table (not of a view), by table. */
export const allColumns = (s: Asks): Promise<Array<{ t: string; c: string }>> => s.query<{ t: string; c: string }>(onPostgres()
	? `SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = current_schema()
	   AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE')`
	: "SELECT m.name AS t, c.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'");
/** Every table, by name. */
export const allTables = async (s: Asks): Promise<string[]> => [...new Set((await allColumns(s)).map((x) => x.t))].sort();
interface Asks { query<T>(text: string, params?: unknown[]): Promise<T[]> }

const made: Array<{ dir?: string; db?: string }> = ((globalThis as { __freshDbs?: Array<{ dir?: string; db?: string }> }).__freshDbs ??= []);
/**
 * Removes the databases this test file made (tests/after-each-file.ts calls it). A whole run makes nearly three
 * thousand: all kept until the end, they used up the Postgres server's memory and it went down in the middle.
 */
export async function dropFresh(): Promise<void> {
	const gone = made.splice(0);
	for (const { dir } of gone) if (dir) {
		// Windows doesn't remove a file a test left open; the run's own folder goes at the end (tests/pg-sweep.ts).
		try { rmSync(dir, { recursive: true, force: true }); } catch { /* left for the end */ }
	}
	const dbs = gone.flatMap((x) => x.db ?? []);
	if (!dbs.length) return;
	const pg = postgres(process.env.TEST_PG!, { max: 1, onnotice: () => {} });
	try {
		for (const name of dbs) await pg.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
	} finally {
		await pg.end();
	}
}
