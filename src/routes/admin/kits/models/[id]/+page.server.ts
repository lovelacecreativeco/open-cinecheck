import { orderOf } from '$lib/server/gear-narrow';
import { moreOf } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { error, fail, redirect } from '@sveltejs/kit';
import { combinedInto } from '$lib/server/combined';
import { freeView } from '$lib/server/free-days';
import { sql } from 'kysely';
import { all, audit, get, immediate, run } from '$lib/server/db';
import { int, text } from '$lib/server/forms';
import { aboutLinks, recordParts } from '$lib/server/plugins';
import { partAction } from '$lib/server/record-part';
import { can } from '$lib/permissions';
import { fieldViews, saveFields } from '$lib/server/record-fields';
import { MAX_PICTURES, kitLooks, kitModelLooks, picturesOf } from '$lib/server/pictures';
import { pictureActions } from '$lib/server/picture-actions';
import { searchFrom } from '$lib/server/web-pictures';
import { checkKits, contentsOf, pieceWords, setContents, usualContents } from '$lib/server/kit-contents';

const kitModelOr404 = async (id: number) => {
	const k = await get<{ id: number; name: string }>(sql`SELECT id, name FROM kit_models WHERE id = ${id}`);
	if (!k) error(404, 'No such kit model');
	return k;
};

/**
 * One kind of kit: its kits, its pictures, its fields. 404 when there is no such kit model.
 * @throws error(404) when there is no such thing.
 */
export const load = async ({ params, url, locals }) => {
	const now = await combinedInto('kit_model', Number(params.id));
	if (now) redirect(303, `/admin/kits/models/${now.id}`);
	const kitModel = await kitModelOr404(Number(params.id));
	const more = moreOf(url, Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM kits WHERE kit_model_id = ${kitModel.id}`))!.n));
	const { sort, order } = orderOf(url.searchParams, { name: sql`lower(name)`, code: sql`code`, status: sql`status`, items: sql`items` }, sql`status IN ('retired', 'lost'), lower(name), id`);
	// Asked for together: none needs another’s answer, and on Postgres each is a trip of its own.
	const [kits, by, inKits, others, contents, usual, free, counted, looks, fields, pictures, from, links, parts] = await Promise.all([
		all<{ id: number; code: string; name: string; status: string; items: number }>(
			sql`SELECT * FROM (SELECT k.id, k.code, k.name, k.status, (SELECT count(*) FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost')) AS items
			    FROM kits k WHERE k.kit_model_id = ${kitModel.id}) x ORDER BY ${order} LIMIT ${more.shown}`
		),
		all<{ status: string; n: number }>(sql`SELECT status, count(*) AS n FROM kits WHERE kit_model_id = ${kitModel.id} GROUP BY status`),
		all<{ id: number; name: string; n: number }>(
			sql`SELECT m.id, m.name, count(*) AS n FROM items i JOIN kits k ON k.id = i.kit_id JOIN models m ON m.id = i.model_id
			    WHERE k.kit_model_id = ${kitModel.id} GROUP BY m.id, m.name ORDER BY count(*) DESC, lower(m.name)`
		),
		all<{ id: number; name: string }>(sql`SELECT id, name FROM models ORDER BY lower(name)`),
		contentsOf(kitModel.id),
		usualContents(kitModel.id),
		freeView({ kitModelId: kitModel.id }, url),
		all<{ id: number }>(sql`SELECT id FROM models WHERE tracking = 'bulk'`),
		kitModelLooks([kitModel.id]),
		fieldViews('kit_model', kitModel.id, locals.staff!),
		picturesOf({ kind: 'kit', id: kitModel.id }),
		searchFrom(),
		aboutLinks({ kind: 'kit_model', id: kitModel.id }, (p) => can(locals.staff, `${p}.use`)),
		recordParts(locals.staff!, { kind: 'kit_model', id: kitModel.id })
	]);
	// The figures at the top are of every kit, not only of the rows shown.
	const of = (s: string) => Number(by.find((r) => r.status === s)?.n ?? 0);
	const tally = { live: more.total - of('retired') - of('lost'), inService: of('in_service') };
	// The models to pick the main one from: those in its kits first (most common first), then every other model.
	const choices = { inKits: inKits.map((m) => ({ id: Number(m.id), name: m.name })), others: others.filter((m) => !inKits.some((x) => Number(x.id) === Number(m.id))) };
	// These two are about the kits shown.
	const [checks, kitPics] = await Promise.all([
		checkKits(kits.map((k) => k.id)),
		kitLooks(kits.map((x) => x.id))
	]);
	return {
		kitModel, kits, sort, more, tally, choices, contents, free, combined: url.searchParams.has('combined'),
		// Offered while it would change something: what most of its kits hold now.
		usual: usual.contents.length && JSON.stringify(usual.contents) !== JSON.stringify(contents) ? { words: pieceWords(usual.contents), kits: usual.kits } : null,
		checks,
		counted: counted.map((m) => Number(m.id)),
		look: looks[kitModel.id],
		kitLooks: kitPics,
		links, parts, fields, pictures, maxPictures: MAX_PICTURES, searchFrom: from
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	...pictureActions('kit'),
	/** A plugin's part of the page: runs the action its form names. Its own rights are asked for. */
	part: partAction('kit_model'),
	/** The model that stands for this kind of kit (the lamp head of a light kit), or none. */
	main: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const k = await kitModelOr404(Number(params.id));
		const modelId = int(await request.formData(), 'model');
		if (!modelId) {
			await run(sql`UPDATE kit_models SET main_model_id = NULL WHERE id = ${k.id}`);
			await audit('kit_model_main_model', 'kit_model', k.id, { model: 0 }, locals.staff!.id);
			return { which: 'main', ok: 'No main model now.' };
		}
		const m = await get<{ id: number; name: string }>(sql`SELECT id, name FROM models WHERE id = ${modelId}`);
		if (!m) return fail(400, { which: 'main', message: 'Choose a model from the list.' });
		await run(sql`UPDATE kit_models SET main_model_id = ${m.id} WHERE id = ${k.id}`);
		await audit('kit_model_main_model', 'kit_model', k.id, { model: m.id }, locals.staff!.id);
		return { which: 'main', ok: `${m.name} is the main model. Its kits show its picture and category until one has a main item of its own.` };
	},
	/**
	 * Saves what a kit of this kind should hold. It moves no gear: kits are only compared with it.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	contents: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const k = await kitModelOr404(Number(params.id));
		const f = await request.formData();
		const qtys = f.getAll('qty').map((x) => String(x).trim()), typed = f.getAll('model').map((m, i) => ({ modelId: Number(m), qty: qtys[i] ?? '' }));
		const add = int(f, 'add_model');
		if (add) typed.push({ modelId: add, qty: text(f, 'add_qty', 5) || '1' });
		// An empty box, or 0, takes the line off.
		const lines = typed.filter((l) => l.qty !== '' && l.qty !== '0').map((l) => ({ modelId: l.modelId, qty: Number(l.qty) }));
		// Adding one that is on the list already means more of it.
		const last = lines.at(-1), same = add && last?.modelId === add ? lines.findIndex((l) => l.modelId === add) : -1;
		if (last && same >= 0 && same < lines.length - 1) lines[same].qty += lines.pop()!.qty;
		const r = await setContents(k.id, lines, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'contents', message: r.message });
		return { which: 'contents', ok: !r.changed ? 'Nothing changed.' : lines.length ? 'Saved what each kit should hold. No gear moved.' : 'The list is empty, so kits aren’t compared with it.' };
	},
	/**
	 * Makes the list from what most kits of this kind hold now.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	usual: async ({ params, locals }) => {
		requirePerm(locals, 'catalog');
		const k = await kitModelOr404(Number(params.id));
		const { contents } = await usualContents(k.id);
		if (!contents.length) return fail(400, { which: 'contents', message: 'No kit of this kind has anything in it yet.' });
		const r = await setContents(k.id, contents, locals.staff!.id);
		if (!r.ok) return fail(400, { which: 'contents', message: r.message });
		return { which: 'contents', ok: 'The list is now what most of these kits hold. No gear moved.' };
	},
	/**
	 * Saves the name, with any fields plugins add.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) without `catalog`; error(404) when there is no such thing.
	 */
	save: async ({ request, params, locals }) => {
		requirePerm(locals, 'catalog');
		const k = await kitModelOr404(Number(params.id));
		const f = await request.formData();
		const name = text(f, 'name', 120);
		const values = Object.fromEntries([...f.entries()].map(([key, v]) => [key, String(v)]));
		if (!name) return fail(400, { errors: { name: 'Enter a name.' }, values });
		if (await get(sql`SELECT 1 AS x FROM kit_models WHERE lower(name) = lower(${name}) AND id <> ${k.id}`)) return fail(400, { errors: { name: 'Another kit model has that name.' }, values });
		const bad = await immediate(async () => {
			const r = await saveFields('kit_model', k.id, f, locals.staff!, locals.staff!.id);
			if (Object.keys(r.errors).length) return r.errors;
			if (name !== k.name) {
				await run(sql`UPDATE kit_models SET name = ${name} WHERE id = ${k.id}`);
				await audit('kit_model_renamed', 'kit_model', k.id, {}, locals.staff!.id);
			}
			return null;
		});
		if (bad) return fail(400, { errors: bad, values });
		return { saved: true };
	}
};
