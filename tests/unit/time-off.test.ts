// Time off, giving a shift away and approved hours: each asked, answered once, and told to whoever it is about.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { PageContext, Plugin } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { putShift, publish, staffing } from '../../src/plugins/staffing/index';
import { shiftsIn, workDays } from '../../src/plugins/staffing/leave';
import { timeTracking, writeShift } from '../../src/plugins/time-tracking/index';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam: number, jo: number, lee: number, now: Date, settings: Json;
const ZONE = 'America/New_York';
const page = (at = '', form: Json = {}, who = sam) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, String(v));
	return {
		db: pluginDb(s), core: coreFor(who, s), settings, now, zone: ZONE, staffId: who, terms: {}, url: new URL(at, 'http://x/p/staffing/'),
		staffRole: who === sam || who === lee ? 'admin' : 'staff', form: f
	} as unknown as PageContext & { form: FormData };
};
const press = async (sub: string, action: string, form: Json, who = sam, p: Plugin = staffing) => (await p.pages![sub].actions![action](page('', form, who))) as Json;
const load = async (sub: string, at = '', who = sam, p: Plugin = staffing) => JSON.stringify(await p.pages![sub].load!(page(at, {}, who)));
const ask = (form: Json, who = jo) => press('leave', 'ask', { from: '2026-06-15', to: '2026-06-19', kind: 'vacation', ...form }, who);
const bell = () => all<Json>(sql`SELECT staff_id, title FROM p_notify_items ORDER BY id`, s);
const said = async (like: string) => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE action LIKE ${like} ORDER BY id`, s)).map((a) => a.action);

beforeEach(async () => {
	now = new Date('2026-06-10T14:00:00Z'); settings = { days: 'mon-fri' };
	vi.useFakeTimers({ toFake: ['Date'], now });
	s = await openStore(await freshWhere('cc-leave')); useStore(s); setPluginSource(() => PLUGINS);
	const iso = now.toISOString(),
		staff = async (name: string, role: string) =>
			Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES (${`${name}@example.net`}, 'x', ${name}, ${role}, ${iso})`, s)).lastInsertRowid);
	sam = await staff('Sam', 'admin'); jo = await staff('Jo', 'staff'); lee = await staff('Lee', 'admin');
	await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', ${ZONE}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, s);
	for (const p of ['staffing', 'time-tracking', 'notify']) await setEnabled(p, true, sam, s);
});

describe('time off', () => {
	it('counts the days the schedule has', () => {
		expect(workDays('2026-06-12', '2026-06-15', [1, 2, 3, 4, 5])).toBe(2);
		expect(workDays('2026-06-13', '2026-06-14', [1, 2, 3, 4, 5])).toBe(0);
	});
	it('is asked, told to the administrators, answered once and told back, with the shifts nobody covers', async () => {
		await putShift(page() as never, { personId: jo, place: 'counter', weekday: 1, start: 540, end: 720 }, false);
		await putShift(page() as never, { personId: jo, place: 'counter', weekday: 3, start: 540, end: 720 }, false);
		await publish(page() as never);
		const r = await ask({ note: 'A wedding' });
		expect(r).toMatchObject({ ok: true });
		expect((await bell()).filter((b) => /asks/.test(b.title)).map((b) => b.staff_id)).toEqual([sam, lee]);
		expect(await load('leave')).toContain('2 to cover');
		expect((await staffing.hooks!.waiting!(page() as never))).toMatchObject({ count: 1 });
		expect(await press('leave', 'approve', { id: r.id })).toEqual({ ok: true, message: 'Approved: Jo, Mon, Jun 15 to Fri, Jun 19. 2 shifts need somebody else.' });
		expect(await press('leave', 'decline', { id: r.id })).toEqual({ ok: false, message: 'That one is approved already.' });
		expect((await bell()).at(-1)).toMatchObject({ staff_id: jo, title: 'Your time off is approved: Mon, Jun 15 to Fri, Jun 19' });
		expect(await load('schedule')).toContain('Shifts nobody covers');
		expect(await shiftsIn(page() as never, { staff_id: jo, from_on: '2026-06-15', to_on: '2026-06-19' })).toMatchObject([{ on: '2026-06-15' }, { on: '2026-06-17' }]);
		expect(await coreFor(sam, s).use('staffing', 'calendar', { from: '2026-06-18', to: '2026-06-25' })).toMatchObject([{ day: '2026-06-18', who: 'Jo' }, { day: '2026-06-19' }]);
		expect(await said('staffing_leave%')).toEqual(['staffing_leave_asked', 'staffing_leave_approved']);
	});
	it('isn’t asked for twice, backwards, or for somebody else', async () => {
		await ask({});
		expect(await ask({ from: '2026-06-19', to: '2026-06-22' })).toMatchObject({ ok: false, errors: { from: expect.stringContaining('Asked for already') } });
		expect(await ask({ from: '2026-07-02', to: '2026-07-01' })).toMatchObject({ errors: { to: 'The last day is before the first.' } });
		expect(await ask({ who: lee, from: '2026-07-01', to: '' })).toMatchObject({ ok: false });
	});
	it('why somebody is off is for administrators; one’s own request is another’s to answer', async () => {
		const r = await ask({ kind: 'sick', from: '2026-06-22', to: '', who: sam }, sam);
		expect(await press('leave', 'approve', { id: r.id })).toEqual({ ok: false, message: 'Another administrator answers your own request.' });
		expect(await press('leave', 'approve', { id: r.id }, lee)).toMatchObject({ ok: true });
		const seen = JSON.parse(await load('leave', '', jo)), off = seen.blocks.find((b: Json) => b.caption === 'Who is off');
		expect(off.rows.map((x: Json) => x.cells)).toEqual([['Sam', 'Mon, Jun 22']]);
		expect(await press('leave', 'cancel', { id: r.id }, jo)).toMatchObject({ ok: false });
	});
	it('comes out of the days somebody has a year, across New Year only what falls in it', async () => {
		settings.leaveDays = 10;
		await ask({ who: jo, approved: 'yes' }, sam);
		await ask({ who: jo, approved: 'yes', from: '2026-12-31', to: '2027-01-04' }, sam);
		await ask({ who: jo, approved: 'yes', kind: 'sick', from: '2026-07-01', to: '2026-07-02' }, sam);
		const left = async () => (JSON.parse(await load('leave', '', jo)).blocks[0].items as Json[]).map((i) => i.value);
		expect(await left()).toEqual([4, 6]);
		await press('leave', 'allow', { who: jo, days: 20 });
		expect(await left()).toEqual([14, 6]);
		expect(await press('leave', 'allow', { who: jo, days: 'x' })).toMatchObject({ errors: { days: expect.any(String) } });
	});
	it('through the API too', async () => {
		const op = (o: string, a: Json, who = sam) => coreFor(who, s).operate!(o, a, who) as Promise<Json>;
		const t = await op('askTimeOff', { from: '2026-06-15' }, jo);
		expect(t).toMatchObject({ name: 'Jo', status: 'asked', from: '2026-06-15', to: '2026-06-15', days: 1 });
		expect(await op('declineTimeOff', { id: t.id, answer: 'Load-in day' })).toMatchObject({ status: 'declined', answer: 'Load-in day' });
		await expect(op('approveTimeOff', { id: t.id }, jo)).rejects.toThrow();
		await expect(op('listTimeOff', {}, jo)).rejects.toThrow();
		expect((await op('listTimeOff', { status: 'declined' })).data).toHaveLength(1);
	});
});

describe('a shift given to somebody else', () => {
	it('is theirs, checked, and both are told once it was published', async () => {
		const a = await putShift(page() as never, { personId: jo, place: 'counter', weekday: 1, start: 540, end: 720 }, false);
		await putShift(page() as never, { personId: lee, place: 'counter', weekday: 2, start: 540, end: 720 }, false);
		await publish(page() as never);
		const b = await putShift(page() as never, { personId: jo, place: 'counter', weekday: 2, start: 600, end: 780 }, false);
		expect(await press('schedule', 'moveShift', { id: b.id, who: lee })).toMatchObject({ ok: false });
		const before = (await bell()).length;
		expect(await press('schedule', 'moveShift', { id: a.id, who: lee })).toMatchObject({ ok: true, message: expect.stringContaining('Lee works Monday 9:00 am to 12:00 pm now, not Jo.') });
		expect((await bell()).slice(before).map((x) => x.staff_id)).toEqual([jo, lee]);
	});
});

describe('approved hours', () => {
	const shift = (who: number, day: string, hours = 3) =>
		run(sql`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (${who}, ${`${day}T14:00:00.000Z`}, ${new Date(Date.parse(`${day}T14:00:00Z`) + hours * 3_600_000).toISOString()})`, s);
	const press2 = (action: string, form: Json, who = sam) => press('hours', action, { from: '2026-06-01', to: '2026-06-09', ...form }, who, timeTracking);
	it('all that is finished and checked, not one’s own, and a change opens a shift again', async () => {
		await shift(jo, '2026-06-02'); await shift(jo, '2026-06-03'); await shift(jo, '2026-06-04', 17); await shift(sam, '2026-06-02'); await shift(jo, '2026-05-20');
		expect(await press2('approve', {})).toMatchObject({ ok: true, approved: 2, message: expect.stringMatching(/2 shifts.*another administrator.*1 shift over 16 hours/) });
		expect(await press2('approve', { who: jo })).toMatchObject({ ok: false });
		expect(await press2('approve', { who: sam }, lee)).toMatchObject({ ok: true, approved: 1 });
		const f = new FormData(); for (const [k, v] of Object.entries({ in_at: '2026-06-02T10:00', out_at: '2026-06-02T12:00', reason: 'Left early' })) f.set(k, v);
		await writeShift({ ...page(), form: f } as never, 1, jo);
		expect(await all(sql`SELECT id FROM p_time_tracking_shifts WHERE approved_at IS NOT NULL ORDER BY id`, s)).toEqual([{ id: 2 }, { id: 4 }]);
		expect(await press2('reopen', {})).toEqual({ ok: true, message: 'Open again: 2 shifts.' });
		expect(await said('hours%')).toEqual(['hours_approved', 'hours_approved', 'hours_reopened', 'hours_reopened']);
	});
});
