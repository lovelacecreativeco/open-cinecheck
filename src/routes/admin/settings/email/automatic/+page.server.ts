// Settings → Email → Automatic emails: every email the program sends by itself, each with its switch and its words.
import { requirePerm } from '$lib/server/roles';
import { error, redirect } from '@sveltejs/kit';
import { autoEmails, changeAutoEmail } from '$lib/server/auto-emails';
import { emailReady } from '$lib/server/email';

/**
 * Every automatic email, grouped by what sends it, and whether email is set up.
 * @throws error(403) without `settings`.
 */
export const load = async ({ locals }) => {
	requirePerm(locals, 'settings');
	const list = await autoEmails();
	const groups: Array<{ name: string; plugin: string | null; rows: typeof list }> = [];
	for (const e of list) {
		const g = groups.find((x) => x.name === e.group);
		if (g) g.rows.push(e);
		else groups.push({ name: e.group, plugin: e.plugin, rows: [e] });
	}
	return { groups, total: list.length, on: list.filter((e) => e.on).length, ready: await emailReady() };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Turns one automatic email on or off. Its event is raised either way.
	 * @throws error(403) without `settings`; error(404) for one that isn't there; redirect(303) to the list, at that one.
	 */
	switch: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const id = String(f.get('id') ?? '');
		const r = await changeAutoEmail(id, { on: f.get('on') === 'yes' }, locals.staff!.id);
		if (!r) error(404, 'There is no such automatic email. Its plugin may have been uninstalled.');
		redirect(303, `/admin/settings/email/automatic?saved=${encodeURIComponent(id)}#${id.replace('.', '-')}`);
	}
};
