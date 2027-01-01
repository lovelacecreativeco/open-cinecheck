import { requirePerm } from '$lib/server/roles';
import { error, fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all } from '$lib/server/db';
import { int, text } from '$lib/server/forms';
import { can, CORE_PERMISSIONS, roleEditProblem } from '$lib/permissions';
import { knownPermissions, listRoles, makeReadyRoles, removeRole, roleById, saveRole } from '$lib/server/roles';
import { saveStepRules, stepRules } from '$lib/server/second-step';
import { secretsProblem } from '$lib/server/secrets';
import { readSettings } from '$lib/server/settings';
import { readyRolesFor } from '$lib/ready-roles';
import { audienceOf } from '$lib/templates';
import { pluginList } from '$lib/server/plugins';

// Roles an administrator makes from permissions (opencinecheck.com/docs/settings/roles). Administrator and Staff are built in and can't be
// changed here. Needs the `staff` permission (the hook checks it too).
const guard = (staff: App.Locals['staff']) => {
	if (!can(staff, 'staff')) error(403, 'Only an administrator can manage roles.');
};

/**
 * The roles, who has each, and the permissions this person may give.
 * @throws error(403) without `staff`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'staff');
	guard(locals.staff);
	const known = await knownPermissions();
	const coreKeys = new Set(CORE_PERMISSIONS.map((p) => p.key));
	const groups: Array<{ name: string; core: boolean; items: typeof known }> = [];
	for (const p of known) {
		const g = groups.find((x) => x.name === p.group);
		if (g) g.items.push(p);
		else groups.push({ name: p.group, core: coreKeys.has(p.key), items: [p] });
	}
	const roles = await listRoles();
	const editId = Number(url.searchParams.get('edit'));
	const editing = Number.isInteger(editId) && editId > 0 ? await roleById(editId) : null;
	const staffKeys = known.filter((p) => !p.admin).length;
	const people = await all<{ id: number; name: string; role: string; role_id: number | null }>(sql`SELECT id, name, role, role_id FROM staff WHERE removed_at IS NULL ORDER BY lower(name)`);
	// A role holding something this person can't do is an administrator's to change; the form
	// offers only what they hold. saveRole and removeRole check the same rule.
	const me = locals.staff!;
	const set = await readSettings(), ready = readyRolesFor(audienceOf(set.template));
	const taken = new Set([...roles.map((r) => r.name), set.terms.staff].map((n) => n.toLowerCase()));
	const offer = (list: typeof ready.first) => me.all ? list.filter((x) => !taken.has(x.name.toLowerCase())).map(({ key, name, line }) => ({ key, name, line })) : [];
	const off = new Map((await pluginList()).filter((p) => !p.enabled).map((p) => [p.id, p.name]));
	const later = (r: { permissions: string[] }) => [...new Set(r.permissions.map((k) => off.get(k.split('.')[0])).filter((n) => n !== undefined))].sort();
	const mine = (r: { permissions: string[] }) => !roleEditProblem(me, [], r.permissions, known);
	const canGive = me.all ? null : [...me.perms];
	return {
		canGive, ready: { first: offer(ready.first), rest: offer(ready.rest) }, second: { ...(await stepRules()), mayChange: me.all, problem: secretsProblem() },
		roles: roles.map((r) => ({ ...r, permissions: r.permissions.filter((k) => known.some((p) => p.key === k)), later: later(r), mine: mine(r) })), editing: editing && mine(editing) ? editing : null,
		refusedEdit: !!editing && !mine(editing), groups, staffKeys, total: known.length, coreCount: CORE_PERMISSIONS.length,
		admins: people.filter((p) => p.role === 'admin').length, plain: people.filter((p) => p.role === 'staff' && !p.role_id).length
	};
};

const ticked = (f: FormData) => f.getAll('perm').map(String).slice(0, 500);

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Makes a role, or changes one. Nobody can put in a permission they don't have.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `staff`; redirect(303) to /admin/settings/roles?saved=<id>#role-<id>.
	 */
	save: async ({ request, locals }) => {
		requirePerm(locals, 'staff');
		guard(locals.staff);
		const f = await request.formData();
		const id = int(f, 'id') ?? undefined;
		const name = text(f, 'name', 60);
		const perms = ticked(f);
		const r = await saveRole({ id, name, permissions: perms }, locals.staff!.id, undefined, locals.staff!);
		if (!r.ok) return fail(400, { which: 'save', id: id ?? null, errors: r.errors, values: { name, perms } });
		redirect(303, `/admin/settings/roles?saved=${r.id}#role-${r.id}`);
	},
	/**
	 * Makes some of the ready-made roles. Administrators only.
	 * @returns fail(400) when none was ticked.
	 * @throws error(403) for anybody else.
	 */
	ready: async ({ request, locals }) => {
		requirePerm(locals, 'staff');
		if (!locals.staff!.all) error(403, 'Only an administrator can add ready-made roles.');
		const made = await makeReadyRoles((await request.formData()).getAll('role').map(String), locals.staff!.id);
		return made.length ? { which: 'ready', saved: true, message: `Added: ${made.join(', ')}.` } : fail(400, { which: 'ready', message: 'Tick at least one role.' });
	},
	/**
	 * Says which roles need a second step to sign in. Administrators only: it is about them too.
	 * @returns fail(400) with why, when it can't be.
	 * @throws error(403) for anybody else.
	 */
	second: async ({ request, locals }) => {
		requirePerm(locals, 'staff');
		if (!locals.staff!.all) error(403, 'Only an administrator can say who needs a second step.');
		const f = await request.formData(), who = f.getAll('who').map(String);
		const r = await saveStepRules({
			admin: who.includes('admin'), staff: who.includes('staff'), sso: f.get('sso') === 'yes', now: f.get('now') === 'yes',
			roles: who.map((v) => Number(/^r(\d{1,9})$/.exec(v)?.[1])).filter((n) => n > 0)
		}, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'second', message: r.message });
		return { which: 'second', saved: true, message: `Saved.${r.ended ? ` ${r.ended === 1 ? '1 person was signed out, and sets one up when they come back.' : `${r.ended} people were signed out, and set one up when they come back.`}` : who.length ? ' Those who have none set one up the next time they sign in.' : ''}` };
	},
	/**
	 * Removes a role nobody has.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `staff`.
	 */
	remove: async ({ request, locals }) => {
		requirePerm(locals, 'staff');
		guard(locals.staff);
		const f = await request.formData();
		if (f.get('sure') !== 'yes') return fail(400, { which: 'remove', id: int(f, 'id'), message: 'Tick “Yes, remove this role” first, then press Remove.' });
		const r = await removeRole(int(f, 'id') ?? 0, locals.staff!.id, undefined, locals.staff!);
		return r.ok ? { which: 'remove', saved: true, message: 'Role removed.' } : fail(409, { which: 'remove', id: int(f, 'id'), message: r.message });
	}
};
