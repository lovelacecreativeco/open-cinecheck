import { moreOf } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { fail } from '@sveltejs/kit';
import { audit, immediate } from '$lib/server/db';
import { bulkFields, readFields, tickedIds, writeFields } from '$lib/server/record-fields';
import { columnsOf } from '$lib/server/list-file';
import { kitModelList } from '$lib/server/record-lists';
import type { More } from '$lib/more';

/** The kinds of kit that match the address (`?q`, `category`, a field and `sort`), as a list with the columns this device chose. */
export const load = async ({ url, locals, cookies }) => {
	let more!: More;
	const list = await kitModelList(url.searchParams, locals.staff!, columnsOf(cookies, 'kitmodels'), (n) => (more = moreOf(url, n)).shown);
	return { list, more, bulk: await bulkFields('kit_model', locals.staff!) };
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/** Change several kit models at once: an empty box leaves each as it is. One transaction, one audit entry. */
	bulk: async ({ request, locals }) => {
		requirePerm(locals, 'catalog');
		const f = await request.formData();
		const ids = await tickedIds('kit_model', f);
		if (!ids.length) return fail(400, { bulk: { ok: false, message: 'Tick at least one kit model in the list first.' } });
		const plan = await readFields('kit_model', f, locals.staff!, true);
		if (Object.keys(plan.errors).length) return fail(400, { bulk: { ok: false, message: 'Check the marked boxes.', errors: plan.errors } });
		if (!plan.writes.length) return fail(400, { bulk: { ok: false, message: 'Fill in what should change, or tick Empty it.' } });
		const changed = await immediate(async () => {
			const n = await writeFields('kit_model', ids, plan, undefined, locals.staff!.id);
			await audit('kit_models_bulk', 'kit_model', null, { kit_models: ids.length, values: n }, locals.staff!.id);
			return n;
		});
		return { bulk: { ok: true, message: changed ? `Changed ${ids.length} ${ids.length === 1 ? 'kit model' : 'kit models'}.` : 'Nothing changed: they already had those values.' } };
	}
};
