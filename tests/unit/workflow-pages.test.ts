// Workflows on their pages and in the API: what is saved, what leaves, and who may do what. The runs themselves are in
// workflow-engine.test.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource, useService } from '../../src/lib/server/plugins';
import type { ApiCall, PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { apiRoutes } from '../../src/plugins/workflows/api';
import { advance, stepRows } from '../../src/plugins/workflows/engine';
import type { Flow, Step } from '../../src/plugins/workflows/flow';
import { workflows } from '../../src/plugins/workflows/index';
import { flowRow, parse } from '../../src/plugins/workflows/store';
import { TEMPLATES } from '../../src/plugins/workflows/templates';
import { freshWhere } from '../fresh-db';

let s: Store, admin: number, helper: number;
type Json = Record<string, any>;
const base = (staffId: number | null) => ({ db: pluginDb(s), core: coreFor(staffId, s), settings: {}, now: new Date(), zone: 'America/New_York', staffId });
const page = (at: string, form: Record<string, string> = {}, who = admin): PageContext & { form: FormData } => {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, v);
	return { ...base(who), url: new URL(at, 'http://x/p/workflows/'), staffId: who, staffRole: who === admin ? 'admin' : 'staff', terms: {}, can: (p: string) => who === admin || p === 'workflows.use', form: f } as never;
};
const load = async (sub: string, at: string, who = admin) => (await workflows.pages![sub].load!(page(at, {}, who))) as Json;
const press = async (sub: string, action: string, form: Record<string, string>, at = '', who = admin) => (await workflows.pages![sub].actions![action](page(at, form, who))) as Json;
const KEY = ['workflows:read', 'workflows:write'], BOSS = [...KEY, 'workflows:manage'];
const api = async (op: string, i: { id?: number; body?: unknown; q?: string } = {}, scopes = BOSS, who: number | null = null) =>
	(await apiRoutes.find((r) => r.op === op)!.run({ ...base(who), origin: 'https://example.org' } as never, { id: i.id ?? null, query: new URLSearchParams(i.q ?? ''), body: i.body === undefined ? '' : JSON.stringify(i.body), may: (x: string) => scopes.includes(x), by: who === null ? { key: 1 } : {}, ...(who === null ? {} : { can: (p: string) => who === admin || p === 'workflows.use' }) } as unknown as ApiCall)) as { status: number; json: Json };
const st = (id: string, kind: string, set: Record<string, string> = {}, arms?: Step['arms']): Step => ({ id, kind, set, ...(arms ? { arms } : {}) });
const hand = (steps: Step[], set: Record<string, string> = {}): Flow => ({ trigger: { kind: 'hand', set: { who: 'staff', ...set } }, steps, next: 50 });
const draftOf = async (id: number) => parse((await flowRow(pluginDb(s), id))!.draft);
const made = async (flow: Flow) => { const r = await api('addWorkflow', { body: { name: 'Test', draft: flow } }); expect(r.status).toBe(201); return Number(r.json.id); };
const revOf = async (id: number) => Number((await api('getWorkflow', { id })).json.rev);
const live = async (flow: Flow) => { const id = await made(flow); expect((await api('publishWorkflow', { id, body: { rev: await revOf(id) } }, BOSS, admin)).status).toBe(200); return id; };

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-workflow-pages'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	const now = new Date().toISOString(), staff = async (name: string, role: string, roleId: number | null) => Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, role_id, created_at) VALUES (${name + '@example.org'}, 'x', ${name}, ${role}, ${roleId}, ${now})`, s)).lastInsertRowid);
	admin = await staff('Sam', 'admin', null);
	helper = await staff('Jo', 'staff', Number((await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Helper', '["workflows.use"]', ${now})`, s)).lastInsertRowid));
	for (const id of ['shift-notes', 'workflows']) await setEnabled(id, true, admin, s);
});

describe('building one on the page', () => {
	it('from nothing: a trigger, a step, its boxes, publish, and start it', async () => {
		const id = Number(/id=(\d+)/.exec((await press('new', 'make', { name: 'Tell the counter', kind: 'schedule' })).redirect)![1]);
		const at = `edit?id=${id}`, rev = async () => String((await flowRow(pluginDb(s), id))!.stamp);
		// Another way to start opens its own boxes; saved again it stays where it is.
		const hands = async () => press('edit', 'trigger', { kind: 'hand', rev: await rev(), 'b.who': 'staff', 'b.on': '', 'b.form': '' }, at);
		expect((await hands()).redirect).toContain('step=trigger');
		expect(await hands()).toMatchObject({ ok: true });
		expect((await press('edit', 'add', { kind: 'op:addShiftNote', place: 'start' }, at)).redirect ?? '').toContain('step=s1');
		expect(await press('edit', 'save', { step: 's1', rev: await rev(), 'b.text': 'Hello {{workflow.name}}', name: 'Leave a note' }, at)).toMatchObject({ ok: true });
		expect((await draftOf(id)).steps).toMatchObject([{ id: 's1', kind: 'op:addShiftNote', name: 'Leave a note', set: { text: 'Hello {{workflow.name}}' } }]);
		expect(await press('edit', 'publish', { rev: await rev() }, at)).toMatchObject({ ok: true, message: expect.stringMatching(/^Version 1 is on\. It starts: .+ It acts as you\.$/) });
		const run1 = Number(/run\?id=(\d+)/.exec((await press('start', 'start', { id: String(id), press: 'a' }, `start?id=${id}`)).redirect)![1]);
		// The press may be doing it already, and then this one leaves it alone.
		await advance(base(null), run1);
		await expect.poll(() => get(sql`SELECT body FROM p_shift_notes_notes`, s)).toEqual({ body: 'Hello Tell the counter' });
		await expect.poll(async () => (await load('run', `run?id=${run1}`)).status).toBe('done');
		const seen = await load('run', `run?id=${run1}`);
		expect(JSON.stringify(seen.steps)).toContain('Hello Tell the counter');
		// Somebody who only uses workflows sees that it went, not what went through it.
		const less = JSON.stringify(await load('run', `run?id=${run1}`, helper));
		expect(less).toContain('Leave a note');
		expect(less).not.toContain('Hello Tell');
	});
	it('a change made from an old page doesn’t wipe out a newer one', async () => {
		const id = await made(hand([st('s1', 'op:addShiftNote', { text: 'One' })])), at = `edit?id=${id}`, old = String((await flowRow(pluginDb(s), id))!.stamp);
		expect(await press('edit', 'save', { step: 's1', rev: old, 'b.text': 'Two' }, at)).toMatchObject({ ok: true });
		expect(await press('edit', 'save', { step: 's1', rev: old, 'b.text': 'Three' }, at)).toMatchObject({ ok: false });
		expect((await draftOf(id)).steps[0].set.text).toBe('Two');
	});
	it('a secret stays here: never on the page, never in a draft that leaves, and “kept” leaves it as it is', async () => {
		const id = await made(hand([st('s1', 'request', { method: 'POST', url: 'https://example.org/x', header: 'Authorization' })])), at = `edit?id=${id}&step=s1`;
		const rev = String((await flowRow(pluginDb(s), id))!.stamp);
		expect(await press('edit', 'save', { step: 's1', rev, 'b.method': 'POST', 'b.url': 'https://example.org/x', 'b.header': 'Authorization', 'b.secret': 'hunter2-hunter2' }, at)).toMatchObject({ ok: true });
		const sealed = (await draftOf(id)).steps[0].set.secret;
		expect(sealed).toBeTruthy();
		expect(sealed).not.toContain('hunter2');
		const seen = JSON.stringify(await load('edit', at)), out = (await api('getWorkflow', { id })).json;
		for (const t of [seen, JSON.stringify(out)]) { expect(t).not.toContain('hunter2'); expect(t).not.toContain(sealed); }
		expect(out.draft.steps[0].set.secret).toBe('kept');
		expect((await api('changeWorkflow', { id, body: { draft: out.draft, rev: out.rev } })).status).toBe(200);
		expect((await draftOf(id)).steps[0].set.secret).toBe(sealed);
		// One that says “kept” where there was none has none.
		const other = await made(hand([st('s1', 'request', { method: 'POST', url: 'https://example.org/x', secret: 'kept' })]));
		expect((await draftOf(other)).steps[0].set.secret).toBeUndefined();
	});
	it('what only an administrator may press is on the page’s own list', () => {
		expect(Object.fromEntries(Object.entries(workflows.pages!).map(([k, p]) => [k, [...(p.adminActions ?? [])].sort()]))).toEqual({ '': ['pause', 'resume'], edit: ['archive', 'delete', 'now', 'pause', 'publish', 'resume', 'secret'], runs: [], run: ['cancel', 'retry', 'settle'], templates: [], start: [], new: [] });
	});
	it('a new one is only made once somebody says what starts it', async () => {
		const n = async () => Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_workflows_flows`, s))!.n);
		expect((await load('new', 'new')).kinds.length).toBeGreaterThan(5);
		expect(await press('new', 'make', { name: 'X', kind: 'nothing' })).toMatchObject({ ok: false });
		expect(await n()).toBe(0);
		await press('new', 'make', { name: '', kind: 'schedule' });
		expect(await n()).toBe(1);
	});
	it('a ready-made one can be tried before it is taken, and turned on in one press by whoever may publish', async () => {
		const seen = await load('templates', 'templates?see=late&try=1');
		expect(seen.see.tried.sum).toMatch(/^Right now it would do nothing/);
		expect(seen.see.ready).toBe(true);
		expect(await get(sql`SELECT id FROM p_workflows_flows`, s)).toBeUndefined();
		expect((await load('templates', 'templates?see=late&try=1', helper)).see.ready).toBe(false);
		const id = Number(/id=(\d+)/.exec((await press('templates', 'use', { template: 'late', on: 'yes' })).redirect)![1]);
		expect((await flowRow(pluginDb(s), id))!.status).toBe('active');
		const theirs = Number(/id=(\d+)/.exec((await press('templates', 'use', { template: 'tomorrow', on: 'yes' }, '', helper)).redirect)![1]);
		expect((await flowRow(pluginDb(s), theirs))!.status).toBe('draft');
	});
	it('the list begins with three that need nothing filled in, and stops offering one that is taken', async () => {
		const ids = async () => ((await load('', '')).starters as Array<{ id: string; now: string }>).map((x) => x.id);
		const first = await ids();
		expect(first).toHaveLength(3);
		await press('templates', 'use', { template: first[0] });
		expect(await ids()).not.toContain(first[0]);
	});
	it('every ready-made one opens as a draft', async () => {
		for (const t of TEMPLATES) expect((await press('templates', 'use', { template: t.id })).redirect, t.id).toMatch(/^\/p\/workflows\/edit\?id=\d+/);
	});
});

describe('in the API', () => {
	it('publishing, trying and answering take a person; a key does the rest it is ticked for', async () => {
		const id = await made(hand([st('s1', 'op:addShiftNote', { text: 'Hi' })]));
		for (const [op, i] of [['publishWorkflow', { id, body: { rev: 0 } }], ['tryWorkflow', { id }]] as const) expect((await api(op, i)).json.error).toMatchObject({ code: 'refused', message: expect.stringMatching(/^Only a person can /) });
		expect((await api('tryWorkflow', { id }, KEY, helper)).json).toMatchObject({ starts: true, steps: [{ step: 's1' }] });
		expect(await get(sql`SELECT count(*) AS n FROM p_shift_notes_notes`, s)).toEqual({ n: 0 });
		await expect(api('publishWorkflow', { id, body: { note: 'x' } }, BOSS, admin)).rejects.toThrow('Send the `rev`');
		expect((await api('publishWorkflow', { id, body: { rev: 0 } }, BOSS, admin)).json).toMatchObject({ status: 'active', acts_as: admin });
		expect((await api('pauseWorkflow', { id })).json.status).toBe('paused');
		expect((await api('resumeWorkflow', { id })).json.status).toBe('active');
	});
	it('started with answers it asks for, and with nothing it doesn’t', async () => {
		const id = await live(hand([st('s1', 'op:addShiftNote', { text: '{{trigger.form.why}}' })], { form: 'Why | text | needed' }));
		await expect(api('startWorkflow', { id, body: { answers: { color: 'red' } } }, KEY)).rejects.toThrow('It doesn’t ask `color`. It asks why.');
		expect((await api('startWorkflow', { id }, KEY)).status).toBe(422);
		const r = await api('startWorkflow', { id, body: { answers: { why: 'A cable is missing' } } }, KEY);
		expect(r.status).toBe(201);
		await advance(base(null), r.json.id);
		expect(await get(sql`SELECT body FROM p_shift_notes_notes`, s)).toEqual({ body: 'A cable is missing' });
		// What went through it is for those who may turn workflows on and off.
		const less = (await api('getWorkflowRun', { id: r.json.id }, KEY)).json, all = (await api('getWorkflowRun', { id: r.json.id })).json;
		expect(less).toMatchObject({ status: 'done', trigger: null, steps: [{ step: 's1', input: null, output: null }] });
		expect(all.steps[0].input).toMatchObject({ text: 'A cable is missing' });
		expect((await api('listWorkflowRuns', { q: `workflow_id=${id}&status=done` }, KEY)).json.data).toHaveLength(1);
	});
	it('a question is answered by a person it asked, never by a key', async () => {
		const id = await live(hand([st('s1', 'ask', { who: 'admins', title: 'Is it so?', n: '1', unit: 'days' }, [{ key: 'yes', steps: [st('s2', 'op:addShiftNote', { text: 'Yes' })] }, { key: 'no', steps: [] }, { key: 'late', steps: [] }])]));
		const run1 = (await api('startWorkflow', { id }, KEY)).json.id;
		await advance(base(null), run1);
		const step_id = Number((await stepRows(pluginDb(s), run1)).find((r) => r.status === 'asked')!.id), body = { step_id, answer: 'yes' };
		expect((await api('answerWorkflowRun', { id: run1, body })).json.error.message).toMatch(/^Only a person can answer/);
		expect((await api('answerWorkflowRun', { id: run1, body }, KEY, helper)).status).toBe(409);
		expect((await api('answerWorkflowRun', { id: run1, body }, BOSS, admin)).status).toBe(200);
		await advance(base(null), run1);
		expect(await get(sql`SELECT body FROM p_shift_notes_notes`, s)).toEqual({ body: 'Yes' });
	});
	it('a drawing that can’t be read is refused whole, and a change needs the one it was made from', async () => {
		expect((await api('addWorkflow', { body: { name: 'X', draft: { steps: 'none' } } }).catch((e) => ({ status: 422, e }))).status).toBe(422);
		const id = await made(hand([]));
		await expect(api('changeWorkflow', { id, body: { draft: hand([]) } })).rejects.toThrow('Send the `rev`');
		const rev = (await api('getWorkflow', { id })).json.rev, to = (text: string) => api('changeWorkflow', { id, body: { draft: hand([st('s1', 'op:addShiftNote', { text })]), rev } });
		expect((await to('Mine')).status).toBe(200);
		expect((await to('From an old copy')).status).toBe(409);
		expect((await draftOf(id)).steps[0].set.text).toBe('Mine');
	});
	it('earlier versions come back as the draft; an archived one can go for good', async () => {
		const id = await live(hand([st('s1', 'op:addShiftNote', { text: 'First' })])), w = (await api('getWorkflow', { id })).json;
		w.draft.steps[0].set.text = 'Second';
		await api('changeWorkflow', { id, body: { draft: w.draft, rev: w.rev } });
		// Somebody else's change came in between: what was looked at isn't what would run, so nothing is published.
		expect((await api('publishWorkflow', { id, body: { rev: w.rev } }, BOSS, admin)).status).toBe(409);
		expect((await api('publishWorkflow', { id, body: { rev: await revOf(id) } }, BOSS, admin)).status).toBe(200);
		expect((await api('listWorkflowVersions', { id })).json.data.map((v: Json) => [v.number, v.live])).toEqual([[2, true], [1, false]]);
		expect((await api('takeWorkflowVersion', { id, body: { version: 1 } })).json).toMatchObject({ draft: { steps: [{ set: { text: 'First' } }] }, published: { steps: [{ set: { text: 'Second' } }] } });
		expect((await api('deleteWorkflow', { id })).status).toBe(409);
		await api('archiveWorkflow', { id });
		expect((await api('deleteWorkflow', { id })).status).toBe(200);
		expect((await api('getWorkflow', { id })).status).toBe(404);
	});
});

describe('Slack and Teams, for a step', () => {
	it.each(['slack', 'teams'])('%s: says a thing once for each source, escaped, and nothing without an address', async (id) => {
		await setEnabled(id, true, admin, s);
		const say = (text: string, source: string) => useService(id, 'post', { text, source }, null, s), n = async () => Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM ${sql.raw(`p_${id}_messages`)}`, s))!.n);
		expect(await say('Hi', 'a')).toBeNull();
		const url = id === 'slack' ? 'https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXX' : 'https://example.webhook.office.com/webhookb2/abc/IncomingWebhook/def/ghi';
		await run(sql`UPDATE plugin_state SET settings = ${JSON.stringify({ url: coreFor(1, s).seal(url) })} WHERE id = ${id}`, s);
		expect(await say('Hi <!channel>', 'b')).toEqual({ label: id === 'slack' ? 'Slack' : 'Teams' });
		await say('Hi <!channel>', 'b');
		expect(await n()).toBe(1);
		expect((await get<{ text: string }>(sql`SELECT text FROM ${sql.raw(`p_${id}_messages`)}`, s))!.text).not.toContain('<!channel>');
	});
});
