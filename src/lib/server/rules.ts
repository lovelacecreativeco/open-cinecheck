// Checkout rules and borrower groups, read from and written to the database (opencinecheck.com/docs/settings/rules). What a rule means and
// how its value is chosen is in src/lib/rules.ts; here are the rows, the facts about a booking, and the writes.
import { readJson } from '../json.ts';
import type { Answer as GroupResult } from '../types/answers.ts';
import { sql } from 'kysely';
import { all, audit, get, nowIso, run, type Store } from './db.ts';
import { currentZone } from '../format.ts';
import { checkBooking, isOff, namesIn, resolve, type BookingFacts, type Broken, type CheckLine, type LentOnly, type Namer, type RuleRow, type Scope } from '../rules.ts';
export type { GroupResult };

/** A group of borrowers and how many are in it. */
export interface Group { id: number; name: string; note: string; borrowers: number }

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
/** How a group name is matched, the same on both databases: spaces collapsed, accents and case folded the same way. */
export const groupKey = (s: string) => clean(s).normalize('NFC').toLocaleLowerCase('en');

/** Borrowers whose group is this name (matched by groupKey). */
async function borrowersIn(name: string, s?: Store): Promise<number[]> {
	const k = groupKey(name);
	const rows = await all<{ id: number; group_name: string }>(sql`SELECT id, group_name FROM borrowers WHERE trim(group_name) <> ''`, s);
	return rows.filter((r) => groupKey(r.group_name) === k).map((r) => Number(r.id));
}

/** The groups, by name. */
export async function listGroups(s?: Store): Promise<Group[]> {
	const rows = await all<{ id: number; name: string; note: string }>(sql`SELECT id, name, note FROM borrower_groups`, s);
	const names = await all<{ group_name: string }>(sql`SELECT group_name FROM borrowers WHERE trim(group_name) <> ''`, s);
	const count = new Map<string, number>();
	for (const n of names) count.set(groupKey(n.group_name), (count.get(groupKey(n.group_name)) ?? 0) + 1);
	return rows
		.map((r) => ({ id: Number(r.id), name: r.name, note: r.note, borrowers: count.get(groupKey(r.name)) ?? 0 }))
		.sort((a, b) => groupKey(a.name).localeCompare(groupKey(b.name)));
}

async function groupNamed(name: string, s?: Store, except?: number): Promise<{ id: number; name: string } | null> {
	const k = groupKey(name);
	const rows = await all<{ id: number; name: string }>(sql`SELECT id, name FROM borrower_groups`, s);
	return rows.map((r) => ({ id: Number(r.id), name: r.name })).find((r) => groupKey(r.name) === k && r.id !== except) ?? null;
}

/** The group a name belongs to, made when it is new (a borrower saved with a group typed in). Blank: none. */
export async function ensureGroup(name: string, s?: Store): Promise<number | null> {
	const n = clean(name).slice(0, 80);
	if (!n) return null;
	const had = await groupNamed(n, s);
	if (had) return had.id;
	const r = await run(sql`INSERT INTO borrower_groups (name, created_at) VALUES (${n}, ${nowIso()})`, s);
	return Number(r.lastInsertRowid);
}

/** Every group name borrowers carry gets a group (names come in from imports, the shop and plugins too). */
export async function syncGroups(s?: Store): Promise<void> {
	const have = new Set((await all<{ name: string }>(sql`SELECT name FROM borrower_groups`, s)).map((r) => groupKey(r.name)));
	const names = await all<{ group_name: string }>(sql`SELECT DISTINCT group_name FROM borrowers WHERE trim(group_name) <> ''`, s);
	for (const n of names) {
		const k = groupKey(n.group_name);
		if (have.has(k)) continue;
		have.add(k);
		await ensureGroup(n.group_name, s);
	}
}

/**
 * The group a person is in, or null. People hold the group's name as text, so a name no group has counts for nothing.
 */
export async function groupOf(borrowerId: number, s?: Store): Promise<number | null> {
	const b = await get<{ group_name: string }>(sql`SELECT group_name FROM borrowers WHERE id = ${borrowerId}`, s);
	if (!b || !b.group_name.trim()) return null;
	return (await groupNamed(b.group_name, s))?.id ?? null;
}

/** Done, or why not. */

/** Adds a group. Two that differ only in case are one. */
export async function addGroup(name: string, note: string, staffId: number | null, s?: Store): Promise<GroupResult> {
	const n = clean(name);
	if (!n) return { ok: false, message: 'Enter the group’s name.' };
	if (n.length > 80) return { ok: false, message: 'Keep the name under 80 characters.' };
	const had = await groupNamed(n, s);
	if (had) return { ok: false, message: `There is already a group called ${had.name}.` };
	const r = await run(sql`INSERT INTO borrower_groups (name, note, created_at) VALUES (${n}, ${clean(note).slice(0, 200)}, ${nowIso()})`, s);
	await audit('group_added', 'borrower_group', Number(r.lastInsertRowid), { name: n }, staffId, s);
	return { ok: true, message: `Added the group ${n}.` };
}

/** Rename a group: its borrowers carry the new name too, in the same transaction. */
export async function renameGroup(id: number, name: string, staffId: number | null, s?: Store): Promise<GroupResult> {
	const g = await get<{ name: string }>(sql`SELECT name FROM borrower_groups WHERE id = ${id}`, s);
	if (!g) return { ok: false, message: 'That group isn’t there any more.' };
	const n = clean(name);
	if (!n) return { ok: false, message: 'Enter the group’s name.' };
	if (n.length > 80) return { ok: false, message: 'Keep the name under 80 characters.' };
	const other = await groupNamed(n, s, id);
	if (other) return { ok: false, message: `There is already a group called ${other.name}.` };
	for (const b of await borrowersIn(g.name, s)) await run(sql`UPDATE borrowers SET group_name = ${n} WHERE id = ${b}`, s);
	await run(sql`UPDATE borrower_groups SET name = ${n} WHERE id = ${id}`, s);
	await audit('group_renamed', 'borrower_group', id, { from: g.name, to: n }, staffId, s);
	return { ok: true, message: `Renamed ${g.name} to ${n}.` };
}

/**
 * Remove a group: its borrowers keep their records with no group, and its rule exceptions go. Refused while something is
 * lent only to it, since that gear would be open to everyone.
 * @param id The group.
 * @param staffId Who removed it.
 * @returns What went with it, in words, or why not.
 */
export async function removeGroup(id: number, staffId: number | null, s?: Store): Promise<GroupResult> {
	const g = await get<{ name: string }>(sql`SELECT name FROM borrower_groups WHERE id = ${id}`, s);
	if (!g) return { ok: false, message: 'That group isn’t there any more.' };
	// Gear lent only to this group would be lent to everyone without it: nobody means that by removing a group.
	const alone = await all<{ scope: 'category' | 'model'; scope_id: number }>(
		sql`SELECT scope, scope_id FROM lent_only GROUP BY scope, scope_id HAVING count(*) = 1 AND max(group_id) = ${id} ORDER BY scope, scope_id`,
		s
	);
	if (alone.length) {
		const name = await namer(s), names = alone.slice(0, 3).map((x) => bare(name(x.scope, Number(x.scope_id))));
		return {
			ok: false,
			message: `${names.join(', ')}${alone.length > 3 ? ` and ${alone.length - 3} more` : ''} ${alone.length === 1 ? 'is' : 'are'} lent only to ${g.name}. Change that first under Who may borrow what, or everyone could borrow ${alone.length === 1 ? 'it' : 'them'}.`
		};
	}
	await run(sql`DELETE FROM lent_only WHERE group_id = ${id}`, s);
	const ids = await borrowersIn(g.name, s);
	for (const b of ids) await run(sql`UPDATE borrowers SET group_name = '' WHERE id = ${b}`, s);
	const gone = await all<{ rule: string; value: number | null }>(sql`SELECT rule, value FROM rules WHERE scope = 'group' AND scope_id = ${id}`, s);
	await run(sql`DELETE FROM rules WHERE scope = 'group' AND scope_id = ${id}`, s);
	await run(sql`DELETE FROM borrower_groups WHERE id = ${id}`, s);
	await audit('group_removed', 'borrower_group', id, { name: g.name, borrowers: ids.length, exceptions: gone.map((x) => `${x.rule}=${x.value ?? 'none'}`).join(', ') }, staffId, s);
	return {
		ok: true,
		message: `Removed the group ${g.name}. ${ids.length === 1 ? 'Its borrower is' : `Its ${ids.length} borrowers are`} still here, with no group${gone.length ? `, and its ${gone.length === 1 ? 'exception is' : `${gone.length} exceptions are`} gone` : ''}.`
	};
}

// ---- Rules

/** The rules as they are set. */
export async function readRules(s?: Store): Promise<RuleRow[]> {
	const rows = await all<{ rule: string; scope: Scope; scope_id: number | null; value: number | null }>(sql`SELECT rule, scope, scope_id, value FROM rules`, s);
	return rows.map((r) => ({ rule: r.rule, scope: r.scope, scopeId: r.scope_id === null ? null : Number(r.scope_id), value: r.value === null ? null : Number(r.value) }));
}

/**
 * Set a rule's default (scope 'all') or one exception.
 * @param rule Its key.
 * @param scope What the value is for: everything, a group, a category or a model.
 * @param scopeId Which group, category or model; ignored for everything.
 * @param value Null: no limit.
 */
export async function setRule(rule: string, scope: Scope, scopeId: number | null, value: number | null, staffId: number | null, s?: Store): Promise<void> {
	const id = scope === 'all' ? null : scopeId;
	const was = await get<{ value: number | null }>(sql`SELECT value FROM rules WHERE rule = ${rule} AND scope = ${scope} AND coalesce(scope_id, 0) = ${id ?? 0}`, s);
	await run(sql`DELETE FROM rules WHERE rule = ${rule} AND scope = ${scope} AND coalesce(scope_id, 0) = ${id ?? 0}`, s);
	await run(sql`INSERT INTO rules (rule, scope, scope_id, value, created_at) VALUES (${rule}, ${scope}, ${id}, ${value}, ${nowIso()})`, s);
	const words = (v: number | null | undefined) => (v === undefined ? 'not set' : v === null ? 'no limit' : String(v));
	await audit(
		'rule_set', 'rule', null,
		{
			rule, scope, scope_id: id ?? 0, for: scope === 'all' ? 'everyone' : (await namer(s))(scope, id).replace(/^\(for (.*)\)$/, '$1'),
			from: words(was ? (was.value === null ? null : Number(was.value)) : undefined), to: words(value)
		},
		staffId, s
	);
}

/** Remove one exception; false when it wasn't there. */
export async function removeException(rule: string, scope: Scope, scopeId: number, staffId: number | null, s?: Store): Promise<boolean> {
	const was = await get<{ value: number | null }>(sql`SELECT value FROM rules WHERE rule = ${rule} AND scope = ${scope} AND scope_id = ${scopeId}`, s);
	if (!was) return false;
	const named = (await namer(s))(scope, scopeId).replace(/^\(for (.*)\)$/, '$1');
	await run(sql`DELETE FROM rules WHERE rule = ${rule} AND scope = ${scope} AND scope_id = ${scopeId}`, s);
	await audit('rule_exception_removed', 'rule', null, { rule, scope, scope_id: scopeId, for: named, was: was.value === null ? 'no limit' : String(was.value) }, staffId, s);
	return true;
}

/** A group, category or model is gone: its exceptions go with it (a new one may get its id later). */
export async function dropExceptionsFor(scope: 'group' | 'category' | 'model', id: number, s?: Store): Promise<void> {
	await run(sql`DELETE FROM rules WHERE scope = ${scope} AND scope_id = ${id}`, s);
	if (scope !== 'group') await run(sql`DELETE FROM lent_only WHERE scope = ${scope} AND scope_id = ${id}`, s);
}

/** A name without the "(for …)" around it. */
const bare = (said: string) => said.replace(/^\(for (.*)\)$/, '$1');

// ---- Who may borrow what

/** Every category and model that is lent only to some groups, by name. */
export async function lentOnly(s?: Store): Promise<Array<LentOnly & { name: string }>> {
	const rows = await all<{ scope: 'category' | 'model'; scope_id: number; group_id: number; grp: string; name: string | null }>(
		sql`SELECT o.scope, o.scope_id, o.group_id, g.name AS grp, coalesce(m.name, c.name) AS name FROM lent_only o JOIN borrower_groups g ON g.id = o.group_id
		    LEFT JOIN models m ON o.scope = 'model' AND m.id = o.scope_id LEFT JOIN categories c ON o.scope = 'category' AND c.id = o.scope_id ORDER BY lower(g.name)`,
		s
	);
	const by = new Map<string, LentOnly & { name: string; groups: Array<{ id: number; name: string }> }>();
	for (const r of rows) {
		const k = `${r.scope}:${r.scope_id}`;
		if (!by.has(k)) by.set(k, { scope: r.scope, scopeId: Number(r.scope_id), name: r.name ?? '', groups: [] });
		by.get(k)!.groups.push({ id: Number(r.group_id), name: r.grp });
	}
	return [...by.values()].filter((x) => x.name).sort((a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name));
}

/** The groups a model is lent to: its own, or else its category's. Null: everyone. */
const lentTo = (rows: readonly LentOnly[], modelId: number, categoryId: number | null): LentOnly | null =>
	rows.find((r) => r.scope === 'model' && r.scopeId === modelId) ?? rows.find((r) => r.scope === 'category' && r.scopeId === categoryId) ?? null;

/** The groups one model is lent to, for its page. Null: everyone. */
export async function modelLentTo(modelId: number, s?: Store): Promise<LentOnly | null> {
	const m = await get<{ category_id: number | null }>(sql`SELECT category_id FROM models WHERE id = ${modelId}`, s);
	return lentTo(await lentOnly(s), modelId, m?.category_id == null ? null : Number(m.category_id));
}

/**
 * Adds a group to who may borrow a category or a model. The first one ends lending it to everyone.
 * @param scope What it is about.
 * @param scopeId Its id.
 * @param groupId The group that may borrow it.
 * @param staffId Who changed it.
 * @returns What is so now, in words, or why not.
 */
export async function lendOnlyTo(scope: 'category' | 'model', scopeId: number, groupId: number, staffId: number | null, s?: Store): Promise<GroupResult> {
	const name = await namer(s), what = bare(name(scope, scopeId)), group = bare(name('group', groupId));
	if (!what) return { ok: false, message: 'Choose the gear.' };
	if (!group) return { ok: false, message: 'Choose who may borrow it.' };
	if (await get(sql`SELECT 1 AS x FROM lent_only WHERE scope = ${scope} AND scope_id = ${scopeId} AND group_id = ${groupId}`, s)) return { ok: true, message: `${what} was already lent to ${group}.` };
	await run(sql`INSERT INTO lent_only (scope, scope_id, group_id, created_at) VALUES (${scope}, ${scopeId}, ${groupId}, ${nowIso()})`, s);
	await audit('lent_only_added', 'rule', null, { scope, scope_id: scopeId, for: what, group }, staffId, s);
	const now = (await lentOnly(s)).find((x) => x.scope === scope && x.scopeId === scopeId)!;
	return { ok: true, message: `${what} is lent only to ${namesIn(now.groups.map((g) => g.name))}.` };
}

/**
 * Takes a group off who may borrow a category or a model. Without the last one, everyone may.
 * @param scope What it is about.
 * @param scopeId Its id.
 * @param groupId The group to take off.
 * @param staffId Who changed it.
 * @returns What is so now, in words, or why not.
 */
export async function stopLendingTo(scope: 'category' | 'model', scopeId: number, groupId: number, staffId: number | null, s?: Store): Promise<GroupResult> {
	const name = await namer(s), what = bare(name(scope, scopeId)), group = bare(name('group', groupId));
	const gone = await run(sql`DELETE FROM lent_only WHERE scope = ${scope} AND scope_id = ${scopeId} AND group_id = ${groupId}`, s);
	if (!gone.changes) return { ok: false, message: 'That was already gone. Nothing changed.' };
	await audit('lent_only_removed', 'rule', null, { scope, scope_id: scopeId, for: what, group }, staffId, s);
	const now = (await lentOnly(s)).find((x) => x.scope === scope && x.scopeId === scopeId);
	return { ok: true, message: now ? `${what} is lent only to ${namesIn(now.groups.map((g) => g.name))}.` : `Everyone may borrow ${what} again.` };
}

/** Names of groups, categories and models, for "(for Seniors)". */
export async function namer(s?: Store): Promise<Namer> {
	const g = new Map((await all<{ id: number; name: string }>(sql`SELECT id, name FROM borrower_groups`, s)).map((r) => [Number(r.id), r.name]));
	const c = new Map((await all<{ id: number; name: string }>(sql`SELECT id, name FROM categories`, s)).map((r) => [Number(r.id), r.name]));
	const m = new Map((await all<{ id: number; name: string }>(sql`SELECT id, name FROM models`, s)).map((r) => [Number(r.id), r.name]));
	return (scope, id) => {
		const map = scope === 'group' ? g : scope === 'category' ? c : scope === 'model' ? m : null;
		const n = map && id !== null ? map.get(id) : undefined;
		return n ? `(for ${n})` : '';
	};
}

/** A line of a booking, as the rules look at it. */
export type RuleLine = { modelId: number | null; kitModelId: number | null; qty: number };

/**
 * The facts a rule check needs about a borrower and some lines.
 * @param borrowerId Who it is for.
 * @param lines The models and kit models, with how many.
 * @returns The borrower's group, and the lines with what a rule looks at.
 */
export async function lineFacts(borrowerId: number, lines: readonly RuleLine[], s?: Store): Promise<{ groupId: number | null; lines: CheckLine[] }> {
	const groupId = await groupOf(borrowerId, s);
	const out: CheckLine[] = [], only = await lentOnly(s);
	// Lines of one model (several options) count together for "most of one model".
	const merged = new Map<string, RuleLine>();
	for (const l of lines) {
		const k = l.modelId !== null ? `m${l.modelId}` : `k${l.kitModelId}`;
		const had = merged.get(k);
		merged.set(k, had ? { ...had, qty: had.qty + l.qty } : { ...l });
	}
	for (const l of merged.values()) {
		if (l.modelId !== null) {
			const m = await get<{ name: string; category_id: number | null }>(sql`SELECT name, category_id FROM models WHERE id = ${l.modelId}`, s);
			out.push({
				name: m?.name ?? 'That model', qty: l.qty, groupId, categoryId: m?.category_id ?? null, modelId: l.modelId,
				only: lentTo(only, l.modelId, m?.category_id == null ? null : Number(m.category_id))
			});
		} else {
			const k = await get<{ name: string }>(sql`SELECT name FROM kit_models WHERE id = ${l.kitModelId}`, s);
			const kit = k?.name ?? 'That kit';
			out.push({ name: kit, qty: l.qty, groupId, categoryId: null, modelId: null });
			// A kit follows the gear inside it: each model its kits hold is asked the time rules (how long, how far
			// ahead) as a line of no quantity, so it never counts toward "most items" or "most of one model".
			const inside = await all<{ id: number; name: string; category_id: number | null }>(
				sql`SELECT DISTINCT m.id, m.name, m.category_id FROM kits k JOIN items i ON i.kit_id = k.id JOIN models m ON m.id = i.model_id WHERE k.kit_model_id = ${l.kitModelId} ORDER BY m.id`,
				s
			);
			for (const m of inside) out.push({
				name: `${m.name} (in ${kit})`, qty: 0, groupId, categoryId: m.category_id === null ? null : Number(m.category_id),
				modelId: Number(m.id), only: lentTo(only, Number(m.id), m.category_id === null ? null : Number(m.category_id))
			});
		}
	}
	return { groupId, lines: out };
}

/**
 * How long a model or kit type stays free after each return (Settings → Rules, Time between bookings).
 * @param t The model or the kind of kit.
 * @returns Minutes; 0 when the rule is off or not set. A kit: the most anything inside it needs.
 */
export async function gapMinutes(t: { modelId: number } | { kitModelId: number }, s?: Store): Promise<number> {
	const rows = (await all<{ rule: string; scope: Scope; scope_id: number | null; value: number | null }>(
		sql`SELECT rule, scope, scope_id, value FROM rules WHERE rule IN ('gap', 'gap_off')`, s
	)).map((r): RuleRow =>
		({ rule: r.rule, scope: r.scope, scopeId: r.scope_id === null ? null : Number(r.scope_id), value: r.value === null ? null : Number(r.value) }));
	if (!rows.length || isOff(rows, 'gap')) return 0;
	const inside = 'modelId' in t
		? await all<{ id: number; category_id: number | null }>(sql`SELECT id, category_id FROM models WHERE id = ${t.modelId}`, s)
		: await all<{ id: number; category_id: number | null }>(
			sql`SELECT DISTINCT m.id, m.category_id FROM kits k JOIN items i ON i.kit_id = k.id JOIN models m ON m.id = i.model_id WHERE k.kit_model_id = ${t.kitModelId} AND k.status NOT IN ('retired', 'lost') AND i.status NOT IN ('retired', 'lost')`,
			s
		);
	const each = (inside.length ? inside : [{ id: null, category_id: null }]).map((m) =>
		resolve(rows, 'gap', { groupId: null, categoryId: m.category_id === null ? null : Number(m.category_id), modelId: m.id === null ? null : Number(m.id) }).value ?? 0);
	return Math.max(0, ...each);
}

/** Every rule a booking (being made or changed) breaks. `added`: for a change that adds gear ('lines'), the lines
 *  added, which alone are asked the time rules. */
export async function checkRules(
	e: { borrowerId: number; pickupAt: Date; returnAt: Date; lines: readonly RuleLine[]; byStaff: boolean; now?: Date; added?: readonly RuleLine[] },
	what: 'all' | 'return' | 'lines' = 'all',
	s?: Store
): Promise<Broken[]> {
	const rows = await readRules(s);
	const f = await lineFacts(e.borrowerId, e.lines, s);
	const timeLines = e.added ? (await lineFacts(e.borrowerId, e.added, s)).lines : undefined;
	const facts: BookingFacts = { pickupAt: e.pickupAt, returnAt: e.returnAt, now: e.now ?? new Date(), byStaff: e.byStaff, lines: f.lines, groupId: f.groupId, timeLines, zone: currentZone() };
	const broken = checkBooking(rows, facts, await namer(s), what);
	// Gear added or passed on: no time can be chosen there, so the advice at the end ("Choose an earlier return time.")
	// is left off.
	return what === 'lines' ? broken.map((b) => ({ ...b, message: b.message.replace(/ Choose an? [^.]*\.$/, '') })) : broken;
}

/** The refusals and allowances of late, for the Rules page (from the activity log). */
/**
 * The latest refusals and allowances: repeats of the same refusal on the same checkout folded into one row with a
 * count, and allowances listed apart so refusals never push them out.
 * @param limit How many rows at most.
 * @param kind Refused, or allowed once in spite of a rule.
 * @param before Only rows older than this one of the audit log.
 * @returns The newest first, with who it was for and the reasons.
 */
export async function recentRefusals(limit = 20, s?: Store, kind: 'booking_refused' | 'booking_allowed_once' = 'booking_refused', before?: number) {
	const rows = await all<{ id: number; at: string; action: string; entity: string; entity_id: number | null; data: string; borrower: string | null; staff: string | null }>(
		sql`SELECT a.id, a.at, a.action, a.entity, a.entity_id, a.data, coalesce(b.name, bb.name) AS borrower, st.name AS staff FROM audit_log a
		    LEFT JOIN borrowers b ON a.entity = 'borrower' AND b.id = a.entity_id
		    LEFT JOIN bookings bk ON a.entity = 'booking' AND bk.id = a.entity_id
		    LEFT JOIN borrowers bb ON bb.id = bk.borrower_id
		    LEFT JOIN staff st ON st.id = a.staff_id
		    WHERE a.action = ${kind} AND a.id < ${before ?? 2_000_000_000} ORDER BY a.id DESC LIMIT ${limit * 4}`,
		s
	);
	const out: Array<{ id: number; at: string; action: string; borrower: string; staff: string; data: Record<string, unknown>; bookingId: number | null; times: number }> = [];
	for (const r of rows) {
		const data = readJson<Record<string, unknown>>(r.data, {});
		const bookingId = r.entity === 'booking' ? r.entity_id : null;
		const last = out.at(-1);
		if (last && kind === 'booking_refused' && bookingId !== null && last.bookingId === bookingId && last.data.said === data.said && last.data.change === data.change) {
			last.times++;
			continue;
		}
		if (out.length >= limit) break;
		out.push({ id: Number(r.id), at: r.at, action: r.action, borrower: r.borrower ?? String(data.borrower_name ?? ''), staff: r.staff ?? '', data, bookingId, times: 1 });
	}
	return out;
}

