// A booking nobody collected: let go when they could still have come and the room was open, told, and put back in one
// step when they come after all. And the emails about a booking that staff changed: one, once it is left alone.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import { NEWS, SETTLE, tellChanges } from '../../src/lib/server/booking-emails';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, changeReturn, createBooking, movePickup, reopenBooking, scanOut, setLine, transferBooking, verifyLedger } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { coreFor } from '../../src/lib/server/plugin-core';
import { bookingNotices, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { activeHold, holds, letGoAt, strikePoints, sweep } from '../../src/plugins/holds/index';
import { hours } from '../../src/plugins/hours/index';
import { collectBy, type Closure, type Week } from '../../src/plugins/hours/hours';
import { freshWhere } from '../fresh-db';

let s: Store, m = 0, ada = 0, bo = 0, code = '';
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, e) { outbox.push(e); return { ok: true, id: 'x' }; } } };
const H = 3600_000, D = 24 * H;
const ctx = (settings: Record<string, unknown> = {}, now = new Date()) => ({ db: pluginDb(s), core: coreFor(null, s), zone: 'UTC', now, settings });
const book = async (who = ada, from = Date.now() + H, to = Date.now() + 2 * D, qty = 1) => {
	const r = await createBooking({ borrowerId: who, pickupAt: new Date(from), returnAt: new Date(to), lines: [{ target: { modelId: m }, qty }], staffId: null }, s);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};
const status = async (id: number) => (await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${id}`, s))!.status;
const late = (id: number, hoursAgo: number) => run(sql`UPDATE bookings SET pickup_at = ${new Date(Date.now() - hoursAgo * H).toISOString()} WHERE id = ${id}`, s);

beforeEach(async () => {
	s = await openStore(await freshWhere('put-back'));
	useStore(s);
	outbox.length = 0;
	setPluginSource(() => [holds, hours, mailer]);
	await setEnabled('mailer', true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
	m = await modelId('Light', 'Lights', s);
	code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${(await addItems(m, 2, [], null, s))[0]}`, s))!.code;
	const who = async (n: string, e: string) => (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${n}, ${e}, ${new Date().toISOString()})`, s)).lastInsertRowid as number;
	ada = await who('Ada Park', 'ada@example.com');
	bo = await who('Bo Lee', 'bo@example.com');
});

describe('until when somebody could still come', () => {
	const week: Week = Object.fromEntries([1, 2, 3, 4, 5].map((d) => [d, { opens: '09:00', closes: '17:00' }]));
	const at = (t: string) => new Date(`2027-03-${t}:00Z`), by = (p: string, h: number, closing: boolean, c: Closure[] = [], w = week) => collectBy(at(p), h * H, closing, 'UTC', w, c)?.toISOString().slice(8, 16);
	it('waits for closing time, or the hours after it when that is later', () => {
		// March 1, 2027 is a Monday.
		expect(by('01T10:00', 2, true)).toBe('01T17:00');
		expect(by('01T10:00', 2, false)).toBe('01T12:00');
		expect(by('01T16:00', 2, true)).toBe('01T18:00');
	});
	it('never counts time the room was closed', () => {
		const whole = (date: string): Closure => ({ date, from: null, to: null, name: 'Closed' });
		expect(by('05T10:00', 2, true, [whole('2027-03-05')])).toBe('08T17:00');
		expect(by('05T17:00', 2, false)).toBe('08T11:00');
		expect(by('01T10:00', 2, true, [{ date: '2027-03-01', from: '12:00', to: '17:00', name: 'Early' }])).toBe('01T12:00');
		expect(by('01T13:00', 2, true, [{ date: '2027-03-01', from: '12:00', to: '17:00', name: 'Early' }])).toBe('02T17:00');
		expect(by('01T10:00', 2, true, [], {})).toBeUndefined();
	});
	it('is said on the booking, and is hours after the pickup without Opening hours', async () => {
		await setEnabled('holds', true, null, s);
		const id = await book();
		await late(id, 1);
		const p = (await get<{ pickup_at: string }>(sql`SELECT pickup_at FROM bookings WHERE id = ${id}`, s))!.pickup_at;
		expect((await letGoAt(ctx({ no_show_hours: 3 }), p))!.getTime()).toBe(Date.parse(p) + 3 * H);
		expect(await bookingNotices({ bookingId: id, borrowerId: ada, status: 'reserved' }, s)).toMatchObject([{ title: 'Not picked up yet', text: expect.stringMatching(/^It is let go .+ if nobody comes\.$/) }]);
	});
	it('keeps a booking whose pickup fell in a break until the room opens again', async () => {
		await setEnabled('holds', true, null, s);
		const id = await book();
		await setEnabled('hours', true, null, s);
		await run(sql`DELETE FROM p_hours_week`, s);
		await late(id, 30);
		const day = new Date(Date.now() + D), wd = day.getUTCDay() || 7;
		await run(sql`INSERT INTO p_hours_week (weekday, opens, closes) VALUES (${wd}, '09:00', '17:00')`, s);
		// Open only tomorrow (and that weekday last week): nobody could have come yet.
		expect(await sweep(ctx())).toMatchObject({ released: 0 });
		expect(await status(id)).toBe('reserved');
		await run(sql`UPDATE bookings SET return_at = ${new Date(Date.now() + 5 * D).toISOString()} WHERE id = ${id}`, s);
		// Two days on, so the room has been open and the wait is over wherever, and at whatever hour, this runs.
		expect(await sweep(ctx({}, new Date(day.getTime() + 2 * D)))).toMatchObject({ released: 1 });
	});
});

describe('putting a booking back', () => {
	it('takes the no-show strike, and the hold it placed, back with it', async () => {
		await setEnabled('holds', true, null, s);
		await changeAutoEmail('holds.let_go', { on: true }, null, s);
		const id = await book();
		await late(id, 5);
		expect(await sweep(ctx({ strikes_to_hold: 1 }))).toMatchObject({ released: 1 });
		await run(sql`UPDATE plugin_state SET settings = ${JSON.stringify({ strikes_to_hold: 1 })} WHERE id = 'holds'`, s);
		expect(await activeHold(pluginDb(s), ada, new Date())).toBeTruthy();
		expect(await bookingNotices({ bookingId: id, borrowerId: ada, status: 'cancelled' }, s)).toMatchObject([{ title: 'Nobody collected it' }]);
		await sendWaiting(s);
		expect(outbox.map((o) => o.subject)).toEqual([`Booking #${id} wasn’t picked up`]);
		expect(await reopenBooking(id, null, new Date(), s)).toEqual({ ok: true, message: 'It is back. Its pickup is now.' });
		expect(await strikePoints(pluginDb(s), ada)).toBe(0);
		expect(await activeHold(pluginDb(s), ada, new Date())).toBeUndefined();
		expect((await scanOut(id, code, null, new Date(), s)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});
	it('isn’t done when somebody else has the gear by then, when it is past, or when it was never cancelled', async () => {
		const id = await book(ada, undefined, undefined, 2);
		expect(await reopenBooking(id, null, new Date(), s)).toMatchObject({ ok: false, message: 'This booking is reserved, so there is nothing to put back.' });
		await cancelBooking(id, null, s);
		await book(bo);
		const no = await reopenBooking(id, null, new Date(), s);
		expect(no).toMatchObject({ ok: false });
		expect(no.message).toContain('It can’t be put back: ');
		expect(await status(id)).toBe('cancelled');
		await run(sql`UPDATE bookings SET return_at = ${new Date(Date.now() - H).toISOString()}, pickup_at = ${new Date(Date.now() - D).toISOString()} WHERE id = ${id}`, s);
		expect((await reopenBooking(id, null, new Date(), s)).message).toBe('This booking’s return time has passed. Make a new booking instead.');
		expect((await reopenBooking(999, null, new Date(), s)).ok).toBe(false);
	});
	it('stays as it was when its pickup is still ahead, and another hold still refuses', async () => {
		const at = Date.now() + 5 * H, id = await book(ada, at);
		await cancelBooking(id, null, s);
		expect(await reopenBooking(id, null, new Date(), s)).toEqual({ ok: true, message: 'It is back, as it was.' });
		expect(await get(sql`SELECT pickup_at FROM bookings WHERE id = ${id}`, s)).toEqual({ pickup_at: new Date(at).toISOString() });
		await cancelBooking(id, null, s);
		await setEnabled('holds', true, null, s);
		await run(sql`INSERT INTO p_holds_holds (borrower_id, note, auto, created_at) VALUES (${ada}, 'Owes a lens', 0, ${new Date().toISOString()})`, s);
		expect((await reopenBooking(id, null, new Date(), s)).message).toContain('on hold');
	});
});

describe('emails about a booking that changed', () => {
	const soon = () => new Date(Date.now() + SETTLE + 1000);
	const go = async (now = soon()) => { const n = await tellChanges(now, s); await sendWaiting(s); return n; };
	beforeEach(async () => { for (const k of ['changed', 'cancelled', 'passed_on']) await changeAutoEmail(`core.booking_${k}`, { on: true }, null, s); });
	it('one for several changes, once it is left alone, with how it is now', async () => {
		const id = await book();
		await changeReturn(id, new Date(Date.now() + 3 * D), null, new Date(), s);
		await setLine(id, { modelId: m }, 2, null, s);
		expect(await go(new Date())).toBe(0);
		expect(await go()).toBe(1);
		expect(await go()).toBe(0);
		expect(outbox).toHaveLength(1);
		expect(outbox[0]).toMatchObject({ to: 'ada@example.com', subject: `Booking #${id} has changed` });
		expect(outbox[0].text).toContain('- 2 × Light');
	});
	it('says it was cancelled, but not one put back at once or told by whoever cancelled it', async () => {
		const a = await book(), b = await book(bo);
		await cancelBooking(a, null, s);
		await reopenBooking(a, null, new Date(), s);
		await cancelBooking(b, null, s, true);
		expect(await go()).toBe(0);
		await cancelBooking(a, null, s);
		expect(await go()).toBe(1);
		expect(outbox.map((o) => o.subject)).toEqual([`Booking #${a} is cancelled`]);
		// Put back after they were told: now they hear that too.
		await reopenBooking(a, null, new Date(), s);
		expect(await go()).toBe(1);
		expect(outbox[1].subject).toBe(`Booking #${a} has changed`);
	});
	it('tells the person it was passed to, and nobody about gear added while it is handed over or old news', async () => {
		const id = await book(ada, Date.now());
		await scanOut(id, code, null, new Date(), s);
		await setLine(id, { modelId: m }, 2, null, s);
		expect(await go()).toBe(0);
		await transferBooking(id, bo, null, s);
		expect(await go(new Date(Date.now() + NEWS + H))).toBe(0);
		expect(await go()).toBe(1);
		expect(outbox[0]).toMatchObject({ to: 'bo@example.com', subject: `Booking #${id} is yours now` });
	});
	it('sends nothing when it is off, and nobody is told later when it is turned on after', async () => {
		await changeAutoEmail('core.booking_changed', { on: false }, null, s);
		const id = await book();
		await movePickup(id, new Date(Date.now() + 2 * H), null, new Date(), s);
		expect(await go()).toBe(0);
		expect(outbox).toEqual([]);
		expect(await all(sql`SELECT 1 AS x FROM email_log`, s)).toEqual([]);
	});
});
