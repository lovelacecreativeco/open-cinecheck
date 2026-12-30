// What is owed for lost and damaged gear (src/plugins/incidents/owed.ts): one debt an incident, paid in parts, settled in
// words, never asked for twice, and what happens when the gear turns up after all.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, scanNotes, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { setServiceStatus } from '../../src/lib/server/service-status';
import { chargeTicket, getIncident, incidents, openIncident, openTicket, setIncidentStatus } from '../../src/plugins/incidents/index';
import { giveBack, owe, owedById, owedOn, pay, receipt, remind, reopen, settle, standsInTheWay, suggested } from '../../src/plugins/incidents/owed';
import { pricing } from '../../src/plugins/pricing/index';
import { maintenance } from '../../src/plugins/maintenance/index';
import { freshWhere } from '../fresh-db';

let s: Store, me: number, ada: number, camera: number, item: number;
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = {
	id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [],
	email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: 'x' }; } }
};
const H = 3600_000, NOW = new Date();
const ctx = (now = NOW, settings: Record<string, unknown> = {}) => ({ db: pluginDb(s), core: coreFor(me, s), zone: 'UTC', now, settings, staffId: me }) as never;
const day = (n: number) => new Date(NOW.getTime() + n * 24 * H).toISOString().slice(0, 10);
const form = (o: Record<string, string | number>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const pageCtx = (role: 'admin' | 'staff', q = '') => ({ ...(ctx() as object), url: new URL(`http://x/p/incidents${q}`), staffRole: role, terms: {} });
const act = (name: string, f: Record<string, string | number>, role: 'admin' | 'staff' = 'admin', key = 'incident') =>
	incidents.pages![key].actions![name]({ ...pageCtx(role), form: form(f) } as never) as Promise<{ ok: boolean; message: string; redirect?: string; errors?: Record<string, string> }>;
const words = async (key: string, q = '', role: 'admin' | 'staff' = 'admin') => JSON.stringify(await incidents.pages![key].load!(pageCtx(role, q) as never));
const api = async (op: string, o: { id?: number; body?: unknown; q?: string } = {}) =>
	(await incidents.apiRoutes!.find((r) => r.op === op)!.run(
		{ ...(ctx() as object), origin: 'http://x' } as never,
		{ id: o.id ?? null, query: new URLSearchParams(o.q ?? ''), body: JSON.stringify(o.body ?? {}), may: () => true, by: {} } as never
	)) as { status: number; json: Record<string, never> };
const statusOf = async () => (await get<{ status: string }>(sql`SELECT status FROM items WHERE id = ${item}`, s))!.status;
const codeOf = async () => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
const book = async () => {
	const r = await createBooking({ borrowerId: ada, pickupAt: new Date(Date.now() - H), returnAt: new Date(Date.now() + 24 * H), lines: [{ target: { modelId: camera }, qty: 1 }], staffId: me }, s);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};
const lose = async (bookingId: number | null = null) => {
	const r = await openIncident(ctx(), { target: { itemId: item }, kind: 'loss', summary: 'Left on a train', source: 'staff', bookingId, force: true });
	if (!r.ok) throw new Error(r.message);
	return r.id;
};
const debt = async (cents = 10_000, dueOn: string | null = null) => {
	const i = await lose(), r = await owe(ctx(), i, { borrowerId: ada, amountCents: cents, dueOn, note: '' });
	if (!r.ok) throw new Error(r.message);
	return { incident: i, id: r.id! };
};

beforeEach(async () => {
	s = await openStore(await freshWhere('incident-owed'));
	useStore(s);
	outbox.length = 0;
	setPluginSource(() => [incidents, pricing, maintenance, mailer]);
	for (const p of ['incidents', 'mailer']) await setEnabled(p, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
	me = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', ${NOW.toISOString()})`, s)).lastInsertRowid);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${NOW.toISOString()})`, s)).lastInsertRowid);
	camera = await modelId('Camera', 'Camera', s);
	[item] = await addItems(camera, 1, [], null, s);
});

describe('what damage does to a booking’s result', () => {
	const earns = async (b: number) => (await coreFor(me, s).bookingResults!([b]))[0];
	it('counts a repair once: the estimate, then what it cost, and says when nobody wrote that down', async () => {
		const b = await book(), i = await lose(b), before = await openTicket(ctx(), i, (k) => (k === 'estimate' ? '40' : k === 'repairer' ? 'in_house' : ''));
		expect(before).toMatchObject({ ok: true });
		const costs = async () => (await earns(b)).costs.map((c) => [c.cents, c.stage, c.missing]);
		expect(await costs()).toEqual([[4000, 'planned', false]]);
		await run(sql`UPDATE p_incidents_tickets SET actual_cents = 5500, status = 'done' WHERE id = ${before.id!}`, s);
		expect(await costs()).toEqual([[5500, 'final', false]]);
		await run(sql`UPDATE p_incidents_tickets SET actual_cents = NULL WHERE id = ${before.id!}`, s);
		expect(await costs()).toEqual([[0, 'agreed', true]]);
		await run(sql`UPDATE p_incidents_tickets SET status = 'cancelled' WHERE id = ${before.id!}`, s);
		expect(await costs()).toEqual([]);
	});
	it('counts what is owed as agreed, and only what came in once it is settled another way', async () => {
		const b = await book(), i = await lose(b), d = await owe(ctx(), i, { borrowerId: ada, amountCents: 10_000, dueOn: null, note: '' });
		expect(d).toMatchObject({ ok: true });
		const comes = async () => (await earns(b)).income.map((c) => [c.cents, c.stage]);
		expect(await comes()).toEqual([[10000, 'agreed']]);
		expect(await pay(ctx(), d.ok ? d.id! : 0, { cents: 2500, how: 'cash' })).toMatchObject({ ok: true });
		expect(await settle(ctx(), d.ok ? d.id! : 0, 'waived', 'Old lens')).toMatchObject({ ok: true });
		expect(await comes()).toEqual([[2500, 'final']]);
	});
});

describe('lost gear is lost', () => {
	it('is marked lost, not in maintenance, and is back in service when it turns up', async () => {
		const i = await lose();
		expect(await statusOf()).toBe('lost');
		expect(await setIncidentStatus(ctx(), i, 'resolved')).toMatchObject({ ok: true });
		expect(await statusOf()).toBe('in_service');
	});
	it('stays lost when a repair of it is closed: that found nothing', async () => {
		const d = await openIncident(ctx(), { target: { itemId: item }, kind: 'damage', summary: 'Cracked', source: 'staff' });
		if (!d.ok) throw new Error();
		await setServiceStatus({ itemId: item, to: 'lost', force: true }, me, s);
		expect(await setIncidentStatus(ctx(), d.id, 'resolved')).toMatchObject({ ok: true, message: expect.stringMatching(/stays that way/) });
		expect(await statusOf()).toBe('lost');
	});
	it('reported lost while it is out and then checked in: it is back, not lost at that moment, and the debt is said at the scan', async () => {
		const b = await book();
		expect((await scanOut(b, await codeOf(), me, new Date(), s)).ok).toBe(true);
		const i = await lose(b);
		expect(await owe(ctx(), i, { borrowerId: ada, amountCents: 5000, dueOn: null, note: '' })).toMatchObject({ ok: true });
		expect((await scanIn(await codeOf(), me, {}, s)).ok).toBe(true);
		expect(await getIncident(pluginDb(s), i)).toMatchObject({ status: 'resolved' });
		expect(await statusOf()).toBe('in_service');
		const notes = await scanNotes({ way: 'in', bookingId: b, itemIds: [item], kitId: null }, s);
		expect(notes.join()).toMatch(new RegExp(`Ada Park owes for it.*#${i}`));
	});
	it('lists gear marked lost anywhere that nobody has written about, and opens its incident', async () => {
		await setServiceStatus({ itemId: item, to: 'lost', force: true }, me, s);
		expect(await words('owed')).toContain('Lost, and nothing is written down about it');
		const r = await act('lost', { item, booking: '' }, 'staff', 'owed');
		expect(r).toMatchObject({ ok: true, redirect: expect.stringMatching(/#owed$/) });
		expect(await words('owed')).not.toContain('Lost, and nothing is written down');
	});
});

describe('one debt an incident', () => {
	it('starts with what the gear is worth, or what its repair costs, and keeps what a person typed', async () => {
		const i = await lose();
		expect(await suggested(pluginDb(s), i)).toBeNull();
		const made = (await get<{ created_at: string }>(sql`SELECT created_at FROM models WHERE id = ${camera}`, s))!.created_at;
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('core', 'value', 'model', ${camera}, ${made}, '250000')`, s);
		expect(await suggested(pluginDb(s), i)).toBe(250_000);
		await openTicket(ctx(), i, (k) => ({ repairer: 'in_house', estimate: '80' })[k] ?? '');
		expect(await suggested(pluginDb(s), i)).toBe(8000);
		await act('owe', { id: i, borrower: ada, amount: '99.50', due: '', note: '' });
		await run(sql`UPDATE record_fields SET value = '999900'`, s);
		expect(await owedOn(pluginDb(s), i)).toMatchObject({ amount_cents: 9950, borrower_id: ada });
	});
	it('is changed, not added to, when it is written down again', async () => {
		const { incident, id } = await debt();
		expect(await owe(ctx(), incident, { borrowerId: ada, amountCents: 20_000, dueOn: day(5), note: 'Lens too' })).toMatchObject({ ok: true, id });
		expect(await all(sql`SELECT id FROM p_incidents_owed`, s)).toHaveLength(1);
	});
	it('is never on an invoice as well: whichever came first is the one', async () => {
		await setEnabled('pricing', true, null, s);
		const b = await book();
		expect((await scanOut(b, await codeOf(), me, new Date(), s)).ok).toBe(true);
		const i = await lose(b), t = await openTicket(ctx(), i, (k) => ({ repairer: 'in_house', estimate: '80' })[k] ?? '');
		expect(await owe(ctx(), i, { borrowerId: ada, amountCents: 8000, dueOn: null, note: '' })).toMatchObject({ ok: true });
		expect(await chargeTicket(ctx(), t.id!, '80')).toMatchObject({ ok: false, message: expect.stringMatching(/written down on the incident already/) });
		await run(sql`DELETE FROM p_incidents_owed`, s);
		expect(await chargeTicket(ctx(), t.id!, '80')).toMatchObject({ ok: true });
		expect(await owe(ctx(), i, { borrowerId: ada, amountCents: 8000, dueOn: null, note: '' })).toMatchObject({ ok: false, message: expect.stringMatching(/Invoice \d+ charges for it already/) });
		expect(await words('incident', `?id=${i}`)).toContain('It is on an invoice already');
	});
	it('refuses what can’t be right, at the box it is about', async () => {
		const i = await lose();
		for (const [f, where] of [
			[{ borrower: '', amount: '5' }, 'borrower'], [{ borrower: ada, amount: '' }, 'amount'], [{ borrower: ada, amount: '-5' }, 'amount'],
			[{ borrower: ada, amount: '5', due: '2026-99-99' }, 'due']
		] as const)
			expect((await act('owe', { id: i, ...f })).errors).toHaveProperty(where);
		expect(await owedOn(pluginDb(s), i)).toBeUndefined();
	});
});

describe('paying and settling', () => {
	it('takes parts, never more than is owed, and the last part settles it', async () => {
		const { id } = await debt(10_000);
		expect(await pay(ctx(), id, { cents: 4000, how: 'cash' })).toMatchObject({ ok: true, message: expect.stringMatching(/\$60\.00 is still owed/) });
		expect(await pay(ctx(), id, { cents: 6001, how: 'cash' })).toMatchObject({ ok: false, message: expect.stringMatching(/Only \$60\.00/) });
		expect(await pay(ctx(), id, { cents: 6000, how: 'card' })).toMatchObject({ ok: true, message: expect.stringMatching(/Nothing more is owed/) });
		expect(await owedById(pluginDb(s), id)).toMatchObject({ settled: 'paid', paid_cents: 10_000 });
		expect(await pay(ctx(), id, { cents: 1, how: 'cash' })).toMatchObject({ ok: false });
	});
	it('lets it go only with a reason, and only by an administrator', async () => {
		const { id } = await debt();
		expect(await act('settle', { owed: id, end: 'waived', reason: 'Fell off the truck, ours' }, 'staff')).toMatchObject({ ok: false, message: expect.stringMatching(/Only an administrator/) });
		expect((await act('settle', { owed: id, end: 'waived', reason: '' })).errors).toHaveProperty('reason');
		expect(await act('settle', { owed: id, end: 'waived', reason: 'Our own fault' })).toMatchObject({ ok: true });
		expect(await owedById(pluginDb(s), id)).toMatchObject({ settled: 'waived', reason: 'Our own fault', settled_by: me });
		expect(await reopen(ctx(), id)).toMatchObject({ ok: true });
		expect(await owedById(pluginDb(s), id)).toMatchObject({ settled: null, reason: '' });
	});
	it('says so when it turns up after it was paid for, until the money is decided', async () => {
		const { incident, id } = await debt(3000);
		await pay(ctx(), id, { cents: 3000, how: 'cash' });
		await setIncidentStatus(ctx(), incident, 'resolved');
		expect(await words('owed')).toContain('It turned up: decide about the money');
		expect(await words('incident', `?id=${incident}`)).toContain('It is back, and it was paid for');
		expect(await giveBack(ctx(), id, { cents: 3001, how: 'cash', why: 'turned_up' })).toMatchObject({ ok: false });
		expect(await giveBack(ctx(), id, { cents: 3000, how: 'cash', why: 'turned_up' })).toMatchObject({ ok: true });
		expect(await owedById(pluginDb(s), id)).toMatchObject({ settled: 'turned_up', paid_cents: 0 });
		expect(await words('owed')).not.toContain('decide about the money');
	});
	it('adds up whatever is done to it, in any order', async () => {
		const { id } = await debt(1000);
		let seed = 7;
		const n = (k: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % k;
		for (let step = 0; step < 120; step++) {
			const before = (await owedById(pluginDb(s), id))!, k = n(5), cents = 1 + n(700);
			const r = k < 2
				? await pay(ctx(), id, { cents, how: 'cash' })
				: k === 2 ? await giveBack(ctx(), id, { cents, how: 'cash', why: n(2) ? 'mistake' : 'turned_up' }) : k === 3 ? await settle(ctx(), id, 'waived', 'because') : await reopen(ctx(), id);
			const o = (await owedById(pluginDb(s), id))!, moves = Number((await get<{ n: number }>(sql`SELECT coalesce(sum(cents), 0) AS n FROM p_incidents_owed_moves`, s))!.n);
			expect(o.paid_cents).toBe(moves);
			expect(o.paid_cents).toBeGreaterThanOrEqual(0);
			expect(o.paid_cents).toBeLessThanOrEqual(1000);
			if (o.settled === 'paid') expect(o.paid_cents).toBe(1000);
			if (o.paid_cents === 1000) expect(o.settled).toBe('paid');
			if (!r.ok) expect(o).toEqual(before);
		}
	});
	it('prints a receipt that says the same a year later', async () => {
		const { id } = await debt(10_000), texts: string[] = [];
		const c = { ...(ctx() as object), core: { ...coreFor(me, s), document: async (d: unknown) => { texts.push(JSON.stringify(d)); return { ok: true, pdf: new Uint8Array() }; } } } as never;
		const p = await pay(ctx(), id, { cents: 4000, how: 'cash' });
		await receipt(c, p.ok ? p.id! : 0);
		await pay(ctx(), id, { cents: 6000, how: 'cash' });
		await receipt(c, p.ok ? p.id! : 0);
		expect(texts[0]).toBe(texts[1]);
		expect(texts[0]).toContain('$60.00');
		expect(await receipt(ctx(), 999)).toHaveProperty('missing');
	});
	it('keeps every amount, name and reason out of the audit log', async () => {
		const { id } = await debt(43_210);
		await pay(ctx(), id, { cents: 43_209, how: 'cash' });
		await settle(ctx(), id, 'waived', 'Ada was kind');
		for (const l of await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE entity = 'incident'`, s)) expect(l.data).not.toMatch(/4321|432\.|Ada|kind to/);
	});
});

describe('emails, and booking while it is late', () => {
	const on = async (k: string) => { await coreFor(me, s).changeAutoEmail(`incidents.${k}`, { on: true }); };
	it('sends nothing until each is switched on, and the event is there either way', async () => {
		const { id } = await debt();
		await pay(ctx(), id, { cents: 100, how: 'cash' });
		await sendWaiting(s, new Date());
		expect(outbox).toHaveLength(0);
		expect((await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE entity = 'incident'`, s)).map((l) => l.action)).toEqual(expect.arrayContaining(['owed_added', 'owed_paid']));
		await on('owed_receipt');
		await pay(ctx(), id, { cents: 200, how: 'cash' });
		await sendWaiting(s, new Date());
		expect(outbox).toHaveLength(1);
		expect(outbox[0].subject).toMatch(/^Your receipt: \$2\.00 for Camera/);
		expect(outbox[0].attachments?.[0].filename).toMatch(/^receipt-L\d+-\d+\.pdf$/);
	});
	it('reminds before the day and once after it, never twice', async () => {
		await on('owed_due');
		await debt(1000, day(2));
		await remind(ctx());
		await sendWaiting(s, new Date());
		expect(outbox).toHaveLength(0); // written down today: they know
		for (const n of [1, 1, 2, 3, 3, 4]) { const t = new Date(NOW.getTime() + n * 24 * H); await remind(ctx(t)); await sendWaiting(s, t); }
		expect(outbox).toHaveLength(2);
	});
	it('stands in the way of a booking only when the setting says so, only when late, and says no amount', async () => {
		await debt(1000, day(-1));
		expect(await standsInTheWay(ctx(), ada)).toBeNull();
		const why = await standsInTheWay(ctx(NOW, { owed_blocks: true }), ada);
		expect(why).toMatch(/has to be settled first/);
		expect(why).not.toMatch(/\$|10/);
		await run(sql`UPDATE p_incidents_owed SET due_on = ${day(0)}`, s);
		expect(await standsInTheWay(ctx(NOW, { owed_blocks: true }), ada)).toBeNull();
	});
});

describe('over the API', () => {
	it('does what the page does, by the same rules', async () => {
		const i = await lose();
		expect(await api('oweForIncident', { id: 999, body: { borrower_id: ada, amount_cents: 5 } })).toMatchObject({ status: 404 });
		expect(await api('oweForIncident', { id: i, body: { borrower_id: 999, amount_cents: 5 } })).toMatchObject({ status: 422, json: { error: { field: 'borrower_id' } } });
		const r = await api('oweForIncident', { id: i, body: { borrower_id: ada, amount_cents: 5000 } }), id = Number(r.json.id);
		expect(r).toMatchObject({ status: 200, json: { left_cents: 5000, settled: null } });
		expect(await api('payOwed', { id, body: { cents: 9000 } })).toMatchObject({ status: 422, json: { error: { field: 'cents' } } });
		expect(await api('payOwed', { id, body: { cents: 5000 } })).toMatchObject({ status: 200, json: { left_cents: 0, settled: 'paid' } });
		expect(await api('payOwed', { id, body: { cents: 1 } })).toMatchObject({ status: 409 });
		expect(await api('giveBackOwed', { id, body: { cents: 5000, why: 'mistake' } })).toMatchObject({ status: 200, json: { left_cents: 5000, settled: null } });
		expect(await api('settleOwed', { id, body: { how: 'waived' } })).toMatchObject({ status: 422, json: { error: { field: 'reason' } } });
		expect(await api('settleOwed', { id, body: { how: 'replaced', reason: 'Same model, new' } })).toMatchObject({ status: 200 });
		expect(await api('reopenOwed', { id })).toMatchObject({ status: 200, json: { settled: null } });
		expect((await api('listOwed', { q: 'status=owed' })).json.data).toHaveLength(1);
		expect((await api('listOwed', { q: 'status=settled' })).json.data).toHaveLength(0);
		expect(await api('settleOwed', { id: 999, body: { how: 'waived' } })).toMatchObject({ status: 404 });
	});
});
