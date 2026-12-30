// What the Items and Models lists show, from what their address asks for (a search, a category, a location, a field of
// your own, an order). One place, because two things read it: the page that draws the list, and "Change all that match",
// which must change exactly the rows the list means and no others.
import { sql, type RawBuilder } from 'kysely';
import { all, type Store } from './db.ts';
import type { RecordKind } from '../plugin-api.ts';
import { readScan } from './item-codes.ts';
import { missingGroup } from './gear-groups.ts';
import { fieldsOn, TABLE } from './record-fields.ts';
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
function orderOf(p: URLSearchParams, orders: Record<string, RawBuilder<unknown>>, usual: RawBuilder<unknown>) {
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
		parts.push(l.field.type === 'yesno' && value === 'no' ? sql`NOT ${has('yes')}` : has(value));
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
		code: sql`i.code`,
		category: sql`(SELECT lower(name) FROM categories WHERE id = m.category_id)`,
		status: sql`CASE WHEN a.id IS NOT NULL THEN 'out' ELSE i.status END`,
		where: sql`coalesce(lower(br.name), (SELECT lower(name) FROM locations WHERE id = i.location_id))`,
		serial: sql`nullif(lower(i.serial), '')`,
		kit: sql`lower(k.name)`,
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
	const orders = { name: sql`lower(name)`, in_service: sql`in_service`, in_kits: sql`in_kits`, out: sql`out`, newest: sql`-id` };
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
