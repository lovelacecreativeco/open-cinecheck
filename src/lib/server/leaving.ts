// When somebody leaves the staff: what still names them, asked of every installed plugin with the same question, and
// taking them off the staff with each chosen part given to somebody else or stopped. Used by Settings → People.
import { sql } from 'kysely';
import type { StaffHold } from '../plugin-api.ts';
import { roleChangeProblem, targetProblem, type Holder } from '../permissions.ts';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { holderOfStaff, knownPermissions } from './roles.ts';
import { staffHolds, staffLeaves } from './plugins.ts';

/** One thing they still hold, with where it came from: `id` is what its tick is called. */
export interface Held extends Omit<StaffHold, 'href'> { id: string; plugin: string; from: string; href?: string }

/** Somebody who is, or was, on the staff. */
export interface Leaver { id: number; name: string; email: string; role: 'admin' | 'staff'; removed_at: string | null }

/**
 * Somebody on the staff, or who was: their email as it was before they were removed.
 * @param id Their number.
 * @returns Undefined when there never was such a person.
 */
export async function leaverOf(id: number, s?: Store): Promise<Leaver | undefined> {
	const p = await get<Leaver>(sql`SELECT id, name, email, role, removed_at FROM staff WHERE id = ${id}`, s);
	return p && { ...p, email: p.email.replace(/#removed-\d+$/, '') };
}

/**
 * What still names somebody, from every installed plugin. Read-only.
 * @param p Who.
 * @param by Who is asking.
 */
export async function heldBy(p: Leaver, by: number, s?: Store): Promise<Held[]> {
	return staffHolds(s, { staffId: p.id, name: p.name, email: p.email }, by);
}

/**
 * Takes somebody off the staff: they can't sign in and are signed out everywhere. That comes first and by itself, so a
 * plugin that fails keeps nobody signed in. What they did keeps their name.
 * @param who Their number.
 * @param me Who removes them, and what that person holds.
 * @returns Why not, with the page's status.
 */
export async function removeStaff(who: number, me: Holder & { id: number }, s?: Store): Promise<{ ok: true; name: string } | { ok: false; status: 403 | 404 | 409; message: string }> {
	return immediate(async () => {
		const target = await get<{ id: number; name: string; role: 'admin' | 'staff' }>(sql`SELECT id, name, role FROM staff WHERE id = ${who} AND removed_at IS NULL`, s);
		if (!target) return { ok: false as const, status: 404 as const, message: 'That person isn’t here.' };
		const tp = targetProblem(me, (await holderOfStaff(target.id, s))!, await knownPermissions(s));
		if (tp) return { ok: false as const, status: 403 as const, message: tp };
		const admins = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM staff WHERE role = 'admin' AND removed_at IS NULL`, s))!.n);
		const last = roleChangeProblem(target, 'staff', admins);
		if (last) return { ok: false as const, status: 409 as const, message: last };
		await run(sql`UPDATE staff SET removed_at = ${nowIso()}, email = email || '#removed-' || id WHERE id = ${target.id}`, s);
		await run(sql`DELETE FROM sessions WHERE staff_id = ${target.id}`, s);
		await audit('staff_removed', 'staff', target.id, {}, me.id, s);
		return { ok: true as const, name: target.name };
	}, s);
}

/**
 * Gives what somebody held to another person, or stops it: only what was ticked, each plugin by itself.
 * @param p Who held it.
 * @param to Who gets it; null leaves it without anyone.
 * @param ids The ticked ones, by `Held.id`.
 * @param by Who does this.
 * @returns What each plugin has to say, and whether one failed.
 */
export async function handOn(p: Leaver, to: { id: number; name: string } | null, ids: string[], by: number, s?: Store): Promise<{ notes: string[]; failed: string[] }> {
	const held = (await heldBy(p, by, s)).filter((h) => h.then !== 'look' && ids.includes(h.id));
	if (!held.length) return { notes: [], failed: [] };
	const r = await staffLeaves(s, { staffId: p.id, name: p.name, email: p.email, to }, held, by);
	await audit('staff_work_moved', 'staff', p.id, { to: to?.id ?? 0, things: held.reduce((n, h) => n + h.count, 0) }, by, s);
	return r;
}

/** Everyone who left, newest first, for the list under Settings → People. */
export const leftStaff = (s?: Store) =>
	all<{ id: number; name: string; removed_at: string }>(sql`SELECT id, name, removed_at FROM staff WHERE removed_at IS NOT NULL ORDER BY removed_at DESC, id DESC LIMIT 500`, s);
