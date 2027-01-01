// Custom fields: details a program keeps on models, kit models, items and borrowers beyond the built-in ones
// (opencinecheck.com/docs/developers/core-and-plugins). Anyone who can see Settings sees them; changing them is a settings change.
import { requirePerm } from '$lib/server/roles';
import { fail, redirect } from '@sveltejs/kit';
import { text } from '$lib/server/forms';
import { can } from '$lib/permissions';
import { addCustomField, changeCustomField, customFields, customFieldUse, removeCustomField, TYPE_WORD } from '$lib/server/custom-fields';

/**
 * The program's own fields, and how many records use each.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	const fields = await customFields();
	const editing = fields.find((f) => f.id === Number(url.searchParams.get('edit'))) ?? null;
	return { fields, use: await customFieldUse(), types: TYPE_WORD, editing, isAdmin: can(locals.staff, 'settings') };
};

const input = (f: FormData) => ({
	entity: text(f, 'entity', 20),
	label: text(f, 'label', 80),
	type: text(f, 'type', 20),
	choices: String(f.get('choices') ?? '').slice(0, 4000),
	hint: text(f, 'hint', 400),
	listColumn: f.get('list_column') === 'yes'
});

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Adds a field.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/fields?added=<id>#field-<id>.
	 */
	add: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const x = input(await request.formData());
		const r = await addCustomField(x, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'add', errors: r.errors, values: x });
		redirect(303, `/admin/settings/fields?added=${r.id}#field-${r.id}`);
	},
	/**
	 * Changes a field.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/settings/fields?saved=<id>#field-<id>.
	 */
	change: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const id = Number(f.get('id'));
		const x = input(f);
		const r = await changeCustomField(id, x, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'change', id, errors: r.errors, values: x });
		redirect(303, `/admin/settings/fields?saved=${id}#field-${id}`);
	},
	/**
	 * Removes a field and every value in it.
	 * @returns fail(400 or 404) with what to put right, when it was refused.
	 * @throws error(403) without `settings`.
	 */
	remove: async ({ request, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		if (f.get('sure') !== 'yes') return fail(400, { which: 'remove', message: 'Tick “Yes, remove it and its values” first.' });
		const gone = await removeCustomField(Number(f.get('id')), locals.staff!.id);
		if (gone === null) return fail(404, { which: 'remove', message: 'That field was removed already.' });
		return { which: 'remove', ok: true, message: `Removed, with the ${gone} ${gone === 1 ? 'value' : 'values'} it held.` };
	}
};
