// Before somebody leaves the staff: what still names them, who gets it, then off the staff in the same step. For
// somebody who has left already, the same page gives on what is still in their name.
import { error, fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all } from '$lib/server/db';
import { int } from '$lib/server/forms';
import { targetProblem } from '$lib/permissions';
import { handOn, heldBy, leaverOf, removeStaff } from '$lib/server/leaving';
import { holderOfStaff, knownPermissions, requirePerm } from '$lib/server/roles';

const personOf = async (params: { id: string }) => {
	const p = /^\d{1,9}$/.test(params.id) ? await leaverOf(Number(params.id)) : undefined;
	if (!p) error(404, 'That person isn’t here.');
	return p;
};

/**
 * What somebody still holds, and who could get it.
 * @throws error(403) without `staff`, or for somebody who may do more than you. error(404) when there is no such person.
 */
export const load = async ({ params, locals }) => {
	requirePerm(locals, 'staff');
	const p = await personOf(params), me = locals.staff!;
	const tp = p.removed_at ? null : targetProblem(me, (await holderOfStaff(p.id)) ?? { all: true, perms: [] }, await knownPermissions());
	if (tp) error(403, tp);
	const others = await all<{ id: number; name: string }>(sql`SELECT id, name FROM staff WHERE removed_at IS NULL AND id <> ${p.id} ORDER BY lower(name), id`);
	return { person: { id: p.id, name: p.name, left: p.removed_at }, mine: p.id === me.id, held: await heldBy(p, me.id), others };
};

/** The form of this page. opencinecheck.com/docs/developers/code/pages-and-forms has its fields and answers. */
export const actions = {
	/**
	 * Removes them when they are still on the staff, then gives on or stops what was ticked.
	 * @returns fail(400 or 403 or 404 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `staff`. error(404) when there is no such person.
	 */
	default: async ({ params, request, locals }) => {
		requirePerm(locals, 'staff');
		const p = await personOf(params), me = locals.staff!, f = await request.formData();
		const ticked = f.getAll('held').map(String), toId = int(f, 'to');
		const values = { to: toId ?? 0, held: ticked };
		const to = toId ? (await all<{ id: number; name: string }>(sql`SELECT id, name FROM staff WHERE id = ${toId} AND id <> ${p.id} AND removed_at IS NULL`))[0] : null;
		if (toId && !to) return fail(400, { saved: false, message: 'Choose who gets it from the list.', values, notes: [], failed: [] });
		if (!p.removed_at) {
			if (f.get('sure') !== 'yes') return fail(400, { saved: false, message: 'Tick “Yes, remove” first, then press Remove.', values, notes: [], failed: [] });
			const r = await removeStaff(p.id, me);
			if (!r.ok) {
				const no = { saved: false, message: r.message, values, notes: [], failed: [] };
				return r.status === 403 ? fail(403, no) : r.status === 404 ? fail(404, no) : fail(409, no);
			}
		}
		const done = await handOn(p, to ?? null, ticked, me.id);
		return {
			saved: true,
			message: p.removed_at ? 'Done.' : p.id === me.id ? 'You were removed and signed out.' : `${p.name} is removed and signed out everywhere.`,
			values: { to: 0, held: [] as string[] }, ...done
		};
	}
};
