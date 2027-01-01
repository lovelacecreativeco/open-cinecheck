// Remove the sample a rental house started with: this page lists what would go and what would stay, and why, and
// takes it away only with the tick. An administrator's job, like installing plugins. The rules are
// src/lib/server/sample.ts (sampleRemovalPlan), worked out again when the button is pressed.
import { fail } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { removeRentalSample, sampleRemovalPlan } from '$lib/server/sample';

/**
 * What removing the sample would delete, and what it would keep.
 * @throws error(403) without `settings`.
 */
export const load = async ({ locals }) => {
	requirePerm(locals, 'settings');
	return { plan: await sampleRemovalPlan() };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Deletes the sample that setup made. Refused once real work hangs on it.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	remove: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		if ((await request.formData()).get('sure') !== 'yes') return fail(400, { sure: 'Tick “Yes, remove the sample” first, then press Remove the sample.' });
		const r = await removeRentalSample(locals.staff!.id);
		return r.ok ? { done: r.message } : fail(409, { problem: r.message });
	}
};
