// Crew on jobs: nobody in two places, the first yes has it, a yes is to the times it was given for, and pay stays with
// whoever may see it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, createBooking } from '../../src/lib/server/custody';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { crew } from '../../src/plugins/crew/index';
import { bookingSums, charges, costOf } from '../../src/plugins/crew/costs';
import { countOf, daysOf, placeOf, placesOn, stateOf } from '../../src/plugins/crew/store';
import { bookingBack, bookingOff, follow, giveOn, warnShort } from '../../src/plugins/crew/work';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam: number, jo: number, ada: number, model: number, now: Date, settings: Json;
const ZONE = 'America/New_York';
/** An instant from the clock on the wall in New York (June: four hours behind). */
const at = (wall: string) => new Date(`${wall}:00-04:00`);
const base = (staffId: number | null = sam) => ({ db: pluginDb(s), core: coreFor(staffId, s), settings, now, zone: ZONE, staffId, terms: {} });
const page = (url = '', form: Json = {}, o: { role?: string; staff?: number; costs?: boolean } = {}) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, String(v));
	const role = o.role ?? 'admin', costs = o.costs ?? role === 'admin';
	return { ...base(o.staff ?? sam), url: new URL(url, 'http://x/p/crew/'), staffRole: role, form: f, rowsAtATime: 25, can: (p: string) => (p === 'crew.costs' ? costs : true) } as unknown as PageContext & { form: FormData };
};
const press = async (sub: string, action: string, form: Json, o = {}) => (await crew.pages![sub].actions![action](page('', form, o))) as Json;
const load = async (sub: string, url = '', o = {}) => (await crew.pages![sub].load!(page(url, {}, o))) as Json;
const pub = (token: string, form: Json = {}) => ({ ...page('', form), rest: token, staffId: null }) as never;
const book = async (from: string, to: string) => {
	const r = await createBooking({ borrowerId: ada, pickupAt: at(from), returnAt: at(to), lines: [{ target: { modelId: model }, qty: 1 }], staffId: sam }, s);
	if (!r.ok) throw new Error(JSON.stringify(r.problems));
	return r.id;
};
const person = async (name: string, more: Json = {}) => {
	const r = await press('add', 'add', { name, email: `${name.toLowerCase().replace(/ /g, '.')}@example.net`, does: 'Grip', ...more });
	expect(r.made, JSON.stringify(r)).toBeGreaterThan(0);
	return r.made as number;
};
const staffer = async (staff: number, does = 'Grip') => (await press('add', 'staff', { staff, does })).made as number;
const place = async (booking: number, start: string, end: string, more: Json = {}) => {
	const r = await press('booking', 'add', { booking, role: 'Grip', count: 1, start, end, ...more });
	expect(r.ok, JSON.stringify(r)).toBe(true);
	return r.made as number;
};
const on = (p: number, x: number, more: Json = {}) => press('place', 'on', { place: p, person: x, ...more });
const askFor = async (p: number, x: number) => {
	const r = await press('place', 'ask', { place: p, person: x });
	expect(r.ok, JSON.stringify(r)).toBe(true);
	return (await get<Json>(sql`SELECT * FROM p_crew_asks WHERE id = ${r.made}`, s))!;
};
const say = (token: string, what: 'yes' | 'no' | 'out', words = '') => crew.public!.ask.actions![what](pub(token, { words })) as Promise<Json>;
const read = async (id: number) => (await placeOf(pluginDb(s), id))!;
const text = (r: unknown) => JSON.stringify(r);

beforeEach(async () => {
	now = at('2026-06-10T10:00'); settings = { warn_days: 3, tell: '' };
	vi.useFakeTimers({ toFake: ['Date'], now });
	s = await openStore(await freshWhere('cc-crew')); useStore(s); setPluginSource(() => PLUGINS);
	const iso = now.toISOString(),
		staff = async (name: string, role: string) =>
			Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES (${`${name}@example.net`}, 'x', ${name}, ${role}, ${iso})`, s)).lastInsertRowid);
	sam = await staff('Sam', 'admin'); jo = await staff('Jo', 'staff');
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.net', ${iso})`, s)).lastInsertRowid);
	await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', ${ZONE}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, s);
	model = await modelId('Tripod', 'Support', s); await addItems(model, 9, [], null, s);
	await setEnabled('crew', true, sam, s);
});

describe('nobody is in two places', () => {
	it('refuses a second booking at the same time, by name, and allows one right after', async () => {
		const a = await book('2026-06-12T08:00', '2026-06-13T18:00'), b = await book('2026-06-12T08:00', '2026-06-14T18:00'), lee = await person('Lee Moss');
		const one = await place(a, '2026-06-12T08:00', '2026-06-12T18:00'), two = await place(b, '2026-06-12T17:00', '2026-06-12T20:00'), after = await place(b, '2026-06-12T18:00', '2026-06-12T20:00');
		expect(await on(one, lee)).toMatchObject({ ok: true });
		expect(await on(two, lee)).toMatchObject({ ok: false, message: expect.stringContaining(`Lee Moss is on #${a} then`) });
		expect((await read(two)).person_id).toBeNull();
		expect(await on(after, lee)).toMatchObject({ ok: true });
	});
	it('refuses a change of times that would do it, and a yes on a link too', async () => {
		const a = await book('2026-06-12T08:00', '2026-06-13T18:00'), b = await book('2026-06-12T08:00', '2026-06-14T18:00'), lee = await person('Lee Moss');
		const one = await place(a, '2026-06-12T08:00', '2026-06-12T18:00'), two = await place(b, '2026-06-13T08:00', '2026-06-13T18:00');
		await on(one, lee); await on(two, lee);
		expect(await press('place', 'save', { place: two, role: 'Grip', start: '2026-06-12T12:00', end: '2026-06-12T18:00' })).toMatchObject({ ok: false, errors: { start: expect.stringContaining('Lee Moss is on') } });
		await press('place', 'off', { place: two });
		const q = await askFor(two, lee);
		await run(sql`UPDATE p_crew_places SET start_at = ${at('2026-06-12T09:00').toISOString()} WHERE id = ${two}`, s);
		await run(sql`UPDATE p_crew_asks SET start_at = ${at('2026-06-12T09:00').toISOString()} WHERE id = ${q.id}`, s);
		expect(await say(q.token, 'yes')).toMatchObject({ ok: false, message: expect.stringContaining('another job of ours') });
		expect((await read(two)).person_id).toBeNull();
	});
	it('a company sends as many as it takes, and two places on one booking don’t clash', async () => {
		const a = await book('2026-06-12T08:00', '2026-06-13T18:00'), b = await book('2026-06-12T08:00', '2026-06-13T18:00'), co = await person('Crew House', { kind: 'company' }), lee = await person('Lee Moss');
		for (const x of [a, b]) expect(await on(await place(x, '2026-06-12T08:00', '2026-06-12T18:00'), co)).toMatchObject({ ok: true });
		for (const role of ['Grip', 'Driver']) expect(await on(await place(a, '2026-06-12T08:00', '2026-06-12T18:00', { role }), lee)).toMatchObject({ ok: true });
	});
	it('a cancelled booking keeps nobody busy, and one that comes back lets go of whoever is elsewhere by then', async () => {
		const a = await book('2026-06-12T08:00', '2026-06-13T18:00'), b = await book('2026-06-12T08:00', '2026-06-13T18:00'), lee = await person('Lee Moss');
		const one = await place(a, '2026-06-12T08:00', '2026-06-12T18:00'), two = await place(b, '2026-06-12T08:00', '2026-06-12T18:00');
		await on(one, lee);
		await cancelBooking(a, sam, s); await bookingOff(base() as never, a);
		expect(await on(two, lee)).toMatchObject({ ok: true });
		await run(sql`UPDATE bookings SET status = 'reserved' WHERE id = ${a}`, s);
		expect(await bookingBack(base() as never, a)).toBe(1);
		expect((await read(one)).person_id).toBeNull();
		expect((await read(two)).person_id).toBe(lee);
	});
});

describe('asking', () => {
	it('gives the place to the first yes; the second hears so, and nothing changes', async () => {
		const p = await place(await book('2026-06-12T08:00', '2026-06-13T18:00'), '2026-06-12T08:00', '2026-06-12T18:00'), lee = await person('Lee Moss'), kai = await person('Kai Reed');
		const a = await askFor(p, lee), b = await askFor(p, kai);
		expect(a.token).not.toBe(b.token);
		expect(stateOf(await read(p))).toBe('asked');
		expect(await say(b.token, 'yes')).toMatchObject({ ok: true });
		expect(await read(p)).toMatchObject({ person_id: kai });
		expect(await say(a.token, 'yes')).toMatchObject({ ok: false });
		expect((await read(p)).person_id).toBe(kai);
		expect(await say(b.token, 'yes')).toMatchObject({ ok: false, message: 'You said yes already.' });
	});
	it('asks nobody when one of them can’t', async () => {
		const a = await book('2026-06-12T08:00', '2026-06-13T18:00'), b = await book('2026-06-12T08:00', '2026-06-13T18:00'), lee = await person('Lee Moss'), kai = await person('Kai Reed');
		await on(await place(a, '2026-06-12T08:00', '2026-06-12T18:00'), kai);
		const p = await place(b, '2026-06-12T08:00', '2026-06-12T18:00'), c = page('', { place: p });
		for (const x of [lee, kai]) c.form.append('person', String(x));
		expect(await crew.pages!.place.actions!.ask(c)).toMatchObject({ ok: false, message: expect.stringContaining('Kai Reed is on') });
		expect(await all(sql`SELECT id FROM p_crew_asks`, s)).toEqual([]);
	});
	it('opening the link answers nothing, and a wrong link says nothing about anybody', async () => {
		const p = await place(await book('2026-06-12T08:00', '2026-06-13T18:00'), '2026-06-12T08:00', '2026-06-12T18:00'), q = await askFor(p, await person('Lee Moss'));
		const seen = await crew.public!.ask.load(pub(q.token)) as Json;
		expect(seen.title).toContain('Lee');
		expect((await read(p)).person_id).toBeNull();
		for (const bad of ['', 'x', q.token.slice(1), '0'.repeat(48), `${q.token}'`]) {
			const r = await crew.public!.ask.load(pub(bad)) as Json;
			expect(r.missing, bad).toBeTruthy();
			expect(text(r)).not.toMatch(/Lee|Grip/);
			expect(await say(bad, 'yes')).toMatchObject({ ok: false });
		}
	});
	it('a yes is to the times it was asked for: moving the place stops the question, and a yes given shows as an old one', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-13T18:00'), p = await place(b, '2026-06-12T08:00', '2026-06-12T18:00'), lee = await person('Lee Moss'), q = await askFor(p, lee);
		await press('place', 'save', { place: p, role: 'Grip', start: '2026-06-12T09:00', end: '2026-06-12T18:00' });
		expect(await say(q.token, 'yes')).toMatchObject({ ok: false });
		const again = await askFor(p, lee); await say(again.token, 'yes');
		expect(stateOf(await read(p))).toBe('on');
		expect(await press('place', 'save', { place: p, role: 'Grip', start: '2026-06-12T10:00', end: '2026-06-12T18:00' })).toMatchObject({ ok: true, message: expect.stringContaining('said yes to the old times') });
		expect(stateOf(await read(p))).toBe('changed');
		const third = await askFor(p, lee); await say(third.token, 'yes');
		expect(stateOf(await read(p))).toBe('on');
	});
	it('a no to new times takes them off, and a yes can be taken back only before it begins', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-13T18:00'), p = await place(b, '2026-06-12T08:00', '2026-06-12T18:00'), lee = await person('Lee Moss');
		await on(p, lee); await press('place', 'save', { place: p, role: 'Grip', start: '2026-06-12T09:00', end: '2026-06-12T18:00' });
		expect(await say((await askFor(p, lee)).token, 'no')).toMatchObject({ ok: true });
		expect((await read(p)).person_id).toBeNull();
		const q = await askFor(p, lee); await say(q.token, 'yes');
		now = at('2026-06-12T09:30');
		expect(await say(q.token, 'out')).toMatchObject({ ok: false, message: expect.stringContaining('begun') });
		now = at('2026-06-12T08:30');
		expect(await say(q.token, 'out', 'Flu')).toMatchObject({ ok: true });
		expect((await read(p)).person_id).toBeNull();
		expect((await get<Json>(sql`SELECT answer, words FROM p_crew_asks WHERE id = ${q.id}`, s))).toEqual({ answer: 'out', words: 'Flu' });
	});
	it('no email goes while its switch is off, and the page gives the link instead', async () => {
		const p = await place(await book('2026-06-12T08:00', '2026-06-13T18:00'), '2026-06-12T08:00', '2026-06-12T18:00'), q = await askFor(p, await person('Lee Moss'));
		expect(await all(sql`SELECT * FROM email_outbox`, s)).toEqual([]);
		expect(text(await load('place', `?id=${p}`))).toContain(q.token);
	});
	it('staff answer on their own page, only what they were asked themselves', async () => {
		const p = await place(await book('2026-06-12T08:00', '2026-06-13T18:00'), '2026-06-12T08:00', '2026-06-12T18:00'), her = await staffer(jo), q = await askFor(p, her);
		expect(text(await load('mine', '', { staff: jo, role: 'staff' }))).toContain('Can you do Grip?');
		expect(await press('mine', 'yes', { ask: q.id })).toMatchObject({ ok: false });
		expect(await press('mine', 'yes', { ask: q.id }, { staff: jo, role: 'staff' })).toMatchObject({ ok: true });
		expect((await read(p)).person_id).toBe(her);
		expect(await press('mine', 'out', { place: p })).toMatchObject({ ok: false });
		expect(await press('mine', 'out', { place: p }, { staff: jo, role: 'staff' })).toMatchObject({ ok: true });
	});
});

describe('days away', () => {
	it('stop somebody from being put on, unless they come anyway', async () => {
		const p = await place(await book('2026-06-12T08:00', '2026-06-13T18:00'), '2026-06-12T08:00', '2026-06-12T18:00'), lee = await person('Lee Moss');
		await press('person', 'away', { person: lee, from: '2026-06-12', to: '2026-06-12' });
		expect(await press('', 'on', { place: p, person: lee })).toMatchObject({ ok: false, away: true, place: p, person: lee });
		expect(await press('', 'on', { place: p, person: lee, anyway: 'yes' })).toMatchObject({ ok: true });
	});
	it('approved time off counts, and says nothing about why', async () => {
		await setEnabled('staffing', true, sam, s);
		const p = await place(await book('2026-06-12T08:00', '2026-06-13T18:00'), '2026-06-12T08:00', '2026-06-12T18:00'), her = await staffer(jo);
		await run(sql`INSERT INTO p_staffing_leave (staff_id, kind, from_on, to_on, note, status, days, asked_at) VALUES (${jo}, 'sick', '2026-06-12', '2026-06-12', 'Migraine', 'approved', 1, ${now.toISOString()})`, s);
		const r = await press('', 'on', { place: p, person: her });
		expect(r).toMatchObject({ ok: false, away: true });
		expect(text(r) + text(await load('place', `?id=${p}`)) + text(await load('', '?from=2026-06-10'))).not.toMatch(/migraine|sick/i);
	});
});

describe('when a booking moves', () => {
	it('keeps the crew’s times until somebody says so, then moves what began with it along', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-13T18:00'), whole = await place(b, '2026-06-12T08:00', '2026-06-13T18:00'), part = await place(b, '2026-06-13T12:00', '2026-06-13T16:00'), lee = await person('Lee Moss');
		await on(whole, lee);
		await run(sql`UPDATE bookings SET pickup_at = ${at('2026-06-15T08:00').toISOString()}, return_at = ${at('2026-06-17T18:00').toISOString()} WHERE id = ${b}`, s);
		expect(text(await load('booking', `?id=${b}`))).toContain('moved');
		expect((await read(whole)).start_at).toBe(at('2026-06-12T08:00').toISOString());
		expect(await press('booking', 'along', { booking: b })).toMatchObject({ ok: true });
		expect(await read(whole)).toMatchObject({ start_at: at('2026-06-15T08:00').toISOString(), end_at: at('2026-06-17T18:00').toISOString() });
		expect(await read(part)).toMatchObject({ start_at: at('2026-06-16T12:00').toISOString(), end_at: at('2026-06-16T16:00').toISOString() });
		expect(stateOf(await read(whole))).toBe('changed');
		expect(text(await load('booking', `?id=${b}`))).not.toContain('Move the crew along');
	});
	it('moves nobody when one of them is elsewhere at the new time', async () => {
		const a = await book('2026-06-12T08:00', '2026-06-12T18:00'), b = await book('2026-06-15T08:00', '2026-06-15T18:00'), lee = await person('Lee Moss');
		const free = await place(a, '2026-06-12T08:00', '2026-06-12T18:00'), one = await place(a, '2026-06-12T08:00', '2026-06-12T18:00');
		await on(one, lee); await on(await place(b, '2026-06-15T08:00', '2026-06-15T18:00'), lee);
		await run(sql`UPDATE bookings SET pickup_at = ${at('2026-06-15T08:00').toISOString()}, return_at = ${at('2026-06-15T18:00').toISOString()} WHERE id = ${a}`, s);
		expect(await press('booking', 'along', { booking: a })).toMatchObject({ ok: false, message: expect.stringContaining(`#${b}`) });
		expect((await read(free)).start_at).toBe(at('2026-06-12T08:00').toISOString());
		expect(await press('booking', 'keep', { booking: a })).toMatchObject({ ok: true });
		expect((await read(one)).start_at).toBe(at('2026-06-12T08:00').toISOString());
	});
	it('keeps the clock on the wall when the clocks change in between', () => {
		const u = (x: string) => new Date(x).toISOString();
		const r = follow({ for_from: u('2026-10-30T09:00:00-04:00'), for_to: u('2026-10-31T18:00:00-04:00'), pickup_at: u('2026-11-02T09:00:00-05:00'), return_at: u('2026-11-03T18:00:00-05:00'), start_at: u('2026-10-30T12:00:00-04:00'), end_at: u('2026-10-30T15:00:00-04:00') }, ZONE);
		expect(r).toEqual({ start: u('2026-11-02T12:00:00-05:00'), end: u('2026-11-02T15:00:00-05:00') });
	});
});

describe('what it costs', () => {
	it('counts days on the calendar, one job as one, and hours only when they are known', async () => {
		expect(daysOf(at('2026-06-12T08:00').toISOString(), at('2026-06-14T18:00').toISOString(), ZONE)).toBe(3);
		expect(daysOf(at('2026-06-12T08:00').toISOString(), at('2026-06-13T00:00').toISOString(), ZONE)).toBe(1);
		const b = await book('2026-06-12T08:00', '2026-06-14T18:00'), lee = await person('Lee Moss', { pay: '350', pay_per: 'day' });
		const days = await place(b, '2026-06-12T08:00', '2026-06-14T18:00'), hour = await place(b, '2026-06-12T08:00', '2026-06-12T17:30', { cost: '40', per: 'hour' }), long = await place(b, '2026-06-12T08:00', '2026-06-14T18:00', { cost: '40', per: 'hour' });
		await on(days, lee);
		expect(costOf(await read(days), ZONE)).toMatchObject({ cents: 105000 });
		expect(costOf(await read(hour), ZONE)).toMatchObject({ cents: 38000 });
		expect(countOf(await read(long), 'hour', ZONE)).toBeNull();
		expect(costOf(await read(long), ZONE)).toMatchObject({ cents: null });
		await press('costs', 'save', { place: long, cost: '40', per: 'hour', hours: '22.5' });
		expect(costOf(await read(long), ZONE)).toMatchObject({ cents: 90000 });
	});
	it('what was agreed stays when somebody’s usual pay changes, and what it came to counts in place of it', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-12T18:00'), lee = await person('Lee Moss', { pay: '350', pay_per: 'job' }), p = await place(b, '2026-06-12T08:00', '2026-06-12T18:00');
		await on(p, lee);
		await press('costs', 'pay', { person: lee, pay: '500', pay_per: 'job' });
		expect(costOf(await read(p), ZONE).cents).toBe(35000);
		await press('costs', 'save', { place: p, cost: '350', per: 'job', paid: '410.50' });
		expect(costOf(await read(p), ZONE).cents).toBe(41050);
	});
	it('goes to the booking’s costs and its bill, places alike on one line, and says what is missing', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-13T18:00');
		await press('booking', 'add', { booking: b, role: 'Grip', count: 2, start: '2026-06-12T08:00', end: '2026-06-13T18:00', cost: '300', per: 'day', bill: '450', bill_per: 'day' });
		await place(b, '2026-06-12T08:00', '2026-06-12T18:00', { role: 'Driver' });
		const sums = await bookingSums(base() as never, [b]);
		expect(sums.reduce((n, x) => n + (x.cents ?? 0), 0)).toBe(120000);
		expect(text(sums)).toMatch(/Driver/);
		const bill = await charges(base() as never, b);
		expect(bill).toHaveLength(1);
		expect(bill[0].unitCents * bill[0].qty).toBe(180000);
	});
	it('nobody without the permission sees pay, or can set it by sending the box', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-12T18:00'), lee = await person('Lee Moss', { pay: '351.17' }), p = await place(b, '2026-06-12T08:00', '2026-06-12T18:00', { cost: '352.18', bill: '453.19' });
		const o = { costs: false };
		for (const [sub, url] of [['', '?from=2026-06-10'], ['booking', `?id=${b}`], ['place', `?id=${p}`], ['people', ''], ['person', `?id=${lee}`], ['add', '']] as const) {
			const r = text(await load(sub, url, o));
			expect(r, sub).not.toMatch(/35117|351\.17|35218|352\.18|45319|453\.19/);
			expect(r, sub).not.toMatch(/"name":"(cost|bill|pay)"/);
		}
		await press('place', 'save', { place: p, role: 'Grip', start: '2026-06-12T08:00', end: '2026-06-12T18:00', cost: '1', bill: '1' }, o);
		expect(await read(p)).toMatchObject({ plan_cents: 35218, bill_cents: 45319 });
		await press('person', 'save', { person: lee, name: 'Lee Moss', pay: '1' }, o);
		expect((await get<Json>(sql`SELECT rate_cents FROM p_crew_people WHERE id = ${lee}`, s))!.rate_cents).toBe(35117);
		expect(crew.pages!.costs.permission).toBe('crew.costs');
	});
	it('staff time is counted once when Time on bookings counts it', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-12T18:00'), her = await staffer(jo), p = await place(b, '2026-06-12T08:00', '2026-06-12T18:00', { cost: '200', per: 'job' });
		await on(p, her);
		expect((await bookingSums(base() as never, [b])).reduce((n, x) => n + (x.cents ?? 0), 0)).toBe(20000);
		await setEnabled('booking-time', true, sam, s);
		expect((await bookingSums(base() as never, [b])).reduce((n, x) => n + (x.cents ?? 0), 0)).toBe(0);
	});
});

describe('the list', () => {
	it('takes nobody off who is on a job to come; after it, their name stays and how to reach them goes', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-12T18:00'), lee = await person('Lee Moss', { phone: '555-0101', notes: 'Own van' }), p = await place(b, '2026-06-12T08:00', '2026-06-12T18:00');
		await on(p, lee);
		expect(await press('person', 'remove', { person: lee })).toMatchObject({ ok: false, message: expect.stringContaining(`#${b}`) });
		now = at('2026-06-14T10:00');
		expect(await press('person', 'remove', { person: lee })).toMatchObject({ redirect: '/p/crew/people' });
		expect((await placesOn(pluginDb(s), [b]))[0].person).toBe('Lee Moss');
		expect(await get<Json>(sql`SELECT email, phone, notes FROM p_crew_people WHERE id = ${lee}`, s)).toEqual({ email: '', phone: '', notes: '' });
	});
	it('hands somebody’s places on when they leave the staff, to one who is free, and opens the rest', async () => {
		const a = await book('2026-06-12T08:00', '2026-06-13T18:00'), b = await book('2026-06-12T08:00', '2026-06-13T18:00'), her = await staffer(jo), me = await staffer(sam);
		const one = await place(a, '2026-06-12T08:00', '2026-06-12T18:00'), two = await place(b, '2026-06-13T08:00', '2026-06-13T18:00'), mine = await place(b, '2026-06-12T08:00', '2026-06-12T18:00');
		await on(one, her); await on(two, her); await on(mine, me);
		const r = await giveOn(base() as never, jo, { id: sam, name: 'Sam' });
		expect((await read(two)).person_id).toBe(me);
		expect((await read(one)).person_id).toBeNull();
		expect(r).toHaveLength(2);
	});
});

describe('the plan', () => {
	it('shows people by day and what is open, and lets only planners plan', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-13T18:00'), lee = await person('Lee Moss'), p = await place(b, '2026-06-12T08:00', '2026-06-13T18:00');
		await place(b, '2026-06-13T08:00', '2026-06-13T18:00', { role: 'Driver' });
		await on(p, lee);
		const r = await load('', '?from=2026-06-10');
		expect(r.heads).toHaveLength(7);
		expect(r.rows[0].cells.map((c: Json[]) => c.length)).toEqual([0, 0, 1, 1, 0, 0, 0]);
		expect(r.open.map((o: Json) => o.role)).toEqual(['Driver']);
		expect(r.plan).toBe(true);
		expect((await load('', '?from=2026-06-10', { role: 'staff', staff: jo })).plan).toBe(false);
		expect(crew.pages![''].adminActions).toEqual(['on']);
		expect(crew.pages!.booking.adminActions?.slice().sort()).toEqual(Object.keys(crew.pages!.booking.actions!).sort());
		for (const sub of ['place', 'people', 'person', 'add']) expect(crew.pages![sub].admin, sub).toBe(true);
	});
	it('says once that a booking is short of people', async () => {
		const b = await book('2026-06-12T08:00', '2026-06-13T18:00'); await place(b, '2026-06-12T08:00', '2026-06-12T18:00'); await place(b, '2026-06-12T08:00', '2026-06-12T18:00', { role: 'Driver' });
		await place(await book('2026-06-20T08:00', '2026-06-21T18:00'), '2026-06-20T08:00', '2026-06-20T18:00');
		expect(await warnShort(base(null) as never)).toBe(1);
		expect(await warnShort(base(null) as never)).toBe(0);
		settings.warn_days = 0;
		expect(await warnShort(base(null) as never)).toBe(0);
	});
	it('draws every page with nothing in it, and for things that aren’t there', async () => {
		for (const sub of Object.keys(crew.pages!)) for (const q of ['', '?id=99999', '?id=x']) expect(await load(sub, q), `${sub}${q}`).toBeTruthy();
	});
});
