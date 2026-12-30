import { moreOf } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, get, immediate } from '$lib/server/db';
import { bulkFields, listColumns, readFields, tickedIds, writeFields } from '$lib/server/record-fields';
import { kitModelLooks } from '$lib/server/pictures';

/** The kinds of kit that match `?q`, and how many kits of each there are. */
export const load = async ({ url, locals }) => {
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
	const like = sql`${q} = '' OR lower(km.name) LIKE lower(${`%${q}%`})`;
	const more = moreOf(url, Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM kit_models km WHERE ${like}`))!.n));
	const kitModels = await all<{ id: number; name: string; kits: number; in_service: number; booked: number }>(
		sql`SELECT km.id, km.name,
		      (SELECT count(*) FROM kits k WHERE k.kit_model_id = km.id AND k.status NOT IN ('retired', 'lost')) AS kits,
		      (SELECT count(*) FROM kits k WHERE k.kit_model_id = km.id AND k.status = 'in_service') AS in_service,
		      (SELECT count(*) FROM booking_lines l WHERE l.kit_model_id = km.id) AS booked
		    FROM kit_models km WHERE ${like} ORDER BY lower(km.name), km.id LIMIT ${more.shown}`
	);
	const { cols, cells } = await listColumns('kit_model', kitModels.map((k) => k.id));
	return { kitModels, more, q, cols, cells, bulk: await bulkFields('kit_model', locals.staff!), looks: await kitModelLooks(kitModels.map((k) => k.id)) };
};

/** The forms of this page. docs/api has each one’s fields and answers. */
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
			const n = await writeFields('kit_model', ids, plan);
			await audit('kit_models_bulk', 'kit_model', null, { kit_models: ids.length, values: n }, locals.staff!.id);
			return n;
		});
		return { bulk: { ok: true, message: changed ? `Changed ${ids.length} ${ids.length === 1 ? 'kit model' : 'kit models'}.` : 'Nothing changed: they already had those values.' } };
	}
};
