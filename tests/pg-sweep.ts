// With TEST_PG set, drop the databases earlier runs left behind before this run starts. A test file
// drops its own as it ends (tests/after-each-file.ts), but a run that was stopped leaves some; 964 of them made every CREATE DATABASE slow enough to time
// tests out. Only databases this suite names (t_…) are touched.
import postgres from 'postgres';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default async function setup() {
	// SQLite test files go in one folder for this run, removed when the run ends (one folder per test, never removed,
	// once filled 19 GB of the temp folder; the workers are threads, so they can't clean up on exit themselves).
	const root = mkdtempSync(join(tmpdir(), 'cc-run-'));
	process.env.CC_TEST_TMP = root;
	// On Windows a database a test left open can't be removed until the run is over: that is no failure of the tests.
	const teardown = () => {
		try {
			rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
		} catch (e) {
			console.warn(`Left behind: ${root} (${(e as NodeJS.ErrnoException).code})`);
		}
	};
	const admin = process.env.TEST_PG;
	if (!admin) return teardown;
	const pg = postgres(admin, { max: 1, onnotice: () => {} });
	try {
		const old = await pg<{ datname: string }[]>`SELECT datname FROM pg_database WHERE datname LIKE 't\\_%'`;
		for (const { datname } of old) if (/^t_\w+$/.test(datname)) await pg.unsafe(`DROP DATABASE IF EXISTS ${datname} WITH (FORCE)`);
	} finally {
		await pg.end();
	}
	return teardown;
}
