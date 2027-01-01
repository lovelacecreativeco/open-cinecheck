// Locations: where gear lives, one flat list (opencinecheck.com/docs/developers/core-and-plugins). Anyone who can see Settings sees them, with
// how many items each holds; an administrator adds, renames and removes them (removing leaves its items with none).
import { cut } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { fail, redirect } from '@sveltejs/kit';
import { text } from '$lib/server/forms';
import { can } from '$lib/permissions';
import { addLocation, locations, moveLocation, removeLocation, renameLocation } from '$lib/server/locations';

/**
 * The places gear is kept, and how many items are at each.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	const all = await locations();
	const { rows, more } = cut(url, all);
	return { locations: rows, more, editing: all.find((l) => l.id === Number(url.searchParams.get('edit'))) ?? null, isAdmin: can(locals.staff, 'settings') };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Adds a location.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/locations?saved=<id>#loc-<id>.
	 */
	add: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const name = text(await request.formData(), 'name', 200);
		const r = await addLocation(name, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'add', error: r.message, name });
		redirect(303, `/admin/settings/locations?saved=${r.id}#loc-${r.id}`);
	},
	/**
	 * Renames a location.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/locations?saved=<id>#loc-<id>.
	 */
	rename: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const id = Number(f.get('id'));
		const name = text(f, 'name', 200);
		const r = await renameLocation(id, name, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'rename', error: r.message, name });
		redirect(303, `/admin/settings/locations?saved=${id}#loc-${id}`);
	},
	/**
	 * Moves a location up or down the order to walk them in.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/locations?saved=<id>#loc-<id>.
	 */
	move: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const id = Number(f.get('id'));
		await moveLocation(id, f.get('way') === 'up', locals.staff!.id);
		redirect(303, `/admin/settings/locations?saved=${id}#loc-${id}`);
	},
	/**
	 * Removes a location. Items there have no location after.
	 * @returns fail(400 or 404) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	remove: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		if (f.get('sure') !== 'yes') return fail(400, { which: 'remove', error: 'Tick “Yes, remove it” first.' });
		const n = await removeLocation(Number(f.get('id')), locals.staff!.id);
		if (n === null) return fail(404, { which: 'remove', error: 'That location was removed already.' });
		return { which: 'remove', ok: true, message: n ? `Removed. ${n} ${n === 1 ? 'thing' : 'things'} kept there ${n === 1 ? 'has' : 'have'} no location now.` : 'Removed.' };
	}
};
