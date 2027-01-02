import { deviceName } from '$lib/device-name';
import { fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { get, audit, run } from '$lib/server/db';
import { randomBytes } from 'node:crypto';
import { afterSignIn, clearTries, createSession, endSession, forgiveTry, hashPassword, KNOWN_COOKIE, knownBrowser, networkKey, networkWaitMs, noteFailure, oldHash, SESSION_COOKIE, slowdownMs, tooManyTries, verifyPassword, withKnown } from '$lib/server/auth';
import { text } from '$lib/server/forms';
import { allowFrom } from '$lib/server/rate';
import { safeNext, signInWays, SSO_WORDS } from '$lib/server/sso';
import { passkeysWork } from '$lib/server/passkeys';
import { anyPasskey, passkeyOf } from '$lib/server/second-step';


/**
 * Where to go after signing in, from `?next`, and the other ways to sign in that plugins add.
 * @throws redirect(303) to where the person goes next.
 */
export const load = async ({ locals, url }) => {
	if (locals.staff) redirect(303, safeNext(url.searchParams.get('next')));
	// Carried through the form, since the form's own address replaces the query.
	const sso = url.searchParams.get('sso') ?? '';
	return { passkeys: passkeysWork(url) && (await anyPasskey()), next: safeNext(url.searchParams.get('next')), ways: await signInWays(), ssoMessage: Object.hasOwn(SSO_WORDS, sso) ? SSO_WORDS[sso] : '' };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Signs in with an email and password. Wrong tries slow the next one down, and too many from one browser wait 15
	 * minutes.
	 * @returns fail(400 or 429) with what to put right, when it was refused.
	 * @throws redirect(303) to where the person goes next.
	 */
	signin: async ({ request, cookies, url, getClientAddress }) => {
		const f = await request.formData();
		const email = text(f, 'email', 120).toLowerCase();
		const password = String(f.get('password') ?? '');
		// This browser's own key: a lock-out here never locks out the same person on another browser.
		let browser = cookies.get('cc_try') ?? '';
		if (!/^[\w-]{16,64}$/.test(browser)) {
			browser = randomBytes(16).toString('base64url');
			cookies.set('cc_try', browser, { path: '/admin/signin', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 30 });
		}
		const key = `${browser}|${email}`;
		if (tooManyTries(key)) return fail(429, { email, message: 'Too many wrong tries from this browser. Wait 15 minutes, or ask an administrator to change the password.' });
		const net = networkKey(getClientAddress());
		const netWait = networkWaitMs(net);
		if (netWait === null) return fail(429, { email, message: 'Too many sign-in tries from this network right now. Wait a minute and try again.' });
		// A browser this account signed in on before skips the email's line (its own wrong tries still count above).
		const wait = knownBrowser(cookies.get(KNOWN_COOKIE), email) ? 0 : slowdownMs(email);
		if (wait === null) return fail(429, { email, message: 'Too many tries for this account right now. Wait a minute and try again.' });
		// Counted before the wait, so tries sent side by side count each other.
		for (const k of [key, net, `email|${email}`]) noteFailure(k);
		if (Math.max(wait, netWait)) await new Promise((r) => setTimeout(r, Math.max(wait, netWait)));
		const st = await get<{ id: number; password_hash: string }>(sql`SELECT id, password_hash FROM staff WHERE email = ${email} AND removed_at IS NULL`);
		const right = await verifyPassword(password, st?.password_hash ?? null);
		if (!st || !right) return fail(400, { email, message: 'That email and password don’t match an account.' });
		clearTries(email);
		forgiveTry(net);
		if (oldHash(st.password_hash)) await run(sql`UPDATE staff SET password_hash = ${await hashPassword(password)} WHERE id = ${st.id} AND password_hash = ${st.password_hash}`);
		cookies.set(KNOWN_COOKIE, withKnown(cookies.get(KNOWN_COOKIE), email), { path: '/admin', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365 });
		const { token, expires, waits } = await createSession(st.id, undefined, deviceName(request.headers.get('user-agent')));
		cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', expires });
		if (!waits) await audit('signin', 'staff', st.id, {}, st.id);
		redirect(303, afterSignIn(waits, safeNext(String(f.get('next') ?? '') || url.searchParams.get('next'))));
	},
	/**
	 * Signs in with a passkey, and no password: the device is one step, and that it knew its person is the other.
	 * @returns fail(400 or 429) with what to put right, when it was refused.
	 * @throws redirect(303) to where the person goes next.
	 */
	passkey: async ({ request, cookies, url, getClientAddress }) => {
		if (!allowFrom('passkey-in', getClientAddress(), 30, 60_000)) return fail(429, { email: '', message: 'Too many tries. Wait a minute and try again.' });
		const f = await request.formData();
		const id = await passkeyOf(String(f.get('answer') ?? ''), { origin: url.origin, host: url.hostname });
		if (!id) return fail(400, { email: '', message: 'That passkey isn’t known here. Sign in with your password.' });
		await endSession(cookies.get(SESSION_COOKIE));
		const { token, expires } = await createSession(id, undefined, deviceName(request.headers.get('user-agent')), true);
		cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', expires });
		await audit('signin', 'staff', id, { passkey: true }, id);
		redirect(303, safeNext(String(f.get('next') ?? '') || url.searchParams.get('next')));
	},
	/**
	 * Ends this session.
	 * @throws redirect(303) to /admin/signin.
	 */
	signout: async ({ cookies }) => {
		await endSession(cookies.get(SESSION_COOKIE));
		cookies.delete(SESSION_COOKIE, { path: '/' });
		redirect(303, '/admin/signin');
	}
};
