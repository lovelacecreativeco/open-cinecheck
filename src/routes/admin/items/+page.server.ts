import { moreOf } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, get, immediate, run } from '$lib/server/db';
import { outOfServiceProblem } from '$lib/server/custody';
import { moveToModel } from '$lib/server/gear-changes';
import { bulkFields, readFields, tickedIds, writeFields } from '$lib/server/record-fields';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { columnsOf } from '$lib/server/list-file';
import { itemList } from '$lib/server/record-lists';
import type { More } from '$lib/more';
import { locationId, locationProblem, locations } from '$lib/server/locations';

import { meantIds } from '$lib/server/gear-narrow';

/**
 * The labeled pieces that match the address (`?q`, `?status`, the filters and `sort`, see `gear-narrow.ts`), with who has
 * each one, and how many there are in each status, as a list with the columns this device chose. `?missing=group` keeps
 * those with nothing in what gear is grouped by.
 */
export const load = async ({ url, locals, cookies }) => {
	let more!: More;
	const list = await itemList(url.searchParams, locals.staff!, columnsOf(cookies, 'items'), (n) => (more = moreOf(url, n)).shown);
	const places = await locations();
	const bulk = [
		{ name: 'status', label: 'Status', type: 'select' as const, options: STATUS_CHOICES },
		{ name: 'location', label: 'Location', type: 'text' as const, list: places.map((l) => l.name), clearable: true },
		{
			name: 'model', label: 'Model', type: 'text' as const, hint: 'For items put in under the wrong model. Their labels and history stay.',
			list: (await all<{ name: string }>(sql`SELECT name FROM models WHERE tracking <> 'bulk' ORDER BY lower(name) LIMIT 1000`)).map((m) => m.name)
		},
		...(await bulkFields('item', locals.staff!))
	];
	return { list, more, bulk, mayEdit: can(locals.staff, 'catalog') };
};

const STATUS_CHOICES = [
	{ value: 'in_service', label: 'In service' },
	{ value: 'maintenance', label: 'Maintenance' },
	{ value: 'retired', label: 'Retired' },
	{ value: 'lost', label: 'Lost' }
];

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/** Change several items at once. A status is checked item by item, in order, against what each change before it
	 *  left (taking three tripods out of service together can't leave a booking short); one that can't change is
	 *  left as it is and named. One transaction, one audit entry. */
	bulk: async ({ request, locals }) => {
		requirePerm(locals, 'catalog');
		const f = await request.formData();
		const meant = await meantIds('item', f, await tickedIds('item', f));
		if ('problem' in meant) return fail(400, { bulk: { ok: false, message: meant.problem } });
		const { ids } = meant;
		if (!ids.length) return fail(400, { bulk: { ok: false, message: 'Tick at least one item in the list first.' } });
		const status = String(f.get('status') ?? '');
		if (status && !STATUS_CHOICES.some((c) => c.value === status)) return fail(400, {
			bulk: { ok: false, message: 'Choose a status from the list.', errors: { status: 'Choose a status from the list.' } }
		});
		const placeTo = f.get('location__clear') === 'yes' ? '' : String(f.get('location') ?? '').trim();
		const placeSet = f.get('location__clear') === 'yes' || !!placeTo;
		const placeWhy = placeTo ? locationProblem(placeTo) : null;
		if (placeWhy) return fail(400, { bulk: { ok: false, message: placeWhy, errors: { location: placeWhy } } });
		const plan = await readFields('item', f, locals.staff!, true);
		if (Object.keys(plan.errors).length) return fail(400, { bulk: { ok: false, message: 'Check the marked boxes.', errors: plan.errors } });
		const modelName = String(f.get('model') ?? '').trim().slice(0, 120);
		const model = modelName ? await get<{ id: number }>(sql`SELECT id FROM models WHERE lower(name) = lower(${modelName}) ORDER BY id LIMIT 1`) : null;
		if (modelName && !model) return fail(400, { bulk: { ok: false, message: 'Choose a model from the list.', errors: { model: `No model is called ${modelName}.` } } });
		if (!status && !placeSet && !model && !plan.writes.length) return fail(400, { bulk: { ok: false, message: 'Fill in what should change, or tick Empty it.' } });
		const terms = (await readSettings()).terms;
		// The model first: when that can't be done nothing else is, so the answer is about one thing.
		const to = model ? await moveToModel({ itemIds: ids, modelId: model.id }, locals.staff!.id) : null;
		if (to && !to.ok) return fail(409, { bulk: { ok: false, message: to.message, errors: { model: to.message } } });
		const r = await immediate(async () => {
			let moved = 0;
			const kept: string[] = [];
			if (status) {
				for (const id of ids) {
					const it = (await get<{ code: string; status: string }>(sql`SELECT code, status FROM items WHERE id = ${id}`))!;
					if (it.status === status) continue;
					const why = await outOfServiceProblem({ itemId: id }, status);
					if (why) {
						kept.push(`${it.code}: ${sayTerms(why, terms)}`);
						continue;
					}
					await run(sql`UPDATE items SET status = ${status} WHERE id = ${id}`);
					moved++;
				}
			}
			if (placeSet) {
				const to = await locationId(placeTo, locals.staff!.id);
				for (const id of ids) await run(sql`UPDATE items SET location_id = ${to} WHERE id = ${id}`);
			}
			const values = (await writeFields('item', ids, plan, undefined, locals.staff!.id)) + (placeSet ? ids.length : 0);
			await audit('items_bulk', 'item', null, { items: ids.length, status: moved, values, kept: kept.length }, locals.staff!.id);
			return { moved, values, kept };
		});
		const said = r.moved || r.values
			? `Changed ${ids.length} ${ids.length === 1 ? 'item' : 'items'}${r.moved ? ` (${r.moved} to ${STATUS_CHOICES.find((c) => c.value === status)!.label.toLowerCase()})` : ''}.`
			: 'Nothing changed.';
		const keptText = r.kept.length ? ` Left as they were: ${r.kept.slice(0, 5).join(' • ')}${r.kept.length > 5 ? ` • and ${r.kept.length - 5} more` : ''}` : '';
		const rest = r.moved || r.values || r.kept.length ? ` ${said}` : '';
		return { bulk: { ok: !r.kept.length, message: (to ? to.message + rest : said) + keptText } };
	}
};
