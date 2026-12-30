// The shared clock (src/plugins/time-tracking/shared.ts, shifts.ts): a number and a PIN each, wrong PINs counted, one
// shift at a time, and a shift nobody clocked out of never counted until somebody says when they left. The random days
// are checked against a clock written the plain way below.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { PDFDocument } from 'pdf-lib';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import type { ApiCall, HookContext, PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { LONG_SHIFT_HOURS, timeTracking } from '../../src/plugins/time-tracking/index';
import { closeForgotten, clock } from '../../src/plugins/time-tracking/shifts';
import { clearPin, clockByPin, numberOf, pinProblem, setPin } from '../../src/plugins/time-tracking/shared';
import { hoursOf } from '../../src/plugins/time-tracking/hours';
import { stateOf } from '../../src/plugins/student-workers/card';
import { studentWorkers } from '../../src/plugins/student-workers/index';
import { freshWhere } from '../fresh-db';

let s: Store;
const MON = new Date('2027-03-01T17:00:00.000Z');
const later = (min: number) => new Date(MON.getTime() + min * 60_000);
const ctx = (id = 1, now = MON, settings: Record<string, unknown> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/p/time-tracking'), settings: { forgot_hours: 16, ...settings }, staffId: id, staffRole: id === 1 ? 'admin' : 'staff', terms: {}, zone: 'UTC', now, core: coreFor(id, s) });
const form = (v: Record<string, string | number>) => Object.entries(v).reduce((f, [k, x]) => (f.set(k, String(x)), f), new FormData());
const press = (n: number | null, pin: string, now = MON) => clockByPin(ctx(1, now), n, pin);
const shifts = (who = 2) => all<{ id: number; in_at: string; out_at: string | null; forgot_at: string | null }>(sql`SELECT id, in_at, out_at, forgot_at FROM p_time_tracking_shifts WHERE staff_id = ${who} ORDER BY id`, s);
const audits = async (action: string) => (await all(sql`SELECT 1 FROM audit_log WHERE action = ${action}`, s)).length;

beforeEach(async () => {
	s = await openStore(await freshWhere('clock'));
	setPluginSource(() => PLUGINS);
	for (const [n, role] of [['Ann Admin', 'admin'], ['Ben Worker', 'staff'], ['Cy Worker', 'staff']] as const) await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${n}, ${n}, 'x', ${role}, ${MON.toISOString()})`, s);
	for (const p of ['time-tracking', 'staffing', 'student-workers']) await setEnabled(p, true, null, s);
});

describe('a number and a PIN', () => {
	it('a PIN is 4 to 8 digits, typed twice, and not one anybody tries first', () => {
		for (const bad of ['', '123', '123456789', '12a4', '1111', '1234', '4567', '9876', '00000000']) expect(pinProblem(bad), bad).toMatch(/\w/);
		for (const good of ['2580', '4071', '19283746']) expect(pinProblem(good), good).toBeNull();
		expect(pinProblem('2580', '2581')).toMatch(/same/);
	});
	it('numbers go up from 101 and stay with their person; the PIN itself is nowhere in the database', async () => {
		expect(await setPin(ctx(2), 2, '2580')).toBe(101);
		expect(await setPin(ctx(3), 3, '2580')).toBe(102);
		expect(await setPin(ctx(2), 2, '4071')).toBe(101);
		await clearPin(ctx(1), 2);
		expect(await numberOf(ctx(1), 2)).toBe(101);
		const rows = await all<{ pin: string }>(sql`SELECT pin FROM p_time_tracking_numbers ORDER BY number`, s);
		expect(rows[0].pin).toBe('');
		expect(rows[1].pin).not.toContain('2580');
		expect(JSON.stringify(await all(sql`SELECT * FROM audit_log`, s))).not.toMatch(/2580|4071/);
	});
	it('a wrong number, a wrong PIN, no PIN and somebody who has left all get the same answer, and nobody is clocked in', async () => {
		await setPin(ctx(2), 2, '2580');
		await setPin(ctx(3), 3, '4071');
		const wrong = await press(101, '9999');
		expect(await press(999, '2580')).toEqual(wrong);
		expect(await press(null, '2580')).toEqual(wrong);
		await clearPin(ctx(1), 2);
		expect(await press(101, '2580')).toEqual(wrong);
		expect(await press(101, '')).toEqual(wrong);
		await run(sql`UPDATE staff SET removed_at = ${MON.toISOString()} WHERE id = 3`, s);
		expect(await press(102, '4071')).toEqual(wrong);
		expect([...(await shifts(2)), ...(await shifts(3))]).toEqual([]);
	});
	it('five wrong PINs shut the number for five minutes, even all at once; the right one waits too, and others don’t', async () => {
		await setPin(ctx(2), 2, '2580');
		await setPin(ctx(3), 3, '4071');
		const many = await Promise.all(Array.from({ length: 9 }, (_, i) => press(101, String(5000 + i * 7))));
		expect(many.filter((r) => !r.ok && r.why === 'pin').length).toBe(5);
		expect(await press(101, '2580')).toMatchObject({ ok: false, why: 'wait' });
		expect(await press(101, '2580', later(4))).toMatchObject({ ok: false, why: 'wait' });
		expect(await press(102, '4071')).toMatchObject({ ok: true, name: 'Cy Worker' });
		expect(await press(101, '2580', later(5))).toMatchObject({ ok: true, name: 'Ben Worker', way: 'in' });
		expect(await audits('clock_number_shut')).toBeGreaterThanOrEqual(1);
	});
	it('four wrong and then the right one starts the count again', async () => {
		await setPin(ctx(2), 2, '2580');
		for (let round = 0; round < 3; round++) {
			for (let i = 0; i < 4; i++) expect(await press(101, '9990', later(round * 10))).toMatchObject({ why: 'pin' });
			expect(await press(101, '2580', later(round * 10))).toMatchObject({ ok: true });
		}
	});
});

describe('one press', () => {
	it('in, then out, by name; a second press within a minute changes nothing', async () => {
		await setPin(ctx(2), 2, '2580');
		expect(await press(101, '2580')).toMatchObject({ ok: true, name: 'Ben Worker', way: 'in', message: 'Clocked in at 5 PM.', note: '' });
		expect(await press(101, '2580', new Date(MON.getTime() + 59_000))).toMatchObject({ ok: false, why: 'twice' });
		expect(await press(101, '2580', later(150))).toMatchObject({ ok: true, way: 'out', message: 'Clocked out after 2 h 30 min.' });
		expect(await press(101, '2580', later(150.5))).toMatchObject({ ok: false, why: 'twice' });
		expect((await shifts()).map((x) => [x.in_at, x.out_at])).toEqual([[MON.toISOString(), later(150).toISOString()]]);
		expect([await audits('clocked_in'), await audits('clocked_out')]).toEqual([1, 1]);
	});
	it('a shift begun on their own page ends at the shared clock, and the other way round', async () => {
		await setPin(ctx(2), 2, '2580');
		await clock(ctx(2), 'in');
		expect(await press(101, '2580', later(60))).toMatchObject({ way: 'out' });
		expect(await press(101, '2580', later(120))).toMatchObject({ way: 'in' });
		expect(await clock(ctx(2, later(180)), 'out')).toMatchObject({ ok: true, message: 'Clocked out after 1 h.' });
	});
});

describe('a shift nobody clocked out of', () => {
	it('ends by itself after the hours set, counts nothing, waits on Today for an administrator, and counts once fixed', async () => {
		await clock(ctx(2), 'in');
		const tick = (now: Date, hours = 16) => timeTracking.hooks!.tick!({ ...ctx(1, now, { forgot_hours: hours }) } as unknown as HookContext);
		await tick(later(16 * 60));
		expect((await shifts())[0].out_at).toBeNull();
		await tick(later(100 * 60), 0);
		expect((await shifts())[0].out_at).toBeNull();
		await tick(later(16 * 60 + 1));
		await tick(later(16 * 60 + 2));
		const [x] = await shifts();
		expect(x).toMatchObject({ out_at: x.in_at, forgot_at: later(16 * 60 + 1).toISOString() });
		expect(await audits('shift_forgotten')).toBe(1);
		expect(hoursOf([{ staff_id: 2, ...x }], MON, later(9999)).get(2) ?? 0).toBe(0);
		expect(stateOf({ ...x, edit_reason: '' }, later(9999))).toBe('forgot');
		const waits = (role: 'admin' | 'staff') => timeTracking.hooks!.waiting!({ ...ctx(1), staffRole: role } as never);
		expect(await waits('staff')).toBeNull();
		expect(await waits('admin')).toMatchObject({ count: 1 });
		// Years later it is still on the page, whatever dates are shown.
		const page = JSON.stringify(await timeTracking.pages!.hours.load!(ctx(1, later(60 * 24 * 300))));
		expect(page).toContain('Nobody clocked out');
		const save = (out_at: string) => timeTracking.pages!.edit.actions!.save({ ...ctx(1, later(2000)), form: form({ id: x.id, in_at: '2027-03-01T17:00', out_at, reason: 'Asked Ben' }) });
		expect(await save('')).toMatchObject({ errors: { out_at: expect.any(String) } });
		expect(await save('2027-03-01T20:00')).toMatchObject({ redirect: expect.any(String) });
		expect(await waits('admin')).toBeNull();
		const [y] = await shifts();
		expect(y).toMatchObject({ forgot_at: null, out_at: '2027-03-01T20:00:00.000Z' });
		expect(hoursOf([{ staff_id: 2, ...y }], MON, later(9999)).get(2)).toBe(3);
	});
	it('the next press clocks them in, not out, and tells them', async () => {
		await setPin(ctx(2), 2, '2580');
		await press(101, '2580');
		const r = await press(101, '2580', later(24 * 60));
		expect(r).toMatchObject({ ok: true, way: 'in' });
		expect((r as { note: string }).note).toMatch(/didn’t clock out .*Mon, Mar 1/);
		expect((await shifts()).length).toBe(2);
	});
	it('the setting starts at the hours a long shift is asked about', () => {
		expect(timeTracking.settings!.find((x) => x.key === 'forgot_hours')!.default).toBe(LONG_SHIFT_HOURS);
	});
});

describe('random days against a clock written the plain way', () => {
	it('the same shifts, the same hours, one open at a time', async () => {
		let seed = 11;
		const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * n));
		const pins: Record<number, string> = { 101: '2580', 102: '4071' };
		await setPin(ctx(2), 2, pins[101]);
		await setPin(ctx(3), 3, pins[102]);
		interface M { from: number; to: number | null; forgot: boolean }
		const model: Record<number, { list: M[]; bad: number; until: number }> = { 101: { list: [], bad: 0, until: -1 }, 102: { list: [], bad: 0, until: -1 } };
		let min = 0;
		for (let i = 0; i < 260; i++) {
			min += [0, 1, 2, 30, 200, 500, 1100][rnd(7)];
			const n = 101 + rnd(2), good = rnd(4) > 0, m = model[n];
			const r = await press(n, good ? pins[n] : '7306', later(min));
			// The plain clock.
			if (m.until >= 0 && min >= m.until) { m.bad = 0; m.until = -1; }
			let want: string;
			if (m.bad >= 5) want = 'wait';
			else if (!good) {
				want = 'pin';
				if (++m.bad === 5) m.until = min + 5;
			} else {
				m.bad = 0;
				m.until = -1;
				for (const x of Object.values(model)) for (const y of x.list) if (y.to === null && min - y.from > 960) { y.to = y.from; y.forgot = true; }
				const last = m.list.at(-1);
				if (last && !last.forgot && min - (last.to ?? last.from) < 1) want = 'twice';
				else if (last && last.to === null) { last.to = min; want = 'out'; }
				else { m.list.push({ from: min, to: null, forgot: false }); want = 'in'; }
			}
			expect(r.ok ? r.way : r.why, `press ${i} at ${min}`).toBe(want);
		}
		for (const [n, who] of [[101, 2], [102, 3]] as const) {
			const got = (await shifts(who)).map((x) => [x.in_at, x.out_at, !!x.forgot_at]);
			expect(got).toEqual(model[n].list.map((x) => [later(x.from).toISOString(), x.to === null ? null : later(x.to).toISOString(), x.forgot]));
			expect(got.filter((x) => x[1] === null).length).toBeLessThanOrEqual(1);
			expect(got.length).toBeGreaterThan(20);
		}
	});
});

describe('the pages, the API and the time cards', () => {
	it('a person chooses a PIN on their own page; an administrator chooses or clears anybody’s', async () => {
		const own = timeTracking.pages![''].actions!, hours = timeTracking.pages!.hours.actions!;
		expect(await own.pin({ ...ctx(2), form: form({ pin: '1234', again: '1234' }) })).toMatchObject({ ok: false, errors: { pin: expect.any(String) } });
		expect(await own.pin({ ...ctx(2), form: form({ pin: '2580', again: '2581' }) })).toMatchObject({ ok: false, errors: { again: expect.any(String) } });
		expect(await own.pin({ ...ctx(2), form: form({ pin: '2580', again: '2580' }) })).toMatchObject({ ok: true, message: expect.stringContaining('101') });
		expect(await hours.number({ ...ctx(1), form: form({ who: 3, pin: '4071', again: '4071' }) })).toMatchObject({ ok: true, message: expect.stringContaining('Cy Worker’s number is 102') });
		expect(await hours.number({ ...ctx(1), form: form({ who: 99, pin: '4071', again: '4071' }) })).toMatchObject({ ok: false });
		expect(await press(102, '4071')).toMatchObject({ ok: true });
		expect(await hours.clear({ ...ctx(1), form: form({ who: 3 }) })).toMatchObject({ ok: true });
		expect(await hours.clear({ ...ctx(1), form: form({ who: 3 }) })).toMatchObject({ ok: false });
		expect(timeTracking.pages!.hours.admin).toBe(true);
		// The screen never sends a PIN back, and keeps the number after a slip.
		const slip = await timeTracking.pages!.clock.actions!.press({ ...ctx(1), form: form({ number: '101', pin: '7306' }) });
		expect(slip).toMatchObject({ ok: false, values: { number: '101' } });
		expect(JSON.stringify(slip)).not.toContain('7306');
	});
	it('the API lists what counts and clocks by the same rules', async () => {
		await setPin(ctx(2), 2, '2580');
		const op = (n: string) => timeTracking.apiRoutes!.find((r) => r.op === n)!;
		const call = (body: unknown, q = ''): ApiCall => ({ id: null, query: new URLSearchParams(q), body: JSON.stringify(body), by: 'key', may: () => true }) as unknown as ApiCall;
		const go = async (body: unknown, now: Date) => await op('clockInOut').run(ctx(1, now) as never, call(body));
		expect(await go({ number: 101, pin: '2580' }, MON)).toMatchObject({ status: 200, json: { name: 'Ben Worker', way: 'in' } });
		expect(await go({ number: 101, pin: '2580' }, MON)).toMatchObject({ status: 409 });
		expect(await go({ number: 101, pin: '7306' }, MON)).toMatchObject({ status: 409 });
		await go({ number: 101, pin: '2580' }, later(90));
		await go({ number: 101, pin: '2580' }, later(200));
		await closeForgotten(ctx(1, later(3000)));
		const list = async (q = '') => ((await op('listShifts').run(ctx(1) as never, call(null, q))).json as { data: Array<Record<string, unknown>> }).data;
		expect((await list()).map((x) => [x.state, x.hours, x.out_at === null])).toEqual([['closed', 1.5, false], ['forgotten', 0, true]]);
		expect(await list(`from=${later(100).toISOString()}`)).toHaveLength(1);
		expect(await list('staff_id=3')).toHaveLength(0);
	});
	it('every worker’s time card is a page of one PDF; only an administrator gets it', async () => {
		for (const id of [2, 3]) await run(sql`INSERT INTO p_student_workers_people (staff_id, updated_at) VALUES (${id}, ${MON.toISOString()})`, s);
		await clock(ctx(2), 'in');
		await clock(ctx(2, later(60)), 'out');
		const file = studentWorkers.files!['timecards-pdf'];
		expect(file.admin).toBe(true);
		const r = (await file.make({ ...ctx(1), url: new URL('http://x/?week=2027-03-01') } as never)) as { filename: string; body: Uint8Array };
		expect(r.filename).toBe('time-cards-2027-03-01.pdf');
		expect((await PDFDocument.load(r.body)).getPageCount()).toBe(2);
		expect(await coreFor(1, s).documents!([])).toMatchObject({ ok: false });
	});
	it('the core’s one shift per person holds whatever else is pressed', async () => {
		await setPin(ctx(2), 2, '2580');
		const r = await Promise.all([press(101, '2580'), press(101, '2580'), clock(ctx(2), 'in')]);
		expect(r.filter((x) => x.ok).length).toBe(1);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_time_tracking_shifts WHERE out_at IS NULL`, s))!.n)).toBe(1);
	});
});
