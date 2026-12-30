import { sendWaiting } from '../../src/lib/server/email-queue';
import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, kitModelId, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, createBooking } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { addEntry, bookEntry, checkWaitlist, joinSelf, removeEntry, waitlist } from '../../src/plugins/waitlist/index';
import { liveFor, type Entry } from '../../src/plugins/waitlist/entries';
import { waitRoutes } from '../../src/plugins/waitlist/api';
import { addOption } from '../../src/lib/server/stock';
import { nextFree, whatElse } from '../../src/lib/server/what-else';
import { dayAt, startOfDay } from '../../src/lib/format';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: String(outbox.length) }; } } };
const H = 3600_000;

beforeEach(async () => {
	s = await openStore(await freshWhere('wait'));
	outbox.length = 0;
	setPluginSource(() => [waitlist, mailer]);
	await setEnabled('mailer', true, null, s);
	await setEnabled('waitlist', true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
});

const person = async (name: string, email = '') => (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, ${email}, ${new Date().toISOString()})`, s)).lastInsertRowid as number;
const ctxAt = (now: Date) => ({ db: pluginDb(s), core: coreFor(null, s), zone: 'UTC', now, settings: {}, staffId: null });

describe('waitlist', () => {
	it('marks an entry free only once the gear frees, emails once, never books by itself, and books on request', async () => {
		const m = await modelId('HD Light', 'Lights', s);
		await addItems(m, 1, [], null, s);
		const ada = await person('Ada Park', 'ada@example.com');
		const bo = await person('Bo Lee');
		const now = Date.now();
		const from = new Date(now + 24 * H), to = new Date(now + 48 * H);
		const held = await createBooking({ borrowerId: bo, pickupAt: from, returnAt: to, lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!held.ok) throw new Error('not booked');
		const ctx = ctxAt(new Date(now));
		const added = await addEntry(ctx, { borrowerId: ada, modelId: m, qty: 1, from, to });
		expect(added.ok).toBe(true);
		if (!added.ok) return;

		// Not free yet: nothing marked, nothing sent.
		expect(await checkWaitlist(ctx)).toMatchObject({ freed: 0, emailed: 0, waiting: 1 });
		expect(outbox).toHaveLength(0);
		const statusOf = async () => (await get<{ status: string }>(sql`SELECT status FROM p_waitlist_entries WHERE id = ${added.id}`, s))!.status;
		expect(await statusOf()).toBe('open');

		// Bo cancels: free now, Ada emailed once, nothing booked for her.
		expect((await cancelBooking(held.id, null, s)).ok).toBe(true);
		const [a, b] = await Promise.all([checkWaitlist(ctx), checkWaitlist(ctx)]);
		expect(a.freed + b.freed).toBe(1);
		await sendWaiting(s);
		expect(outbox).toHaveLength(1);
		expect(outbox[0].to).toBe('ada@example.com');
		expect(outbox[0].subject).toBe('Free now: 1 × HD Light');
		expect(outbox[0].text).toContain('isn’t booked for you yet');
		expect(await statusOf()).toBe('free_now');
		expect(await checkWaitlist(ctx)).toMatchObject({ freed: 0, emailed: 0 });
		expect(outbox).toHaveLength(1);
		expect(await all(sql`SELECT id FROM bookings WHERE borrower_id = ${ada}`, s)).toEqual([]);

		// Staff press Book it: booked through the core, entry closed; a second press does nothing.
		const booked = await bookEntry(ctx, added.id);
		expect(booked.ok).toBe(true);
		expect(await statusOf()).toBe('booked');
		expect((await bookEntry(ctx, added.id)).ok).toBe(false);
		expect((await all<{ id: number }>(sql`SELECT id FROM bookings WHERE borrower_id = ${ada} AND status = 'reserved'`, s)).length).toBe(1);
		const audit = await all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE action LIKE 'waitlist_%' ORDER BY id`, s);
		expect(audit.map((x) => x.action)).toEqual(['waitlist_added', 'waitlist_free', 'waitlist_booked']);
		for (const x of audit) expect(x.data).not.toMatch(/Ada|example\.com/);
	});

	it('the oldest entry is offered first; a newer one waits for the same unit', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 1, [], null, s);
		const first = await person('First One', 'one@example.com');
		const second = await person('Second Two', 'two@example.com');
		const now = Date.now();
		const from = new Date(now + 24 * H), to = new Date(now + 30 * H);
		const ctx = ctxAt(new Date(now));
		await addEntry(ctx, { borrowerId: first, modelId: m, qty: 1, from, to });
		await addEntry({ ...ctx, now: new Date(now + 1000) }, { borrowerId: second, modelId: m, qty: 1, from, to });
		expect(await checkWaitlist(ctx)).toMatchObject({ freed: 1, waiting: 1 });
		await sendWaiting(s);
		expect(outbox.map((o) => o.to)).toEqual(['one@example.com']);
	});

	it('closes entries whose dates have passed as expired, and an entry with a past return is refused', async () => {
		const m = await modelId('Mic', 'Sound', s);
		const ada = await person('Ada Park', 'ada@example.com');
		const now = Date.now();
		const ctx = ctxAt(new Date(now));
		const r = await addEntry(ctx, { borrowerId: ada, modelId: m, qty: 1, from: new Date(now + H), to: new Date(now + 2 * H) });
		if (!r.ok) throw new Error();
		expect(await checkWaitlist(ctx)).toMatchObject({ expired: 0, waiting: 1 });
		expect(await checkWaitlist(ctxAt(new Date(now + 3 * H)))).toMatchObject({ expired: 1, freed: 0 });
		expect((await get<{ status: string }>(sql`SELECT status FROM p_waitlist_entries WHERE id = ${r.id}`, s))!.status).toBe('expired');
		expect(outbox).toHaveLength(0);
		expect(await addEntry(ctx, { borrowerId: ada, modelId: m, qty: 1, from: new Date(now - 3 * H), to: new Date(now - H) })).toMatchObject({ ok: false, field: 'to' });
	});

	it('core.available counts what is free for the dates', async () => {
		const m = await modelId('Slider', 'Grip', s);
		await addItems(m, 3, [], null, s);
		const ada = await person('Ada Park');
		const now = Date.now();
		const from = new Date(now + 24 * H), to = new Date(now + 48 * H);
		const core = coreFor(null, s);
		expect(await core.available({ modelId: m, from, to })).toBe(3);
		await createBooking({ borrowerId: ada, pickupAt: from, returnAt: to, lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		expect(await core.available({ modelId: m, from, to })).toBe(1);
		expect(await core.available({ modelId: m, from: new Date(now + 72 * H), to: new Date(now + 96 * H) })).toBe(3);
		expect(await core.available({ modelId: m, from: to, to: from })).toBe(0);
		expect(await core.available({ from, to })).toBe(0);
	});

	/** A kit model with this many whole kits of one mic each. */
	const kits = async (name: string, n: number) => {
		const km = await kitModelId(name, s), mic = await modelId(`${name} mic`, 'Audio', s);
		for (let i = 0; i < n; i++) {
			const kit = await kitByName(`${name} ${i + 1}`, s);
			await run(sql`UPDATE kits SET kit_model_id = ${km} WHERE id = ${kit}`, s);
			await addItems(mic, 1, [], kit, s);
		}
		return km;
	};
	const row = async (id: number) => (await get<Entry>(sql`SELECT * FROM p_waitlist_entries WHERE id = ${id}`, s))!;

	it('waits for a kit and for one option, and books the same thing', async () => {
		const km = await kits('Interview kit', 1), m = await modelId('Tape', 'Grip', s);
		const red = (await addOption(m, 'Red', null, s)).id!, blue = (await addOption(m, 'Blue', null, s)).id!;
		for (const o of [red, blue]) expect((await coreFor(null, s).addItems({ modelId: m, optionId: o, count: 1 })).ok).toBe(true);
		const ada = await person('Ada Park', 'ada@example.com'), bo = await person('Bo Lee'), now = Date.now(), ctx = ctxAt(new Date(now));
		const from = new Date(now + 24 * H), to = new Date(now + 48 * H);
		const held = await createBooking({ borrowerId: bo, pickupAt: from, returnAt: to, lines: [{ target: { kitModelId: km }, qty: 1 }, { target: { modelId: m, optionId: red }, qty: 1 }], staffId: null }, s);
		if (!held.ok) throw new Error('not booked');
		const kit = await addEntry(ctx, { borrowerId: ada, kitModelId: km, qty: 1, from, to }), one = await addEntry(ctx, { borrowerId: ada, modelId: m, optionId: red, qty: 1, from, to });
		if (!kit.ok || !one.ok) throw new Error('not added');
		// The blue one is free: that doesn't help somebody who waits for red.
		expect(await checkWaitlist(ctx)).toMatchObject({ freed: 0, waiting: 2 });
		await cancelBooking(held.id, null, s);
		expect(await checkWaitlist(ctx)).toMatchObject({ freed: 2 });
		await sendWaiting(s);
		expect(outbox.map((o) => o.subject).sort()).toEqual(['Free now: 1 × Interview kit', 'Free now: 1 × Tape (Red)']);
		const a = await bookEntry(ctx, kit.id), b = await bookEntry(ctx, one.id);
		if (!a.ok || !b.ok) throw new Error('not booked');
		expect(await get(sql`SELECT model_id, option_id, kit_model_id, qty FROM booking_lines WHERE booking_id = ${a.bookingId}`, s)).toEqual({ model_id: null, option_id: null, kit_model_id: km, qty: 1 });
		expect(await get(sql`SELECT model_id, option_id, kit_model_id, qty FROM booking_lines WHERE booking_id = ${b.bookingId}`, s)).toEqual({ model_id: m, option_id: red, kit_model_id: null, qty: 1 });
		expect(await addEntry(ctx, { borrowerId: ada, modelId: m, optionId: 9999, qty: 1, from, to })).toMatchObject({ ok: false, field: 'gear' });
	});

	it('one of each option, and one of them booked by anybody: only one of two people is told', async () => {
		const m = await modelId('Tape', 'Grip', s), now = Date.now(), ctx = ctxAt(new Date(now));
		const red = (await addOption(m, 'Red', null, s)).id!, blue = (await addOption(m, 'Blue', null, s)).id!;
		for (const o of [red, blue]) await coreFor(null, s).addItems({ modelId: m, optionId: o, count: 1 });
		const ada = await person('Ada Park'), bo = await person('Bo Lee'), from = new Date(now + 24 * H), to = new Date(now + 48 * H);
		await createBooking({ borrowerId: await person('Cy Moss'), pickupAt: from, returnAt: to, lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		await addEntry(ctx, { borrowerId: ada, modelId: m, optionId: red, qty: 1, from, to });
		await addEntry(ctx, { borrowerId: bo, modelId: m, optionId: blue, qty: 1, from, to });
		expect(await checkWaitlist(ctx)).toMatchObject({ freed: 1, waiting: 1 });
	});

	it('what waited before the update still waits', async () => {
		const s2 = await openStore(await freshWhere('wait-old')), old: Plugin = { ...waitlist, migrations: waitlist.migrations.slice(0, 1), autoEmails: [], hooks: {} };
		setPluginSource(() => [old]);
		await setEnabled('waitlist', true, null, s2);
		const m = await modelId('Tripod', 'Grip', s2), who = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', '2026-01-01T00:00:00.000Z')`, s2)).lastInsertRowid as number;
		await run(sql`INSERT INTO p_waitlist_entries (borrower_id, model_id, qty, from_at, to_at, status, created_at) VALUES (${who}, ${m}, 2, '2027-01-01T10:00:00.000Z', '2027-01-02T10:00:00.000Z', 'open', '2026-01-01T00:00:00.000Z')`, s2);
		setPluginSource(() => [waitlist]);
		await setEnabled('waitlist', true, null, s2);
		expect(await liveFor(pluginDb(s2), who)).toMatchObject([{ gear: 'Tripod', qty: 2, self: 0, passed_at: null, kit_model_id: null }]);
	});

	it('a turn that ends: the next person is told, and the first keeps a place behind them', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 1, [], null, s);
		const one = await person('First One', 'one@example.com'), two = await person('Second Two', 'two@example.com');
		const now = Date.now(), from = new Date(now + 240 * H), to = new Date(now + 250 * H);
		const at = (h: number, hours = 24) => ({ ...ctxAt(new Date(now + h * H)), settings: { turn_hours: hours } });
		const a = await addEntry(at(0), { borrowerId: one, modelId: m, qty: 1, from, to }), b = await addEntry(at(0.01), { borrowerId: two, modelId: m, qty: 1, from, to });
		if (!a.ok || !b.ok) throw new Error();
		expect(await checkWaitlist(at(1))).toMatchObject({ freed: 1, waiting: 1 });
		expect(await checkWaitlist(at(24.9))).toMatchObject({ freed: 0, waiting: 1 });
		// With no end set, the first is held for: nobody else is ever told.
		expect(await checkWaitlist(at(100, 0))).toMatchObject({ freed: 0, waiting: 1 });
		expect(await checkWaitlist(at(25.1))).toMatchObject({ freed: 1 });
		await sendWaiting(s);
		expect(outbox.map((o) => o.to)).toEqual(['one@example.com', 'two@example.com']);
		expect(outbox[0].text).toMatch(/Get in touch with us by .+ to book it/);
		// Still first come for whoever calls: neither is told twice, and the first can still be booked.
		expect(await checkWaitlist(at(26))).toMatchObject({ freed: 0, emailed: 0 });
		expect((await row(a.id)).passed_at).not.toBeNull();
		expect((await bookEntry(at(26), a.id)).ok).toBe(true);
		await checkWaitlist(at(26.1));
		expect((await row(b.id)).status).toBe('open');
	});

	it('closes by itself when the person gets a booking for it another way, and only for enough of it', async () => {
		const m = await modelId('Lens', 'Camera', s), other = await modelId('Battery', 'Power', s);
		await addItems(m, 3, [], null, s);
		await addItems(other, 3, [], null, s);
		const ada = await person('Ada Park'), now = Date.now(), ctx = ctxAt(new Date(now));
		const from = new Date(now + 24 * H), to = new Date(now + 48 * H);
		const e = await addEntry(ctx, { borrowerId: ada, modelId: m, qty: 2, from, to });
		if (!e.ok) throw new Error();
		await createBooking({ borrowerId: ada, pickupAt: from, returnAt: to, lines: [{ target: { modelId: m }, qty: 1 }, { target: { modelId: other }, qty: 3 }], staffId: null }, s);
		await checkWaitlist(ctx);
		expect((await row(e.id)).status).toBe('free_now');
		const b = await createBooking({ borrowerId: ada, pickupAt: from, returnAt: to, lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		if (!b.ok) throw new Error();
		await checkWaitlist(ctx);
		expect(await row(e.id)).toMatchObject({ status: 'booked', booking_id: b.id });
	});

	it('joining by yourself: only what isn’t free, once for the same days, five at most, and only your own can be left', async () => {
		const m = await modelId('HD Light', 'Lights', s);
		await addItems(m, 1, [], null, s);
		const ada = await person('Ada Park', 'ada@example.com'), bo = await person('Bo Lee'), now = Date.now(), ctx = ctxAt(new Date(now));
		const from = new Date(now + 24 * H), to = new Date(now + 48 * H), key = `m${m}`;
		expect(await joinSelf(ctx, { borrowerId: ada, key, qty: 1, from, to })).toMatchObject({ ok: false, message: expect.stringContaining('free for those dates now') });
		await createBooking({ borrowerId: bo, pickupAt: from, returnAt: to, lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const r = await joinSelf(ctx, { borrowerId: ada, key, qty: 1, from, to });
		expect(r).toMatchObject({ ok: true, message: expect.stringContaining('It is free for as long from') });
		expect(r.message).not.toMatch(/Bo|Lee/);
		expect(await joinSelf(ctx, { borrowerId: ada, key, qty: 1, from, to })).toMatchObject({ ok: false, field: 'gear', message: expect.stringContaining('already waiting') });
		expect(await joinSelf(ctx, { borrowerId: ada, key: 'm999', qty: 1, from, to })).toMatchObject({ ok: false, field: 'gear' });
		expect(await joinSelf(ctx, { borrowerId: ada, key, qty: 1, from, to: null })).toMatchObject({ ok: false, field: 'to' });
		for (let i = 1; i < 5; i++) expect((await joinSelf(ctx, { borrowerId: ada, key, qty: 2, from: new Date(now + (24 + 100 * i) * H), to: new Date(now + (48 + 100 * i) * H) })).ok).toBe(true);
		expect(await joinSelf(ctx, { borrowerId: ada, key, qty: 2, from: new Date(now + 900 * H), to: new Date(now + 910 * H) })).toMatchObject({ ok: false, message: expect.stringContaining('5 things at once') });
		const mine = await liveFor(pluginDb(s), ada);
		expect(mine).toHaveLength(5);
		expect(await removeEntry(ctx, mine[0].id, bo)).toBe(false);
		expect(await removeEntry(ctx, mine[0].id, ada)).toBe(true);
		expect(await liveFor(pluginDb(s), ada)).toHaveLength(4);
	});

	it('a refused booking says what would work: later dates, gear like it, and the waitlist', async () => {
		const m = await modelId('HD Light', 'Lights', s), like = await modelId('LED Panel', 'Lights', s), far = await modelId('Boom', 'Sound', s);
		for (const x of [m, like, far]) await addItems(x, 1, [], null, s);
		const ada = await person('Ada Park'), bo = await person('Bo Lee');
		const day = startOfDay(new Date()), from = dayAt(day, 2, 10), to = dayAt(day, 3, 10);
		await createBooking({ borrowerId: bo, pickupAt: from, returnAt: dayAt(day, 5, 12), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const target = { modelId: m };
		const ask = (may: boolean) => whatElse({ borrowerId: ada, from, to, lines: [{ target, qty: 1 }], asked: { [`m_${m}`]: 1 }, may: () => may, short: [{ target }] }, s);
		const r = await ask(true);
		expect(r.instead).toHaveLength(1);
		expect(r.instead[0]).toMatchObject({ name: 'HD Light', qty: 1, most: null });
		// The same time of day, the first day it is free for as long: not sooner than Bo brings it back.
		const next = await nextFree(target, 1, from, to, ada, s);
		expect(next!.from.toISOString()).toBe(dayAt(day, 6, 10).toISOString());
		expect(next!.to.toISOString()).toBe(dayAt(day, 7, 10).toISOString());
		expect(r.instead[0].like.map((l) => l.name)).toEqual(['LED Panel']);
		expect(r.instead[0].like[0].href).toContain(`m_${like}=1`);
		expect(r.instead[0].like[0].href).not.toContain(`m_${m}=`);
		expect(r.links.map((l) => l.label)).toEqual(['Put Ada Park on the waitlist for 1 × HD Light']);
		expect(r.links[0].href).toMatch(new RegExp(`/p/waitlist\\?borrower=${ada}&gear=m${m}&qty=1&from=.+#add$`));
		expect((await ask(false)).links).toEqual([]);
		// More than there are: no dates would do.
		expect(await nextFree(target, 2, from, to, ada, s)).toBeNull();
	});

	it('other programs: put on, listed, booked, taken off, and refused in words', async () => {
		const m = await modelId('Mic', 'Sound', s);
		await addItems(m, 1, [], null, s);
		const ada = await person('Ada Park'), now = new Date();
		const from = new Date(now.getTime() + 24 * H).toISOString(), to = new Date(now.getTime() + 48 * H).toISOString();
		const call = async (op: string, o: { id?: number; body?: unknown; q?: string } = {}) => (await waitRoutes.find((r) => r.op === op)!.run({ ...ctxAt(now), terms: {} } as never, { id: o.id ?? null, query: new URLSearchParams(o.q ?? ''), body: o.body ? JSON.stringify(o.body) : '', by: 'key', may: () => true } as never)) as { status: number; json: any };
		const made = await call('joinWaitlist', { body: { borrower_id: ada, model_id: m, from, to } });
		expect(made).toMatchObject({ status: 201, json: { status: 'open', gear: 'Mic', qty: 1, joined_themselves: false, kit_model_id: null } });
		expect((await call('listWaitlist', { q: 'status=open' })).json).toMatchObject({ data: [{ id: made.json.id }], next_after: null });
		expect((await call('listWaitlist', { q: 'status=booked' })).json.data).toEqual([]);
		expect((await call('bookWaitlistEntry', { id: made.json.id })).json).toMatchObject({ status: 'booked', booking_id: expect.any(Number) });
		expect(await call('bookWaitlistEntry', { id: made.json.id })).toMatchObject({ status: 409 });
		expect(await call('leaveWaitlist', { id: 999 })).toMatchObject({ status: 404 });
		expect(await call('joinWaitlist', { body: { borrower_id: 999, model_id: m, from, to } })).toMatchObject({ status: 409, json: { error: { field: 'borrower_id' } } });
		await expect(call('joinWaitlist', { body: { borrower_id: ada, model_id: m, kit_model_id: 1, from, to } })).rejects.toThrow(/not both/);
	});

	it('random lists: never more told “first in line” than are free, and nobody waits for what is', async () => {
		let seed = 20261226;
		const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor((seed / 0x7fffffff) * n) % n; };
		const m = await modelId('Tape', 'Grip', s), km = await kits('Case', 2);
		const opts = [(await addOption(m, 'Red', null, s)).id!, (await addOption(m, 'Blue', null, s)).id!];
		for (const o of opts) await coreFor(null, s).addItems({ modelId: m, optionId: o, count: 2 });
		const who = [];
		for (let i = 0; i < 6; i++) who.push(await person(`Person ${i}`));
		const now = Date.now(), at = (h: number) => new Date(now + h * H), core = coreFor(null, s);
		const pick = () => [{ modelId: m }, { modelId: m, optionId: opts[0] }, { modelId: m, optionId: opts[1] }, { kitModelId: km }][rnd(4)] as { modelId: number; optionId?: number } | { kitModelId: number };
		const booked: number[] = [];
		let told = 0;
		for (let step = 0; step < 60; step++) {
			const from = 100 + rnd(20), len = 1 + rnd(12), ctx = { ...ctxAt(at(step)), settings: { turn_hours: 5 } };
			if (rnd(3) === 0) {
				const b = await createBooking({ borrowerId: who[rnd(6)], pickupAt: at(from), returnAt: at(from + len), lines: [{ target: pick(), qty: 1 }], staffId: null }, s);
				if (b.ok) booked.push(b.id);
			} else if (rnd(4) === 0 && booked.length) await cancelBooking(booked.splice(rnd(booked.length), 1)[0], null, s);
			else await addEntry(ctx, { borrowerId: who[rnd(6)], qty: 1 + rnd(2), from: at(from), to: at(from + len), ...pick() });
			await checkWaitlist(ctx);
			const live = await all<Entry>(sql`SELECT * FROM p_waitlist_entries WHERE status IN ('open', 'free_now')`, s), first = live.filter((e) => e.status === 'free_now' && !e.passed_at);
			told += first.length;
			for (let h = 100; h < 132; h++) {
				const a = at(h + 0.25), b = at(h + 0.5), now_ = first.filter((e) => new Date(e.from_at) < b && a < new Date(e.to_at)), sum = (l: Entry[]) => l.reduce((n, e) => n + e.qty, 0);
				expect(sum(now_.filter((e) => e.model_id))).toBeLessThanOrEqual(await core.available({ modelId: m, from: a, to: b }));
				expect(sum(now_.filter((e) => e.kit_model_id))).toBeLessThanOrEqual(await core.available({ kitModelId: km, from: a, to: b }));
				for (const o of opts) expect(sum(now_.filter((e) => e.option_id === o))).toBeLessThanOrEqual(await core.available({ modelId: m, optionId: o, from: a, to: b }));
			}
			// Somebody still waiting has a reason: something is booked, or somebody first in line has it.
			for (const e of live.filter((e) => e.status === 'open')) {
				const from_ = new Date(e.from_at), to_ = new Date(e.to_at);
				const n = await core.available(e.kit_model_id ? { kitModelId: km, from: from_, to: to_ } : { modelId: m, optionId: e.option_id, from: from_, to: to_ });
				expect(n < e.qty || first.some((f) => new Date(f.from_at) < to_ && from_ < new Date(f.to_at)) || !!e.option_id).toBe(true);
			}
		}
		expect(told).toBeGreaterThan(50);
	}, 600_000);
});
