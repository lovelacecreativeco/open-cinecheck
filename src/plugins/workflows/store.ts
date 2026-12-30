// Workflows as they are kept: a draft that can be changed and undone, published versions that never change, and whether
// one is on. Every change goes through here, for the pages and the API alike.
import { sha256 as hash } from '../../lib/server/sha256.ts';
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { CoreApi, PluginDb } from '../../lib/plugin-api.ts';
import { mig } from '../kit.ts';
import { EMPTY, every, readFlow, type Changed, type Flow } from './flow.ts';
import { allUnfinished, byKind, stepsNow, titleOf, type StepDef } from './steps.ts';
import { cronOf, nextTime, unfinishedTrigger } from './triggers.ts';
import { beyond, callProblems, closedEvents, NOT_YOURS, starterOf, startsClosed } from './reach.ts';
export type { Ctx };

export const ID = 'workflows';
export const F = 'p_workflows_flows',
	V = 'p_workflows_versions',
	E = 'p_workflows_edits',
	R = 'p_workflows_runs',
	S = 'p_workflows_steps',
	K = 'p_workflows_state',
	STAR = 'p_workflows_stars',
	O = 'p_workflows_once';

export const migrations = [
	mig('001_workflows', `
CREATE TABLE ${F} (
	id INTEGER PRIMARY KEY, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','archived')),
	draft TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0,
	version_id INTEGER, starts TEXT NOT NULL DEFAULT '', published_by INTEGER REFERENCES staff(id) ON DELETE SET NULL, published_at TEXT, changed INTEGER NOT NULL DEFAULT 1,
	on_since TEXT, paused_why TEXT NOT NULL DEFAULT '', tell TEXT NOT NULL DEFAULT 'both' CHECK (tell IN ('both','bell','email','none')),
	hook_hash TEXT, next_at TEXT,
	created_by INTEGER REFERENCES staff(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX ${F}_starts ON ${F} (status, starts);
CREATE TABLE ${V} (id INTEGER PRIMARY KEY, flow_id INTEGER NOT NULL REFERENCES ${F}(id) ON DELETE CASCADE, number INTEGER NOT NULL, flow TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', published_by INTEGER REFERENCES staff(id) ON DELETE SET NULL, at TEXT NOT NULL, UNIQUE (flow_id, number));
CREATE TABLE ${E} (id INTEGER PRIMARY KEY, flow_id INTEGER NOT NULL REFERENCES ${F}(id) ON DELETE CASCADE, rev INTEGER NOT NULL, flow TEXT NOT NULL, said TEXT NOT NULL, staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL, at TEXT NOT NULL, UNIQUE (flow_id, rev));
CREATE TABLE ${R} (
	id INTEGER PRIMARY KEY, flow_id INTEGER NOT NULL REFERENCES ${F}(id) ON DELETE CASCADE, version_id INTEGER NOT NULL REFERENCES ${V}(id), once_key TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('queued','running','waiting','asked','done','failed','cancelled','unsure','skipped')),
	starts TEXT NOT NULL, begun INTEGER NOT NULL DEFAULT 0, spot TEXT NOT NULL, data TEXT NOT NULL, wake_at TEXT, lease TEXT, lease_until TEXT,
	jobs INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, parent_run INTEGER, depth INTEGER NOT NULL DEFAULT 0, started_by INTEGER REFERENCES staff(id) ON DELETE SET NULL,
	about_kind TEXT NOT NULL DEFAULT '', about_id INTEGER, about TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', failed_step TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL, ended_at TEXT, UNIQUE (flow_id, once_key)
);
CREATE INDEX ${R}_due ON ${R} (status, wake_at);
CREATE INDEX ${R}_flow ON ${R} (flow_id, id);
CREATE INDEX ${R}_ended ON ${R} (ended_at);
CREATE TABLE ${S} (id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES ${R}(id) ON DELETE CASCADE, step_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('begun','asked','done','failed')), turn TEXT NOT NULL DEFAULT '', input TEXT NOT NULL DEFAULT '{}', output TEXT NOT NULL DEFAULT 'null', error TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '', began_at TEXT NOT NULL, ended_at TEXT);
CREATE INDEX ${S}_run ON ${S} (run_id, id);
CREATE TABLE ${K} (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE ${STAR} (flow_id INTEGER NOT NULL REFERENCES ${F}(id) ON DELETE CASCADE, staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE, PRIMARY KEY (flow_id, staff_id));`),
	// stamp: goes up with every change of the draft, also one back or forward, so the same number is never two drafts.
	// The second table remembers which records an “only the first time” workflow did, longer than its runs are kept.
	mig('002_stamp', `ALTER TABLE ${F} ADD COLUMN stamp INTEGER NOT NULL DEFAULT 0;
CREATE TABLE ${O} (flow_id INTEGER NOT NULL REFERENCES ${F}(id) ON DELETE CASCADE, once_key TEXT NOT NULL, PRIMARY KEY (flow_id, once_key));`),
	// Whoever made the secret of its address knows it: they are asked for when somebody else publishes.
	mig('003_hook_by', `ALTER TABLE ${F} ADD COLUMN hook_by INTEGER REFERENCES staff(id) ON DELETE SET NULL;`)
];

export type Status = 'draft' | 'active' | 'paused' | 'archived';
export type Tell = 'both' | 'bell' | 'email' | 'none';
export interface FlowRow {
	id: number; name: string; about: string; status: Status; draft: string; rev: number; stamp: number; version_id: number | null; starts: string; published_by: number | null; published_at: string | null; changed: number;
	on_since: string | null; paused_why: string; tell: Tell; hook_hash: string | null; hook_by: number | null; next_at: string | null; created_by: number | null; created_at: string; updated_at: string;
}
export interface VersionRow { id: number; flow_id: number; number: number; flow: string; note: string; published_by: number | null; at: string }
export type Done<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const no = (message: string): { ok: false; message: string } => ({ ok: false, message });
export const GONE = 'That workflow isn’t here any more.';
/** The most edits kept to undo, and workflows there may be. */
const UNDO = 100, FLOWS = 500;
const STALE = 'Somebody changed this workflow since you opened it. This is how it is now';

export const flowRow = (db: PluginDb, id: number) => db.get<FlowRow>(`SELECT * FROM ${F} WHERE id = ?`, id);
export const versionRow = (db: PluginDb, id: number | null) => (id === null ? Promise.resolve(undefined) : db.get<VersionRow>(`SELECT * FROM ${V} WHERE id = ?`, id));
/** A workflow as it was kept. One that can't be read (never, unless somebody changed the database) is an empty one. */
export const parse = (text: string): Flow => { try { const r = readFlow(JSON.parse(text)); return r.ok ? r.flow : structuredClone(EMPTY); } catch { return structuredClone(EMPTY); } };
/** Every kind of step there is now. */
export const defsNow = async (core: CoreApi): Promise<StepDef[]> => stepsNow((await core.operations?.()) ?? []);

export const cleanName = (v: string) => v.replace(/\s+/g, ' ').trim().slice(0, 100);

/** Makes a new one: a draft, with nothing in it or as a template or another one has it. */
export async function create(ctx: Ctx, i: { name: string; about?: string; flow?: Flow }): Promise<Done<{ id: number }>> {
	const name = cleanName(i.name);
	if (!name) return no('Give it a name.');
	return ctx.core.transaction(async () => {
		if (Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${F}`))!.n) >= FLOWS) return no(`There can be ${FLOWS} workflows. Delete some first.`);
		const at = ctx.now.toISOString(), flow = JSON.stringify(i.flow ?? EMPTY);
		const id = Number((await ctx.db.run(
			`INSERT INTO ${F} (name, about, draft, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, name,
			(i.about ?? '').trim().slice(0, 500), flow, ctx.staffId, at, at
		)).lastInsertRowid);
		await ctx.db.run(`INSERT INTO ${E} (flow_id, rev, flow, said, staff_id, at) VALUES (?, 0, ?, 'It was made', ?, ?)`, id, flow, ctx.staffId, at);
		await ctx.core.audit('workflow_added', 'workflow', id);
		return { ok: true as const, id };
	});
}

const hostOf = (url: string | undefined): string => /^https?:\/\/([^/?#{}\s@]+)/i.exec(url ?? '')?.[1].toLowerCase() ?? '';
/** A secret header belongs to the system it was typed for. When a request's address moves to another one, or a secret
 *  turns up on a step it wasn't on, the secret is dropped: else whoever may change a draft could send it to themselves. */
function keepSecretsHome(was: Flow, next: Flow, typed: readonly string[]): void {
	const home = new Set(every(was.steps).filter((s) => s.set.secret).map((s) => `${s.set.secret} ${hostOf(s.set.url)}`));
	for (const s of every(next.steps)) if (s.set.secret && !typed.includes(s.set.secret) && !home.has(`${s.set.secret} ${hostOf(s.set.url)}`)) delete s.set.secret;
}

/**
 * Changes the draft. What runs is the published version: it stays as it is.
 * @param rev The draft the change was made on. When somebody changed it since, nothing is done and it says so.
 * @param said What was done, for the list of changes: “Added Send an email”.
 * @param change From the draft to the next one.
 * @param typed The secret headers that were typed in this very change, sealed.
 */
export async function change(ctx: Ctx, id: number, rev: number | null, said: string, change: (f: Flow) => Changed, typed: readonly string[] = []): Promise<Done<{ step?: string; rev: number }>> {
	return ctx.core.transaction(async () => {
		const row = await flowRow(ctx.db, id);
		if (!row) return no(GONE);
		if (row.status === 'archived') return no('It is archived. Bring it back first.');
		if (rev !== null && rev !== Number(row.stamp)) return no(`${STALE}; make your change again.`);
		const r = change(parse(row.draft));
		if (!r.ok) return r;
		keepSecretsHome(parse(row.draft), r.flow, typed);
		const flow = JSON.stringify(r.flow), at = ctx.now.toISOString();
		if (flow === row.draft) return { ok: true as const, step: r.id, rev: Number(row.stamp) };
		if (flow.length > 500_000) return no('This workflow is too big. Put a part of it in a workflow of its own and run it from here.');
		const next = Number(row.rev) + 1;
		// What was undone and not done again is gone once something else is done.
		await ctx.db.run(`DELETE FROM ${E} WHERE flow_id = ? AND (rev >= ? OR rev < ?)`, id, next, next - UNDO);
		await ctx.db.run(`INSERT INTO ${E} (flow_id, rev, flow, said, staff_id, at) VALUES (?, ?, ?, ?, ?, ?)`, id, next, flow, said.slice(0, 200), ctx.staffId, at);
		await ctx.db.run(`UPDATE ${F} SET draft = ?, rev = ?, stamp = stamp + 1, changed = 1, updated_at = ? WHERE id = ?`, flow, next, at, id);
		return { ok: true as const, step: r.id, rev: Number(row.stamp) + 1 };
	});
}
/** One change back, or one forward again. */
export async function undo(ctx: Ctx, id: number, by: -1 | 1): Promise<Done<{ said: string }>> {
	return ctx.core.transaction(async () => {
		const row = await flowRow(ctx.db, id);
		if (!row) return no(GONE);
		const at = Number(row.rev), get = (rev: number) => ctx.db.get<{ flow: string; said: string }>(`SELECT flow, said FROM ${E} WHERE flow_id = ? AND rev = ?`, id, rev);
		const to = await get(at + by), done = by < 0 ? await get(at) : to;
		if (!to) return no(by < 0 ? 'There is nothing left to undo.' : 'There is nothing to do again.');
		await ctx.db.run(`UPDATE ${F} SET draft = ?, rev = ?, stamp = stamp + 1, changed = 1, updated_at = ? WHERE id = ?`, to.flow, at + by, ctx.now.toISOString(), id);
		return { ok: true as const, said: done?.said ?? '' };
	});
}
export const edits = (db: PluginDb, id: number) =>
	db.all<{ rev: number; said: string; staff_id: number | null; at: string }>(`SELECT rev, said, staff_id, at FROM ${E} WHERE flow_id = ? ORDER BY rev DESC`, id);

/** What still stands between a draft and publishing it: the trigger's gaps, each step's, and what this person's role doesn't
 *  allow, since the workflow will act as them. */
export function problems(f: Flow, defs: Map<string, StepDef>, may: (op: string) => boolean): Array<{ id: string; title: string; why: string[] }> {
	const t = unfinishedTrigger(f.trigger), out = t.length ? [{ id: 'trigger', title: 'What starts it', why: t }] : [];
	if (!f.steps.length) out.push({ id: '', title: 'Steps', why: ['There is no step yet.'] });
	out.push(...allUnfinished(f, defs));
	for (const s of every(f.steps)) {
		const op = defs.get(s.kind)?.op;
		if (op && !may(op)) out.push({ id: s.id, title: titleOf(s, defs), why: ['Your role doesn’t allow this, and the workflow would do it as you.'] });
		const paper = s.kind === 'email' ? (s.set.paper ?? '').split(':')[0] : '';
		if (paper && !may(paper)) out.push({
			id: s.id, title: titleOf(s, defs),
			why: [
				defs.get('email')?.boxes.find((b) => b.key === 'paper')?.options?.some((o) => o.value === s.set.paper)
					? 'Your role doesn’t allow printing this paper, and the workflow would print it as you.'
					: 'The paper it sends isn’t here now. Choose another, or none.'
			]
		});
	}
	return out;
}
const mayNow = async (core: CoreApi, can: (p: string) => boolean) => {
	const by = new Map(((await core.operations?.()) ?? []).map((o) => [o.op, o]));
	return (op: string) => !!by.get(op)?.allowed(can);
};
/** Whoever publishes it must be allowed to know of what starts it, since it tells as them. */
export const startProblems = async (core: Pick<CoreApi, 'events'>, f: Flow, can: (p: string) => boolean) =>
	(startsClosed(f, await closedEvents(core, can)) ? [{ id: 'trigger', title: 'What starts it', why: [NOT_YOURS] }] : []);
/** The same for a draft as it is kept. */
export async function problemsOf(ctx: Pick<Ctx, 'core' | 'db' | 'staffId'>, f: Flow, can: (p: string) => boolean) {
	const defs = byKind(await defsNow(ctx.core)), may = await mayNow(ctx.core, can);
	return [...(await startProblems(ctx.core, f, can)), ...problems(f, defs, may), ...(await callProblems(ctx, f, defs, may))];
}

const startsFields = (f: Flow, now: Date, zone: string) => {
	const c = f.trigger.kind === 'schedule' ? cronOf(f.trigger.set) : null;
	return { starts: f.trigger.kind, next: c?.ok ? nextTime(c.cron, now, zone)?.toISOString() ?? null : null };
};
/**
 * Publishes the draft as a new version and turns the workflow on. From now on it acts as the person who did this.
 * @param can What that person's role allows, asked now and again at every step.
 * @param rev The draft they looked at. When somebody changed it since, nothing is published: it would run as them.
 */
export async function publish(ctx: Ctx, id: number, can: (p: string) => boolean, rev: number | null, note = ''): Promise<Done<{ number: number; said?: string }>> {
	if (ctx.staffId === null) return no('Only a person can publish: a workflow acts as whoever published it.');
	return ctx.core.transaction(async () => {
		const row = await flowRow(ctx.db, id);
		if (!row) return no(GONE);
		if (row.status === 'archived') return no('It is archived. Bring it back first.');
		if (rev !== Number(row.stamp)) return no(`${STALE}. Look at it, then publish.`);
		const flow = parse(row.draft), left = await problemsOf(ctx, flow, can);
		if (left.length) return no(
			left.length === 1 ? `It can’t run yet. ${left[0].title}: ${left[0].why[0]}` : `It can’t run yet: ${left.length} things aren’t ready. The first is ${left[0].title}: ${left[0].why[0]}`
		);
		const at = ctx.now.toISOString(), last = await versionRow(ctx.db, row.version_id), t = startsFields(flow, ctx.now, ctx.zone);
		let version = last?.id, number = last?.number ?? 0;
		if (!last || last.flow !== row.draft || Number(last.published_by) !== ctx.staffId) {
			number = Number((await ctx.db.get<{ n: number | null }>(`SELECT max(number) AS n FROM ${V} WHERE flow_id = ?`, id))?.n ?? 0) + 1;
			version = Number((await ctx.db.run(
				`INSERT INTO ${V} (flow_id, number, flow, note, published_by, at) VALUES (?, ?, ?, ?, ?, ?)`, id, number, row.draft,
				note.trim().slice(0, 300), ctx.staffId, at
			)).lastInsertRowid);
		}
		await ctx.db.run(
			`UPDATE ${F} SET status = 'active', version_id = ?, starts = ?, published_by = ?, published_at = ?, changed = 0, on_since = CASE WHEN status = 'active' THEN on_since ELSE ? END, paused_why = '', next_at = ?, updated_at = ? WHERE id = ?`,
			version, t.starts, ctx.staffId, at, at, t.next, at, id
		);
		await ctx.core.audit('workflow_published', 'workflow', id, { version: number });
		// Whoever made the secret could post to it: it only goes on counting when they may do all of this themselves.
		if (row.hook_hash && flow.trigger.kind === 'web' && Number(row.hook_by) !== ctx.staffId) {
			const maker = row.hook_by === null ? null : await starterOf(ctx.core, Number(row.hook_by));
			const defs = byKind(await defsNow(ctx.core));
			if (!maker || (await beyond({ db: ctx.db, defs }, flow, maker))) {
				await ctx.db.run(`UPDATE ${F} SET hook_hash = NULL, hook_by = NULL WHERE id = ?`, id);
				return { ok: true as const, number, said: SECRET_GONE };
			}
		}
		return { ok: true as const, number };
	});
}
/** Turns one off. Nothing starts, and a run that is under way stops where it is until it is on again. */
export async function pause(ctx: Ctx, id: number, why = ''): Promise<Done> {
	return ctx.core.transaction(async () => {
		const r = await ctx.db.run(`UPDATE ${F} SET status = 'paused', paused_why = ?, next_at = NULL, updated_at = ? WHERE id = ? AND status = 'active'`, why.slice(0, 300), ctx.now.toISOString(), id);
		if (!r.changes) return no('It isn’t on.');
		await ctx.core.audit('workflow_paused', 'workflow', id, why ? { by_itself: true } : {});
		return { ok: true as const };
	});
}
/** Whether somebody may still have workflows act as them. */
export const mayRun = async (core: Pick<CoreApi, 'staffMay'>, staffId: number): Promise<boolean> => (await core.staffMay?.(staffId, `${ID}.admin`)) ?? true;
/** Turns a published one on again as it was published, by whoever published it. */
export async function resume(ctx: Ctx, id: number): Promise<Done> {
	return ctx.core.transaction(async () => {
		const row = await flowRow(ctx.db, id), v = await versionRow(ctx.db, row?.version_id ?? null);
		if (!row) return no(GONE);
		if (row.status !== 'paused' || !v) return no(row.status === 'active' ? 'It is on already.' : 'Publish it first.');
		if (!row.published_by
			|| !(await ctx.core.staff()).some((s) => s.id === Number(row.published_by))) return no('Whoever published it isn’t on the staff any more. Publish it again, and it acts as you.');
		if (!(await mayRun(ctx.core, Number(row.published_by)))) return no('Whoever published it may not publish workflows any more. Publish it again, and it acts as you.');
		const at = ctx.now.toISOString();
		await ctx.db.run(`UPDATE ${F} SET status = 'active', on_since = ?, paused_why = '', next_at = ?, updated_at = ? WHERE id = ?`, at, startsFields(parse(v.flow), ctx.now, ctx.zone).next, at, id);
		await ctx.core.audit('workflow_resumed', 'workflow', id);
		return { ok: true as const };
	});
}
/** Puts one away: off, out of the list, its waiting runs stopped. It can be brought back, paused. */
export async function archive(ctx: Ctx, id: number, away: boolean): Promise<Done<{ stopped: number }>> {
	return ctx.core.transaction(async () => {
		const row = await flowRow(ctx.db, id), at = ctx.now.toISOString();
		if (!row) return no(GONE);
		if ((row.status === 'archived') === away) return no(away ? 'It is archived already.' : 'It isn’t archived.');
		await ctx.db.run(`UPDATE ${F} SET status = ?, next_at = NULL, paused_why = '', updated_at = ? WHERE id = ?`, away ? 'archived' : row.version_id ? 'paused' : 'draft', at, id);
		const stopped = away
			? (await ctx.db.run(
				`UPDATE ${R} SET status = 'cancelled', error = 'The workflow was archived.', lease = NULL, ended_at = ? WHERE flow_id = ? AND status IN ('queued','running','waiting','asked','unsure')`,
				at, id
			)).changes
			: 0;
		await ctx.core.audit(away ? 'workflow_archived' : 'workflow_restored', 'workflow', id, away ? { stopped } : {});
		return { ok: true as const, stopped };
	});
}
/** Deletes an archived one, with its versions and runs. */
export async function removeFlow(ctx: Ctx, id: number): Promise<Done> {
	return ctx.core.transaction(async () => {
		const row = await flowRow(ctx.db, id);
		if (!row) return no(GONE);
		if (row.status !== 'archived') return no('Archive it first.');
		// The runs name a version, so they go before it.
		await ctx.db.run(`DELETE FROM ${R} WHERE flow_id = ?`, id);
		await ctx.db.run(`DELETE FROM ${F} WHERE id = ?`, id);
		await ctx.core.audit('workflow_deleted', 'workflow', id);
		return { ok: true as const };
	});
}
/** Its name, what it is for, and who hears when it fails. None of that waits for a publish, so on one that was ever
 *  published it takes the right to publish.
 *  @param mayPublish Whether this person has that right. */
export async function describe(ctx: Ctx, id: number, i: { name?: string; about?: string; tell?: Tell }, mayPublish: boolean): Promise<Done> {
	const name = i.name === undefined ? undefined : cleanName(i.name), was = await flowRow(ctx.db, id);
	if (name === '') return no('Give it a name.');
	if (was?.version_id && !mayPublish) return no('It was published, and this counts at once. Somebody who may publish workflows changes its name, what it is for and who hears when it fails.');
	const r = await ctx.db.run(
		`UPDATE ${F} SET name = coalesce(?, name), about = coalesce(?, about), tell = coalesce(?, tell), updated_at = ? WHERE id = ?`,
		name ?? null, i.about?.trim().slice(0, 500) ?? null, i.tell ?? null, ctx.now.toISOString(), id
	);
	if (!r.changes || !was) return no(GONE);
	const changed = [
		...(name !== undefined && name !== was.name ? ['name'] : []),
		...(i.about !== undefined && i.about.trim().slice(0, 500) !== was.about ? ['about'] : []),
		...(i.tell !== undefined && i.tell !== was.tell ? ['tell'] : [])
	];
	if (changed.length) await ctx.core.audit('workflow_described', 'workflow', id, { changed: changed.join(', '), ...(changed.includes('tell') ? { tell: i.tell } : {}) });
	return { ok: true };
}
export const versions = (db: PluginDb, id: number) => db.all<VersionRow>(`SELECT * FROM ${V} WHERE flow_id = ? ORDER BY number DESC`, id);
/** Puts an earlier version (or the one that is published) in place of the draft. It can be undone, and runs only once published. */
export async function takeVersion(ctx: Ctx, id: number, version: number): Promise<Done<{ number: number }>> {
	const v = await ctx.db.get<VersionRow>(`SELECT * FROM ${V} WHERE flow_id = ? AND id = ?`, id, version);
	if (!v) return no('That version isn’t here any more.');
	const r = await change(ctx, id, null, `Went back to version ${v.number}`, (f) => ({ ok: true, flow: { ...parse(v.flow), next: Math.max(parse(v.flow).next, f.next) } }));
	if (!r.ok) return r;
	const row = (await flowRow(ctx.db, id))!;
	if (Number(row.version_id) === v.id) await ctx.db.run(`UPDATE ${F} SET changed = 0 WHERE id = ?`, id);
	return { ok: true, number: v.number };
}

const SECRET_GONE = 'The secret of its address was made by somebody who may not do all of this, so it stopped working. Make a new one.';
/**
 * A new secret for the address another system posts to. It is said once: only its fingerprint is kept.
 * With it anybody can start the workflow, which acts as its publisher: so for one that is published, only somebody who
 * may do all it does gets one.
 * @param can What this person's role allows; a key is nobody.
 */
export async function newSecret(ctx: Ctx, id: number, can: (p: string) => boolean): Promise<Done<{ secret: string }>> {
	const row = await flowRow(ctx.db, id), v = await versionRow(ctx.db, row?.version_id ?? null);
	if (!row) return no(GONE);
	if (v && (ctx.staffId === null || Number(row.published_by) !== ctx.staffId)) {
		const here = { db: ctx.db, defs: byKind(await defsNow(ctx.core)) };
		const step = await beyond(here, parse(v.flow), { id: ctx.staffId, may: await mayNow(ctx.core, can) });
		if (step) return no(`It acts as whoever published it, and does more than you may do (“${step}”). Ask them for a new secret, or publish it yourself.`);
	}
	const secret = `wf_${randomBytes(24).toString('base64url')}`;
	await ctx.db.run(`UPDATE ${F} SET hook_hash = ?, hook_by = ? WHERE id = ?`, hash(secret), ctx.staffId, id);
	await ctx.core.audit('workflow_secret', 'workflow', id);
	return { ok: true, secret };
}
export const secretFits = (kept: string | null, said: string): boolean => !!kept && !!said && timingSafeEqual(Buffer.from(kept, 'hex'), Buffer.from(hash(said), 'hex'));
export async function star(ctx: Ctx, id: number, on: boolean): Promise<void> {
	if (on) await ctx.db.run(`INSERT INTO ${STAR} (flow_id, staff_id) VALUES (?, ?) ON CONFLICT (flow_id, staff_id) DO NOTHING`, id, ctx.staffId);
	else await ctx.db.run(`DELETE FROM ${STAR} WHERE flow_id = ? AND staff_id = ?`, id, ctx.staffId);
}
