import { can } from '$lib/permissions';
import { error, redirect } from '@sveltejs/kit';
import { SSO_COOKIE, startSignIn, safeNext } from '$lib/server/sso';
import { allowFrom } from '$lib/server/rate';

// Start signing in with a plugin's provider (with ?purpose=mailbox, an administrator connecting the program's
// mailbox; with ?purpose=own-mail, anybody on the staff connecting their own).
/**
 * Sends the browser to the other service, with a sealed cookie that ties the answer to this browser.
 * @throws redirect(303) always, to that service or back to the sign-in page when it is off; error(403) for somebody
 * who may not connect a mailbox; error(429) after 30 tries in a minute.
 */
export async function GET(event) {
	const { params, url, cookies, locals } = event;
	if (!allowFrom('sso', event.getClientAddress(), 30, 60_000)) error(429, 'Too many tries. Wait a minute.');
	const asked = url.searchParams.get('purpose'), purpose = asked === 'mailbox' || asked === 'own-mail' ? asked : 'signin';
	if (purpose === 'mailbox' && !can(locals.staff, 'settings')) error(403, 'Only an administrator connects a mailbox.');
	if (purpose === 'own-mail' && !locals.staff) redirect(303, '/admin/signin');
	if (purpose === 'signin' && locals.staff) redirect(303, safeNext(url.searchParams.get('next')));
	const origin = (process.env.ORIGIN ?? '').replace(/\/+$/, '') || url.origin;
	const go = await startSignIn(params.plugin, { origin, next: url.searchParams.get('next') ?? '/', purpose, staffId: locals.staff?.id ?? null });
	if (!go) redirect(303, '/admin/signin?sso=off');
	cookies.set(SSO_COOKIE, go.cookie, { path: '/signin/with', httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), maxAge: 600 });
	redirect(303, go.url, { external: true });
}
