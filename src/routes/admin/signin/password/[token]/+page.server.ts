// Choose your own password, from a link an administrator gave (Settings → People). Opens without signing in: the link
// is the proof. Opening it uses nothing up; choosing does.
import { deviceName } from '$lib/device-name';
import { error, fail, redirect } from '@sveltejs/kit';
import { afterSignIn, createSession, KNOWN_COOKIE, SESSION_COOKIE, endSession, withKnown } from '$lib/server/auth';
import { choosePassword, personOfLink } from '$lib/server/password-links';
import { allowFrom } from '$lib/server/rate';

const slow = (ip: string) => { if (!allowFrom('password-link', ip, 30, 60_000)) error(429, 'Too many tries. Wait a minute and try again.'); };

/**
 * Whose link this is. A link that no longer works says so, and what to do.
 * @throws error(429) past 30 looks a minute from one network.
 */
export const load = async ({ params, locals, getClientAddress, setHeaders }) => {
	slow(getClientAddress());
	setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
	const who = await personOfLink(params.token);
	return { person: who && { name: who.name, email: who.email }, other: who && locals.staff && locals.staff.id !== who.id ? locals.staff.name : null };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Sets the password, uses the link up, and signs the person in here. Everywhere else they were signed in is signed
	 * out.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws redirect(303) to Home when it is set; error(429) past 30 tries a minute from one network.
	 */
	choose: async ({ params, request, cookies, url, getClientAddress }) => {
		slow(getClientAddress());
		const f = await request.formData(), pw = String(f.get('password') ?? '');
		if (pw !== String(f.get('again') ?? '') && pw.length >= 10) return fail(400, { errors: { again: 'The two aren’t the same.' } as Record<string, string> });
		const r = await choosePassword(params.token, pw);
		if (!r.ok) return r.gone ? fail(409, { errors: {} as Record<string, string>, message: r.message }) : fail(400, { errors: { password: r.message } as Record<string, string> });
		// On a shared computer somebody else may be signed in: they are signed out here first.
		await endSession(cookies.get(SESSION_COOKIE));
		const secure = url.protocol === 'https:', { token, expires, waits } = await createSession(r.id, undefined, deviceName(request.headers.get('user-agent')));
		cookies.set(KNOWN_COOKIE, withKnown(cookies.get(KNOWN_COOKIE), r.email), { path: '/admin', httpOnly: true, sameSite: 'lax', secure, maxAge: 60 * 60 * 24 * 365 });
		cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure, expires });
		redirect(303, afterSignIn(waits, '/admin'));
	}
};
