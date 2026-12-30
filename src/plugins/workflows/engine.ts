// Runs. Three promises are kept here, and nowhere else: a workflow never does a thing twice, never does what the person
// who published it may not do, and does nothing while it is off.
//
// Never twice: a run is started once for each cause (a unique key), one process at a time holds it (a lease), and what a
// step does to the program is saved together with the run's place after it, in one transaction: both happened, or
// neither. Only a call to another system can't be part of that. It is written down before it is made; if the program
// stops in between, the run says “We can’t tell” and waits for a person instead of calling again.
import type { Decision as Said } from '../../lib/types/answers.ts';
import type { SetContext as Ctx } from '../../lib/types/plugin-context.ts';
import { randomBytes } from 'node:crypto';
import type { Operation } from '../../lib/plugin-api.ts';
import { isEmailAddress } from '../../lib/email-address.ts';
import { callOut, ownNetworkAllowed, urlProblem, type Called } from '../net.ts';
import { find, type Flow } from './flow.ts';
import { readerName } from './offers.ts';
import { caught, into, start, type Spot } from './machine.ts';
import { closedTo, NOT_CALLED, starterOf, type Starter } from './reach.ts';
import { byKind, stepsNow, titleOf, type StepDef } from './steps.ts';
import { F, flowRow, K, mayRun, O, parse, pause, R, S, V, versionRow, type FlowRow, type VersionRow } from './store.ts';
import { cronOf, nextTime, several } from './triggers.ts';
import { check, nameOf, type Data } from './values.ts';
import { DATA_MAX, doStep, Failed, GIVES_MAX, turnOf, type Acts, type Around, type Outcome } from './walk.ts';

export type RunStatus = 'queued' | 'running' | 'waiting' | 'asked' | 'done' | 'failed' | 'cancelled' | 'unsure' | 'skipped';
export interface RunRow {
	id: number; flow_id: number; version_id: number; once_key: string; status: RunStatus; starts: string; begun: number; spot: string; data: string; wake_at: string | null; lease: string | null; lease_until: string | null;
	jobs: number; tries: number; parent_run: number | null; depth: number; started_by: number | null; about_kind: string; about_id: number | null; about: string; error: string; failed_step: string; created_at: string; ended_at: string | null;
}
export interface StepRow {
	id: number; run_id: number; step_id: string; kind: string; title: string; status: 'begun' | 'asked' | 'done' | 'failed'; turn: string;
	input: string; output: string; error: string; who: string; began_at: string; ended_at: string | null
}
/** The event that started a run, or the run that started it, and so on. Nothing when something else did. */
export const eventOf = (r: Pick<RunRow, 'data'>): string => {
	const t = read<{ trigger?: { event?: unknown; from?: { event?: unknown } } }>(r.data, {}).trigger;
	return String(t?.event ?? t?.from?.event ?? '');
};
/** For tests: another clock, and a pretend way to call another system. `until` (real time) is when to stop for now. */
export interface Hands { clock?: () => Date; call?: typeof callOut; until?: number }

/** The most steps one run may do, workflows in a row that start each other, and runs of one workflow in an hour. */
export const JOBS_MAX = 10_000, CHAIN_MAX = 10, HOUR_MAX = 500;
const LESS = 'Whoever published it may not publish workflows any more, and it did everything as them. Look it over and publish it again.';
const LEASE = 120_000, KEEP_DAYS = 90, SKIPPED_DAYS = 7, AT_ONCE = 500;
/** How long until a step that failed for a reason of its own (the database was busy) is tried again. */
const AGAIN = [30_000, 60_000];
const iso = (d: Date) => d.toISOString();
/** Said when the run isn't ours to go on with any more: it was stopped, or its workflow was turned off. */
class Lost extends Error {}
/** Nothing got there: worth another try in a minute. */
class Later extends Error {}

const read = <T>(text: string, none: T): T => { try { return JSON.parse(text) as T; } catch { return none; } };
export const runRow = (db: Ctx['db'], id: number) => db.get<RunRow>(`SELECT * FROM ${R} WHERE id = ?`, id);
export const stepRows = (db: Ctx['db'], id: number) => db.all<StepRow>(`SELECT * FROM ${S} WHERE run_id = ? ORDER BY id`, id);

// ---------- starting ----------

export interface Start { once: string; trigger: Record<string, unknown>; kind?: string; id?: number | null; about?: string; by?: number | null; parent?: { id: number; depth: number } }
/**
 * Starts a run, once for each cause.
 * @param flow A workflow that is on.
 * @param i.once What it is started by. The same cause again starts nothing.
 * @returns The run (0 when it was long ago), and whether it is a new one; null when the workflow isn't on.
 */
export async function startRun(ctx: Pick<Ctx, 'db' | 'core' | 'now'>, flow: FlowRow, i: Start): Promise<{ id: number; first: boolean } | null> {
	return ctx.core.transaction(async () => {
		// Asked again inside the transaction: it may have been turned off since.
		const now = await flowRow(ctx.db, flow.id);
		if (now?.status !== 'active' || !now.version_id) return null;
		const v = (await versionRow(ctx.db, now.version_id))!, f = parse(v.flow), key = i.once.slice(0, 200);
		const data = JSON.stringify({ trigger: { id: i.id ?? null, ...i.trigger } });
		if (data.length > DATA_MAX) return null;
		if (key.startsWith('o') && (await ctx.db.get(`SELECT 1 AS x FROM ${O} WHERE flow_id = ? AND once_key = ?`, flow.id, key))) return { id: 0, first: false };
		const r = await ctx.db.run(`INSERT INTO ${R} (flow_id, version_id, once_key, status, starts, spot, data, parent_run, depth, started_by, about_kind, about_id, about, created_at) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (flow_id, once_key) DO NOTHING`,
			flow.id, v.id, key, f.trigger.kind, JSON.stringify(start(f)), data, i.parent?.id ?? null, i.parent?.depth ?? 0, i.by ?? null, i.kind ?? '', i.id ?? null, (i.about ?? '').slice(0, 200), iso(ctx.now));
		const id = Number((await ctx.db.get<{ id: number }>(`SELECT id FROM ${R} WHERE flow_id = ? AND once_key = ?`, flow.id, key))!.id);
		return { id, first: r.changes === 1 };
	});
}
const active = (db: Ctx['db'], starts: string) =>
	db.all<FlowRow & { live: string }>(`SELECT f.*, v.flow AS live FROM ${F} f JOIN ${V} v ON v.id = f.version_id WHERE f.status = 'active' AND f.starts = ? ORDER BY f.id`, starts);

/** Which workflows stand behind a run: its own, and those that led to it. */
async function chain(db: Ctx['db'], id: number): Promise<{ flows: Set<number>; depth: number }> {
	const flows = new Set<number>();
	let at: number | null = id, depth = 0;
	for (let i = 0; at !== null && i <= CHAIN_MAX + 1; i++) {
		const r: { flow_id: number; parent_run: number | null; depth: number } | undefined = await db.get(`SELECT flow_id, parent_run, depth FROM ${R} WHERE id = ?`, at);
		if (!r) break;
		if (!i) depth = Number(r.depth);
		flows.add(Number(r.flow_id));
		at = r.parent_run === null ? null : Number(r.parent_run);
	}
	return { flows, depth };
}

/**
 * What happened since the last look becomes runs of the workflows that wait for it. The mark of how far it has read
 * moves in the same transaction, so nothing is read twice and nothing is left out.
 */
export async function collect(ctx: Ctx): Promise<number> {
	return ctx.core.transaction(async () => {
		const kept = await ctx.db.get<{ value: string }>(`SELECT value FROM ${K} WHERE key = 'seen'`);
		// Nothing from before it was installed, or from while it was switched off.
		const on = await ctx.db.get<{ id: number }>(`SELECT id FROM audit_log WHERE action = 'plugin_on' AND data LIKE ? ORDER BY id DESC LIMIT 1`, '%"plugin":"workflows"%');
		const from = Math.max(Number(kept?.value ?? -1), Number(on?.id ?? 0));
		const rows = await ctx.db.all<{ id: number; at: string; staff_id: number | null; action: string; entity: string; entity_id: number | null; data: string }>(
			`SELECT id, at, staff_id, action, entity, entity_id, data FROM audit_log WHERE id > ? ORDER BY id LIMIT ${AT_ONCE}`, from
		);
		const upTo = rows.length ? Number(rows[rows.length - 1].id) : from;
		if (upTo !== Number(kept?.value ?? -1)) await ctx.db.run(`INSERT INTO ${K} (key, value) VALUES ('seen', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, String(upTo));
		const flows = rows.length
			? (await active(ctx.db, 'event')).map((f) => { const { set } = parse(f.live).trigger; return { f, wants: new Set(several(set.events)), first: set.once === 'once' }; })
			: [];
		if (!flows.length) return 0;
		const types = new Map<string, Array<{ type: string; label: string; permission?: string }>>();
		for (const e of (await ctx.core.events?.()) ?? []) for (const a of e.actions) types.set(a, [...(types.get(a) ?? []), { type: e.type, label: e.label, permission: e.permission }]);
		let made = 0;
		for (const r of rows) {
			const is = types.get(r.action) ?? [];
			if (!is.length) continue;
			const data = read<Record<string, unknown>>(r.data ?? '{}', {}), cause = /^workflows:(\d+)$/.exec(String(data.cause ?? ''));
			let behind: Awaited<ReturnType<typeof chain>> | null = null;
			for (const { f, wants, first } of flows) {
				const e = is.find((x) => wants.has(x.type));
				if (!e || (f.on_since ?? '') > r.at) continue;
				// It tells as whoever published it: nothing they may not know of themselves, also when their role is less than it was.
				if (e.permission && !(await ctx.core.staffMay?.(Number(f.published_by), e.permission))) continue;
				// A workflow's own changes never start it again, whether at once or by way of others.
				if (cause) { behind ??= await chain(ctx.db, Number(cause[1])); if (behind.flows.has(Number(f.id)) || behind.depth >= CHAIN_MAX) continue; }
				// Nor does anything that is said about itself: that it was published, that it failed.
				if (r.entity === 'workflow' && Number(r.entity_id) === Number(f.id)) continue;
				const { cause: _, ...said } = data;
				const got = await startRun(ctx, f, {
					once: first && r.entity_id !== null ? `o${r.entity}:${r.entity_id}` : `e${r.id}`, kind: r.entity,
					id: r.entity_id === null ? null : Number(r.entity_id), by: r.staff_id === null ? null : Number(r.staff_id),
					trigger: { event: e.type, what: e.label, at: r.at, kind: r.entity, data: said },
					...(cause ? { parent: { id: Number(cause[1]), depth: behind!.depth + 1 } } : {})
				});
				if (got?.first) made++;
			}
		}
		return made;
	});
}

/** Starts what is due by the clock. One that was missed is made up once, if it is less than a day late. */
export async function schedules(ctx: Ctx): Promise<number> {
	let made = 0;
	for (const f of await active(ctx.db, 'schedule')) {
		if (f.next_at && f.next_at > iso(ctx.now)) continue;
		await ctx.core.transaction(async () => {
			const row = await flowRow(ctx.db, f.id), c = cronOf(parse(f.live).trigger.set);
			if (row?.status !== 'active' || row.version_id !== f.version_id || row.next_at !== f.next_at) return;
			if (row.next_at && ctx.now.getTime() - Date.parse(row.next_at) < 86_400_000 && (await startRun(ctx, row, { once: `t${row.next_at}`, trigger: { at: row.next_at } }))?.first) made++;
			await ctx.db.run(`UPDATE ${F} SET next_at = ? WHERE id = ?`, c.ok ? nextTime(c.cron, ctx.now, ctx.zone)?.toISOString() ?? null : null, f.id);
		});
	}
	return made;
}

/** Starts with this when “Only when” was asked before the run was made: it isn't asked again. */
const TOOK = 'took:';
/** An automatic email is due: starts what waits for it, inside the same transaction. `'taken'` when one of them stands
 *  in for the email: it is on, whoever published it may still publish, and its “Only when” said yes. The program's own
 *  email goes in every other case, so nobody misses one because a workflow had nothing to say to them. */
export async function onEmail(
	ctx: Ctx,
	e: { id: string; label: string; first: boolean; to: string[]; subject: string; text: string; bookingId: number | null; data: Record<string, unknown>; secret: boolean }
): Promise<'taken' | undefined> {
	// Its own emails would go round and round; one with a sign-in link is nobody's to read.
	if (e.secret || e.id.startsWith('workflows.')) return undefined;
	let taken = false;
	// One that a workflow's own work led to never starts it again.
	const cause = /^workflows:(\d+)$/.exec(ctx.core.cause?.() ?? ''), behind = cause ? await chain(ctx.db, Number(cause[1])) : null;
	for (const f of await active(ctx.db, 'email')) {
		const set = parse(f.live).trigger.set, instead = set.instead === 'yes';
		if (!several(set.emails).includes(e.id) || (!e.first && !instead)) continue;
		if (behind && (behind.flows.has(Number(f.id)) || behind.depth >= CHAIN_MAX)) continue;
		const trigger = { email: e.id, what: e.label, to: e.to.join(', '), subject: e.subject, text: e.text, data: e.data };
		const takes = instead && (await wouldGo(ctx, f, trigger, e.bookingId)), key = randomBytes(9).toString('hex');
		// Asked again each minute while the program's own email is off: one run for the first time is enough.
		if (!e.first && !takes) continue;
		const got = await startRun(ctx, f, { once: `${takes ? TOOK : 'm'}${key}`, kind: e.bookingId ? 'booking' : '', id: e.bookingId, trigger,
			...(cause ? { parent: { id: Number(cause[1]), depth: behind!.depth + 1 } } : {}) });
		if (got && takes) taken = true;
	}
	return taken ? 'taken' : undefined;
}

/** Whether a workflow that stands in for an email will really go: asked before the email is held back. */
async function wouldGo(ctx: Ctx, f: FlowRow & { live: string }, said: Record<string, unknown>, booking: number | null): Promise<boolean> {
	const maker = await person(ctx.db, f.published_by);
	if (!maker || !(await mayRun(ctx.core, Number(maker.id))) || (await lately(ctx.db, Number(f.id), ctx.now)) >= HOUR_MAX) return false;
	const flow = parse(f.live), data: Data = { trigger: { id: booking, ...said } };
	await records(ctx, (await ctx.core.operations?.()) ?? [], Number(maker.id), data, { kind: booking ? 'booking' : '', id: booking, by: null });
	return only(ctx, flow, f, data, (await ctx.core.currency?.()) ?? 'USD').ok;
}

// ---------- telling people ----------

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' as const;
const GONE_PERSON = 'Whoever published it isn’t on the staff any more, and it did everything as them.';

const person = (db: Ctx['db'], id: number | null) =>
	(id === null ? Promise.resolve(undefined) : db.get<{ id: number; name: string; email: string }>('SELECT id, name, email FROM staff WHERE id = ? AND removed_at IS NULL', id));
const pageOf = (run: number) => `/p/workflows/run?id=${run}`;
/** Says to whoever published it (or, when they left, the administrators) that something is wrong. Never throws.
 *  @param run Which run: the word about it is that run's own doing, so it can't start the same workflow again. */
async function tell(ctx: Ctx, run: number, flow: Pick<FlowRow, 'id' | 'name' | 'tell' | 'published_by'>, title: string, href: string, why: string): Promise<void> {
	const say = async () => {
		const one = await person(ctx.db, flow.published_by), who = one && (await mayRun(ctx.core, Number(one.id))) ? one : undefined;
		if (flow.tell !== 'email') await ctx.core.notify?.({ ...(who ? { staffIds: [who.id] } : { role: 'admin' as const }), title: title.slice(0, 140), href, kind: 'workflows.failed' });
		if (flow.tell === 'bell') return;
		const to = who ? [who.email] : (await ctx.db.all<{ email: string }>(`SELECT email FROM staff WHERE role = 'admin' AND removed_at IS NULL ORDER BY id LIMIT 20`)).map((x) => x.email);
		// At most one an hour for a workflow, however often it fails.
		await ctx.core.autoEmail('workflows.failed', {
			to, once: `${flow.id}:${iso(ctx.now).slice(0, 13)}`, about: { entity: 'workflow', id: Number(flow.id) },
			values: { workflow: flow.name, what: title, why, link: `${ctx.core.origin()}/admin${href}` }
		});
	};
	try { if (flow.tell !== 'none') await ctx.core.because!(`workflows:${run}`, say); } catch (e) { console.error(`[workflows] couldn’t tell anybody: ${(e as Error).message}`); }
}

// ---------- doing ----------

/** The record an event is about, as the API gives it to the person who published the workflow. */
const readerOf = (ops: Operation[], kind: string): Operation | undefined => (kind ? ops.find((o) => o.op === readerName(kind) && !o.writes) : undefined);
const WORDS: Record<string, string> = { booking: 'Booking', item: 'Item', kit: 'Kit', model: 'Model', borrower: 'Person', invoice: 'Invoice' };

/** What a run works with: its workflow as it was published, whom it acts as, and its hands. */
interface Job { run: RunRow; flow: FlowRow; version: VersionRow; f: Flow; defs: Map<string, StepDef>; ops: Operation[]; as: number; lease: string; currency: string; clock: () => Date }
const around = (j: Job, zone: string): Around => ({ now: j.clock(), format: { zone, currency: j.currency }, workflow: { id: Number(j.flow.id), name: j.flow.name }, run: { id: Number(j.run.id) } });

/** Takes a run to go on with, if it may go on now and nobody else has it. */
async function claim(ctx: Ctx, id: number, lease: string, clock: () => Date): Promise<boolean> {
	const now = clock(), t = iso(now);
	return (await ctx.db.run(
		`UPDATE ${R} SET status = 'running', lease = ?, lease_until = ? WHERE id = ? AND ((status = 'queued' AND (wake_at IS NULL OR wake_at <= ?)) OR (status IN ('waiting','asked') AND wake_at <= ?) OR (status = 'running' AND lease_until < ?)) AND EXISTS (SELECT 1 FROM ${F} f WHERE f.id = ${R}.flow_id AND f.status = 'active')`,
		lease, iso(new Date(now.getTime() + LEASE)), id, t, t, t
	)).changes === 1;
}
/** Writes a run down, only while it is still ours and its workflow is on. Inside a step's transaction this is what makes
 *  the step and its place one. */
async function keep(
	ctx: Ctx, j: Job,
	p: { status: RunStatus; spot?: Spot; data?: Data; wake?: Date | null; error?: string; failedStep?: string; tries?: number; job?: boolean; begun?: boolean; about?: string }
): Promise<void> {
	const data = p.data ? JSON.stringify(p.data) : null, now = j.clock();
	if (data && data.length > DATA_MAX) throw new Failed('This run holds too much at once. Ask for fewer in its searches.');
	const over = ['done', 'failed', 'cancelled', 'skipped'].includes(p.status), going = p.status === 'running';
	const r = await ctx.db.run(`UPDATE ${R} SET status = ?, spot = coalesce(?, spot), data = coalesce(?, data), wake_at = ?, error = ?, failed_step = ?, tries = ?, jobs = jobs + ?, begun = CASE WHEN ? = 1 THEN 1 ELSE begun END, about = coalesce(?, about), ended_at = ?, lease = ?, lease_until = ? WHERE id = ? AND lease = ? AND status = 'running' AND EXISTS (SELECT 1 FROM ${F} f WHERE f.id = ${R}.flow_id AND f.status = 'active')`,
		p.status, p.spot ? JSON.stringify(p.spot) : null, data, p.wake ? iso(p.wake) : null, (p.error ?? '').slice(0, 1000), p.failedStep ?? '', p.tries ?? 0, p.job ? 1 : 0, p.begun ? 1 : 0, p.about?.slice(0, 200) ?? null, over ? iso(now) : null, going ? j.lease : null, going
			? iso(new Date(now.getTime() + LEASE))
			: null, j.run.id, j.lease);
	if (r.changes !== 1) throw new Lost();
	// Every run that goes wrong is said on the activity record, whoever is told and however often: another workflow can start on it.
	if (p.status === 'failed' || p.status === 'unsure') await ctx.core.because!(
		`workflows:${j.run.id}`,
		() => ctx.core.audit('workflow_failed', 'workflow', Number(j.flow.id), {
			run: Number(j.run.id), why: (p.error ?? '').slice(0, 300), ...(p.failedStep ? { step: p.failedStep } : {}),
			...(p.status === 'unsure' ? { unsure: true } : {})
		})
	);
	if (p.job) j.run.jobs = Number(j.run.jobs) + 1;
	j.run.tries = p.tries ?? 0;
}
/** One line on the run's page. A step that was begun before (a call to another system) has its line already. */
async function line(ctx: Ctx, j: Job, spot: Spot, id: string, p: { status: StepRow['status']; input?: unknown; output?: unknown; error?: string; row?: number | null; who?: string }): Promise<number> {
	const now = iso(j.clock()),
		step = find(j.f, id)?.step,
		input = JSON.stringify(p.input ?? {}),
		output = JSON.stringify(p.output ?? null),
		end = p.status === 'done' || p.status === 'failed' ? now : null;
	if (output.length > GIVES_MAX) throw new Failed('It gave back too much to keep. Ask for fewer at a time.');
	if (p.row) { await ctx.db.run(`UPDATE ${S} SET status = ?, output = ?, error = ?, ended_at = ? WHERE id = ?`, p.status, output, (p.error ?? '').slice(0, 1000), end, p.row); return p.row; }
	return Number((await ctx.db.run(
		`INSERT INTO ${S} (run_id, step_id, kind, title, status, turn, input, output, error, who, began_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		j.run.id, id, step?.kind ?? '', step ? titleOf(step, j.defs) : id, p.status, turnOf(j.f, spot, id),
		input.length > GIVES_MAX ? '{}' : input, output, (p.error ?? '').slice(0, 1000), p.who ?? '', now, end
	)).lastInsertRowid);
}

/** Who a “Who” box means: `admins`, `staff`, `maker` (whoever published it) or numbers. */
export const whoOf = (who: string, maker: number): { role: 'admin' | 'staff' } | { staffIds: number[] } =>
	who === 'admins'
		? { role: 'admin' }
		: who === 'staff' ? { role: 'staff' } : who === 'maker' ? { staffIds: [maker] } : { staffIds: several(who).map(Number).filter((n) => Number.isInteger(n) && n > 0) };

/** Refuses a list with something in it that isn't an email address, before anything is sent to the rest. */
export function allAddresses(to: string[]): void {
	const bad = to.filter((x): boolean => !isEmailAddress(x));
	if (bad.length) throw new Failed(`“To” holds something that isn’t an email address: ${bad.slice(0, 3).map((x) => `“${x.slice(0, 80)}”`).join(', ')}. Nobody was sent anything.`);
}

/** The hands of a real run. Everything but `request` writes in the step's own transaction. */
function handsOf(ctx: Ctx, j: Job, spot: Spot, call: typeof callOut, begun: { row: number | null }): Acts {
	const source = `${j.run.id}:${j.run.jobs}`, booking = j.run.about_kind === 'booking' && j.run.about_id ? Number(j.run.about_id) : null;
	const child = { id: Number(j.run.id), depth: Number(j.run.depth) + 1 }, event = eventOf(j.run),
		from = { workflow: j.flow.name, run: Number(j.run.id), ...(event ? { event } : {}) };
	let who: Promise<Starter> | null = null;
	/** Whoever published this one, and what their role allows now. */
	const starter = () => (who ??= starterOf(ctx.core, j.as));
	const deep = () => { if (child.depth > CHAIN_MAX) throw new Failed(`Workflows can start each other at most ${CHAIN_MAX} times in a row.`); };
	const notice = async (who: string, title: string, href: string, kind: string) => {
		const to = whoOf(who, j.as);
		if ('staffIds' in to && !to.staffIds.length) throw new Failed('“Who” names nobody on the staff.');
		const r = await ctx.core.notify?.({ ...to, title: title.replace(/\s+/g, ' ').trim().slice(0, 140), href, kind });
		return r ?? { ok: false, delivered: 0, message: 'Notices need the Notifications plugin.' };
	};
	/** Written down before something is done that can't be taken back: if the program stops in between, the run knows it can't know. */
	const about = (input: unknown) =>
		ctx.core.transaction(async () => { await keep(ctx, j, { status: 'running', tries: Number(j.run.tries) }); begun.row = await line(ctx, j, spot, spot.at!, { status: 'begun', input }); });
	/** A paper as whoever published this may print it. */
	const printed = async (p: { what: string; id: number }) => {
		const [op, kind] = p.what.split(':'),
			got = (await ctx.core.operate!(
				op, op === 'getSheet' ? { sheet: kind, file: 'xlsx' } : { id: p.id, ...(kind ? { kind, file: 'pdf' } : {}) }, j.as
			)) as { filename?: string; base64?: string; pdf?: { filename: string; base64: string } | null };
		const file = got.pdf ?? got;
		if (!file.base64) throw new Failed('The paper couldn’t be printed.');
		return { filename: file.filename ?? 'paper.pdf', type: op === 'getSheet' ? XLSX : 'application/pdf' as const, content: new Uint8Array(Buffer.from(file.base64, 'base64')) };
	};
	return {
		async operate(def, args) {
			const o = def.outside ? j.ops.find((x) => x.op === def.op) : undefined;
			if (!o?.writes) return ctx.core.operate!(def.op!, args, j.as);
			// Like a web request: first that it is about to be done, then the thing itself, and never by itself again.
			await about(args);
			try { return await ctx.core.operate!(def.op!, args, j.as); } catch (e) {
				if ((e as Error).name === 'OperationRefused') throw e;
				console.error(`[workflows] run ${j.run.id}, ${def.op}: ${(e as Error).message}`);
				throw new Failed('Something went wrong in the program itself. It may have been sent all the same, so it isn’t tried again.');
			}
		},
		async notify(who, title, href) {
			const r = await notice(who, title, href ?? '/', 'workflows.notice');
			if (!r.ok) throw new Failed(r.message ?? 'The notice couldn’t be delivered.');
			if (!r.delivered) throw new Failed('Nobody was told: whoever “Who” names isn’t on the staff any more.');
			return r.delivered;
		},
		async email(to, subject, body, paper, sheet) {
			if (!to.length) throw new Failed('“To” came out empty.');
			allAddresses(to);
			const book = sheet
				&& {
					filename: `${subject.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'list'}.xlsx`, type: XLSX,
					content: await ctx.core.workbook!(subject, sheet.header, sheet.rows)
				};
			const attachments = paper || book ? [...(paper ? [await printed(paper)] : []), ...(book ? [book] : [])] : undefined;
			const r = await ctx.core.autoEmail('workflows.message', {
				to: to.slice(0, 50), once: source, bookingId: booking, ...(booking ? {} : { about: { entity: 'workflow', id: Number(j.flow.id) } }),
				data: { run: Number(j.run.id) }, ...(attachments ? { attachments } : {}),
				values: { subject: subject.replace(/\s+/g, ' ').trim(), words: body }
			});
			const why: Record<string, string> = {
				off: 'Emails from workflows are switched off (Settings → Email → Automatic emails).',
				email_off: 'Email isn’t set up here (Settings → Email).', no_address: '“To” came out empty.',
				refused: r.message ?? 'The email was refused.', unknown: 'Emails from workflows aren’t here.'
			};
			if (why[r.did]) throw new Failed(why[r.did]);
			return true;
		},
		async chat(text) {
			const said: string[] = [];
			for (const id of await ctx.core.installed()) {
				const r = await ctx.core.use(id, 'post', { text: text.slice(0, 3000), source: `wf:${source}` }) as { label?: string } | null;
				if (r?.label) said.push(r.label);
			}
			if (!said.length) throw new Failed('No chat is connected here. Install and set up Slack or Teams first.');
			return said;
		},
		async request(c) {
			const bad = urlProblem(c.url), secret = c.secret ? ctx.core.unseal(c.secret) : '';
			if (bad) throw new Failed(bad);
			const own = secret ? /^\s*([A-Za-z0-9-]{1,80})\s*:\s*(\S.*?)\s*$/.exec(secret) : null;
			if (c.secret && !own) throw new Failed('The secret header can’t be read any more. Type it again.');
			await about({ method: c.method, url: c.url, ...(c.body ? { body: c.body } : {}) });
			const json = /^\s*[[{]/.test(c.body),
				r: Called = await call(c.url, {
					method: c.method, outside: !ownNetworkAllowed(),
					headers: {
						'user-agent': 'CineCheck-Workflows', 'idempotency-key': `wf-${source}`,
						...(c.body && !c.headers['content-type'] ? { 'content-type': json ? 'application/json' : 'text/plain; charset=utf-8' } : {}),
						...c.headers, ...(own ? { [own[1].toLowerCase()]: own[2] } : {})
					},
					...(c.method === 'GET' || !c.body ? {} : { body: c.body }), max: GIVES_MAX
				});
			const more = Number(j.run.tries) + 1 < c.tries;
			if (!r.ok) {
				if ((r.sent === 'no' || c.method === 'GET') && more) throw new Later(r.message);
				throw new Failed(r.sent === 'maybe' && c.method !== 'GET' ? `${r.message} It may have got there all the same, so it isn’t tried again.` : r.message);
			}
			if ((r.status === 429 || r.status === 503) && more) throw new Later(`It answered ${r.status}: too busy.`);
			if (r.status >= 300) throw new Failed(`It answered ${r.status}${r.body ? `: ${r.body.replace(/\s+/g, ' ').slice(0, 300)}` : '.'}`);
			return { status: r.status, body: /json/i.test(r.type) || /^\s*[[{]/.test(r.body) ? read<unknown>(r.body, r.body) : r.body };
		},
		async run(id, given) {
			deep();
			const f = await flowRow(ctx.db, id), live = f && (await versionRow(ctx.db, f.version_id));
			if (f?.status === 'active' && live) {
				if (f.starts !== 'called') throw new Failed(`“${f.name}” ${NOT_CALLED}`);
				const why = await closedTo({ db: ctx.db, defs: j.defs }, f, parse(live.flow), await starter());
				if (why) throw new Failed(why);
			}
			const got = f
				&& (await startRun({ ...ctx, now: j.clock() }, f, {
					once: `r${source}`, trigger: { given, from }, kind: j.run.about_kind, id: j.run.about_id === null ? null : Number(j.run.about_id),
					about: j.run.about, by: j.run.started_by, parent: child
				}));
			if (!got) throw new Failed(f ? `“${f.name}” isn’t on.` : 'That workflow isn’t here any more.');
			return got.id;
		},
		async signal(name, given) {
			deep();
			const behind = (await chain(ctx.db, Number(j.run.id))).flows;
			let started = 0;
			const refused: string[] = [];
			for (const f of await active(ctx.db, 'signal')) {
				if (parse(f.live).trigger.set.name?.trim().toLowerCase() !== name.trim().toLowerCase() || behind.has(Number(f.id))) continue;
				if (await closedTo({ db: ctx.db, defs: j.defs }, f, parse(f.live), await starter())) { refused.push(f.name); continue; }
				if ((await startRun({ ...ctx, now: j.clock() }, f, {
					once: `g${source}`, trigger: { given, from }, kind: j.run.about_kind, id: j.run.about_id === null ? null : Number(j.run.about_id),
					about: j.run.about, by: j.run.started_by, parent: child
				}))?.first) started++;
			}
			return { started, refused };
		},
		async ask(who, title) {
			const r = await notice(who, title, pageOf(Number(j.run.id)), 'workflows.question');
			if (r.ok && !Number(r.delivered)) throw new Failed('Nobody was asked: whoever “Who” names isn’t on the staff any more.');
		}
	};
}

/** How often a workflow has gone on in the last hour. */
const lately = async (db: Ctx['db'], flow: number, now: Date) =>
	Number((await db.get<{ n: number }>(
		`SELECT count(*) AS n FROM ${R} WHERE flow_id = ? AND begun = 1 AND status <> 'skipped' AND created_at > ?`,
		flow, iso(new Date(now.getTime() - 3_600_000))
	))!.n);
/** “Only when”, asked of what is known at the start. */
const only = (ctx: Ctx, f: Flow, row: Pick<FlowRow, 'id' | 'name'>, data: Data, currency: string) =>
	check(f.trigger.only, { ...data, workflow: { id: Number(row.id), name: row.name } }, { zone: ctx.zone, currency });
/** Reads what a start is about, as whoever published the workflow may see it, into `data.trigger`. */
async function records(ctx: Ctx, ops: Operation[], as: number, data: Data, about: { kind: string; id: number | null; by: number | null }) {
	const trigger = { ...(data.trigger as Record<string, unknown>) };
	const look = async (k: string, n: number) => {
		const op = readerOf(ops, k);
		if (!op || trigger[k] !== undefined) return;
		// Not theirs to see, or gone since: then the workflow has its number, and no more.
		const got = await ctx.core.operate!(op.op, { id: n }, as).catch(() => null);
		if (got) trigger[k] = got;
	};
	if (about.kind && about.id) await look(about.kind, about.id);
	const other = (trigger.data as Record<string, unknown> | undefined)?.booking;
	if (typeof other === 'number') await look('booking', other);
	const by = await person(ctx.db, about.by);
	if (by) trigger.by = { id: Number(by.id), name: by.name };
	data.trigger = trigger;
	return trigger;
}

/** Before its first step: the record it is about is read, and “Only when” is asked. `skip` when it needn't go on,
 *  `round` when it has run too often. */
async function begin(ctx: Ctx, j: Job, data: Data): Promise<'go' | 'skip' | 'round'> {
	const kind = j.run.about_kind, id = j.run.about_id === null ? null : Number(j.run.about_id);
	const trigger = await records(ctx, j.ops, j.as, data, { kind, id, by: j.run.started_by });
	const rec = trigger[kind], name = rec && kind !== 'booking' ? nameOf(rec) : '';
	const about = j.run.about || (id && kind ? `${WORDS[kind] ?? kind[0].toUpperCase() + kind.slice(1).replace(/_/g, ' ')} ${name && name !== String(id) ? name : `#${id}`}` : '');
	const asked = j.run.once_key.startsWith(TOOK) ? { ok: true, why: [] } : only(ctx, j.f, j.flow, data, j.currency);
	// “Only the first time” counts the times it did something: a start that “Only when” stops leaves the record for later.
	if (!asked.ok) {
		await keep(ctx, j, { status: 'skipped', data, about, error: asked.why.join('; '), begun: true });
		if (j.run.once_key.startsWith('o')) await ctx.db.run(`UPDATE ${R} SET once_key = ? WHERE id = ?`, `skipped:${j.run.id}`, j.run.id);
		return 'skip';
	}
	if ((await lately(ctx.db, Number(j.flow.id), j.clock())) >= HOUR_MAX) return 'round';
	await keep(ctx, j, { status: 'running', data, about, begun: true });
	if (j.run.once_key.startsWith('o')) await ctx.db.run(`INSERT INTO ${O} (flow_id, once_key) VALUES (?, ?) ON CONFLICT DO NOTHING`, j.flow.id, j.run.once_key);
	return 'go';
}

/**
 * Goes on with a run until it waits, ends or the time is up. Safe to call at any moment, from anywhere: it does nothing
 * unless the run may go on now.
 * @param o For tests, and for a page that waits only a moment.
 */
export async function advance(ctx: Ctx, id: number, o: Hands = {}): Promise<void> {
	const clock = o.clock ?? (() => new Date()), lease = randomBytes(9).toString('hex');
	if (!(await claim(ctx, id, lease, clock))) return;
	const run = (await runRow(ctx.db, id))!, flow = (await flowRow(ctx.db, Number(run.flow_id)))!, version = (await versionRow(ctx.db, Number(run.version_id)))!;
	const ops = (await ctx.core.operations?.()) ?? [], maker = await person(ctx.db, version.published_by);
	const j: Job = { run, flow, version, f: parse(version.flow), defs: byKind(stepsNow(ops)), ops, as: Number(maker?.id ?? 0), lease, currency: (await ctx.core.currency?.()) ?? 'USD', clock };
	const off = async (why: string, who: FlowRow = flow) => {
		await back();
		if ((await pause({ ...ctx, now: clock() }, Number(flow.id), why)).ok) await tell(ctx, id, who, `“${flow.name}” turned itself off`, `/p/workflows/edit?id=${flow.id}`, why);
	};
	/** The person this run acts as may not have it any more. When what is on now is still theirs, the workflow turns itself
	 *  off. When somebody published it since, only what is left of the old version ends, and the workflow stays on. */
	const nobody = async (why: string) => {
		if (Number(flow.version_id) === Number(run.version_id)) return off(why === GONE_PERSON ? `${why} Look it over and publish it again.` : why, { ...flow, published_by: null });
		const said = `${why === GONE_PERSON ? why : 'Whoever published the version it began with may not publish workflows any more, and it did everything as them.'} It was published again since, so this run ended.`;
		await back();
		const n = await ctx.core.transaction(async () => {
			const ended = (await ctx.db.run(
				`UPDATE ${R} SET status = 'cancelled', error = ?, lease = NULL, lease_until = NULL, ended_at = ? WHERE flow_id = ? AND version_id IN (SELECT id FROM ${V} WHERE flow_id = ? AND published_by = ?) AND version_id <> ? AND status IN ('queued','waiting','asked')`,
				said, iso(clock()), flow.id, flow.id, version.published_by, flow.version_id
			)).changes;
			if (ended) await ctx.core.because!(`workflows:${id}`, () => ctx.core.audit('workflow_runs_ended', 'workflow', Number(flow.id), { runs: ended, version: Number(version.number) }));
			return ended;
		});
		if (n) await tell(ctx, id, flow, `“${flow.name}”: ${n === 1 ? 'one run' : `${n} runs`} of version ${version.number} ended`, `/p/workflows/runs?id=${flow.id}`, said);
	};
	const back = () => ctx.db.run(`UPDATE ${R} SET status = 'queued', lease = NULL, lease_until = NULL WHERE id = ? AND lease = ? AND status = 'running'`, id, lease);
	let spot = read<Spot>(run.spot, start(j.f)), data = read<Data>(run.data, {});
	try {
		if (!maker) {
			await nobody(GONE_PERSON);
			return;
		}
		if (!(await mayRun(ctx.core, j.as))) { await nobody(LESS); return; }
		const open = await ctx.db.get<StepRow>(`SELECT * FROM ${S} WHERE run_id = ? AND status = 'begun' ORDER BY id LIMIT 1`, id);
		if (open) {
			await ctx.core.transaction(() =>
				keep(ctx, j, { status: 'unsure', error: 'The program stopped while it was handing this to another system. We can’t tell whether it got there.', failedStep: open.step_id }));
			await tell(ctx, id, flow, `“${flow.name}” needs you: did it get through?`, pageOf(id), 'The program stopped while it was handing something to another system.');
			return;
		}
		if (!Number(run.begun)) {
			const how = await ctx.core.transaction(() => begin(ctx, j, data));
			if (how === 'round') await off(`It ran ${HOUR_MAX} times in an hour, which looks like something going round and round.`);
			if (how !== 'go') return;
		}
		// The time for an answer is up.
		const asked = spot.at ? (data[spot.at] as { open?: boolean } | undefined)?.open === true : false;
		if (asked) {
			const at = spot.at!;
			data = { ...data, [at]: { answer: 'late', by: '', note: '' } };
			spot = into(j.f, spot, at, 'late');
			await ctx.core.transaction(async () => {
				await ctx.db.run(`UPDATE ${S} SET status = 'done', output = ?, ended_at = ? WHERE run_id = ? AND step_id = ? AND status = 'asked'`, JSON.stringify({ answer: 'late' }), iso(clock()), id, at);
				await keep(ctx, j, { status: 'running', spot, data });
			});
		}
		for (;;) {
			if (spot.at === null) { await ctx.core.transaction(() => keep(ctx, j, { status: 'done' })); return; }
			if (o.until !== undefined && Date.now() > o.until) { await back(); return; }
			const at = spot.at, begun = { row: null as number | null };
			try {
				// Asked again before every step: a right that was taken away counts from that moment.
				if (!(await mayRun(ctx.core, j.as))) { await nobody(LESS); return; }
				if (Number(run.jobs) >= JOBS_MAX) throw new Failed(`A run does at most ${JOBS_MAX.toLocaleString('en-US')} steps.`);
				if (!find(j.f, at)) throw new Failed('This step isn’t in the workflow.');
				const acts = handsOf(ctx, j, spot, o.call ?? callOut, begun), here = spot, had = data;
				const doing = () => ctx.core.because!(`workflows:${id}`, () => doStep({ flow: j.f, spot: here, data: had }, j.defs, acts, around(j, ctx.zone)));
				const after = async (out: Outcome): Promise<Outcome> => {
					if (out.row) await line(ctx, j, here, at, {
						status: out.asked ? 'asked' : out.end?.status === 'failed' ? 'failed' : 'done',
						error: out.end?.status === 'failed' ? out.end.why || 'It counts as failed.' : '', input: out.row.input, output: out.row.output,
						row: begun.row, who: out.asked ? String(out.row.input.who ?? '') : ''
					});
					const status: RunStatus = out.end ? out.end.status : out.asked ? 'asked' : out.wait ? 'waiting' : out.spot.at === null ? 'done' : 'running';
					await keep(ctx, j, { status, spot: out.spot, data: out.data, wake: out.wait ?? null, error: out.end?.why ?? '', failedStep: out.end?.status === 'failed' ? at : '', job: true });
					return out;
				};
				const outside = j.defs.get(find(j.f, at)!.step.kind)?.outside && !here.back;
				const out = outside ? await doing().then((x) => ctx.core.transaction(() => after(x))) : await ctx.core.transaction(async () => after(await doing()));
				({ spot, data } = out);
				if (out.end?.status === 'failed') await tell(ctx, id, flow, `“${flow.name}” stopped: ${out.end.why || 'it counts as failed'}`, pageOf(id), out.end.why);
				if (out.end || out.asked || out.wait || spot.at === null) return;
			} catch (e) {
				if (e instanceof Lost) throw e;
				const next = await failed(ctx, j, spot, data, begun.row, e as Error);
				if (!next) return;
				({ spot, data } = next);
			}
		}
	} catch (e) {
		// Stopped or turned off under us: the step that was being done was taken back with its transaction.
		await back().catch(() => {});
		if (!(e instanceof Lost)) console.error(`[workflows] run ${id}: ${(e as Error).message}`);
	}
}

/** A step couldn't be done. Tried again later when that may help; else the Try it stands in goes on, or the run ends. */
async function failed(ctx: Ctx, j: Job, spot: Spot, data: Data, row: number | null, e: Error): Promise<{ spot: Spot; data: Data } | null> {
	const at = spot.at!, tries = Number(j.run.tries), refused = e instanceof Failed || e.name === 'OperationRefused', later = e instanceof Later;
	const said = refused || later ? e.message : 'Something went wrong in the program itself.';
	if (!refused && !later) console.error(`[workflows] run ${j.run.id}, step ${at}: ${e.message}`);
	const again = later ? 60_000 : refused ? null : AGAIN[tries] ?? null;
	return ctx.core.transaction(async () => {
		if (again !== null) {
			if (row) await line(ctx, j, spot, at, { status: 'failed', error: `${said} It is tried again in a minute.`, row });
			await keep(ctx, j, { status: 'queued', wake: new Date(j.clock().getTime() + again), tries: tries + 1, error: said });
			return null;
		}
		await line(ctx, j, spot, at, { status: 'failed', error: said, row });
		const c = caught(j.f, spot, at);
		if (c) {
			const next = { ...data, error: { message: said, step: at }, [c.by]: { failed: true, message: said } };
			await keep(ctx, j, { status: 'running', spot: c.spot, data: next, job: true });
			return { spot: c.spot, data: next };
		}
		await keep(ctx, j, { status: 'failed', error: said, failedStep: at });
		return null;
	}).then(async (next) => {
		if (!next && again === null) {
			const s = find(j.f, at)?.step;
			await tell(ctx, Number(j.run.id), j.flow, `“${j.flow.name}” failed${s ? ` at “${titleOf(s, j.defs)}”` : ''}`, pageOf(Number(j.run.id)), said);
		}
		return next;
	});
}

/** Once a minute: what happened, what is due by the clock, then every run that may go on, for a while. */
export async function tick(ctx: Ctx, o: Hands = {}): Promise<{ started: number; went: number }> {
	const started = (await collect(ctx)) + (await schedules(ctx)), until = o.until ?? Date.now() + 25_000, now = iso((o.clock ?? (() => new Date()))());
	const due = await ctx.db.all<{ id: number }>(
		`SELECT r.id FROM ${R} r JOIN ${F} f ON f.id = r.flow_id WHERE f.status = 'active' AND ((r.status = 'queued' AND (r.wake_at IS NULL OR r.wake_at <= ?)) OR (r.status IN ('waiting','asked') AND r.wake_at <= ?) OR (r.status = 'running' AND r.lease_until < ?)) ORDER BY coalesce(r.wake_at, r.created_at), r.id LIMIT 300`,
		now, now, now
	);
	let went = 0;
	for (const { id } of due) {
		if (Date.now() > until) break;
		await advance(ctx, Number(id), { ...o, until: Math.min(until, Date.now() + 10_000) });
		went++;
	}
	const before = (days: number) => iso(new Date(ctx.now.getTime() - days * 86_400_000));
	await ctx.db.run(
		`DELETE FROM ${R} WHERE id IN (SELECT id FROM ${R} WHERE ended_at IS NOT NULL AND (ended_at < ? OR (status = 'skipped' AND ended_at < ?)) ORDER BY id LIMIT 500)`,
		before(KEEP_DAYS), before(SKIPPED_DAYS)
	);
	return { started, went };
}

// ---------- what a person does with a run ----------

const no = (message: string): Said => ({ ok: false, message });
/** May this person answer? Whoever was asked, and whoever may publish workflows. */
export async function mayAnswer(ctx: Pick<Ctx, 'core' | 'staffId'>, who: string, maker: number | null, admin: boolean): Promise<boolean> {
	if (admin) return true;
	if (ctx.staffId === null) return false;
	const to = whoOf(who, maker ?? 0);
	return 'staffIds' in to ? to.staffIds.includes(ctx.staffId ?? 0) : to.role === 'staff' || (await ctx.core.staff()).some((s) => s.id === ctx.staffId && s.role === 'admin');
}
/** Somebody answers the question a run waits with. The first answer counts. */
export async function answer(ctx: Ctx, id: number, step: number, how: 'yes' | 'no', note: string, admin: boolean): Promise<Said> {
	return ctx.core.transaction(async () => {
		const run = await runRow(ctx.db, id), s = await ctx.db.get<StepRow>(`SELECT * FROM ${S} WHERE id = ? AND run_id = ?`, step, id);
		if (!run || !s || run.status !== 'asked' || s.status !== 'asked') return no('This question is answered already, or its time is up.');
		const v = (await versionRow(ctx.db, Number(run.version_id)))!;
		if (!(await mayAnswer(ctx, s.who, v.published_by, admin))) return no('This question is for somebody else.');
		const me = await person(ctx.db, ctx.staffId), said = { answer: how, by: me?.name ?? '', note: note.trim().slice(0, 500) }, f = parse(v.flow), spot = read<Spot>(run.spot, start(f));
		await ctx.db.run(`UPDATE ${S} SET status = 'done', output = ?, ended_at = ? WHERE id = ?`, JSON.stringify(said), iso(ctx.now), step);
		await ctx.db.run(
			`UPDATE ${R} SET status = 'queued', wake_at = NULL, spot = ?, data = ? WHERE id = ?`, JSON.stringify(into(f, spot, s.step_id, how)),
			JSON.stringify({ ...read<Data>(run.data, {}), [s.step_id]: said }), id
		);
		await ctx.core.audit('workflow_answered', 'workflow', Number(run.flow_id), { run: id, answer: how });
		return { ok: true as const };
	});
}
/** Stops a run where it is. What it did stays done. */
export async function cancel(ctx: Ctx, id: number): Promise<Said> {
	return ctx.core.transaction(async () => {
		const r = await ctx.db.run(
			`UPDATE ${R} SET status = 'cancelled', lease = NULL, lease_until = NULL, wake_at = NULL, ended_at = ? WHERE id = ? AND status IN ('queued','running','waiting','asked','unsure')`,
			iso(ctx.now), id
		);
		if (!r.changes) return no('It is over already.');
		await ctx.db.run(`UPDATE ${S} SET status = 'failed', error = 'The run was stopped.', ended_at = ? WHERE run_id = ? AND status IN ('begun','asked')`, iso(ctx.now), id);
		await ctx.core.audit('workflow_run_stopped', 'workflow', Number((await runRow(ctx.db, id))!.flow_id), { run: id });
		return { ok: true as const };
	});
}
/** Goes on with a run that failed, from the step that failed. What came before it isn't done again. */
export async function retry(ctx: Ctx, id: number): Promise<Said> {
	return ctx.core.transaction(async () => {
		const run = await runRow(ctx.db, id);
		if (!run || run.status !== 'failed') return no('Only a run that failed can go on from where it failed.');
		if ((await flowRow(ctx.db, Number(run.flow_id)))?.status !== 'active') return no('The workflow is off. Turn it on first.');
		if (read<Spot>(run.spot, { at: null, turns: {}, jumps: {} }).at === null) return no('It ended with a “Stop here” step, so there is nothing to go on with.');
		await ctx.db.run(`UPDATE ${R} SET status = 'queued', error = '', failed_step = '', tries = 0, wake_at = NULL, ended_at = NULL WHERE id = ?`, id);
		await ctx.core.audit('workflow_run_retried', 'workflow', Number(run.flow_id), { run: id });
		return { ok: true as const };
	});
}
/** Somebody looked whether the call that broke off got there: it did, and the run goes on; or it didn't, and it is made again. */
export async function settle(ctx: Ctx, id: number, got: boolean): Promise<Said> {
	return ctx.core.transaction(async () => {
		const run = await runRow(ctx.db, id), s = await ctx.db.get<StepRow>(`SELECT * FROM ${S} WHERE run_id = ? AND status = 'begun' ORDER BY id LIMIT 1`, id);
		if (!run || run.status !== 'unsure' || !s) return no('There is nothing to decide here any more.');
		const f = parse((await versionRow(ctx.db, Number(run.version_id)))!.flow), spot = read<Spot>(run.spot, start(f)), { after } = await import('./machine.ts');
		await ctx.db.run(
			`UPDATE ${S} SET status = ?, error = ?, ended_at = ? WHERE id = ?`, got ? 'done' : 'failed',
			got ? '' : 'It broke off, and somebody saw that it never got there.', iso(ctx.now), s.id
		);
		await ctx.db.run(
			`UPDATE ${R} SET status = 'queued', error = '', failed_step = '', wake_at = NULL, spot = ?, data = ? WHERE id = ?`,
			JSON.stringify(got ? after(f, spot, s.step_id) : spot),
			JSON.stringify(got ? { ...read<Data>(run.data, {}), [s.step_id]: { status: null, body: null } } : read<Data>(run.data, {})), id
		);
		await ctx.core.audit('workflow_run_settled', 'workflow', Number(run.flow_id), { run: id, got });
		return { ok: true as const };
	});
}
