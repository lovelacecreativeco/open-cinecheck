// What helps whoever looks after the program: finding a setting, what a change of settings was, being told of trouble, and
// slow pages.
import { existsSync } from 'node:fs';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { CORE_SETTINGS, findSettings } from '../../src/lib/find-setting';
import { findSetting, MOST_FOUND } from '../../src/lib/server/find-setting';
import { changedWords, detail, whatChanged } from '../../src/lib/activity';
import { saveSettings, setEnabled, setPluginSource, settingsChanged } from '../../src/lib/server/plugins';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import { QUIET_AFTER, tellTrouble, TROUBLE_AFTER, troubleNow, type Seen } from '../../src/lib/server/trouble-email';
import { forgetSlow, noteTime, slowFrom, slowPages, SLOW_MS } from '../../src/lib/server/slow-pages';
import { systemStatus } from '../../src/lib/server/status';
import { jobFailed, jobOk, TIMER } from '../../src/lib/server/jobs';
import { DEFAULT_TERMS } from '../../src/lib/terms';
import { gate } from '../../src/lib/permissions';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

let s: Store;
const NOW = new Date(), at = (ms: number) => new Date(NOW.getTime() + ms), MIN = 60_000;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-after'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	forgetSlow();
});
afterEach(() => void vi.restoreAllMocks());
const admin = { id: 1, name: 'A', role: 'admin', all: true, perms: [] } as never, worker = { id: 2, name: 'B', role: 'staff', perms: ['settings.see', 'holds.use'] } as never;

describe('finding a setting', () => {
	it('every page it names is there, and the permission it says is the one the page asks for', () => {
		for (const r of CORE_SETTINGS) {
			const path = r.href.split('#')[0];
			expect(existsSync(`src/routes${path}/+page.svelte`), path).toBe(true);
			const ask = (perms: string[]) => gate({ pathname: path, routeId: path, method: 'GET', action: '', ready: true, staff: { id: 1, name: 'x', email: 'x', role: 'staff', roleName: '', perms } as never });
			expect(ask([r.perm, 'settings.see']), `${path} with ${r.perm}`).not.toBe('refuse');
			if (r.perm !== 'settings.see') expect(ask(['settings.see']), `${path} without ${r.perm}`).toBe('refuse');
		}
	});
	const names = (t: string) => findSettings(CORE_SETTINGS, t).map((r) => `${r.where}: ${r.label}`);
	it('finds by the start of any word, names before other words, and every word has to fit', () => {
		expect(names('logo')).toEqual(['General: Logo', 'General: What the logo says']);
		expect(names('Longest')[0]).toBe('Rules: Longest checkout');
		expect(names('smtp')).toEqual(['Email: How email is sent']);
		expect(names('2fa')).toEqual(['Roles: Second step at sign-in']);
		expect(names('reply to')[0]).toBe('Email: Replies go to');
		expect(names('permissions')).toEqual(['Roles: What each person may do']);
		expect(names('how do I change the time zone')).toEqual(['General: Time zone']);
		expect(names('email')[0]).toBe('Settings: Email');
		expect(names('email')).toContain('Email: How email is sent');
		expect(names('logo smtp')).toEqual([]);
		expect(names('zone')).toEqual(['General: Time zone']);
		expect(names('one')).toEqual(expect.not.arrayContaining(['General: Time zone']));
	});
	it('nothing typed finds nothing; only small words still find what is called so', () => {
		expect(findSettings(CORE_SETTINGS, '  .,  ')).toEqual([]);
		expect(names('settings').length).toBeGreaterThan(5);
	});
	it('finds an installed plugin’s settings and pages, in the site’s words, and only what this person may open', async () => {
		const terms = { ...DEFAULT_TERMS, booking: 'Loan', bookings: 'Loans' };
		// Not installed yet: said so, and it leads to where it is installed, for whoever may do that.
		expect((await findSetting('strikes', admin, terms, s)).found).toEqual([{ label: expect.stringContaining('strikes'), where: 'Plugins, not installed', href: '/admin/settings/plugins#plugin-holds' }]);
		expect((await findSetting('strikes', worker, terms, s)).all).toBe(0);
		await setEnabled('holds', true, null, s);
		const mine = await findSetting('strikes', admin, terms, s), theirs = await findSetting('strikes', worker, terms, s);
		expect(mine.found.map((x) => x.href)).toEqual(expect.arrayContaining(['/admin/settings/plugins/holds', '/admin/p/holds']));
		expect(mine.found.some((x) => x.href.startsWith('/admin/settings/plugins/holds#ps-holds-'))).toBe(true);
		expect(theirs.found.some((x) => x.href.includes('#ps-'))).toBe(false);
		expect(theirs.found.map((x) => x.href)).toContain('/admin/p/holds');
		expect((await findSetting('time between', admin, terms, s)).found[0].label).toBe('Time between loans');
	});
	it('shows the closest and says how many there are', async () => {
		for (const p of PLUGINS.slice(0, 30)) await setEnabled(p.id, true, null, s);
		const r = await findSetting('settings', admin, DEFAULT_TERMS, s), e = await findSetting('e', admin, DEFAULT_TERMS, s);
		expect(e.found).toHaveLength(MOST_FOUND);
		expect(e.all).toBeGreaterThan(MOST_FOUND);
		expect(r.all).toBeGreaterThan(0);
	});
});

describe('what a change of settings was', () => {
	it('says each thing that is different, and never a password or a long text', () => {
		const fields = [
			{ key: 'n', label: 'Points', type: 'number', default: 1 }, { key: 'b', label: 'Send it', type: 'boolean', default: false }, { key: 'k', label: 'API key', type: 'secret', default: '' },
			{ key: 't', label: 'Terms', type: 'textarea', default: '' }, { key: 'o', label: 'Color', type: 'text', default: 'r', options: [{ value: 'r', label: 'Red' }, { value: 'g', label: 'Green' }] }, { key: 'x', label: 'Name', type: 'text', default: '' }
		] as never;
		const was = { n: 1, b: false, k: '', t: 'old words', o: 'r', x: 'A' };
		expect(settingsChanged(fields, was, was)).toBe('');
		expect(settingsChanged(fields, was, { n: 2, b: true, k: 'sealed:abc', t: 'very private', o: 'g', x: '' })).toBe('Points: 1 → 2. Send it: on. API key: changed. Terms: changed. Color: Red → Green. Name: A → empty');
		expect(settingsChanged(fields, { ...was, k: 'sealed:abc', b: true }, was)).toBe('Send it: off. API key: removed');
		expect(settingsChanged(fields, was, { ...was, x: 'y'.repeat(200) })).toHaveLength('Name: A → '.length + 60);
	});
	it('is kept beside who and when, and read out by Activity', async () => {
		await setEnabled('holds', true, null, s);
		const def = PLUGINS.find((p) => p.id === 'holds')!, num = def.settings!.find((f) => f.type === 'number')!;
		const f = new FormData();
		for (const x of def.settings!) if (x.type === 'boolean' ? x.default : true) f.set(x.key, x.type === 'boolean' ? 'yes' : String(x.default));
		await saveSettings('holds', f, null, s);
		f.set(num.key, String(Number(num.default) + 1));
		await saveSettings('holds', f, null, s);
		const rows = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'plugin_settings' ORDER BY id`, s);
		expect(JSON.parse(rows[0].data)).toEqual({ plugin: 'holds' });
		expect(detail(rows[1].data)).toBe(`${num.label}: ${num.default} → ${Number(num.default) + 1}`);
	});
	it('cuts a very long list, and says how many more', () => {
		const t = changedWords(Array.from({ length: 50 }, (_, i) => `Setting ${i}: a → b`));
		expect(t).toMatch(/\. And \d+ more$/);
		expect(t.length).toBeLessThan(430);
		const shown = (t.match(/Setting/g) ?? []).length, more = Number(/And (\d+) more$/.exec(t)![1]);
		expect(shown + more).toBe(50);
		expect(whatChanged([['A', 1, 1], ['B', '', '', true]])).toEqual({});
		expect(whatChanged([['A', null, ''], ['On', false, true], ['L', '', 'x', true], ['C', 'a', 'b']])).toEqual({ changed: 'On: on. L: changed. C: a → b' });
	});
});

describe('being told of trouble', () => {
	const bad = (...k: string[]) => k.map((key) => ({ key }));
	it('tells after a quarter of an hour, once, and again only after it had worked for an hour', () => {
		let seen: Seen = {};
		const look = (m: number, ...k: string[]) => {
			const r = troubleNow(seen, bad(...k), at(m * MIN));
			seen = r.seen;
			return r.tell;
		};
		expect(look(0, 'backup')).toEqual([]);
		expect(look(14.9, 'backup')).toEqual([]);
		expect(look(15, 'backup', 'email')).toEqual(['backup']);
		expect(look(20, 'backup', 'email')).toEqual([]);
		expect(look(30, 'backup', 'email')).toEqual(['email']);
		expect(look(40, 'email')).toEqual([]);
		expect(look(60, 'backup', 'email')).toEqual([]); // back within the hour: the same trouble
		expect(seen.backup.well).toBeUndefined();
		expect(look(70)).toEqual([]);
		expect(look(129)).toEqual([]);
		expect(Object.keys(seen).sort()).toEqual(['backup', 'email']);
		expect(look(130)).toEqual([]);
		expect(seen).toEqual({});
		expect(look(140, 'backup')).toEqual([]);
		expect(look(155, 'backup')).toEqual(['backup']);
	});
	it('holds on random days: never before a quarter of an hour, and once for each time it broke', () => {
		let x = 7;
		const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647;
		for (let n = 0; n < 200; n++) {
			let seen: Seen = {}, t = 0, down: number | null = null, upSince = -Infinity, told = false;
			for (let i = 0; i < 60; i++) {
				t += Math.ceil(rnd() * 25);
				const broken = rnd() < (n % 2 ? 0.5 : 0.85), r = troubleNow(seen, broken ? bad('a') : [], at(t * MIN));
				seen = r.seen;
				if (broken) {
					if (down === null || t - upSince >= QUIET_AFTER / MIN) { down = t; told = false; }
					upSince = Infinity;
					const due: boolean = !told && t - down >= TROUBLE_AFTER / MIN;
					expect(r.tell, `run ${n}, minute ${t}`).toEqual(due ? ['a'] : []);
					told ||= due;
				} else {
					if (upSince === Infinity) upSince = t;
					expect(r.tell).toEqual([]);
				}
			}
		}
	});
	it('emails every administrator once when it is on, raises its event either way, and sends nothing about email itself', async () => {
		process.env.SECRET_KEY = 'test-secret-key-0123456789';
		for (const [k, v] of [['email_via', 'smtp'], ['smtp_host', 'localhost'], ['email_from', 'desk@example.org']]) await run(sql`INSERT INTO settings (key, value) VALUES (${k}, ${v})`, s);
		for (const [n, role, gone] of [['ann', 'admin', null], ['bob', 'admin', null], ['cy', 'staff', null], ['di', 'admin', NOW.toISOString()]]) await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at, removed_at) VALUES (${n}, ${`${n}@example.org`}, 'x', ${role}, ${NOW.toISOString()}, ${gone})`, s);
		const look = async (m: number) => {
			await jobOk(TIMER, at(m * MIN), s);
			return tellTrouble(at(m * MIN), s, 0);
		};
		await jobFailed('uploads', new Error('disk full'), at(0), s);
		expect(await look(0)).toEqual([]);
		expect(await look(16)).toEqual(['uploads']);
		const events = () => all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'due_core_system_trouble'`, s);
		expect((await events()).map((r) => JSON.parse(r.data).part)).toEqual(['uploads']);
		expect(await all(sql`SELECT * FROM email_outbox`, s)).toHaveLength(0); // off until chosen
		await changeAutoEmail('core.system_trouble', { on: true }, null, s);
		await jobFailed('empty', new Error('no'), at(17 * MIN), s);
		await look(20);
		expect(await look(36)).toEqual(['empty']);
		expect(await look(41)).toEqual([]);
		const sent = await all<{ to_email: string; subject: string }>(sql`SELECT to_email, subject FROM email_log ORDER BY to_email`, s);
		expect(sent.map((x) => x.to_email)).toEqual(['ann@example.org', 'bob@example.org']);
		expect(sent[0].subject).toContain('Closing bookings with nothing left on them isn’t working');
		// Email that can't go out: the event, and nobody is written to.
		await run(sql`UPDATE email_log SET status = 'failed', at = ${at(42 * MIN).toISOString()}`, s);
		await look(45);
		expect(await look(61)).toEqual(['email']);
		expect(await all(sql`SELECT id FROM email_log`, s)).toHaveLength(2);
		expect((await events()).map((r) => JSON.parse(r.data).part)).toEqual(['uploads', 'empty', 'email']);
	});
	it('looks every five minutes, not every one, and forgets when all is well for an hour', async () => {
		await jobFailed('uploads', new Error('x'), at(200 * MIN), s);
		await jobOk(TIMER, at(200 * MIN), s);
		await tellTrouble(at(200 * MIN), s, 0);
		expect(await get(sql`SELECT value FROM settings WHERE key = 'trouble_seen'`, s)).toBeTruthy();
		await run(sql`DELETE FROM settings WHERE key = 'trouble_seen'`, s);
		await tellTrouble(at(203 * MIN), s);
		expect(await get(sql`SELECT value FROM settings WHERE key = 'trouble_seen'`, s)).toBeUndefined();
		await tellTrouble(at(205 * MIN), s);
		expect(await get(sql`SELECT value FROM settings WHERE key = 'trouble_seen'`, s)).toBeTruthy();
		await jobOk('uploads', at(206 * MIN), s);
		for (const m of [211, 272]) {
			await jobOk(TIMER, at(m * MIN), s);
			await tellTrouble(at(m * MIN), s, 0);
		}
		expect(await get(sql`SELECT value FROM settings WHERE key = 'trouble_seen'`, s)).toBeUndefined();
	});
});

describe('slow pages', () => {
	it('are noted by route, never by address, and counted for a day', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(noteTime('GET', '/admin/items/[id]', SLOW_MS - 1)).toBe(false);
		expect(noteTime('GET', null, 60_000)).toBe(false);
		expect(noteTime('GET', '/admin/items/[id]', SLOW_MS)).toBe(true);
		expect(noteTime('POST', '/admin/(x)/sheets', 7250)).toBe(true);
		expect(said.mock.calls.map((c) => c[0])).toEqual(['[slow] /admin/items/[id] took 3.0 s', '[slow] POST /admin/sheets took 7.3 s']);
		expect(slowPages()).toEqual({ count: 2, most: false, slowest: { route: 'POST /admin/sheets', ms: 7250 } });
		expect(slowPages(Date.now() + 86400_000).count).toBe(0);
		const line = async () => (await systemStatus(new Date(), s)).find((c) => c.key === 'slow');
		expect(await line()).toMatchObject({ state: 'ok', says: '2 pages took long in the last day. The slowest: POST /admin/sheets, 7.3 seconds.' });
		for (let i = 0; i < 19; i++) noteTime('GET', '/gear', 3000);
		expect(await line()).toMatchObject({ state: 'warn' });
		for (let i = 0; i < 300; i++) noteTime('GET', '/gear', 3000);
		expect(slowPages()).toMatchObject({ count: 200, most: true });
		forgetSlow();
		expect(await line()).toBeUndefined();
	});
	it('what is slow can be set, or turned off', () => {
		expect([undefined, '', 'x', '500', '0', 'off', '-5'].map((v) => slowFrom(v))).toEqual([SLOW_MS, SLOW_MS, SLOW_MS, 500, Infinity, Infinity, SLOW_MS]);
	});
});
