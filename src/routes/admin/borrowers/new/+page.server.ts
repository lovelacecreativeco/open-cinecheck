import { listGroups } from '$lib/server/rules';
import { requirePerm } from '$lib/server/roles';
import { fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { audit, nowIso, run } from '$lib/server/db';
import { readBorrower } from '$lib/server/borrowers';
import { afterGroup, enabledPlugins, groupField } from '$lib/server/plugins';

/**
 * The groups to choose from.
 * @throws error(403) without `borrowers`.
 */
export const load = async ({ locals }) => {
	requirePerm(locals, 'borrowers');
	const field = await groupField();
	return { groupField: field, groupNames: field?.names ?? (await listGroups()).map((g) => g.name), portal: (await enabledPlugins()).some((p) => p.plugin.id === 'portal') };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Adds a person. With `?then=book`, goes on to a new booking for them.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `borrowers`; redirect(303) to where the person goes next.
	 */
	default: async ({ request, locals, url }) => {
		requirePerm(locals, 'borrowers');
		const { values, errors } = readBorrower(await request.formData());
		if (Object.keys(errors).length) return fail(400, { values, errors });
		const id = (await run(
			sql`INSERT INTO borrowers (name, email, phone, group_name, notes, created_at) VALUES (${values.name}, ${values.email}, ${values.phone}, ${values.group_name}, ${values.notes}, ${nowIso()})`
		)).lastInsertRowid;
		await audit('borrower_created', 'borrower', id, {}, locals.staff!.id);
		if (values.group_name) await afterGroup({ borrowerIds: [Number(id)], group: values.group_name }, locals.staff!.id);
		redirect(303, url.searchParams.get('then') === 'book' ? `/admin/bookings/new?borrower=${id}` : `/admin/borrowers/${id}?created=1`);
	}
};
