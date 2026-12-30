// Asking for more time (src/plugins/portal/more-time.ts): off until it is switched on, told at once when somebody else has
// the gear (never whose), one answer each, and nothing about the booking changes until staff say yes.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, changeReturn, createBooking } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { setRule } from '../../src/lib/server/rules';
import { portal } from '../../src/plugins/portal/index';
import { ASKS_AN_HOUR, askById, catchUp } from '../../src/plugins/portal/more-time';
import { sha } from '../../src/plugins/portal/portal';
import { freshWhere } from '../fresh-db';

let s: Store, me: number, ada: number, lee: number, camera: number, now: Date, due: Date, booking: number;
const outbox: OutgoingEmail[] = [], H = 3600_000, DAY = 24 * H, TOKEN = 'a'.repeat(48);
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: 'x' }; } } };
const wall = (d: Date) => d.toISOString().slice(0, 16);
const later = (days: number) => new Date(due.getTime() + days * DAY);
const form = (o: Record<string, string | number>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const base = (staff: number | null) => ({ db: pluginDb(s), core: coreFor(staff, s), zone: 'UTC', now, settings: { more_time: true }, staffId: staff, terms: {}, program: 'Harbor Camera' });
const pub = (settings: Record<string, unknown> = { more_time: true }) => ({ ...base(null), settings, url: new URL('http://x/account'), rest: '', network: 'n', cookies: { get: () => TOKEN, set() {}, delete() {} } });
const customer = (name: string, f: Record<string, string | number>, settings?: Record<string, unknown>) => portal.public!.me.actions![name]({ ...pub(settings), form: form(f) } as never) as Promise<{ ok: boolean; message: string; errors?: Record<string, string>; values?: Record<string, string> }>;
const ask = (at: Date, why = '', id = booking) => customer('moreTime', { booking: id, until: wall(at), why });
const mine = async () => ((await portal.public!.me.load(pub() as never)) as { upcoming: Array<{ id: number; ret: string; more: { ask: { until: string } | null; said: { yes: boolean; words: string } | null } | null }> }).upcoming;
const staff = (o: { can?: boolean } = {}) => ({ ...base(me), url: new URL('http://x/p/portal/more-time'), staffRole: 'staff', can: () => o.can !== false });
const act = (name: string, f: Record<string, string | number>, can = true) => portal.pages!['more-time'].actions![name]({ ...staff({ can }), form: form(f) } as never) as Promise<{ ok: boolean; message: string; errors?: Record<string, string> }>;
const page = async () => JSON.stringify(await portal.pages!['more-time'].load!(staff() as never));
const waiting = async () => ((await portal.hooks!.waiting!({ ...base(me), staffRole: 'staff' } as never)) as { count: number } | null)?.count ?? 0;
const returnAt = async (id = booking) => (await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${id}`, s))!.return_at;
const asks = () => all<{ id: number; state: string; rule: string }>(sql`SELECT id, state, rule FROM p_portal_asks ORDER BY id`, s);
const book = async (who: number, from: Date, to: Date) => {
	const r = await createBooking({ borrowerId: who, pickupAt: from, returnAt: to, lines: [{ target: { modelId: camera }, qty: 1 }], staffId: me }, s);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};

beforeEach(async () => {
	s = await openStore(await freshWhere('portal-more-time'));
	useStore(s);
	outbox.length = 0;
	setPluginSource(() => [portal, mailer]);
	for (const p of ['portal', 'mailer']) await setEnabled(p, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
	now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
	due = new Date(now.getTime() + 2 * DAY);
	me = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', ${now.toISOString()})`, s)).lastInsertRowid);
	const person = async (n: string, e: string) => Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${n}, ${e}, ${now.toISOString()})`, s)).lastInsertRowid);
	ada = await person('Ada Park', 'ada@example.com');
	lee = await person('Lee Quill', 'lee@example.com');
	camera = await modelId('Camera', 'Camera', s);
	await addItems(camera, 1, [], null, s);
	booking = await book(ada, new Date(now.getTime() + H), due);
	await run(sql`INSERT INTO p_portal_sessions (token_hash, borrower_id, created_at, last_used_at, expires_at) VALUES (${sha(TOKEN)}, ${ada}, ${now.toISOString()}, ${now.toISOString()}, ${new Date(now.getTime() + 30 * DAY).toISOString()})`, s);
});

describe('asking', () => {
	it('is off until it is switched on', async () => {
		expect(portal.settings!.find((x) => x.key === 'more_time')!.default).toBe(false);
		expect((await customer('moreTime', { booking, until: wall(later(1)) }, {})).ok).toBe(false);
		expect(await asks()).toEqual([]);
	});
	it('waits for staff, changes nothing, and is one open ask a rental', async () => {
		const r = await ask(later(1), 'The shoot runs over');
		expect(r).toMatchObject({ ok: true });
		expect(await returnAt()).toBe(due.toISOString());
		expect((await ask(later(2))).ok).toBe(true);
		expect((await asks()).map((a) => a.state)).toEqual(['withdrawn', 'open']);
		expect(await waiting()).toBe(1);
		expect((await mine())[0].more!.ask).not.toBeNull();
		expect(await portal.hooks!.bookingNotices!(base(me) as never, { bookingId: booking, borrowerId: ada, status: 'reserved' })).toHaveLength(1);
		expect((await customer('moreTimeBack', { booking })).ok).toBe(true);
		expect((await customer('moreTimeBack', { booking })).ok).toBe(false);
		expect(await waiting()).toBe(0);
	});
	it('is refused at once when somebody else has the gear, never saying whose, with the latest day that works', async () => {
		await book(lee, new Date(later(3).getTime() + H), later(5));
		const r = await ask(later(4));
		expect(r.ok).toBe(false);
		expect(JSON.stringify(r)).not.toMatch(/Lee|Quill/);
		expect(r.values!.until).toBe(wall(later(3)));
		expect(await asks()).toEqual([]);
		expect((await customer('moreTime', { booking, until: r.values!.until })).ok).toBe(true);
	});
	it('says when no later day works', async () => {
		await book(lee, new Date(due.getTime() + H), later(5));
		const r = await ask(later(2));
		expect(r.errors!.until).toMatch(/we need it back by/);
		expect(await all(sql`SELECT id FROM audit_log WHERE action = 'booking_return_changed'`, s)).toEqual([]);
		expect(await returnAt()).toBe(due.toISOString());
	});
	it('refuses a time that is not later, nobody else’s rental, one that is over, and asking over and over', async () => {
		expect((await ask(due)).ok).toBe(false);
		expect((await customer('moreTime', { booking, until: 'soon' })).errors).toHaveProperty('until');
		const theirs = await book(lee, later(3), later(4));
		expect(await ask(later(6), '', theirs)).toMatchObject({ ok: false, message: 'That rental isn’t one of yours.' });
		expect((await customer('moreTimeBack', { booking: theirs })).ok).toBe(false);
		await cancelBooking(booking, me, s);
		expect((await ask(later(1))).message).toMatch(/is over/);
		for (let i = 0; i < ASKS_AN_HOUR; i++) await ask(later(1));
		expect((await ask(later(1))).message).toMatch(/several times/);
	});
});

describe('answering', () => {
	it('yes moves the return, emails them once, and can’t be said twice', async () => {
		await ask(later(1));
		const [a] = await asks();
		expect(await page()).toContain('The gear is free until then');
		expect((await act('give', { id: a.id, until: wall(later(1)) }, false)).ok).toBe(false);
		expect(await act('give', { id: a.id, until: wall(later(1)) })).toMatchObject({ ok: true });
		expect(await returnAt()).toBe(later(1).toISOString());
		expect((await act('give', { id: a.id, until: wall(later(2)) })).ok).toBe(false);
		expect((await act('no', { id: a.id, words: '' })).ok).toBe(false);
		await sendWaiting(s, new Date());
		expect(outbox.map((m) => m.to)).toEqual(['ada@example.com']);
		expect((await mine())[0].more!.said).toMatchObject({ yes: true });
		expect(await all(sql`SELECT entity_id FROM audit_log WHERE action = 'portal_more_time_given'`, s)).toHaveLength(1);
	});
	it('a yes that no longer fits changes nothing and stays open', async () => {
		await ask(later(4));
		await book(lee, later(2), later(3));
		const [a] = await asks();
		expect((await act('give', { id: a.id, until: wall(later(4)) })).ok).toBe(false);
		expect(await returnAt()).toBe(due.toISOString());
		expect((await asks())[0].state).toBe('open');
		// Staff may give a shorter time instead.
		expect((await act('give', { id: a.id, until: wall(later(1)) })).ok).toBe(true);
		expect(await returnAt()).toBe(later(1).toISOString());
	});
	it('no keeps the return and tells them why', async () => {
		await ask(later(1));
		const [a] = await asks();
		expect((await act('no', { id: a.id, words: 'It needs a service.' })).ok).toBe(true);
		await sendWaiting(s, new Date());
		expect(outbox[0].text).toContain('It needs a service.');
		expect(await returnAt()).toBe(due.toISOString());
		expect((await mine())[0].more!.said).toEqual(expect.objectContaining({ yes: false, words: 'It needs a service.' }));
	});
	it('a rule that says no still lets them ask; allowed once on the booking’s page, that is the answer', async () => {
		await setRule('longest', 'all', null, 3, null, s);
		expect((await ask(later(4))).ok).toBe(true);
		const [a] = await asks();
		expect(a.rule).not.toBe('');
		expect(await page()).toContain('A rule says no');
		const r = await act('give', { id: a.id, until: wall(later(4)) });
		expect(r.message).toMatch(/booking’s own page/);
		const no = await changeReturn(booking, later(4), me, now, s);
		const seen = no.ok ? [] : no.refused!.map((x) => `${x.source}: ${x.message}`);
		expect((await changeReturn(booking, later(4), me, now, s, { reason: 'A long shoot', seen })).ok).toBe(true);
		await catchUp(base(me) as never);
		expect(await askById(pluginDb(s), a.id)).toMatchObject({ state: 'given', until_at: later(4).toISOString() });
	});
	it('a booking that is cancelled closes the ask and says nothing', async () => {
		await ask(later(1));
		await cancelBooking(booking, me, s, true);
		expect(await waiting()).toBe(0);
		await catchUp(base(null) as never);
		expect((await asks())[0].state).toBe('gone');
		await sendWaiting(s, new Date());
		expect(outbox).toEqual([]);
	});
	it('the API lists, gives and refuses by the same rules', async () => {
		const api = async (op: string, id: number | null = null, body: unknown = undefined) => (await portal.apiRoutes!.find((r) => r.op === op)!.run({ ...base(null), origin: 'http://x' } as never, { id, query: new URLSearchParams(), body: body === undefined ? undefined : JSON.stringify(body), by: {}, may: () => true } as never)) as { status: number; json: { data: Array<{ id: number }>; status: string; until: string } };
		await ask(later(1));
		const list = await api('listMoreTime');
		expect(list.json.data).toHaveLength(1);
		const id = list.json.data[0].id;
		expect((await api('giveMoreTime', 999)).status).toBe(404);
		expect(await api('giveMoreTime', id, {})).toMatchObject({ status: 200, json: { status: 'given', until: later(1).toISOString() } });
		expect((await api('refuseMoreTime', id, { answer: 'x' })).status).toBe(409);
	});
});
