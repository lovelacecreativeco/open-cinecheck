import { can } from '$lib/permissions';
import { error, redirect } from '@sveltejs/kit';
import { SESSION_COOKIE } from '$lib/server/auth';
import { deviceName } from '$lib/device-name';
import { finishSignIn, SSO_COOKIE } from '$lib/server/sso';
import { allowFrom } from '$lib/server/rate';

// The provider sends the browser back here with ?code&state. Nothing is believed until the state matches this
// browser's sealed cookie and the provider's own server confirms the code.
/**
 * Takes the other service's answer, signs the person in or connects the mailbox, and sends them on.
 * @throws redirect(303) always: to where they were going, or to the sign-in page with the reason; error(429) after too
 * many tries.
 */
export async function GET(event) {
	const { params, url, cookies, locals } = event;
	if (!allowFrom('sso', event.getClientAddress(), 30, 60_000)) error(429, 'Too many tries. Wait a minute.');
	const cookie = cookies.get(SSO_COOKIE);
	cookies.delete(SSO_COOKIE, { path: '/signin/with' });
	const origin = (process.env.ORIGIN ?? '').replace(/\/+$/, '') || url.origin;
	const r = await finishSignIn(params.plugin, {
		state: url.searchParams.get('state') ?? '',
		code: url.searchParams.get('code') ?? '',
		error: url.searchParams.get('error') ?? '',
		cookie,
		origin,
		device: deviceName(event.request.headers.get('user-agent')),
		staffId: locals.staff?.id ?? null,
		staffRole: locals.staff ? (can(locals.staff, 'settings') ? 'admin' : 'staff') : null
	});
	if (r.kind === 'signedIn') {
		cookies.set(SESSION_COOKIE, r.token, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', expires: r.expires });
		redirect(303, r.next);
	}
	const go = (to: string, key: string, v: string) => { const u = new URL(to, origin); u.searchParams.set(key, v); return `${u.pathname}${u.search}`; };
	if (r.kind === 'mailbox') redirect(303, r.own ? go(r.next, 'connected', '1') : `/admin/p/${params.plugin}?connected=1`);
	if (r.back) redirect(303, go(r.back, 'sso', r.code));
	if (locals.staff && r.code !== 'nouser') redirect(303, `/admin/p/${params.plugin}?sso=${r.code}`);
	redirect(303, `/admin/signin?sso=${r.code}`);
}
