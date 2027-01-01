// Made-up servers for the scripts that take the documents' pictures (capture-docs-screenshots.ts, readme-pictures.ts): each
// with an empty database of its own in a temporary folder, in a time zone where it is morning, and thrown away at the end.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
/** A zone where it is now about ten in the morning, so a rental made "now" is made during the day and the room is open. */
export const ZONE = ['Pacific/Honolulu', 'America/Los_Angeles', 'America/New_York', 'America/Sao_Paulo', 'Europe/London', 'Europe/Athens', 'Asia/Dubai', 'Asia/Dhaka', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Brisbane', 'Pacific/Auckland']
	.map((zone) => ({ zone, off: Math.abs(Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(new Date())) - 10) }))
	.sort((a, b) => a.off - b.off)[0].zone;
if (!existsSync('build/index.js')) throw new Error('There is no build. Run "npm run build" first.');
/** Where the databases are. */
const work = mkdtempSync(join(tmpdir(), 'cinecheck-shots-'));
const servers: ChildProcess[] = [];
/** The database of the server with this name. */
export const databaseOf = (name: string): string => join(work, name, 'app.db');

/** A port nothing listens on. */
function freePort(): Promise<number> {
	return new Promise((done, fail) => {
		const s = createServer();
		s.once('error', fail);
		s.listen(0, '127.0.0.1', () => {
			const { port } = s.address() as { port: number };
			s.close(() => done(port));
		});
	});
}

/** Starts the build on a new, empty database, or on a copy of the one in `from`; its address. Only what the server needs is passed on, never your own settings. */
export async function serve(name: string, more: Record<string, string> = {}, from?: string): Promise<string> {
	const port = await freePort();
	const url = `http://localhost:${port}`;
	const { PATH, Path, SystemRoot, HOME } = process.env;
	const env = { PATH: PATH ?? Path, SystemRoot, HOME, PORT: String(port), ORIGIN: url, DATABASE_PATH: databaseOf(name), SECRET_KEY: 'made-up-key-for-the-pictures', BODY_SIZE_LIMIT: '25M', TZ: ZONE, ...more };
	mkdirSync(join(work, name));
	if (from) copyFileSync(from, databaseOf(name));
	servers.push(spawn(process.execPath, ['start.mjs'], { env: env as unknown as NodeJS.ProcessEnv, stdio: 'ignore' }));
	for (let i = 0; i < 100; i++) {
		if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) return url;
		await new Promise((r) => setTimeout(r, 150));
	}
	throw new Error(`The ${name} server didn't start.`);
}

/** Runs one of the scripts here, with what it is given. A browser it starts is in the same zone. */
export async function runScript(script: string, args: string[], more: Record<string, string> = {}): Promise<void> {
	const zoned = join(work, 'zoned.mjs');
	writeFileSync(zoned, `import { chromium } from ${JSON.stringify(import.meta.resolve('@playwright/test'))};
const launch = chromium.launch.bind(chromium);
chromium.launch = async (...a) => { const b = await launch(...a), page = b.newPage.bind(b), ctx = b.newContext.bind(b); b.newPage = (o) => page({ timezoneId: ${JSON.stringify(ZONE)}, ...o }); b.newContext = (o) => ctx({ timezoneId: ${JSON.stringify(ZONE)}, ...o }); return b; };`);
	await run(process.execPath, ['--import', pathToFileURL(zoned).href, join('scripts', script), ...args], { maxBuffer: 1 << 24, env: { ...process.env, TZ: ZONE, ...more } });
}
/** Fills a server with the seed scripts, one after another. */
export async function seed(url: string, ...scripts: string[]): Promise<void> {
	for (const s of scripts) await runScript(s, [url]);
}

/** Ends the servers and removes their databases. */
export async function stop(): Promise<void> {
	for (const s of servers) s.kill();
	// Windows keeps a database file open for a moment after its server ends.
	await new Promise((r) => setTimeout(r, 500));
	rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
