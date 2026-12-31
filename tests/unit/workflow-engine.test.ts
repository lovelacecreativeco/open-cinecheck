// The promise of the workflows: never does a thing twice, never does what its publisher may not, and does nothing while
// it is off. Each test breaks something on purpose and looks at what is really in the database afterwards.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { operations } from '../../src/lib/server/operate';
import { advance, answer, cancel, retry, runRow, settle, startRun, stepRows, tick, type Hands, type RunRow } from '../../src/plugins/workflows/engine';
import { every, type Flow, type Step } from '../../src/plugins/workflows/flow';
import { byHand, fromWeb } from '../../src/plugins/workflows/starts';
import { archive, change, create, flowRow, newSecret, pause, publish, resume, takeVersion, undo, versions } from '../../src/plugins/workflows/store';
import { freshWhere } from '../fresh-db';

let s: Store, admin: number, helper: number, ada: number, model: number, now: Date;
const HOUR = 3_600_000;
const ctx = (staffId: number | null = admin) => ({ db: pluginDb(s), core: coreFor(staffId, s), now, zone: 'America/New_York', staffId, settings: {} });
const hands = (more: Hands = {}): Hands => ({ clock: () => now, ...more });
const go = (id: number, more?: Hands) => advance(ctx(null), id, hands(more));
const runs = () => all<RunRow>(sql`SELECT * FROM p_workflows_runs ORDER BY id`, s);
const later = (h: number) => { now = new Date(now.getTime() + h * HOUR); };
const steps = async (id: number) => (await stepRows(pluginDb(s), id)).map((r) => `${r.step_id} ${r.status}`);
const st = (id: string, kind: string, set: Record<string, string> = {}, arms?: Step['arms']): Step => ({ id, kind, set, ...(arms ? { arms } : {}) });
const note = (id: string, text = 'Hello') => st(id, 'op:addShiftNote', { text });
const notes = async () => (await all<{ body: string }>(sql`SELECT body FROM p_shift_notes_notes ORDER BY id`, s)).map((x) => x.body);
const rev = async (id: number) => Number((await flowRow(pluginDb(s), id))!.stamp);
const can = (who: number) => (p: string) => who === admin || p === 'reports' || p === 'workflows.admin';
async function made(steps: Step[], trigger: Flow['trigger'] = { kind: 'hand', set: { who: 'staff' } }, by = admin): Promise<number> {
	const c = await create(ctx(), { name: 'Test', flow: { trigger, steps, next: 90 } });
	if (!c.ok) throw new Error(c.message);
	const p = await publish(ctx(by), c.id, can(admin), await rev(c.id));
	if (!p.ok) throw new Error(p.message);
	return c.id;
}
let press = 0;
const begin = async (flow: number, said: Record<string, string> = {}) => {
	const r = await byHand(ctx(), flow, { press: `p${++press}`, admin: true, said: (k) => said[k] ?? '' });
	if (!r.ok) throw new Error(r.message);
	return r.run;
};

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-workflows'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	now = new Date();
	const staff = async (name: string, role: string, roleId: number | null = null) =>
		Number((await run(
			sql`INSERT INTO staff (email, password_hash, name, role, role_id, created_at) VALUES (${name + '@example.org'}, 'x', ${name}, ${role}, ${roleId}, ${now.toISOString()})`,
			s
		)).lastInsertRowid);
	admin = await staff('Sam', 'admin');
	helper = await staff(
		'Jo', 'staff',
		Number((await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Looks only', '["reports","workflows.admin"]', ${now.toISOString()})`, s)).lastInsertRowid)
	);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${now.toISOString()})`, s)).lastInsertRowid);
	model = await modelId('Camera A', 'Cameras', s);
	await addItems(model, 3, [], null, s);
	for (const id of ['shift-notes', 'workflows']) await setEnabled(id, true, admin, s);
});

describe('never twice', () => {
	it('one press sent twice, and two processes going on with one run, do each step once', async () => {
		const w = await made([note('s1'), note('s2', 'Second')]);
		const a = await byHand(ctx(), w, { press: 'same', admin: true, said: () => '' }), b = await byHand(ctx(), w, { press: 'same', admin: true, said: () => '' });
		expect(a).toEqual(b);
		const id = (a as { run: number }).run;
		await Promise.all([go(id), go(id), go(id)]);
		await go(id);
		expect(await notes()).toEqual(['Hello', 'Second']);
		expect((await runRow(pluginDb(s), id))!.status).toBe('done');
	});
	it('a step whose place can’t be kept is taken back whole: stopped in the middle, nothing of it stays', async () => {
		const w = await made([note('s1'), note('s2', 'Second')]), id = await begin(w);
		const c = ctx(null), real = c.core.operate!;
		// Somebody stops the run while its second step is being done.
		c.core.operate = async (op, args, who) => {
			const r = await real(op, args, who);
			if (args.text === 'Second') await run(sql`UPDATE p_workflows_runs SET status = 'cancelled' WHERE id = ${id}`, s);
			return r;
		};
		await advance(c, id, hands());
		expect(await notes()).toEqual(['Hello']);
	});
	it('goes on where it was when the program stopped, once nobody holds it any more', async () => {
		const w = await made([note('s1'), st('s2', 'wait', { n: '1', unit: 'hours' }), note('s3', 'After')]), id = await begin(w);
		await go(id);
		expect((await runRow(pluginDb(s), id))!.status).toBe('waiting');
		await go(id);
		expect(await notes()).toEqual(['Hello']);
		later(1.1);
		await run(sql`UPDATE p_workflows_runs SET status = 'running', lease = 'gone', lease_until = ${new Date(now.getTime() + 60_000).toISOString()} WHERE id = ${id}`, s);
		const waits = await get<{ spot: string }>(sql`SELECT spot FROM p_workflows_runs WHERE id = ${id}`, s);
		await go(id);
		expect(await notes()).toEqual(['Hello']);
		now = new Date(now.getTime() + 61_000);
		await go(id);
		expect(JSON.parse(waits!.spot).at).toBe('s3');
		expect(await notes()).toEqual(['Hello', 'After']);
	});
	it('a call that broke off is never made again by itself: the run asks a person', async () => {
		let calls = 0;
		const w = await made([st('s1', 'request', { method: 'POST', url: 'https://example.com/x', body: '{"a": 1}', tries: '5' }), note('s2')]);
		const id = await begin(w);
		// The program dies in the middle of the call: the line that it began is there, its end isn't.
		await run(sql`UPDATE p_workflows_runs SET status = 'running', begun = 1, lease = 'gone', lease_until = '2020-01-01T00:00:00.000Z' WHERE id = ${id}`, s);
		await run(sql`INSERT INTO p_workflows_steps (run_id, step_id, kind, title, status, began_at) VALUES (${id}, 's1', 'request', 'x', 'begun', ${now.toISOString()})`, s);
		const call: Hands['call'] = async () => { calls++; return { ok: true, status: 200, type: 'application/json', body: '{"ok":true}' }; };
		await go(id, { call });
		expect((await runRow(pluginDb(s), id))!.status).toBe('unsure');
		await go(id, { call });
		expect(calls).toBe(0);
		expect(await settle(ctx(), id, true)).toEqual({ ok: true });
		expect(await settle(ctx(), id, true)).toMatchObject({ ok: false });
		await go(id, { call });
		expect(calls).toBe(0);
		expect(await notes()).toEqual(['Hello']);
	});
	it('a POST that may have got there isn’t tried again; one that surely didn’t is, up to its limit', async () => {
		const flow = (method: string) => made([st('s1', 'request', { method, url: 'https://example.com/x', tries: '3' })]);
		let calls = 0;
		const maybe = await begin(await flow('POST')), call: Hands['call'] = async () => { calls++; return { ok: false, message: 'It didn’t answer in time.', sent: 'maybe' }; };
		for (let i = 0; i < 4; i++) { await go(maybe, { call }); later(0.1); }
		expect([calls, (await runRow(pluginDb(s), maybe))!.status]).toEqual([1, 'failed']);
		calls = 0;
		const keys: string[] = [], sure = await begin(await flow('POST'));
		for (let i = 0; i < 5; i++) {
			await go(sure, { call: async (_, o) => { calls++; keys.push(o.headers['idempotency-key']); return { ok: false, message: 'Nothing answers at that address.', sent: 'no' }; } });
			later(0.1);
		}
		expect([calls, (await runRow(pluginDb(s), sure))!.status, new Set(keys).size]).toEqual([3, 'failed', 1]);
	});
	it('one thing that happened starts it once, and its own doing never starts it again', async () => {
		const w = await made([note('s1', 'Again')], { kind: 'event', set: { events: 'shift-notes.added' } });
		await coreFor(admin, s).operate!('addShiftNote', { text: 'By hand' }, admin);
		later(0.01);
		for (let i = 0; i < 4; i++) { await tick(ctx(null), hands()); later(0.02); }
		expect(await notes()).toEqual(['By hand', 'Again']);
		expect((await runs()).filter((r) => Number(r.flow_id) === w)).toHaveLength(1);
	});
	it('two workflows that set each other off stop at once', async () => {
		await made([note('s1', 'A')], { kind: 'event', set: { events: 'shift-notes.added' } });
		await made([note('s1', 'B')], { kind: 'event', set: { events: 'shift-notes.added' } });
		await coreFor(admin, s).operate!('addShiftNote', { text: 'Start' }, admin);
		for (let i = 0; i < 8; i++) { await tick(ctx(null), hands()); later(0.02); }
		expect((await notes()).length).toBeLessThanOrEqual(5);
		expect((await runs()).every((r) => r.status === 'done')).toBe(true);
	});
	it('a schedule is due once, and one that was missed is made up once, or not at all after a day', async () => {
		const w = await made([note('s1')], { kind: 'schedule', set: { every: 'hour' } });
		later(1.01);
		await Promise.all([tick(ctx(null), hands()), tick(ctx(null), hands())]);
		await tick(ctx(null), hands());
		expect(await notes()).toHaveLength(1);
		later(5);
		await tick(ctx(null), hands());
		await tick(ctx(null), hands());
		expect(await notes()).toHaveLength(2);
		later(30);
		await tick(ctx(null), hands());
		expect(await notes()).toHaveLength(2);
		expect(Date.parse((await flowRow(pluginDb(s), w))!.next_at!)).toBeGreaterThan(now.getTime());
	});
});

describe('never more than its publisher may', () => {
	it('acts as whoever published it, by their role at that moment', async () => {
		const w = await made([
			st('s1', 'op:createBooking', {
				borrower_id: String(ada), pickup_at: new Date(now.getTime() + 24 * HOUR).toISOString(),
				return_at: new Date(now.getTime() + 48 * HOUR).toISOString(), lines: `[{"model_id": ${model}, "qty": 1}]`
			})
		]);
		const id = await begin(w);
		await go(id);
		expect((await runRow(pluginDb(s), id))!.error).toBe('');
		expect(await get(sql`SELECT staff_id FROM audit_log WHERE action = 'booking_created'`, s)).toEqual({ staff_id: admin });
		await run(sql`UPDATE p_workflows_versions SET published_by = ${helper}`, s);
		const no = await begin(w);
		await go(no);
		expect(await runRow(pluginDb(s), no)).toMatchObject({ status: 'failed', failed_step: 's1' });
		expect((await runRow(pluginDb(s), no))!.error).toContain('role doesn’t allow');
		expect(await all(sql`SELECT id FROM bookings`, s)).toHaveLength(1);
	});
	it('can’t be published with a step the publisher may not do, nor by a key', async () => {
		const c = await create(ctx(helper), { name: 'Mine', flow: { trigger: { kind: 'hand', set: { who: 'staff' } }, steps: [note('s1')], next: 2 } }) as { id: number };
		expect(await publish(ctx(helper), c.id, can(helper), 0)).toMatchObject({ ok: false, message: expect.stringContaining('Your role doesn’t allow this') });
		expect(await publish(ctx(null), c.id, () => true, 0)).toMatchObject({ ok: false });
		expect((await flowRow(pluginDb(s), c.id))!.status).toBe('draft');
	});
	it('turns itself off when its publisher has left, and does nothing', async () => {
		const w = await made([note('s1')]), id = await begin(w);
		await run(sql`UPDATE staff SET removed_at = ${now.toISOString()} WHERE id = ${admin}`, s);
		await go(id);
		expect(await notes()).toEqual([]);
		expect(await flowRow(pluginDb(s), w)).toMatchObject({ status: 'paused' });
		expect((await runRow(pluginDb(s), id))!.status).toBe('queued');
		expect(await resume(ctx(), w)).toMatchObject({ ok: false });
	});
});

describe('nothing while it is off', () => {
	it('paused: nothing starts, and a run waits where it is until it is on again', async () => {
		const w = await made([note('s1'), st('s2', 'wait', { n: '1', unit: 'hours' }), note('s3', 'After')]), id = await begin(w);
		await go(id);
		expect(await pause(ctx(), w)).toEqual({ ok: true });
		later(3);
		await tick(ctx(null), hands());
		await go(id);
		expect(await notes()).toEqual(['Hello']);
		expect(await byHand(ctx(), w, { press: 'x', admin: true, said: () => '' })).toMatchObject({ ok: false });
		expect(await startRun(ctx(), (await flowRow(pluginDb(s), w))!, { once: 'x', trigger: {} })).toBeNull();
		expect(await resume(ctx(), w)).toEqual({ ok: true });
		await tick(ctx(null), hands());
		expect(await notes()).toEqual(['Hello', 'After']);
	});
	it('turned off while a step is being done: that step is taken back', async () => {
		const w = await made([note('s1')]), id = await begin(w), c = ctx(null), real = c.core.operate!;
		c.core.operate = async (op, args, who) => { const r = await real(op, args, who); await run(sql`UPDATE p_workflows_flows SET status = 'paused' WHERE id = ${w}`, s); return r; };
		await advance(c, id, hands());
		// The switch-off was inside the same transaction here, so it went with it; what counts is that nothing was done.
		expect(await notes()).toEqual([]);
	});
	it('what happened while the plugin was off starts nothing when it is on again', async () => {
		await made([note('s1', 'Started')], { kind: 'event', set: { events: 'shift-notes.added' } });
		await tick(ctx(null), hands());
		await setEnabled('workflows', false, admin, s);
		await coreFor(admin, s).operate!('addShiftNote', { text: 'While off' }, admin);
		await setEnabled('workflows', true, admin, s);
		await tick(ctx(null), hands());
		expect(await notes()).toEqual(['While off']);
	});
	it('archived: its waiting runs are over', async () => {
		const w = await made([st('s1', 'wait', { n: '1', unit: 'hours' }), note('s2')]), id = await begin(w);
		await go(id);
		expect(await archive(ctx(), w, true)).toEqual({ ok: true, stopped: 1 });
		later(2);
		await go(id);
		expect([await notes(), (await runRow(pluginDb(s), id))!.status]).toEqual([[], 'cancelled']);
	});
});

describe('steps', () => {
	const arms = (yes: Step[], no: Step[]) => [{ key: 'yes', when: { join: 'all' as const, list: [{ left: '{{trigger.form.n}}', op: 'more', right: '5' }] }, steps: yes }, { key: 'no', steps: no }];
	it('condition: one way, then on together', async () => {
		const w = await made([st('s1', 'if', {}, arms([note('s2', 'Big')], [note('s3', 'Small')])), note('s4', 'Both')], { kind: 'hand', set: { who: 'staff', form: 'N | number | needed' } });
		expect(await byHand(ctx(), w, { press: 'x', admin: true, said: () => '' })).toMatchObject({ ok: false, field: 'n' });
		for (const n of ['9', '2']) await go(await begin(w, { n }));
		expect(await notes()).toEqual(['Big', 'Both', 'Small', 'Both']);
	});
	it('for each, repeat and go back end, whatever they are told', async () => {
		const id = await begin(await made([
			st('s1', 'op:listItems', {}), st('s2', 'each', { list: '{{s1.data}}', most: '2' }, [{ key: 'each', steps: [note('s3', '{{s2.number}} of {{s2.count}}')] }]),
			st('s4', 'repeat', { most: '3' }, [{ key: 'again', when: { join: 'all', list: [{ left: '{{s4.number}}', op: 'is', right: '99' }] }, steps: [note('s5', 'Round {{s4.number}}')] }]),
			note('s6', 'Back'), st('s7', 'jump', { to: 's6', most: '2' })
		]));
		await go(id);
		expect((await runRow(pluginDb(s), id))!).toMatchObject({ status: 'done', error: '' });
		expect(await notes()).toEqual(['1 of 2', '2 of 2', 'Round 1', 'Round 2', 'Round 3', 'Back', 'Back', 'Back']);
	});
	it('a failure goes to the Try around it with what went wrong; without one the run stops, and goes on from there', async () => {
		const bad = (id: string) => st(id, 'op:getBooking', { id: '{{trigger.form.n}}' });
		const w = await made(
			[note('s1'), st('s2', 'try', {}, [{ key: 'do', steps: [bad('s3')] }, { key: 'failed', steps: [note('s4', 'Caught: {{error.message}}')] }]), bad('s5'), note('s6', 'End')],
			{ kind: 'hand', set: { who: 'staff', form: 'N | number' } }
		);
		const id = await begin(w, { n: '77' });
		await go(id);
		expect((await notes())[1]).toMatch(/^Caught: .+/);
		expect(await runRow(pluginDb(s), id)).toMatchObject({ status: 'failed', failed_step: 's5' });
		await run(sql`INSERT INTO bookings (id, borrower_id, pickup_at, return_at, created_at) VALUES (77, ${ada}, '2027-01-01T10:00:00.000Z', '2027-01-02T10:00:00.000Z', '2027-01-01T10:00:00.000Z')`, s);
		expect(await retry(ctx(), id)).toEqual({ ok: true });
		await go(id);
		expect((await runRow(pluginDb(s), id))!.status).toBe('done');
		expect(await notes()).toHaveLength(3);
		expect(await steps(id)).toEqual(['s1 done', 's2 done', 's3 failed', 's4 done', 's5 failed', 's5 done', 's6 done']);
	});
	it('asks a person: only who it asked, the first answer counts, and no answer in time goes its own way', async () => {
		const ask = await made([
			st(
				's1', 'ask', { who: String(helper), title: 'All right?', n: '2', unit: 'days' },
				[{ key: 'yes', steps: [note('s2', 'Yes from {{s1.by}}')] }, { key: 'no', steps: [] }, { key: 'late', steps: [note('s3', 'Too late')] }]
			)
		]);
		const id = await begin(ask);
		await go(id);
		const row = (await stepRows(pluginDb(s), id))[0];
		expect(row.status).toBe('asked');
		const third = Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES ('t@example.org', 'x', 'Tia', 'staff', ${now.toISOString()})`, s)).lastInsertRowid);
		expect(await answer(ctx(third), id, Number(row.id), 'yes', '', false)).toMatchObject({ ok: false });
		expect(await answer(ctx(helper), id, Number(row.id), 'yes', 'Fine', false)).toEqual({ ok: true });
		expect(await answer(ctx(helper), id, Number(row.id), 'no', '', false)).toMatchObject({ ok: false });
		await go(id);
		// Asked of the administrators, a helper can't answer; asked of everybody, whoever is on the staff can.
		for (const [who, ok] of [['admins', false], ['staff', true]] as const) {
			const run = await begin(await made([st('s1', 'ask', { who, title: 'All right?', n: '2', unit: 'days' }, [{ key: 'yes', steps: [] }, { key: 'no', steps: [] }, { key: 'late', steps: [] }])]));
			await go(run);
			expect((await answer(ctx(third), run, Number((await stepRows(pluginDb(s), run))[0].id), 'yes', '', false)).ok, who).toBe(ok);
		}
		const silent = await begin(ask);
		await go(silent);
		later(49);
		await tick(ctx(null), hands());
		expect(await notes()).toEqual(['Yes from Jo', 'Too late']);
	});
	it('runs another one and hands it something; ten deep is the end', async () => {
		const child = await made([note('s1', 'Got {{trigger.given}}')], { kind: 'called', set: {} });
		const id = await begin(await made([st('s1', 'run', { flow: String(child), with: 'a hint' })]));
		await go(id);
		await tick(ctx(null), hands());
		expect(await notes()).toEqual(['Got a hint']);
		await run(sql`UPDATE p_workflows_runs SET depth = 10 WHERE id = ${id}`, s);
		const deep = await begin(await made([st('s1', 'run', { flow: String(child) })]));
		await run(sql`UPDATE p_workflows_runs SET depth = 10 WHERE id = ${deep}`, s);
		await go(deep);
		expect((await runRow(pluginDb(s), deep))!.error).toContain('at most 10');
	});
	it('an email without a way to send it says so and stops there', async () => {
		const id = await begin(await made([st('s1', 'email', { to: 'ada@example.org', subject: 'Hi', body: 'There' })]));
		await go(id);
		expect((await runRow(pluginDb(s), id))!.error).toContain('Email isn’t set up');
	});
	it('a secret header is sent and never written on the run’s page; an address can’t be led elsewhere', async () => {
		const secret = coreFor(null, s).seal('X-Key: abc123'), sent: Array<Record<string, string>> = [], urls: string[] = [];
		const id = await begin(
			await made(
				[st('s1', 'request', { method: 'POST', url: 'https://example.com/{{trigger.form.n}}', secret, body: '{"n": {{trigger.form.n}}}' })],
				{ kind: 'hand', set: { who: 'staff', form: 'N | text' } }
			),
			{ n: '@evil.test/../x' }
		);
		await go(id, { call: async (u, o) => { urls.push(u); sent.push(o.headers); return { ok: true, status: 200, type: 'application/json', body: '{"id": 5}' }; } });
		expect(sent[0]['x-key']).toBe('abc123');
		expect(new URL(urls[0]).host).toBe('example.com');
		expect(JSON.stringify(await stepRows(pluginDb(s), id))).not.toContain('abc123');
		expect(JSON.parse((await runRow(pluginDb(s), id))!.data).s1).toEqual({ status: 200, body: { id: 5 } });
		const bad = await create(ctx(), {
			name: 'X',
			flow: { trigger: { kind: 'hand', set: { who: 'staff' } }, steps: [st('s1', 'request', { method: 'GET', url: 'https://{{trigger.form.n}}/x' })], next: 2 }
		}) as { id: number };
		expect(await publish(ctx(), bad.id, () => true, 0)).toMatchObject({ ok: false });
	});
	it('only when: a run that needn’t go on is skipped, with why', async () => {
		const w = await made([note('s1', 'Matters')], {
			kind: 'event', set: { events: 'booking.created' },
			only: { join: 'all', list: [{ left: '{{trigger.booking.borrower_id}}', op: 'is', right: '999' }] }
		});
		await coreFor(admin, s).operate!(
			'createBooking',
			{ borrower_id: ada, pickup_at: new Date(now.getTime() + 24 * HOUR).toISOString(), return_at: new Date(now.getTime() + 48 * HOUR).toISOString(), lines: [{ model_id: model, qty: 1 }] },
			admin
		);
		later(0.01);
		await tick(ctx(null), hands());
		const r = (await runs()).filter((x) => Number(x.flow_id) === w);
		expect(r).toHaveLength(1);
		expect(r[0]).toMatchObject({ status: 'skipped', about: expect.stringContaining('Booking') });
		expect(await notes()).toEqual([]);
	});
	it('published again as it is, it stays the same version; changed, or by somebody else, it is the next', async () => {
		const w = await made([note('s1')]), number = async () => (await versions(pluginDb(s), w)).length;
		for (const [who, n] of [[admin, 1], [helper, 2], [helper, 2]] as const) {
			expect(await publish(ctx(who), w, can(admin), await rev(w))).toMatchObject({ ok: true });
			expect(await number()).toBe(n);
		}
	});
	it('what is about the connection, and not the program, is no step', async () => {
		const got = (await operations(s)).map((o) => o.op);
		for (const op of ['about', 'openapi', 'connect', 'signOut', 'getMe', 'getHome', 'arrangeHome', 'getSetup']) expect(got, op).not.toContain(op);
		expect(got).toContain('listItems');
	});
	it('stopping one, and going round 500 times in an hour turns it off', async () => {
		const w = await made([st('s1', 'wait', { n: '1', unit: 'hours' })]), id = await begin(w);
		await go(id);
		expect(await cancel(ctx(), id)).toEqual({ ok: true });
		expect((await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE entity = 'workflow' ORDER BY id DESC LIMIT 1`, s))[0].action).toBe('workflow_run_stopped');
		expect(await cancel(ctx(), id)).toMatchObject({ ok: false });
		const v = (await versions(pluginDb(s), w))[0].id;
		await run(
			sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) INSERT INTO p_workflows_runs (flow_id, version_id, once_key, status, starts, begun, spot, data, created_at, ended_at) SELECT ${w}, ${v}, 'x' || i, 'done', 'hand', 1, '{}', '{}', ${now.toISOString()}, ${now.toISOString()} FROM n`,
			s
		);
		await go(await begin(w));
		expect(await flowRow(pluginDb(s), w)).toMatchObject({ status: 'paused', paused_why: expect.stringContaining('500 times') });
	});
});

describe('its own life', () => {
	it('a draft is changed and undone while the published one runs; an old version can come back', async () => {
		const w = await made([note('s1', 'One')]);
		const c = await change(ctx(), w, 0, 'Changed the words', (f) => { every(f.steps)[0].set.text = 'Two'; return { ok: true, flow: f }; });
		expect(c).toMatchObject({ ok: true, rev: 1 });
		expect(await change(ctx(), w, 0, 'x', (f) => ({ ok: true, flow: f }))).toMatchObject({ ok: false, message: expect.stringContaining('Somebody changed') });
		await go(await begin(w));
		expect(await notes()).toEqual(['One']);
		expect(await undo(ctx(), w, -1)).toEqual({ ok: true, said: 'Changed the words' });
		expect(await undo(ctx(), w, -1)).toMatchObject({ ok: false });
		expect(await undo(ctx(), w, 1)).toEqual({ ok: true, said: 'Changed the words' });
		expect(await publish(ctx(), w, () => true, await rev(w))).toEqual({ ok: true, number: 2 });
		await go(await begin(w));
		const old = (await versions(pluginDb(s), w))[1];
		expect(await takeVersion(ctx(), w, old.id)).toEqual({ ok: true, number: 1 });
		await go(await begin(w));
		expect(await notes()).toEqual(['One', 'Two', 'Two']);
	});
	it('another system starts it with its secret, once for each key', async () => {
		const w = await made([note('s1', '{{trigger.given.text}}')], { kind: 'web', set: {} }), x = await newSecret(ctx(), w, () => true) as { secret: string };
		const call = (headers: Record<string, string>, body = '{"text":"From outside"}', method = 'POST') =>
			fromWeb({ ...ctx(null), settings: {}, url: new URL(`https://gear.test/in/workflows/start?w=${w}`), rest: '', terms: {}, program: '', method, body, headers });
		expect((await call({})).status).toBe(401);
		expect((await call({ authorization: 'Bearer wf_wrongwrongwrong' })).status).toBe(401);
		const auth = { authorization: `Bearer ${x.secret}`, 'idempotency-key': 'k1' };
		expect((await call(auth)).status).toBe(202);
		expect((await call(auth)).status).toBe(200);
		expect((await call({ authorization: auth.authorization }, '{')).status).toBe(400);
		for (let i = 0; i < 59; i++) await call({ authorization: auth.authorization });
		expect((await call({ authorization: auth.authorization })).status).toBe(429);
		expect(await get(sql`SELECT hook_hash FROM p_workflows_flows WHERE id = ${w} AND hook_hash LIKE ${'%' + x.secret + '%'}`, s)).toBeUndefined();
		await pause(ctx(), w);
		expect((await call({ ...auth, 'idempotency-key': 'k2' })).status).toBe(409);
	});
	it('takes the place of an automatic email, and leaves the others alone', async () => {
		const w = await made([note('s1', '{{trigger.subject}}')], { kind: 'email', set: { emails: 'workflows.failed,core.system_trouble', instead: 'yes' } });
		const { onEmail } = await import('../../src/plugins/workflows/engine');
		const e = { id: 'core.system_trouble', label: 'x', first: true, to: ['a@example.org'], subject: 'Trouble', text: 'x', bookingId: null, data: {}, secret: false };
		expect(await onEmail(ctx(null), e)).toBe('taken');
		expect(await onEmail(ctx(null), { ...e, id: 'workflows.failed' })).toBeUndefined();
		expect(await onEmail(ctx(null), { ...e, secret: true })).toBeUndefined();
		expect(await onEmail(ctx(null), { ...e, id: 'core.other' })).toBeUndefined();
		await tick(ctx(null), hands());
		expect(await notes()).toEqual(['Trouble']);
		await pause(ctx(), w);
		expect(await onEmail(ctx(null), e)).toBeUndefined();
	});
});

describe('papers', () => {
	it('a booking’s list and an issued invoice go with the email as PDFs, printed once', async () => {
		await setEnabled('pricing', true, admin, s);
		await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'smtp'), ('smtp_host', '127.0.0.1'), ('email_from', 'desk@example.org')`, s);
		const c = coreFor(admin, s),
			b = (await c.operate!(
				'createBooking',
				{ borrower_id: ada, pickup_at: new Date(now.getTime() + 24 * HOUR).toISOString(), return_at: new Date(now.getTime() + 48 * HOUR).toISOString(), lines: [{ model_id: model, qty: 2 }] },
				admin
			)) as { id: number };
		const inv = (await c.operate!('createInvoice', { booking_id: b.id }, admin)) as { id: number };
		const paper = (id: string, what: string, whose: number) => st(id, 'email', { to: 'ada@example.org', subject: 'Here it is', body: 'With this email.', paper: what, paper_id: String(whose) });
		const id = await begin(await made([paper('s1', 'getBookingList:pull', b.id), paper('s2', 'getInvoicePdf', inv.id)]));
		await go(id); await go(id);
		expect(await steps(id)).toEqual(['s1 done', 's2 done']);
		const kept = (await all<{ files: string }>(sql`SELECT files FROM email_outbox ORDER BY log_id`, s)).map((r) =>
			(JSON.parse(r.files) as Array<{ type: string; b64: string }>).map((a) => `${a.type} ${Buffer.from(a.b64, 'base64').subarray(0, 5)}`));
		expect(kept).toEqual([['application/pdf %PDF-'], ['application/pdf %PDF-']]);
	});
	it('whoever may not print a paper can’t publish a workflow that sends it, and one that is gone is said', async () => {
		await setEnabled('pricing', true, admin, s);
		const flow = { trigger: { kind: 'hand', set: { who: 'staff' } }, next: 9, steps: [st('s1', 'email', { to: 'a@example.org', subject: 'x', body: 'y', paper: 'getInvoicePdf', paper_id: '1' })] };
		const c = await create(ctx(), { name: 'Paper', flow }) as { id: number };
		expect(await publish(ctx(helper), c.id, can(helper), 0)).toMatchObject({ ok: false });
		const { problemsOf } = await import('../../src/plugins/workflows/store');
		expect((await problemsOf(ctx(helper), flow, can(helper))).map((p) => p.why.join(' ')).join(' ')).toContain('doesn’t allow printing this paper');
		expect(await problemsOf(ctx(), flow, () => true)).toEqual([]);
		await setEnabled('pricing', false, admin, s);
		expect((await problemsOf(ctx(), flow, () => true)).map((p) => p.why.join(' ')).join(' ')).toContain('isn’t here now');
	});
});

describe('once more, before its time', () => {
	const daily: Flow['trigger'] = { kind: 'schedule', set: { every: 'day', at: '09:00' } };
	const ask = (id: number, press: string, admin = true) => byHand(ctx(), id, { press, admin, said: () => '' });
	it('runs a scheduled one now, once for each press, and its next time stays', async () => {
		const w = await made([note('s1')], daily), next = (await flowRow(pluginDb(s), w))!.next_at;
		expect(next).toBeTruthy();
		const a = await ask(w, 'x'), b = await ask(w, 'x');
		expect(a).toEqual(b);
		await go((a as { run: number }).run);
		expect(await notes()).toEqual(['Hello']);
		expect((await flowRow(pluginDb(s), w))!.next_at).toBe(next);
	});
	it('not for somebody who may not publish, not while it is off, and not one that waits for an event', async () => {
		const w = await made([note('s1')], daily), e = await made([note('s1')], { kind: 'event', set: { events: 'booking.created' } });
		expect(await ask(w, 'a', false)).toMatchObject({ ok: false });
		expect(await ask(e, 'b')).toMatchObject({ ok: false });
		await pause(ctx(), w);
		expect(await ask(w, 'c')).toMatchObject({ ok: false });
		expect(await runs()).toEqual([]);
	});
});

describe('what trying says', () => {
	const tried = async (steps: Step[], can?: (p: string) => boolean) => {
		const { tryOut } = await import('../../src/plugins/workflows/tryout'),
			{ defsNow } = await import('../../src/plugins/workflows/store'),
			{ byKind } = await import('../../src/plugins/workflows/steps');
		const c = { ...ctx(), can: can ?? (() => true) };
		return tryOut(c, { id: 1, name: 'T' }, { trigger: { kind: 'hand', set: { who: 'staff' } }, steps, next: 90 }, byKind(await defsNow(c.core)), await c.core.operations!(), 'USD', {});
	};
	it('all of it in one sentence, and each email whole, with the name it goes to', async () => {
		const r = await tried([
			st('s1', 'email', { to: 'ada@example.org', subject: 'Hi', body: 'Line one\nLine two' }), st('s2', 'email', { to: 'new@example.org', subject: 'Hi', body: 'B' }),
			st('s3', 'notify', { who: 'staff', title: 'Look' }), note('s4')
		]);
		expect(r.sum).toMatch(/^It would send 2 emails, tell .+ “Look” and .+\.$/);
		expect(r.rows[0].would).toEqual({ kind: 'email', to: ['Ada Park <ada@example.org>'], title: 'Hi', text: 'Line one\nLine two' });
		expect(r.rows[1].would!.to).toEqual(['new@example.org']);
		expect(await notes()).toEqual([]);
		expect(await all(sql`SELECT id FROM email_outbox`, s).catch(() => [])).toEqual([]);
	});
	it('no name for somebody who may not see people', async () => {
		expect((await tried([st('s1', 'email', { to: 'ada@example.org', subject: 'Hi', body: 'B' })], (p) => p !== 'borrowers')).rows[0].would!.to).toEqual(['ada@example.org']);
	});
	it('which question ended it, when nothing would happen', async () => {
		const no = st('s1', 'if', {}, [{ key: 'yes', label: 'Yes', when: { join: 'all', list: [{ left: '1', op: 'is', right: '2' }] }, steps: [note('s2')] }, { key: 'no', label: 'No', steps: [] }]);
		expect((await tried([{ ...no, name: 'Is it late?' }])).sum).toBe('Right now it would do nothing: “Is it late?” comes out as No.');
	});
});

describe('the ready-made ones', () => {
	it('each can be published once what it asks for is filled in, and walks to its end with real records', async () => {
		const { TEMPLATES } = await import('../../src/plugins/workflows/templates');
		const { problemsOf, defsNow, parse } = await import('../../src/plugins/workflows/store');
		const { sampleFor, tryOut } = await import('../../src/plugins/workflows/tryout');
		const { byKind } = await import('../../src/plugins/workflows/steps');
		for (const id of [
			'pricing', 'portal', 'holds', 'incidents', 'supply', 'rooms', 'productions', 'certifications', 'insurance', 'vehicles', 'crew', 'crm',
			'mailbox', 'shift-notes', 'staffing', 'projects', 'tasks', 'keywords', 'assistant'
		]) await setEnabled(id, true, admin, s);
		await coreFor(admin, s).operate!(
			'createBooking',
			{ borrower_id: ada, pickup_at: new Date(now.getTime() + 24 * HOUR).toISOString(), return_at: new Date(now.getTime() + 48 * HOUR).toISOString(), lines: [{ model_id: model, qty: 1 }] },
			admin
		);
		await coreFor(admin, s).operate!('askTimeOff', { kind: 'vacation', from: '2027-06-01', to: '2027-06-03', note: 'A wedding' }, admin);
		const { id: supplier } = await coreFor(admin, s).operate!('addSupplier', { name: 'Harbor Rentals' }, admin) as { id: number };
		await coreFor(admin, s).operate!('addSupplierBill', { supplier_id: supplier, number: 'B-1', what: 'Lamps', billed_on: '2026-06-01', due_on: '2026-07-01', net_cents: 5000 }, admin);
		const c = ctx(), ops = await c.core.operations!(), defs = byKind(await defsNow(c.core)), wrong: string[] = [];
		expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
		const ready: Record<string, [string, string]> = {
			'gear-list': ['to', 'a@example.org'], 'gear-file': ['to', 'a@example.org'], 'deal-quoted': ['stage_id', '1'],
			'deal-accepted': ['stage_id', '1'], week: ['to', 'a@example.org'], 'pull-list': ['to', 'a@example.org'],
			'day-report': ['to', 'a@example.org'], 'money-week': ['to', 'a@example.org'], 'send-out': ['url', 'https://example.com/hook']
		};
		for (const t of TEMPLATES) {
			const f = parse(JSON.stringify(t.flow)), left = await problemsOf(c, f, () => true);
			expect(left.length > 0, `${t.id} says what it asks`).toBe(!!t.asks);
			const [key, value] = ready[t.id] ?? [];
			if (key) for (const x of every(f.steps)) if (x.set[key] === '') x.set[key] = value;
			wrong.push(...(await problemsOf(c, f, () => true)).map((p) => `${t.id}: ${p.title}: ${p.why.join(' ')}`));
			const r = await tryOut(c, { id: 1, name: t.title }, f, defs, ops, 'USD', await sampleFor(c, f, ops));
			wrong.push(...r.rows.filter((x) => x.how === 'failed').map((x) => `${t.id}: ${x.id} ${x.title}: ${x.says}`));
		}
		// What there is no record of here (an invoice, somebody asking for more time) can't be read in a try.
		expect(
			wrong.filter((w) => !/^(unpaid|paid|mail-sort|quote-seen|quote-yes|invoice-out|more-time|production|incident|subrental-back|quote-silent|quote-no|contract|van-|deal-)/.test(w))
		).toEqual([]);
		expect(wrong.filter((w) => /points at nothing|is empty\.|no condition/.test(w))).toEqual([]);
		expect(await all(sql`SELECT id FROM bookings`, s)).toHaveLength(1);
		expect(await notes()).toEqual([]);
	});
	it('every kind of record an event is about can be read, and has a list to take a sample from', async () => {
		const { readerName } = await import('../../src/plugins/workflows/offers');
		for (const p of PLUGINS) await setEnabled(p.id, true, admin, s);
		const c = coreFor(admin, s), ops = new Set((await c.operations!()).map((o) => o.op)), kinds = [...new Set((await c.events!()).map((e) => e.about).filter(Boolean))] as string[];
		expect(kinds.length).toBeGreaterThan(20);
		expect(
			kinds.filter((k) => { const one = readerName(k).slice(3); return !ops.has(readerName(k)) || ![`list${one}s`, `list${one}`, `list${one.replace(/y$/, 'ie')}s`].some((x) => ops.has(x)); })
		).toEqual([]);
	});
	it('only the first time for the same record: three things scanned out start it once', async () => {
		const w = await made([note('s1', 'Went out')], { kind: 'event', set: { events: 'gear.out', once: 'once' } });
		for (let i = 0; i < 3; i++) await coreFor(admin, s).audit('scan_out', 'booking', 5, { item: i });
		later(0.01);
		await tick(ctx(null), hands());
		expect((await runs()).filter((r) => Number(r.flow_id) === w)).toHaveLength(1);
		expect(await notes()).toEqual(['Went out']);
	});
});
