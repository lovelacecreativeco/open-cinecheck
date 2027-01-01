import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { error } from '@sveltejs/kit';
import { isSheetKey, PEOPLE_SHEETS } from '$lib/sheets';
import { sheetFile } from '$lib/server/sheet-file';
import { fileResponse } from '$lib/server/file-response';

/**
 * Everything on one sheet, in the format its import reads back (opencinecheck.com/docs/reference/spreadsheet-columns).
 * @throws error(403) without `reports`, or for people and bookings to anybody but an administrator; error(404) for
 * a sheet there isn’t.
 */
export const GET = async ({ params, locals }) => {
	requirePerm(locals, 'reports');
	if (!isSheetKey(params.sheet)) error(404, 'There is no such sheet.');
	// Borrowers and bookings hold people's details: administrators export them (the Spreadsheets page's rule).
	if (PEOPLE_SHEETS.includes(params.sheet) && !can(locals.staff, 'settings')) error(403, 'Only an administrator can export borrowers or bookings.');
	const f = await sheetFile(params.sheet, 'csv', locals.staff?.id ?? null);
	return fileResponse(f, f.filename);
};
