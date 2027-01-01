import { moreOf } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { audit, get, immediate, run } from '$lib/server/db';
import { text } from '$lib/server/forms';
import { readSettings } from '$lib/server/settings';
import { groupLabel } from '$lib/terms';
import { findByStudentId, noteStudentIdMiss, studentIdsReset, studentIdTriesLeft, TOO_MANY_ID_TRIES } from '$lib/server/student-ids';
import { deleteSetting } from '$lib/server/settings';
import { redirect } from '@sveltejs/kit';
import { columnsOf } from '$lib/server/list-file';
import { peopleList } from '$lib/server/record-lists';
import type { More } from '$lib/more';
import { bulkFields, readFields, tickedIds, writeFields } from '$lib/server/record-fields';
import { afterGroup, enabledPlugins, groupField } from '$lib/server/plugins';

/**
 * The people on file who match the address (`?q`, `group`, `gear`, a field and `sort`; `sort=name.last` goes by last name),
 * with what each has out, as a list with the columns this device chose. A student ID is never searched here, since the
 * address would keep it.
 * @throws error(403) without `borrowers`.
 */
export const load = async ({ url, locals, cookies }) => {
	requirePerm(locals, 'borrowers');
	const { terms } = await readSettings(), group = (await groupField())?.label ?? groupLabel(terms);
	let more!: More;
	// "Find by student ID" posts it instead (findId).
	const list = await peopleList(url.searchParams, locals.staff!, { person: 'Name', group }, columnsOf(cookies, 'people'), (n) => (more = moreOf(url, n)).shown);
	const ids = !!(await get<{ x: number }>(sql`SELECT 1 AS x FROM borrowers WHERE student_key IS NOT NULL LIMIT 1`));
	const reset = await studentIdsReset();
	// With the Customer portal on, they sign in with an emailed link; without it, they don't sign in at all.
	const portal = (await enabledPlugins()).some((p) => p.plugin.id === 'portal');
	return {
		list, more, ids, reset, portal, isAdmin: locals.staff!.role === 'admin',
		bulk: [
			{ name: 'group_name', label: group, type: 'text' as const, clearable: true, list: list.groups.slice(0, 200) },
			...(await bulkFields('borrower', locals.staff!))
		]
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/** An administrator has read that a key change cleared the student IDs. */
	resetSeen: async ({ locals }) => {
		requirePerm(locals, 'borrowers');
		if (locals.staff!.role !== 'admin') return fail(403, { findId: 'Only an administrator can dismiss that.' });
		await deleteSetting('student_ids_reset');
		return {};
	},
	/** A full student ID, typed or scanned, opens that person. Posted, so it stays out of the address; ten misses a
	 *  minute per staff account. Never logged. */
	findId: async ({ request, locals }) => {
		requirePerm(locals, 'borrowers');
		const f = await request.formData();
		const raw = String(f.get('student_id') ?? '').slice(0, 200).trim();
		if (!raw) return fail(400, { findId: 'Type or scan a student ID.' });
		const staff = locals.staff!.id;
		if (!studentIdTriesLeft(staff)) return fail(429, { findId: TOO_MANY_ID_TRIES });
		const who = await findByStudentId(raw);
		if (!who) {
			noteStudentIdMiss(staff);
			return fail(404, { findId: 'Nobody has that student ID.' });
		}
		redirect(303, `/admin/borrowers/${who.id}`);
	},
	/** Move several people to a class or group (a new term), or set a plugin's field on them. One audit entry. */
	bulk: async ({ request, locals }) => {
		requirePerm(locals, 'borrowers');
		const f = await request.formData();
		const ids = await tickedIds('borrower', f);
		if (!ids.length) return fail(400, { bulk: { ok: false, message: 'Tick at least one person in the list first.' } });
		const group = text(f, 'group_name', 80);
		const clearGroup = f.get('group_name__clear') === 'yes';
		const plan = await readFields('borrower', f, locals.staff!, true);
		if (Object.keys(plan.errors).length) return fail(400, { bulk: { ok: false, message: 'Check the marked boxes.', errors: plan.errors } });
		if (!group && !clearGroup && !plan.writes.length) return fail(400, { bulk: { ok: false, message: 'Fill in what should change, or tick Empty it.' } });
		const changed = await immediate(async () => {
			let n = 0;
			if (group || clearGroup) n += (await run(sql`UPDATE borrowers SET group_name = ${clearGroup ? '' : group} WHERE id IN (${sql.join(ids)}) AND group_name <> ${clearGroup ? '' : group}`)).changes;
			n += await writeFields('borrower', ids, plan, undefined, locals.staff!.id);
			await audit('borrowers_bulk', 'borrower', null, { borrowers: ids.length, values: n }, locals.staff!.id);
			return n;
		});
		if (group || clearGroup) await afterGroup({ borrowerIds: ids.map(Number), group: clearGroup ? '' : group }, locals.staff!.id);
		return { bulk: { ok: true, message: changed ? `Changed ${ids.length} ${ids.length === 1 ? 'person' : 'people'}.` : 'Nothing changed: they already had those values.' } };
	}
};
