// The workflows' hardest promises, each with a case planted to break it: something that reaches another system is never
// done twice, trying one changes nothing at all, a right that was taken away counts at once, and what a workflow says
// about itself never starts it again.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import { coreFor } from '../../src/lib/server/plugin-core';
import { aboutLinks, pluginDb, recordPages, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { sendDue } from '../../src/plugins/notify/index';
import { advance, HOUR_MAX, onEmail, retry, runRow, settle, stepRows, tick, type Hands, type RunRow } from '../../src/plugins/workflows/engine';
import type { Flow, Step } from '../../src/plugins/workflows/flow';
import { byHand, fromWeb } from '../../src/plugins/workflows/starts';
import { change, create, defsNow, flowRow, newSecret, pause, publish, resume, undo } from '../../src/plugins/workflows/store';
import * as store from '../../src/plugins/workflows/store';
import { byKind } from '../../src/plugins/workflows/steps';
import { readerName } from '../../src/plugins/workflows/offers';
import { sampleFor, tryOut } from '../../src/plugins/workflows/tryout';
import { allTables, freshWhere } from '../fresh-db';

let s: Store, admin: number, helper: number, role: number, ada: number, model: number, now: Date;
const HOUR = 3_600_000;
type Core = ReturnType<typeof coreFor>;
const ctx = (staffId: number | null = admin) => ({ db: pluginDb(s), core: coreFor(staffId, s), now, zone: 'America/New_York', staffId, settings: {} });
const hands = (more: Hands = {}): Hands => ({ clock: () => now, ...more });
const go = (id: number, more?: Hands, core?: Core) => advance({ ...ctx(null), ...(core ? { core } : {}) }, id, hands(more));
const st = (id: string, kind: string, set: Record<string, string> = {}, arms?: Step['arms']): Step => ({ id, kind, set, ...(arms ? { arms } : {}) });
/** For a run another system started: it goes on by itself as well, and whichever comes first does it. Waits for its end. */
const ended = async (id: number) => {
	await go(id);
	await vi.waitFor(async () => expect((await runRow(pluginDb(s), id))!.status).not.toMatch(/queued|running/), { timeout: 20_000 });
};
const note = (id: string, text = 'Hello') => st(id, 'op:addShiftNote', { text });
const notes = async () => (await all<{ body: string }>(sql`SELECT body FROM p_shift_notes_notes ORDER BY id`, s)).map((x) => x.body);
const steps = async (id: number) => (await stepRows(pluginDb(s), id)).map((r) => `${r.step_id} ${r.status}`);
const flow = async (id: number) => (await flowRow(pluginDb(s), id))!;
const of = async (id: number) => (await runRow(pluginDb(s), id))!;
const runsOf = (w: number) => all<RunRow>(sql`SELECT * FROM p_workflows_runs WHERE flow_id = ${w} ORDER BY id`, s);
const HAND: Flow['trigger'] = { kind: 'hand', set: { who: 'staff' } };
async function made(list: Step[], trigger: Flow['trigger'] = HAND, by = admin): Promise<number> {
	const c = await create(ctx(), { name: 'Test', flow: { trigger, steps: list, next: 90 } });
	if (!c.ok) throw new Error(c.message);
	const p = await publish(ctx(by), c.id, () => true, 0);
	if (!p.ok) throw new Error(p.message);
	return c.id;
}
let press = 0;
const begin = async (w: number, said: Record<string, string> = {}) => { const r = await byHand(ctx(), w, { press: `p${++press}`, admin: true, said: (k) => said[k] ?? '' }); if (!r.ok) throw new Error(r.message); return r.run; };
/** The program as it is, with leaving a shift note standing in for something another system does. */
function reaching(doIt?: (real: () => Promise<unknown>) => Promise<unknown>): Core {
	const core = coreFor(null, s), list = core.operations!, real = core.operate!;
	core.operations = async () => (await list()).map((o) => (o.op === 'addShiftNote' ? { ...o, outside: true as const } : o));
	if (doIt) core.operate = (op, args, who) => (op === 'addShiftNote' ? doIt(() => real(op, args, who)) : real(op, args, who));
	return core;
}

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-workflow-promises'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	now = new Date();
	const at = now.toISOString(), staff = async (name: string, kind: string, roleId: number | null = null) => Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, role_id, created_at) VALUES (${name + '@example.org'}, 'x', ${name}, ${kind}, ${roleId}, ${at})`, s)).lastInsertRowid);
	admin = await staff('Sam', 'admin');
	role = Number((await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Builder', '["workflows.use","workflows.admin","shift-notes.use"]', ${at})`, s)).lastInsertRowid);
	helper = await staff('Jo', 'staff', role);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${at})`, s)).lastInsertRowid);
	model = await modelId('Camera A', 'Cameras', s);
	await addItems(model, 3, [], null, s);
	for (const id of ['shift-notes', 'notify', 'workflows']) await setEnabled(id, true, admin, s);
});

describe('what reaches another system is never done twice', () => {
	it('which operations do is said by those that do', async () => {
		for (const id of ['mailbox', 'pricing', 'dashboards']) await setEnabled(id, true, admin, s);
		const ops = await coreFor(null, s).operations!(), out = ops.filter((o) => o.outside).map((o) => o.op).sort();
		expect(out).toEqual(['answerMail', 'changeMailConversation', 'emailInvoice', 'emailQuote', 'getMailConversation', 'sendMail', 'sendReportNow', 'shareMail']);
		const defs = byKind(await defsNow(coreFor(null, s)));
		expect(defs.get('op:sendMail')?.outside).toBe(true);
		expect(defs.get('op:addShiftNote')?.outside).toBeUndefined();
	});
	it('the program stops after it was sent and before that was written down: a person is asked, and it isn’t sent again', async () => {
		const id = await begin(await made([note('s1'), note('s2', 'After')]));
		let sent = 0;
		// It went, and then the power did: nothing after the sending is ever run.
		void go(id, undefined, reaching(async (real) => { sent++; await real(); return new Promise(() => {}); }));
		await expect.poll(() => sent, { timeout: 20_000 }).toBe(1);
		await expect.poll(notes, { timeout: 20_000 }).toEqual(['Hello']);
		expect(await steps(id)).toEqual(['s1 begun']);
		now = new Date(now.getTime() + 121_000);
		const again = reaching(async (real) => { sent++; return real(); });
		await go(id, undefined, again);
		expect(await of(id)).toMatchObject({ status: 'unsure', failed_step: 's1' });
		await go(id, undefined, again);
		expect(sent).toBe(1);
		// “It got there”: on with the next step, and the first is not done again.
		expect(await settle(ctx(), id, true)).toEqual({ ok: true });
		await go(id);
		expect(await notes()).toEqual(['Hello', 'After']);
		expect((await of(id)).status).toBe('done');
	});
	it('“it didn’t get there” does it once more', async () => {
		const id = await begin(await made([note('s1')]));
		let tries = 0;
		void go(id, undefined, reaching(async () => { tries++; return new Promise(() => {}); }));
		await expect.poll(() => tries, { timeout: 20_000 }).toBe(1);
		now = new Date(now.getTime() + 121_000);
		await go(id);
		expect((await of(id)).status).toBe('unsure');
		expect(await settle(ctx(), id, false)).toEqual({ ok: true });
		await go(id);
		expect(await notes()).toEqual(['Hello']);
	});
	it('a fault in the middle of it is a failure somebody sees, not a reason to try again by itself', async () => {
		const id = await begin(await made([note('s1')]));
		let sent = 0;
		const core = reaching(async () => { sent++; throw new Error('the line went dead'); });
		for (let i = 0; i < 4; i++) { await go(id, undefined, core); now = new Date(now.getTime() + 2 * HOUR); }
		expect(sent).toBe(1);
		const r = await of(id);
		expect(r).toMatchObject({ status: 'failed', failed_step: 's1' });
		expect(r.error).toContain('may have been sent all the same');
		expect(r.error).not.toContain('line went dead');
		// The same fault inside the program alone is taken back whole, so it can be tried again.
		const inside = await begin(await made([note('s1')])), own = coreFor(null, s), real = own.operate!;
		let n = 0;
		own.operate = (op, args, who) => { if (op === 'addShiftNote' && ++n === 1) throw new Error('busy'); return real(op, args, who); };
		await go(inside, undefined, own);
		expect(await of(inside)).toMatchObject({ status: 'queued', tries: 1 });
		now = new Date(now.getTime() + HOUR);
		await go(inside, undefined, own);
		expect((await of(inside)).status).toBe('done');
	});
});

describe('trying one changes nothing', () => {
	it('every step that only reads, and every step there is, leaves every table as it was', async () => {
		await setEnabled('pricing', true, admin, s);
		const c = ctx(), b = (await c.core.operate!('createBooking', { borrower_id: ada, pickup_at: new Date(now.getTime() + 24 * HOUR).toISOString(), return_at: new Date(now.getTime() + 48 * HOUR).toISOString(), lines: [{ model_id: model, qty: 1 }] }, admin)) as { id: number };
		for (const p of PLUGINS) await setEnabled(p.id, true, admin, s);
		const ops = await c.core.operations!(), defs = byKind(await defsNow(c.core));
		const tables = await allTables(s);
		// Every row of every table, not only how many.
		const whole = async () => { const out: Record<string, string> = {}; for (const t of tables) out[t] = JSON.stringify(await all(sql`SELECT * FROM ${sql.table(t)}`, s)); return out; };
		const before = await whole(), moved: string[] = [];
		let tried = 0;
		for (const d of defs.values()) {
			if (['if', 'switch', 'each', 'repeat', 'try', 'jump', 'stop'].includes(d.kind)) continue;
			// Numbers point at what there is one of; everything else gets a word that fits most boxes.
			const set = Object.fromEntries(d.boxes.map((x) => [x.key, x.options?.length ? String(x.options[0].value) : /id$|^n$|qty|number/.test(x.key) ? String(b.id) : /at$|from|until|date/.test(x.key) ? now.toISOString() : /url/.test(x.key) ? 'https://example.com/x' : /mail|^to$/.test(x.key) ? 'a@example.org' : 'x']));
			const f: Flow = { trigger: { kind: 'event', set: { events: 'booking.created' } }, steps: [{ id: 's1', kind: d.kind, set }], next: 2 };
			await tryOut(c, { id: 1, name: 'Try' }, f, defs, ops, 'USD', await sampleFor(c, f, ops));
			tried++;
		}
		const after = await whole();
		for (const t of tables) if (after[t] !== before[t]) moved.push(t);
		expect(moved).toEqual([]);
		expect(tried).toBeGreaterThan(300);
	}, 240_000);
	it('a delivery note that is only looked at gets no number; one that is printed does, and that is written down', async () => {
		await setEnabled('pricing', true, admin, s);
		const c = ctx(), b = (await c.core.operate!('createBooking', { borrower_id: ada, pickup_at: new Date(now.getTime() + 24 * HOUR).toISOString(), return_at: new Date(now.getTime() + 48 * HOUR).toISOString(), lines: [{ model_id: model, qty: 1 }] }, admin)) as { id: number };
		const f: Flow = { trigger: HAND, steps: [st('s1', 'op:getDeliveryNotePdf', { id: String(b.id) })], next: 2 };
		const r = await tryOut(c, { id: 1, name: 'Try' }, f, byKind(await defsNow(c.core)), await c.core.operations!(), 'USD', {});
		expect(r.rows).toMatchObject([{ id: 's1', how: 'done' }]);
		expect(await all(sql`SELECT * FROM p_pricing_delivery_notes`, s)).toEqual([]);
		expect(await all(sql`SELECT id FROM audit_log WHERE action = 'delivery_note_made'`, s)).toEqual([]);
		await c.core.operate!('getDeliveryNotePdf', { id: b.id }, admin);
		await c.core.operate!('getDeliveryNotePdf', { id: b.id }, admin);
		expect(await all(sql`SELECT entity, entity_id FROM audit_log WHERE action = 'delivery_note_made'`, s)).toEqual([{ entity: 'booking', entity_id: b.id }]);
	});
});

describe('a right that was taken away', () => {
	const take = () => run(sql`UPDATE roles SET permissions = '["workflows.use","shift-notes.use"]' WHERE id = ${role}`, s);
	it('stops everything that ran in that person’s name, before the next step', async () => {
		const w = await made([note('s1'), st('s2', 'wait', { n: '1', unit: 'hours' }), note('s3', 'After')], HAND, helper), id = await begin(w);
		await go(id);
		expect(await notes()).toEqual(['Hello']);
		await take();
		now = new Date(now.getTime() + 2 * HOUR);
		await go(id);
		expect(await notes()).toEqual(['Hello']);
		expect(await flow(w)).toMatchObject({ status: 'paused', paused_why: expect.stringContaining('may not publish workflows any more') });
		// Nobody can put it back on in that name; publishing it again, as somebody who may, does.
		expect(await resume(ctx(), w)).toMatchObject({ ok: false, message: expect.stringContaining('Publish it again') });
		expect(await publish(ctx(), w, () => true, Number((await flow(w)).stamp))).toMatchObject({ ok: true });
	});
	it('counts from the moment it is taken, in the middle of a run too', async () => {
		const w = await made([note('s1'), note('s2', 'Second')], HAND, helper), id = await begin(w), core = coreFor(null, s), real = core.operate!;
		core.operate = async (op, args, who) => { const r = await real(op, args, who); await take(); return r; };
		await go(id, undefined, core);
		expect(await notes()).toEqual(['Hello']);
		expect((await flow(w)).status).toBe('paused');
	});
	it('the run of an old version ends when its publisher goes, and the version somebody else published since stays on', async () => {
		const w = await made([st('s1', 'wait', { n: '1', unit: 'hours' }), note('s2', 'Old')], HAND, helper), a = await begin(w), b = await begin(w);
		await go(a); await go(b);
		const f = await flow(w), r = await change(ctx(), w, Number(f.rev), 'x', (x) => ({ ok: true, flow: { ...x, steps: [note('s2', 'New')] } }));
		expect(r).toMatchObject({ ok: true });
		expect(await publish(ctx(), w, () => true, Number((await flow(w)).rev))).toMatchObject({ ok: true });
		await run(sql`UPDATE staff SET removed_at = ${now.toISOString()} WHERE id = ${helper}`, s);
		now = new Date(now.getTime() + 2 * HOUR);
		await go(a);
		expect([(await of(a)).status, (await of(b)).status]).toEqual(['cancelled', 'cancelled']);
		expect((await of(b)).error).toContain('published again since');
		expect((await flow(w)).status).toBe('active');
		expect((await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'workflow_runs_ended'`, s)).map((x) => JSON.parse(x.data))).toMatchObject([{ runs: 2, version: 1 }]);
		// What starts now is the new one, as whoever published it.
		await go(await begin(w));
		expect(await notes()).toEqual(['New']);
	});
	it('its name and who hears of a failure count at once: once it was published that takes the right to publish', async () => {
		const c = await create(ctx(helper), { name: 'Draft' });
		if (!c.ok) throw new Error(c.message);
		expect(await store.describe(ctx(helper), c.id, { name: 'Mine' }, false)).toEqual({ ok: true });
		const w = await made([note('s1')]);
		expect(await store.describe(ctx(helper), w, { tell: 'none' }, false)).toMatchObject({ ok: false, message: expect.stringContaining('who hears when it fails') });
		expect(await flow(w)).toMatchObject({ name: 'Test', tell: 'both' });
		expect(await store.describe(ctx(), w, { tell: 'bell', name: 'Test' }, true)).toEqual({ ok: true });
		const said = await get<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'workflow_described' AND entity_id = ${w}`, s);
		expect(JSON.parse(said!.data)).toMatchObject({ changed: 'tell', tell: 'bell' });
	});
	it('one that is asked about by its key: administrators may, a leaver may not', async () => {
		const may = coreFor(null, s).staffMay!;
		expect([await may(admin, 'workflows.admin'), await may(helper, 'workflows.admin'), await may(helper, 'settings'), await may(999, 'workflows.use')]).toEqual([true, true, false, false]);
		await run(sql`UPDATE staff SET removed_at = ${now.toISOString()} WHERE id = ${admin}`, s);
		expect(await may(admin, 'workflows.admin')).toBe(false);
	});
});

describe('what fails is said', () => {
	const failures = async () => (await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'workflow_failed' ORDER BY id`, s)).map((x) => JSON.parse(x.data));
	it('every failed run is an event another workflow can start on, although nobody is to be told', async () => {
		const w = await made([st('s1', 'stop', { as: 'failed', why: 'On purpose' })]), other = await made([note('s1', 'Seen')], { kind: 'event', set: { events: 'workflows.failed' } });
		await store.describe(ctx(), w, { tell: 'none' }, true);
		for (let i = 0; i < 3; i++) await go(await begin(w));
		expect(await failures()).toHaveLength(3);
		expect((await failures())[0]).toMatchObject({ why: expect.stringContaining('On purpose') });
		await tick(ctx(null), hands()); await tick(ctx(null), hands());
		expect(await notes()).toEqual(['Seen', 'Seen', 'Seen']);
		expect(await runsOf(other)).toHaveLength(3);
	});
	it('a notice that reached nobody, and an address that isn’t one, are failures', async () => {
		await run(sql`UPDATE staff SET removed_at = ${now.toISOString()} WHERE id = ${helper}`, s);
		const told = await begin(await made([st('s1', 'notify', { who: String(helper), title: 'Hi' })]));
		await go(told);
		expect(await of(told)).toMatchObject({ status: 'failed', error: expect.stringContaining('Nobody was told') });
		await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'smtp'), ('smtp_host', '127.0.0.1'), ('email_from', 'desk@example.org') ON CONFLICT (key) DO UPDATE SET value = excluded.value`, s);
		const sent = await begin(await made([st('s1', 'email', { to: 'ada@example.org, not an address', subject: 'x', body: 'y' })]));
		await go(sent);
		expect(await of(sent)).toMatchObject({ status: 'failed', error: expect.stringContaining('isn’t an email address: “not an address”') });
		expect(await get(sql`SELECT count(*) AS n FROM email_log WHERE to_email = 'ada@example.org'`, s)).toMatchObject({ n: 0 });
	});
	it('a number no calendar holds fails in plain words, without trying again', async () => {
		for (const [kind, set] of [['wait', { n: '999999999999', unit: 'weeks' }], ['date', { at: '{{now}}', side: 'after', n: '99999999999', unit: 'days' }], ['wait_until', { at: '{{now}}', side: 'after', n: '1e3', unit: 'hours' }]] as const) {
			const p = await create(ctx(), { name: 'T', flow: { trigger: HAND, steps: [st('s1', kind, set as unknown as Record<string, string>)], next: 9 } });
			if (!p.ok || !(await publish(ctx(), p.id, () => true, 0)).ok) continue;
			const id = await begin(p.id);
			await go(id);
			expect(await of(id)).toMatchObject({ status: 'failed', tries: 0, error: expect.stringMatching(/hundred years|at most a year|takes a number/) });
		}
	});
	it('trying it refuses what the real run would', async () => {
		const tried = async (kind: string, set: Record<string, string>) => {
			const f: Flow = { trigger: HAND, steps: [st('s1', kind, set)], next: 9 }, core = ctx().core, ops = await core.operations!(), defs = byKind(await defsNow(core));
			return (await tryOut(ctx(), { id: 1, name: 'T' }, f, defs, ops, 'USD', await sampleFor(ctx(), f, ops))).rows[0];
		};
		expect(await tried('notify', { who: '999', title: 'x' })).toMatchObject({ how: 'failed', says: expect.stringContaining('names nobody on the staff') });
		expect(await tried('notify', { who: String(helper), title: 'x', href: 'https://evil.example' })).toMatchObject({ how: 'failed', says: expect.stringContaining('path inside the app') });
		expect((await tried('notify', { who: String(helper), title: 'x' })).says).toContain('to Jo');
		expect(await tried('email', { to: 'nobody', subject: 'x', body: 'y' })).toMatchObject({ how: 'failed' });
		expect(await tried('request', { method: 'POST', url: 'http://metadata.google.internal/x', body_as: 'json', body: '{}' })).toMatchObject({ how: 'failed' });
	});
});

describe('round and round', () => {
	it('what a workflow says about itself never starts it: that it was published, that it failed', async () => {
		const events = (await coreFor(null, s).events!()).filter((e) => e.actions.some((a) => a.startsWith('workflow_'))).map((e) => e.type);
		expect(events.length).toBeGreaterThan(1);
		const w = await made([note('s1')], { kind: 'event', set: { events: events.join(',') } });
		await tick(ctx(null), hands());
		expect(await runsOf(w)).toEqual([]);
		// Another one's doing is another matter.
		const other = await made([note('s1', 'x')]);
		await pause(ctx(), other, '');
		await tick(ctx(null), hands());
		expect((await runsOf(w)).length).toBeGreaterThan(0);
		expect((await runsOf(w)).every((r) => Number(r.about_id) !== w)).toBe(true);
	});
	it('one that waits for the email about its own failure fails once, not for ever', async () => {
		await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'smtp'), ('smtp_host', '127.0.0.1'), ('email_from', 'desk@example.org') ON CONFLICT (key) DO UPDATE SET value = excluded.value`, s);
		await changeAutoEmail('notify.notification', { on: true }, admin, s);
		await run(sql`INSERT INTO p_notify_prefs (staff_id, kind, app, email) VALUES (${admin}, 'workflows.failed', 1, 1)`, s);
		const w = await made([st('s1', 'stop', { as: 'failed', why: 'On purpose' })], { kind: 'email', set: { emails: 'notify.notification', instead: 'no' } });
		const first = { id: 'notify.notification', label: 'A notice', first: true, to: ['a@example.org'], subject: 'x', text: 'y', bookingId: null, data: {}, secret: false };
		await onEmail(ctx(null), first);
		for (let i = 0; i < 4; i++) { await tick(ctx(null), hands()); await sendDue({ ...ctx(null), settings: {} } as never); now = new Date(now.getTime() + HOUR); }
		expect(await get(sql`SELECT email FROM p_notify_items ORDER BY id DESC LIMIT 1`, s)).toEqual({ email: 'sent' });
		expect(await runsOf(w)).toHaveLength(1);
		// The notice about it carries whose doing it was, so the email sent later does too.
		expect(await get(sql`SELECT cause FROM p_notify_items ORDER BY id DESC LIMIT 1`, s)).toEqual({ cause: `workflows:${(await runsOf(w))[0].id}` });
		// Somebody else's word starts it as before.
		await onEmail(ctx(null), first);
		expect(await runsOf(w)).toHaveLength(2);
	});
	it('“only the first time” is remembered after its run is gone, and a start that “Only when” stopped doesn’t count', async () => {
		const w = await made([note('s1', 'Went out')], { kind: 'event', set: { events: 'gear.out', once: 'once' }, only: { join: 'all', list: [{ left: '{{trigger.data.item}}', op: 'is', right: '7' }] } });
		const out = async (item: number) => { await coreFor(admin, s).audit('scan_out', 'booking', 5, { item }); await tick(ctx(null), hands()); };
		await out(1);
		expect((await runsOf(w)).map((r) => r.status)).toEqual(['skipped']);
		await out(7);
		expect(await notes()).toEqual(['Went out']);
		now = new Date(now.getTime() + 200 * 24 * HOUR);
		await tick(ctx(null), hands());
		expect(await runsOf(w)).toEqual([]);
		await out(7);
		expect(await runsOf(w)).toEqual([]);
		expect(await notes()).toEqual(['Went out']);
	});
});

describe('publishing what was looked at', () => {
	it('a draft somebody changed since isn’t published, not even when it was changed back', async () => {
		const c = await create(ctx(), { name: 'Mine', flow: { trigger: HAND, steps: [note('s1')], next: 3 } }) as { id: number };
		const seen = Number((await flow(c.id)).stamp);
		await change(ctx(helper), c.id, seen, 'Another note', (f) => ({ ok: true, flow: { ...f, steps: [...f.steps, note('s2', 'Slipped in')] } }));
		expect(await publish(ctx(), c.id, () => true, seen)).toMatchObject({ ok: false, message: expect.stringContaining('Somebody changed this workflow') });
		// One back is one more change: the number is never the same for two drafts.
		await undo(ctx(helper), c.id, -1);
		expect(await publish(ctx(), c.id, () => true, seen)).toMatchObject({ ok: false });
		expect(await publish(ctx(), c.id, () => true, null)).toMatchObject({ ok: false });
		expect((await flow(c.id)).status).toBe('draft');
		expect(await publish(ctx(), c.id, () => true, Number((await flow(c.id)).stamp))).toEqual({ ok: true, number: 1 });
	});
	it('one that a “Stop here” step ended as failed has nothing to go on with', async () => {
		const id = await begin(await made([st('s1', 'stop', { as: 'failed', why: 'Not today' }), note('s2')]));
		await go(id);
		expect(await of(id)).toMatchObject({ status: 'failed', error: 'Not today', failed_step: 's1' });
		expect((await stepRows(pluginDb(s), id))[0]).toMatchObject({ status: 'failed', error: 'Not today' });
		expect(await retry(ctx(), id)).toMatchObject({ ok: false });
	});
});

describe('steps that work something out', () => {
	/** What one step gave back, with these answers to start from. */
	const gives = async (step: Step, said: Record<string, string> = {}): Promise<Record<string, unknown>> => {
		const form = Object.keys(said).map((k) => `${k} | text`).join('\n'), id = await begin(await made([step], { kind: 'hand', set: { who: 'staff', ...(form ? { form } : {}) } }), said);
		await go(id);
		const r = await of(id);
		if (r.status === 'failed') return { failed: r.error };
		return { status: r.status, wake: r.wake_at, ...(JSON.parse(r.data)[step.id] as object) };
	};
	const LIST = [{ n: 2, who: 'Ada' }, { n: 5, who: 'Bo' }, { n: 11, who: 'Ada' }];
	/** The same for a step that works on a list, which another system sent. */
	const from = async (list: unknown[], kind: string, set: Record<string, string>): Promise<Record<string, unknown>> => {
		const w = await made([st('s1', kind, { list: '{{trigger.given}}', ...set })], { kind: 'web', set: {} }), { secret } = await newSecret(ctx(), w, () => true) as { secret: string };
		await fromWeb({ ...ctx(null), url: new URL(`https://x/in/workflows/start?w=${w}`), method: 'POST', body: JSON.stringify(list), headers: { authorization: `Bearer ${secret}` } } as never);
		const [r] = await runsOf(w);
		await ended(Number(r.id));
		return JSON.parse((await of(Number(r.id))).data).s1;
	};
	it('sums, finds and keeps from a list', async () => {
		expect(await from(LIST, 'sum', { of: 'n' })).toMatchObject({ count: 3, sum: 18, average: 6, least: 2, most: 11 });
		expect(await from([], 'sum', { of: 'n' })).toMatchObject({ count: 0, sum: 0, average: 0, least: 0, most: 0 });
		expect(await from(LIST, 'filter', { of: 'who', op: 'is', with: 'Ada' })).toMatchObject({ count: 2, list: [{ n: 2 }, { n: 11 }] });
		expect(await from(LIST, 'find', { of: 'n', op: 'more', with: '4' })).toMatchObject({ found: true, item: { who: 'Bo' } });
		expect(await from(LIST, 'find', { of: 'who', op: 'is', with: 'Cy' })).toMatchObject({ found: false, item: null });
	});
	it('moves a date by its clock, and waits until a time, before it and after it', async () => {
		const day = (n: number) => new Date(now.getTime() + n * 24 * HOUR).toISOString();
		expect((await gives(st('s1', 'date', { at: '2026-03-07T17:00:00.000Z', side: 'after', n: '1', unit: 'days' }))).date).toBe('2026-03-08T16:00:00.000Z');
		expect((await gives(st('s1', 'date', { at: '2026-03-10T17:00:00.000Z', side: 'before', n: '2', unit: 'hours' }))).date).toBe('2026-03-10T15:00:00.000Z');
		expect(await gives(st('s1', 'wait', { n: '2', unit: 'hours' }))).toMatchObject({ status: 'waiting', wake: new Date(now.getTime() + 2 * HOUR).toISOString() });
		expect(await gives(st('s1', 'wait', { n: '400', unit: 'days' }))).toEqual({ failed: 'A wait is at most a year.' });
		expect(await gives(st('s1', 'wait_until', { at: day(3), side: 'before', n: '1', unit: 'hours', past: 'go' }))).toMatchObject({ status: 'waiting', wake: new Date(Date.parse(day(3)) - HOUR).toISOString() });
		expect(await gives(st('s1', 'wait_until', { at: day(3), side: 'after', n: '1', unit: 'hours', past: 'go' }))).toMatchObject({ status: 'waiting', wake: new Date(Date.parse(day(3)) + HOUR).toISOString() });
		expect(await gives(st('s1', 'wait_until', { at: day(-1), side: 'at', past: 'go' }))).toMatchObject({ status: 'done' });
	});
	it('a time that had passed ends it when it says so, and says why', async () => {
		const w = await made([st('s1', 'wait_until', { at: new Date(now.getTime() - HOUR).toISOString(), side: 'at', past: 'stop' }), note('s2')]), id = await begin(w);
		await go(id);
		expect(await of(id)).toMatchObject({ status: 'done', error: 'The time it waits for had passed.' });
		expect(await notes()).toEqual([]);
	});
	it('a message without a chat fails with what to do', async () => {
		expect(await gives(st('s1', 'chat', { text: 'Hi' }))).toEqual({ failed: 'No chat is connected here. Install and set up Slack or Teams first.' });
	});
	it('a call that sends JSON says so, and one without a secret sends no header of its own', async () => {
		const id = await begin(await made([st('s1', 'request', { method: 'POST', url: 'https://example.com/x', body: '{"a": 1}' })])), sent: Array<Record<string, string>> = [];
		await go(id, { call: async (_u, o) => { sent.push(o.headers); return { ok: true, status: 200, type: 'application/json', body: '[1]' }; } });
		expect(sent).toHaveLength(1);
		expect(sent[0]['content-type']).toBe('application/json');
		expect(JSON.parse((await stepRows(pluginDb(s), id))[0].input)).toEqual({ url: 'https://example.com/x', body: '{"a":1}', method: 'POST' });
		expect(JSON.parse((await of(id)).data).s1).toEqual({ status: 200, body: [1] });
	});
});

describe('started by another system', () => {
	it('says what is wrong with a call, by its own code, and starts nothing', async () => {
		const w = await made([note('s1', '{{trigger.given.a}}')], { kind: 'web', set: {} }), { secret } = await newSecret(ctx(), w, () => true) as { secret: string };
		const post = async (o: { method?: string; body?: string; headers?: Record<string, string>; id?: number } = {}) => {
			const r = await fromWeb({ ...ctx(null), url: new URL(`https://x/in/workflows/start?w=${o.id ?? w}`), method: o.method ?? 'POST', body: o.body ?? '{"a": "Hi"}', headers: o.headers ?? { authorization: `Bearer ${secret}` } } as never);
			return { status: r.status, ...(JSON.parse(String(r.body)) as { run?: number; first?: boolean; error?: { code: string } }) };
		};
		expect(await post({ headers: { authorization: 'Bearer wf_not-the-secret-at-all' } })).toMatchObject({ status: 401, error: { code: 'unauthorized' } });
		expect(await post({ headers: {} })).toMatchObject({ status: 401 });
		expect(await post({ id: 999 })).toMatchObject({ status: 401, error: { code: 'unauthorized' } });
		expect(await post({ method: 'GET' })).toMatchObject({ status: 405, error: { code: 'method' } });
		expect(await post({ body: '{no' })).toMatchObject({ status: 400, error: { code: 'invalid' } });
		expect(await post({ body: `"${'x'.repeat(256_000)}"` })).toMatchObject({ status: 413, error: { code: 'too_large' } });
		expect(await post({ headers: { authorization: `Bearer ${secret}`, 'idempotency-key': 'k'.repeat(151) } })).toMatchObject({ status: 400, error: { code: 'invalid' } });
		expect(await runsOf(w)).toEqual([]);
		expect(await post({ headers: { 'x-workflow-secret': secret } })).toMatchObject({ status: 202, first: true });
		for (const r of await runsOf(w)) await ended(Number(r.id));
		expect(await post({ body: 'a=From+a+form', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/x-www-form-urlencoded' } })).toMatchObject({ status: 202, first: true });
		for (const r of await runsOf(w)) await ended(Number(r.id));
		expect(await notes()).toEqual(['Hi', 'From a form']);
		await pause(ctx(), w, '');
		expect(await post()).toMatchObject({ status: 409, error: { code: 'off' } });
	});
	it('at most sixty a minute', async () => {
		const w = await made([note('s1')], { kind: 'web', set: {} }), { secret } = await newSecret(ctx(), w, () => true) as { secret: string };
		const post = async () => (await fromWeb({ ...ctx(null), url: new URL(`https://x/in/workflows/start?w=${w}`), method: 'POST', body: '', headers: { authorization: `Bearer ${secret}` } } as never)).status;
		const got: number[] = [];
		for (let i = 0; i < 61; i++) got.push(await post());
		expect(got.filter((x) => x === 202)).toHaveLength(60);
		expect(got[60]).toBe(429);
		now = new Date(now.getTime() + 60_000);
		expect(await post()).toBe(202);
	});
});

describe('a button on the page of what it is about', () => {
	it('stands on every kind of record that has a page, and a run can read each of them', async () => {
		for (const p of PLUGINS) await setEnabled(p.id, true, null, s);
		const pages = await recordPages(s), ops = new Set((await coreFor(null, s).operations!()).filter((o) => !o.writes).map((o) => o.op));
		expect(pages.map((p) => p.kind)).toEqual(expect.arrayContaining(['booking', 'borrower', 'item', 'kit', 'model', 'invoice', 'quote', 'contract', 'project', 'incident', 'vehicle', 'crm_contact', 'crm_company', 'crm_deal', 'purchase_order', 'subrental', 'supplier', 'package', 'production']));
		expect(new Set(pages.map((p) => p.kind)).size, 'one page for each kind').toBe(pages.length);
		expect(pages.filter((p) => !ops.has(readerName(p.kind))).map((p) => p.kind)).toEqual([]);
		for (const p of pages.filter((x) => x.href.startsWith('/p/'))) { const [, , id, sub] = p.href.split(/[/?]/); expect(PLUGINS.find((x) => x.id === id)!.pages![sub].record!.kind).toBe(p.kind); }
	});
	it('on that page only, for those who may use workflows, and it starts one about that record', async () => {
		const w = await made([note('s1', 'About {{trigger.borrower.name}}')], { kind: 'hand', set: { who: 'staff', on: 'borrower' } });
		const all = () => true;
		expect(await aboutLinks({ kind: 'borrower', id: ada }, all, s)).toEqual([{ label: 'Test', href: `/admin/p/workflows/start?id=${w}&kind=borrower&about=${ada}`, plugin: 'workflows' }]);
		expect(await aboutLinks({ kind: 'model', id: ada }, all, s)).toEqual([]);
		expect(await aboutLinks({ kind: 'borrower', id: ada }, (p) => p !== 'workflows', s)).toEqual([]);
		const start = (kind: string) => byHand(ctx(), w, { press: `about-${kind}`, kind, about: ada, admin: true, said: () => '' });
		expect(await start('model')).toMatchObject({ ok: false, message: expect.stringContaining('doesn’t start from this page') });
		const r = await start('borrower');
		if (!r.ok) throw new Error(r.message);
		await go(r.run);
		expect([(await of(r.run)).status, await notes()]).toEqual(['done', ['About Ada Park']]);
		await pause(ctx(), w, 'test');
		expect(await aboutLinks({ kind: 'borrower', id: ada }, all, s)).toEqual([]);
	});
});

describe('reading what was done', () => {
	it('the history of one record, and names of people only for a role that sees them', async () => {
		await run(sql`INSERT INTO audit_log (at, staff_id, action, entity, entity_id, data) VALUES (${now.toISOString()}, ${admin}, 'borrower_saved', 'borrower', ${ada}, '{}'), (${now.toISOString()}, ${admin}, 'borrower_saved', 'borrower', ${ada + 1000}, '{}')`, s);
		await run(sql`UPDATE roles SET permissions = '["settings"]' WHERE id = ${role}`, s);
		type Rows = { activity: Array<{ entity_id: number; name: string | null; staff: string }> };
		const ask = (who: number) => coreFor(null, s).operate!('listActivity', { entity: 'borrower', entity_id: ada }, who) as Promise<Rows>;
		const seen = (await ask(admin)).activity;
		expect(seen.length).toBeGreaterThan(0);
		expect(seen.every((x) => x.entity_id === ada && x.name === 'Ada Park')).toBe(true);
		expect((await ask(helper)).activity.every((x) => x.name === null)).toBe(true);
		await run(sql`UPDATE roles SET permissions = '["workflows.use"]' WHERE id = ${role}`, s);
		await expect(ask(helper)).rejects.toThrow();
		await expect(coreFor(null, s).operate!('listActivity', { entity: 'borrower' }, admin)).rejects.toThrow(/together/);
	});
});

describe('nobody reaches further through somebody else’s workflow', () => {
	const CALLED: Flow['trigger'] = { kind: 'called', set: {} };
	const change = st('s1', 'op:updateBorrower', { id: '{{trigger.given}}', group: 'Changed' });
	const group = async () => (await get<{ group_name: string }>(sql`SELECT group_name FROM borrowers WHERE id = ${ada}`, s))!.group_name;
	const calls = (w: number, given = String(ada)) => [st('s1', 'run', { flow: String(w), with: given })];
	/** Published by somebody who may build workflows and leave shift notes, and nothing else. */
	async function limited(list: Step[]): Promise<number> {
		const c = await create(ctx(helper), { name: 'Theirs', flow: { trigger: HAND, steps: list, next: 90 } }) as { id: number };
		const p = await publish(ctx(helper), c.id, () => true, 0);
		if (!p.ok) throw new Error(p.message);
		return c.id;
	}
	const ran = async (w: number) => { const id = await begin(w); await go(id); await tick(ctx(null), hands()); return of(id); };

	it('only what is made to be run by another one is, whoever asks', async () => {
		for (const t of [{ kind: 'web', set: {} }, { kind: 'schedule', set: { every: 'day', at: '08:00' } }, HAND]) {
			const w = await made([note('s1')], t);
			const mine = await create(ctx(), { name: 'Runs it', flow: { trigger: HAND, steps: calls(w), next: 90 } }) as { id: number };
			expect(await publish(ctx(), mine.id, () => true, 0), t.kind).toMatchObject({ ok: false, message: expect.stringContaining('can’t be run from another workflow') });
			expect(await runsOf(w)).toEqual([]);
		}
		// One that was made to be run when this was published, and isn’t any more.
		const w = await made([note('s1')], CALLED), mine = await made(calls(w));
		await run(sql`UPDATE p_workflows_flows SET starts = 'web' WHERE id = ${w}`, s);
		expect((await ran(mine)).error).toContain('can’t be run from another workflow');
		expect(await runsOf(w)).toEqual([]);
	});
	it('somebody who may not change people can’t have the owner’s workflow do it, also by way of a third', async () => {
		const w = await made([change], CALLED), between = await made(calls(w, '{{trigger.given}}'), CALLED);
		for (const x of [w, between]) {
			const c = await create(ctx(helper), { name: 'Theirs', flow: { trigger: HAND, steps: calls(x), next: 90 } }) as { id: number };
			const allowed = (p: string) => ['workflows.use', 'workflows.admin', 'shift-notes.use'].includes(p);
			expect(await publish(ctx(helper), c.id, allowed, 0)).toMatchObject({ ok: false, message: expect.stringContaining('does more than') });
			// Even if it had been published: a role that got smaller since.
			await run(sql`UPDATE roles SET permissions = '["workflows.use","workflows.admin","shift-notes.use","borrowers"]' WHERE id = ${role}`, s);
			expect(await publish(ctx(helper), c.id, () => true, 0)).toMatchObject({ ok: true });
			await run(sql`UPDATE roles SET permissions = '["workflows.use","workflows.admin","shift-notes.use"]' WHERE id = ${role}`, s);
			expect((await ran(c.id)).error).toContain('does more than');
		}
		expect(await group()).not.toBe('Changed');
		expect(await runsOf(w)).toEqual([]);
	});
	it('its publisher may open it to every workflow, and one that does no more needs no opening', async () => {
		const w = await made([change], { kind: 'called', set: { who: 'any' } });
		expect((await ran(await limited(calls(w)))).status).toBe('done');
		expect(await group()).toBe('Changed');
		expect((await ran(await limited(calls(await made([note('s1', 'Fine')], CALLED))))).status).toBe('done');
		expect(await notes()).toEqual(['Fine']);
	});
	it('a signal starts the same ones, and says which it may not', async () => {
		const shut = await made([change], { kind: 'signal', set: { name: 'go' } }), open = await made([note('s1', 'Heard')], { kind: 'signal', set: { name: 'Go' } });
		const id = await ran(await limited([st('s1', 'signal', { name: 'go', with: String(ada) })]));
		expect(JSON.parse(id.data).s1).toEqual({ started: 1, refused: ['Test'] });
		expect(await runsOf(shut)).toEqual([]);
		expect(await runsOf(open)).toHaveLength(1);
		expect(await notes()).toEqual(['Heard']);
	});
	it('a kept secret header is a right too, and a workflow named only while it runs is never sure', async () => {
		const secret = coreFor(null, s).seal('X-Key: abc123');
		for (const list of [[st('s1', 'request', { method: 'GET', url: 'https://example.com/x', secret })], [st('s1', 'run', { flow: '{{trigger.given}}' })]]) {
			const w = await made(list, CALLED), c = await create(ctx(helper), { name: 'Theirs', flow: { trigger: HAND, steps: calls(w), next: 90 } }) as { id: number };
			expect(await publish(ctx(helper), c.id, () => true, 0)).toMatchObject({ ok: false });
		}
	});
	it('the secret of a published one is renewed only by who may do all it does; one made before goes when somebody else publishes', async () => {
		const allowed = (p: string) => ['workflows.use', 'workflows.admin'].includes(p);
		const w = await made([change], { kind: 'web', set: {} });
		expect(await newSecret(ctx(helper), w, allowed)).toMatchObject({ ok: false, message: expect.stringContaining('more than you may do') });
		expect(await newSecret({ ...ctx(null) }, w, () => false)).toMatchObject({ ok: false });
		expect((await flow(w)).hook_hash).toBeNull();
		expect(await newSecret(ctx(), w, () => true)).toMatchObject({ ok: true });
		const c = await create(ctx(helper), { name: 'New', flow: { trigger: { kind: 'web', set: {} }, steps: [change], next: 90 } }) as { id: number };
		expect(await newSecret(ctx(helper), c.id, allowed)).toMatchObject({ ok: true });
		expect(await publish(ctx(), c.id, () => true, 0)).toMatchObject({ ok: true, said: expect.stringContaining('stopped working') });
		expect((await flow(c.id)).hook_hash).toBeNull();
	});
});

describe('an email is held back only by a workflow that goes', () => {
	const mail = (to: string) => ({ id: 'core.system_trouble', label: 'x', first: true, to: [to], subject: 'Trouble', text: 'x', bookingId: null, data: {}, secret: false });
	const takes = (only?: Flow['trigger']['only']) => made([note('s1', '{{trigger.to}}')], { kind: 'email', set: { emails: 'core.system_trouble', instead: 'yes' }, ...(only ? { only } : {}) });
	it('“Only when” says no: the program’s own goes; it says yes: the workflow does it, once', async () => {
		const w = await takes({ join: 'all', list: [{ left: '{{trigger.to}}', op: 'is', right: 'ada@example.org' }] });
		expect(await onEmail(ctx(null), mail('ben@example.org'))).toBeUndefined();
		// The same one asked again a minute later leaves no second line.
		expect(await onEmail(ctx(null), { ...mail('ben@example.org'), first: false })).toBeUndefined();
		expect(await onEmail(ctx(null), mail('ada@example.org'))).toBe('taken');
		await tick(ctx(null), hands());
		expect((await runsOf(w)).map((r) => r.status)).toEqual(['skipped', 'done']);
		expect(await notes()).toEqual(['ada@example.org']);
	});
	it('what it is about is read before it is asked', async () => {
		const b = await coreFor(admin, s).operate!('createBooking', { borrower_id: ada, pickup_at: new Date(now.getTime() + 24 * HOUR).toISOString(), return_at: new Date(now.getTime() + 48 * HOUR).toISOString(), lines: [{ model_id: model, qty: 1 }] }, admin) as { id: number };
		for (const [right, taken] of [[String(ada), 'taken'], ['999', undefined]] as const) {
			const w = await takes({ join: 'all', list: [{ left: '{{trigger.booking.borrower_id}}', op: 'is', right }] });
			expect(await onEmail(ctx(null), { ...mail('ada@example.org'), bookingId: b.id }), right).toBe(taken);
			await pause(ctx(), w);
		}
	});
	it('whoever published it left, may not any more, or it ran too often: the program’s own goes', async () => {
		const w = await takes();
		expect(await onEmail(ctx(null), mail('a@example.org'))).toBe('taken');
		await run(sql`UPDATE staff SET role = 'staff', role_id = NULL WHERE id = ${admin}`, s);
		expect(await onEmail(ctx(null), mail('a@example.org'))).toBeUndefined();
		await run(sql`UPDATE staff SET role = 'admin' WHERE id = ${admin}`, s);
		const one = (await runsOf(w))[0];
		for (let i = 0; i < HOUR_MAX; i++) await run(sql`INSERT INTO p_workflows_runs (flow_id, version_id, once_key, status, starts, begun, spot, data, created_at) VALUES (${w}, ${one.version_id}, ${'x' + i}, 'done', 'email', 1, '{}', '{}', ${now.toISOString()})`, s);
		expect(await onEmail(ctx(null), mail('a@example.org'))).toBeUndefined();
	});
});
