import { moreOf } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, get, immediate, run } from '$lib/server/db';
import { categoryId } from '$lib/server/catalog';
import { makeModel } from '$lib/server/gear-records';
import { locationId, locationProblem, locations } from '$lib/server/locations';
import { bulkFields, listColumns, readFields, tickedIds, writeFields } from '$lib/server/record-fields';
import { int, text } from '$lib/server/forms';
import { modelPictures } from '$lib/server/pictures';
import { addSamples, sampleable } from '$lib/server/sample-pictures';
import { meantIds, modelsLike } from '$lib/server/gear-narrow';

/** The models that match the address (`?q` and the filters, see `gear-narrow.ts`), with how many there are, in service, in kits and out. `?missing=group` keeps those with
 *  nothing in what gear is grouped by. */
export const load = async ({ url, locals }) => {
	const list = await modelsLike(url.searchParams);
	const { q, missing, categories, from } = list;
	const more = moreOf(url, Number((await get<{ n: number }>(sql`SELECT count(*) AS n ${from} WHERE ${list.where}`))!.n));
	const rows = await all<{ id: number; name: string; category: string | null; total: number; in_service: number; in_kits: number; out: number; tracking: string; option_label: string }>(
		sql`SELECT * FROM (SELECT m.id, m.name, c.name AS category,
		      (SELECT count(*) FROM items i WHERE i.model_id = m.id AND i.status NOT IN ('retired', 'lost')) AS total,
		      CASE WHEN m.tracking = 'bulk' THEN m.on_hand - m.in_repair + (SELECT coalesce(sum(o.on_hand - o.in_repair), 0) FROM model_options o WHERE o.model_id = m.id)
		           ELSE (SELECT count(*) FROM items i WHERE i.model_id = m.id AND i.status = 'in_service' AND i.kit_id IS NULL) END AS in_service,
		      (SELECT count(*) FROM items i WHERE i.model_id = m.id AND i.kit_id IS NOT NULL AND i.status NOT IN ('retired', 'lost')) AS in_kits,
		      (SELECT count(*) FROM assignments a JOIN items i ON i.id = a.item_id WHERE i.model_id = m.id AND a.in_at IS NULL)
		        + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.model_id = m.id) AS out,
		      m.tracking, m.option_label AS option_label
		    ${from} WHERE ${list.where}) AS listed ORDER BY ${list.order} LIMIT ${more.shown}`
	);
	// Options in plain words, under the model's name ("Mount: PL, EF").
	const opts = await all<{ model_id: number; name: string }>(sql`SELECT model_id, name FROM model_options ORDER BY lower(name)`);
	const models = rows.map((m) => {
		const mine = opts.filter((o) => o.model_id === m.id).map((o) => o.name);
		return { ...m, options: mine.length ? `${m.option_label.trim() || 'Options'}: ${mine.join(', ')}` : '' };
	});
	const { cols, cells } = await listColumns('model', models.map((m) => m.id));
	const pictures = (await modelPictures({ modelIds: models.map((m) => m.id) })).models;
	// Administrators are offered the drawn sample pictures for models named like the samples' gear, with none yet.
	const samples = locals.staff!.role === 'admin' ? (await sampleable()).map((m) => m.name) : [];
	return {
		models, more, categories, q, missing: missing?.label ?? null, narrow: list.narrow, sort: list.sort, cols, cells, pictures, samples,
		bulk: [{ name: 'category', label: 'Category', type: 'text' as const, clearable: true, list: categories.map((c) => c.name) },
			...((await get(sql`SELECT 1 AS x FROM models WHERE tracking = 'bulk' LIMIT 1`))
				? [{
					name: 'location', label: 'Location of counted stock', type: 'text' as const, clearable: true, list: (await locations()).map((l) => l.name),
					hint: 'Labeled models are left as they are: each of their items has its own.'
				}]
				: []),
			...(await bulkFields('model', locals.staff!))]
	};
};

/** The forms of this page. docs/api has each one’s fields and answers. */
export const actions = {
	/**
	 * Adds the drawings that come with the program to models without a picture. Administrators only.
	 * @returns fail(403) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`.
	 */
	samplePictures: async ({ locals }) => {
		requirePerm(locals, 'catalog');
		if (locals.staff!.role !== 'admin') return fail(403, { samples: 'Only an administrator can add the sample pictures.' });
		const n = await addSamples(locals.staff!.id);
		return { samplesAdded: n };
	},
	/** Change several models at once: an empty box leaves each as it is (see BulkBar). One transaction, one audit entry. */
	bulk: async ({ request, locals }) => {
		requirePerm(locals, 'catalog');
		const f = await request.formData();
		const meant = await meantIds('model', f, await tickedIds('model', f));
		if ('problem' in meant) return fail(400, { bulk: { ok: false, message: meant.problem } });
		const { ids } = meant;
		if (!ids.length) return fail(400, { bulk: { ok: false, message: 'Tick at least one model in the list first.' } });
		const plan = await readFields('model', f, locals.staff!, true);
		const category = text(f, 'category', 60);
		const clearCat = f.get('category__clear') === 'yes', clearPlace = f.get('location__clear') === 'yes';
		const place = clearPlace ? '' : text(f, 'location', 200), placeWhy = place ? locationProblem(place) : null;
		if (placeWhy) return fail(400, { bulk: { ok: false, message: placeWhy, errors: { location: placeWhy } as Record<string, string> } });
		if (Object.keys(plan.errors).length) return fail(400, { bulk: { ok: false, message: 'Check the marked boxes.', errors: plan.errors } });
		if (!category && !clearCat && !place && !clearPlace && !plan.writes.length) return fail(400, { bulk: { ok: false, message: 'Fill in what should change, or tick Empty it.' } });
		const changed = await immediate(async () => {
			let n = 0;
			if (category || clearCat) {
				const cid = clearCat ? null : await categoryId(category);
				n += (await run(sql`UPDATE models SET category_id = ${cid} WHERE id IN (${sql.join(ids)}) AND category_id IS DISTINCT FROM ${cid}`)).changes;
			}
			if (place || clearPlace) {
				const to = await locationId(place, locals.staff!.id);
				n += (await run(sql`UPDATE models SET location_id = ${to} WHERE id IN (${sql.join(ids)}) AND tracking = 'bulk' AND coalesce(location_id, 0) <> ${to ?? 0}`)).changes;
			}
			n += await writeFields('model', ids, plan);
			await audit('models_bulk', 'model', null, { models: ids.length, values: n }, locals.staff!.id);
			return n;
		});
		// A place counts for counted stock only, so “changed 12” would be untrue when 9 of them are labeled.
		return { bulk: { ok: true, message: changed ? (place || clearPlace) && !category && !clearCat && !plan.writes.length ? `Changed ${changed} counted ${changed === 1 ? 'model' : 'models'}.` : `Changed ${ids.length} ${ids.length === 1 ? 'model' : 'models'}.` : 'Nothing changed: they already had those values.' } };
	},
	/**
	 * Adds a model, and the pieces of it.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; redirect(303) to /admin/models/<id>?created=1.
	 */
	create: async ({ request, locals }) => {
		requirePerm(locals, 'catalog');
		const f = await request.formData();
		const values = { name: text(f, 'name', 120), category: text(f, 'category', 60), count: text(f, 'count', 6), tracking: f.get('tracking') === 'bulk' ? 'bulk' : 'serial' };
		const count = values.count === '' ? 0 : int(f, 'count');
		const r = await makeModel({ ...values, tracking: values.tracking as 'serial' | 'bulk', count: count ?? -1 }, locals.staff!.id);
		if (!r.ok) return fail(400, { errors: { [r.field]: r.message } as Record<string, string>, values });
		redirect(303, `/admin/models/${r.id}?created=1`);
	}
};
