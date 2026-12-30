import { defineConfig } from '@playwright/test';
import { execFileSync } from 'node:child_process';

// A free port, chosen once and passed to the workers through E2E_PORT, so a server left on 4317 never stops the run.
if (!process.env.E2E_PORT)
	process.env.E2E_PORT = execFileSync(process.execPath, ['-e', "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString().trim();
const PORT = Number(process.env.E2E_PORT);
// Stand-ins for outside services (Stripe, Google, a language model), started by the specs that need them.
if (!process.env.E2E_STUB_PORT)
	process.env.E2E_STUB_PORT = execFileSync(process.execPath, ['-e', "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString().trim();
const STUB = `http://127.0.0.1:${process.env.E2E_STUB_PORT}`;
const ENV = `BODY_SIZE_LIMIT=25M SECRET_KEY=e2e-secret-key-0123456789 STRIPE_API_URL=${STUB} GOOGLE_AUTH_URL=${STUB}/google/auth GOOGLE_TOKEN_URL=${STUB}/google/token SLACK_API_URL=${STUB}/slack TEAMS_API_URL=${STUB}/teams BRAVE_API_URL=${STUB}/brave PICTURES_TEST_ORIGIN=${STUB}`;
export const BASE = `http://localhost:${PORT}`;

export default defineConfig({
	testDir: 'tests/e2e',
	timeout: 300_000,
	workers: 1,
	fullyParallel: false,
	use: { baseURL: BASE, trace: 'retain-on-failure' },
	webServer: {
		// SQLite by default; with E2E_PG set (a Postgres server address) a fresh Postgres database instead.
		command: process.env.E2E_PG
			? `rm -rf test-data/plugins && DATABASE_URL=$(node tests/e2e-pg-db.mjs) PLUGIN_UPLOADS=on PLUGIN_DIR=test-data/plugins ${ENV} PORT=${PORT} ORIGIN=${BASE} node build`
			: `rm -rf test-data && mkdir -p test-data && DATABASE_PATH=test-data/e2e.db PLUGIN_UPLOADS=on ${ENV} PORT=${PORT} ORIGIN=${BASE} node build`,
		url: `${BASE}/healthz`,
		reuseExistingServer: false,
		timeout: 60_000
	}
});
