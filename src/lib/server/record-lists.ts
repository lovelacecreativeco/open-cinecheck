// The lists of what a program keeps: models, items, kits, kinds of kit, and people. Each answers an address (a search,
// filters, an order) with columns and rows, as the lists of bookings do (booking-lists.ts), so every list on screen sorts
// by each of its columns and shows the ones this device chose. A field (a plugin's, or the program's own) is a column here
// without anybody asking: one that says `column` shows, and the rest wait under Columns.
import { sql, type RawBuilder } from 'kysely';
import { all, get, type Store } from './db.ts';
import { dayYearText } from '../format.ts';
import { dueShort, isLate, shownStatus } from '../item-where.ts';
import { columnsOn, LAST, sortRows, type ListCell, type ListColumn, type ListRow } from '../list.ts';
import { lastFirst } from '../names.ts';
import type { RecordKind } from '../plugin-api.ts';
import { shownText, startOf } from '../record-fields.ts';
import type { ListAnswer, Looker } from './booking-lists.ts';
import { itemsLike, kitModelsLike, kitsLike, modelsLike, peopleLike } from './gear-narrow.ts';
import { checkKits } from './kit-contents.ts';
import { kitPlaces } from './locations.ts';
import { kitLooks, kitModelLooks, modelPictures } from './pictures.ts';
import { CORE } from './core-fields.ts';
import { CUSTOM } from './custom-fields.ts';
import { fieldsOn, TABLE, valuesOf, type LiveField } from './record-fields.ts';

/** How many rows to read, once it is known how many there are. */
type Size = (total: number) => number;
type Chosen = Record<string, boolean>;

/** The fields of a kind of record, as columns of its list. */
async function fieldColumns(kind: RecordKind, who: Looker, s?: Store) {
	const fields = (await fieldsOn(kind, s, who)).filter((l) => !l.field.long);
	const columns = fields.map((l): ListColumn => ({
		key: l.name, label: l.label, sort: true, kind: l.field.type === 'money' ? 'money' : l.field.type === 'number' ? 'number' : 'text',
		...(l.field.column ? {} : { off: true }), ...(l.plugin === CORE || l.plugin === CUSTOM ? {} : { from: l.pluginName })
	}));
	return { fields, columns };
}

/** What a list is sorted by when its heading is a field's: figures by size, a choice by its words. */
function fieldOrder(kind: RecordKind, fields: LiveField[], want: string, id = sql`listed.id`): RawBuilder<unknown> | null {
	const l = fields.find((f) => f.name === want.replace(/^-/, ''));
	if (!l) return null;
	const value = l.field.type === 'money' || l.field.type === 'number'
		? sql`CAST(f.value AS DOUBLE PRECISION)`
		: l.field.type === 'select' && l.field.options?.length
			? sql`CASE f.value ${sql.join(l.field.options.map((o) => sql`WHEN ${o.value} THEN ${o.label.toLowerCase()}`), sql` `)} ELSE lower(f.value) END`
			: sql`lower(f.value)`;
	const kept = sql`(SELECT ${value} FROM record_fields f JOIN ${sql.table(TABLE[kind])} r ON r.id = f.entity_id AND r.created_at = f.made
		WHERE f.plugin = ${l.plugin} AND f.field = ${l.field.key} AND f.entity = ${kind} AND f.entity_id = ${id} AND f.value <> '')`, start = startOf(l.field);
	const by = start ? sql`coalesce(${kept}, ${start})` : kept;
	return sql`${by} IS NULL, ${by} ${want.startsWith('-') ? sql`DESC` : sql`ASC`}`;
}

/** What to put in the columns that are fields, by record. */
async function fieldCells(kind: RecordKind, fields: LiveField[], on: ListColumn[], ids: number[], s?: Store): Promise<(id: number) => Record<string, ListCell>> {
	const shown = fields.filter((l) => on.some((c) => c.key === l.name));
	const vals = shown.length ? await valuesOf(kind, ids, s) : new Map<number, Record<string, string>>();
	return (id) => Object.fromEntries(shown.flatMap((l) => {
		const text = shownText(l.field, vals.get(id)?.[l.name], l.sign ?? l.unit);
		return text ? [[l.name, { text }]] : [];
	}));
}

const category = (name: string | null | undefined): ListCell | undefined => (name ? { tags: [name] } : undefined);
const words = (text: string | null | undefined): ListCell | undefined => (text ? { text } : undefined);
const day = (iso: string): ListCell => ({ text: dayYearText(iso), csv: iso.slice(0, 10) });
const count = (n: unknown): ListCell => ({ text: Number(n).toLocaleString('en-US'), csv: String(Number(n)) });
const counted = async (from: RawBuilder<unknown>, where: RawBuilder<unknown>, s?: Store) => Number((await get<{ n: number }>(sql`SELECT count(*) AS n ${from} WHERE ${where}`, s))!.n);

/**
 * The models an address asks for (`modelsLike` has its parameters).
 * @param p The address's parameters.
 * @param who Whoever is looking: a field only some may see is a column for them alone.
 * @param cols What this device chose, from `readColumns`.
 * @param size How many rows to read, once it is known how many there are.
 * @returns The rows with a cell for each column, and how many match.
 */
export async function modelList(p: URLSearchParams, who: Looker, cols: Chosen, size: Size, s?: Store): Promise<ListAnswer & { missing: string | null }> {
	const l = await modelsLike(p, s), f = await fieldColumns('model', who, s), want = p.get('sort') ?? '', by = fieldOrder('model', f.fields, want);
	const columns: ListColumn[] = [
		{ key: 'name', label: 'Model', sort: true, always: true, phone: 'lead' }, { key: 'category', label: 'Category', sort: true, kind: 'category' },
		...f.columns.map((c) => ({ ...c, phone: 'hide' as const })),
		{ key: 'in_service', label: 'In service', sort: true, kind: 'number' }, { key: 'in_kits', label: 'In kits', sort: true, kind: 'number', phone: 'hide' }, { key: 'out', label: 'Out now', sort: true, kind: 'number' },
		{ key: 'total', label: 'Labeled pieces', sort: true, kind: 'number', off: true }, { key: 'tracking', label: 'Kept as', sort: true, off: true },
		{ key: 'location', label: 'Counted stock kept at', sort: true, off: true }, { key: 'made', label: 'Added', sort: true, off: true }
	];
	const total = await counted(l.from, l.where, s);
	const rows = await all<{ id: number; name: string; category: string | null; total: number; in_service: number; in_kits: number; out: number; tracking: string; option_label: string; location: string | null; created_at: string }>(
		sql`SELECT * FROM (SELECT m.id, m.name, c.name AS category, m.created_at, (SELECT x.name FROM locations x WHERE x.id = m.location_id) AS location,
		      (SELECT count(*) FROM items i WHERE i.model_id = m.id AND i.status NOT IN ('retired', 'lost')) AS total,
		      CASE WHEN m.tracking = 'bulk' THEN m.on_hand - m.in_repair + (SELECT coalesce(sum(o.on_hand - o.in_repair), 0) FROM model_options o WHERE o.model_id = m.id)
		           ELSE (SELECT count(*) FROM items i WHERE i.model_id = m.id AND i.status = 'in_service' AND i.kit_id IS NULL) END AS in_service,
		      (SELECT count(*) FROM items i WHERE i.model_id = m.id AND i.kit_id IS NOT NULL AND i.status NOT IN ('retired', 'lost')) AS in_kits,
		      (SELECT count(*) FROM assignments a JOIN items i ON i.id = a.item_id WHERE i.model_id = m.id AND a.in_at IS NULL)
		        + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.model_id = m.id) AS out,
		      m.tracking, m.option_label AS option_label
		    ${l.from} WHERE ${l.where}) AS listed ORDER BY ${by ? sql`${by}, ` : sql``}${l.order} LIMIT ${size(total)}`,
		s
	);
	const ids = rows.map((r) => Number(r.id)), on = columnsOn(columns, cols), theirs = await fieldCells('model', f.fields, on, ids, s);
	// Options in plain words, under the model's name ("Mount: PL, EF").
	const options = ids.length ? await all<{ model_id: number; name: string }>(sql`SELECT model_id, name FROM model_options WHERE model_id IN (${sql.join(ids)}) ORDER BY lower(name)`, s) : [];
	const pictures = (await modelPictures({ modelIds: ids }, s)).models;
	return {
		columns, on, total, sort: by ? want : l.sort, narrow: l.narrow, q: l.q, show: '', counts: {}, missing: l.missing?.label ?? null,
		rows: rows.map((m): ListRow => {
			const id = Number(m.id), mine = options.filter((o) => Number(o.model_id) === id).map((o) => o.name);
			return {
				id: String(id), tick: m.name, cells: {
					name: {
						text: m.name, href: `/admin/models/${id}`, thumb: { picture: pictures[id], category: m.category }, ...(m.tracking === 'bulk' ? { note: 'counted' } : {}),
						...(mine.length ? { line: `${m.option_label.trim() || 'Options'}: ${mine.join(', ')}` } : {})
					},
					category: category(m.category), in_service: count(m.in_service), in_kits: count(m.in_kits), out: count(m.out), total: count(m.total),
					tracking: { text: m.tracking === 'bulk' ? 'Counted' : 'A label on each' }, location: words(m.location), made: day(m.created_at), ...theirs(id)
				}
			};
		})
	};
}

/**
 * The labeled pieces an address asks for (`itemsLike` has its parameters).
 * @param p The address's parameters.
 * @param who Whoever is looking: a field only some may see is a column for them alone.
 * @param cols What this device chose, from `readColumns`.
 * @param size How many rows to read, once it is known how many there are.
 * @returns As for `modelList`, with how many stand in each status.
 */
export async function itemList(p: URLSearchParams, who: Looker, cols: Chosen, size: Size, now = new Date(), s?: Store): Promise<ListAnswer & { missing: string | null }> {
	const l = await itemsLike(p, now, s), f = await fieldColumns('item', who, s), want = p.get('sort') ?? '', by = fieldOrder('item', f.fields, want, sql`i.id`);
	const columns: ListColumn[] = [
		{ key: 'item', label: 'Item', sort: true, always: true, phone: 'lead' }, { key: 'code', label: 'Code', sort: true, always: true, kind: 'code', phone: 'end' },
		{ key: 'status', label: 'Status', sort: true, kind: 'status' }, { key: 'category', label: 'Category', sort: true, kind: 'category', phone: 'hide' }, { key: 'where', label: 'Where', sort: true },
		{ key: 'serial', label: 'Serial', sort: true, phone: 'hide' }, { key: 'kit', label: 'Kit', sort: true, phone: 'hide' }, ...f.columns.map((c) => ({ ...c, phone: 'hide' as const })),
		{ key: 'location', label: 'Kept at', sort: true, off: true }, { key: 'due', label: 'Due back', sort: true, off: true }, { key: 'made', label: 'Added', sort: true, off: true }
	];
	const total = await counted(l.from, l.where, s);
	const rows = await all<{
		id: number; code: string; serial: string; status: string; model: string; model_id: number; category: string | null; kit: string | null; kit_id: number | null;
		out_to: string | null; return_at: string | null; dropped_at: string | null; booking_id: number | null; location: string | null; created_at: string
	}>(
		sql`SELECT i.id, i.code, i.serial, i.status, i.created_at, m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END AS model, m.id AS model_id, c.name AS category, k.name AS kit, k.id AS kit_id,
		      br.name AS out_to, b.return_at, b.dropped_at, a.booking_id, l.name AS location
		    ${l.from} LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN locations l ON l.id = i.location_id
		    WHERE ${l.where} ORDER BY ${by ? sql`${by}, ` : sql``}${l.order} LIMIT ${size(total)}`,
		s
	);
	// How many of each, for the chips above the list (counted with the search and the filters, not with the status). An
	// item that is out counts as out and nowhere else, so In service is what is here, and the chips add up to All;
	// Overdue is the part of Out that is late.
	const byStatus = await all<{ status: string; n: number; out: number; late: number }>(sql`SELECT i.status, count(*) AS n, count(a.id) AS out,
		count(CASE WHEN a.id IS NOT NULL AND b.dropped_at IS NULL AND b.return_at < ${now.toISOString()} THEN 1 END) AS late ${l.from} WHERE ${l.anyStatus} GROUP BY i.status`, s);
	const sum = (of: (r: (typeof byStatus)[number]) => number) => byStatus.reduce((x, r) => x + Number(of(r)), 0);
	const here = (st: string) => sum((r) => (r.status === st ? Number(r.n) - Number(r.out) : 0));
	const ids = rows.map((r) => Number(r.id)), on = columnsOn(columns, cols), theirs = await fieldCells('item', f.fields, on, ids, s);
	const pictures = (await modelPictures({ modelIds: rows.map((i) => Number(i.model_id)) }, s)).models;
	return {
		columns, on, total, sort: by ? want : l.sort, narrow: l.narrow, q: l.q, show: l.status, missing: l.missing?.label ?? null,
		counts: {
			'': sum((r) => r.n), in_service: here('in_service'), out: sum((r) => r.out), overdue: sum((r) => r.late), maintenance: here('maintenance'), retired: here('retired'), lost: here('lost')
		},
		rows: rows.map((i): ListRow => {
			const id = Number(i.id), href = `/admin/items/${id}`, late = isLate(i, now);
			return {
				id: String(id), tick: i.code, cells: {
					item: { text: i.model, href, aside: `, ${i.code}`, thumb: { picture: pictures[Number(i.model_id)], category: i.category } }, code: { text: i.code, href },
					status: { status: [shownStatus(i, now)] }, category: category(i.category),
					where: i.out_to
						? { text: i.out_to, href: `/admin/bookings/${i.booking_id}`, ...(i.dropped_at ? { note: 'not scanned in yet' } : i.return_at ? { note: dueShort(i.return_at, now), ...(late ? { noteTone: 'danger' as const } : {}) } : {}) }
						: words(i.location),
					serial: words(i.serial), kit: i.kit ? { text: i.kit, href: `/admin/kits/${i.kit_id}` } : undefined, location: words(i.location),
					due: i.out_to && i.return_at && !i.dropped_at ? { ...day(i.return_at), ...(late ? { tone: 'danger' as const } : {}) } : undefined, made: day(i.created_at), ...theirs(id)
				}
			};
		})
	};
}

/**
 * The kits an address asks for (`kitsLike` has its parameters).
 * @param p The address's parameters.
 * @param cols What this device chose, from `readColumns`.
 * @param size How many rows to read, once it is known how many there are.
 * @returns The rows with a cell for each column, and how many match.
 */
export async function kitList(p: URLSearchParams, cols: Chosen, size: Size, s?: Store): Promise<ListAnswer> {
	const l = await kitsLike(p, s);
	const columns: ListColumn[] = [
		{ key: 'name', label: 'Kit', sort: true, always: true, phone: 'lead' }, { key: 'code', label: 'Code', sort: true, always: true, kind: 'code', phone: 'end' }, { key: 'kind', label: 'Kind', sort: true, phone: 'hide' },
		{ key: 'category', label: 'Category', sort: true, kind: 'category', phone: 'hide' }, { key: 'status', label: 'Status', sort: true, kind: 'status' }, { key: 'items', label: 'Items', sort: true, kind: 'number' },
		{ key: 'place', label: 'Kept at', sort: true }, { key: 'where', label: 'Out with', sort: true }, { key: 'made', label: 'Added', sort: true, off: true }
	];
	const total = await counted(l.from, l.where, s);
	const rows = await all<{ id: number; code: string; name: string; status: string; kit_model: string; kit_model_id: number; items: number; out_to: string | null; booking_id: number | null; created_at: string }>(
		sql`SELECT * FROM (SELECT k.id, k.code, k.name, k.status, k.created_at, km.name AS kit_model, km.id AS kit_model_id, (SELECT x.name FROM categories x WHERE x.id = ${l.category}) AS category,
		      (SELECT count(*) FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost')) AS items,
		      (SELECT min(x.name) FROM items i JOIN locations x ON x.id = i.location_id WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost')) AS place,
		      (SELECT br.name FROM assignments a JOIN bookings b ON b.id = a.booking_id JOIN borrowers br ON br.id = b.borrower_id WHERE a.kit_id = k.id AND a.in_at IS NULL LIMIT 1) AS out_to,
		      (SELECT a.booking_id FROM assignments a WHERE a.kit_id = k.id AND a.in_at IS NULL LIMIT 1) AS booking_id
		    ${l.from} WHERE ${l.where}) AS listed ORDER BY ${l.order} LIMIT ${size(total)}`,
		s
	);
	const ids = rows.map((r) => Number(r.id)), looks = await kitLooks(ids, s), places = await kitPlaces(ids, s), checks = await checkKits(ids, s);
	const lacks = (id: number): ListCell['flag'] => {
		const c = checks[id], n = (list: Array<{ qty: number }>) => list.reduce((x, r) => x + r.qty, 0);
		return !c || c.matches ? undefined : c.short.length ? { text: `Short ${n(c.short)}`, tone: 'warn' } : c.extra.length ? { text: `Extra ${n(c.extra)}`, tone: 'neutral' } : undefined;
	};
	return {
		columns, on: columnsOn(columns, cols), total, sort: l.sort, narrow: l.narrow, q: l.q, show: '', counts: {},
		rows: rows.map((k): ListRow => {
			const id = Number(k.id), href = `/admin/kits/${id}`, look = looks[id], flag = lacks(id);
			return {
				id: String(id), tick: k.name, cells: {
					name: { text: k.name, href, thumb: { picture: look?.picture, category: look?.category, kit: true } }, code: { text: k.code, href }, kind: { text: k.kit_model, href: `/admin/kits/models/${k.kit_model_id}` },
					category: category(look?.category), status: { status: [k.status], ...(flag ? { flag } : {}) }, items: count(k.items), place: words(places[id]?.join(' • ')),
					where: k.out_to ? { text: k.out_to, href: `/admin/bookings/${k.booking_id}` } : undefined, made: day(k.created_at)
				}
			};
		})
	};
}

/**
 * The kinds of kit an address asks for (`kitModelsLike` has its parameters).
 * @param p The address's parameters.
 * @param who Whoever is looking: a field only some may see is a column for them alone.
 * @param cols What this device chose, from `readColumns`.
 * @param size How many rows to read, once it is known how many there are.
 * @returns The rows with a cell for each column, and how many match.
 */
export async function kitModelList(p: URLSearchParams, who: Looker, cols: Chosen, size: Size, s?: Store): Promise<ListAnswer> {
	const l = await kitModelsLike(p, s), f = await fieldColumns('kit_model', who, s), want = p.get('sort') ?? '', by = fieldOrder('kit_model', f.fields, want);
	const columns: ListColumn[] = [
		{ key: 'name', label: 'Kit model', sort: true, always: true, phone: 'lead' }, { key: 'category', label: 'Category', sort: true, kind: 'category' }, ...f.columns,
		{ key: 'kits', label: 'Kits', sort: true, kind: 'number' }, { key: 'in_service', label: 'In service', sort: true, kind: 'number' },
		{ key: 'booked', label: 'Times booked', sort: true, kind: 'number', off: true }, { key: 'made', label: 'Added', sort: true, off: true }
	];
	const total = await counted(l.from, l.where, s);
	const rows = await all<{ id: number; name: string; category: string | null; kits: number; in_service: number; booked: number; created_at: string }>(
		sql`SELECT * FROM (SELECT km.id, km.name, km.created_at, c.name AS category,
		      (SELECT count(*) FROM kits k WHERE k.kit_model_id = km.id AND k.status NOT IN ('retired', 'lost')) AS kits,
		      (SELECT count(*) FROM kits k WHERE k.kit_model_id = km.id AND k.status = 'in_service') AS in_service,
		      (SELECT count(*) FROM booking_lines x WHERE x.kit_model_id = km.id) AS booked
		    ${l.from} WHERE ${l.where}) AS listed ORDER BY ${by ? sql`${by}, ` : sql``}${l.order} LIMIT ${size(total)}`,
		s
	);
	const ids = rows.map((r) => Number(r.id)), on = columnsOn(columns, cols), theirs = await fieldCells('kit_model', f.fields, on, ids, s), looks = await kitModelLooks(ids, s);
	return {
		columns, on, total, sort: by ? want : l.sort, narrow: l.narrow, q: l.q, show: '', counts: {},
		rows: rows.map((k): ListRow => {
			const id = Number(k.id);
			return {
				id: String(id), tick: k.name, cells: {
					name: { text: k.name, href: `/admin/kits/models/${id}`, thumb: { picture: looks[id]?.picture, category: k.category, kit: true } }, category: category(k.category),
					kits: count(k.kits), in_service: count(k.in_service), booked: count(k.booked), made: day(k.created_at), ...theirs(id)
				}
			};
		})
	};
}

/**
 * The people an address asks for (`peopleLike` has its parameters).
 * @param p The address's parameters.
 * @param who Whoever is looking: a field only some may see is a column for them alone.
 * @param called What a person and their group are called here.
 * @param cols What this device chose, from `readColumns`.
 * @param size How many rows to read, once it is known how many there are.
 * @returns The rows with a cell for each column, how many match, and the names of the groups there are.
 */
export async function peopleList(p: URLSearchParams, who: Looker, called: { person: string; group: string }, cols: Chosen, size: Size, s?: Store): Promise<ListAnswer & { groups: string[] }> {
	const l = await peopleLike(p, called.group, s), f = await fieldColumns('borrower', who, s), want = p.get('sort') ?? '', by = fieldOrder('borrower', f.fields, want);
	const columns: ListColumn[] = [
		{ key: 'name', label: called.person, sort: true, always: true, people: true, phone: 'lead' }, ...(l.groups.length ? [{ key: 'group', label: called.group, sort: true, kind: 'tags' } satisfies ListColumn] : []),
		{ key: 'email', label: 'Email', sort: true }, ...f.columns, { key: 'out', label: 'Items out', sort: true, kind: 'number' },
		{ key: 'phone', label: 'Phone', sort: true, off: true }, { key: 'made', label: 'Added', sort: true, off: true }
	];
	const total = await counted(l.from, l.where, s), limit = size(total);
	// Which part of a name is the last one is worked out here, not in the database, so the names are all read first.
	const last = want.replace(/^-/, '') === `name${LAST}`;
	const first = last ? sortRows(await all<{ id: number; name: string }>(sql`SELECT br.id, br.name ${l.from} WHERE ${l.where} ORDER BY lower(br.name), br.id`, s), want, (r) => lastFirst(r.name)).slice(0, limit).map((r) => Number(r.id)) : null;
	const rows = await all<{ id: number; name: string; group_name: string; email: string; phone: string; out: number; created_at: string }>(
		sql`SELECT * FROM (SELECT br.id, br.name, br.group_name, br.email, br.phone, br.created_at, ${l.out} AS out ${l.from}
		    WHERE ${first ? (first.length ? sql`br.id IN (${sql.join(first)})` : sql`1 = 0`) : l.where}) AS listed ORDER BY ${by ? sql`${by}, ` : sql``}${l.order} LIMIT ${limit}`,
		s
	);
	if (first) {
		const place = new Map(first.map((id, n) => [id, n]));
		rows.sort((a, b) => place.get(Number(a.id))! - place.get(Number(b.id))!);
	}
	const on = columnsOn(columns, cols), theirs = await fieldCells('borrower', f.fields, on, rows.map((r) => Number(r.id)), s);
	return {
		columns, on, total, sort: by || last ? want : l.sort, narrow: l.narrow, q: l.q, show: '', counts: {}, groups: l.groups,
		rows: rows.map((b): ListRow => ({
			id: String(b.id), tick: b.name, cells: {
				name: { text: b.name, href: `/admin/borrowers/${b.id}` }, group: category(b.group_name), email: b.email ? { text: b.email, href: `mailto:${b.email}` } : undefined,
				phone: b.phone ? { text: b.phone, href: `tel:${b.phone.replace(/[^\d+]/g, '')}` } : undefined, out: count(b.out), made: day(b.created_at), ...theirs(Number(b.id))
			}
		}))
	};
}
