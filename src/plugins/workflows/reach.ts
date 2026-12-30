// What a workflow may be made to do by somebody else's. One acts as whoever published it, so whoever may start it, or
// hands it something, reaches as far as that person does: a start from another workflow, and a new secret for its
// address, are only for somebody who may do all of it themselves, unless its publisher opened it to every workflow here.
import type { CoreApi, PluginDb } from '../../lib/plugin-api.ts';
import { every, type Flow } from './flow.ts';
import { titleOf, type StepDef } from './steps.ts';
import { F, flowRow, parse, V, versionRow, type FlowRow } from './store.ts';
import { several } from './triggers.ts';

/** Somebody a workflow is started for or by: whoever published the one that starts it. */
export interface Starter { id: number | null; may: (op: string) => boolean }
/** Said when what starts a workflow isn't for this person to know of. */
export const NOT_YOURS = 'Your role doesn’t let you see when this happens.';
/** The events somebody may not know of (`permission` in the plugin that has them), by name. */
export const closedEvents = async (core: Pick<CoreApi, 'events'>, can?: (permission: string) => boolean): Promise<Set<string>> =>
	new Set(((await core.events?.()) ?? []).filter((e) => e.permission && !can?.(e.permission)).map((e) => e.type));
/** Whether a workflow is started by one of those. */
export const startsClosed = (f: Flow, closed: Set<string>): boolean => f.trigger.kind === 'event' && several(f.trigger.set.events).some((e) => closed.has(e));

interface Problem { id: string; title: string; why: string[] }
interface Here { db: PluginDb; defs: Map<string, StepDef> }

/** What a person's role allows now, one operation at a time. */
export async function starterOf(core: Pick<CoreApi, 'operations' | 'staffMay'>, id: number): Promise<Starter> {
	const ops = new Map(((await core.operations?.()) ?? []).map((o) => [o.op, o])), rights = new Map<string, boolean>();
	// An operation says which rights it asks for only by asking: each one is looked up before the answer counts.
	const asked = new Set<string>();
	for (const o of ops.values()) o.allowed((p) => { asked.add(p); return false; });
	for (const o of ops.values()) o.allowed((p) => { asked.add(p); return true; });
	for (const p of asked) rights.set(p, (await core.staffMay?.(id, p)) ?? false);
	return { id, may: (op) => !!ops.get(op)?.allowed((p) => rights.get(p) ?? false) };
}

const openTo = (f: Flow): boolean => f.trigger.set.who === 'any';
const waiting = (db: PluginDb, name: string) =>
	db.all<FlowRow & { live: string }>(`SELECT f.*, v.flow AS live FROM ${F} f JOIN ${V} v ON v.id = f.version_id
		WHERE f.status = 'active' AND f.starts = 'signal' ORDER BY f.id`)
		.then((all) => all.filter((x) => parse(x.live).trigger.set.name?.trim().toLowerCase() === name.trim().toLowerCase()));

/**
 * The first step in a workflow that this person's own role doesn't allow, also in the ones it starts in its turn.
 * @param f What it does, as it was published.
 * @returns The step's title, or null when they may do all of it.
 */
export async function beyond(here: Here, f: Flow, by: Starter, seen = new Set<number>()): Promise<string | null> {
	for (const s of every(f.steps)) {
		const title = titleOf(s, here.defs), op = here.defs.get(s.kind)?.op;
		const paper = s.kind === 'email' ? (s.set.paper ?? '').split(':')[0] : '';
		// A kept secret is somebody's right at another system.
		if ((op && !by.may(op)) || (paper && !by.may(paper)) || (s.kind === 'request' && s.set.secret)) return title;
		if (s.kind !== 'run' && s.kind !== 'signal') continue;
		// Which one it starts isn't known before it does.
		const which = (s.set[s.kind === 'run' ? 'flow' : 'name'] ?? '').trim();
		if (which.includes('{{')) return title;
		const next = s.kind === 'signal' ? await waiting(here.db, which) : [await flowRow(here.db, Number(which) || 0)];
		for (const x of next) {
			if (!x?.version_id || Number(x.published_by) === by.id || seen.has(Number(x.id))) continue;
			seen.add(Number(x.id));
			const flow = parse((await versionRow(here.db, x.version_id))!.flow);
			if (!openTo(flow) && (await beyond(here, flow, by, seen))) return title;
		}
	}
	return null;
}

/**
 * Why a workflow may not be started for somebody else's; null when it may.
 * @param f What runs: the published version.
 */
export async function closedTo(here: Here, row: Pick<FlowRow, 'name' | 'published_by'>, f: Flow, by: Starter): Promise<string | null> {
	if (openTo(f) || (by.id !== null && Number(row.published_by) === by.id)) return null;
	const step = await beyond(here, f, by);
	return step
		? `“${row.name}” does more than whoever published this one may do (“${step}”). Whoever published “${row.name}” can open it to every workflow here.`
		: null;
}

export const NOT_CALLED = 'can’t be run from another workflow. It starts by itself: make “Another workflow runs it” what starts it.';
/** What stands in the way of each “Run a workflow” step, before it is published. */
export async function callProblems(ctx: { db: PluginDb; staffId: number | null }, f: Flow, defs: Map<string, StepDef>, may: (op: string) => boolean): Promise<Problem[]> {
	const out: Problem[] = [];
	for (const s of every(f.steps)) {
		const id = s.kind === 'run' ? Number(s.set.flow) : 0, row = id ? await flowRow(ctx.db, id) : undefined;
		if (s.kind !== 'run' || !s.set.flow || Number.isNaN(id)) continue;
		const v = await versionRow(ctx.db, row?.version_id ?? null), flow = row && parse(v?.flow ?? row.draft);
		const why = !row || !flow ? 'That workflow isn’t here any more.'
			: flow.trigger.kind !== 'called' ? `“${row.name}” ${NOT_CALLED}`
			: v ? await closedTo({ db: ctx.db, defs }, row, flow, { id: ctx.staffId, may }) : null;
		if (why) out.push({ id: s.id, title: titleOf(s, defs), why: [why] });
	}
	return out;
}
