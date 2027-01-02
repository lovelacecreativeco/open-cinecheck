// Demo mode (opencinecheck.com/docs/hosting/demo): each visitor has a copy of their own and never reaches another's, nothing leaves the server, a
// real program's database is never touched, and without DEMO nothing of it happens.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { all, db, get, immediate, run } from '../../src/lib/server/db';
import { setPluginSource } from '../../src/lib/server/plugins';
import { awake, demoSettings, copyCount, copyOf, endCopy, inCopy, joinCode, joined, lobby, newCopy, sampleFile, tick, tidy, type Copy } from '../../src/lib/server/demo/copies';
import { inPlace } from '../../src/lib/server/place';
import { allow } from '../../src/lib/server/rate';
import { readSettings, setSetting } from '../../src/lib/server/settings';
import { sendEmail } from '../../src/lib/server/email';
import { sampleDay } from '../../src/lib/server/demo/sample';
import { labelsPdf, type Label } from '../../src/lib/server/labels';
import { jobsHealth, STALLED_MS } from '../../src/lib/server/jobs';
import { backupPlan } from '../../src/lib/server/backups';
import { currentZone, setZone } from '../../src/lib/format';
import { PLUGINS } from '../../src/plugins/registry';

const SET = { minutes: 60, visitors: 4 };
const env = { ...process.env };
/** What demo servers left that ended without tidying up: one had this program's number, as every one in a container has. */
const LEFT = [process.pid, 999_999_999].map((pid) => ({ pid, dir: join(tmpdir(), `cinecheck-demo-test-${pid}`) }));
beforeAll(async () => {
	for (const x of LEFT) {
		mkdirSync(x.dir, { recursive: true });
		writeFileSync(join(x.dir, 'pid'), String(x.pid));
	}
	setPluginSource(() => PLUGINS);
	process.env.DEMO = 'on';
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	delete process.env.DATABASE_URL;
	await Promise.all([sampleFile('rental'), sampleFile('school')]);
});
const mine: Copy[] = [];
const visit = async (kind: 'rental' | 'school' = 'school', from = `10.0.0.${mine.length + 1}`, set = SET) => {
	const r = await newCopy(kind, from, set);
	if (!r.ok) throw new Error(r.message);
	mine.push(r.copy);
	return r.copy;
};
afterEach(async () => { for (const c of mine.splice(0)) await endCopy(c.id); });
afterAll(() => { for (const x of LEFT) rmSync(x.dir, { recursive: true, force: true }); });
afterAll(() => { for (const k of ['DEMO', 'SECRET_KEY', 'DATABASE_URL']) if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; });
const names = () => all<{ name: string }>(sql`SELECT name FROM borrowers ORDER BY id`).then((r) => r.map((x) => x.name));

describe('the setting', () => {
	const said = (demo: string | undefined, more: Record<string, string> = {}) => {
		const was = process.env.DEMO;
		if (demo === undefined) delete process.env.DEMO; else process.env.DEMO = demo;
		try { return demoSettings(more); } finally { process.env.DEMO = was; }
	};
	it('is off unless DEMO says on', () => {
		for (const x of [undefined, '', ' ', 'off', 'OFF']) expect(said(x)).toBeNull();
		expect(said('on')).toEqual({ minutes: 60, visitors: 40 });
		expect(said('on', { DEMO_NOTE: '  A small free server.  ' })).toMatchObject({ note: 'A small free server.' });
		expect(said('on', { DEMO_NOTE: 'x'.repeat(301) })).toMatch(/DEMO_NOTE/);
		expect(said(' ON ', { DEMO_MINUTES: '15', DEMO_VISITORS: '3' })).toEqual({ minutes: 15, visitors: 3 });
	});
	it('stops, in words, on what makes no sense or looks like a real program', () => {
		expect(said('yes')).toMatch(/Write DEMO=on/);
		expect(said('on', { DATABASE_URL: 'postgres://x' })).toMatch(/doesn’t start beside a real one/);
		for (const x of ['0', '4', '1441', '1.5', 'an hour', '-5']) expect(said('on', { DEMO_MINUTES: x })).toMatch(/DEMO_MINUTES/);
		for (const x of ['0', '501', 'many']) expect(said('on', { DEMO_VISITORS: x })).toMatch(/DEMO_VISITORS/);
	});
});

describe('the samples', () => {
	it('starting sweeps away what an earlier server left, also one with the same number', () => {
		expect(LEFT.map((x) => existsSync(x.dir))).toEqual([false, false]);
	});
	it('a new day begins at midnight where the sample is, not in London', () => {
		expect(['2027-01-06T00:30:00Z', '2027-01-06T04:59:00Z', '2027-01-06T05:01:00Z'].map((t) => sampleDay(new Date(t)))).toEqual(['2027-01-05', '2027-01-05', '2027-01-06']);
	});
	it('making one lets others go first', async () => {
		const { fillDemo } = await import('../../src/lib/server/demo/sample');
		expect(fillDemo).toBeTypeOf('function');
		// The work this program did in one go, not the time that went by: on a busy computer others have their turn too.
		let last = Date.now(), cpu = process.cpuUsage(), longest = 0;
		const beat = setInterval(() => {
			const used = process.cpuUsage(cpu);
			longest = Math.max(longest, Math.min(Date.now() - last, (used.user + used.system) / 1000));
			last = Date.now(); cpu = process.cpuUsage();
		}, 5);
		// The old one serves until the new one is ready, so its name says when that is.
		const made = async (day: Date) => {
			const old = await sampleFile('school', day);
			await vi.waitFor(async () => expect(await sampleFile('school', day)).not.toBe(old), { timeout: 100_000, interval: 50 });
		};
		await made(new Date(Date.now() + 86_400_000));
		clearInterval(beat);
		expect(longest).toBeLessThan(1000);
		// Today's again for the tests after this one: in tomorrow's, what is late today isn't yet.
		await made(new Date());
	});
	it.each(['rental', 'school'] as const)('a %s is made whole, with bookings around today', async (kind) => {
		const { fillDemo } = await import('../../src/lib/server/demo/sample');
		const { openStore } = await import('../../src/lib/server/db');
		const store = await openStore(':memory:');
		const trouble = await inPlace({ open: async () => store, mail: () => {} }, () => fillDemo(kind));
		expect(trouble).toEqual([]);
		await store.close();
		const c = await visit(kind);
		await inCopy(c, async () => {
			const n = await get<{ out: number; late: number; next: number; people: number }>(sql`SELECT
				(SELECT COUNT(*) FROM assignments WHERE in_at IS NULL) AS out, (SELECT COUNT(DISTINCT booking_id) FROM assignments a JOIN bookings b ON b.id = a.booking_id WHERE a.in_at IS NULL AND b.return_at < ${new Date().toISOString()}) AS late,
				(SELECT COUNT(*) FROM bookings WHERE pickup_at > ${new Date().toISOString()}) AS next, (SELECT COUNT(DISTINCT role_id) FROM staff WHERE role_id IS NOT NULL) AS people`);
			expect(Number(n!.out)).toBeGreaterThan(4);
			expect(Number(n!.late)).toBeGreaterThan(0);
			expect(Number(n!.next)).toBeGreaterThan(1);
			expect(Number(n!.people)).toBeGreaterThan(3);
		});
	});
});

describe('one visitor never reaches another', () => {
	it('what one changes, the other never sees, also when both work at the same moment', async () => {
		const [a, b] = [await visit('school'), await visit('school')];
		expect(a.id).not.toBe(b.id);
		const work = (c: Copy, me: string) => inCopy(c, async () => {
			for (let i = 0; i < 25; i++) {
				await immediate(async () => { await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${`${me} ${i}`}, '2026-01-01')`); await new Promise((r) => setTimeout(r, i % 3)); });
				await setSetting('name', `${me} ${i}`);
				expect((await readSettings()).name).toBe(`${me} ${i}`);
			}
		});
		await Promise.all([work(a, 'Ann'), work(b, 'Bob')]);
		const [as, bs] = [await inCopy(a, names), await inCopy(b, names)];
		expect(as.filter((n) => n.startsWith('Ann'))).toHaveLength(25);
		expect(bs.filter((n) => n.startsWith('Bob'))).toHaveLength(25);
		expect(as.some((n) => n.startsWith('Bob')) || bs.some((n) => n.startsWith('Ann'))).toBe(false);
		// Nor does the sample keep any of it: the next visitor starts clean.
		expect((await inCopy(await visit('school'), names)).some((n) => /^(Ann|Bob) \d/.test(n))).toBe(false);
	});
	it('work that belongs to nobody gets no database at all', async () => {
		await expect(db()).rejects.toThrow(/demo/i);
		await expect(names()).rejects.toThrow();
	});
	it('what the server keeps in memory is each visitor’s own: limits, the zone, emails', async () => {
		const [a, b] = [await visit(), await visit()];
		await inCopy(a, async () => {
			for (let i = 0; i < 3; i++) allow('try', 3, 60_000);
			expect(allow('try', 3, 60_000)).toBe(false);
			setZone('Asia/Tokyo');
			await setSetting('email_via', 'smtp');
			const r = await sendEmail({ to: 'x@example.org', subject: 'Only Ann’s', text: 'Hello', kind: 'test' });
			expect(r).toMatchObject({ ok: true });
		});
		await inCopy(b, async () => {
			expect(allow('try', 3, 60_000)).toBe(true);
			expect(currentZone()).not.toBe('Asia/Tokyo');
			expect(await backupPlan()).toBeNull();
		});
		expect(a.mails.map((m) => m.subject)).toContain('Only Ann’s');
		expect(b.mails).toEqual([]);
	});
	it('a guessed or old cookie opens nothing', async () => {
		const c = await visit();
		expect(c.id).toMatch(/^[\w-]{32}$/);
		for (const x of [undefined, '', '__proto__', 'constructor', c.id.slice(1), `${c.id} `]) expect(copyOf(x)).toBeNull();
		await endCopy(c.id);
		expect(copyOf(c.id)).toBeNull();
		await expect(c.open()).rejects.toThrow(/ended/);
	});
	it('a phone’s code opens that copy alone, for ten minutes', async () => {
		const [a, b] = [await visit(), await visit()], t = Date.now(), code = joinCode(a, t);
		expect(joined(code, t)).toBe(a);
		expect(joinCode(a, t)).toBe(code);
		expect(joined(code, t + 9 * 60_000)).toBe(a);
		// Asked for again when half its time is gone, it is a new one: a phone always has minutes left to point its camera.
		expect(joinCode(a, t + 6 * 60_000)).not.toBe(code);
		expect(joinCode(b, t)).not.toBe(code);
		expect(joined(code, t + 10 * 60_000)).toBeNull();
		await endCopy(b.id);
		expect(joined('nonsense', t)).toBeNull();
	});
});

describe('places', () => {
	it('is full at the number set, says so, and one network can’t take them all', async () => {
		const start = copyCount();
		expect(start).toBe(0);
		await visit('school', '10.1.1.1');
		await visit('school', '10.1.1.1');
		const same = await newCopy('school', '10.1.1.1', SET);
		expect(same).toMatchObject({ ok: false, message: expect.stringMatching(/your network/) });
		await visit('school', '10.1.1.2');
		await visit('school', '10.1.1.3');
		expect(await newCopy('school', '10.1.1.4', SET)).toMatchObject({ ok: false, message: expect.stringMatching(/Every place in this demo is taken/) });
	});
	it('many who ask at once never get more places than there are', async () => {
		const r = await Promise.all(Array.from({ length: 12 }, (_, i) => newCopy('school', `10.2.0.${i}`, SET)));
		for (const x of r) if (x.ok) mine.push(x.copy);
		expect(r.filter((x) => x.ok)).toHaveLength(SET.visitors);
	});
	it('a new copy, one somebody comes back to, and no copy at all never say that the minute jobs stopped', async () => {
		const long = process.uptime;
		process.uptime = () => 86_400;
		try {
			const c = await visit(), health = () => inCopy(c, () => jobsHealth(new Set()));
			expect((await health()).stalled).toBe(false);
			(c as unknown as { woke: number }).woke = c.used = Date.now() - 40 * 60_000;
			expect((await health()).stalled).toBe(false);
			// One in use all the time, whose jobs never ran: that is trouble.
			(c as unknown as { woke: number }).woke = Date.now() - STALLED_MS - 1000;
			expect((await health()).stalled).toBe(true);
			tick();
			expect((await inPlace(lobby, () => jobsHealth(new Set()))).stalled).toBe(false);
		} finally {
			process.uptime = long;
		}
	});
	it('a copy nobody used is deleted with its file, one in use is not', async () => {
		const [a, b] = [await visit(), await visit()], files = [a, b].map((c) => (c as unknown as { file: string }).file);
		await inCopy(a, names);
		expect(files.map((f) => existsSync(f))).toEqual([true, true]);
		b.used = Date.now() - 59 * 60_000;
		a.used = Date.now() - 60 * 60_000;
		await tidy(SET);
		expect([copyOf(a.id), copyOf(b.id)]).toEqual([null, b]);
		expect(files.map((f) => existsSync(f))).toEqual([false, true]);
		// It rested: its database was closed, and opens again when it is used.
		expect((await inCopy(b, names)).length).toBeGreaterThan(3);
		// Never while something of it is under way.
		await inCopy(b, async () => { b.used = 0; await tidy(SET); expect(copyOf(b.id)).toBe(b); expect((await names()).length).toBeGreaterThan(3); });
	});
	it('one left alone for minutes lets go of its memory, and its minute jobs wait', async () => {
		const [quiet, busy] = [await visit(), await visit()], rests = [quiet, busy].map((c) => vi.spyOn(c as unknown as { rest(): Promise<void> }, 'rest'));
		quiet.used = Date.now() - 2 * 60_000;
		await tidy(SET);
		expect(rests.map((r) => r.mock.calls.length)).toEqual([1, 0]);
		expect(awake()).toEqual(expect.arrayContaining([quiet, busy]));
		quiet.used = Date.now() - 5 * 60_000;
		expect(awake()).not.toContain(quiet);
		expect(awake()).toContain(busy);
	});
	it('a file can only grow so big, and says so', async () => {
		const c = await visit();
		await expect(inCopy(c, async () => { for (let i = 0; i < 60; i++) await run(sql`INSERT INTO settings (key, value) VALUES (${`fill${i}`}, ${'x'.repeat(1_000_000)})`); })).rejects.toMatchObject({ code: 'SQLITE_FULL' });
	});
	it('holds only so much gear, however it gets there', async () => {
		const c = await visit();
		await inCopy(c, async () => {
			const many = (n: number) => run(sql`WITH RECURSIVE k(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM k WHERE x < ${n}) INSERT INTO items (model_id, code, created_at) SELECT (SELECT min(id) FROM models), 'MANY-' || x || '-' || ${n}, '2026-12-01T00:00:00.000Z' FROM k`);
			const count = async () => (await get<{ n: number }>(sql`SELECT count(*) AS n FROM items`))!.n, had = await count();
			await many(500);
			await expect(many(900)).rejects.toThrow('demo_full');
			expect(await count()).toBe(had + 500);
		});
	});
	it('before choosing there is nothing: no gear, no people, nobody who can sign in', async () => {
		await inPlace(lobby, async () => {
			expect(await names()).toEqual([]);
			expect((await all(sql`SELECT password_hash FROM staff`))).toEqual([{ password_hash: 'none' }]);
		});
	});
});

describe('long work gives way', () => {
	it('five hundred labels, and a thousand queries, let others in all the time', async () => {
		const c = await visit();
		let worst = 0, last = performance.now(), going = true;
		const look = () => { worst = Math.max(worst, performance.now() - last); last = performance.now(); if (going) setImmediate(look); };
		await labelsPdf([{ code: 'WARM-1', name: 'Lamp' }] as Label[], 'sheet30');
		last = performance.now();
		look();
		await labelsPdf(Array.from({ length: 500 }, (_, i) => ({ code: `LAMP-${i}`, name: 'Lamp' })) as Label[], 'sheet30');
		await inCopy(c, async () => { for (let i = 0; i < 1000; i++) await get(sql`SELECT count(*) AS n FROM items`); });
		going = false;
		expect(worst).toBeLessThan(1000);
	});
});

describe('nothing leaves', () => {
	it('every way out is refused, and being visited still works', async () => {
		const at = join(process.cwd(), 'src/lib/server/demo/no-way-out.ts').replace(/\\/g, '/');
		const code = `
			import http from 'node:http'; import https from 'node:https'; import net from 'node:net'; import tls from 'node:tls'; import http2 from 'node:http2'; import dgram from 'node:dgram'; import dns, { lookup } from 'node:dns'; import { resolveTxt } from 'node:dns/promises';
			const first = net.connect;
			const { shutWaysOut } = await import('file:///${at.replace(/^\//, '')}'); shutWaysOut();
			const nodemailer = (await import('nodemailer')).default, out = {};
			let reached = 0; const server = http.createServer((q, s) => s.end('hi')); server.on('connection', () => reached++); await new Promise((r) => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
			const word = (e) => String(e?.code === 'EDEMO' || e?.cause?.code === 'EDEMO' || /nothing leaves/.test(e?.message + e?.cause?.message + (e?.errors ?? []).map(String)));
			const ev = (s) => new Promise((r) => { s.on('error', (e) => r(word(e))); s.on('connect', () => r('CONNECTED')); s.on('response', () => r('CONNECTED')); s.on('secureConnect', () => r('CONNECTED')); });
			out.fetch = await fetch('http://127.0.0.1:' + port).then(() => 'CONNECTED', word);
			out.http = await ev(http.get({ host: '127.0.0.1', port }));
			out.https = await ev(https.get({ host: '127.0.0.1', port }));
			out.net = await ev(net.connect(port, '127.0.0.1')); out.kept = await ev(first(port, '127.0.0.1')); out.socket = await ev(new net.Socket().connect(port, '127.0.0.1'));
			out.tls = await ev(tls.connect(port, '127.0.0.1')); out.http2 = await new Promise((r) => { const c = http2.connect('http://127.0.0.1:' + port); c.on('error', () => {}); const q = c.request(); q.on('error', () => r('true')); q.on('close', () => r('true')); q.on('response', () => r('ANSWERED')); });
			out.mail = await nodemailer.createTransport({ host: '127.0.0.1', port }).sendMail({ from: 'a@example.org', to: 'b@example.org', text: 'x' }).then(() => 'CONNECTED', word);
			out.lookup = await new Promise((r) => lookup('example.org', (e) => r(word(e)))); out.txt = await resolveTxt('example.org').then(() => 'ASKED', word);
			out.resolver = await new dns.promises.Resolver().resolve4('example.org').then(() => 'ASKED', word);
			try { dgram.createSocket('udp4').send('x', 9, '127.0.0.1'); out.udp = 'SENT'; } catch (e) { out.udp = word(e); }
			await new Promise((r) => setTimeout(r, 200)); out.reached = String(reached === 0); console.log(JSON.stringify({ port, out })); process.stdin.on('data', () => process.exit()); setTimeout(() => process.exit(), 20000);`;
		const child = execFile(process.execPath, ['--input-type=module', '-e', code], { cwd: process.cwd() });
		const line = await new Promise<string>((ok, no) => { let s = '', e = ''; child.stdout!.on('data', (d) => { s += d; if (s.includes('\n')) ok(s); }); child.stderr!.on('data', (d) => (e += d)); child.on('exit', () => no(new Error(e || 'ended'))); });
		const { port, out } = JSON.parse(line) as { port: number; out: Record<string, string> };
		expect(Object.entries(out).filter(([, v]) => v !== 'true')).toEqual([]);
		expect(await fetch(`http://127.0.0.1:${port}`).then((r) => r.text())).toBe('hi');
		child.stdin!.write('x');
	});
});

describe('nothing is shared by accident', () => {
	/** Values a module keeps that aren't one visitor's: each with why. Anything else goes through `perPlace`. */
	const SHARED: Record<string, string> = {
		'lib/money.ts codes': 'the currencies there are', 'lib/per-place.ts now': 'whose turn it is', 'lib/scan-sound.ts ctx': 'runs in the browser',
		'lib/server/breathe.ts turn': 'when this thread last let others in', 'lib/server/demo/door.ts lanes': 'by copy',
		'lib/server/backups.ts copying': 'a demo makes no backups', 'lib/server/backups.ts tried': 'the same',
		'lib/server/db.ts store': 'an ordinary server’s database', 'lib/server/db.ts opening': 'the same', 'lib/server/db.ts current': 'follows the work, like the place does', 'lib/server/db.ts why': 'the same', 'lib/server/try-scans.ts trying': 'the same',
		'lib/server/demo/copies.ts copies': 'the copies themselves, by a key nobody can guess', 'lib/server/demo/copies.ts folder': 'where they lie', 'lib/server/demo/copies.ts samples': 'what they are copied from',
		'lib/server/demo/copies.ts made': 'counts samples', 'lib/server/demo/copies.ts hall': 'the empty program', 'lib/server/demo/copies.ts joins': 'phone codes, by a key nobody can guess', 'lib/server/demo/no-way-out.ts shut': 'once for the server',
		'lib/server/document-pdf.ts FACES': 'fonts', 'lib/server/label-faces.ts fontBytes': 'fonts', 'lib/server/label-faces.ts loaded': 'fonts', 'lib/server/label-faces.ts widthCache': 'fonts', 'lib/server/labels.ts measuring': 'fonts',
		'lib/server/place.ts at': 'the place itself', 'lib/server/plugin-state.ts source': 'the plugins there are', 'lib/server/plugin-state.ts uploaded': 'a demo takes no uploads', 'lib/server/plugin-uploads.ts info': 'the same',
		'lib/server/plugins.ts ticking': 'the timer', 'lib/server/plugins.ts busyTick': 'the timer', 'lib/server/rate.ts proxied': 'how the server is reached', 'lib/server/rate.ts swept': 'when old counts were last cleared',
		'lib/server/server-key.ts own': 'the server’s key', 'lib/server/server-key.ts trouble': 'the server’s key', 'lib/server/server-key.ts lost': 'the server’s key', 'lib/server/sheet-walk-gear.ts nameIds': 'belongs to the one import it is keyed by'
	};
	const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.ts$/.test(f) ? [p] : []; });
	it('every value a module keeps in memory is each visitor’s own, or is listed here with why', () => {
		const found = walk('src').flatMap((f) => {
			const file = relative('src', f).replace(/\\/g, '/'), text = readFileSync(f, 'utf8').replace(/\r/g, '');
			return [...text.matchAll(/^(?:export )?(?:(?:let|var) (\w+)|const (\w+)(?:: [^=\n]+)? = (?:new (?:Map|WeakMap|WeakSet|AsyncLocalStorage)\b[^\n]*|new Set(?:<[^>\n]*>)?\(\)|\[\]|\{\});?)/gm)]
				.filter((m) => !/^(?:export )?const \w+(?:: [^=]+)? = new Map(?:<[^(]*>)?\((?!\))/.test(m[0])).map((m) => `${file} ${m[1] ?? m[2]}`);
		});
		expect(found.filter((x) => !SHARED[x])).toEqual([]);
		expect(Object.keys(SHARED).filter((x) => !found.includes(x))).toEqual([]);
	});
});
