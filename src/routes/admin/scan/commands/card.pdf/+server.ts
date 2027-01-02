// The command card, to print and keep beside the scanner.
import { error } from '@sveltejs/kit';
import { commandCardPdf } from '$lib/server/counter-papers';
import { pdfResponse } from '$lib/server/file-response';
import { requirePerm } from '$lib/server/roles';

/**
 * Every code of the command card, large enough to scan from paper.
 * @throws error(403) without `checkin`; error(500) when it couldn't be made.
 */
export const GET = async ({ locals }) => {
	requirePerm(locals, 'checkin');
	const r = await commandCardPdf();
	if (!r.ok) error(500, r.message);
	return pdfResponse(r.pdf, 'command-card.pdf');
};
