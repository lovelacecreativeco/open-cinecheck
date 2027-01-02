// Roles (opencinecheck.com/docs/settings/roles): the permissions known now, each account's grant, and the writes an administrator makes.
// The rules are pure in src/lib/permissions.ts; this module reads and writes them.
import { error } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { enabledPlugins, allPlugins } from './plugins.ts';
import { readSettings } from './settings.ts';
import { READY_ROLES, readyPermissions } from '../ready-roles.ts';
import { CORE_PERMISSIONS, NOT_OWN_ROLE, REFUSED, can, cleanPermissions, grantFor, grantProblem, pluginPermissions, roleChangeProblem, roleEditProblem, roleNameProblem, targetProblem, type Holder, type Permission } from '../permissions.ts';
import { needsStep, stepRules } from './second-step.ts';

/** The core's permissions, then each installed plugin's. */
export async function knownPermissions(s?: Store): Promise<Permission[]> {
	return [...CORE_PERMISSIONS, ...(await enabledPlugins(s)).flatMap(({ plugin }) => pluginPermissions(plugin))];
}

/** A role an administrator made. */
export interface Role { id: number; name: string; permissions: string[]; /** Its people need a second step to sign in. */ second?: boolean }

const parse = (t: string): string[] => {
	try {
		const v = JSON.parse(t);
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
	} catch {
		return [];
	}
};

/** The roles, with how many people have each one. */
export async function listRoles(s?: Store): Promise<Array<Role & { people: number }>> {
	const rows = await all<{ id: number; name: string; permissions: string; people: number; second_step: number }>(
		sql`SELECT r.id, r.name, r.permissions, r.second_step, (SELECT count(*) FROM staff st WHERE st.role_id = r.id AND st.removed_at IS NULL) AS people
		    FROM roles r WHERE r.removed_at IS NULL ORDER BY lower(r.name)`,
		s
	);
	return rows.map((r) => ({ id: r.id, name: r.name, permissions: parse(r.permissions), people: Number(r.people), second: Number(r.second_step) === 1 }));
}

/** A role that wasn't removed, or null. */
export async function roleById(id: number, s?: Store): Promise<Role | null> {
	const r = await get<{ id: number; name: string; permissions: string }>(sql`SELECT id, name, permissions FROM roles WHERE id = ${id} AND removed_at IS NULL`, s);
	return r ? { id: r.id, name: r.name, permissions: parse(r.permissions) } : null;
}

/** What this account holds now. */
export async function holderFor(staff: { role: 'admin' | 'staff'; role_id?: number | null; role_perms?: string | null }, s?: Store): Promise<Holder> {
	return grantFor(staff.role, staff.role === 'staff' && staff.role_id ? parse(staff.role_perms ?? '[]') : null, await knownPermissions(s));
}

/** The role's id, or what is wrong with the form. */
export type SaveRole = { ok: true; id: number } | { ok: false; errors: Record<string, string> };

/**
 * Make a role, or change one (`id`). Its permissions are the known keys posted; at least one is needed.
 * @param input Its name and permissions, and its id when it is there already.
 * @param actor Who is doing it. They can give only what they have themselves.
 * @returns The role's id, or an error for the name or the permissions.
 */
export async function saveRole(input: { id?: number; name: string; permissions: string[] }, staffId: number, s?: Store, actor?: Holder): Promise<SaveRole> {
	const known = await knownPermissions(s);
	const name = input.name.trim();
	const errors: Record<string, string> = {};
	const np = roleNameProblem(name);
	if (np) errors.name = np;
	const perms = cleanPermissions(input.permissions, known);
	if (!perms.length) errors.permissions = 'Tick at least one thing this role may do.';
	if (Object.keys(errors).length) return { ok: false, errors };
	return immediate(async (): Promise<SaveRole> => {
		const same = await get<{ id: number }>(sql`SELECT id FROM roles WHERE lower(name) = lower(${name}) AND removed_at IS NULL`, s);
		if (same && same.id !== input.id) return { ok: false as const, errors: { name: 'Another role has that name.' } };
		if (input.id) {
			const was = await roleById(input.id, s);
			if (!was) return { ok: false as const, errors: { name: 'That role isn’t here any more.' } };
			const ep = actor ? roleEditProblem(actor, perms, was.permissions, known) : null;
			if (ep) return { ok: false as const, errors: { permissions: ep } };
			// Permissions of plugins switched off now are kept on the role, so installing again gives them back.
			const kept = was.permissions.filter((k) => !known.some((p) => p.key === k));
			await run(sql`UPDATE roles SET name = ${name}, permissions = ${JSON.stringify([...perms, ...kept])} WHERE id = ${input.id}`, s);
			await audit('role_saved', 'role', input.id, { permissions: perms.length }, staffId, s);
			return { ok: true as const, id: input.id };
		}
		const np2 = actor ? roleEditProblem(actor, perms, null, known) : null;
		if (np2) return { ok: false as const, errors: { permissions: np2 } };
		// It starts with the Staff switch: where everybody needs a second step, so does whoever gets this role.
		const id = (await run(sql`INSERT INTO roles (name, permissions, second_step, created_at) VALUES (${name}, ${JSON.stringify(perms)}, ${(await stepRules(s)).staff ? 1 : 0}, ${nowIso()})`, s)).lastInsertRowid;
		await audit('role_added', 'role', id, { permissions: perms.length }, staffId, s);
		return { ok: true as const, id };
	}, s);
}

/**
 * Makes some of the ready-made roles (ready-roles.ts). One whose name is taken, by the built-in role's word too, is left out. Only an administrator may:
 * they hold permissions of plugins that aren't installed yet.
 * @param keys Which ones, by their keys.
 * @param second Which of them need a second step from the start. Left out: all of them where the Staff role needs one, else none.
 * @returns The names of those it made.
 */
export async function makeReadyRoles(keys: readonly string[], staffId: number, s?: Store, second?: readonly string[]): Promise<string[]> {
	const plain = allPlugins().flatMap(pluginPermissions).filter((p) => !p.admin).map((p) => p.key), made: string[] = [];
	// Some places call the built-in role "Teacher" already.
	const word = (await readSettings(s)).terms.staff.toLowerCase(), all_ = (await stepRules(s)).staff;
	return immediate(async () => {
		for (const x of READY_ROLES.filter((y) => keys.includes(y.key) && y.name.toLowerCase() !== word)) {
			if (await get(sql`SELECT 1 AS x FROM roles WHERE lower(name) = lower(${x.name}) AND removed_at IS NULL`, s)) continue;
			const perms = readyPermissions(x, plain);
			const id = (await run(sql`INSERT INTO roles (name, permissions, second_step, created_at)
				VALUES (${x.name}, ${JSON.stringify(perms)}, ${(second ? second.includes(x.key) : all_) ? 1 : 0}, ${nowIso()})`, s)).lastInsertRowid;
			await audit('role_added', 'role', id, { permissions: perms.length, ready: x.key }, staffId, s);
			made.push(x.name);
		}
		return made;
	}, s);
}

/** Remove a role nobody has. */
export async function removeRole(id: number, staffId: number, s?: Store, actor?: Holder): Promise<{ ok: boolean; message: string }> {
	return immediate(async () => {
		const r = await roleById(id, s);
		if (!r) return { ok: false, message: 'That role isn’t here any more.' };
		const ep = actor ? roleEditProblem(actor, [], r.permissions, await knownPermissions(s)) : null;
		if (ep) return { ok: false, message: ep };
		const n = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM staff WHERE role_id = ${id} AND removed_at IS NULL`, s))!.n);
		if (n) return { ok: false, message: `${n} ${n === 1 ? 'person has' : 'people have'} this role. Give them another role first.` };
		await run(sql`UPDATE roles SET removed_at = ${nowIso()} WHERE id = ${id}`, s);
		await audit('role_removed', 'role', id, {}, staffId, s);
		return { ok: true, message: 'Removed.' };
	}, s);
}

/** A role as chosen on a form: `admin`, `staff`, or `r<id>` for a role an administrator made. */
export function parseRoleChoice(v: string): 'admin' | 'staff' | number | null {
	if (v === 'admin' || v === 'staff') return v;
	const m = /^r(\d{1,9})$/.exec(v);
	return m ? Number(m[1]) : null;
}

/**
 * Give someone a role. The last administrator stays one; a removed or unknown role is refused.
 * @param who The staff member.
 * @param to Administrator, plain staff, or a role's id.
 * @param actor Who is doing it. They can give only what they have themselves.
 * @returns What to say.
 */
export async function assignRole(who: number, to: 'admin' | 'staff' | number, staffId: number, s?: Store, actor?: Holder): Promise<{ ok: boolean; message: string }> {
	return immediate(async () => {
		const target = await get<{ id: number; role: 'admin' | 'staff'; role_id: number | null }>(sql`SELECT id, role, role_id FROM staff WHERE id = ${who} AND removed_at IS NULL`, s);
		if (!target) return { ok: false, message: 'That person isn’t here.' };
		if (typeof to === 'number' && !(await roleById(to, s))) return { ok: false, message: 'Choose a role from the list.' };
		if (actor) {
			if (who === staffId) return { ok: false, message: NOT_OWN_ROLE };
			const known = await knownPermissions(s);
			const tp = targetProblem(actor, (await holderOfStaff(who, s))!, known);
			if (tp) return { ok: false, message: tp };
			const gp = grantProblem(actor, (await holderOfChoice(to, s))!, known);
			if (gp) return { ok: false, message: gp };
		}
		const admins = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM staff WHERE role = 'admin' AND removed_at IS NULL`, s))!.n);
		const problem = roleChangeProblem(target, to, admins);
		if (problem) return { ok: false, message: problem };
		const role = to === 'admin' ? 'admin' : 'staff';
		const roleId = typeof to === 'number' ? to : null;
		if (target.role === role && (target.role_id ?? null) === roleId) return { ok: true, message: 'They already have that role.' };
		const needed = await needsStep(who, s);
		await run(sql`UPDATE staff SET role = ${role}, role_id = ${roleId} WHERE id = ${who}`, s);
		// Who needs one is the administrators' to say, so nobody else gets a person out of it by moving them.
		if (actor && !actor.all && needed && !(await needsStep(who, s))) throw new Kept();
		await audit('staff_role_changed', 'staff', who, { role, role_id: roleId ?? 0, from_role_id: target.role_id ?? 0 }, staffId, s);
		return { ok: true, message: 'Role changed. It applies from their next page.' };
	}, s).catch((e) => {
		if (e instanceof Kept) return { ok: false, message: 'Their role needs a second step at sign-in, and that one doesn’t. Only an administrator can make that change.' };
		throw e;
	});
}
/** Undoes a change of role that would have taken the need for a second step away. */
class Kept extends Error {}

/** What a staff account holds now, from its row (null when it isn't here). */
export async function holderOfStaff(id: number, s?: Store): Promise<Holder | null> {
	const row = await get<{ role: 'admin' | 'staff'; role_id: number | null; role_perms: string | null }>(
		sql`SELECT st.role, r.id AS role_id, r.permissions AS role_perms FROM staff st LEFT JOIN roles r ON r.id = st.role_id AND r.removed_at IS NULL WHERE st.id = ${id} AND st.removed_at IS NULL`,
		s
	);
	return row ? holderFor(row, s) : null;
}

/** What a role choice gives: Administrator, Staff, or a role an administrator made (null when it isn't here). */
export async function holderOfChoice(choice: 'admin' | 'staff' | number, s?: Store): Promise<Holder | null> {
	if (choice === 'admin' || choice === 'staff') return grantFor(choice, null, await knownPermissions(s));
	const r = await roleById(choice, s);
	return r ? grantFor('staff', r.permissions, await knownPermissions(s)) : null;
}

/**
 * The second layer behind the hook: a load, action or endpoint calls this first with the permission it needs, so a
 * route never relies on the hook alone. Refuses with the hook's own words.
 * @throws error(403) when this person hasn’t the permission, or nobody is signed in.
 */
export function requirePerm(locals: App.Locals, permission: string): void {
	if (!can(locals.staff, permission)) error(403, REFUSED);
}
/**
 * For a page or action only somebody with the settings right may use, refused in its own words.
 * @param what What only an administrator can do: "change settings".
 * @throws error(403) when they haven’t that right.
 */
export function adminOnly(staff: App.Locals['staff'], what: string): void {
	if (!can(staff, 'settings')) error(403, `Only an administrator can ${what}`);
}
