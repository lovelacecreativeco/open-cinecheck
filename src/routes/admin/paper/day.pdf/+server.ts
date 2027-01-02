// A day on paper, as one file to print.
import { error } from '@sveltejs/kit';
import { can } from '$lib/permissions';
import { DAY_PAPERS, dayPdf } from '$lib/server/counter-papers';
import { sheetDay } from '$lib/server/day-sheet';
import { pdfResponse } from '$lib/server/file-response';

/**
 * The list of today, or of `?day=YYYY-MM-DD`, and two forms to fill in by hand. `?only=list`, `out` or `back` is one of them.
 * Phone numbers are on it for someone with `borrowers`.
 * @throws error(401) when nobody is signed in; error(500) when it couldn't be made.
 */
export const GET = async ({ url, locals }) => {
	if (!locals.staff) error(401, 'Sign in first.');
	const now = new Date(), only = DAY_PAPERS.find((p) => p === url.searchParams.get('only')) ?? null;
	const r = await dayPdf(sheetDay(url.searchParams.get('day'), now), { phones: can(locals.staff, 'borrowers'), mayBackdate: can(locals.staff, 'backdate'), only, now });
	if (!r.ok) error(500, r.message);
	return pdfResponse(r.pdf, only ? `day-${only}.pdf` : 'day.pdf');
};
