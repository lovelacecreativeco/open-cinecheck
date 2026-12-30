// What runs by itself and when it last worked (jobs.ts, status.ts), the audit log in words (activity.ts), a day on paper
// (day-sheet.ts) and signing out other devices (auth.ts).
import { deviceName } from '../../src/lib/device-name';
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, audit, get, openStore, run, type Store } from '../../src/lib/server/db';
import { FAILING_MS, job, jobFailed, jobOk, judgeJobs, NOTE_MS, safeError, STALLED_MS, TIMER, type JobRow } from '../../src/lib/server/jobs';
import { inOrder, systemStatus } from '../../src/lib/server/status';
import { noteProxy } from '../../src/lib/server/rate';
import { runTicks, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { activity, PAGE } from '../../src/lib/server/activity';
import { actionWords, detail, recordHref, subject } from '../../src/lib/activity';
import { daySheet, pickupsOn } from '../../src/lib/server/day-sheet';
import { browsersOf, createSession, endBrowser, endOtherSessions, staffForSession } from '../../src/lib/server/auth';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { setZone } from '../../src/lib/format';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const now = new Date();
const at = (ms: number) => new Date(now.getTime() + ms);
const H = 3600_000;
beforeEach(async () => {
	s = await openStore(await freshWhere('status'));
	setPluginSource(() => []);
	setZone('UTC');
});
const staff = async (name: string) => Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name + '@example.org'}, 'x', 'staff', ${now.toISOString()})`, s)).lastInsertRowid);
const row = (r: Partial<JobRow>): JobRow => ({ job: TIMER, ok_at: null, failed_at: null, failing_since: null, error: '', ...r });
const judge = (rows: JobRow[], o: Partial<Parameters<typeof judgeJobs>[1]> = {}) => judgeJobs(rows, { off: false, started: at(-24 * H), now, plugins: new Set(['mail']), ...o });

describe('the jobs', () => {
	it('are stalled after a quarter hour of nothing, never just after a start or when turned off', () => {
		expect(judge([row({ ok_at: at(-STALLED_MS).toISOString() })])).toMatchObject({ stalled: false, ok: true });
		expect(judge([row({ ok_at: at(-STALLED_MS - 1).toISOString() })])).toMatchObject({ stalled: true, ok: false });
		expect(judge([], { started: at(-60_000) })).toMatchObject({ stalled: false, ok: true });
		expect(judge([])).toMatchObject({ stalled: true });
		expect(judge([], { off: true })).toMatchObject({ off: true, stalled: false, ok: true });
	});
	it('a job failing for an hour is worth a monitor’s alarm; one of a plugin that isn’t installed says nothing', () => {
		const t = row({ ok_at: now.toISOString() });
		const f = (job: string, ms: number) => row({ job, failing_since: at(-ms).toISOString(), error: 'no' });
		expect(judge([t, f('plugin:mail', 60_000)])).toMatchObject({ ok: true, failing: [{ job: 'plugin:mail' }] });
		expect(judge([t, f('plugin:mail', FAILING_MS + 1)]).ok).toBe(false);
		expect(judge([t, f('plugin:gone', FAILING_MS + 1)])).toMatchObject({ ok: true, failing: [] });
	});
	it('keep since when they fail, clear it at the first success, and write a success at most every five minutes', async () => {
		await jobOk('a', at(-H), s);
		await jobOk('a', at(-H + NOTE_MS - 1), s);
		// The timer is written down every time: "last ran" has to be true to the minute.
		for (const m of [0, 60_000]) await jobOk(TIMER, at(-H + m), s);
		expect((await get<{ ok_at: string }>(sql`SELECT ok_at FROM job_runs WHERE job = ${TIMER}`, s))!.ok_at).toBe(at(-H + 60_000).toISOString());
		await run(sql`DELETE FROM job_runs WHERE job = ${TIMER}`, s);
		expect(await get(sql`SELECT ok_at FROM job_runs`, s)).toEqual({ ok_at: at(-H).toISOString() });
		await jobFailed('a', new Error('one'), at(-2000), s);
		await jobFailed('a', new Error('two'), at(-1000), s);
		expect(await get(sql`SELECT failing_since, failed_at, error FROM job_runs`, s)).toEqual({ failing_since: at(-2000).toISOString(), failed_at: at(-1000).toISOString(), error: 'two' });
		expect(await job('a', () => 1, now, s)).toBe(true);
		expect(await get(sql`SELECT ok_at, failing_since, error FROM job_runs`, s)).toEqual({ ok_at: now.toISOString(), failing_since: null, error: '' });
	});
	it('one plugin’s failure is written down and the next still runs', async () => {
		let ran = 0;
		const p = (id: string, tick: () => void) => ({ id, name: id, description: '', version: '1', migrations: [], hooks: { tick } }) as unknown as Plugin;
		setPluginSource(() => [p('bad', () => { throw new Error('mail to ada@example.org refused'); }), p('good', () => void ran++)]);
		for (const id of ['bad', 'good']) await setEnabled(id, true, null, s);
		expect(await runTicks(s, now)).toBe(1);
		expect(ran).toBe(1);
		const rows = await all<JobRow>(sql`SELECT * FROM job_runs ORDER BY job`, s);
		expect(rows.map((r) => [r.job, !!r.failing_since])).toEqual([['plugin:bad', true], ['plugin:good', false]]);
		expect(rows[0].error).toBe('mail to (an email address) refused');
		const st = await systemStatus(now, s);
		expect(st[0]).toMatchObject({ name: 'bad', state: 'error', today: true, action: { href: '/admin/settings/plugins/bad' } });
	});
	it('an error is shown without addresses, passwords in an address, or keys', () => {
		expect(safeError(new Error('to a.b@example.org\nvia smtp://me:secret@host key_live_abcdefghijklmnopqrstuvwxyz0123'))).toBe('to (an email address) via smtp://host (hidden)');
		expect(safeError('x'.repeat(23) + ' '.repeat(5) + 'y').length).toBeLessThan(30);
	});
});

describe('system status', () => {
	const of = async (k: string) => (await systemStatus(now, s)).find((c) => c.key === k)!;
	it('puts trouble first and asks for a backup nobody has made', async () => {
		expect(inOrder([{ key: 'a', name: '', says: '', state: 'ok' }, { key: 'b', name: '', says: '', state: 'warn' }, { key: 'c', name: '', says: '', state: 'error' }]).map((c) => c.key)).toEqual(['c', 'b', 'a']);
		if (s.dialect === 'postgres') return expect((await of('backup')).state).toBe('off');
		expect((await of('backup')).state).toBe('warn');
		await audit('backup_downloaded', 'settings', null, {}, null, s);
		expect((await of('backup')).state).toBe('ok');
	});
	it('says so when requests come through a proxy nobody told the server about', async () => {
		noteProxy(new Headers());
		expect(await of('proxy')).toBeUndefined();
		noteProxy(new Headers({ 'x-forwarded-for': '203.0.113.7' }));
		expect(await of('proxy')).toMatchObject({ state: 'warn' });
		expect((await of('proxy')).says).not.toContain('203.0');
	});
	it('failed email is trouble until one goes out again', async () => {
		await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'smtp')`, s).catch(() => {});
		const log = (status: string, ms: number) => run(sql`INSERT INTO email_log (at, kind, to_email, subject, via, status) VALUES (${at(ms).toISOString()}, 'test', 'ada@example.org', 'x', 'smtp', ${status})`, s);
		if ((await of('email')).state === 'off') return; // the rest is in the browser test, with email set up
		await log('failed', -2 * H);
		expect(await of('email')).toMatchObject({ state: 'error', today: true });
		expect((await of('email')).says).not.toContain('ada@');
		await log('sent', -H);
		expect((await of('email')).state).toBe('warn');
	});
});

describe('activity', () => {
	it('pages newest first without a gap or a repeat, and filters by who, kind and booking', async () => {
		const ada = await staff('Ada');
		for (let i = 0; i < PAGE + 5; i++) await audit(i % 2 ? 'scan_in' : 'booking_created', 'booking', i + 1, {}, i % 3 ? ada : null, s);
		await audit('invoice_issued', 'invoice', 4, {}, null, s);
		const one = await activity({}, s);
		const two = await activity({ before: one.more }, s);
		const ids = [...one.rows, ...two.rows].map((r) => r.id);
		expect(ids.length).toBe(PAGE + 6);
		expect(ids).toEqual([...new Set(ids)].sort((a, b) => b - a));
		expect(two.more).toBeNull();
		expect((await activity({ kind: 'scans' }, s)).rows.every((r) => r.what === 'Scanned an item back')).toBe(true);
		expect((await activity({ kind: 'bookings' }, s)).rows.every((r) => r.what === 'Made a booking')).toBe(true);
		expect((await activity({ kind: 'other' }, s)).rows.map((r) => r.what)).toEqual(['Invoice issued']);
		expect((await activity({ staff: ada }, s)).rows.every((r) => r.who === 'Ada')).toBe(true);
		expect((await activity({ booking: 7 }, s)).rows.map((r) => r.href)).toEqual(['/admin/bookings/7']);
		expect((await activity({ kind: 'nonsense' }, s)).kind).toBeNull();
		await audit('signin', 'staff', ada, {}, ada, s);
		await audit('signin_refused', 'staff', null, {}, null, s);
		expect((await activity({}, s)).rows.slice(0, 2).map((r) => r.what)).toEqual(['A sign-in was refused', 'Invoice issued']);
		for (const ask of [{ kind: 'all' }, { kind: 'people' }]) expect((await activity(ask, s)).rows.slice(0, 2).map((r) => r.what)).toEqual(['A sign-in was refused', 'Signed in']);
		expect((await activity({ staff: ada, kind: 'all' }, s)).rows[0].what).toBe('Signed in');
		expect((await activity({ staff: ada }, s)).rows.some((r) => r.what === 'Signed in')).toBe(false);
	});
	it('names the gear, the plugin and the person, and a person only to someone who may see people', async () => {
		await run(sql`INSERT INTO models (id, name, created_at) VALUES (900, 'Tripod', ${now.toISOString()})`, s);
		await run(sql`INSERT INTO items (id, model_id, code, created_at) VALUES (901, 900, 'TRP901', ${now.toISOString()})`, s);
		await run(sql`INSERT INTO borrowers (id, name, created_at) VALUES (902, 'Maya Chen', ${now.toISOString()})`, s);
		setPluginSource(() => [{ id: 'mail', name: 'Mail to everyone' } as Plugin]);
		await audit('scan_in', 'booking', 12345, { item: 901 }, null, s);
		await audit('plugin_on', 'plugin', null, { plugin: 'mail' }, null, s);
		await audit('borrower_created', 'borrower', 902, {}, null, s);
		await audit('item_saved', 'item', 999999, {}, null, s);
		const see = (await activity({ people: true }, s)).rows.slice(0, 4);
		expect(see.map((r) => [r.what, r.gear, r.name])).toEqual([['Changed an item', null, null], ['Added a person', null, 'Maya Chen'], ['Installed a plugin', 'Mail to everyone', null], ['Scanned an item back', 'Tripod TRP901', null]]);
		expect(JSON.stringify((await activity({}, s)).rows)).not.toContain('Maya');
		for (const d of ['null', '[]', '{"item":"1 OR 1=1"}', '{"item":-1}', 'x']) expect(Object.values(subject(d)).filter(Boolean)).toEqual([]);
	});
	it('says an earlier return in words and nothing else the log keeps', () => {
		expect(detail(JSON.stringify({ item: 3, came_back: '2026-12-01T15:00:00.000Z', why: 'app_down' }))).toBe('Came back Tue, Dec 1, 3 PM: the app was down');
		for (const d of ['{"reason":"private words"}', 'not json', '{"came_back":"<b>"}', 'null']) expect(detail(d)).toBe('');
		// The home page says what a visitor would notice: it went off, or shows another photo.
		expect(actionWords('home_page_saved')).toBe('Changed the home page');
		expect([{ home: 'off', photo: 'same' }, { home: 'on', photo: 'new' }, { home: 'same', photo: 'removed' }, { home: 'same', photo: 'same' }].map((d) => detail(JSON.stringify(d)))).toEqual(['Turned off', 'Turned on. New photo', 'Photo removed', '']);
		expect(actionWords('strike_added')).toBe('Strike added');
		expect(actionWords('crm_contact_saved')).toBe('CRM contact saved');
		expect(recordHref('constructor', 3)).toBeNull();
		expect(recordHref('item', null)).toBeNull();
	});
});

describe('a day on paper', () => {
	it('lists pickups with what is booked and late gear with its labels; phones only when asked for', async () => {
		const m = await modelId('Camera', 'Cameras', s);
		const [one] = await addItems(m, 3, [], null, s);
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${one}`, s))!.code;
		const noon = new Date(now);
		noon.setUTCHours(12, 0, 0, 0);
		const who = Number((await run(sql`INSERT INTO borrowers (name, phone, created_at) VALUES ('Ada Park', '555 010 0100', ${now.toISOString()})`, s)).lastInsertRowid);
		const mk = async (p: Date, r: Date) => {
			const b = await createBooking({ borrowerId: who, pickupAt: at(H), returnAt: at(2 * H), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
			if (!b.ok) throw new Error('not booked');
			await run(sql`UPDATE bookings SET pickup_at = ${p.toISOString()}, return_at = ${r.toISOString()} WHERE id = ${b.id}`, s);
			return b.id;
		};
		const pick = await mk(noon, new Date(noon.getTime() + 48 * H));
		const late = await mk(at(-50 * H), at(60_000));
		expect((await scanOut(late, code, null, now, s)).ok).toBe(true);
		await run(sql`UPDATE bookings SET return_at = ${at(-40 * H).toISOString()} WHERE id = ${late}`, s);
		const d = await daySheet(noon, { phones: true, now }, s);
		expect(d.pickups.map((r) => [r.id, r.gear, r.phone])).toEqual([[pick, ['1 × Camera'], '555 010 0100']]);
		expect(d.late.map((r) => [r.id, r.gear])).toEqual([[late, [`Camera (${code})`]]]);
		expect(d.back).toEqual([]);
		expect(JSON.stringify(await daySheet(noon, { phones: false, now }, s))).not.toContain('555');
		expect((await daySheet(new Date(noon.getTime() + 24 * H), { phones: false, now }, s)).pickups).toEqual([]);
	});

	it('a rental partly picked up is still a pickup, for the pieces never handed over only', async () => {
		const m = await modelId('Camera', 'Cameras', s);
		const items = await addItems(m, 3, [], null, s);
		const codes = await Promise.all(items.map(async (i) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${i}`, s))!.code));
		const who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Bo Lind', ${now.toISOString()})`, s)).lastInsertRowid);
		const b = await createBooking({ borrowerId: who, pickupAt: at(H), returnAt: at(30 * H), lines: [{ target: { modelId: m }, qty: 3 }], staffId: null }, s);
		if (!b.ok) throw new Error('not booked');
		// Booked for yesterday, so only "waiting since an earlier day" can list it.
		await run(sql`UPDATE bookings SET pickup_at = ${at(-26 * H).toISOString()} WHERE id = ${b.id}`, s);
		const list = async () => (await daySheet(now, { phones: false, now }, s)).pickups.map((r) => [r.id, r.gear, !!r.partly]);
		expect(await list()).toEqual([[b.id, ['3 × Camera'], false]]);
		for (const c of codes.slice(0, 2)) expect((await scanOut(b.id, c, null, now, s)).ok).toBe(true);
		for (const c of codes.slice(0, 2)) expect((await scanIn(c, null, { now }, s)).ok).toBe(true);
		// Two went out and came back: one is owed, on paper and on Today alike.
		expect(await list()).toEqual([[b.id, ['1 × Camera'], true]]);
		expect((await pickupsOn(now, { phones: false, now }, s)).map((r) => [r.id, r.partly])).toEqual([[b.id, true]]);
		expect((await scanOut(b.id, codes[2], null, now, s)).ok).toBe(true);
		expect(await list()).toEqual([]);
		// Once it is late, only the piece still out is asked for, not the two that came back.
		await run(sql`UPDATE bookings SET return_at = ${at(-H).toISOString()} WHERE id = ${b.id}`, s);
		expect((await daySheet(now, { phones: false, now }, s)).late.map((r) => [r.id, r.gear])).toEqual([[b.id, [`Camera (${codes[2]})`]]]);
	});
});

describe('signing out other devices', () => {
	it('ends every session of that person but the one kept, and nobody else’s', async () => {
		const [ada, bo] = [await staff('ada'), await staff('bo')];
		const here = await createSession(ada, s), there = await createSession(ada, s), other = await createSession(bo, s);
		expect(await endOtherSessions(ada, here.token, s)).toBe(1);
		expect(await staffForSession(here.token, s)).toMatchObject({ id: ada });
		expect(await staffForSession(there.token, s)).toBeNull();
		expect(await endOtherSessions(ada, undefined, s)).toBe(1);
		expect(await staffForSession(other.token, s)).toMatchObject({ id: bo });
	});
	it('lists each browser by name, this one first, and signs out only one of their own', async () => {
		const [ada, bo] = [await staff('ada'), await staff('bo')];
		const here = await createSession(ada, s, deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'));
		const phone = await createSession(ada, s, deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1'));
		const his = await createSession(bo, s);
		await run(sql`UPDATE sessions SET seen_at = '2099-01-01T00:00:00.000Z' WHERE device LIKE 'Safari%'`, s);
		const list = await browsersOf(ada, here.token, s);
		expect(list.map((b) => [b.device, b.here])).toEqual([['Chrome on Windows', true], ['Safari on an iPhone', false]]);
		expect(JSON.stringify(list)).not.toContain(phone.token);
		const [bos] = await browsersOf(bo, undefined, s);
		expect(bos).toMatchObject({ device: 'A browser', here: false });
		expect(await endBrowser(ada, bos.ref, s)).toBe(false);
		expect(await endBrowser(ada, '%', s)).toBe(false);
		expect(await endBrowser(ada, list[1].ref, s)).toBe(true);
		expect(await staffForSession(phone.token, s)).toBeNull();
		expect(await staffForSession(his.token, s)).toMatchObject({ id: bo });
		// Last used moves at most every quarter of an hour, and the person that comes back holds nothing else.
		await run(sql`UPDATE sessions SET seen_at = '2020-01-01T00:00:00.000Z' WHERE staff_id = ${ada}`, s);
		expect(Object.keys((await staffForSession(here.token, s))!)).not.toContain('seen_at');
		expect((await browsersOf(ada, here.token, s))[0].seen_at > '2026').toBe(true);
	});
	it('names what it knows, and nothing for a line that says nothing', () => {
		expect(deviceName('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36 EdgA/140.0')).toBe('Edge on Android');
		expect(deviceName('Mozilla/5.0 (X11; CrOS x86_64) Chrome/140.0 Safari/537.36')).toBe('Chrome on a Chromebook');
		expect(deviceName('curl/8.0')).toBe('');
		expect(deviceName(null)).toBe('');
	});
});
