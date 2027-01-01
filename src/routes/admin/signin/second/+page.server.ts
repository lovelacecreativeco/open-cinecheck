// The second step of a sign-in: a passkey, a code from an app or a backup code. Somebody whose role needs one and who has
// none sets it up here first. The session that waits opens nothing else (auth.ts).
import { fail, redirect, type Cookies } from '@sveltejs/kit';
import { afterSignIn, createSession, endSession, keptStep, KNOWN_COOKIE, letIn, SESSION_COOKIE, whoWaits, withKnown } from '$lib/server/auth';
import { deviceName } from '$lib/device-name';
import { text } from '$lib/server/forms';
import { passkeysWork } from '$lib/server/passkeys';
import { addApp, addPasskey, codeRight, hasStep, offerApp, passkeyOf, sameOffer, stepsOf, type Added } from '$lib/server/second-step';
import { safeNext } from '$lib/server/sso';
import { audit } from '$lib/server/db';

const place = (url: URL) => ({ origin: url.origin, host: url.hostname });
/** Whose sign-in this is. Without one, or once it is over, back to the start. */
async function waiting(cookies: Cookies, url: URL) {
	const token = cookies.get(SESSION_COOKIE), who = await whoWaits(token);
	const next = safeNext(url.searchParams.get('next'));
	if (!token || !who) redirect(303, `/admin/signin${next !== '/admin' ? `?next=${encodeURIComponent(next)}` : ''}`);
	return { token, who, next };
}
function keep(cookies: Cookies, url: URL, s: { token: string; expires: Date }, email?: string) {
	const secure = url.protocol === 'https:';
	cookies.set(SESSION_COOKIE, s.token, { path: '/', httpOnly: true, sameSite: 'lax', secure, expires: s.expires });
	if (email) cookies.set(KNOWN_COOKIE, withKnown(cookies.get(KNOWN_COOKIE), email), { path: '/admin', httpOnly: true, sameSite: 'lax', secure, maxAge: 60 * 60 * 24 * 365 });
}

/**
 * What this person is asked for: their second step, or to set one up.
 * @throws redirect(303) to /admin/signin when nobody's sign-in is waiting; to Home when they are signed in.
 */
export const load = async ({ cookies, url, locals, setHeaders }) => {
	if (locals.staff) redirect(303, safeNext(url.searchParams.get('next')));
	const { who, next } = await waiting(cookies, url), has = await stepsOf(who.id);
	// They set one up on another device since: this sign-in began without it, so it starts again.
	if (who.waits === 'enroll' && hasStep(has)) redirect(303, `/admin/signin${next !== '/admin' ? `?next=${encodeURIComponent(next)}` : ''}`);
	const offer = who.waits === 'enroll' ? await offerApp(who) : null;
	setHeaders({ 'cache-control': 'no-store' });
	return {
		person: who.name, waits: who.waits, next, passkeys: passkeysWork(url), has: { app: !!has.app, passkey: has.passkeys.length > 0, backups: has.backups },
		// Settings are behind this sign-in, so the way out is on the server.
		offer: offer && 'problem' in offer ? { problem: 'This server has no key of its own right now, so it can’t keep an app for you. Whoever runs it sets SECRET_KEY to a long text of any kind and starts it again.' } : offer
	};
};

/** What the page shows after something was set up: the codes, once. */
const added = async (r: Added, token: string) => {
	if (r.ok) await keptStep(token);
	return r.ok ? { which: 'kept' as const, codes: r.codes ?? [] } : null;
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * A code from the app, or a backup code. Ten wrong ones and codes are refused for 15 minutes.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws redirect(303) to where the person was going; to /admin/signin when the sign-in is over.
	 */
	code: async ({ request, cookies, url }) => {
		const { token, who, next } = await waiting(cookies, url);
		if (who.waits !== 'code') return fail(400, { which: 'code' as const, message: 'Set up your second step first.' });
		const r = await codeRight(who.id, text(await request.formData(), 'code', 40));
		if (!r.ok) return fail(400, { which: 'code' as const, message: r.message });
		const on = await letIn(token, 'code');
		if (!on) redirect(303, '/admin/signin');
		keep(cookies, url, on, who.email);
		redirect(303, next);
	},
	/**
	 * A passkey in place of a code.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws redirect(303) to where the person was going.
	 */
	passkey: async ({ request, cookies, url }) => {
		const { token, who, next } = await waiting(cookies, url);
		const by = await passkeyOf(String((await request.formData()).get('answer') ?? ''), place(url));
		if (by !== who.id) return fail(400, { which: 'passkey' as const, message: 'That passkey isn’t one of yours here. Try again, or type a code.' });
		await endSession(token);
		const on = await createSession(who.id, undefined, deviceName(request.headers.get('user-agent')), true);
		keep(cookies, url, on, who.email);
		await audit('signin', 'staff', who.id, { passkey: true }, who.id);
		redirect(303, next);
	},
	/**
	 * Sets up an authenticator app, once a code from it is right.
	 * @returns fail(400) with what to put right, when it was refused.
	 */
	app: async ({ request, cookies, url }) => {
		const { token, who } = await waiting(cookies, url), f = await request.formData(), held = String(f.get('held') ?? '');
		if (who.waits !== 'enroll') return fail(400, { which: 'app' as const, message: 'You have a second step already.' });
		const r = await addApp(who.id, held, text(f, 'code', 20), true);
		if (!r.ok) return fail(400, { which: 'app' as const, message: r.message, offer: await sameOffer(who, held) });
		return added(r, token);
	},
	/**
	 * Sets up a passkey the browser just made.
	 * @returns fail(400) with what to put right, when it was refused.
	 */
	addPasskey: async ({ request, cookies, url }) => {
		const { token, who } = await waiting(cookies, url), f = await request.formData();
		if (who.waits !== 'enroll') return fail(400, { which: 'addPasskey' as const, message: 'You have a second step already.' });
		const r = await addPasskey(who.id, String(f.get('answer') ?? ''), deviceName(request.headers.get('user-agent')), place(url), true);
		return r.ok ? added(r, token) : fail(400, { which: 'addPasskey' as const, message: r.message });
	},
	/**
	 * Goes on, once the backup codes are kept.
	 * @throws redirect(303) to where the person was going.
	 */
	goOn: async ({ cookies, url }) => {
		const { token, who, next } = await waiting(cookies, url), on = who.waits === 'kept' ? await letIn(token, 'kept') : null;
		if (!on) redirect(303, afterSignIn(who.waits, next));
		keep(cookies, url, on, who.email);
		redirect(303, next);
	}
};
