// Lock this browser to a kiosk page, and unlock it with the signed-in account's password (src/lib/server/kiosk.ts).
import { fail, redirect } from '@sveltejs/kit';
import { audit } from '$lib/server/db';
import { askAgain, SESSION_COOKIE, setSessionKiosk } from '$lib/server/auth';
import { codeRight, passkeyOf, stepsOf, hasStep, waitsFor } from '$lib/server/second-step';
import { kioskTarget, staffPasswordOk, unlockTries, unlockWaitMs } from '$lib/server/kiosk';
import type { Actions, PageServerLoad } from './$types';

/**
 * Which page this screen is locked to, if any.
 * @throws redirect(303) to /admin.
 */
export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.kiosk) redirect(303, '/admin');
	const steps = await stepsOf(locals.staff!.id);
	return { locked: locals.kioskHome ?? locals.kiosk, second: hasStep(steps), passkey: steps.passkeys.length > 0 };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions: Actions = {
	/**
	 * Locks this screen to one page, for a kiosk.
	 * @returns fail(400 or 403) with what to put right, when it was refused.
	 * @throws redirect(303) to where the person goes next.
	 */
	lock: async ({ request, cookies, locals }) => {
		// A locked screen can't move its own lock: only unlocking (with the password) frees it.
		if (locals.kiosk) return fail(403, { message: 'This screen is already locked. Unlock it first.' });
		const target = await kioskTarget(String((await request.formData()).get('page') ?? ''));
		if (!target) return fail(400, { message: 'That page can’t be locked as a kiosk.' });
		await setSessionKiosk(cookies.get(SESSION_COOKIE), target);
		await audit('kiosk_locked', 'staff', locals.staff!.id, {}, locals.staff!.id);
		redirect(303, target);
	},
	/**
	 * Unlocks the screen with the signed-in person's password, and their second step when they have one. Wrong tries slow the next one down, up to 10 seconds.
	 * @returns fail(400 or 429) with what to put right, when it was refused.
	 * @throws redirect(303) to /admin; redirect(303) to where the person goes next.
	 */
	unlock: async ({ request, cookies, locals, url }) => {
		if (!locals.kiosk) redirect(303, '/admin');
		// Wrong passwords slow this screen's next try (doubling to 10 s) rather than lock the account out, so a
		// customer pressing at random can't keep staff from unlocking it, here or at another kiosk.
		const key = cookies.get(SESSION_COOKIE) ?? '';
		const wait = unlockWaitMs(key);
		if (wait === null) return fail(429, { message: 'Too many tries at once. Wait 10 seconds, then type the password again.' });
		if (wait) await new Promise((r) => setTimeout(r, wait));
		const f = await request.formData(), me = locals.staff!.id, answer = String(f.get('answer') ?? '');
		if (answer) {
			if ((await passkeyOf(answer, { origin: url.origin, host: url.hostname })) !== me) return fail(400, { message: 'That passkey isn’t the one of whoever locked this screen. Try again.' });
		} else {
			// The password first: somebody pressing at random never uses up the tries for a code.
			if (!(await staffPasswordOk(me, String(f.get('password') ?? '')))) return fail(400, { message: 'That password isn’t right. Try again.' });
			const waits = await waitsFor(me);
			if (waits === 'enroll') {
				await askAgain(key, waits);
				redirect(303, '/admin/signin/second');
			}
			const code = waits ? await codeRight(me, String(f.get('code') ?? '').slice(0, 40)) : null;
			if (code && !code.ok) return fail(400, { message: code.message });
		}
		unlockTries.delete(key);
		const back = locals.kioskHome ?? locals.kiosk;
		await setSessionKiosk(cookies.get(SESSION_COOKIE), null);
		await audit('kiosk_unlocked', 'staff', locals.staff!.id, {}, locals.staff!.id);
		redirect(303, `${back.split('?')[0].replace(/\/[^/]+$/, '')}?unlocked=1`);
	}
};
