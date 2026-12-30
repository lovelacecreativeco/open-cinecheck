// Adding gear and changing what a model or a kit is called: the same rules for the staff pages, the API and a workflow.
import type { Saved as GearSaved } from '../types/answers.ts';
import { sql } from 'kysely';
import { kitModelName } from '../csv';
import { sayTerms } from '../terms';
import { newCode } from './codes';
import { takeBlanks } from './label-blanks';
import { addItems, categoryId, kitModelId, modelId, serialProblem } from './catalog';
import { outOfServiceProblem } from './custody';
import { audit, get, immediate, nowIso, run, type Store } from './db';
import { queueLabels } from './label-queue';
import { locationId, locationProblem } from './locations';
import { readSettings } from './settings';
export type { GearSaved };

/** What it made or changed, or what is wrong with which box. */
const wrong = (field: string, message: string) => ({ ok: false as const, field, message });

/** The most items made in one go, and the most a counted model starts with. */
export const MAKE_MAX = { serial: 200, bulk: 100_000 } as const;

/**
 * Add a model, and the pieces of it.
 * @param x Its name, its category by name (made when it is new), how it is tracked and how many there are.
 * @returns The new model's id.
 */
export async function makeModel(x: { name: string; category?: string; tracking?: 'serial' | 'bulk'; count?: number }, staffId: number | null, s?: Store): Promise<GearSaved> {
	const name = x.name.trim().slice(0, 120), count = x.count ?? 0, tracking = x.tracking ?? 'serial', max = MAKE_MAX[tracking];
	if (!Number.isInteger(count) || count < 0 || count > max) return wrong('count', `Enter a number from 0 to ${max.toLocaleString('en-US')}.`);
	return await immediate(async () => {
		const taken = await modelNameProblem(name, null, s);
		if (taken) return wrong('name', taken);
		const id = await modelId(name, (x.category ?? '').trim().slice(0, 60), s);
		if (tracking === 'bulk') await run(sql`UPDATE models SET tracking = 'bulk', on_hand = ${count}, code = ${await newCode(s)} WHERE id = ${id}`, s);
		else if (count) await addItems(id, count, [], null, s);
		await audit('model_created', 'model', id, { items: count }, staffId, s);
		return { ok: true as const, id };
	}, s);
}

/** Why a model can't be called this, or null. `id` is the model that has the name already, when there is one. */
export async function modelNameProblem(name: string, id: number | null = null, s?: Store): Promise<string | null> {
	if (!name) return id ? 'Enter a name.' : 'Enter a name, like “Camcorder”.';
	const other = await get(sql`SELECT 1 AS x FROM models WHERE lower(name) = lower(${name}) AND id <> ${id ?? 0}`, s);
	return !other ? null : id ? 'Another model has that name.' : 'A model with that name already exists.';
}

/**
 * Change a model's name, category, description or place; what is left out stays.
 * @param id The model.
 * @param x What changes. An empty category or location leaves it with none. Only counted stock has a location of its own: a
 *  labeled piece says where it is itself.
 * @returns The model's id.
 */
export async function changeModel(
	id: number, x: { name?: string; category?: string; description?: string; location?: string }, staffId: number | null, s?: Store
): Promise<GearSaved> {
	const name = x.name?.trim().slice(0, 120);
	return await immediate(async () => {
		const taken = name === undefined ? null : await modelNameProblem(name, id, s);
		if (taken) return wrong('name', taken);
		const read = () => get<{ name: string; category: number | null; description: string; location: number | null; tracking: string }>(
			sql`SELECT name, category_id AS category, description, location_id AS location, tracking FROM models WHERE id = ${id}`, s
		);
		const was = await read(), place = x.location?.trim();
		if (place) {
			const why = was?.tracking === 'bulk' ? locationProblem(place) : 'Its pieces are labeled, so each has a location of its own. Set it on them.';
			if (why) return wrong('location', why);
		}
		if (name) await run(sql`UPDATE models SET name = ${name} WHERE id = ${id}`, s);
		if (x.category !== undefined) await run(sql`UPDATE models SET category_id = ${await categoryId(x.category.trim().slice(0, 60), s)} WHERE id = ${id}`, s);
		if (x.description !== undefined) await run(sql`UPDATE models SET description = ${x.description} WHERE id = ${id}`, s);
		if (place !== undefined) await run(sql`UPDATE models SET location_id = ${await locationId(place, staffId, s)} WHERE id = ${id}`, s);
		// A save that changes nothing isn't a change: it would start whatever waits for one.
		const is = await read(), fields = (['name', 'category', 'description', 'location'] as const).filter((k) => was?.[k] !== is?.[k]);
		if (fields.length) await audit('model_saved', 'model', id, { fields: fields.join(',') }, staffId, s);
		return { ok: true as const, id };
	}, s);
}

/**
 * Add pieces to a model whose items each have a label. Their labels go on the print list.
 * @param id The model.
 * @param x How many, or a serial number for each; and which of the model's options they are. `codes` are blank labels that are
 *  on them already, one for each.
 * @returns The ids of the new items.
 */
export async function addPieces(
	id: number, x: { count?: number; serials?: string[]; optionId?: number | null; codes?: string[] }, staffId: number | null, s?: Store
): Promise<{ ok: true; ids: number[] } | { ok: false; field: string; message: string }> {
	const serials = (x.serials ?? []).map((v) => v.trim().slice(0, 80)).filter(Boolean), codes = x.codes ?? [], count = serials.length || codes.length || (x.count ?? 0), option = x.optionId ?? null;
	if (!Number.isInteger(count) || count < 1 || count > MAKE_MAX.serial) return wrong('count', 'Enter a number from 1 to 200, or a serial number per line.');
	return await immediate(async () => {
		if (option !== null && !(await get(sql`SELECT 1 AS x FROM model_options WHERE id = ${option} AND model_id = ${id}`, s))) return wrong('option', 'Choose one of this model’s options.');
		if ((await get<{ t: string }>(sql`SELECT tracking AS t FROM models WHERE id = ${id}`, s))?.t === 'bulk') return wrong('count', 'This model is counted: set how many are on hand instead.');
		const twice = await serialProblem(id, serials, null, s);
		if (twice) return wrong('serials', twice);
		if (codes.length && codes.length !== count) return wrong('codes', `${count} ${count === 1 ? 'serial number' : 'serial numbers'} and ${codes.length} ${codes.length === 1 ? 'label' : 'labels'}: scan one label for each, in the same order.`);
		const off = await takeBlanks(codes, s);
		if (off) return wrong('codes', off);
		const ids = await addItems(id, count, serials, null, s, option, codes);
		await audit('items_added', 'model', id, { items: count }, staffId, s);
		return { ok: true as const, ids };
	}, s);
}

/**
 * Make an empty kit. Its label goes on the print list.
 * @param x Its name, and what kind of kit it is (worked out from the name when left out: “Camera kit 3” is a Camera kit); `code` is the blank
 *  label that is on it already.
 * @returns The new kit's id.
 */
export async function makeKit(x: { name: string; kind?: string; code?: string }, staffId: number | null, s?: Store): Promise<GearSaved> {
	const name = x.name.trim().slice(0, 80);
	if (!name) return wrong('name', 'Enter a name, like “Camera kit 3”.');
	return await immediate(async () => {
		if (await get(sql`SELECT 1 AS x FROM kits WHERE lower(name) = lower(${name})`, s)) return wrong('name', 'A kit with that name already exists.');
		const off = x.code ? await takeBlanks([x.code], s) : null;
		if (off) return wrong('code', off);
		const kind = await kitModelId((x.kind ?? '').trim().slice(0, 80) || kitModelName(name), s);
		const id = (await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${kind}, ${x.code || await newCode(s)}, ${name}, ${nowIso()})`, s)).lastInsertRowid;
		if (!x.code) await queueLabels({ kits: [id], why: 'new' }, staffId, s);
		await audit('kit_created', 'kit', id, {}, staffId, s);
		return { ok: true as const, id };
	}, s);
}

/**
 * Change a kit's name, its status or where it is kept; what is left out stays.
 * @param id The kit.
 * @param x What changes. One that is out, or that a booking needs, can't be taken out of service. A kit is where its pieces
 *  are, so its location is put on every piece in it; empty leaves them with none.
 * @returns The kit's id.
 */
export async function changeKit(
	id: number, x: { name?: string; status?: 'in_service' | 'maintenance' | 'retired' | 'lost'; location?: string }, staffId: number | null, s?: Store
): Promise<GearSaved> {
	const name = x.name?.trim().slice(0, 80);
	if (name === '') return wrong('name', 'Enter a name for the kit.');
	const place = x.location?.trim(), noPlace = place ? locationProblem(place) : null;
	if (noPlace) return wrong('location', noPlace);
	return await immediate(async () => {
		const problem = x.status ? await outOfServiceProblem({ kitId: id }, x.status, s) : null;
		if (problem) return wrong('status', sayTerms(problem, (await readSettings(s)).terms));
		const pieces = sql`kit_id = ${id} AND status NOT IN ('retired', 'lost')`;
		if (place && !(await get(sql`SELECT 1 AS x FROM items WHERE ${pieces}`, s))) return wrong('location', 'Nothing is in this kit yet. A kit is kept where its items are.');
		if (name) {
			await run(sql`UPDATE kits SET name = ${name} WHERE id = ${id}`, s);
			await audit('kit_renamed', 'kit', id, {}, staffId, s);
		}
		if (x.status) {
			await run(sql`UPDATE kits SET status = ${x.status} WHERE id = ${id}`, s);
			await audit('kit_status', 'kit', id, { status: x.status }, staffId, s);
		}
		if (place !== undefined) {
			const to = await locationId(place, staffId, s);
			const { changes } = await run(sql`UPDATE items SET location_id = ${to} WHERE ${pieces} AND coalesce(location_id, 0) <> ${to ?? 0}`, s);
			if (changes) await audit('kit_location', 'kit', id, { location: place, items: changes }, staffId, s);
		}
		return { ok: true as const, id };
	}, s);
}
