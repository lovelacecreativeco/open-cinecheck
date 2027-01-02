import { error, fail, redirect } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { int, text } from '$lib/server/forms';
import { allPlugins } from '$lib/server/plugins';
import { combineChoices, combineGear, combinePreview, combineProblem, sideOf } from '$lib/server/combine-gear';

/**
 * The kit model to keep, others with names like it (or found with `?q`), and with `?with` what would move over from the other.
 * @throws error(403) without `settings`; error(404) when there is no such thing.
 */
export const load = async ({ params, url, locals }) => {
	requirePerm(locals, 'settings');
	const keep = await sideOf('kit_model', Number(params.id));
	if (!keep) error(404, 'No such kit model');
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
	const w = url.searchParams.get('with');
	const other = w && /^\d{1,12}$/.test(w) && Number(w) !== keep.id ? ((await sideOf('kit_model', Number(w))) ?? null) : null;
	const problem = other ? combineProblem('kit_model', keep, other) : null;
	return { keep, q, other, problem, found: other ? [] : await combineChoices('kit_model', keep.id, q), moves: other && !problem ? await combinePreview('kit_model', other.id, allPlugins()) : [] };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Moves everything from the other kit model to this one and deletes the other.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/kits/models/<id>?combined=<moved>.
	 */
	default: async ({ request, params, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		const name = text(f, 'name', 120);
		if (text(f, 'sure', 5) !== 'yes') return fail(400, { message: 'Tick “Yes, make them one” first.', name });
		const r = await combineGear('kit_model', Number(params.id), int(f, 'with') ?? 0, name, locals.staff!.id, allPlugins());
		if (!r.ok) return fail(409, { message: r.message, name });
		redirect(303, `/admin/kits/models/${r.id}?combined=${r.moved}`);
	}
};
