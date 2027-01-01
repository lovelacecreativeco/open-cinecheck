// Loans with no end date (src/lib/no-end.ts), and the Long loans plugin that asks after them.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingEmail, Plugin, PublicContext } from '../../src/lib/plugin-api';
import { dueBack, spanText } from '../../src/lib/format';
import { isLate } from '../../src/lib/item-where';
import { isNoEnd, NO_END } from '../../src/lib/no-end';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { availableFor, cancelBooking, changeReturn, createBooking, notBack, scanIn, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { calendar, feedEvents } from '../../src/plugins/calendar/index';
import { timeProblem } from '../../src/plugins/hours/hours';
import { bookingEstimate } from '../../src/plugins/pricing/estimate';
import { createInvoice, lines, pricing } from '../../src/plugins/pricing/index';
import { oldPeople } from '../../src/lib/server/old-records';
import { askDue, askNow, isLong, lastHeard, longLoans, stateOf, type Loan } from '../../src/plugins/long-loans/index';
import { freshWhere } from '../fresh-db';

const H = 3600_000, D = 24 * H;
const now = new Date(), later = (ms: number) => new Date(now.getTime() + ms);
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: 'x' }; } } };
let s: Store, model: number, items: number[], ada: number, sam: number;
const code = async (i: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${items[i]}`, s))!.code;
const booking = async (id: number) => (await get<{ status: string; return_at: string; no_end: number }>(sql`SELECT status, return_at, no_end FROM bookings WHERE id = ${id}`, s))!;
const make = async (qty = 1, returnAt = new Date(NO_END)) => createBooking({ borrowerId: ada, pickupAt: now, returnAt, lines: [{ target: { modelId: model }, qty }], staffId: sam }, s);
/** A loan with no end, out since now, with `qty` pieces. */
async function out(qty = 1) {
	const b = await make(qty);
	if (!b.ok) throw new Error(JSON.stringify(b));
	for (let i = 0; i < qty; i++) expect(await scanOut(b.id, await code(i), sam, now, s)).toMatchObject({ ok: true });
	return b.id;
}

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('no-end'));
	useStore(s);
	outbox.length = 0;
	setPluginSource(() => [longLoans, mailer]);
	for (const p of ['long-loans', 'mailer']) await setEnabled(p, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
	model = await modelId('Lens', 'Lenses', s);
	items = await addItems(model, 2, [], null, s);
	sam = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', ${now.toISOString()})`, s)).lastInsertRowid);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${now.toISOString()})`, s)).lastInsertRowid);
});

describe('a loan with no end date', () => {
	it('is never late, holds its gear for ever, and reads as words, never as the year 9999', async () => {
		const id = await out(1), b = await booking(id);
		expect(b).toMatchObject({ status: 'out', no_end: 1, return_at: NO_END });
		expect(isLate({ return_at: b.return_at, status: 'out' } as never, later(3650 * D))).toBe(false);
		expect(await availableFor({ modelId: model }, later(3000 * D), later(3001 * D), {}, s)).toBe(1);
		expect(dueBack(b.return_at)).toBe('no end date');
		expect(spanText(now, b.return_at)).toMatch(/on, with no end date$/);
	});
	it('ends when the last piece is back, and opens again when that check-in is taken back', async () => {
		const id = await out(2);
		expect((await scanIn(await code(0), sam, { now: later(H) }, s)).ok).toBe(true);
		expect((await booking(id)).return_at).toBe(NO_END);
		const last = await scanIn(await code(1), sam, { now: later(5 * H) }, s);
		expect(last.ok).toBe(true);
		expect(await booking(id)).toMatchObject({ status: 'returned', return_at: later(5 * H).toISOString(), no_end: 1 });
		expect(await availableFor({ modelId: model }, later(6 * H), later(9 * H), {}, s)).toBe(2);
		const a = (await get<{ id: number }>(sql`SELECT id FROM assignments WHERE booking_id = ${id} ORDER BY id DESC`, s))!.id;
		expect(await notBack(a, sam, later(5 * H + 60_000), s)).toMatchObject({ ok: true });
		expect(await booking(id)).toMatchObject({ status: 'out', return_at: NO_END });
		expect(await verifyLedger(s)).toEqual([]);
	});
	it('can be given a return time and lose it again, but not when somebody else has the gear booked', async () => {
		const id = await out(2);
		expect(await changeReturn(id, later(3 * D), sam, now, s)).toMatchObject({ ok: true, message: 'Return time changed.' });
		expect((await booking(id)).no_end).toBe(0);
		const next = await createBooking({ borrowerId: ada, pickupAt: later(5 * D), returnAt: later(6 * D), lines: [{ target: { modelId: model }, qty: 1 }], staffId: sam }, s);
		if (!next.ok) throw new Error('not booked');
		expect((await changeReturn(id, new Date(NO_END), sam, now, s)).ok).toBe(false);
		await cancelBooking(next.id, sam, s);
		expect(await changeReturn(id, new Date(NO_END), sam, now, s)).toMatchObject({ ok: true, message: 'It has no end date now.' });
		expect(isNoEnd((await booking(id)).return_at)).toBe(true);
	});
	it('is refused while a rule somebody set says how long a loan may run', async () => {
		expect((await make()).ok).toBe(true);
		await run(sql`INSERT INTO rules (rule, scope, scope_id, value, created_at) VALUES ('longest', 'all', NULL, 7, ${now.toISOString()})`, s);
		await expect(make()).rejects.toThrow(/needs a return time/);
	});
});

describe('what else reads a return time', () => {
	it('has no price until it has an end, and then is charged for its days', async () => {
		setPluginSource(() => [pricing]);
		await setEnabled('pricing', true, null, s);
		await run(sql`INSERT INTO record_fields (plugin, entity, entity_id, field, value, made) SELECT 'pricing', 'model', id, 'day_rate', '5000', created_at FROM models WHERE id = ${model}`, s);
		const id = await out(1), ctx = { db: pluginDb(s), settings: await settingsFor('pricing', s), now, zone: 'UTC', core: coreFor(sam, s), staffId: sam };
		expect(await bookingEstimate(ctx as never, id)).toBeNull();
		expect(await createInvoice(ctx, id)).toMatchObject({ ok: false, message: expect.stringContaining('no end date') });
		expect(await changeReturn(id, later(3 * D), sam, now, s)).toMatchObject({ ok: true });
		const inv = await createInvoice(ctx, id);
		if (!inv.ok) throw new Error(inv.message);
		expect((await lines(ctx.db, inv.id)).map((l) => [l.days, l.amount_cents])).toEqual([[3, 15000]]);
	});
	it('opening hours never refuse it, and still refuse a real time when closed', () => {
		expect(timeProblem('return', new Date(NO_END), 'UTC', {}, [])).toBeNull();
		expect(timeProblem('return', later(D), 'UTC', { 1: { opens: '09:00', closes: '09:01' } }, [])).not.toBeNull();
	});
	it('the calendar feed has the hand-over, not a bar until the year 9999', async () => {
		setPluginSource(() => [calendar]);
		await setEnabled('calendar', true, null, s);
		const id = await out(1), [e] = await feedEvents(pluginDb(s), later(200 * D), 'https://gear.example.org');
		expect(e.uid).toContain(`booking-${id}@`);
		expect(e.end.getTime() - e.start.getTime()).toBe(30 * 60_000);
		expect(e.description).not.toContain('Overdue');
	});
	it('somebody who still has gear with no end date is kept, however long ago it was', async () => {
		await out(1);
		const old = await oldPeople(later(4000 * D), 0, 10, s);
		expect(old.filter((p) => p.id === ada && !p.why)).toEqual([]);
	});
});

describe('Long loans', () => {
	const settings = { every_days: 90, longer_days: 60, wait_days: 7 };
	const ctx = (at: Date, staffId: number | null = null) => ({ db: pluginDb(s), core: coreFor(staffId, s), zone: 'UTC', now: at, settings, staffId });
	const loan = (o: Partial<Loan>): Loan => ({ id: 1, borrower_id: 1, borrower: 'Ada', email: 'a@b.c', pickup_at: now.toISOString(), return_at: NO_END, ask: null, asked_at: null, told: null, answer: null, answered_at: null, heard: null, ...o });
	const waiting = async (at: Date) => ((await longLoans.hooks!.waiting!({ ...ctx(at), staffRole: 'staff' } as never)) ?? { count: 0 }).count;
	const pub = (rest: string, at: Date) => ({ ...ctx(at), rest, url: new URL('http://x/'), terms: {}, program: { name: 'Harbor Camera' } }) as unknown as PublicContext;
	const still = longLoans.public!.still;

	it('knows which loans are long, when each was last heard of, and when to ask again', () => {
		expect(isLong({ pickup_at: now.toISOString(), return_at: later(59 * D).toISOString() }, 60)).toBe(false);
		expect(isLong({ pickup_at: now.toISOString(), return_at: later(61 * D).toISOString() }, 60)).toBe(true);
		expect(isLong({ pickup_at: now.toISOString(), return_at: later(400 * D).toISOString() }, 0)).toBe(false);
		const r = { every: 90, longer: 60, wait: 7 };
		expect(askNow(loan({}), r, later(89 * D))).toBe(false);
		expect(askNow(loan({}), r, later(90 * D))).toBe(true);
		expect(askNow(loan({ heard: later(50 * D).toISOString() }), r, later(100 * D))).toBe(false);
		expect(askNow(loan({ return_at: later(93 * D).toISOString() }), r, later(90 * D))).toBe(false); // back by itself soon
		expect(lastHeard(loan({ heard: later(-D).toISOString() }))).toBe(now.toISOString());
		const asked = loan({ ask: 1, asked_at: now.toISOString() });
		expect([stateOf(asked, 7, later(D)), stateOf(asked, 7, later(7 * D))]).toEqual(['asked', 'silent']);
	});
	it('asks once, and a press on the public page answers; opening it says nothing', async () => {
		await changeAutoEmail('long-loans.still', { on: true }, sam, s);
		const id = await out(1);
		expect(await askDue(ctx(later(10 * D)))).toBe(0);
		const at = later(91 * D);
		expect([await askDue(ctx(at)), await askDue(ctx(at))]).toEqual([1, 0]);
		await sendWaiting(s); // the queue keeps the real clock, and gives up on what has waited for months
		expect(outbox).toHaveLength(1);
		expect(outbox[0].text).toContain('1 × Lens');
		// Without a web address set the link can't be written: read the token's page through a new question instead.
		const token = 'ab'.repeat(24), { createHash } = await import('node:crypto');
		await run(sql`UPDATE p_long_loans_asks SET token_hash = ${createHash('sha256').update(token).digest('hex')} WHERE booking_id = ${id}`, s);
		expect(await still.load!(pub(token, at))).toMatchObject({ title: 'Still have it?' });
		expect((await get<{ answer: string | null }>(sql`SELECT answer FROM p_long_loans_asks`, s))!.answer).toBeNull();
		expect(await waiting(later(99 * D))).toBe(1); // eight days without an answer
		expect(await still.actions!.yes({ ...pub(token, at), form: new FormData() } as never)).toMatchObject({ ok: true });
		expect(await waiting(later(99 * D))).toBe(0);
		expect(await askDue(ctx(later(150 * D)))).toBe(0);
		expect(await askDue(ctx(later(182 * D)))).toBe(1);
		// The old link is settled by the new question, and a made-up one is nobody's.
		expect(await still.load!(pub(token, at))).toMatchObject({ title: 'Already settled' });
		expect(await still.load!(pub('00'.repeat(24), at))).toHaveProperty('missing');
	});
	it('with its email off, staff are told on the day it was due', async () => {
		await out(1);
		const at = later(91 * D);
		await askDue(ctx(at));
		await sendWaiting(s);
		expect(outbox).toEqual([]);
		expect(await waiting(at)).toBe(1);
		const seen = longLoans.apiRoutes!.find((r) => r.op === 'seenLongLoan')!;
		const r = await seen.run({ ...ctx(at, sam), origin: 'http://x' } as never, { id: (await get<{ id: number }>(sql`SELECT id FROM bookings`, s))!.id, query: new URLSearchParams(), body: '', may: () => true, by: {} });
		expect(r).toMatchObject({ status: 200, json: { state: 'fine', return_at: null, needs_you: false } });
		expect(await waiting(at)).toBe(0);
	});
	it('is seen on the booking itself, and its notice speaks only while something is open about it', async () => {
		const id = await out(1), at = later(91 * D), here = (when: Date) => ({ ...ctx(when, sam), staffRole: 'staff', can: () => true }) as never;
		const part = (when: Date) => longLoans.hooks!.recordParts!(here(when), { kind: 'booking', id }), told = async (when: Date) => (await longLoans.hooks!.bookingNotices!(here(when), { bookingId: id, borrowerId: ada, status: 'out' })).map((n) => n.title);
		expect(await part(now)).toMatchObject({ title: 'A long loan', link: { href: '/p/long-loans' } });
		expect(await told(now)).toEqual([]);
		await askDue(ctx(at));
		expect(await told(later(99 * D))).toEqual(['Still have it? No answer']);
		const sends = ((await part(at))!.blocks.find((b) => b.type === 'form') as unknown as { action: string; fields: Array<{ name: string; value: number }> });
		const form = new FormData(); form.set(sends.fields[0].name, String(sends.fields[0].value));
		expect(await longLoans.pages![''].actions![sends.action]({ ...(here(at) as object), form } as never)).toMatchObject({ ok: true, message: expect.stringContaining('was seen today') });
		expect(await told(later(99 * D))).toEqual([]);
		await scanIn(await code(0), sam, { now: later(92 * D) }, s);
		expect(await part(later(93 * D))).toBeNull();
	});
	it('says nothing about gear that is back', async () => {
		await out(1);
		await askDue(ctx(later(91 * D)));
		await scanIn(await code(0), sam, { now: later(92 * D) }, s);
		expect(await waiting(later(99 * D))).toBe(0);
		expect(await askDue(ctx(later(300 * D)))).toBe(0);
	});
});
