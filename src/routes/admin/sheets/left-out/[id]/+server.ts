import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { error } from '@sveltejs/kit';
import { leftOut } from '$lib/server/sheets';

/**
 * The rows an import left out, to fix and bring in on their own (administrators, for a day after the import).
 * @throws error(403) to anybody but an administrator; error(404) when the rows are gone.
 */
export const GET = async ({ params, locals }) => {
	requirePerm(locals, 'settings');
	if (!can(locals.staff, 'settings')) error(403, 'Only an administrator can download an import’s rows.');
	const id = Number(params.id);
	const r = Number.isInteger(id) && id > 0 ? await leftOut(id) : null;
	if (!r) error(404, 'Those rows aren’t here any more (they are kept for a day).');
	return new Response('﻿' + r.csv, {
		headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${r.sheet.replace('_', '-')}-left-out-${id}.csv"`, 'cache-control': 'no-store' }
	});
};
