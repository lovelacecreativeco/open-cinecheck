import { orderOf } from '$lib/server/gear-narrow';
import { moreOf } from '$lib/server/more';
import { codesIn } from '$lib/server/label-blanks';
import { requirePerm } from '$lib/server/roles';
import { NOTE_MAX } from '$lib/sheets';
import { error, fail, redirect } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, get, immediate } from '$lib/server/db';
import { deleteRecord } from '$lib/server/catalog';
import { addPieces, changeModel, modelNameProblem } from '$lib/server/gear-records';
import { int, text } from '$lib/server/forms';
import { locations } from '$lib/server/locations';
import { fieldViews, saveFields } from '$lib/server/record-fields';
import { addOption, convertModel, removeOption, renameOption, setItemsOption, setOptionLabel, setStock, stockView } from '$lib/server/stock';
import { sayTerms } from '$lib/terms';
import { readSettings } from '$lib/server/settings';
import { MAX_PICTURES, picturesOf } from '$lib/server/pictures';
import { pictureActions } from '$lib/server/picture-actions';
import { searchFrom } from '$lib/server/web-pictures';
import { combinedInto } from '$lib/server/combined';
import { freeView } from '$lib/server/free-days';
import { modelLentTo } from '$lib/server/rules';
import { aboutLinks, recordParts } from '$lib/server/plugins';
import { partAction } from '$lib/server/record-part';
import { can } from '$lib/permissions';
const say = async (m: string) => sayTerms(m, (await readSettings()).terms);

/** An option id from the form: a number, or empty for none. */
const optionFrom = (f: FormData, key: string) => {
	const v = String(f.get(key) ?? '');
	const n = Number(v);
	return v === '' || v === 'none' ? null : Number.isInteger(n) && n > 0 ? n : -1;
};
const answer = async (which: string, r: { ok: boolean; message: string }) => (r.ok ? { which, done: r.message } : fail(409, { which, problem: await say(r.message) }));

const modelOr404 = async (id: number) => {
	const m = await get<{ id: number; name: string; category: string | null; description: string; tracking: string; location: string | null }>(
		sql`SELECT m.id, m.name, c.name AS category, m.description, m.tracking, l.name AS location
		    FROM models m LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN locations l ON l.id = m.location_id WHERE m.id = ${id}`
	);
	if (!m) error(404, 'No such model');
	return m;
};

/**
 * One model: its pieces or its count, what is booked, its pictures, options and fields. 404 when there is no such
 * model.
 * @throws error(404) when there is no such thing.
 */
export const load = async ({ params, url, locals }) => {
	const now = await combinedInto('model', Number(params.id));
	if (now) redirect(303, `/admin/models/${now.id}`);
	const model = await modelOr404(Number(params.id));
	const more = moreOf(url, Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM items WHERE model_id = ${model.id}`))!.n));
	const usual = sql`i.status IN ('retired', 'lost'), i.code`;
	const { sort, order } = orderOf(url.searchParams, {
		code: sql`i.code`, option: sql`lower(o.name)`, serial: sql`nullif(lower(i.serial), '')`, status: sql`i.status`, kit: sql`lower(k.name)`, where: sql`lower(br.name)`
	}, usual);
	// Asked for together: none needs another’s answer, and on Postgres each is a trip of its own.
	const [items, by, gone, categories, lines, held, links, lent, fields, pictures, from, parts] = await Promise.all([
		all<{ id: number; code: string; serial: string; status: string; kit: string | null; out_to: string | null; booking_id: number | null; option: string | null }>(
			sql`SELECT i.id, i.code, i.serial, i.status, k.name AS kit, br.name AS out_to, a.booking_id, o.name AS option
			    FROM items i LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN model_options o ON o.id = i.option_id
			    LEFT JOIN assignments a ON a.item_id = i.id AND a.in_at IS NULL LEFT JOIN bookings b ON b.id = a.booking_id LEFT JOIN borrowers br ON br.id = b.borrower_id
			    WHERE i.model_id = ${model.id} ORDER BY ${order} LIMIT ${more.shown}`
		),
		all<{ status: string; n: number }>(sql`SELECT status, count(*) AS n FROM items WHERE model_id = ${model.id} GROUP BY status`),
		get<{ n: number }>(sql`SELECT count(*) AS n FROM assignments a JOIN items i ON i.id = a.item_id WHERE i.model_id = ${model.id} AND a.in_at IS NULL`),
		all<{ id: number; name: string }>(sql`SELECT id, name FROM categories ORDER BY lower(name)`),
		get<{ n: number }>(sql`SELECT count(*) AS n FROM booking_lines WHERE model_id = ${model.id}`),
		stockView(model.id),
		aboutLinks({ kind: 'model', id: model.id }, (p) => can(locals.staff, `${p}.use`)),
		modelLentTo(model.id),
		fieldViews('model', model.id, locals.staff!),
		picturesOf({ kind: 'model', id: model.id }),
		searchFrom(),
		recordParts(locals.staff!, { kind: 'model', id: model.id })
	]);
	// The figures at the top are of every item, not only of the rows shown.
	const of = (s: string) => Number(by.find((r) => r.status === s)?.n ?? 0);
	const tally = {
		all: more.total, inService: of('in_service'), retired: of('retired'), lost: of('lost'),
		out: Number(gone!.n)
	};
	const stock = held!;
	return {
		links, parts, model, only: lent?.groups.map((g) => g.name) ?? [], items, sort, more, tally, categories, booked: lines!.n, stock,
		locations: model.tracking === 'bulk' ? await locations() : [],
		free: await freeView({ modelId: model.id }, url, stock.options.map((o) => o.id)), created: url.searchParams.has('created'),
		combined: url.searchParams.has('combined'), fields,
		pictures, maxPictures: MAX_PICTURES, searchFrom: from
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	...pictureActions('model'),
	/** A plugin's part of the page: runs the action its form names. Its own rights are asked for. */
	part: partAction('model'),
	/**
	 * Deletes a model that has no items and was never booked.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; redirect(303) to /admin/models.
	 */
	delete: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const f = await request.formData();
		if (f.get('sure') !== 'yes') return fail(400, { deleteError: 'Tick the box to say you mean it.' });
		const why = await deleteRecord('model', Number(params.id), locals.staff!.id);
		if (why) return fail(409, { deleteError: why });
		redirect(303, '/admin/models');
	},
	/**
	 * Saves the model's details, with any fields plugins add.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	save: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		const f = await request.formData();
		const name = text(f, 'name', 120);
		const taken = await modelNameProblem(name, m.id);
		if (taken) return fail(400, { which: 'save', errors: { name: taken } });
		// The plugins' fields (a day rate) are checked first, so a bad amount saves nothing.
		const bad = await immediate(async () => {
			const r = await saveFields('model', m.id, f, locals.staff!, locals.staff!.id);
			if (Object.keys(r.errors).length) return r.errors;
			const is = await changeModel(m.id, {
				name, category: text(f, 'category', 60), description: text(f, 'description', NOTE_MAX),
				...(m.tracking === 'bulk' && f.has('location') ? { location: text(f, 'location', 200) } : {})
			}, locals.staff!.id);
			return is.ok ? null : { [is.field]: is.message };
		});
		if (bad) return fail(400, { which: 'save', errors: bad, values: Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)])) });
		return { which: 'save', saved: true };
	},
	/**
	 * Adds labeled pieces of the model.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	add: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		const f = await request.formData();
		const serials = String(f.get('serials') ?? '').split(/\r?\n/).map((s) => s.trim().slice(0, 80)).filter(Boolean);
		const option = optionFrom(f, 'option');
		const codes = codesIn(String(f.get('codes') ?? '').slice(0, 20_000));
		const r = await addPieces(m.id, { count: int(f, 'count') ?? 0, serials, optionId: option, codes }, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'add', errors: { [r.field]: r.message } as Record<string, string>, serials: serials.join('\n'), codes: codes.join('\n') });
		return { which: 'add', added: r.ids.length };
	},
	/**
	 * Names what the options are: "Mount", "Size", "Length".
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	optionLabel: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		return await answer('options', await setOptionLabel(m.id, text(await request.formData(), 'label', 30), locals.staff!.id));
	},
	/**
	 * Adds an option.
	 * @returns fail(409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	addOption: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		return await answer('options', await addOption(m.id, text(await request.formData(), 'name', 60), locals.staff!.id));
	},
	/**
	 * Renames an option.
	 * @returns fail(404 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	renameOption: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		const f = await request.formData();
		const id = int(f, 'option');
		if (!id || !(await get(sql`SELECT 1 AS x FROM model_options WHERE id = ${id} AND model_id = ${m.id}`))) return fail(404, { which: 'options', problem: 'That option isn’t one of this model’s.' });
		return await answer('options', await renameOption(id, text(f, 'name', 60), locals.staff!.id));
	},
	/**
	 * Removes an option nothing uses.
	 * @returns fail(404 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	removeOption: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		const id = int(await request.formData(), 'option');
		if (!id || !(await get(sql`SELECT 1 AS x FROM model_options WHERE id = ${id} AND model_id = ${m.id}`))) return fail(404, { which: 'options', problem: 'That option isn’t one of this model’s.' });
		return await answer('options', await removeOption(id, locals.staff!.id));
	},
	/**
	 * Sets the option of the ticked pieces.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	itemOption: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		const f = await request.formData();
		const ids = f.getAll('item').map(Number).filter((n) => Number.isInteger(n) && n > 0);
		const option = optionFrom(f, 'option');
		if (option === -1) return fail(400, { which: 'itemOption', problem: 'Choose an option.' });
		const mine = ids.length ? await all<{ id: number }>(sql`SELECT id FROM items WHERE model_id = ${m.id} AND id IN (${sql.join(ids)})`) : [];
		if (mine.length !== ids.length) return fail(400, { which: 'itemOption', problem: 'Some of those items aren’t this model’s.' });
		return await answer('itemOption', await setItemsOption(ids, option, locals.staff!.id));
	},
	/**
	 * Sets how many of a counted model are on hand and in repair.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	stock: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		const f = await request.formData();
		const option = optionFrom(f, 'option');
		if (option === -1) return fail(400, { which: 'stock', problem: 'That option isn’t one of this model’s.' });
		const num = (k: string) => {
			const v = String(f.get(k) ?? '').trim();
			return v === '' ? NaN : Number(v);
		};
		return await answer('stock', await setStock(m.id, option, num('on_hand'), num('in_repair'), locals.staff!.id));
	},
	/**
	 * Changes a model from labeled pieces to a count, or back.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	convert: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const m = await modelOr404(Number(params.id));
		const f = await request.formData();
		const to = f.get('to') === 'bulk' ? 'bulk' : f.get('to') === 'serial' ? 'serial' : null;
		if (!to) return fail(400, { which: 'convert', problem: 'Choose how to keep it.' });
		if (f.get('sure') !== 'yes') return fail(400, { which: 'convert', problem: 'Tick the box to say you mean it.' });
		return await answer('convert', await convertModel(m.id, to, locals.staff!.id));
	}
};
