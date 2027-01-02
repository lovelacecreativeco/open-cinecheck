// One automatic email: its words, with what may stand in them, and its switch.
import { requirePerm } from '$lib/server/roles';
import { error, fail, redirect } from '@sveltejs/kit';
import { autoEmails, changeAutoEmail } from '$lib/server/auto-emails';

const gone = (): never => error(404, 'There is no such automatic email. Its plugin may have been uninstalled.');

/**
 * The email, as it is sent now.
 * @throws error(403) without `settings`; error(404) for one that isn't there.
 */
export const load = async ({ locals, params }) => {
	requirePerm(locals, 'settings');
	return { email: (await autoEmails()).find((e) => e.id === params.id) ?? gone() };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Saves its words and its switch.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; error(404) for one that isn't there; redirect(303) to the same page.
	 */
	save: async ({ request, locals, params }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const subject = String(f.get('subject') ?? ''), body = String(f.get('body') ?? '');
		const now = (await autoEmails()).find((e) => e.id === params.id) ?? gone();
		// Saving our words unchanged isn't writing your own: they keep following updates and the program's words.
		const same = subject.trim() === now.subject && body.replace(/\r\n?/g, '\n').trim() === now.body;
		const r = await changeAutoEmail(params.id, { on: f.get('on') === 'yes', ...(same ? {} : { subject, body }) }, locals.staff!.id);
		if (!r) return gone();
		if (!r.ok) return fail(400, { errors: r.errors, subject, body, on: f.get('on') === 'yes' });
		redirect(303, `/admin/settings/email/automatic/${params.id}?saved=1`);
	},
	/**
	 * Goes back to the words it came with.
	 * @throws error(403) without `settings`; error(404) for one that isn't there; redirect(303) to the same page.
	 */
	reset: async ({ locals, params }) => {
		requirePerm(locals, 'settings');
		if (!(await changeAutoEmail(params.id, { reset: true }, locals.staff!.id))) gone();
		redirect(303, `/admin/settings/email/automatic/${params.id}?saved=1`);
	}
};
