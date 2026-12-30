// Which group a piece of gear is listed under on lists, invoices and agreements (Settings → Documents, "Group gear
// by"): its category, where it is kept, or a field the program added itself (Department). One answer for every list,
// so plugins ask it (`core.gearGroups`) and never look into categories, locations or custom fields for it.
import { sql, type RawBuilder } from 'kysely';
import { LAST, OTHER, type GearGroup } from '../gear-order.ts';
import { all, type Store } from './db.ts';
import { CUSTOM, customFields } from './custom-fields.ts';
import { formName } from '../record-fields.ts';
import { valuesOf } from './record-fields.ts';
import { setSetting } from './settings.ts';

/** A piece of gear to find the group of: a model or a kit model as booked, or an item or a kit as handed over. */
export interface GearThing { modelId?: number | null; kitModelId?: number | null; itemId?: number | null; kitId?: number | null }
/** One way to group, for the menu. */
export interface GroupChoice { value: string; label: string; hint?: string }

const NONE = 'none', CATEGORY = 'category', LOCATION = 'location', FIELD = 'field:';
const NOTHING: GearGroup = { name: '', sort: 0 };

/** The ways to group: nothing, the category, the location, and each text or list field added to gear. A field of the
 *  same name on models, items and kit models is one choice. */
export async function groupChoices(s?: Store): Promise<GroupChoice[]> {
	const own = new Map<string, string>();
	for (const f of await customFields(undefined, s)) if (f.entity !== 'borrower' && (f.type === 'select' || f.type === 'text') && !own.has(f.key)) own.set(f.key, f.label);
	return [
		{ value: NONE, label: 'Nothing (one list, A to Z)' },
		{ value: CATEGORY, label: 'Category' },
		{ value: LOCATION, label: 'Location' },
		...[...own].map(([key, label]) => ({ value: `${FIELD}${key}`, label }))
	];
}

/** What gear is grouped by now. A field that was removed since counts as the category. */
export async function groupBy(s?: Store): Promise<GroupChoice> {
	const v = (await all<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'gear_group'`, s))[0]?.value ?? CATEGORY;
	const choices = await groupChoices(s);
	return choices.find((c) => c.value === v) ?? choices.find((c) => c.value === CATEGORY)!;
}

/** Saves the way to group.
 * @returns false when it isn't one of the choices. */
export async function setGroupBy(value: string, s?: Store): Promise<boolean> {
	if (!(await groupChoices(s)).some((c) => c.value === value)) return false;
	await setSetting('gear_group', value, s);
	return true;
}

/**
 * How many items say nothing in what gear is grouped by: they are listed last, under "No department".
 * @returns The items without it and all of them, with the name of what is missing and the list to fill it in on; null when gear isn't grouped.
 */
export async function groupGaps(s?: Store): Promise<{ label: string; without: number; of: number; on: 'models' | 'items' } | null> {
	const g = await ungrouped(s);
	return g && { label: g.label, without: g.items.length, of: g.of, on: g.on };
}

/**
 * The items that say nothing in what gear is grouped by, and their models: what `?missing=group` shows on the lists.
 * @returns Which they are, the name of what is missing, and where it is filled in; null when gear isn't grouped.
 */
export async function ungrouped(s?: Store): Promise<{ label: string; items: number[]; models: number[]; of: number; on: 'models' | 'items' } | null> {
	const { value: by, label } = await groupBy(s);
	if (by === NONE) return null;
	const items = await all<{ id: number; model_id: number }>(sql`SELECT id, model_id FROM items WHERE status NOT IN ('retired', 'lost') ORDER BY id`, s);
	const groups = await gearGroups(items.map((i) => ({ itemId: Number(i.id) })), s);
	const bare = items.filter((_, i) => groups[i].name === nothingIn(label));
	// A field of the program's own is filled in on models when models have it: once for every item of the model.
	const onModels = by === CATEGORY || (by !== LOCATION && (await customFields('model', s)).some((f) => f.key === by.slice(FIELD.length)));
	return { label, items: bare.map((i) => Number(i.id)), models: [...new Set(bare.map((i) => Number(i.model_id)))], of: items.length, on: onModels ? 'models' : 'items' };
}

/** The most that are asked for in one list: the rest show once these are filled in. */
const MISSING_MAX = 5000;
/**
 * `?missing=group` on the items and the models list: what to keep, as a condition on an id.
 * @param url The page's address.
 * @returns The name of what is missing and the two conditions; null when the list isn't asked for it, or gear isn't grouped.
 */
export async function missingGroup(url: Pick<URL, 'searchParams'>, s?: Store) {
	const g = url.searchParams.get('missing') === 'group' ? await ungrouped(s) : null;
	const of = (list: number[]) => (id: RawBuilder<unknown>) => (list.length ? sql`${id} IN (${sql.join(list.slice(0, MISSING_MAX))})` : sql`1 = 0`);
	return g && { label: g.label, items: of(g.items), models: of(g.models) };
}

/** Whether invoices, quotes and contracts are grouped too. Yes until somebody says no. */
export const groupsInvoices = async (s?: Store): Promise<boolean> => (await all<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'gear_group_invoices'`, s))[0]?.value !== 'no';
/** Saves that. */
export const setGroupsInvoices = (yes: boolean, s?: Store) => setSetting('gear_group_invoices', yes ? 'yes' : 'no', s);

/** Said by what is missing, on every paper alike: "No location", "No department". */
const nothingIn = (label: string) => `No ${/^\p{Lu}\p{Ll}/u.test(label) ? label[0].toLowerCase() + label.slice(1) : label}`;
const ids = (list: Array<number | null | undefined>) => [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
/** Rows for many ids, asked for a few hundred at a time. */
async function many<T>(list: number[], ask: (part: number[]) => Promise<T[]>): Promise<T[]> {
	const out: T[] = [];
	for (let i = 0; i < list.length; i += 500) out.push(...(await ask(list.slice(i, i + 500))));
	return out;
}
/** The value most of them have; of a tie, the one that comes first: in a kit the piece put in first, which is most often
 *  what the kit is for. Nothing counts only when nobody has a value. */
function mostOf(values: string[]): string {
	const n = new Map<string, number>();
	for (const v of values) if (v) n.set(v, (n.get(v) ?? 0) + 1);
	return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/**
 * The group of each piece of gear, in the order asked. A kit goes by its own field, else by its main item, else by
 * what most of its pieces are (as many of two things: the one put in first); a model that is grouped by something its items have, by what most of its items say.
 * @param things The gear.
 * @param on What it is for: a paper with prices on it may be left ungrouped.
 * @returns One group each: an empty name when gear isn't grouped, “No location” (or whatever it is grouped by) for gear with nothing in the field, “Other” on an invoice.
 */
export async function gearGroups(things: GearThing[], s?: Store, on: 'list' | 'invoice' = 'list'): Promise<GearGroup[]> {
	const { value: by, label } = await groupBy(s);
	if (by === NONE || !things.length || (on === 'invoice' && !(await groupsInvoices(s)))) return things.map(() => NOTHING);

	const kits = await many(ids(things.map((t) => t.kitId)), (p) =>
		all<{ id: number; kit_model_id: number; main_item_id: number | null }>(sql`SELECT id, kit_model_id, main_item_id FROM kits WHERE id IN (${sql.join(p)})`, s)
	);
	const kitAt = new Map(kits.map((k) => [Number(k.id), k]));
	// A kit booked and not chosen yet is judged by the kits there are of its kind.
	const kindIds = ids([...things.map((t) => t.kitModelId), ...kits.map((k) => k.kit_model_id)]);
	const kinds = new Map((await many(
		kindIds,
		(p) => all<{ id: number; main_model_id: number | null }>(sql`SELECT id, main_model_id FROM kit_models WHERE id IN (${sql.join(p)})`, s)
	)).map((k) => [Number(k.id), k]));
	const inKits = await many(kindIds, (p) =>
		all<{ id: number; model_id: number; kit_id: number; kit_model_id: number }>(
			sql`SELECT i.id, i.model_id, i.kit_id, k.kit_model_id FROM items i JOIN kits k ON k.id = i.kit_id WHERE k.kit_model_id IN (${sql.join(p)}) AND i.status <> 'retired' ORDER BY i.id`,
			s
		)
	);
	const loose = await many(
		ids([...things.map((t) => t.itemId), ...kits.map((k) => k.main_item_id)]),
		(p) => all<{ id: number; model_id: number }>(sql`SELECT id, model_id FROM items WHERE id IN (${sql.join(p)})`, s)
	);
	const modelOf = new Map([...inKits, ...loose].map((i) => [Number(i.id), Number(i.model_id)]));
	const modelIds = ids([...things.map((t) => t.modelId), ...modelOf.values(), ...[...kinds.values()].map((k) => k.main_model_id)]);

	// What each model, item and kit model says, and the order of the groups.
	const model = new Map<number, string>(), item = new Map<number, string>(), kind = new Map<number, string>();
	const place = new Map<string, number>();
	if (by === CATEGORY) {
		for (const r of await many(
			modelIds,
			(p) => all<{ id: number; name: string }>(sql`SELECT m.id, c.name FROM models m JOIN categories c ON c.id = m.category_id WHERE m.id IN (${sql.join(p)})`, s)
		)) model.set(Number(r.id), r.name);
	} else {
		// Kept on items: a model booked and not chosen yet is judged by its items.
		const about = await many(modelIds, (p) => all<{ id: number; model_id: number }>(sql`SELECT id, model_id FROM items WHERE model_id IN (${sql.join(p)}) AND status <> 'retired' ORDER BY id`, s));
		for (const i of about) modelOf.set(Number(i.id), Number(i.model_id));
		const itemIds = [...modelOf.keys()];
		if (by === LOCATION) {
			for (const r of await many(
				itemIds,
				(p) => all<{ id: number; name: string }>(sql`SELECT i.id, l.name FROM items i JOIN locations l ON l.id = i.location_id WHERE i.id IN (${sql.join(p)})`, s)
			)) item.set(Number(r.id), r.name);
			// Counted stock has no items: its model says where it is.
			for (const r of await many(
				modelIds,
				(p) => all<{ id: number; name: string }>(sql`SELECT m.id, l.name FROM models m JOIN locations l ON l.id = m.location_id WHERE m.tracking = 'bulk' AND m.id IN (${sql.join(p)})`, s)
			)) model.set(Number(r.id), r.name);
			(await all<{ name: string }>(sql`SELECT name FROM locations ORDER BY sort, lower(name)`, s)).forEach((l, n) => place.set(l.name, n));
		} else {
			const key = by.slice(FIELD.length), name = formName(CUSTOM, key);
			for (const f of await customFields(undefined, s)) {
				if (f.key !== key) continue;
				f.options.forEach((o) => place.set(o.label, place.get(o.label) ?? place.size));
				const said = (v: string | undefined) => (f.type === 'select' ? (f.options.find((o) => o.value === v)?.label ?? v ?? '') : (v ?? '')).trim();
				const [to, want] = f.entity === 'model' ? [model, modelIds] : f.entity === 'item' ? [item, itemIds] : f.entity === 'kit_model' ? [kind, kindIds] : [null, []];
				if (to) for (const [id, v] of await valuesOf(f.entity, want as number[], s)) if (said(v[name])) to.set(Number(id), said(v[name]));
			}
		}
		const of = new Map<number, string[]>();
		for (const [id, m] of modelOf) if (item.has(id)) of.set(m, [...(of.get(m) ?? []), item.get(id)!]);
		for (const [m, said] of of) if (!model.has(m)) model.set(m, mostOf(said));
	}

	const ofItem = (id: number | null | undefined) => (id ? (item.get(Number(id)) ?? model.get(modelOf.get(Number(id)) ?? 0) ?? '') : '');
	const ofKind = (id: number, kitId?: number) => {
		const own = kind.get(id);
		if (own) return own;
		const k = kitId ? kitAt.get(kitId) : undefined;
		const inside = inKits.filter((i) => (kitId ? Number(i.kit_id) === kitId : Number(i.kit_model_id) === id)).map((i) => ofItem(i.id));
		// Where a kit is kept is where its pieces are; what it is, its main item says.
		if (by === LOCATION) return ofItem(k?.main_item_id) || mostOf(inside);
		return ofItem(k?.main_item_id) || (model.get(Number(kinds.get(id)?.main_model_id ?? 0)) ?? '') || mostOf(inside);
	};
	// "camera" and "Camera" typed on two models are one group; a group called Other is the one after the rest.
	const spelled = new Map<string, string>();
	// A customer reads "Other" on what they pay for; the staff's lists say what is missing.
	const nothing = on === 'invoice' ? OTHER : nothingIn(label);
	return things.map((t) => {
		const kit = t.kitId ? kitAt.get(Number(t.kitId)) : undefined;
		const said = kit ? ofKind(Number(kit.kit_model_id), Number(t.kitId)) : t.kitModelId ? ofKind(Number(t.kitModelId)) : t.itemId ? ofItem(t.itemId) : (model.get(Number(t.modelId ?? 0)) ?? '');
		if (!said) return { name: nothing, sort: LAST };
		if (said.toLowerCase() === OTHER.toLowerCase()) return { name: OTHER, sort: LAST };
		const name = spelled.get(said.toLowerCase()) ?? said;
		spelled.set(said.toLowerCase(), name);
		return { name, sort: place.get(name) ?? place.size };
	});
}
