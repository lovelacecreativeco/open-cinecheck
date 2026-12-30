// Words between staff, and from staff to many people: shift notes (src/plugins/shift-notes) and one message to everyone
// on a list (src/plugins/group-email).
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { A_MINUTE, draft, groupEmail, letGo, LISTS, peopleOn, personal, sendSome, stop, type List, type Which } from '../../src/plugins/group-email/index';
import { addNote, endsAt, MOST, shiftNotes } from '../../src/plugins/shift-notes/index';
import { freshWhere } from '../fresh-db';

let s: Store, sam: number, ben: number, boss: number;
const outbox: OutgoingEmail[] = [];
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, m) { outbox.push(m); return { ok: true, id: 'x' }; } } };
const H = 3600_000, D = 24 * H;
const staff = async (name: string, role = 'staff') => Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${`${name}@example.org`}, 'x', ${role}, ${new Date().toISOString()})`, s)).lastInsertRowid);
const person = async (name: string, group = '', email = `${name.split(' ')[0].toLowerCase()}@example.com`) => Number((await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES (${name}, ${email}, ${group}, ${new Date().toISOString()})`, s)).lastInsertRowid);
const book = async (who: number, model: number, from = new Date(), to = new Date(Date.now() + D)) => {
	const r = await createBooking({ borrowerId: who, pickupAt: from, returnAt: to, lines: [{ target: { modelId: model }, qty: 1 }], staffId: null }, s);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};
const ctx = (staffId: number | null = null, now = new Date()) => ({ db: pluginDb(s), core: coreFor(staffId, s), zone: 'UTC', now, settings: {}, staffId });
const form = (o: Record<string, string | number>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
const page = async (p: Plugin, staffId: number, role: 'admin' | 'staff' = 'staff', q = '', key = '') => (await p.pages![key].load!({ ...ctx(staffId), url: new URL(`http://x/p/${p.id}${q}`), staffRole: role, terms: {} } as never)) as { blocks: Array<Record<string, unknown>> };
const act = (p: Plugin, name: string, staffId: number, f: Record<string, string | number>, role: 'admin' | 'staff' = 'staff', key = '') => p.pages![key].actions![name]({ ...ctx(staffId), url: new URL('http://x/'), staffRole: role, terms: {}, form: form(f) } as never) as Promise<{ ok: boolean; message: string; redirect?: string; errors?: Record<string, string> }>;
const route = (p: Plugin, op: string) => p.apiRoutes!.find((r) => r.op === op)!;
const api = (p: Plugin, op: string, staffId: number | null, o: { id?: number; body?: unknown } = {}) => Promise.resolve(route(p, op).run({ ...ctx(staffId), origin: 'http://x' } as never, { id: o.id ?? null, query: new URLSearchParams(), body: JSON.stringify(o.body ?? {}), may: () => true, by: {} })) as Promise<{ status: number; json: Record<string, unknown> }>;

beforeEach(async () => {
	s = await openStore(await freshWhere('staff-words'));
	useStore(s);
	outbox.length = 0;
	setPluginSource(() => [shiftNotes, groupEmail, mailer]);
	for (const p of ['shift-notes', 'group-email', 'mailer']) await setEnabled(p, true, null, s);
	await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>'), ('name', 'Harbor Camera')`, s);
	[sam, ben, boss] = [await staff('Sam'), await staff('Ben'), await staff('Pat', 'admin')];
});

describe('shift notes', () => {
	const waiting = async (id: number, now = new Date()) => ((await shiftNotes.hooks!.waiting!({ ...ctx(id, now), staffRole: 'staff' })) ?? { count: 0 }).count;

	it('ends at midnight in the program’s zone, however long it was asked for', () => {
		const late = new Date('2026-12-26T04:30:00Z'); // 8:30 in the evening on the 25th in Los Angeles
		expect(endsAt('today', late, 'America/Los_Angeles')).toBe('2026-12-26T08:00:00.000Z');
		expect(endsAt('tomorrow', late, 'America/Los_Angeles')).toBe('2026-12-27T08:00:00.000Z');
		expect(endsAt('week', late, 'America/Los_Angeles')).toBe('2027-01-02T08:00:00.000Z');
		expect(endsAt('done', late, 'America/Los_Angeles')).toBeNull();
	});
	it('counts for whoever hasn’t read it, never its writer; a thing to do counts for everyone until it is done', async () => {
		const a = await addNote(ctx(sam), { body: 'Door sticks', until: 'today', bookingId: null }), b = await addNote(ctx(sam), { body: 'Call Ada', until: 'done', bookingId: null });
		if (!a.ok || !b.ok) throw new Error('not added');
		expect([await waiting(sam), await waiting(ben)]).toEqual([1, 2]);
		expect(await act(shiftNotes, 'read', ben, { id: a.id })).toMatchObject({ ok: true });
		await act(shiftNotes, 'read', ben, { id: a.id }); // twice is once
		expect(await waiting(ben)).toBe(1);
		expect(await act(shiftNotes, 'done', ben, { id: b.id })).toMatchObject({ ok: true });
		expect([await waiting(sam), await waiting(ben), await waiting(boss)]).toEqual([0, 0, 1]);
		// The day over, it is nobody's.
		expect(await waiting(boss, new Date(Date.now() + 2 * D))).toBe(0);
		expect(await act(shiftNotes, 'done', ben, { id: b.id })).toMatchObject({ ok: false });
		expect((await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE action LIKE 'shift%' ORDER BY id`, s)).map((x) => x.action)).toEqual(['shift_note_added', 'shift_note_added', 'shift_note_done']);
	});
	it('only its writer or an administrator takes a note down early, on the page and through the API', async () => {
		const a = await addNote(ctx(sam), { body: 'Door sticks', until: 'week', bookingId: null });
		if (!a.ok) throw new Error();
		expect(await act(shiftNotes, 'done', ben, { id: a.id })).toMatchObject({ ok: false, message: expect.stringMatching(/Only whoever wrote it/) });
		expect((await api(shiftNotes, 'finishShiftNote', ben, { id: a.id })).status).toBe(409);
		expect((await api(shiftNotes, 'finishShiftNote', boss, { id: a.id })).status).toBe(200);
		expect((await api(shiftNotes, 'finishShiftNote', boss, { id: a.id })).status).toBe(409);
		expect((await api(shiftNotes, 'finishShiftNote', boss, { id: 999 })).status).toBe(404);
	});
	it('one about a booking is said on its page while it is up; a booking that isn’t there is refused', async () => {
		const m = await modelId('Tripod', '', s);
		await addItems(m, 1, [], null, s);
		const b = await book(await person('Ada Park'), m);
		expect(await act(shiftNotes, 'add', sam, { text: 'Bringing a check', until: 'done', booking: `#${b}` })).toMatchObject({ ok: true });
		const e = { bookingId: b, borrowerId: 1, status: 'reserved' } as never;
		expect(await shiftNotes.hooks!.bookingNotices!(ctx(ben), e)).toMatchObject([{ title: 'Shift note from Sam', text: 'Bringing a check' }]);
		await act(shiftNotes, 'done', ben, { id: 1 });
		expect(await shiftNotes.hooks!.bookingNotices!(ctx(ben), e)).toEqual([]);
		for (const [booking, text, field] of [['99', 'x', 'booking'], ['x', 'x', 'booking'], ['', '', 'text']] as const) expect((await act(shiftNotes, 'add', sam, { text, until: 'today', booking })).errors, `${booking}|${text}`).toHaveProperty(field);
	});
	it('no more than fifty at once; ended ones go after ninety days', async () => {
		for (let i = 0; i < MOST; i++) expect((await addNote(ctx(sam), { body: `n${i}`, until: 'today', bookingId: null })).ok).toBe(true);
		expect((await addNote(ctx(sam), { body: 'one more', until: 'today', bookingId: null })).ok).toBe(false);
		await shiftNotes.hooks!.tick!(ctx(null, new Date(Date.now() + 80 * D)));
		expect((await all(sql`SELECT 1 FROM p_shift_notes_notes`, s)).length).toBe(MOST);
		await shiftNotes.hooks!.tick!(ctx(null, new Date(Date.now() + 100 * D)));
		expect((await all(sql`SELECT 1 FROM p_shift_notes_notes`, s)).length).toBe(0);
	});
	it('through the API: added, listed, read by a person, never by a key', async () => {
		const made = await api(shiftNotes, 'addShiftNote', null, { body: { text: 'From the van', until: 'tomorrow' } });
		expect(made).toMatchObject({ status: 201, json: { text: 'From the van', by: '', read_by: [] } });
		expect((await api(shiftNotes, 'readShiftNote', null, { id: Number(made.json.id) })).status).toBe(409);
		expect(await api(shiftNotes, 'readShiftNote', ben, { id: Number(made.json.id) })).toMatchObject({ status: 200, json: { read_by: ['Ben'] } });
		expect((await api(shiftNotes, 'listShiftNotes', null)).json).toMatchObject({ data: [{ text: 'From the van' }] });
		await expect(api(shiftNotes, 'addShiftNote', null, { body: { text: 'x', until: 'never' } })).rejects.toThrow(/until/);
	});
});

describe('one message to a group', () => {
	const names = async (w: Which, now = new Date()) => (await peopleOn({ ...ctx(null, now) }, w)).map((p) => p.name);
	async function world() {
		const cam = await modelId('Camera', '', s), tri = await modelId('Tripod', '', s);
		const items = await addItems(cam, 6, [], null, s);
		await addItems(tri, 3, [], null, s);
		const ada = await person('Ada Park', 'Video 1'), cal = await person('Cal Diaz', 'Video 1', ''), dee = await person('Dee Osei', 'Video 2');
		await person('Eve Stone', 'Video 1', 'ADA@example.com');
		const out = await book(ada, cam, new Date(), new Date(Date.now() + 2 * H));
		await scanOut(out, (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${items[0]}`, s))!.code, null, new Date(), s);
		await book(dee, tri, new Date(Date.now() + 2 * D), new Date(Date.now() + 3 * D));
		await book(cal, cam, new Date(Date.now() + 2 * D), new Date(Date.now() + 3 * D));
		return { cam, tri, ada, cal, dee };
	}
	const day = (n: number) => new Date(Date.now() + n * D).toISOString().slice(0, 10);

	it('each list is who the records say', async () => {
		const w = await world(), later = new Date(Date.now() + 5 * H);
		expect(await names({ list: 'out' })).toEqual(['Ada Park']);
		expect(await names({ list: 'late' })).toEqual([]);
		expect(await names({ list: 'late' }, later)).toEqual(['Ada Park']);
		expect(await names({ list: 'pickup', day: day(2) })).toEqual(['Cal Diaz', 'Dee Osei']);
		expect(await names({ list: 'pickup', day: day(3) })).toEqual([]);
		expect(await names({ list: 'back', day: new Date(Date.now() + 2 * H).toISOString().slice(0, 10) })).toEqual(['Ada Park']);
		expect(await names({ list: 'group', group: 'Video 1' })).toEqual(['Ada Park', 'Cal Diaz', 'Eve Stone']);
		expect(await names({ list: 'model', model: w.cam })).toEqual(['Ada Park', 'Cal Diaz']);
		expect(await names({ list: 'recent' })).toEqual(['Ada Park', 'Cal Diaz', 'Dee Osei']);
	});
	it('goes to the people it was shown with, once each, one address one copy, by name', async () => {
		await world();
		const d = await draft(ctx(sam), { list: 'group', group: 'Video 1' }, { subject: 'For {name}', message: 'Hello {name}, the room is closed.' });
		if (!d.ok) throw new Error(d.message);
		await person('Fay New', 'Video 1'); // joins after the look: not on it
		await sendSome(ctx());
		await sendWaiting(s);
		expect(outbox).toEqual([]); // a draft goes to nobody
		expect(await letGo(ctx(sam), d.id)).toMatchObject({ ok: true, message: 'On its way to 1 person.' });
		expect(await letGo(ctx(sam), d.id)).toMatchObject({ ok: false });
		await sendSome(ctx());
		await sendSome(ctx());
		await sendWaiting(s);
		expect(outbox.map((m) => [m.to, m.subject])).toEqual([['ada@example.com', 'For Ada Park']]);
		expect(outbox[0].text).toContain('Hello Ada Park, the room is closed.');
		expect(await get(sql`SELECT status FROM p_group_email_messages WHERE id = ${d.id}`, s)).toMatchObject({ status: 'sent' });
	});
	it('a few a minute, and the rest can be stopped', async () => {
		for (let i = 0; i < A_MINUTE + 12; i++) await person(`P${i} X`, 'Big', `p${i}@example.com`);
		const d = await draft(ctx(sam), { list: 'group', group: 'Big' }, { subject: 'Hi', message: 'Hello' });
		if (!d.ok) throw new Error();
		await letGo(ctx(sam), d.id);
		expect(await sendSome(ctx())).toBe(A_MINUTE);
		expect(await stop(ctx(sam), d.id)).toMatchObject({ ok: true, message: 'Stopped. 12 people don’t get it.' });
		expect(await sendSome(ctx())).toBe(0);
		expect(await stop(ctx(sam), d.id)).toMatchObject({ ok: false });
	});
	it('switched off in Automatic emails, nothing goes; it carries on when it is back', async () => {
		await world();
		const d = await draft(ctx(sam), { list: 'out' }, { subject: 'Hi', message: 'Hello' });
		if (!d.ok) throw new Error();
		await coreFor(null, s).changeAutoEmail('group-email.message', { on: false });
		expect(await letGo(ctx(sam), d.id)).toMatchObject({ ok: false, message: expect.stringMatching(/switched off/) });
		await coreFor(null, s).changeAutoEmail('group-email.message', { on: true });
		await letGo(ctx(sam), d.id);
		await coreFor(null, s).changeAutoEmail('group-email.message', { on: false });
		await sendSome(ctx());
		expect(await get(sql`SELECT state FROM p_group_email_people`, s)).toMatchObject({ state: 'waiting' });
		await coreFor(null, s).changeAutoEmail('group-email.message', { on: true });
		await sendSome(ctx());
		await sendWaiting(s);
		expect(outbox).toHaveLength(1);
	});
	it('a workflow may take each one over, and then no email goes', async () => {
		await world();
		const took: string[] = [];
		setPluginSource(() => [shiftNotes, groupEmail, mailer, { id: 'flow', name: 'Flow', description: 'x', version: 1, migrations: [], hooks: { autoEmail(_c, e) { took.push(`${e.id} ${e.to[0]}`); return 'taken'; } } } as Plugin]);
		await setEnabled('flow', true, null, s);
		const d = await draft(ctx(sam), { list: 'out' }, { subject: 'Hi', message: 'Hello' });
		if (!d.ok) throw new Error();
		await letGo(ctx(sam), d.id);
		await sendSome(ctx());
		await sendWaiting(s);
		expect([took, outbox.length]).toEqual([['group-email.message ada@example.com'], 0]);
	});
	it('refuses what can’t be sent, at the box it is about, and keeps nothing', async () => {
		await world();
		const bad: Array<[Which, { subject: string; message: string }, string]> = [
			[{ list: 'pickup' }, { subject: 'a', message: 'b' }, 'day'], [{ list: 'pickup', day: '2026-02-31' }, { subject: 'a', message: 'b' }, 'day'], [{ list: 'group' }, { subject: 'a', message: 'b' }, 'group'], [{ list: 'model', model: 999 }, { subject: 'a', message: 'b' }, 'model'],
			[{ list: 'out' }, { subject: '', message: 'b' }, 'subject'], [{ list: 'out' }, { subject: 'a\nBcc: x', message: 'b' }, 'subject'], [{ list: 'out' }, { subject: 'a', message: '' }, 'message'], [{ list: 'late' }, { subject: 'a', message: 'b' }, 'list']
		];
		for (const [w, t, field] of bad) expect(await draft(ctx(sam), w, t), JSON.stringify(w)).toMatchObject({ ok: false, field });
		expect(await all(sql`SELECT 1 FROM p_group_email_messages`, s)).toEqual([]);
		const d = await draft(ctx(sam), { list: 'out' }, { subject: 'a', message: 'b' });
		expect(await letGo(ctx(sam, new Date(Date.now() + 2 * H)), d.ok ? d.id : 0)).toMatchObject({ ok: false, message: expect.stringMatching(/over an hour ago/) });
	});
	it('a name with $& in it is written as it is', () => expect(personal('Hi {name}, {NAME}', 'A$&B')).toBe('Hi A$&B, A$&B'));
	it('the page shows who gets it, and the API the same count', async () => {
		await world();
		const r = await act(groupEmail, 'look', sam, { list: 'group', group: 'Video 1', subject: 'Closed', message: 'Friday {name}' });
		const id = Number(/id=(\d+)/.exec(r.redirect ?? '')![1]), p = JSON.stringify(await page(groupEmail, sam, 'staff', `/message?id=${id}`, 'message'));
		for (const x of ['Goes to 1 person', '1 on the list has no email address', 'Friday Ada Park', 'Same address as someone above', 'Send it to 1 person']) expect(p).toContain(x);
		const a = await api(groupEmail, 'draftGroupEmail', null, { body: { list: 'group', group: 'Video 1', subject: 'Closed', message: 'x' } });
		expect(a).toMatchObject({ status: 201, json: { status: 'draft', waiting: 1, no_address: 1, list: 'Is in Video 1' } });
		expect(await api(groupEmail, 'sendGroupEmail', null, { id: Number(a.json.id) })).toMatchObject({ status: 200, json: { status: 'sending' } });
		expect((await api(groupEmail, 'sendGroupEmail', null, { id: Number(a.json.id) })).status).toBe(409);
		expect((await api(groupEmail, 'stopGroupEmail', null, { id: 999 })).status).toBe(404);
		expect((await api(groupEmail, 'draftGroupEmail', null, { body: { list: 'model', subject: 'a', message: 'b' } })).json).toMatchObject({ error: { field: 'model_id' } });
		expect(Object.keys(LISTS) as List[]).toHaveLength(7);
	});
});
