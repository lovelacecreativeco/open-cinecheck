// What the Items and Models lists show, from what their address asks for (a search, a category, a location, a field of
// your own, an order). One place, because two things read it: the page that draws the list, and "Change all that match",
// which must change exactly the rows the list means and no others.
import { sql, type RawBuilder } from 'kysely';
import { all, type Store } from './db.ts';
import type { RecordKind } from '../plugin-api.ts';
import { readScan } from './item-codes.ts';
import { missingGroup } from './gear-groups.ts';
import { fieldsOn, TABLE } from './record-fields.ts';
import { startOf } from '../record-fields.ts';
import type { NarrowChoice } from '../narrow.ts';

/** An address's own words, cut to a sane length. */
const word = (p: URLSearchParams, key: string) => (p.get(key) ?? '').trim().slice(0, 80);
const number = (p: URLSearchParams, key: string) => {
	const v = p.get(key) ?? '';
	return /^\d{1,9}$/.test(v) ? Number(v) : 0;
};
const and = (parts: Array<RawBuilder<unknown> | null>) => {
	const on = parts.filter((x) => x !== null);
	return on.length ? sql`${sql.join(on, sql` AND `)}` : sql`1 = 1`;
};

/**
 * The order asked for: `sort=location`, or `sort=-location` for the other way round. Anything else is the usual order.
 * @param orders What can be sorted by, each with its expression.
 * @param usual What rows with the same value go by, and the order of the list when nothing is asked.
 */
export function orderOf(p: URLSearchParams, orders: Record<string, RawBuilder<unknown>>, usual: RawBuilder<unknown>) {
	const raw = p.get('sort') ?? '', key = raw.replace(/^-/, '');
	const by = Object.hasOwn(orders, key) ? orders[key] : null;
	// Nothing filled in is last either way: the rows with an answer are what somebody sorts for.
	return { sort: by ? raw : '', order: by ? sql`(${by}) IS NULL, ${by} ${raw.startsWith('-') ? sql`DESC` : sql`ASC`}, ${usual}` : usual };
}

/** The fields with a short list of answers (a choice, or yes and no) that a kind of gear has now, as filters. */
async function fieldFilters(kind: RecordKind, p: URLSearchParams, id: RawBuilder<unknown>, s?: Store) {
	const choices: NarrowChoice[] = [], parts: Array<RawBuilder<unknown> | null> = [];
	for (const l of await fieldsOn(kind, s)) {
		const options = l.field.type === 'yesno' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : l.field.type === 'select' ? (l.field.options ?? []) : [];
		if (!options.length) continue;
		const value = options.find((o) => o.value === p.get(l.name))?.value ?? '';
		choices.push({ name: l.name, label: l.label, value, options });
		if (!value) continue;
		const has = (v: string) => sql`EXISTS (SELECT 1 FROM record_fields f JOIN ${sql.table(TABLE[kind])} r ON r.id = f.entity_id AND r.created_at = f.made
			WHERE f.plugin = ${l.plugin} AND f.field = ${l.field.key} AND f.entity = ${kind} AND f.entity_id = ${id} AND f.value = ${v})`;
		// A yes or no that nobody ticked is a no: that is how its page shows it.
		// One that starts on is a yes until somebody takes it off.
		if (l.field.type !== 'yesno') parts.push(has(value));
		else if (startOf(l.field)) parts.push(value === 'no' ? has('0') : sql`NOT ${has('0')}`);
		else parts.push(value === 'no' ? sql`NOT ${has('1')}` : has('1'));
	}
	return { choices, parts };
}
const picked = (rows: Array<{ id: number; name: string }>, id: number) =>
	({ value: rows.some((r) => Number(r.id) === id) ? String(id) : '', options: rows.map((r) => ({ value: String(r.id), label: r.name })) });

/**
 * The Items list an address asks for.
 * @param p The address's parameters: `q`, `status`, `location`, `category`, `kit` (`in` or `loose`), `missing`, a field's own name, and `sort`.
 * @returns The tables to read (`from`), which rows (`where`; `anyStatus` leaves the status out, for the counts), their
 *          order, and what the filter menu offers.
 */
export async function itemsLike(p: URLSearchParams, now: Date, s?: Store) {
	const q = word(p, 'q'), status = p.get('status') ?? '', like = `%${q}%`;
	const [places, categories, missing, own] = [
		await all<{ id: number; name: string }>(sql`SELECT id, name FROM locations ORDER BY lower(name)`, s),
		await all<{ id: number; name: string }>(sql`SELECT id, name FROM categories ORDER BY lower(name)`, s),
		await missingGroup({ searchParams: p }, s),
		await fieldFilters('item', p, sql`i.id`, s)
	];
	const place = number(p, 'location'), category = number(p, 'category');
	const kit = ['in', 'loose'].includes(p.get('kit') ?? '') ? p.get('kit')! : '';
	// The item's own code, whichever of its codes or tags was scanned into the box.
	const code = q ? await readScan(q, s) : '';
	const anyStatus = and([
		q ? sql`(upper(i.code) = upper(${code}) OR lower(i.serial) LIKE lower(${like}) OR lower(m.name) LIKE lower(${like}) OR lower(k.name) LIKE lower(${like}))` : null,
		place ? sql`i.location_id = ${place}` : null,
		category ? sql`m.category_id = ${category}` : null,
		kit ? (kit === 'in' ? sql`i.kit_id IS NOT NULL` : sql`i.kit_id IS NULL`) : null,
		missing ? missing.items(sql`i.id`) : null,
		...own.parts
	]);
	const at = now.toISOString();
	const stands = status === ''
		? null
		: status === 'out' ? sql`a.id IS NOT NULL` : status === 'overdue' ? sql`a.id IS NOT NULL AND b.dropped_at IS NULL AND b.return_at < ${at}` : sql`i.status = ${status} AND a.id IS NULL`;
	const orders = {
		item: sql`lower(m.name)`,
		code: sql`i.code`,
		category: sql`(SELECT lower(name) FROM categories WHERE id = m.category_id)`,
		status: sql`CASE WHEN a.id IS NOT NULL THEN 'out' ELSE i.status END`,
		where: sql`coalesce(lower(br.name), (SELECT lower(name) FROM locations WHERE id = i.location_id))`,
		serial: sql`nullif(lower(i.serial), '')`,
		kit: sql`lower(k.name)`,
		location: sql`(SELECT lower(name) FROM locations WHERE id = i.location_id)`,
		made: sql`i.created_at`,
		due: sql`b.return_at`,
		newest: sql`-i.id`
	};
	return {
		q, status, missing,
		from: sql`FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id
			LEFT JOIN assignments a ON a.item_id = i.id AND a.in_at IS NULL LEFT JOIN bookings b ON b.id = a.booking_id LEFT JOIN borrowers br ON br.id = b.borrower_id`,
		where: and([anyStatus, stands]), anyStatus,
		...orderOf(p, orders, sql`lower(m.name), i.code`),
		narrow: [
			{ name: 'category', label: 'Category', ...picked(categories, category) },
			{ name: 'location', label: 'Location', ...picked(places, place) },
			{ name: 'kit', label: 'Kits', value: kit, options: [{ value: 'in', label: 'In a kit' }, { value: 'loose', label: 'Not in a kit' }] },
			...own.choices
		] as NarrowChoice[]
	};
}

/**
 * The Models list an address asks for. The columns it can sort by are the list's own (`in_service`, `in_kits`, `out`), so
 * its query must select them.
 * @param p The address's parameters: `q`, `category`, `location` (of counted stock), `tracking` (`serial` or `bulk`), `missing`, a field's own name, and `sort`.
 * @returns The same as `itemsLike`, with the categories there are.
 */
export async function modelsLike(p: URLSearchParams, s?: Store) {
	const q = word(p, 'q'), like = `%${q}%`;
	const categories = await all<{ id: number; name: string }>(sql`SELECT id, name FROM categories ORDER BY lower(name)`, s);
	const missing = await missingGroup({ searchParams: p }, s), own = await fieldFilters('model', p, sql`m.id`, s);
	const category = number(p, 'category'), place = number(p, 'location');
	const places = await all<{ id: number; name: string }>(
		sql`SELECT id, name FROM locations l WHERE EXISTS (SELECT 1 FROM models m WHERE m.location_id = l.id) ORDER BY lower(name)`, s
	);
	const tracking = ['serial', 'bulk'].includes(p.get('tracking') ?? '') ? p.get('tracking')! : '';
	const orders = { name: sql`lower(name)`, in_service: sql`in_service`, in_kits: sql`in_kits`, out: sql`out`, category: sql`lower(category)`, tracking: sql`tracking`, total: sql`total`, location: sql`lower(location)`, made: sql`created_at`, newest: sql`-id` };
	return {
		q, missing, categories,
		from: sql`FROM models m LEFT JOIN categories c ON c.id = m.category_id`,
		where: and([
			q ? sql`(lower(m.name) LIKE lower(${like}) OR lower(c.name) LIKE lower(${like}))` : null,
			category ? sql`m.category_id = ${category}` : null,
			place ? sql`m.location_id = ${place}` : null,
			tracking ? sql`m.tracking = ${tracking}` : null,
			missing ? missing.models(sql`m.id`) : null,
			...own.parts
		]),
		...orderOf(p, orders, sql`lower(category) NULLS LAST, lower(name), id`),
		narrow: [
			{ name: 'category', label: 'Category', ...picked(categories, category) },
			{ name: 'tracking', label: 'Kept as', value: tracking, options: [{ value: 'serial', label: 'A label on each piece' }, { value: 'bulk', label: 'Counted' }] },
			...(places.length ? [{ name: 'location', label: 'Counted stock kept at', ...picked(places, place) }] : []),
			...own.choices
		] as NarrowChoice[]
	};
}

/** What a kit's or a kind of kit's category is: its main item's, else its kind's main model's (`kitLooks`). */
const KIT_CATEGORY = sql`coalesce((SELECT m.category_id FROM items mi JOIN models m ON m.id = mi.model_id WHERE mi.id = k.main_item_id AND mi.kit_id = k.id), (SELECT m.category_id FROM models m WHERE m.id = km.main_model_id))`;
const STATUSES = [{ value: 'in_service', label: 'In service' }, { value: 'maintenance', label: 'Maintenance' }, { value: 'retired', label: 'Retired' }, { value: 'lost', label: 'Lost' }];
/**
 * The Kits list an address asks for.
 * @param p The address's parameters: `q`, `kind` (a kit model), `category`, `location`, `status`, `where` (`in` or `out`), and `sort`.
 * @returns The same as `itemsLike`, with the category's expression. Its order may name the list's own columns (how many items, the place, who
 *   has it, the category), so its query must select them.
 */
export async function kitsLike(p: URLSearchParams, s?: Store) {
	const q = word(p, 'q'), like = `%${q}%`;
	const kinds = await all<{ id: number; name: string }>(sql`SELECT id, name FROM kit_models ORDER BY lower(name)`, s);
	const categories = await all<{ id: number; name: string }>(sql`SELECT id, name FROM categories c WHERE EXISTS (SELECT 1 FROM kits k JOIN kit_models km ON km.id = k.kit_model_id WHERE ${KIT_CATEGORY} = c.id) ORDER BY lower(name)`, s);
	const places = await all<{ id: number; name: string }>(sql`SELECT id, name FROM locations l WHERE EXISTS (SELECT 1 FROM items i WHERE i.location_id = l.id AND i.kit_id IS NOT NULL) ORDER BY lower(name)`, s);
	const kind = number(p, 'kind'), category = number(p, 'category'), place = number(p, 'location'), code = q ? await readScan(q, s) : '';
	const status = STATUSES.find((x) => x.value === p.get('status'))?.value ?? '', where = ['in', 'out'].includes(p.get('where') ?? '') ? p.get('where')! : '';
	const out = sql`EXISTS (SELECT 1 FROM assignments a WHERE a.kit_id = k.id AND a.in_at IS NULL)`;
	const orders = {
		name: sql`lower(name)`, code: sql`code`, kind: sql`lower(kit_model)`, category: sql`lower(category)`, items: sql`items`, status: sql`status`, place: sql`lower(place)`, where: sql`lower(out_to)`, made: sql`created_at`
	};
	return {
		q, category: KIT_CATEGORY,
		from: sql`FROM kits k JOIN kit_models km ON km.id = k.kit_model_id`,
		where: and([
			q ? sql`(upper(k.code) = upper(${code}) OR lower(k.name) LIKE lower(${like}) OR lower(km.name) LIKE lower(${like}))` : null,
			kind ? sql`k.kit_model_id = ${kind}` : null, category ? sql`${KIT_CATEGORY} = ${category}` : null, status ? sql`k.status = ${status}` : null,
			place ? sql`EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id AND i.location_id = ${place} AND i.status NOT IN ('retired', 'lost'))` : null,
			where ? (where === 'out' ? out : sql`NOT ${out}`) : null
		]),
		...orderOf(p, orders, sql`lower(kit_model), lower(name), id`),
		narrow: [
			{ name: 'kind', label: 'Kind', ...picked(kinds, kind) }, { name: 'category', label: 'Category', ...picked(categories, category) }, { name: 'status', label: 'Status', value: status, options: STATUSES },
			{ name: 'location', label: 'Kept at', ...picked(places, place) }, { name: 'where', label: 'Where', value: where, options: [{ value: 'in', label: 'In' }, { value: 'out', label: 'Out' }] }
		].filter((c) => c.options.length) as NarrowChoice[]
	};
}

/**
 * The Kit models list an address asks for. Its columns (`category`, `kits`, `in_service`, `booked`) are ones its query must select.
 * @param p The address's parameters: `q`, `category`, a field's own name, and `sort`.
 * @returns The same as `itemsLike`.
 */
export async function kitModelsLike(p: URLSearchParams, s?: Store) {
	const q = word(p, 'q'), like = `%${q}%`, category = number(p, 'category'), own = await fieldFilters('kit_model', p, sql`km.id`, s);
	const categories = await all<{ id: number; name: string }>(sql`SELECT id, name FROM categories c WHERE EXISTS (SELECT 1 FROM kit_models km JOIN models m ON m.id = km.main_model_id WHERE m.category_id = c.id) ORDER BY lower(name)`, s);
	const orders = { name: sql`lower(name)`, category: sql`lower(category)`, kits: sql`kits`, in_service: sql`in_service`, booked: sql`booked`, made: sql`created_at` };
	return {
		q,
		from: sql`FROM kit_models km LEFT JOIN models m ON m.id = km.main_model_id LEFT JOIN categories c ON c.id = m.category_id`,
		where: and([q ? sql`lower(km.name) LIKE lower(${like})` : null, category ? sql`m.category_id = ${category}` : null, ...own.parts]),
		...orderOf(p, orders, sql`lower(name), id`),
		narrow: [...(categories.length ? [{ name: 'category', label: 'Category', ...picked(categories, category) }] : []), ...own.choices] as NarrowChoice[]
	};
}

/**
 * The list of people an address asks for. A student ID is never looked for: an address is kept in a browser's history.
 * @param p The address's parameters: `q`, `group`, `gear` (`out` or `none`), a field's own name, and `sort`.
 * @param group What a class or group is called here.
 * @returns The same as `itemsLike`. Its list must select `out`.
 */
export async function peopleLike(p: URLSearchParams, group: string, s?: Store) {
	const q = word(p, 'q'), like = `%${q}%`, own = await fieldFilters('borrower', p, sql`br.id`, s);
	const groups = (await all<{ g: string }>(sql`SELECT DISTINCT group_name AS g FROM borrowers WHERE group_name <> '' AND forgotten_at IS NULL ORDER BY 1 LIMIT 500`, s)).map((r) => r.g);
	const one = groups.includes(p.get('group') ?? '') ? p.get('group')! : '', gear = ['out', 'none'].includes(p.get('gear') ?? '') ? p.get('gear')! : '';
	const orders = { name: sql`lower(name)`, group: sql`nullif(lower(group_name), '')`, email: sql`nullif(lower(email), '')`, phone: sql`nullif(phone, '')`, out: sql`out`, made: sql`created_at` };
	return {
		q, groups, out: PERSON_OUT,
		from: sql`FROM borrowers br`,
		where: and([
			sql`br.forgotten_at IS NULL`, q ? sql`(lower(br.name) LIKE lower(${like}) OR lower(br.group_name) LIKE lower(${like}) OR lower(br.email) LIKE lower(${like}))` : null,
			one ? sql`br.group_name = ${one}` : null, gear ? (gear === 'out' ? sql`${PERSON_OUT} > 0` : sql`${PERSON_OUT} <= 0`) : null, ...own.parts
		]),
		...orderOf(p, orders, sql`lower(name), id`),
		narrow: [
			...(groups.length ? [{ name: 'group', label: group, value: one, options: groups.map((g) => ({ value: g, label: g })) }] : []),
			{ name: 'gear', label: 'Gear', value: gear, options: [{ value: 'out', label: 'Has some out' }, { value: 'none', label: 'Has none out' }] }, ...own.choices
		] as NarrowChoice[]
	};
}
/** How many things somebody has out. */
const PERSON_OUT = sql`((SELECT count(*) FROM assignments a JOIN bookings b ON b.id = a.booking_id WHERE b.borrower_id = br.id AND a.in_at IS NULL)
	+ (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm JOIN bookings b ON b.id = bm.booking_id WHERE b.borrower_id = br.id))`;

/** The most that "all that match" changes in one press: more is a job for a spreadsheet, which can be looked over first. */
export const ALL_MAX = 500;
/**
 * The rows a "change them" form means: the ones ticked, or, when the list's own address came with it (`matching`), every
 * row that list holds, whether it was drawn or not.
 * @param ticked The ticked ones, read already.
 * @returns The ids, or what to say when there are too many of them.
 */
export async function meantIds(kind: 'item' | 'model', f: FormData, ticked: number[], now = new Date(), s?: Store): Promise<{ ids: number[] } | { problem: string }> {
	if (!f.has('matching')) return { ids: ticked };
	const p = new URLSearchParams(String(f.get('matching')).slice(0, 2000));
	const l = kind === 'item' ? await itemsLike(p, now, s) : await modelsLike(p, s);
	const rows = await all<{ id: number }>(sql`SELECT ${kind === 'item' ? sql`i.id` : sql`m.id`} AS id ${l.from} WHERE ${l.where} ORDER BY 1 LIMIT ${ALL_MAX + 1}`, s);
	if (rows.length > ALL_MAX) return { problem: `More than ${ALL_MAX} match. Narrow the list first, or change them in a spreadsheet.` };
	return { ids: rows.map((r) => Number(r.id)) };
}
