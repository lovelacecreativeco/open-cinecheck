// The set-up guide (opencinecheck.com/docs/settings/setup-guide): every answer asks only for things that exist, a suggestion changes nothing
// until someone who may change Settings applies it, only what they ticked is made, once, and a password is never
// read or set this way.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, all, get, type Store } from '../../src/lib/server/db';
import { pluginList, saveSettings, setPluginSource } from '../../src/lib/server/plugins';
import { readSettings } from '../../src/lib/server/settings';
import { checkSetup, setupNow } from '../../src/lib/server/setup-changes';
import { applyProposal, dismissProposal, MAX_EACH, MAX_OPEN, openProposals, proposal, propose } from '../../src/lib/server/setup-proposals';
import { changesFor, GUIDE, mergeChanges } from '../../src/lib/setup-guide';
import { PLUGINS as plugins } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

let s: Store, admin: number, staff: number;
const person = async (name: string, role: string) => Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name + '@example.org'}, 'x', ${role}, ${new Date().toISOString()})`, s)).lastInsertRowid);
const installed = async () => (await pluginList(s)).filter((p) => p.enabled).map((p) => p.id).sort();
const setting = async (id: string, key: string) => (await pluginList(s)).find((p) => p.id === id)!.values[key];
const ticks = async (id: number) => (await proposal(id, s))!.changes.map((c) => c.n);

beforeEach(async () => {
	s = await openStore(await freshWhere('guide'));
	setPluginSource(() => plugins);
	admin = await person('Boss', 'admin');
	staff = await person('Counter', 'staff');
});

describe('the questions', () => {
	it('every answer’s changes can be made on a fresh program', async () => {
		for (const q of GUIDE) for (const o of q.options) for (const c of o.changes) expect(await checkSetup(c, s), `${q.id}: ${o.value}`).toMatchObject({ ok: true });
	});
	it('ids and values are each used once', () => {
		expect(new Set(GUIDE.map((q) => q.id)).size).toBe(GUIDE.length);
		for (const q of GUIDE) expect(new Set(q.options.map((o) => o.value)).size, q.id).toBe(q.options.length);
	});
	it('reads answers, says which one is wrong, and lets the last word win', () => {
		expect(changesFor({ late: 'hold', limits: ['trained', 'hours'] })).toEqual({ ok: true, changes: ['reminders', 'holds', 'certifications', 'hours'].map((plugin) => ({ kind: 'install', plugin })) });
		expect(changesFor({ paint: 'red' })).toMatchObject({ ok: false, message: expect.stringContaining('paint') });
		expect(changesFor({ late: 'never' })).toMatchObject({ ok: false, message: expect.stringContaining('list, email, hold') });
		expect(changesFor({ late: ['list', 'email'] })).toMatchObject({ ok: false, message: expect.stringContaining('one answer') });
		expect(changesFor({ toString: 'x' } as never)).toMatchObject({ ok: false });
		expect(mergeChanges([{ kind: 'word', word: 'gear', value: 'Props' }, { kind: 'word', word: 'gear', value: 'Tools' }])).toEqual([{ kind: 'word', word: 'gear', value: 'Tools' }]);
	});
});

describe('a suggestion', () => {
	it('changes nothing until it is applied, then makes only what was ticked, once', async () => {
		const before = await readSettings(s);
		const r = await propose({ source: 'Test', answers: { place: 'rental', late: 'hold' }, changes: [{ kind: 'setting', plugin: 'holds', key: 'strikes_to_hold', value: 5 }, { kind: 'program', key: 'name', value: 'Harbor Rentals' }] }, null, s);
		if (!r.ok) throw new Error(r.message);
		expect(await installed()).toEqual([]);
		expect(await readSettings(s)).toEqual(before);
		const p = (await proposal(r.id, s))!;
		expect(p.changes.find((c) => c.change.kind === 'setting')).toMatchObject({ from: '3', to: '5' });
		// Reminders is unticked.
		const keep = p.changes.filter((c) => !(c.change.kind === 'install' && c.change.plugin === 'reminders')).map((c) => c.n);
		const [one, two] = await Promise.all([applyProposal(r.id, keep, admin, s), applyProposal(r.id, keep, admin, s)]);
		expect([one.ok, two.ok].sort()).toEqual([false, true]);
		expect(await installed()).toEqual(['holds']);
		expect(await setting('holds', 'strikes_to_hold')).toBe(5);
		expect(await setting('holds', 'hold_days')).toBe(30);
		expect(await readSettings(s)).toMatchObject({ name: 'Harbor Rentals', terms: { borrower: 'Customer' } });
		expect((await proposal(r.id, s))!).toMatchObject({ status: 'applied', decided_by: 'Boss' });
		expect((await dismissProposal(r.id, admin, s)).ok).toBe(false);
	});

	it('can’t be applied by someone who may not change Settings: it goes back to waiting', async () => {
		const r = await propose({ source: 'Test', answers: { late: 'email' } }, null, s);
		if (!r.ok) throw new Error(r.message);
		expect(await applyProposal(r.id, await ticks(r.id), staff, s)).toMatchObject({ ok: false, message: expect.stringContaining('Settings') });
		expect(await installed()).toEqual([]);
		expect((await openProposals(s)).map((p) => p.id)).toEqual([r.id]);
	});

	it('refuses what can’t be made, in words, and keeps nothing of it', async () => {
		const no = async (changes: Parameters<typeof propose>[0]['changes']) => {
			const r = await propose({ source: 'Test', changes }, null, s);
			expect(r.ok).toBe(false);
			return r.ok ? '' : r.message;
		};
		expect(await no([{ kind: 'install', plugin: 'nope' }])).toContain('nope');
		expect(await no([{ kind: 'install', plugin: 'holds' }, { kind: 'setting', plugin: 'holds', key: 'hold_days', value: 9999 }])).toContain('365');
		expect(await no([{ kind: 'setting', plugin: 'holds', key: 'hold_days', value: 10 }])).toContain('isn’t installed');
		expect(await no([{ kind: 'install', plugin: 'reminders' }, { kind: 'setting', plugin: 'reminders', key: 'send_overdue', value: 'maybe' }])).toContain('true or false');
		expect(await no([{ kind: 'word', word: 'constructor', value: 'x' }])).toContain('no word');
		expect(await no([{ kind: 'program', key: 'time_zone', value: 'Mars/Base' }])).toContain('time zone');
		expect(await no([{ kind: 'install', plugin: 'stripe' }, { kind: 'setting', plugin: 'stripe', key: 'secret_key', value: 'sk' }])).toContain('only a person');
		expect(await no([])).toContain('nothing to change');
		expect(await all(sql`SELECT id FROM setup_proposals`, s)).toEqual([]);
	});

	it('leaves out what is so already, and only so many wait at once', async () => {
		const first = await propose({ source: 'Test', answers: { late: 'email' } }, null, s);
		if (!first.ok) throw new Error(first.message);
		await applyProposal(first.id, await ticks(first.id), admin, s);
		const again = await propose({ source: 'Test', answers: { late: 'hold' } }, null, s);
		expect(again).toMatchObject({ ok: true, already: 1 });
		expect(MAX_EACH).toBe(5);
		for (let i = 1; i < MAX_EACH; i++) expect((await propose({ source: 'Test', answers: { late: 'hold' } }, null, s)).ok).toBe(true);
		expect(await propose({ source: 'Test', answers: { late: 'hold' } }, null, s)).toMatchObject({ ok: false, message: expect.stringContaining('of your suggestions') });
		for (let i = MAX_EACH; i < MAX_OPEN; i++) expect((await propose({ source: `Test ${i}`, answers: { late: 'hold' } }, null, s)).ok).toBe(true);
		expect(await propose({ source: 'Another', answers: { late: 'hold' } }, null, s)).toMatchObject({ ok: false, message: expect.stringContaining('waiting') });
	});

	it('a plugin’s settings come right after installing it, however they were sent', async () => {
		const install = { kind: 'install' as const, plugin: 'holds' }, strikes = { kind: 'setting' as const, plugin: 'holds', key: 'strikes_to_hold', value: 5 };
		for (const changes of [[install, strikes], [strikes, install]]) {
			const r = await propose({ source: 'Test', changes }, null, s);
			if (!r.ok) throw new Error(r.message);
			expect((await proposal(r.id, s))!.changes.map((c) => c.change.kind)).toEqual(['install', 'setting']);
		}
	});

	it('a setting whose plugin was left out isn’t made, and an id that can’t be one is nobody’s', async () => {
		const r = await propose({ source: 'Test', changes: [{ kind: 'install', plugin: 'holds' }, { kind: 'setting', plugin: 'holds', key: 'strikes_to_hold', value: 5 }] }, null, s);
		if (!r.ok) throw new Error(r.message);
		const only = (await proposal(r.id, s))!.changes.filter((c) => c.change.kind === 'setting').map((c) => c.n);
		expect(await applyProposal(r.id, only, admin, s)).toMatchObject({ ok: false, message: expect.stringContaining('isn’t installed') });
		expect((await proposal(r.id, s))!.status).toBe('open');
		expect(await setting('holds', 'strikes_to_hold')).toBe(3);
		for (const id of [NaN, 1.5, 0, 9_999_999_999]) {
			expect(await applyProposal(id, [0], admin, s)).toMatchObject({ ok: false });
			expect(await dismissProposal(id, admin, s)).toMatchObject({ ok: false });
		}
	});

	it('changing one setting keeps the rest, a saved password included, and reading the set-up never shows one', async () => {
		process.env.SECRET_KEY = 'x'.repeat(40);
		const f = new FormData();
		f.set('url', 'https://hooks.slack.com/services/T000/B000/abcdefghijklmnop');
		const saved = await saveSettings('slack', f, admin, s);
		expect(saved, saved.message).toMatchObject({ ok: true });
		const raw = async () => JSON.parse((await get<{ settings: string }>(sql`SELECT settings FROM plugin_state WHERE id = 'slack'`, s))!.settings);
		const sealed = (await raw()).url;
		expect(sealed).toBeTruthy();
		const r = await propose({ source: 'Test', changes: [{ kind: 'install', plugin: 'slack' }, { kind: 'setting', plugin: 'slack', key: 'names', value: true }] }, null, s);
		if (!r.ok) throw new Error(r.message);
		await applyProposal(r.id, await ticks(r.id), admin, s);
		expect(await raw()).toMatchObject({ url: sealed, names: true });
		const now = JSON.stringify(await setupNow('slack', s));
		expect(now).toContain('"names"');
		expect(now).not.toMatch(/hooks\.slack|"url"/);
		expect(now).not.toContain(String(sealed));
	});
});
