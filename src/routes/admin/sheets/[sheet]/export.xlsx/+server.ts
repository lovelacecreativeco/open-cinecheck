import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { error } from '@sveltejs/kit';
import { isSheetKey, PEOPLE_SHEETS } from '$lib/sheets';
import { sheetFile } from '$lib/server/sheet-file';
import { fileResponse } from '$lib/server/file-response';

/**
 * Everything on one sheet as an Excel workbook, with the columns its import reads (opencinecheck.com/docs/reference/spreadsheet-columns).
 * @throws error(403) without `reports`, or for people and bookings to anybody but an administrator; error(404) for
 * a sheet there isn’t.
 */
export const GET = async ({ params, locals }) => {
	requirePerm(locals, 'reports');
	if (!isSheetKey(params.sheet)) error(404, 'There is no such sheet.');
	if (PEOPLE_SHEETS.includes(params.sheet) && !can(locals.staff, 'settings')) error(403, 'Only an administrator can export borrowers or bookings.');
	const f = await sheetFile(params.sheet, 'xlsx', locals.staff?.id ?? null);
	return fileResponse(f, f.filename);
};
