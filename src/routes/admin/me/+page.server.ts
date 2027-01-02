// Your account: who you are here, your password, where you are signed in, and what plugins keep for you. Anyone on the
// staff opens it, whatever their role may see under Settings.
import { fail, type Cookies } from '@sveltejs/kit';
import { sql } from 'kysely';
import { audit, get, run } from '$lib/server/db';
import { browsersOf, endBrowser, endOtherSessions, passwordProblem, SESSION_COOKIE, setPassword, signedInAt, verifyPassword } from '$lib/server/auth';
import { connectedApps, endApp } from '$lib/server/app-sign-in';
import { text } from '$lib/server/forms';
import { deviceName } from '$lib/device-name';
import { allowFrom } from '$lib/server/rate';
import { passkeysWork } from '$lib/server/passkeys';
import { addApp, addPasskey, dropStep, hasStep, needsStep, offerApp, remakeBackups, sameOffer, stepsOf, type Added } from '$lib/server/second-step';

const JUST_MS = 15 * 60_000;
/** Did they sign in just now? */
const justIn = async (cookies: Cookies) => { const at = await signedInAt(cookies.get(SESSION_COOKIE)); return !!at && Date.now() - at.getTime() < JUST_MS; };
/** Changing how somebody signs in asks who is there: signed in just now, or the password. Null when it is them. */
async function notThem(staffId: number, f: FormData, cookies: Cookies): Promise<string | null> {
	if (await justIn(cookies)) return null;
	if (!allowFrom('own-password', String(staffId), 10, 10 * 60_000)) return 'Too many tries. Wait 10 minutes and try again.';
	const row = await get<{ password_hash: string }>(sql`SELECT password_hash FROM staff WHERE id = ${staffId}`);
	return (await verifyPassword(String(f.get('current_password') ?? ''), row!.password_hash)) ? null : 'That isn’t your current password. If you have none, sign out and in again, then come back here.';
}
const done = (r: Added, what: string) => r.ok
	? { which: 'second', ok: true, message: `${what} is added. From now on you use it when you sign in.`, codes: r.codes }
	: fail(400, { which: 'second', ok: false, message: r.message });

/** This person's account, and the browsers and apps they are signed in on. */
export const load = async ({ locals, cookies, url }) => {
	const me = (await get<{ name: string; email: string; role: string; role_name: string | null; created_at: string }>(
		sql`SELECT st.name, st.email, st.role, st.created_at, r.name AS role_name FROM staff st LEFT JOIN roles r ON r.id = st.role_id AND r.removed_at IS NULL WHERE st.id = ${locals.staff!.id}`
	))!;
	const second = await stepsOf(locals.staff!.id);
	return {
		second, has: hasStep(second), needs: await needsStep(locals.staff!.id), passkeys: passkeysWork(url), just: await justIn(cookies), offer: await offerApp(locals.staff!),
		me: { name: me.name, email: me.email, role: me.role_name ?? (me.role === 'admin' ? 'Administrator' : 'Staff'), since: me.created_at },
		browsers: await browsersOf(locals.staff!.id, cookies.get(SESSION_COOKIE)),
		apps: (await connectedApps(locals.staff!.id)).map((a) => ({ ref: a.ref, device: a.device, seen_at: a.seen_at }))
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Changes the name others see beside what this person does.
	 * @returns fail(400) with what to put right, when it was refused.
	 */
	name: async ({ request, locals }) => {
		const name = text(await request.formData(), 'name', 80);
		if (!name) return fail(400, { which: 'name', ok: false, message: 'Enter your name.' });
		await run(sql`UPDATE staff SET name = ${name} WHERE id = ${locals.staff!.id}`);
		await audit('staff_renamed', 'staff', locals.staff!.id, { own: true }, locals.staff!.id);
		return { which: 'name', ok: true, message: 'Saved.' };
	},
	/**
	 * Changes this person's own password. Their other devices are signed out.
	 * @returns fail(400) with what to put right, when it was refused.
	 */
	password: async ({ request, locals, cookies }) => {
		const f = await request.formData(), me = locals.staff!, pw = String(f.get('new_password') ?? '');
		const row = await get<{ password_hash: string }>(sql`SELECT password_hash FROM staff WHERE id = ${me.id}`), errors: Record<string, string> = {};
		if (!(await verifyPassword(String(f.get('current_password') ?? ''), row!.password_hash))) errors.current_password = 'That isn’t your current password.';
		const np = passwordProblem(pw);
		if (np) errors.new_password = np;
		if (Object.keys(errors).length) return fail(400, { which: 'password', ok: false, message: 'Your password wasn’t changed.', errors });
		await setPassword(me.id, pw, cookies.get(SESSION_COOKIE));
		await audit('password_changed', 'staff', me.id, { own: true }, me.id);
		return { which: 'password', ok: true, message: 'Your password is changed. Your other devices are signed out.' };
	},
	/**
	 * Adds an authenticator app, once a code from it is right.
	 * @returns fail(400) with what to put right, when it was refused.
	 */
	addApp: async ({ request, locals, cookies }) => {
		const f = await request.formData(), me = locals.staff!, held = String(f.get('held') ?? ''), no = await notThem(me.id, f, cookies);
		if (no) return fail(400, { which: 'second', ok: false, message: no, offer: await sameOffer(me, held) });
		const r = await addApp(me.id, held, text(f, 'code', 20), false);
		return r.ok ? done(r, 'Your authenticator app') : fail(400, { which: 'second', ok: false, message: r.message, offer: await sameOffer(me, held) });
	},
	/**
	 * Adds a passkey the browser just made.
	 * @returns fail(400) with what to put right, when it was refused.
	 */
	addPasskey: async ({ request, locals, cookies, url }) => {
		const f = await request.formData(), me = locals.staff!, no = await notThem(me.id, f, cookies);
		if (no) return fail(400, { which: 'second', ok: false, message: no });
		const name = text(f, 'name', 60) || deviceName(request.headers.get('user-agent'));
		return done(await addPasskey(me.id, String(f.get('answer') ?? ''), name, { origin: url.origin, host: url.hostname }, false), 'Your passkey');
	},
	/**
	 * Takes the app (`which` is `app`) or a passkey (its id) away. The last one stays while the person's role needs one.
	 * @returns fail(400) with what to put right, when it was refused.
	 */
	dropStep: async ({ request, locals, cookies }) => {
		const f = await request.formData(), me = locals.staff!, no = await notThem(me.id, f, cookies), which = text(f, 'which', 12);
		if (no) return fail(400, { which: 'second', ok: false, message: no });
		const r = await dropStep(me.id, which === 'app' ? 'app' : Number(which) || 0);
		return r.ok ? { which: 'second', ok: true, message: 'Removed.' } : fail(400, { which: 'second', ok: false, message: r.message });
	},
	/**
	 * Ten new backup codes. The old ones stop working.
	 * @returns fail(400) with what to put right, when it was refused.
	 */
	backups: async ({ request, locals, cookies }) => {
		const f = await request.formData(), me = locals.staff!, no = await notThem(me.id, f, cookies);
		if (no) return fail(400, { which: 'second', ok: false, message: no });
		const codes = await remakeBackups(me.id);
		return codes ? { which: 'second', ok: true, message: 'New backup codes. The old ones don’t work any more.', codes } : fail(400, { which: 'second', ok: false, message: 'Add a second step first.' });
	},
	/** Signs this person out everywhere but here. */
	signOutOthers: async ({ locals, cookies }) => {
		const n = await endOtherSessions(locals.staff!.id, cookies.get(SESSION_COOKIE));
		await audit('signed_out_elsewhere', 'staff', locals.staff!.id, { own: true, sessions: n }, locals.staff!.id);
		return { which: 'devices', ok: true, message: n ? `Signed out of ${n} other ${n === 1 ? 'device' : 'devices'}.` : 'You aren’t signed in anywhere else.' };
	},
	/**
	 * Signs this person out of one browser.
	 * @returns fail(404) when they aren't signed in there any more.
	 */
	endBrowser: async ({ request, locals }) => {
		const ok = await endBrowser(locals.staff!.id, text(await request.formData(), 'ref', 16));
		if (!ok) return fail(404, { which: 'devices', ok, message: 'That one is signed out already.' });
		await audit('signed_out_elsewhere', 'staff', locals.staff!.id, { own: true, sessions: 1 }, locals.staff!.id);
		return { which: 'devices', ok, message: 'Signed out there.' };
	},
	/**
	 * Signs one of this person's apps out.
	 * @returns fail(404) when that app isn't signed in as them.
	 */
	endApp: async ({ request, locals }) => {
		const ok = await endApp(text(await request.formData(), 'ref', 16), locals.staff!.id, locals.staff!.id);
		return ok ? { which: 'devices', ok, message: 'Signed out of that app.' } : fail(404, { which: 'devices', ok, message: 'That app is signed out already.' });
	}
};
