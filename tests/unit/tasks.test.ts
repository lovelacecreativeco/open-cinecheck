// Tasks: whose, by when and about what. One that repeats comes back once; the day is said once; a leaver's go to somebody.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { hookContext, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import type { PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { tasks } from '../../src/plugins/tasks/index';
import { nextDay, sayDue, taskOf } from '../../src/plugins/tasks/store';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam: number, jo: number, ada: number, now: Date;
const ZONE = 'America/New_York';
const page = (at = '', form: Json = {}, who = sam) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, String(v));
	return {
		db: pluginDb(s), core: coreFor(who, s), settings: {}, now, zone: ZONE, staffId: who, terms: {}, url: new URL(at, 'http://x/p/tasks/'),
		staffRole: who === sam ? 'admin' : 'staff', form: f
	} as unknown as PageContext & { form: FormData };
};
const press = async (sub: string, action: string, form: Json, who = sam) => (await tasks.pages![sub].actions![action](page('', form, who))) as Json;
const load = async (sub: string, at = '', who = sam) => JSON.stringify(await tasks.pages![sub].load!(page(at, {}, who)));
const add = async (form: Json, who = sam) => { const r = await press('add', 'add', form, who); if (!r.redirect) throw new Error(JSON.stringify(r)); return Number(/id=(\d+)/.exec(r.redirect)![1]); };
const of = async (id: number) => (await taskOf(pluginDb(s), id))!;
const clock = (d: string) => { now = new Date(`${d}:00Z`); vi.setSystemTime(now); };
const said = async () => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE entity = 'task' ORDER BY id`, s)).map((a) => a.action);

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] }); clock('2026-06-10T14:00');
	s = await openStore(await freshWhere('cc-tasks')); useStore(s); setPluginSource(() => PLUGINS);
	const iso = now.toISOString(),
		staff = async (name: string, role: string) =>
			Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES (${`${name}@example.net`}, 'x', ${name}, ${role}, ${iso})`, s)).lastInsertRowid);
	sam = await staff('Sam', 'admin'); jo = await staff('Jo', 'staff');
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.net', ${iso})`, s)).lastInsertRowid);
	await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', ${ZONE}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, s);
	for (const p of ['tasks', 'notify']) await setEnabled(p, true, sam, s);
});

describe('the next day of one that repeats', () => {
	it('is after today, on a weekday if asked, and the last day of a short month', () => {
		expect(nextDay('', '2026-06-10', '2026-06-10')).toBeNull();
		expect(nextDay('day', '2026-06-10', '2026-06-10')).toBe('2026-06-11');
		expect(nextDay('week', '2026-06-10', '2026-06-09')).toBe('2026-06-17');
		// Let slip for three weeks: it comes back once, on its own weekday.
		expect(nextDay('week', '2026-06-10', '2026-07-01')).toBe('2026-07-08');
		expect(nextDay('weekdays', '2026-06-12', '2026-06-12')).toBe('2026-06-15');
		expect([nextDay('month', '2027-01-31', '2027-01-31'), nextDay('month', '2027-01-31', '2027-02-28')]).toEqual(['2027-02-28', '2027-03-31']);
	});
});

describe('a task', () => {
	it('is written down, given, said about its record, done once and opened again', async () => {
		const id = await add({ title: 'Charge the V-mounts', due_on: '2026-06-12', staff_id: jo, about_kind: 'borrower', about_id: ada });
		expect(await of(id)).toMatchObject({ title: 'Charge the V-mounts', due_on: '2026-06-12', who: 'Jo', maker: 'Sam', about_kind: 'borrower', about_id: ada });
		expect(await load('')).not.toContain('Charge the V-mounts'); // Sam's list: it is Jo's
		expect(await load('', '', jo)).toContain('Charge the V-mounts');
		expect(await load('', '?show=all')).toContain('Ada Park');
		expect((await tasks.hooks!.aboutLinks!(await hookContext(s, {}, sam), { kind: 'borrower', id: ada })).map((l) => l.label)).toEqual(['1 task to do', 'Add a task']);
		expect(await all(sql`SELECT staff_id, title FROM p_notify_items`, s)).toEqual([{ staff_id: jo, title: 'For you: Charge the V-mounts' }]);
		expect(await press('', 'done', { id }, jo)).toEqual({ ok: true, message: 'Done.' });
		expect(await press('', 'done', { id }, jo)).toEqual({ ok: false, message: 'That one is done already.' });
		expect(await press('task', 'reopen', { id })).toMatchObject({ ok: true });
		expect(await said()).toEqual(['task_added', 'task_done', 'task_reopened']);
	});
	it('says what is missing beside the box and keeps what was typed', async () => {
		expect(await press('add', 'add', { title: '', notes: 'x' })).toMatchObject({ ok: false, errors: { title: 'Say what is to be done.' }, values: { notes: 'x' } });
		expect(await press('add', 'add', { title: 'Sweep', repeats: 'week' })).toMatchObject({ errors: { due_on: expect.any(String) } });
		expect(await press('add', 'add', { title: 'Sweep', about_kind: 'spaceship', about_id: 1 })).toMatchObject({ errors: { about_id: 'There is no page of that kind here.' } });
		expect(await press('add', 'add', { title: 'Sweep', staff_id: 99 })).toMatchObject({ errors: { staff_id: expect.any(String) } });
	});
	it('saved as it was isn’t a change', async () => {
		const id = await add({ title: 'Sweep' });
		await press('task', 'save', { id, title: 'Sweep' });
		await press('task', 'save', { id, title: 'Sweep the cage' });
		expect(await said()).toEqual(['task_added', 'task_changed']);
	});
	it('that repeats leaves the next one when it is done, and only one', async () => {
		const id = await add({ title: 'Clean sensors', due_on: '2026-06-08', repeats: 'week', staff_id: jo });
		expect(await press('task', 'done', { id })).toEqual({ ok: true, message: 'Done. The next one is due Mon, Jun 15.' });
		await press('task', 'done', { id });
		expect(await all(sql`SELECT due_on, staff_id FROM p_tasks_tasks WHERE done_at IS NULL`, s)).toEqual([{ due_on: '2026-06-15', staff_id: jo }]);
	});
	it('nobody has can be taken by whoever presses first', async () => {
		const id = await add({ title: 'Sweep' });
		expect(await press('', 'take', { id }, jo)).toEqual({ ok: true, message: 'It is yours.' });
		expect(await press('', 'take', { id })).toEqual({ ok: false, message: 'Jo has it already.' });
	});
	it('is removed by whose it is, who wrote it or an administrator', async () => {
		const id = await add({ title: 'Sweep' }, sam);
		expect(await press('task', 'remove', { id }, jo)).toMatchObject({ ok: false });
		expect(await press('task', 'remove', { id }, sam)).toMatchObject({ redirect: '/p/tasks' });
	});
});

describe('the day comes', () => {
	it('is said once for each day it is due, by email only when that is on', async () => {
		const id = await add({ title: 'Return the crane', due_on: '2026-06-11', staff_id: jo });
		const c = async () => ({ ...(await hookContext(s, {}, null)), now });
		expect(await sayDue(await c())).toBe(0);
		clock('2026-06-11T04:30'); // half past midnight in New York
		expect([await sayDue(await c()), await sayDue(await c())]).toEqual([1, 0]);
		expect((await said()).filter((a) => a === 'due_tasks_due')).toHaveLength(1);
		expect(await all(sql`SELECT 1 AS x FROM email_outbox`, s)).toEqual([]);
		await changeAutoEmail('tasks.due', { on: true }, sam, s);
		await press('task', 'save', { id, title: 'Return the crane', due_on: '2026-06-12', staff_id: jo });
		clock('2026-06-12T14:00');
		expect(await sayDue(await c())).toBe(1);
		expect(await tasks.hooks!.waiting!({ ...(await hookContext(s, {}, jo)), now, staffRole: 'staff' })).toMatchObject({ count: 1 });
	});
	it('and those of somebody who leaves go to somebody else, or to nobody', async () => {
		const a = await add({ title: 'Sweep', staff_id: jo });
		const c = await hookContext(s, {}, sam);
		expect(await tasks.hooks!.staffHolds!(c, { staffId: jo } as never)).toMatchObject([{ key: 'tasks', count: 1 }]);
		await tasks.hooks!.staffLeaves!(c, { staffId: jo, keys: ['tasks'], to: { id: sam, name: 'Sam' } } as never);
		expect((await of(a)).staff_id).toBe(sam);
	});
	it('stands on the Calendar', async () => {
		await add({ title: 'Sweep', due_on: '2026-06-12' });
		expect(await coreFor(sam, s).use('tasks', 'calendar', { from: '2026-06-08', to: '2026-06-15' })).toMatchObject([{ day: '2026-06-12', who: 'Sweep' }]);
		expect(await coreFor(sam, s).use('tasks', 'calendar', { from: '2026-06-08', to: '2026-06-12' })).toEqual([]);
	});
});

describe('the API', () => {
	it('adds, changes only what it is sent, lists what is due and finishes', async () => {
		const core = coreFor(sam, s), op = (o: string, a: Json) => core.operate!(o, a, sam) as Promise<Json>;
		const t = await op('addTask', { title: 'Sweep', due_on: '2026-06-12', staff_id: jo, notes: 'Under the racks' });
		expect(t).toMatchObject({ title: 'Sweep', who: 'Jo', due_on: '2026-06-12' });
		expect(await op('updateTask', { id: t.id, due_on: null })).toMatchObject({ due_on: null, notes: 'Under the racks', staff_id: jo });
		await op('addTask', { title: 'Mop', due_on: '2026-06-10' });
		await expect(op('addTask', { title: 'Sweep', about_id: 7 })).rejects.toThrow('what kind of record');
		expect((await op('listTasks', { due_by: '2026-06-11', state: 'open' })).data.map((x: Json) => x.title)).toEqual(['Mop']);
		expect((await op('finishTask', { id: t.id })).done_at).toBeTruthy();
		await op('removeTask', { id: t.id });
		await expect(op('getTask', { id: t.id })).rejects.toThrow();
	});
});
