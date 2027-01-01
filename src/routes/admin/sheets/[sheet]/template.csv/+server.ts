import { requirePerm } from '$lib/server/roles';
import { error } from '@sveltejs/kit';
import { isSheetKey, templateCsv } from '$lib/sheets';
import { parseCsv } from '$lib/csv';
import { toCsv } from '$lib/sheets';
import { sheetExtras } from '$lib/server/sheets';

/**
 * A sheet's header with made-up example rows (opencinecheck.com/docs/reference/spreadsheet-columns).
 * @throws error(403) without `reports`; error(404) for a sheet there isn’t.
 */
export const GET = async ({ params , locals }) => {
	requirePerm(locals, 'reports');
	if (!isSheetKey(params.sheet)) error(404, 'There is no such sheet.');
	// Columns plugins add (a day rate) come empty: an empty cell leaves a value as it is.
	const ex = await sheetExtras(params.sheet, undefined, locals.staff!.id);
	let body = templateCsv(params.sheet);
	if (ex?.cols.length) {
		const [head, ...rows] = parseCsv(body);
		body = toCsv([...head, ...ex.cols.map((c) => c.key)], rows.map((r) => [...r, ...ex.cols.map(() => '')]));
	}
	return new Response('﻿' + body, {
		headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${params.sheet.replace('_', '-')}-template.csv"`, 'cache-control': 'no-store' }
	});
};
