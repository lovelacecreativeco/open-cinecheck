// Backup codes on paper. Two people print them: one in the middle of signing in, one signed in on Your account.
import { error } from '@sveltejs/kit';
import { SESSION_COOKIE, whoWaits } from '$lib/server/auth';
import { backupCodesPdf } from '$lib/server/counter-papers';
import { pdfResponse } from '$lib/server/file-response';

/**
 * The codes the page just showed, as a PDF. They come with the form (`code`, once each), since the program keeps only what
 * it checks them against. A post, so they are never part of an address.
 * @throws error(401) when nobody is signed in or signing in; error(400) when they aren't codes; error(500) when it
 * couldn't be made.
 */
export const POST = async ({ request, locals, cookies }) => {
	const who = locals.staff ?? (await whoWaits(cookies.get(SESSION_COOKIE)));
	if (!who) error(401, 'Sign in first.');
	const r = await backupCodesPdf((await request.formData()).getAll('code').map(String), who.name);
	if (!r) error(400, 'Those aren’t backup codes. Make new ones under Your account.');
	if (!r.ok) error(500, r.message);
	return pdfResponse(r.pdf, 'backup-codes.pdf');
};
