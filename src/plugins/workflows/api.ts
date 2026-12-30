// Workflows in the API: what the pages do, by the same rules. A draft is read and written whole, as the drawing it is.
// Publishing takes a person, since a workflow acts as whoever published it. A secret header never leaves: it reads
// “kept”, and sent back that way it stays as it is.
import { Bad, fault, fields, intField, intParam, listOf, mayAll, notFound, nullable, ok, oneOf, page, PAGE, paged, S, shape, textField } from '../../lib/api-kit.ts';
import type { ApiCall, ApiRoute, ApiScope, HookContext } from '../../lib/plugin-api.ts';
import { answer, cancel, eventOf, retry, runRow, settle, stepRows, type RunRow, type RunStatus } from './engine.ts';
import { EMPTY, every, readFlow, type Flow } from './flow.ts';
import { asksOf, byHand } from './starts.ts';
import type { StepDef } from './steps.ts';
import { closedEvents } from './reach.ts';
import * as store from './store.ts';
import { missingFor, PLUGIN_NAMES, TEMPLATES } from './templates.ts';
import { TRIGGERS } from './triggers.ts';
import { sampleFor, tryOut } from './tryout.ts';

const { F, ID, R } = store;
const USE = `${ID}.use`, MANAGE = `${ID}.admin`, KEPT = 'kept';
type Ctx = HookContext;

export const apiScopes: ApiScope[] = [
	{ key: 'workflows:read', label: 'Read workflows', hint: 'What they are made of and how each run went. Not what went through a run’s steps.', permission: USE },
	{
		key: 'workflows:write', label: 'Draft and start workflows',
		hint: 'Make and change drafts, which do nothing until a person publishes them, and start the ones made to be started by hand.',
		permission: USE
	},
	{
		key: 'workflows:manage', label: 'Turn workflows on and off',
		hint: 'Turn off, on again, archive and delete. Stop a run or go on with one, and read what went through its steps.', permission: MANAGE
	}
];

const STATES = ['draft', 'active', 'paused', 'archived'] as const,
	RUN_STATES = ['queued', 'running', 'waiting', 'asked', 'done', 'failed', 'cancelled', 'unsure', 'skipped'] as const,
	TELLS = ['both', 'bell', 'email', 'none'] as const;
const drawing = {
	type: 'object',
	description: '`trigger`: its `kind`, its boxes in `set`, and `only` for “Only when”. `steps`: each with an `id` like s1, its `kind`, its boxes in `set`, and `arms` (each a `key`, a `label`, `when` and its own `steps`) when it branches. A value goes into a box as {{trigger.id}} or {{s1.name}}.',
	properties: {
		trigger: { type: 'object', additionalProperties: true }, steps: listOf({ type: 'object', additionalProperties: true }),
		next: { type: 'integer', description: 'The number the next new step gets.' }
	},
	additionalProperties: true
};
const gap = { type: 'object', properties: { step: { type: 'string', description: 'Its id, or `trigger`.' }, title: S.str, why: listOf(S.str) } };
const flowProps = {
	id: S.id, name: S.str, about: S.str, status: { type: 'string', enum: STATES }, starts: {
		type: 'string', description: 'What starts the draft, or empty.'
	}, steps: { ...S.int, description: 'How many steps the draft has.' }, version: {
		...nullable(S.int), description: 'The version that is published.'
	}, changed: {
		...S.yes, description: 'The draft differs from what is published.'
	},
	paused_why: { type: 'string', description: 'Why it turned itself off.' }, acts_as: {
		...nullable(S.id), description: 'The member of staff who published it.'
	}, next_at: { ...nullable(S.time), description: 'When its schedule starts it next.' }, created_at: S.time, updated_at: S.time
};
const runProps = {
	id: S.id, workflow_id: S.id, workflow: S.str, version: S.int, status: {
		type: 'string', enum: RUN_STATES,
		description: '`asked` waits for a person’s answer. `unsure`: the program stopped in the middle of a call to another system. `skipped`: “Only when” wasn’t so.'
	}, starts: S.str,
	about: {
		...nullable({ type: 'object', properties: { kind: S.str, id: S.id } }), description: 'The record it is about.'
	}, started_by: nullable(S.id), parent_run_id: nullable(S.id), error: S.str, created_at: S.time, ended_at: nullable(S.time), wake_at: {
		...nullable(S.time), description: 'When it goes on by itself.'
	}
};
export const apiSchemas = {
	Workflow: { type: 'object', properties: flowProps },
	WorkflowWhole: {
		type: 'object',
		properties: {
			...flowProps, rev: { ...S.int, description: 'Goes up with each change. Send it with yours, so nobody’s change is lost.' },
			tell: { type: 'string', enum: TELLS }, draft: drawing, published: { ...drawing, nullable: true },
			not_ready: { ...listOf(gap), description: 'What still stands between the draft and publishing it.' }
		}
	},
	NewWorkflow: {
		type: 'object', required: ['name'],
		properties: {
			name: { type: 'string', maxLength: 100 }, about: { type: 'string', maxLength: 500, description: 'What it is for.' },
			template: { type: 'string', description: 'The `id` of a ready-made one to begin with.' },
			draft: { ...drawing, description: 'Or the whole drawing. A template’s place is taken by it.' }
		}
	},
	WorkflowChange: {
		type: 'object',
		properties: {
			name: { type: 'string', maxLength: 100 }, about: { type: 'string', maxLength: 500 },
			tell: { type: 'string', enum: TELLS, description: 'Who hears when it fails: a notice, an email, both or neither.' }, draft: drawing,
			rev: { type: 'integer', description: 'The `rev` you changed. Needed with `draft`.' }
		}
	},
	WorkflowNote: {
		type: 'object', required: ['rev'],
		properties: {
			rev: { ...S.int, description: 'The `rev` of the draft that was looked at. When somebody changed it since, it is refused.' },
			note: { type: 'string', maxLength: 300, description: 'What changed in this version.' }
		}
	},
	WorkflowVersion: { type: 'object', properties: { id: S.id, number: S.int, note: S.str, published_by: nullable(S.id), at: S.time, live: S.yes } },
	WorkflowVersions: { type: 'object', properties: { data: listOf(shape('WorkflowVersion')) } },
	WorkflowVersionChoice: { type: 'object', required: ['version'], properties: { version: { type: 'integer', description: 'The `number` of the version.' } } },
	WorkflowSecret: {
		type: 'object',
		properties: { address: { type: 'string', description: 'Where the other system posts.' }, secret: { type: 'string', description: 'Sent as `Authorization: Bearer …`. It is said this once.' } }
	},
	WorkflowStart: {
		type: 'object',
		properties: {
			answers: { type: 'object', additionalProperties: true, description: 'What it asks first, by the key each question has in `asks`.' },
			kind: { type: 'string', maxLength: 40, description: 'What it is about, for one whose button stands on such a page: `booking`, `item`, `invoice` and so on.' },
			record_id: { type: 'integer', description: 'And which.' }
		}
	},
	WorkflowTry: {
		type: 'object',
		properties: {
			starts: { ...S.yes, description: 'Whether “Only when” lets it start.' }, why: listOf(S.str), end: S.str,
			sum: { ...S.str, description: 'All of it in one sentence.' },
			steps: listOf({ type: 'object', properties: { step: S.str, title: S.str, how: { type: 'string', enum: ['done', 'would', 'failed'] }, says: S.str, would: {
				type: 'object', nullable: true, description: 'What it would do outside this answer, whole: an email with its words, a notice, a change.', properties: {
					kind: { type: 'string', enum: ['email', 'notice', 'question', 'chat', 'call', 'change', 'start', 'wait'] }, to: listOf(S.str), title: S.str, text: S.str, paper: nullable(S.str)
				}
			} } })
		}
	},
	WorkflowRun: { type: 'object', properties: runProps },
	WorkflowRunWhole: {
		type: 'object',
		properties: {
			...runProps,
			trigger: { type: 'object', nullable: true, additionalProperties: true, description: 'What it started with. Null without “Turn workflows on and off”.' },
			steps: listOf({
				type: 'object',
				properties: {
					id: S.id, step: S.str, kind: S.str, title: S.str, turn: { type: 'string', description: 'Which time round, inside a loop.' },
					status: { type: 'string', enum: ['begun', 'asked', 'done', 'failed'] }, error: S.str,
					input: { nullable: true, description: 'What went in. Null without “Turn workflows on and off”.' },
					output: { nullable: true, description: 'What came out, by the same rule.' }, began_at: S.time, ended_at: nullable(S.time)
				}
			})
		}
	},
	WorkflowAnswer: {
		type: 'object', required: ['step_id', 'answer'],
		properties: {
			step_id: { type: 'integer', description: 'The `id` of the step whose status is `asked`.' },
			answer: { type: 'string', enum: ['yes', 'no'] }, note: { type: 'string', maxLength: 500 }
		}
	},
	WorkflowSettle: { type: 'object', required: ['arrived'], properties: { arrived: { type: 'boolean', description: 'true: the call got there, go on after it. false: it didn’t, make it again.' } } },
	WorkflowParts: { type: 'object', properties: { triggers: listOf(shape('WorkflowPart')), steps: listOf(shape('WorkflowPart')) } },
	WorkflowPart: {
		type: 'object',
		properties: {
			kind: S.str, label: S.str, does: S.str, group: S.str,
			boxes: listOf({ type: 'object', properties: { key: S.str, label: S.str, type: S.str, required: S.yes, options: listOf({ type: 'object', properties: { value: S.str, label: S.str } }) } }),
			gives: listOf({ type: 'object', properties: { path: S.str, label: S.str } })
		}
	},
	WorkflowTemplates: {
		type: 'object',
		properties: {
			data: listOf({ type: 'object', properties: { id: S.str, group: S.str, title: S.str, does: S.str, missing: { ...listOf(S.str), description: 'Plugins it needs that aren’t installed.' } } })
		}
	}
};

const read = (t: string): unknown => { try { return JSON.parse(t); } catch { return null; } };
/** A drawing as it leaves: whether there is a secret, never what it is. */
const shown = (f: Flow): Flow => { const out = structuredClone(f); for (const s of every(out.steps)) if (s.set.secret) s.set.secret = KEPT; return out; };
/** A drawing as it came in: new secrets are sealed, and one that says “kept” is the one that step has. */
function taken(ctx: Ctx, sent: unknown, was: Flow): { flow: Flow; typed: string[] } {
	const r = readFlow(sent);
	if (!r.ok) throw new Bad(r.message, 'draft');
	const had = new Map(every(was.steps).map((s) => [s.id, s.set.secret])), typed: string[] = [];
	for (const s of every(r.flow.steps)) {
		if (!s.set.secret) continue;
		const old = had.get(s.id);
		if (s.set.secret === KEPT) { if (old) s.set.secret = old; else delete s.set.secret; continue; }
		const no = ctx.core.secretsProblem();
		if (no) throw new Bad(no, 'draft');
		s.set.secret = ctx.core.seal(s.set.secret.slice(0, 2000));
		typed.push(s.set.secret);
	}
	return { flow: r.flow, typed };
}
/** A key's own number goes on the activity record with what it did. */
const by = (ctx: Ctx, call: ApiCall): Ctx => ({ ...ctx, core: { ...ctx.core, audit: (action, entity, id, data) => ctx.core.audit(action, entity, id, { ...(data ?? {}), ...call.by }) } });

const brief = (r: store.FlowRow & { number: number | null }) => {
	const f = store.parse(r.draft);
	return {
		id: Number(r.id), name: r.name, about: r.about, status: r.status, starts: f.trigger.kind, steps: every(f.steps).length,
		version: r.number === null ? null : Number(r.number), changed: !!Number(r.changed), paused_why: r.paused_why,
		acts_as: r.published_by === null ? null : Number(r.published_by), next_at: r.next_at, created_at: r.created_at, updated_at: r.updated_at
	};
};
const FLOW = `SELECT f.*, v.number FROM ${F} f LEFT JOIN ${store.V} v ON v.id = f.version_id`;
const gone = () => notFound('workflow');
const can = (call: ApiCall) => call.can ?? (() => false);
async function whole(ctx: Ctx, call: ApiCall, id: number, status = 200) {
	const r = await ctx.db.get<store.FlowRow & { number: number | null }>(`${FLOW} WHERE f.id = ?`, id);
	if (!r) return gone();
	const f = store.parse(r.draft), v = await store.versionRow(ctx.db, r.version_id);
	// A key is nobody, so only what isn't filled in can be said, not what a role doesn't allow.
	const left = await store.problemsOf(ctx, f, call.can ?? (() => true));
	return ok(
		{ ...brief(r), rev: Number(r.stamp), tell: r.tell, draft: shown(f), published: v ? shown(store.parse(v.flow)) : null, not_ready: left.map((x) => ({ step: x.id, title: x.title, why: x.why })) },
		status
	);
}
/** What was done to a workflow, answered with how it is now; or why not. */
async function done(ctx: Ctx, call: ApiCall, r: { ok: true } | { ok: false; message: string }) {
	if (r.ok) return whole(ctx, call, call.id!);
	return r.message === store.GONE ? gone() : fault(409, 'refused', r.message);
}
const RUN = `SELECT r.*, f.name, v.number FROM ${R} r JOIN ${F} f ON f.id = r.flow_id JOIN ${store.V} v ON v.id = r.version_id`;
/** The events this person or key may not know of. */
const closedTo = (ctx: Ctx, call: ApiCall) => closedEvents(ctx.core, (p) => mayAll(call, [p]));
const runBrief = (r: RunRow & { name: string; number: number }, closed: Set<string>) =>
	({
		id: Number(r.id), workflow_id: Number(r.flow_id), workflow: r.name, version: Number(r.number), status: r.status, starts: r.starts,
		about: r.about_kind && r.about_id && !closed.has(eventOf(r)) ? { kind: r.about_kind, id: Number(r.about_id) } : null,
		started_by: r.started_by === null ? null : Number(r.started_by), parent_run_id: r.parent_run === null ? null : Number(r.parent_run),
		error: r.error, created_at: r.created_at, ended_at: r.ended_at, wake_at: r.wake_at
	});
async function runWhole(ctx: Ctx, call: ApiCall, id: number, status = 200) {
	const r = await ctx.db.get<RunRow & { name: string; number: number }>(`${RUN} WHERE r.id = ?`, id);
	if (!r) return notFound('run');
	const closed = await closedTo(ctx, call), may = call.may('workflows:manage') && !closed.has(eventOf(r));
	return ok({
		...runBrief(r, closed), trigger: may ? ((read(r.data) as { trigger?: unknown } | null)?.trigger ?? null) : null,
		steps: (await stepRows(ctx.db, id)).slice(0, 1000).map((s) =>
			({
				id: Number(s.id), step: s.step_id, kind: s.kind, title: s.title, turn: s.turn, status: s.status, error: s.error,
				input: may ? read(s.input) : null, output: may ? read(s.output) : null, began_at: s.began_at, ended_at: s.ended_at
			}))
	}, status);
}
const onRun = async (ctx: Ctx, call: ApiCall, how: () => Promise<{ ok: true } | { ok: false; message: string }>) => {
	if (!(await runRow(ctx.db, call.id!))) return notFound('run');
	const r = await how();
	return r.ok ? runWhole(ctx, call, call.id!) : fault(409, 'refused', r.message);
};
const personOnly = (what: string) => fault(409, 'refused', `Only a person can ${what}. Do it signed in from an app, or on the page.`);
const part = (d: Pick<StepDef, 'kind' | 'label' | 'does' | 'boxes' | 'gives'> & { group?: string }) =>
	({
		kind: d.kind, label: d.label, does: d.does, group: d.group ?? '',
		boxes: d.boxes.map((b) => ({ key: b.key, label: b.label, type: b.type, required: !!b.required, options: (b.options ?? []).map((x) => ({ value: x.value, label: x.label })) })),
		gives: d.gives.map((g) => ({ path: g.path, label: g.label }))
	});

const LATER = 'It goes on within a minute.';
const WF = 'The workflow.', RUN_ID = 'The run.';
/** Everything the pages do, for a program. */
export const apiRoutes: ApiRoute[] = [
	{
		op: 'listWorkflows', method: 'GET', path: '/workflows', scope: 'workflows:read', summary: 'Every workflow', description: 'From the Workflows plugin (404 while it isn’t installed).', ok: {
			status: 200, schema: 'Workflow', list: true
		},
		query: [{ name: 'status', type: 'string', description: 'Only these. Archived ones come only when asked for.', values: STATES }, ...PAGE],
		async run(ctx, { query }) {
			const { limit, after, since } = page(query), status = oneOf(query, 'status', STATES);
			const rows = await ctx.db.all<store.FlowRow & { number: number | null }>(
				`${FLOW} WHERE f.id > ? AND ${status ? 'f.status = ?' : "f.status <> 'archived'"}${since ? ' AND f.updated_at >= ?' : ''} ORDER BY f.id LIMIT ?`,
				after, ...(status ? [status] : []), ...(since ? [since] : []), limit + 1
			);
			return ok(paged(rows.map(brief), limit));
		}
	},
	{
		op: 'getWorkflow', method: 'GET', path: '/workflows/{id}', scope: 'workflows:read', idOf: WF, summary: 'One workflow, with its draft',
		ok: { status: 200, schema: 'WorkflowWhole' }, run: (ctx, call) => whole(ctx, call, call.id!)
	},
	{
		op: 'addWorkflow', method: 'POST', path: '/workflows', scope: 'workflows:write', writes: true, summary: 'Make a workflow', description: 'A draft: it does nothing until a person publishes it. Empty, from a ready-made one, or as you send it.', body: 'NewWorkflow', ok: { status: 201, schema: 'WorkflowWhole' },
		async run(ctx, call) {
			const v = fields(call.body, ['name', 'about', 'template', 'draft']),
				name = textField(v, 'name', 100, true)!,
				about = textField(v, 'about', 500),
				t = v.template === undefined ? undefined : TEMPLATES.find((x) => x.id === v.template);
			if (v.template !== undefined && !t) throw new Bad('No ready-made workflow has that `template`.', 'template');
			const flow = v.draft === undefined ? (t ? structuredClone(t.flow) : undefined) : taken(ctx, v.draft, EMPTY).flow;
			const r = await store.create(by(ctx, call), { name, about: about ?? t?.does, flow });
			return r.ok ? whole(ctx, call, r.id, 201) : fault(409, 'refused', r.message);
		}
	},
	{
		op: 'changeWorkflow', method: 'PATCH', path: '/workflows/{id}', scope: 'workflows:write', writes: true, undoes: true, idOf: WF, summary: 'Change a workflow’s draft, name or purpose', description: 'What runs is the published version, and it stays as it is. A changed draft can be undone on its page.', body: 'WorkflowChange', ok: { status: 200, schema: 'WorkflowWhole' },
		async run(ctx, call) {
			const v = fields(call.body, ['name', 'about', 'tell', 'draft', 'rev']), name = textField(v, 'name', 100), about = textField(v, 'about', 500), rev = intField(v, 'rev', 0, 2_000_000_000, null);
			if (v.tell !== undefined && !TELLS.includes(v.tell as store.Tell)) throw new Bad(`\`tell\` is one of ${TELLS.join(', ')}.`, 'tell');
			if (name === '') throw new Bad('`name` can’t be empty.', 'name');
			if (v.draft !== undefined && rev === null) throw new Bad('Send the `rev` you changed with `draft`.', 'rev');
			return ctx.core.transaction(async () => {
				const row = await store.flowRow(ctx.db, call.id!);
				if (!row) return gone();
				if (row.version_id && (name !== undefined || about !== undefined || v.tell !== undefined) && !call.may('workflows:manage')) return fault(
					409, 'refused',
					'It was published, and its name, what it is for and who hears when it fails count at once: that needs `workflows:manage`.'
				);
				if (v.draft !== undefined) {
					const t = taken(ctx, v.draft, store.parse(row.draft));
					const r = await store.change(ctx, call.id!, rev, 'Changed from another program', (f) => ({ ok: true, flow: { ...t.flow, next: Math.max(t.flow.next, f.next) } }), t.typed);
					if (!r.ok) return fault(409, 'refused', r.message);
				}
				if (name !== undefined || about !== undefined || v.tell !== undefined) await store.describe(by(ctx, call), call.id!, { name, about, tell: v.tell as store.Tell | undefined }, true);
				return whole(ctx, call, call.id!);
			});
		}
	},
	{
		op: 'publishWorkflow', method: 'POST', path: '/workflows/{id}/publish', scope: 'workflows:manage', writes: true, undoes: true, idOf: WF, summary: 'Publish a draft and turn it on', description: 'For a person signed in from an app: the workflow acts as them from now on. A key is nobody, so it is refused.', body: 'WorkflowNote', ok: { status: 200, schema: 'WorkflowWhole' },
		async run(ctx, call) {
			const v = fields(call.body, ['rev', 'note']), rev = intField(v, 'rev', 0, 2_000_000_000, null), note = textField(v, 'note', 300) ?? '';
			if (rev === null) throw new Bad('Send the `rev` of the draft you looked at.', 'rev');
			if (ctx.staffId === null) return personOnly('publish a workflow, since it acts as them');
			return done(ctx, call, await store.publish(by(ctx, call), call.id!, can(call), rev, note));
		}
	},
	{
		op: 'pauseWorkflow', method: 'POST', path: '/workflows/{id}/pause', scope: 'workflows:manage', writes: true, undoes: true, idOf: WF,
		summary: 'Turn a workflow off', description: 'Nothing starts, and a run that is under way waits until it is on again.',
		ok: { status: 200, schema: 'WorkflowWhole' },
		run: async (ctx, call) => ((await store.flowRow(ctx.db, call.id!)) ? done(ctx, call, await store.pause(by(ctx, call), call.id!)) : gone())
	},
	{
		op: 'resumeWorkflow', method: 'POST', path: '/workflows/{id}/resume', scope: 'workflows:manage', writes: true, undoes: true, idOf: WF,
		summary: 'Turn a workflow on again', description: 'As it was published, acting as whoever published it.',
		ok: { status: 200, schema: 'WorkflowWhole' }, run: async (ctx, call) => done(ctx, call, await store.resume(by(ctx, call), call.id!))
	},
	{
		op: 'archiveWorkflow', method: 'POST', path: '/workflows/{id}/archive', scope: 'workflows:manage', writes: true, undoes: true, idOf: WF,
		summary: 'Archive a workflow', description: 'Off, out of the list, and its runs that weren’t over are stopped.',
		ok: { status: 200, schema: 'WorkflowWhole' },
		run: async (ctx, call) => done(ctx, call, await store.archive(by(ctx, call), call.id!, true))
	},
	{
		op: 'restoreWorkflow', method: 'POST', path: '/workflows/{id}/restore', scope: 'workflows:manage', writes: true, undoes: true, idOf: WF,
		summary: 'Bring an archived workflow back', description: 'It comes back turned off.', ok: { status: 200, schema: 'WorkflowWhole' },
		run: async (ctx, call) => done(ctx, call, await store.archive(by(ctx, call), call.id!, false))
	},
	{
		op: 'deleteWorkflow', method: 'DELETE', path: '/workflows/{id}', scope: 'workflows:manage', writes: true, undoes: true, idOf: WF, summary: 'Delete an archived workflow', description: 'With its versions and its runs, for good. Answers how it was.', ok: { status: 200, schema: 'WorkflowWhole' },
		async run(ctx, call) {
			const was = await whole(ctx, call, call.id!), r = was.status === 200 ? await store.removeFlow(by(ctx, call), call.id!) : null;
			return !r || r.ok ? was : fault(409, 'refused', r.message);
		}
	},
	{
		op: 'listWorkflowVersions', method: 'GET', path: '/workflows/{id}/versions', scope: 'workflows:read', idOf: WF, summary: 'What was published before', description: 'The newest first.', ok: {
			status: 200, schema: 'WorkflowVersions'
		},
		async run(ctx, { id }) {
			const row = await store.flowRow(ctx.db, id!);
			return row
				? ok({ data: (await store.versions(ctx.db, id!)).map((v) =>
					({
						id: Number(v.id), number: Number(v.number), note: v.note, published_by: v.published_by === null ? null : Number(v.published_by),
						at: v.at, live: Number(row.version_id) === Number(v.id)
					})) })
				: gone();
		}
	},
	{
		op: 'takeWorkflowVersion', method: 'POST', path: '/workflows/{id}/take-version', scope: 'workflows:write', writes: true, undoes: true, idOf: WF, summary: 'Put an earlier version in place of the draft', description: 'It runs only once it is published.', body: 'WorkflowVersionChoice', ok: { status: 200, schema: 'WorkflowWhole' },
		async run(ctx, call) {
			const n = intField(fields(call.body, ['version']), 'version', 1, 2_000_000_000, null);
			if (n === null) throw new Bad('Say which `version`.', 'version');
			if (!(await store.flowRow(ctx.db, call.id!))) return gone();
			const v = (await store.versions(ctx.db, call.id!)).find((x) => Number(x.number) === n);
			return v ? done(ctx, call, await store.takeVersion(ctx, call.id!, Number(v.id))) : fault(422, 'invalid', 'It has no such version.', 'version');
		}
	},
	{
		op: 'newWorkflowSecret', method: 'POST', path: '/workflows/{id}/secret', scope: 'workflows:manage', writes: true, undoes: true, tool: false, idOf: WF, summary: 'A new secret for the address another system posts to', description: 'The one before stops working at once. It is said this once, and never kept: only its fingerprint is. For one that is published, only somebody who may do all it does gets a new one, signed in from an app: whoever has the secret makes it act as its publisher.', ok: {
			status: 201, schema: 'WorkflowSecret'
		},
		async run(ctx, call) {
			const r = await store.newSecret(by(ctx, call), call.id!, can(call));
			if (!r.ok) return r.message === store.GONE ? gone() : fault(409, 'refused', r.message);
			return ok({ address: `${ctx.origin}/in/workflows/start?w=${call.id}`, secret: r.secret }, 201);
		}
	},
	{
		op: 'tryWorkflow', method: 'POST', path: '/workflows/{id}/try', scope: 'workflows:write', idOf: WF, summary: 'Try a draft', description: 'For a person signed in from an app, with what they may see. It reads for real and changes, sends and calls nothing: it says what each step would do.', ok: { status: 200, schema: 'WorkflowTry' },
		async run(ctx, call) {
			if (ctx.staffId === null) return personOnly('try a workflow, since it shows what they may see');
			const row = await store.flowRow(ctx.db, call.id!);
			if (!row) return gone();
			const f = store.parse(row.draft), ops = (await ctx.core.operations?.()) ?? [], defs = new Map((await store.defsNow(ctx.core)).map((d) => [d.kind, d]));
			const t = await tryOut(
				{ ...ctx, can: can(call) }, { id: Number(row.id), name: row.name }, f, defs, ops, (await ctx.core.currency?.()) ?? 'USD',
				await sampleFor({ ...ctx, can: can(call) }, f, ops)
			);
			return ok({
				starts: t.starts, why: t.why, end: t.end, sum: t.sum,
				steps: t.rows.map((r) => ({ step: r.id, title: r.title, how: r.how, says: r.says, would: r.would ? { ...r.would, paper: r.would.paper ?? null } : null }))
			});
		}
	},
	{
		op: 'startWorkflow', method: 'POST', path: '/workflows/{id}/start', scope: 'workflows:write', writes: true, idOf: WF, summary: 'Start a workflow by hand', description: `For one that is on and starts “By hand”, or on a schedule: that one runs once more, before its time, for a key with \`workflows:manage\`. ${LATER} Send an \`Idempotency-Key\`, so a call that is made twice starts it once.`, body: 'WorkflowStart', ok: {
			status: 201, schema: 'WorkflowRunWhole'
		},
		async run(ctx, call) {
			const v = call.body.trim() && call.body.trim() !== '{}' ? fields(call.body, ['answers', 'kind', 'record_id']) : {}, answers = v.answers ?? {};
			if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw new Bad('`answers` is one object.', 'answers');
			const flow = await store.flowRow(ctx.db, call.id!), live = flow && (await store.versionRow(ctx.db, flow.version_id)), keys = live ? asksOf(live.flow).map((a) => a.key) : [];
			if (!flow) return gone();
			const odd = Object.keys(answers).find((k) => !keys.includes(k));
			if (live && odd !== undefined) throw new Bad(keys.length ? `It doesn’t ask \`${odd.slice(0, 40)}\`. It asks ${keys.join(', ')}.` : 'It asks nothing first.', 'answers');
			const kind = v.kind === undefined ? '' : String(v.kind),
				r = await byHand(by(ctx, call), call.id!, {
					press: crypto.randomUUID(), kind, about: intField(v, 'record_id', 1, 2_000_000_000, null), admin: call.may('workflows:manage'),
					said: (k) => { const x = (answers as Record<string, unknown>)[k]; return x === undefined || x === null ? '' : String(x); }
				});
			return r.ok ? runWhole(ctx, call, r.run, 201) : r.field ? fault(422, 'invalid', r.message, r.field) : fault(409, 'refused', r.message);
		}
	},
	{
		op: 'listWorkflowRuns', method: 'GET', path: '/workflow-runs', scope: 'workflows:read', summary: 'How runs went', description: 'Kept for 90 days, and the ones that didn’t start for 7.', ok: {
			status: 200, schema: 'WorkflowRun', list: true
		},
		query: [
			{ name: 'workflow_id', type: 'integer', description: 'Only this workflow’s.' },
			{ name: 'status', type: 'string', description: 'Only these. The ones that didn’t start (`skipped`) come only when asked for.', values: RUN_STATES },
			...PAGE.filter((p) => p.name !== 'updated_since')
		],
		async run(ctx, call) {
			const { query } = call, { limit, after } = page(query), flow = intParam(query, 'workflow_id'), status = oneOf<RunStatus>(query, 'status', RUN_STATES);
			const rows = await ctx.db.all<RunRow & { name: string; number: number }>(
				`${RUN} WHERE r.id > ? AND ${status ? 'r.status = ?' : "r.status <> 'skipped'"}${flow ? ' AND r.flow_id = ?' : ''} ORDER BY r.id LIMIT ?`,
				after, ...(status ? [status] : []), ...(flow ? [flow] : []), limit + 1
			);
			const closed = await closedTo(ctx, call);
			return ok(paged(rows.map((r) => runBrief(r, closed)), limit));
		}
	},
	{
		op: 'getWorkflowRun', method: 'GET', path: '/workflow-runs/{id}', scope: 'workflows:read', idOf: RUN_ID,
		summary: 'One run, step by step', description: 'The first 1,000 steps.', ok: { status: 200, schema: 'WorkflowRunWhole' },
		run: (ctx, call) => runWhole(ctx, call, call.id!)
	},
	{
		op: 'answerWorkflowRun', method: 'POST', path: '/workflow-runs/{id}/answer', scope: 'workflows:write', writes: true, undoes: true, idOf: RUN_ID, summary: 'Answer what a workflow asks', description: `For a person signed in from an app whom it asked. The first answer counts. ${LATER}`, body: 'WorkflowAnswer', ok: {
			status: 200, schema: 'WorkflowRunWhole'
		},
		async run(ctx, call) {
			const v = fields(call.body, ['step_id', 'answer', 'note']), step = intField(v, 'step_id', 1, 2_000_000_000, null), how = v.answer;
			if (step === null) throw new Bad('Say which `step_id`.', 'step_id');
			if (how !== 'yes' && how !== 'no') throw new Bad('`answer` is yes or no.', 'answer');
			if (ctx.staffId === null) return personOnly('answer');
			return onRun(ctx, call, () => answer(by(ctx, call), call.id!, step, how, textField(v, 'note', 500) ?? '', call.may('workflows:manage')));
		}
	},
	{
		op: 'stopWorkflowRun', method: 'POST', path: '/workflow-runs/{id}/stop', scope: 'workflows:manage', writes: true, undoes: true,
		idOf: RUN_ID, summary: 'Stop a run', description: 'What it did before stays done.', ok: { status: 200, schema: 'WorkflowRunWhole' },
		run: (ctx, call) => onRun(ctx, call, () => cancel(by(ctx, call), call.id!))
	},
	{
		op: 'retryWorkflowRun', method: 'POST', path: '/workflow-runs/{id}/retry', scope: 'workflows:manage', writes: true, undoes: true,
		idOf: RUN_ID, summary: 'Go on with a run that failed',
		description: `From the step that failed. What came before it isn’t done again. ${LATER}`,
		ok: { status: 200, schema: 'WorkflowRunWhole' }, run: (ctx, call) => onRun(ctx, call, () => retry(by(ctx, call), call.id!))
	},
	{
		op: 'settleWorkflowRun', method: 'POST', path: '/workflow-runs/{id}/settle', scope: 'workflows:manage', writes: true, undoes: true, idOf: RUN_ID, summary: 'Say whether a call that broke off got there', description: `For a run whose status is \`unsure\`: look in the other system first. ${LATER}`, body: 'WorkflowSettle', ok: {
			status: 200, schema: 'WorkflowRunWhole'
		},
		async run(ctx, call) {
			const v = fields(call.body, ['arrived']);
			if (typeof v.arrived !== 'boolean') throw new Bad('`arrived` is true or false.', 'arrived');
			return onRun(ctx, call, () => settle(by(ctx, call), call.id!, v.arrived as boolean));
		}
	},
	{
		op: 'listWorkflowParts', method: 'GET', path: '/workflow-parts', scope: 'workflows:read', summary: 'What a workflow can be made of', description: 'Every way to start and every kind of step there is now, with its boxes and what it gives to the steps after it.', ok: { status: 200, schema: 'WorkflowParts' },
		run: async (ctx) => ok({ triggers: TRIGGERS.map((t) => part(t)), steps: (await store.defsNow(ctx.core)).map((d) => part({ ...d, group: d.group })) })
	},
	{
		op: 'listWorkflowTemplates', method: 'GET', path: '/workflow-templates', scope: 'workflows:read', summary: 'The ready-made workflows', ok: { status: 200, schema: 'WorkflowTemplates' },
		async run(ctx) {
			const has = { kinds: new Set((await store.defsNow(ctx.core)).map((d) => d.kind)), events: new Set(((await ctx.core.events?.()) ?? []).map((e) => e.type)), plugins: PLUGIN_NAMES };
			return ok({ data: TEMPLATES.map((t) => ({ id: t.id, group: t.group, title: t.title, does: t.does, missing: missingFor(t.flow, has) })) });
		}
	}
];
