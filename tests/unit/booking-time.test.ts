// Staff time on bookings, and what it costs. What must hold: no minute of work is paid for twice, no booking without known time
// passes for one that took none, a raise doesn't change old work, and nobody without the right sees what a person costs.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, createBooking, getReady, scanIn, scanOut } from '../../src/lib/server/custody';
import { bookingResults } from '../../src/lib/server/booking-results';
import { coreFor } from '../../src/lib/server/plugin-core';
import { apiRequest, bookingNotices, hookContext, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import type { FigureContext, PageContext, WidgetContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { makeKey } from '../../src/plugins/api/keys';
import { bookingTimePlugin as plugin } from '../../src/plugins/booking-time/index';
import { fromScans, hourCost, timeWords } from '../../src/plugins/booking-time/scans';
import { figures, reports } from '../../src/plugins/booking-time/figures';
import { homeWidgets } from '../../src/plugins/booking-time/home';
import { offersFor } from '../../src/plugins/workflows/offers';
import type { Flow } from '../../src/plugins/workflows/flow';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
const DAY = 864e5, MIN = 60_000, ID = 'booking-time';
let s: Store, cam: number, ada: number, codes: string[];
/** Tomorrow at 9 in the morning, UTC: the days of these tests are whole ones. */
const base = Math.ceil(Date.now() / DAY) * DAY + 9 * 60 * MIN;
const at = (min: number, days = 0) => new Date(base + days * DAY + min * MIN);
const from = async (now: Date, staffId = 1, id = ID) => ({ ...(await hookContext(s, await settingsFor(id, s), staffId)), now });
const set = (v: Json) => run(sql`UPDATE plugin_state SET settings = ${JSON.stringify(v)} WHERE id = ${ID}`, s);
async function pageCtx(now: Date, q = '', staffId = 1, rights: string[] | null = null): Promise<PageContext> {
	return {
		...(await from(now, staffId)), core: coreFor(staffId, s), staffId, staffRole: rights ? 'staff' : 'admin', terms: {}, can: (p: string) => !rights || rights.includes(p), url: new URL(`http://x/p/${ID}/${q}`)
	} as unknown as PageContext;
}
/** Presses a button as somebody: 1 may do everything, everybody else only what a staff member may. */
async function press(sub: string, action: string, form: Json, now: Date, staffId = 1): Promise<Json> {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, String(v));
	return await plugin.pages![sub].actions![action]({ ...(await pageCtx(now, '', staffId, staffId === 1 ? null : [`${ID}.use`])), form: f } as never) as Json;
}
const page = async (sub: string, now: Date, q = '', staffId = 1, rights: string[] | null = null) => JSON.stringify(await plugin.pages![sub].load!(await pageCtx(now, q, staffId, rights)));
const pay = async (who: number, amount: string, more: Json = {}) => expect(await press('costs', 'pay', { who, pay: amount, ...more }, at(0))).toMatchObject({ ok: true });
const tick = async (now: Date) => plugin.hooks!.tick!(await from(now));
async function booking(qty = 1, days = 0) {
	const b = await createBooking({ borrowerId: ada, pickupAt: at(0, days), returnAt: at(0, days + 2), lines: [{ target: { modelId: cam }, qty }], staffId: 1 }, s);
	if (!b.ok) throw new Error(JSON.stringify(b));
	return b.id;
}
const out = async (id: number, code: string, now: Date, who = 1) => expect(await scanOut(id, code, who, now, s)).toMatchObject({ ok: true });
const back = async (code: string, now: Date, who = 1) => expect(await scanIn(code, who, { now }, s)).toMatchObject({ ok: true });
const costsAt = async (now: Date, id: number) => (await plugin.hooks!.bookingCosts!(await from(now), { bookingIds: [id] })).map((c) => [c.label, c.cents, (c as Json).missing ? 'missing' : c.stage]);
const spent = () => all<Json>(sql`SELECT id, booking_id, staff_id, work, side, how, seconds, hour_cents, removed_at FROM p_booking_time_spent ORDER BY id`, s);

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-booktime'));
	useStore(s); setPluginSource(() => PLUGINS);
	const then = '2026-01-01T00:00:00.000Z';
	for (const [n, r] of [['Owner', 'admin'], ['Bo', 'staff'], ['Cy', 'staff']]) await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${n}, ${`${n}@example.org`}, 'x', ${r}, ${then})`, s);
	await setEnabled(ID, true, 1, s);
	cam = await modelId('Camera', 'Cameras', s);
	await addItems(cam, 12, [], null, s);
	codes = (await all<{ code: string }>(sql`SELECT code FROM items ORDER BY id`, s)).map((r) => r.code);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', '', ${then})`, s)).lastInsertRowid);
	await tick(at(-60));
});

describe('time read from scans', () => {
	const m = (min: number, key = 'a') => ({ at: min * MIN, key });
	it('is the time up to each scan, with a break left out and a few minutes before the first', () => {
		const r = fromScans([m(10), m(12), m(30), m(90)], [], 20 * MIN, 5 * MIN).get('a')!;
		// 5 before the first, 2, 18, a break, and 5 before the last.
		expect(r).toEqual({ ms: 30 * MIN, from: 10 * MIN, to: 90 * MIN });
	});
	it('is on one booking at a time, whatever order the scans come in', () => {
		const r = fromScans([m(20, 'b'), m(10), m(14), m(17, 'b')], [], 20 * MIN, 5 * MIN);
		expect([r.get('a')!.ms / MIN, r.get('b')!.ms / MIN]).toEqual([9, 6]);
	});
	it('leaves out what a timer counts already', () => {
		const r = fromScans([m(10), m(20), m(25)], [{ from: 8 * MIN, to: 18 * MIN }], 20 * MIN, 5 * MIN);
		expect(r.get('a')!.ms / MIN).toBe(3 + 2 + 5);
	});
	it('never counts more before a scan than a break is long', () => expect(fromScans([m(10)], [], 2 * MIN, 5 * MIN).get('a')!.ms).toBe(2 * MIN));
});

describe('what an hour costs', () => {
	it('is the pay and what comes on top, by the hour or by the year', () => {
		expect([hourCost(2400, null, 0), hourCost(2400, null, 25), hourCost(6_000_000, 1880, 20)]).toEqual([2400, 3000, 3830]);
		expect([timeWords(20), timeWords(60 * 59), timeWords(3600), timeWords(5400)]).toEqual(['under a minute', '59 min', '1 h', '1 h 30 min']);
	});
	it('refuses what can’t be true, in words, and keeps nothing of it', async () => {
		for (const [f, field] of [
			[{ who: 2, pay: 'lots' }, 'pay'], [{ who: 99, pay: '20' }, 'who'], [{ who: 2, pay: '60000', per: 'year' }, 'hours'], [{ who: 2, pay: '60000', per: 'year', hours: 9000 }, 'hours'], [{ who: 2, pay: '20', extra: 301 }, 'extra'], [{ who: 2, pay: '20', extra: '-5' }, 'extra']
		] as const) expect((await press('costs', 'pay', f, at(0))).errors, JSON.stringify(f)).toHaveProperty(field);
		expect(await all(sql`SELECT * FROM p_booking_time_rates`, s)).toEqual([]);
	});
	it('stays on the time it was worked at when somebody gets a raise', async () => {
		const a = await booking(), b = await booking();
		await pay(2, '30');
		await press('booking', 'add', { booking: a, who: 2, minutes: 60, work: 'prep', day: at(0).toISOString().slice(0, 10) }, at(300), 2);
		await pay(2, '60');
		await press('booking', 'add', { booking: b, who: 2, minutes: 60, work: 'prep', day: at(0).toISOString().slice(0, 10) }, at(300), 2);
		expect((await spent()).map((r) => r.hour_cents)).toEqual([3000, 6000]);
		// Taking the cost away leaves both; one written down wrong puts them right.
		await pay(2, '');
		expect((await spent()).map((r) => r.hour_cents)).toEqual([3000, 6000]);
		await pay(2, '40', { past: 'yes' });
		expect((await spent()).map((r) => r.hour_cents)).toEqual([4000, 4000]);
	});
	it('is the average of everybody where that is chosen', async () => {
		await set({ average: true });
		await pay(2, '20'); await pay(3, '40');
		const a = await booking();
		await press('booking', 'add', { booking: a, who: 2, minutes: 60, day: at(0).toISOString().slice(0, 10) }, at(300), 2);
		expect((await spent())[0].hour_cents).toBe(3000);
	});
});

describe('a timer', () => {
	it('counts from start to stop, one at a time for each person', async () => {
		await pay(2, '30');
		const a = await booking(), b = await booking();
		expect(await press('', 'start', { booking: a }, at(0), 2)).toMatchObject({ ok: true });
		expect(await press('', 'start', { booking: a }, at(1), 3)).toMatchObject({ ok: true });
		expect((await press('', 'start', { booking: a }, at(5), 2)).message).toContain('running already');
		// Starting on another booking stops the first.
		expect((await press('', 'start', { booking: b }, at(30), 2)).message).toContain(`#${a} was stopped`);
		expect(await press('', 'stop', {}, at(40), 2)).toMatchObject({ ok: true });
		expect(await press('', 'stop', {}, at(41), 2)).toMatchObject({ ok: false });
		expect((await spent()).map((r) => [r.booking_id, r.staff_id, r.seconds])).toEqual([[a, 2, 1800], [a, 3, null], [b, 2, 600]]);
		expect(await costsAt(at(50), b)).toContainEqual(['Staff time: 10 min', 500, 'agreed']);
	});
	it('goes back to the booking’s page when it was pressed there, and forgets a slip of the finger', async () => {
		const a = await booking();
		expect(await press('', 'start', { booking: a, back: a }, at(0), 2)).toMatchObject({ redirect: `/bookings/${a}?pressed=${ID}` });
		expect(await press('', 'stop', { back: a }, new Date(at(0).getTime() + 5000), 2)).toMatchObject({ redirect: `/bookings/${a}?pressed=${ID}` });
		expect(await spent()).toEqual([]);
	});
	it('isn’t somebody else’s to start or stop, except for whoever runs this', async () => {
		const a = await booking();
		expect((await press('', 'start', { booking: a, who: 3 }, at(0), 2)).errors).toHaveProperty('who');
		expect(await press('', 'start', { booking: a, who: 3 }, at(0), 1)).toMatchObject({ ok: true });
		expect((await press('', 'stop', { who: 3 }, at(9), 2)).errors).toHaveProperty('who');
		expect(await press('', 'stop', { who: 3 }, at(10), 1)).toMatchObject({ ok: true });
		expect((await spent()).map((r) => [r.staff_id, r.seconds])).toEqual([[3, 600]]);
		expect(await press('', 'start', { booking: 999 }, at(0), 2)).toMatchObject({ ok: false });
	});
	it('left on is ended, counts nothing, and is said until somebody says how long it took', async () => {
		await pay(2, '30');
		const a = await booking();
		await press('', 'start', { booking: a }, at(0), 2);
		await tick(at(5 * 60)); expect((await spent())[0].seconds).toBeNull();
		await tick(at(6 * 60));
		expect(await costsAt(at(6 * 60), a)).toContainEqual(['How long a timer nobody stopped really took', 0, 'missing']);
		const id = Number((await get<{ id: number }>(sql`SELECT id FROM p_booking_time_spent`, s))!.id);
		const waits = async (staffId: number, staffRole: 'admin' | 'staff') => plugin.hooks!.waiting!({ ...(await from(at(7 * 60), staffId)), staffRole });
		expect([(await waits(2, 'staff'))?.count, await waits(3, 'staff'), (await waits(1, 'admin'))?.count]).toEqual([1, null, 1]);
		expect(await press('booking', 'change', { time: id, minutes: 45, work: 'prep' }, at(7 * 60), 2)).toMatchObject({ ok: true });
		expect(await waits(2, 'staff')).toBeNull();
		expect(await costsAt(at(7 * 60), a)).toContainEqual(['Staff time: 45 min', 2250, 'agreed']);
	});
	it('stops when its owner clocked out or leaves', async () => {
		await setEnabled('time-tracking', true, 1, s);
		const tt = 'p_time_tracking_shifts', a = await booking();
		await run(sql`INSERT INTO ${sql.raw(tt)} (staff_id, in_at, note) VALUES (2, ${at(-30).toISOString()}, '')`, s);
		await press('', 'start', { booking: a }, at(0), 2); await press('', 'start', { booking: a }, at(0), 3);
		await tick(at(20)); expect((await spent()).map((r) => r.seconds)).toEqual([null, null]);
		await run(sql`UPDATE ${sql.raw(tt)} SET out_at = ${at(25).toISOString()}`, s);
		await tick(at(60));
		expect((await spent()).map((r) => r.seconds)).toEqual([25 * 60, null]);
		const h = await plugin.hooks!.staffHolds!(await from(at(61)), { staffId: 3 } as never);
		expect(h).toMatchObject([{ key: 'timer', then: 'end' }]);
		await plugin.hooks!.staffLeaves!(await from(at(62)), { staffId: 3, keys: ['timer'], to: null } as never);
		expect((await spent())[1].seconds).toBe(62 * 60);
	});
});

describe('time somebody writes down', () => {
	const day = at(0).toISOString().slice(0, 10);
	it('is refused when it can’t be true', async () => {
		const a = await booking();
		for (const [f, field] of [[{ minutes: -1 }, 'minutes'], [{ minutes: 1441 }, 'minutes'], [{ minutes: '' }, 'minutes'], [{ day: '' }, 'day'], [{ day: '2099-01-01' }, 'day'], [{ who: 99 }, 'who'], [{ booking: 999 }, 'booking'], [{ work: 'sleep' }, 'work']] as const)
			expect((await press('booking', 'add', { booking: a, who: 2, minutes: 5, work: 'prep', day, ...f }, at(300), 2)).errors, JSON.stringify(f)).toHaveProperty(field);
		expect(await spent()).toEqual([]);
	});
	it('is asked about when the day gets too long, and the record says whose it was and how long', async () => {
		const a = await booking(), day = at(0).toISOString().slice(0, 10), add = (minutes: number, more = {}) => press('booking', 'add', { booking: a, who: 2, minutes, work: 'prep', day, ...more }, at(300), 1);
		expect(await add(900)).toMatchObject({ ok: false, message: expect.stringContaining('15 h in one day for Bo') });
		expect(await add(600)).toMatchObject({ ok: true });
		expect(await add(200)).toMatchObject({ ok: false });
		expect(await add(200, { long: 'yes' })).toMatchObject({ ok: true });
		expect(await add(700, { long: 'yes' })).toMatchObject({ ok: false, message: expect.stringContaining('24 hours') });
		expect(await add(10, { day: '1990-01-01' })).toMatchObject({ ok: false });
		const id = Number((await spent())[0].id);
		await press('booking', 'change', { time: id, minutes: 60, work: 'pull' }, at(301), 2);
		const said = (await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action LIKE 'staff_time_%' ORDER BY id`, s)).map((r) => JSON.parse(r.data).changed);
		expect(said).toEqual(['Bo: Prep, 10 h', 'Bo: Prep, 3 h 20 min', 'Bo: Prep, 10 h → Pull and hand over, 1 h']);
	});
	it('is theirs to change, or whoever wrote it down’s', async () => {
		const a = await booking();
		await press('booking', 'add', { booking: a, who: 3, minutes: 30, day }, at(300), 2);
		await press('booking', 'add', { booking: a, who: 1, minutes: 30, day }, at(300), 1);
		const [theirs, owners] = (await all<{ id: number }>(sql`SELECT id FROM p_booking_time_spent ORDER BY id`, s)).map((r) => Number(r.id));
		expect(await press('booking', 'remove', { time: owners }, at(301), 2)).toMatchObject({ ok: false });
		expect(await press('booking', 'change', { time: owners, minutes: 1 }, at(301), 2)).toMatchObject({ ok: false });
		expect(await press('booking', 'change', { time: theirs, minutes: 20 }, at(301), 2)).toMatchObject({ ok: true });
		expect(await press('booking', 'remove', { time: theirs }, at(301), 3)).toMatchObject({ ok: true });
		// Kept and marked, never counted.
		expect((await spent()).map((r) => [r.seconds, !!r.removed_at])).toEqual([[1200, true], [1800, false]]);
		expect(await page('booking', at(302), `booking?id=${a}`)).toContain('30 min');
	});
});

describe('an estimate from scans', () => {
	it('stands where nobody wrote anything, is said to be one, and names nobody beside a sum', async () => {
		await pay(2, '30');
		const a = await booking(3);
		expect(await getReady(a, codes[0], 2, at(0), s)).toMatchObject({ ok: true });
		// The activity record keeps the real clock.
		await run(sql`UPDATE audit_log SET at = ${at(0).toISOString()} WHERE action = 'gear_set_aside'`, s);
		await out(a, codes[0], at(10), 2); await out(a, codes[1], at(12), 2); await out(a, codes[2], at(14), 2);
		// Right away, before the minute's work, and the same after it.
		for (let i = 0; i < 2; i++) {
			const c = await costsAt(at(15), a);
			expect(c).toContainEqual(['Staff time: 19 min, estimated from scans', 950, 'agreed']);
			expect(JSON.stringify(c)).not.toContain('Bo');
			await tick(at(15)); await tick(at(16));
		}
		expect((await spent()).map((r) => [r.how, r.side, r.seconds])).toEqual([['scan', 'out', 19 * 60]]);
	});
	it('gives way to what that person wrote for that side, and not to what somebody else wrote', async () => {
		await pay(2, '30'); await pay(3, '30');
		const a = await booking(2);
		await out(a, codes[0], at(0), 2); await out(a, codes[1], at(0), 3); await tick(at(1));
		await press('booking', 'add', { booking: a, who: 2, minutes: 40, work: 'prep', day: at(0).toISOString().slice(0, 10) }, at(300), 2);
		expect((await spent()).map((r) => [r.staff_id, r.how, r.seconds])).toEqual([[3, 'scan', 300], [2, 'typed', 2400]]);
		await back(codes[0], at(0, 2), 2);
		expect(await costsAt(at(1, 2), a)).toContainEqual(['Staff time: 50 min, partly estimated from scans', 2500, 'agreed']);
	});
	it('is there beside a timer for other work, and beside scans no timer ran for', async () => {
		const a = await booking(4);
		for (const code of codes.slice(0, 4)) await out(a, code, at(-30), 3);
		for (const [i, code] of codes.slice(0, 4).entries()) await back(code, at(i * 10), 2);
		await tick(at(31));
		const bos = async () => (await spent()).filter((r) => Number(r.staff_id) === 2 && !r.removed_at).map((r) => [r.how, r.work, r.seconds]);
		expect(await bos()).toEqual([['scan', 'checkin', 35 * 60]]);
		await press('', 'start', { booking: a, work: 'putaway' }, at(40), 2); await press('', 'stop', {}, at(60), 2);
		expect(await bos()).toEqual([['scan', 'checkin', 35 * 60], ['timer', 'putaway', 20 * 60]]);
		// Typed for putting away it comes on top as well; typed for checking in it stands in its place, and both are said.
		const day = at(0).toISOString().slice(0, 10), typed = (work: string, minutes: number) => press('booking', 'add', { booking: a, who: 2, minutes, work, day }, at(300), 2);
		expect(await typed('putaway', 10)).toMatchObject({ message: expect.stringContaining('35 min estimated from scans stay beside it') });
		expect(await typed('checkin', 45)).toMatchObject({ message: expect.stringContaining('in place of 35 min estimated from scans') });
		expect(await bos()).toEqual([['timer', 'putaway', 1200], ['typed', 'putaway', 600], ['typed', 'checkin', 2700]]);
	});
	it('goes on with what is scanned after somebody typed their minutes, or took the estimate off', async () => {
		const a = await booking(3), day = at(0).toISOString().slice(0, 10), sum = async () => (await spent()).filter((r) => !r.removed_at).reduce((n, r) => n + r.seconds, 0) / 60;
		await out(a, codes[0], at(0), 2); await tick(at(1));
		await press('booking', 'add', { booking: a, who: 2, minutes: 30, work: 'prep', day }, at(300), 2);
		expect(await sum()).toBe(30);
		await out(a, codes[1], at(320), 2); await tick(at(321));
		expect(await sum()).toBe(35);
		const id = (await spent()).find((r) => r.how === 'scan' && !r.removed_at)!.id;
		await press('booking', 'remove', { time: Number(id) }, at(322), 2); await tick(at(323));
		expect(await sum()).toBe(30);
		await out(a, codes[2], at(400), 2); await tick(at(401));
		expect(await sum()).toBe(35);
	});
	it('that was changed and then taken off doesn’t come back', async () => {
		const a = await booking();
		await out(a, codes[0], at(0), 2); await tick(at(1));
		const [one] = await spent();
		await press('booking', 'change', { time: Number(one.id), minutes: 8, work: 'pull' }, at(5), 2);
		await press('booking', 'remove', { time: Number(one.id) }, at(6), 2); await tick(at(7));
		expect((await spent()).filter((r) => !r.removed_at)).toEqual([]);
	});
	it('never counts a minute twice: not on two bookings, not beside a timer', async () => {
		const a = await booking(2), b = await booking(2);
		await out(a, codes[0], at(0), 2); await out(b, codes[1], at(4), 2); await out(a, codes[2], at(10), 2); await out(b, codes[3], at(11), 2);
		await tick(at(12));
		// Sixteen minutes from five before the first to the last scan, on both together.
		expect((await spent()).reduce((n, r) => n + r.seconds, 0)).toBe(16 * 60);
		// Handing out B's gear while the timer runs on A is on A alone.
		const c = await booking(), d = await booking();
		await press('', 'start', { booking: c }, at(60), 2);
		await out(d, codes[4], at(70), 2);
		await press('', 'stop', {}, at(80), 2); await tick(at(81));
		expect((await spent()).filter((r) => [c, d].includes(Number(r.booking_id))).map((r) => [Number(r.booking_id) === c, r.how, r.seconds])).toEqual([[true, 'timer', 1200]]);
	});
	it('stays off once somebody took it off or said what it was, and goes when its scan is undone', async () => {
		const a = await booking(), b = await booking(), c = await booking();
		await out(a, codes[0], at(0), 2); await out(b, codes[1], at(60), 2); await out(c, codes[2], at(120), 2); await tick(at(121));
		const ids = (await all<{ id: number }>(sql`SELECT id FROM p_booking_time_spent ORDER BY booking_id`, s)).map((r) => Number(r.id));
		await press('booking', 'remove', { time: ids[0] }, at(122), 2);
		await press('booking', 'change', { time: ids[1], minutes: 5, work: 'other' }, at(122), 2);
		await run(sql`DELETE FROM assignments WHERE booking_id = ${c}`, s);
		await plugin.pages!.booking.load!(await pageCtx(at(123), `booking?id=${a}`)); await plugin.pages!.booking.load!(await pageCtx(at(123), `booking?id=${b}`)); await plugin.pages!.booking.load!(await pageCtx(at(123), `booking?id=${c}`));
		expect((await spent()).filter((r) => !r.removed_at).map((r) => [Number(r.booking_id), r.how, r.seconds])).toEqual([[b, 'typed', 300]]);
	});
	it('isn’t made of a kiosk’s scans, which nobody on the staff did', async () => {
		const a = await booking();
		expect(await scanOut(a, codes[0], null, at(0), s)).toMatchObject({ ok: true });
		await tick(at(1));
		expect(await spent()).toEqual([]);
	});
});

describe('what a booking earned', () => {
	it('says what isn’t known, and never passes it for nothing', async () => {
		const a = await booking();
		expect(await costsAt(at(0), a)).toEqual([['What an hour of staff time costs', 0, 'missing']]);
		await pay(1, '20');
		// Too few came back to say what the next one takes.
		expect(await costsAt(at(0), a)).toEqual([['How much staff time it will take', 0, 'missing']]);
		await out(a, codes[0], at(1), 2);
		expect(await costsAt(at(2), a)).toContainEqual(['What an hour of Bo costs', 0, 'missing']);
		await press('', 'start', { booking: a }, at(3), 1);
		expect(await costsAt(at(4), a)).toContainEqual(['Staff time that is still running', 0, 'missing']);
		expect((await bookingResults([a], s)).get(a)!.missing.length).toBeGreaterThan(0);
	});
	it('says so when gear went out and came back and nobody’s time is known', async () => {
		await pay(1, '20');
		const a = await booking();
		await scanOut(a, codes[0], null, at(0), s); await scanIn(codes[0], null, { now: at(60) }, s);
		expect(await costsAt(at(61), a)).toEqual([['Staff time: none was written down', 0, 'missing']]);
	});
	it('leaves alone what was over before this was installed', async () => {
		const a = await booking();
		await out(a, codes[0], at(0), 2); await back(codes[0], at(60), 2);
		await run(sql`UPDATE p_booking_time_use SET since = ${at(90).toISOString()}, upto = ${at(90).toISOString()}`, s);
		await run(sql`DELETE FROM p_booking_time_spent`, s);
		await pay(1, '20'); await pay(2, '20');
		expect(await costsAt(at(100), a)).toEqual([]);
		await press('booking', 'add', { booking: a, who: 2, minutes: 30, work: 'putaway', day: at(0).toISOString().slice(0, 10) }, at(300), 2);
		expect(await costsAt(at(301), a)).toEqual([['Staff time: 30 min', 1000, 'final']]);
	});
	it('says so when gear that was out before the plugin came is back with no time on it, until somebody writes 0', async () => {
		const a = await booking();
		await out(a, codes[0], at(0), 2);
		await run(sql`UPDATE p_booking_time_use SET since = ${at(30).toISOString()}, upto = ${at(30).toISOString()}`, s);
		await back(codes[0], at(60), 2); await tick(at(61)); await pay(2, '20');
		await press('booking', 'remove', { time: Number((await spent()).find((r) => !r.removed_at)!.id) }, at(62), 1);
		expect(await costsAt(at(63), a)).toEqual([['Staff time: none was written down', 0, 'missing']]);
		await press('booking', 'add', { booking: a, who: 2, minutes: 0, work: 'checkin', day: at(0).toISOString().slice(0, 10) }, at(300), 2);
		expect(await costsAt(at(301), a)).toEqual([]);
	});
	it('starts on handing over while gear is still to go out, and says what it is', async () => {
		const a = await booking(2), e = { bookingId: a, borrowerId: ada, status: 'out' as const, viewer: 2 };
		const said = async () => (await bookingNotices(e, s, () => true)).find((n) => n.plugin === ID)!.fact!.note;
		await out(a, codes[0], at(0), 3);
		await press('', 'start', { booking: a }, at(1), 2);
		expect(await said()).toMatch(/^Pull and hand over, yours since/);
		await out(a, codes[1], at(10), 3);
		await press('', 'start', { booking: a }, at(20), 2);
		expect((await spent()).at(-1)).toMatchObject({ work: 'checkin', side: 'back' });
	});
	it('tells a workflow who, what and how long, and never an amount', async () => {
		const a = await booking();
		await press('booking', 'add', { booking: a, who: 2, minutes: 90, work: 'prep', day: at(0).toISOString().slice(0, 10) }, at(300), 1);
		expect(JSON.parse((await get<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'staff_time_added'`, s))!.data)).toMatchObject({ person: 'Bo', work: 'Prep', minutes: 90 });
		const events = await coreFor(1, s).events!(), flow = { trigger: { kind: 'event', set: { events: `${ID}.added,${ID}.started` } }, steps: [] } as unknown as Flow;
		const offers = offersFor(flow, 'trigger', new Map(), [], events)[0].offers.map((o) => o.label);
		expect(offers).toEqual(expect.arrayContaining(['Who worked', 'What kind of work', 'How many minutes']));
		expect(events.find((e) => e.type === `${ID}.cost_set`)!.gives).toEqual([{ key: 'person', label: 'Whose cost' }]);
	});
	it('says what is still to come from what a piece took before, less what is done', async () => {
		await pay(2, '60');
		for (let i = 0; i < 5; i++) {
			const x = await booking(2, i * 3);
			for (const c of [codes[0], codes[1]]) await out(x, c, at(0, i * 3), 2);
			for (const c of [codes[0], codes[1]]) await back(c, at(0, i * 3 + 1), 2);
			for (const work of ['prep', 'checkin']) await press('booking', 'add', { booking: x, who: 2, minutes: work === 'prep' ? 20 : 10, work, day: at(0, i * 3 + (work === 'prep' ? 0 : 1)).toISOString().slice(0, 10) }, at(300, i * 3 + 1), 2);
		}
		// Ten minutes a piece to go out, five to come back.
		const next = await booking(4, 20), now = at(0, 16);
		expect(await costsAt(now, next)).toEqual([['Staff time still to come: about 1 h', 6000, 'planned']]);
		await press('booking', 'add', { booking: next, who: 2, minutes: 15, work: 'prep', day: now.toISOString().slice(0, 10) }, at(300, 16), 2);
		expect(await costsAt(at(301, 16), next)).toEqual([['Staff time: 15 min', 1500, 'agreed'], ['Staff time still to come: about 45 min', 4500, 'planned']]);
		await cancelBooking(next, 1, s);
		expect(await costsAt(at(302, 16), next)).toEqual([['Staff time: 15 min', 1500, 'final']]);
	});
	it('takes the minutes from Settings until there is something to go by', async () => {
		await set({ guess_min: 40 }); await pay(2, '60');
		expect(await costsAt(at(0), await booking())).toEqual([['Staff time still to come: about 40 min', 4000, 'planned']]);
	});
	it('is part of the margin, and only for whoever may see what staff cost', async () => {
		await setEnabled('profit', true, 1, s); await setEnabled('pricing', true, 1, s);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '10000' FROM models WHERE id = ${cam}`, s);
		await set({ guess_min: 60 }); await pay(2, '60');
		const a = await booking(), r = (await bookingResults([a], s)).get(a)!;
		const mine = r.costs.filter((c) => c.plugin === ID);
		expect(mine).toMatchObject([{ cents: 6000, stage: 'planned', permission: 'profit.use' }]);
		// Without Job profit there is no right to see margins: then it asks for its own.
		await setEnabled('profit', false, 1, s);
		expect((await bookingResults([a], s)).get(a)!.permissions).toEqual(['booking-time.costs']);
	});
	it('is counted again when what somebody costs changes', async () => {
		const a = await booking(), b = await booking();
		for (const [x, who] of [[a, 2], [b, 3]]) await press('booking', 'add', { booking: x, who, minutes: 30, day: at(0).toISOString().slice(0, 10) }, at(300), 1);
		expect(await plugin.hooks!.bookingsBehind!(await from(at(0)), { records: [{ kind: 'staff_cost', id: 2 }, { kind: 'staff', id: 3 }] })).toEqual([a]);
		await pay(2, '20');
		expect(await get(sql`SELECT entity, entity_id, data FROM audit_log WHERE action = 'staff_cost_set'`, s)).toMatchObject({ entity: 'staff_cost', data: expect.not.stringContaining('20') });
	});
});

describe('who sees what', () => {
	it('shows no cost without the right, on any page', async () => {
		await pay(2, '37.77');
		const a = await booking();
		await press('booking', 'add', { booking: a, who: 2, minutes: 60, day: at(0).toISOString().slice(0, 10) }, at(300), 2);
		expect(await page('booking', at(301), `booking?id=${a}`)).toContain('$37.77');
		for (const [sub, q] of [['booking', `booking?id=${a}`], ['', '']]) expect(await page(sub, at(301), q, 2, [`${ID}.use`])).not.toMatch(/37\.77|What staff cost|What it cost/);
		expect(plugin.pages!.costs.permission).toBe(`${ID}.costs`);
		expect([figures.find((f) => f.key === 'cost')!.permission, reports[0].lists!.find((l) => l.key === 'left')!.permission]).toEqual([`${ID}.costs`, 'profit.use']);
	});
	it('puts one button on the booking, for whoever looks', async () => {
		const a = await booking(), e = { bookingId: a, borrowerId: ada, status: 'reserved' as const };
		const seen = async (viewer: number, may = true) => (await bookingNotices({ ...e, viewer }, s, () => may)).find((n) => n.plugin === ID);
		expect(await seen(2)).toMatchObject({ fact: { value: 'None yet' }, press: { label: 'Start my timer', action: 'start', values: { booking: a, back: a } } });
		await press('', 'start', { booking: a }, new Date(Date.now() - 65 * MIN), 2);
		expect(await seen(2)).toMatchObject({ press: { label: 'Stop my timer', action: 'stop' } });
		expect(await seen(3)).toMatchObject({ press: { action: 'start' }, fact: { note: expect.stringContaining('Bo since') } });
		expect(await seen(2, false)).toBeUndefined();
		await set({ on_booking: false });
		expect(await seen(2)).toBeUndefined();
	});
	it('does at the API what the pages do, by the same rights', async () => {
		await setEnabled('api', true, 1, s);
		const key = async (scopes: string[]) => {
			const k = makeKey();
			await run(sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_at) VALUES (${k.kid}, ${k.hash}, 'Test', ${JSON.stringify(scopes)}, ${new Date().toISOString()})`, s);
			return async (method: string, path: string, body?: Json) => {
				const r = await apiRequest({ method, path, query: new URLSearchParams(), headers: { authorization: `Bearer ${k.key}` }, body: body ? JSON.stringify(body) : '', network: 'n' } as never, 'https://x.example.org', s) as Json;
				return { status: r.status, body: r.json } as Json;
			};
		};
		const a = await booking(), time = await key([`${ID}:read`, `${ID}:write`]), money = await key(['booking-time-costs:read', 'booking-time-costs:write']);
		const day = new Date(Date.now() - DAY).toISOString().slice(0, 10);
		const made = await time('POST', '/booking-time', { booking_id: a, staff_id: 2, minutes: 30, work: 'prep', day });
		expect(made).toMatchObject({ status: 201, body: { booking_id: a, seconds: 1800, how: 'typed' } });
		expect(await time('PATCH', `/booking-time/${made.body.id}`, { minutes: 20 })).toMatchObject({ status: 200, body: { seconds: 1200, work: 'prep' } });
		expect(await time('POST', '/staff-costs', { staff_id: 2, pay_cents: 2000 })).toMatchObject({ status: 403 });
		expect(await money('POST', '/staff-costs', { staff_id: 2, pay_cents: 2000, extra_percent: 10 })).toMatchObject({ status: 200 });
		expect((await money('GET', '/staff-costs')).body.data).toMatchObject([{ staff_id: 2, hour_cents: 2200 }]);
		expect(await money('GET', '/booking-time')).toMatchObject({ status: 403 });
		expect(JSON.stringify((await time('GET', '/booking-time')).body)).not.toMatch(/cents|2200/);
		// What was asked for already is answered with what is there, and somebody who isn't on the staff is said.
		const one = await time('POST', '/booking-time/start', { booking_id: a, staff_id: 2 }), two = await time('POST', '/booking-time/start', { booking_id: a, staff_id: 2 });
		expect([one.status, two.status, two.body.id]).toEqual([201, 201, one.body.id]);
		expect(await time('POST', '/booking-time/start', { booking_id: a, staff_id: 999 })).toMatchObject({ status: 422 });
		expect(await time('POST', '/booking-time', { booking_id: a, staff_id: 3, minutes: 900, day })).toMatchObject({ status: 422 });
		expect(await time('POST', '/booking-time', { booking_id: a, staff_id: 3, minutes: 900, day, really_that_long: true })).toMatchObject({ status: 201, body: { seconds: 54_000 } });
		// A key is nobody: it says whose timer it is.
		expect(await time('POST', '/booking-time/start', { booking_id: a })).toMatchObject({ status: 422 });
	});
});

describe('reports', () => {
	it('say hours, cost, minutes a piece and what share of paid hours was on bookings', async () => {
		await setEnabled('time-tracking', true, 1, s);
		await pay(2, '30');
		const a = await booking(2);
		await out(a, codes[0], at(0), 2); await out(a, codes[1], at(1), 2); await back(codes[0], at(100), 2); await back(codes[1], at(101), 2);
		for (const work of ['prep', 'checkin']) await press('booking', 'add', { booking: a, who: 2, minutes: 60, work, day: at(0).toISOString().slice(0, 10) }, at(300), 2);
		await run(sql`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at, note) VALUES (2, ${at(0).toISOString()}, ${at(480).toISOString()}, '')`, s);
		const ctx = { ...(await from(at(500))), from: at(-600), to: at(600), by: ['booking'] } as FigureContext;
		const f = async (key: string) => { const r = await figures.find((x) => x.key === key)!.load!(ctx); return r.reduce((n, x) => n + x.value, 0) / (r[0]?.of ? r.reduce((n, x) => n + x.of!, 0) : 1); };
		expect([await f('hours'), await f('cost'), await f('piece'), await f('share'), await f('elsewhere')]).toEqual([2, 6000, 60, 0.25, 6]);
		const text = JSON.stringify(await Promise.all(reports.flatMap((r) => r.lists ?? []).map((l) => l.load(ctx))));
		expect(text).toContain('Ada Park');
		// By booking, gear and kind of work: never by who.
		expect(text).not.toContain('Bo');
		expect(figures.flatMap((x) => x.by ?? [])).not.toContain('staff');
	});
	it('show your own timer on Home, or what there is to start on', async () => {
		const a = await booking(), w = async (now: Date) => JSON.stringify(await homeWidgets[0].load!({ ...(await from(now, 2)), staffId: 2, staffRole: 'staff', can: () => true, choice: null, rows: 5 } as WidgetContext));
		expect(await w(at(-30))).toContain('Goes out');
		await press('', 'start', { booking: a }, at(0), 2);
		expect(await w(at(65))).toContain('1 h 5 min');
	});
});
