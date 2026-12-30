import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, get, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { changeReturn, createBooking, Refusal } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { hours } from '../../src/plugins/hours/index';
import { movedReturn, nextOpen, openAt, spansOn, timeProblem, type Week } from '../../src/plugins/hours/hours';
import { wall } from '../../src/plugins/kit';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const Z = 'America/Los_Angeles';
const week: Week = { 1: { opens: '09:00', closes: '17:00' }, 2: { opens: '09:00', closes: '17:00' }, 3: { opens: '09:00', closes: '17:00' }, 4: { opens: '09:00', closes: '17:00' }, 5: { opens: '09:00', closes: '15:00' } };
// Thursday Nov 26 2026 is a holiday; Wednesday Dec 2 closes 12:00–13:00 for a meeting.
const closures = [{ date: '2026-11-26', from: null, to: null, name: 'Thanksgiving' }, { date: '2026-12-02', from: '12:00', to: '13:00', name: 'Staff meeting' }];
const at = (d: string, h: number, m = 0) => { const [y, mo, dd] = d.split('-').map(Number); return wall(y, mo, dd, h, m, Z); };

describe('opening hours (pure)', () => {
	it('a holiday is shut all day, a part-day closure cuts its hours in two', () => {
		expect(spansOn('2026-11-26', week, closures)).toEqual([]);
		expect(spansOn('2026-12-02', week, closures)).toEqual([{ opens: '09:00', closes: '12:00' }, { opens: '13:00', closes: '17:00' }]);
		expect(openAt(at('2026-12-02', 12, 30), Z, week, closures)).toBe(false);
		expect(openAt(at('2026-12-02', 13, 0), Z, week, closures)).toBe(true);
		expect(openAt(at('2026-12-04', 15, 0), Z, week, closures)).toBe(true); // closing minute counts
		expect(openAt(at('2026-12-05', 11, 0), Z, week, closures)).toBe(false); // Saturday
	});
	it('says why in words', () => {
		expect(timeProblem('pick-up', at('2026-11-26', 10), Z, week, closures)).toBe('The pick-up is when we’re closed (Thanksgiving). It is closed all that day.');
		expect(timeProblem('return', at('2026-12-02', 12, 15), Z, week, closures)).toBe('The return is when we’re closed (Staff meeting). That day it is open 9 am to 12 pm and 1 pm to 5 pm.');
		expect(timeProblem('pick-up', at('2026-12-01', 18), Z, week, closures)).toBe('The pick-up is outside opening hours. On Tuesdays it is open 9 am to 5 pm.');
		expect(timeProblem('return', at('2026-12-06', 10), Z, week, closures)).toBe('We’re closed on Sundays, so the return can’t be then.');
	});
	it('a return on a closed day moves to the next open day’s closing; on an open day it stays', () => {
		expect(movedReturn(at('2026-11-26', 17), Z, week, closures)!.toISOString()).toBe(at('2026-11-27', 15).toISOString());
		expect(movedReturn(at('2026-12-05', 10), Z, week, closures)!.toISOString()).toBe(at('2026-12-07', 17).toISOString());
		expect(movedReturn(at('2026-12-02', 12, 30), Z, week, closures)).toBeNull();
		expect(nextOpen(at('2026-11-25', 18), Z, week, closures)!.toISOString()).toBe(at('2026-11-27', 9).toISOString());
		expect(nextOpen(at('2026-12-02', 12, 20), Z, week, closures)!.toISOString()).toBe(at('2026-12-02', 13).toISOString());
	});
});

describe('opening hours (plugin)', () => {
	let s: Store;
	beforeEach(async () => {
		s = await openStore(await freshWhere('hours'));
		setPluginSource(() => [hours]);
	});
	it('refuses a booking or a return change outside hours (a closed day with the time to use), and a closure added later moves returns due then, said on the rental', async () => {
		const m = await modelId('Light', 'Lights', s);
		await addItems(m, 3, [], null, s);
		const ada = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', 'UTC')`, s);
		await setEnabled('hours', true, null, s);
		// Default hours: Monday–Friday 9–5, in UTC (the program's zone in tests). Next Monday 10:00 → Saturday 10:00.
		const now = new Date();
		const mon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + ((8 - now.getUTCDay()) % 7 || 7), 10));
		const sat = new Date(mon.getTime() + 5 * 86400_000);
		const late = new Date(mon.getTime() + 10 * 3600_000); // Monday 20:00
		await expect(createBooking({ borrowerId: ada, pickupAt: late, returnAt: sat, lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)).rejects.toThrow(/outside opening hours/);
		// The refusal names the time it is about, so the booking form shows it under that box, not over the gear list.
		const why = async (p: Date, r: Date) => createBooking({ borrowerId: ada, pickupAt: p, returnAt: r, lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s).then(() => null, (e: unknown) => e);
		const early = await why(late, sat);
		expect(early).toBeInstanceOf(Refusal);
		expect((early as Refusal).field).toBe('pickup');
		const back = await why(mon, late);
		expect((back as Refusal).message).toMatch(/^The return is outside opening hours/);
		expect((back as Refusal).field).toBe('return');
		// A return on a closed day is refused under the Return box with the time to use, never moved without a word.
		const shut = await why(mon, sat);
		expect((shut as Refusal).field).toBe('return');
		expect((shut as Refusal).message).toMatch(/^We’re closed on Saturdays, so the return can’t be then\. Use Mon, \w+ \d+(, \d{4})?, 5 PM, or an earlier day\.$/);
		const b = await createBooking({ borrowerId: ada, pickupAt: mon, returnAt: new Date(sat.getTime() - 86400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(b.ok).toBe(true);
		const bid = (b as { id: number }).id;
		// Changing its return to the Saturday is refused the same way; the return stays as it was.
		const ch = await changeReturn(bid, sat, null, new Date(), s);
		expect(ch).toMatchObject({ ok: false, message: expect.stringMatching(/^We’re closed on Saturdays, so the return can’t be then\. Use Mon/) });
		expect((await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${bid}`, s))!.return_at).toBe(new Date(sat.getTime() - 86400_000).toISOString());
		// A booking due Wednesday, then Wednesday is closed: it moves to Thursday 17:00.
		const wed = new Date(mon.getTime() + 2 * 86400_000 + 5 * 3600_000);
		const c = await createBooking({ borrowerId: ada, pickupAt: mon, returnAt: wed, lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const ctx = { db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now, core: coreFor(1, s) } as PageContext;
		const f = new FormData();
		f.set('date', wed.toISOString().slice(0, 10)); f.set('name', 'Inventory day');
		// Asked first: nothing has changed, and the page says what would.
		const first = await hours.pages![''].actions!.close({ ...ctx, form: f });
		expect(first).toEqual({ redirect: `/p/hours?close=1&date=${wed.toISOString().slice(0, 10)}&name=Inventory+day` });
		expect((await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${(c as { id: number }).id}`, s))!.return_at).toBe(wed.toISOString());
		expect(await get(sql`SELECT count(*) AS n FROM p_hours_closures`, s)).toEqual({ n: 0 });
		f.set('sure', 'yes');
		const r = await hours.pages![''].actions!.close({ ...ctx, form: f });
		expect(r).toMatchObject({ ok: true, message: expect.stringContaining('1 return due then moved to when we’re open.') });
		expect((await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${(c as { id: number }).id}`, s))!.return_at).toBe(new Date(wed.getTime() + 86400_000 + 2 * 3600_000).toISOString()); // Thursday at closing, 17:00
		// The rental's page says it was moved, from when to when.
		const told = await hours.hooks!.bookingNotices!({ db: pluginDb(s), core: coreFor(1, s), settings: {}, now, staffId: 1, zone: 'UTC' }, { bookingId: (c as { id: number }).id, borrowerId: ada, status: 'reserved' });
		expect(told[0]).toMatchObject({ tone: 'info', title: expect.stringMatching(/^Return moved to Thu, \w+ \d+(, \d{4})?, 5 PM$/), text: expect.stringMatching(/^It was due Wed, \w+ \d+(, \d{4})?, 3 PM, when we’re now closed\./) });
	});

	it('back in a moment: visitors read when, only while it is open, and it ends by itself or by hand', async () => {
		await setEnabled('hours', true, null, s);
		const mon = new Date('2026-12-07T14:32:00Z'), ctx = (now = mon) => ({ db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: 1, staffRole: 'staff', terms: {}, zone: 'UTC', now, core: coreFor(1, s) }) as PageContext;
		const say = async (minutes: string, now = mon) => { const f = new FormData(); f.set('minutes', minutes); return hours.pages![''].actions!.away({ ...ctx(now), form: f }); };
		const read = async (now = mon) => ((await hours.home!(ctx(now) as never))!.hours!.now);
		expect(await read()).toBe('Open now, until 5 PM');
		expect(await say('7')).toMatchObject({ ok: false });
		expect(await say('10')).toMatchObject({ ok: true, message: expect.stringContaining('2:42 PM') });
		expect(await read()).toBe('Back at 2:42 PM. Open today until 5 PM');
		expect(((await hours.provides!.front(ctx() as never, {})) as { now: string }).now).toBe('Back at 2:42 PM. Open today until 5 PM');
		expect(await read(new Date('2026-12-07T14:42:00Z'))).toBe('Open now, until 5 PM');
		await say('60', new Date('2026-12-07T16:30:00Z'));
		expect(await read(new Date('2026-12-07T17:10:00Z'))).toMatch(/^Closed now/);
		await say('30');
		expect(await say('0')).toMatchObject({ ok: true });
		expect(await read()).toBe('Open now, until 5 PM');
		// Anyone at the counter may say it; the hours themselves stay an administrator's.
		expect(hours.pages![''].adminActions).not.toContain('away');
	});

	it('closing a day: returns move, one that can’t stays and is said, pick-ups stay listed until dealt with, people are told once', async () => {
		const m = await modelId('Light', 'Lights', s), one = await modelId('Crane', 'Grip', s), gen = await modelId('Generator', 'Power', s);
		await addItems(m, 9, [], null, s); await addItems(one, 1, [], null, s); await addItems(gen, 5, [], null, s);
		await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', 'UTC')`, s);
		await setEnabled('hours', true, null, s);
		const now = new Date(), mon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + ((8 - now.getUTCDay()) % 7 || 7) + 7, 10)), on = (d: number, h: number, mi = 0) => new Date(mon.getTime() + d * 86400_000 + (h - 10) * 3600_000 + mi * 60_000);
		const who = async (name: string) => Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, ${name.toLowerCase() + '@example.org'}, ${now.toISOString()})`, s)).lastInsertRowid);
		const book = async (name: string, from: Date, to: Date, model = m) => { const r = await createBooking({ borrowerId: await who(name), pickupAt: from, returnAt: to, lines: [{ target: { modelId: model }, qty: 1 }], staffId: null }, s); if (!r.ok) throw new Error('no'); return r.id; };
		const back = await book('Ada', on(0, 10), on(2, 15)), stuck = await book('Bo', on(0, 10), on(2, 14), one), pick = await book('Cy', on(2, 11), on(4, 12)), other = await book('Di', on(0, 10), on(3, 9)), lunch = await book('Ed', on(0, 10), on(3, 12, 30)), early = await book('Fay', on(0, 10), on(3, 16));
		await book('Gus', on(2, 16), on(4, 16), one).catch(() => 0);
		const ctx = (q = '') => ({ db: pluginDb(s), url: new URL('http://x/' + q), settings: {}, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s) }) as PageContext;
		const post = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
		const day = (d: number) => on(d, 0).toISOString().slice(0, 10), close = (o: Record<string, string>) => hours.pages![''].actions!.close({ ...ctx(), form: post(o) });
		const due = async (id: number) => (await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${id}`, s))!.return_at;
		const events = async () => (await all<{ id: string; n: number }>(sql`SELECT id, count(*) AS n FROM auto_email_runs GROUP BY id ORDER BY id`, s)).map((r) => `${r.id} ${r.n}`);

		const page = JSON.stringify(await hours.pages![''].load!(ctx(`?close=1&date=${day(2)}&name=Inventory`)));
		expect(page).toContain('Moves to');
		expect(page).toContain('Stays. Agree another time with them');
		expect(page).toContain('Stays. Crane isn’t free all the way to then');
		expect(await events()).toEqual([]);
		expect(await due(back)).toBe(on(2, 15).toISOString());

		const done = await close({ date: day(2), name: 'Inventory', sure: 'yes', email: 'yes' });
		expect(done.message).toMatch(/1 return due then moved to when we’re open\. 3 times need a look/);
		expect(await due(back)).toBe(on(3, 17).toISOString());
		expect(await due(stuck)).toBe(on(2, 14).toISOString());
		expect(await due(other)).toBe(on(3, 9).toISOString());
		expect(await events()).toEqual(['hours.pickup_closed 2', 'hours.return_moved 1']);
		const waiting = async () => (await hours.hooks!.waiting!({ ...ctx(), staffRole: 'admin' }))?.count ?? 0;
		expect(await waiting()).toBe(3);
		expect((await hours.hooks!.bookingNotices!(ctx(), { bookingId: pick, borrowerId: 1, status: 'reserved' }))[0]).toMatchObject({ tone: 'warn', title: 'Picked up when we’re closed' });
		// Said to be fine: off the list, and back on it when its time changes to another closed one.
		expect(await hours.pages![''].actions!.keep({ ...ctx(), form: post({ id: String(pick), what: 'pickup' }) })).toMatchObject({ ok: true });
		expect(await waiting()).toBe(2);
		await run(sql`UPDATE bookings SET pickup_at = ${on(2, 13).toISOString()} WHERE id = ${pick}`, s);
		expect(await waiting()).toBe(3);

		// Part of a day: a return in the break moves to when the doors open again; closing early leaves it to a person.
		expect((await close({ date: day(3), name: 'Meeting', from: '12:00', to: '13:00', sure: 'yes' })).message).toMatch(/ 1 return due then moved/);
		expect(await due(lunch)).toBe(on(3, 13).toISOString());
		expect((await close({ date: day(3), name: 'Party', from: '15:30', to: '17:00', sure: 'yes' })).message).toMatch(/2 times need a look/);
		expect(await due(early)).toBe(on(3, 16).toISOString());
		// Not ticked: the event is raised (a workflow may hear it) and nobody is emailed.
		expect(await events()).toEqual(['hours.pickup_closed 2', 'hours.return_moved 2']);
		expect(await get(sql`SELECT count(*) AS n FROM email_log`, s)).toEqual({ n: 0 });
		// Nothing on it: closed at the first press.
		expect(await close({ date: day(9), name: 'Holiday' })).toMatchObject({ ok: true });
	});
});
