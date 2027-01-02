import { error, fail, redirect } from '@sveltejs/kit';
import { requirePerm } from '$lib/server/roles';
import { int, text } from '$lib/server/forms';
import { pluginList } from '$lib/server/plugins';
import { mergeCandidates, mergePeople, mergePreview, personForMerge, type MergePerson } from '$lib/server/merge-people';
import { shownStudentId } from '$lib/server/student-ids';

// Never the ID itself, nor its key: only the end of it, as on the person's page.
const show = (p: MergePerson) => ({ id: p.id, name: p.name, email: p.email, phone: p.phone, group: p.group_name, studentId: shownStudentId(p.student_hint, !!p.student_key) });
const names = async () => (await pluginList()).map((p) => ({ id: p.id, name: p.name }));

/**
 * The person to keep, people found with `?q`, and with `?with` what would move over from the other record.
 * @throws error(403) without `settings`; error(404) when there is no such thing.
 */
export const load = async ({ params, url, locals }) => {
	requirePerm(locals, 'settings');
	const keep = await personForMerge(Number(params.id));
	if (!keep) error(404, 'Nobody with that number');
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
	const w = url.searchParams.get('with');
	const other = w && /^\d{1,12}$/.test(w) && Number(w) !== keep.id ? await personForMerge(Number(w)) : undefined;
	return {
		keep: show(keep), q, found: q && !other ? await mergeCandidates(q, keep.id) : [], other: other ? show(other) : null,
		moves: other ? await mergePreview(other.id, await names()) : [], bothIds: !!(other?.student_key && keep.student_key)
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Moves everything from the other record to this one and deletes the other.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `settings`; redirect(303) to /admin/borrowers/<id>?merged=<moved>.
	 */
	default: async ({ request, params, locals }) => {
		requirePerm(locals, 'settings');
		const f = await request.formData();
		if (text(f, 'sure', 5) !== 'yes') return fail(400, { message: 'Tick “Yes, make them one” first.' });
		const r = await mergePeople(Number(params.id), int(f, 'with') ?? 0, locals.staff!.id, await names());
		if (!r.ok) return fail(409, { message: r.message });
		redirect(303, `/admin/borrowers/${Number(params.id)}?merged=${r.moved}`);
	}
};
