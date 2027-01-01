// Suggestions for how the program is set up, kept until someone who may change Settings decides (opencinecheck.com/docs/settings/setup-guide).
// Making one changes nothing. Applying one applies only what that person left ticked, once.
import { sql } from 'kysely';
import type { SetupChange, SetupProposal } from '../plugin-api.ts';
import { changesFor, mergeChanges, type GuideAnswers } from '../setup-guide.ts';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { applySetup, checkSetup, MAX_CHANGES, setupState } from './setup-changes.ts';

/** Suggestions waiting at once: past this, decide some first. */
export const MAX_OPEN = 20;
/** And from one key, so one assistant can't fill the list. */
export const MAX_EACH = 5;

/** Never one: past what a database id can be, or not a whole number. */
const isId = (id: number) => Number.isInteger(id) && id > 0 && id <= 2_000_000_000;

interface Row {
	id: number; source: string; summary: string; changes: string; status: SetupProposal['status']; result: string; created_at: string;
	decided_at: string | null; decided_by: string | null
}
const PICK = sql`SELECT p.id, p.source, p.summary, p.changes, p.status, p.result, p.created_at, p.decided_at, s.name AS decided_by FROM setup_proposals p LEFT JOIN staff s ON s.id = p.decided_by`;

/** A suggestion as the page shows it, with what each change would do now. */
async function whole(r: Row, s?: Store, read?: Awaited<ReturnType<typeof setupState>>): Promise<SetupProposal> {
	const list = JSON.parse(r.changes) as SetupChange[];
	const now = r.status === 'open' ? (read ?? (await setupState(s))) : undefined;
	const about = now ? new Map(now.plugins.map((p) => [p.id, p.description])) : new Map<string, string>();
	const changes = [];
	for (const [n, change] of list.entries()) {
		// Once it is decided, what each change was is in the result: "now" would compare it with itself.
		const c = now ? await checkSetup(change, s, now) : null;
		changes.push({
			n, change, ...(c ? (c.ok ? { label: c.label, from: c.from, to: c.to, same: c.same } : { label: c.message, problem: c.message }) : {}),
			...(change.kind === 'install' && about.has(change.plugin) ? { about: about.get(change.plugin) } : {})
		});
	}
	return { id: r.id, source: r.source, summary: r.summary, status: r.status, result: r.result, created_at: r.created_at, decided_at: r.decided_at, decided_by: r.decided_by, changes };
}

/** A suggestion with each of its changes, or null. */
export async function proposal(id: number, s?: Store): Promise<SetupProposal | null> {
	const r = isId(id) ? await get<Row>(sql`${PICK} WHERE p.id = ${id}`, s) : undefined;
	return r ? await whole(r, s) : null;
}

/** The suggestions nobody has decided on, each compared with how things are now. */
export async function openProposals(s?: Store): Promise<SetupProposal[]> {
	const out = [];
	const rows = await all<Row>(sql`${PICK} WHERE p.status = 'open' ORDER BY p.id DESC LIMIT ${MAX_OPEN}`, s);
	const now = rows.length ? await setupState(s) : undefined;
	for (const r of rows) out.push(await whole(r, s, now));
	return out;
}

/** The last 20 that were decided. */
export async function decidedProposals(s?: Store): Promise<SetupProposal[]> {
	const out = [];
	for (const r of await all<Row>(sql`${PICK} WHERE p.status <> 'open' ORDER BY p.decided_at DESC, p.id DESC LIMIT 20`, s)) out.push(await whole(r, s));
	return out;
}

/**
 * Keep a suggestion. `answers` are the guide's; `changes` are added to them and win over them. Every change has to be
 * one that could be made now, and at least one has to change something: the ones already so are left out.
 * @param input Who suggests it, why, the guide's answers and any other changes.
 * @returns Its id, and in `already` how many changes were so already; or what is wrong.
 */
export async function propose(
	input: { source: string; summary?: string; answers?: GuideAnswers; changes?: SetupChange[] }, staffId: number | null, s?: Store
): Promise<{ ok: true; id: number; already: number } | { ok: false; message: string }> {
	const from = changesFor(input.answers ?? {});
	if (!from.ok) return from;
	const list = mergeChanges([...from.changes, ...(input.changes ?? [])]);
	if (list.length > MAX_CHANGES) return { ok: false, message: `Suggest at most ${MAX_CHANGES} changes at once.` };
	const now = await setupState(s);
	const on = new Set(now.plugins.filter((p) => p.enabled).map((p) => p.id));
	const keep: SetupChange[] = [], wrong: string[] = [];
	for (const c of list) {
		const k = await checkSetup(c, s, now);
		if (!k.ok) wrong.push(k.message);
		else if (c.kind === 'setting'
			&& !on.has(c.plugin)
			&& !list.some((x) => x.kind === 'install' && x.plugin === c.plugin)) wrong.push(`${k.label}: that plugin isn’t installed, so suggest installing it too.`);
		else if (!k.same) keep.push(c);
	}
	if (wrong.length) return { ok: false, message: wrong.slice(0, 10).join(' ') };
	if (!keep.length) return { ok: false, message: 'Everything is set that way already: there is nothing to change.' };
	// A plugin's settings right after installing it, so the list reads one plugin at a time.
	const first = (c: SetupChange) => (c.kind === 'setting' ? keep.findIndex((x) => x.kind === 'install' && x.plugin === c.plugin) : keep.indexOf(c));
	const order = new Map(keep.map((c) => [c, first(c) < 0 ? keep.length : first(c)]));
	keep.sort((a, b) => order.get(a)! - order.get(b)! || Number(a.kind === 'setting') - Number(b.kind === 'setting'));
	return await immediate(async () => {
		const n = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM setup_proposals WHERE status = 'open'`, s))!.n);
		if (n >= MAX_OPEN) return { ok: false as const, message: `${MAX_OPEN} suggestions are waiting already. Someone who may change Settings decides on them first, under Settings → Set-up guide.` };
		if (!staffId
			&& Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM setup_proposals WHERE status = 'open' AND source = ${input.source.slice(0, 120)}`, s))!.n) >= MAX_EACH) return {
				ok: false as const,
				message: `${MAX_EACH} of your suggestions are waiting already. Someone who may change Settings decides on them first, under Settings → Set-up guide.`
			};
		const r = await run(
			sql`INSERT INTO setup_proposals (source, summary, changes, created_at) VALUES (${input.source.slice(0, 120)}, ${String(input.summary ?? '').trim().slice(0, 1000)}, ${JSON.stringify(keep)}, ${nowIso()})`,
			s
		);
		const id = Number(r.lastInsertRowid);
		await audit('setup_proposed', 'setup_proposal', id, { changes: keep.length }, staffId, s);
		return { ok: true as const, id, already: list.length - keep.length };
	}, s);
}

const GONE = 'Someone already decided on that suggestion.';

/**
 * Apply the ticked changes of an open suggestion. It is taken first, so two presses never apply it twice.
 * @param id The suggestion.
 * @param ticked The places of the ticked changes in its list.
 * @returns What to say.
 */
export async function applyProposal(id: number, ticked: number[], staffId: number, s?: Store): Promise<{ ok: boolean; message: string }> {
	const p = isId(id) ? await get<{ changes: string }>(sql`SELECT changes FROM setup_proposals WHERE id = ${id} AND status = 'open'`, s) : undefined;
	if (!p) return { ok: false, message: GONE };
	const list = (JSON.parse(p.changes) as SetupChange[]).filter((_, n) => ticked.includes(n));
	if (!list.length) return { ok: false, message: 'Tick at least one change, or dismiss the suggestion.' };
	const took = await run(sql`UPDATE setup_proposals SET status = 'applied', decided_at = ${nowIso()}, decided_by = ${staffId} WHERE id = ${id} AND status = 'open'`, s);
	if (!took.changes) return { ok: false, message: GONE };
	const r = await applySetup(list, staffId, s);
	// Nothing was allowed or made: it goes back to waiting.
	if (!r.done.length && (r.refused.length || !r.ok)) {
		await run(sql`UPDATE setup_proposals SET status = 'open', decided_at = NULL, decided_by = NULL WHERE id = ${id}`, s);
		return { ok: false, message: r.message };
	}
	await run(sql`UPDATE setup_proposals SET result = ${[...r.done, ...r.refused.map((x) => `Not made: ${x}`)].join('\n').slice(0, 8000)} WHERE id = ${id}`, s);
	await audit('setup_applied', 'setup_proposal', id, { done: r.done.length, refused: r.refused.length }, staffId, s);
	return { ok: !r.refused.length, message: r.message };
}

/** Sets a suggestion aside. Nothing it suggested is done. */
export async function dismissProposal(id: number, staffId: number, s?: Store): Promise<{ ok: boolean; message: string }> {
	if (!isId(id)) return { ok: false, message: GONE };
	const r = await run(sql`UPDATE setup_proposals SET status = 'dismissed', decided_at = ${nowIso()}, decided_by = ${staffId} WHERE id = ${id} AND status = 'open'`, s);
	if (!r.changes) return { ok: false, message: GONE };
	await audit('setup_dismissed', 'setup_proposal', id, {}, staffId, s);
	return { ok: true, message: 'Dismissed. Nothing was changed.' };
}
