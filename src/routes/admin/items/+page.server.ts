import { moreOf } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, get, immediate, run } from '$lib/server/db';
import { outOfServiceProblem } from '$lib/server/custody';
import { moveToModel } from '$lib/server/gear-changes';
import { bulkFields, listColumns, readFields, tickedIds, writeFields } from '$lib/server/record-fields';
import { readSettings } from '$lib/server/settings';
import { sayTerms } from '$lib/terms';
import { modelPictures } from '$lib/server/pictures';
import { locationId, locationProblem, locations } from '$lib/server/locations';

import { itemsLike, meantIds } from '$lib/server/gear-narrow';

/**
 * The labeled pieces that match the address (`?q`, `?status` and the filters, see `gear-narrow.ts`), with who has each
 * one, and how many there are in each status. `?missing=group` keeps those with nothing in what gear is grouped by.
 */
export const load = async ({ url, locals }) => {
	const now = new Date();
	const list = await itemsLike(url.searchParams, now);
	const { q, status, missing, from } = list;
	const where = sql`WHERE ${list.where}`;
	const total = (await get<{ n: number }>(sql`SELECT count(*) AS n ${from} ${where}`))!.n;
	const more = moreOf(url, Number(total));
	const items = await all<{
		id: number; code: string; serial: string; status: string; model: string; model_id: number; category: string | null; kit: string | null;
		out_to: string | null; return_at: string | null; dropped_at: string | null; booking_id: number | null; location: string | null
	}>(
		sql`SELECT i.id, i.code, i.serial, i.status, m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END AS model, m.id AS model_id, c.name AS category, k.name AS kit, br.name AS out_to, b.return_at, b.dropped_at, a.booking_id, l.name AS location
		    ${from} LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN locations l ON l.id = i.location_id ${where}
		    ORDER BY ${list.order} LIMIT ${more.shown}`
	);
	const { cols, cells } = await listColumns('item', items.map((i) => i.id));
	// How many of each, for the chips above the list (counted with the search and the filters, not with the status). An
	// item that is out counts as out and nowhere else, so In service is what is here, and the chips add up to All;
	// Overdue is the part of Out that is late.
	const byStatus = await all<{ status: string; n: number; out: number; late: number }>(sql`SELECT i.status, count(*) AS n, count(a.id) AS out,
		count(CASE WHEN a.id IS NOT NULL AND b.dropped_at IS NULL AND b.return_at < ${now.toISOString()} THEN 1 END) AS late ${from} WHERE ${list.anyStatus} GROUP BY i.status`);
	const sum = (f: (r: (typeof byStatus)[number]) => number) => byStatus.reduce((x, r) => x + Number(f(r)), 0);
	const here = (s: string) => sum((r) => (r.status === s ? Number(r.n) - Number(r.out) : 0));
	const counts = {
		'': sum((r) => r.n), in_service: here('in_service'), out: sum((r) => r.out), overdue: sum((r) => r.late),
		maintenance: here('maintenance'), retired: here('retired'), lost: here('lost')
	};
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
	const pictures = (await modelPictures({ modelIds: items.map((i) => i.model_id) })).models;
	return {
		now: now.toISOString(), items, q, status, missing: missing?.label ?? null, counts, more, narrow: list.narrow, sort: list.sort, cols,
		cells, bulk, pictures, mayEdit: can(locals.staff, 'catalog')
	};
};

const STATUS_CHOICES = [
	{ value: 'in_service', label: 'In service' },
	{ value: 'maintenance', label: 'Maintenance' },
	{ value: 'retired', label: 'Retired' },
	{ value: 'lost', label: 'Lost' }
];

/** The forms of this page. docs/api has each one’s fields and answers. */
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
			const values = (await writeFields('item', ids, plan)) + (placeSet ? ids.length : 0);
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
