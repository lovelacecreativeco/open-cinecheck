// Settings → Backup: how to keep a copy of everything. On SQLite one file to download (/settings/backup); on Postgres
// the commands the server's administrator runs.
import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { db } from '$lib/server/db';
import { backupWay } from '$lib/server/source';
import { fail } from '@sveltejs/kit';
import { audit } from '$lib/server/db';
import { backupPlan, copiesIn, KEEP, makeCopy, onAnotherDisk, savePlan } from '$lib/server/backups';
import { safeError } from '$lib/server/jobs';
import { keyIsLost, keyIsOwn, ownKeyPath, startNewKey } from '$lib/server/server-key';
import { checkStudentKey } from '$lib/server/student-ids';

/**
 * How this server's data is backed up, and whether its key is safe.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	const plan = await backupPlan(), copies = plan ? copiesIn(plan.dir) : [];
	return { nightly: plan
		? {
			on: plan.on, hour: plan.hour, keep: plan.keep, limits: KEEP, named: plan.named, apart: onAnotherDisk(plan.dir),
			dir: can(locals.staff, 'settings') ? plan.dir : null, total: copies.length,
			copies: url.searchParams.get('copies') === 'all' ? copies : copies.slice(0, 7)
		}
		: null,
		backup: backupWay((await db()).dialect), isAdmin: can(locals.staff, 'settings'), ownKey: keyIsOwn(),
		// Where the file is, never what is in it: with a backup it would open every password saved here.
		keyPath: keyIsOwn() && can(locals.staff, 'settings') ? ownKeyPath() : null, keyLost: keyIsLost() };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Saves whether a copy is made every night, at what hour, and how many stay.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	nightly: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		if (!(await backupPlan())) return fail(400, { night: { ok: false, message: 'This database is copied outside the program.' } });
		const f = await request.formData(), on = f.get('on') === 'yes';
		const wrong = await savePlan({ on, hour: Number(f.get('hour') ?? -1), keep: Number(f.get('keep') ?? 0) }, locals.staff!.id);
		return wrong ? fail(400, { night: { ok: false, message: wrong } }) : { night: { ok: true, message: on ? 'Saved. The next copy is made by itself.' : 'Saved. No copies are made at night.' } };
	},
	/**
	 * Makes a copy in the same folder now, and checks it.
	 * @returns fail(409) when it didn't work, or one is being made already.
	 * @throws error(403) without `settings`.
	 */
	copy: async ({ locals }) => {
		requirePerm(locals, 'settings');
		try {
			const c = await makeCopy(locals.staff!.id);
			return c ? { night: { ok: true, message: 'The copy is made, opened and checked.' } } : fail(409, { night: { ok: false, message: 'A copy is being made already. Look again in a minute.' } });
		} catch (e) {
			return fail(409, { night: { ok: false, message: `No copy was made. ${safeError(e)}` } });
		}
	},
	/**
	 * Starts with a new server key after the old one was lost. Saved passwords for email and services have to be typed
	 * again, and student IDs are cleared.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	newkey: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		if ((await request.formData()).get('sure') !== 'yes') return fail(400, { message: 'Tick “Yes, start with a new key” first.' });
		const r = await startNewKey();
		if (!r.ok) return fail(409, { message: r.message });
		const cleared = await checkStudentKey();
		await audit('server_key_new', 'program', null, { student_ids_cleared: cleared }, locals.staff!.id);
		return { started: true, cleared };
	}
};
