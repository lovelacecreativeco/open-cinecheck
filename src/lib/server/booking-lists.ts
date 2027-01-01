// The two lists of bookings a day is run from: Bookings, one row each, and Who has what, one row for each thing that is
// out. Both answer an address (a view, a search, filters, an order) with columns and rows, so the page and its CSV file
// can't disagree. Plugins add columns of their own to both (`bookingColumns`): what a rental comes to, whose class it is.
import { sql, type RawBuilder } from 'kysely';
import { all, type Store } from './db.ts';
import { can, type Holder } from '../permissions.ts';
import { FIND_MAX, findBooking } from '../find-booking.ts';
import { calendarDays, dayAt, startOfDay, toLocalInput, whenText } from '../format.ts';
import { isNoEnd } from '../no-end.ts';
import { columnsOn, LAST, sortKey, sortRows, type ListCell, type ListColumn, type ListRow, type SortValue } from '../list.ts';
import { dayIn, type NarrowChoice } from '../narrow.ts';
import { lastFirst } from '../names.ts';
import { groupLabel, lower } from '../terms.ts';
import { readSettings } from './settings.ts';
import { bookingColumns, groupField, type AskedColumn } from './plugins.ts';
import { readScan } from './item-codes.ts';
import { whoHasWhat, type OutRow } from './who-has.ts';

/** Whoever is looking. */
export type Looker = Holder & { id: number; role: 'admin' | 'staff' };
/** The most rows a list goes through for a plugin's column, or puts in a file. */
export const LIST_MOST = 5000;
/** A list as a page and a file have it. */
export interface ListAnswer {
	/** Every column there is, and the ones to draw. */
	columns: ListColumn[]; on: ListColumn[];
	rows: ListRow[];
	/** How many rows match, drawn or not. */
	total: number;
	sort: string; narrow: NarrowChoice[]; q: string; show: string; counts: Record<string, number>;
	/** What couldn't be done, and what to do about it. */
	problem?: string;
}

const and = (parts: Array<RawBuilder<unknown> | null>) => {
	const on = parts.filter((x) => x !== null);
	return on.length ? sql`${sql.join(on, sql` AND `)}` : sql`1 = 1`;
};
const raw = (text: string, params: readonly unknown[]): RawBuilder<unknown> => sql(text.split('?') as unknown as TemplateStringsArray, ...params);
const inIds = (col: RawBuilder<unknown>, ids: readonly number[]) => (ids.length ? sql`${col} IN (${sql.join(ids)})` : sql`1 = 0`);
const word = (p: URLSearchParams, k: string, most = 80) => (p.get(k) ?? '').trim().slice(0, most);
const options = (names: string[]) => names.map((n) => ({ value: n, label: n }));
const chosen = (p: URLSearchParams, k: string, from: string[]) => (from.includes(p.get(k) ?? '') ? p.get(k)! : '');
const names = async (q: RawBuilder<unknown>, s?: Store) => (await all<{ g: string }>(q as RawBuilder<{ g: string }>, s)).map((r) => r.g);

/** A plugin's columns as a list's own, after the core's. */
const pluginColumns = (asked: AskedColumn[]): ListColumn[] => asked.map((c) => ({ key: c.key, label: c.label, sort: true, from: c.from, kind: c.kind, ...(c.shown ? {} : { off: true }) }));
/** The filters plugins' columns bring: one for each that says what its tags can be. */
const pluginChoices = (p: URLSearchParams, asked: AskedColumn[]): NarrowChoice[] =>
	asked.filter((c) => c.choices.length).map((c) => ({ name: c.key, label: c.label, value: chosen(p, c.key, c.choices), options: options(c.choices) }));
const sortOf = (c: AskedColumn['cells'][number] | undefined): SortValue => c && (c.sort ?? (c.text || c.tags?.join(', ')));
/** The bookings, of these, that a plugin's filters leave. */
async function leftBy(who: Looker, list: 'bookings' | 'out', narrow: NarrowChoice[], ids: number[], s?: Store): Promise<Set<number>> {
	const on = narrow.filter((c) => c.value);
	const cells = new Map((await bookingColumns(who, { list, bookingIds: ids, wanted: on.map((c) => c.name) }, s)).map((c) => [c.key, c.cells]));
	return new Set(ids.filter((id) => on.every((c) => { const x = cells.get(c.name)?.[id]; return x?.tags?.includes(c.value) || x?.text === c.value; })));
}

/** What both lists say about whoever has it. */
async function people(who: Looker, p: URLSearchParams, s?: Store) {
	const settings = await readSettings(s), field = await groupField(s), t = settings.terms;
	const groups = await names(sql`SELECT DISTINCT group_name AS g FROM borrowers WHERE group_name <> '' ORDER BY 1 LIMIT 500`, s);
	const label = field?.label ?? groupLabel(t), details = can(who, 'borrowers');
	const categories = await all<{ id: number; name: string }>(sql`SELECT id, name FROM categories ORDER BY lower(name)`, s);
	const category = categories.find((c) => String(c.id) === p.get('category'));
	return {
		t, details, group: chosen(p, 'group', groups), category,
		columns: {
			group: groups.length ? [{ key: 'group', label, sort: true, kind: 'tags' } satisfies ListColumn] : [],
			reach: details ? [{ key: 'phone', label: 'Phone', off: true }, { key: 'email', label: 'Email', sort: true, off: true }] satisfies ListColumn[] : []
		},
		narrow: {
			group: { name: 'group', label, value: chosen(p, 'group', groups), options: options(groups) },
			category: { name: 'category', label: 'Category', value: category ? String(category.id) : '', options: categories.map((c) => ({ value: String(c.id), label: c.name })) }
		} satisfies Record<string, NarrowChoice>
	};
}
const tags = (name: string | null | undefined): ListCell | undefined => (name ? { tags: [name] } : undefined);
const reach = (r: { phone: string; email: string }) => ({ phone: r.phone ? { text: r.phone, href: `tel:${r.phone.replace(/[^\d+]/g, '')}` } : undefined, email: r.email ? { text: r.email, href: `mailto:${r.email}` } : undefined });
const when = (iso: string): ListCell => ({ text: whenText(iso), csv: isNoEnd(iso) ? '' : toLocalInput(new Date(iso)).replace('T', ' ') });
/** Days late in the program's days: 0 is late since earlier today. */
const lateCell = (returnAt: string, now: Date): ListCell => {
	const n = calendarDays(new Date(returnAt), now);
	return { text: n ? String(n) : 'Today', csv: String(n), sort: n, tone: 'danger' };
};

const VIEWS = ['live', 'reserved', 'out', 'overdue', 'short', 'returned', 'cancelled', 'all'] as const;
interface BookingRow {
	id: number; borrower: string; group_name: string; email: string; phone: string; pickup_at: string; return_at: string; created_at: string; note: string;
	status: string; out: number; units: number; late: number
}

/**
 * The bookings an address asks for.
 * @param p `show` (live, reserved, out, overdue, short, returned, cancelled or all), `q`, `group`, `category`, the days
 *          `pickup_from`, `pickup_to`, `return_from` and `return_to`, a plugin's own filters by their column's key, and `sort`.
 * @param who Whoever is looking: phone and email are columns for a role that sees people.
 * @param cols What this device chose, from `readColumns`.
 * @param size How many rows to read, once it is known how many there are.
 * @returns The rows with a cell for each column, how many match, and how many each view holds.
 */
export async function bookingList(p: URLSearchParams, who: Looker, cols: Record<string, boolean>, size: (total: number) => number, now = new Date(), s?: Store): Promise<ListAnswer> {
	const q = word(p, 'q', FIND_MAX), v = p.get('show') ?? '', show = (VIEWS as readonly string[]).includes(v) ? v : q ? 'all' : 'live', at = now.toISOString();
	const h = await people(who, p, s), asked = await bookingColumns(who, { list: 'bookings', bookingIds: [] }, s), theirs = pluginChoices(p, asked);
	const columns: ListColumn[] = [
		{ key: 'person', label: h.t.borrower, sort: true, always: true, people: true, phone: 'lead' }, { key: 'number', label: 'Number', sort: true, always: true, kind: 'code', phone: 'end' },
		...h.columns.group, { key: 'pickup', label: 'Pickup', sort: true }, { key: 'return', label: 'Return', sort: true }, { key: 'status', label: 'Status', sort: true, kind: 'status' },
		...pluginColumns(asked),
		{ key: 'late', label: 'Days late', sort: true, kind: 'number', off: true }, { key: 'out', label: 'Out', sort: true, kind: 'number', off: true }, ...h.columns.reach, { key: 'made', label: 'Made', sort: true, off: true }, { key: 'note', label: 'Note', off: true }
	];
	const days = [['pickup_from', 'Pickup from'], ['pickup_to', 'Pickup until'], ['return_from', 'Return from'], ['return_to', 'Return until']].map(([name, label]): NarrowChoice =>
		({ name, label, value: dayIn(p.get(name)), options: [], date: true }));
	const narrow = [h.narrow.group, ...theirs, h.narrow.category, ...days];
	/** The start of a day picked, or of the day after it. */
	const edge = (name: string, add: number) => { const d = days.find((x) => x.name === name)!.value; return d ? dayAt(new Date(`${d}T12:00:00Z`), add, 0).toISOString() : null; };
	const span = { a: edge('pickup_from', 0), b: edge('pickup_to', 1), c: edge('return_from', 0), d: edge('return_to', 1) };
	const f = findBooking(q), late = sql`(b.status = 'out' AND b.dropped_at IS NULL AND b.return_at < ${at})`;
	const lacks = sql`(b.status = 'reserved' AND b.return_at >= ${at} AND EXISTS (SELECT 1 FROM booking_shortages x WHERE x.booking_id = b.id))`;
	let found = and([
		f ? raw(f.sql, f.params) : null, h.group ? sql`br.group_name = ${h.group}` : null,
		h.category ? sql`EXISTS (SELECT 1 FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN models mm ON mm.id = km.main_model_id
			WHERE l.booking_id = b.id AND ${h.category.id} IN (m.category_id, mm.category_id))` : null,
		span.a ? sql`b.pickup_at >= ${span.a}` : null, span.b ? sql`b.pickup_at < ${span.b}` : null, span.c ? sql`b.return_at >= ${span.c}` : null, span.d ? sql`b.return_at < ${span.d}` : null
	]);
	const inView = show === 'live' ? sql`b.status IN ('reserved', 'out')` : show === 'all' ? sql`1 = 1` : show === 'overdue' ? late : show === 'short' ? lacks : sql`b.status = ${show}`;
	const from = sql`FROM bookings b JOIN borrowers br ON br.id = b.borrower_id`;
	const out = sql`((SELECT count(DISTINCT CASE WHEN a.kit_id IS NULL THEN 'i' || a.item_id ELSE 'k' || a.kit_id END) FROM assignments a WHERE a.booking_id = b.id AND a.in_at IS NULL)
		+ (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.booking_id = b.id))`;
	const usual = sql`${show === 'overdue' ? sql`b.return_at,` : sql``} CASE WHEN b.status IN ('reserved','out') THEN b.pickup_at END, b.pickup_at DESC, b.id`;
	let problem: string | undefined;
	const ids = async (where: RawBuilder<unknown>) => (await all<{ id: number }>(sql`SELECT b.id ${from} WHERE ${where} ORDER BY ${usual} LIMIT ${LIST_MOST + 1}`, s)).map((r) => Number(r.id));

	// A plugin's filter: only it knows which bookings it means, so it is asked about them all, and the rest goes on as usual.
	if (theirs.some((c) => c.value)) {
		let pool = await ids(found);
		if (pool.length > LIST_MOST) pool = await ids(sql`${inView} AND ${found}`);
		if (pool.length > LIST_MOST) { pool.length = LIST_MOST; problem = `More than ${LIST_MOST.toLocaleString('en-US')} match, and only the first of them were looked through. Pick dates to see the rest.`; }
		found = inIds(sql`b.id`, [...await leftBy(who, 'bookings', theirs, pool, s)]);
	}
	const c = (await all<{ status: string; n: number; late: number; short: number }>(
		sql`SELECT b.status, count(*) AS n, sum(CASE WHEN ${late} THEN 1 ELSE 0 END) AS late, sum(CASE WHEN ${lacks} THEN 1 ELSE 0 END) AS short ${from} WHERE ${found} GROUP BY b.status`, s
	)).map((r) => ({ status: r.status, n: Number(r.n), late: Number(r.late), short: Number(r.short) }));
	const by = (st: string) => c.find((r) => r.status === st)?.n ?? 0, sum = (of: 'n' | 'late' | 'short') => c.reduce((n, r) => n + r[of], 0);
	const counts: Record<string, number> = {
		live: by('reserved') + by('out'), reserved: by('reserved'), out: by('out'), overdue: sum('late'), short: sum('short'), returned: by('returned'), cancelled: by('cancelled'), all: sum('n')
	};
	const total = counts[show], limit = size(total), cond = sql`${inView} AND ${found}`;

	const orders: Record<string, RawBuilder<unknown>> = {
		person: sql`lower(br.name)`, number: sql`b.id`, group: sql`nullif(lower(br.group_name), '')`, pickup: sql`b.pickup_at`, return: sql`b.return_at`,
		status: sql`CASE WHEN ${late} THEN 0 WHEN b.status = 'out' THEN 1 WHEN b.status = 'reserved' THEN 2 WHEN b.status = 'returned' THEN 3 ELSE 4 END`,
		// Fewest days first is the latest due time first.
		late: sql`CASE WHEN ${late} THEN b.return_at END`, out, email: sql`nullif(lower(br.email), '')`, made: sql`b.created_at`
	};
	const want = p.get('sort') ?? '', key = want.replace(/^-/, ''), byLast = key === `person${LAST}`, own = Object.hasOwn(orders, key) && columns.some((x) => x.key === key && x.sort) ? orders[key] : null, plug = asked.find((x) => x.key === key);
	const down = want.startsWith('-') !== (key === 'late');
	const select = sql`SELECT b.id, br.name AS borrower, br.group_name, br.email, br.phone, b.pickup_at, b.return_at, b.created_at, b.note, b.status, ${out} AS out,
		(SELECT coalesce(sum(qty), 0) FROM booking_lines l WHERE l.booking_id = b.id) AS units, CASE WHEN ${late} THEN 1 ELSE 0 END AS late ${from}`;
	let rows: BookingRow[];
	if (byLast && total <= LIST_MOST) {
		// Which part of a name is the last one is worked out here, not in the database, so the names are all read first.
		const every = await all<{ id: number; name: string }>(sql`SELECT b.id, br.name ${from} WHERE ${cond} ORDER BY ${usual}`, s);
		const first = sortRows(every, want, (r) => lastFirst(r.name)).slice(0, limit).map((r) => Number(r.id)), place = new Map(first.map((id, n) => [id, n]));
		rows = (await all<BookingRow>(sql`${select} WHERE ${inIds(sql`b.id`, first)}`, s)).sort((a, b) => place.get(Number(a.id))! - place.get(Number(b.id))!);
	} else if (plug && total <= LIST_MOST) {
		const every = await ids(cond), cells = (await bookingColumns(who, { list: 'bookings', bookingIds: every, wanted: [plug.key] }, s)).find((x) => x.key === plug.key)?.cells ?? {};
		const first = sortRows(every, want, (id) => sortOf(cells[id])).slice(0, limit), place = new Map(first.map((id, n) => [id, n]));
		rows = (await all<BookingRow>(sql`${select} WHERE ${inIds(sql`b.id`, first)}`, s)).sort((a, b) => place.get(Number(a.id))! - place.get(Number(b.id))!);
	} else {
		if (plug || byLast) problem = `There are too many to sort by “${plug?.label ?? 'last name'}”. Pick a view or dates first.`;
		rows = await all<BookingRow>(sql`${select} WHERE ${cond} ORDER BY ${own ? sql`(${own}) IS NULL, ${own} ${down ? sql`DESC` : sql`ASC`},` : sql``} ${usual} LIMIT ${limit}`, s);
	}
	const on = columnsOn(columns, cols), extra = await cellsOf(who, 'bookings', on, rows.map((r) => Number(r.id)), s);
	return {
		columns, on, total, sort: own || ((plug || byLast) && !problem) ? want : '', narrow, q, show, counts, problem,
		rows: rows.map((r): ListRow => {
			const id = Number(r.id), isLate = !!Number(r.late), href = `/admin/bookings/${id}`, n = isLate ? calendarDays(new Date(r.return_at), now) : 0;
			// How late, or how much of it is out when that isn't all of it: the pill alone says the rest.
			const note = [n ? `${n} ${n === 1 ? 'day' : 'days'}` : '', Number(r.out) && Number(r.out) !== Number(r.units) ? `${Number(r.out)} of ${Number(r.units)}` : ''].filter(Boolean).join(', ');
			return {
				id: String(id), cells: {
					person: { text: r.borrower, href, aside: `, #${id}` }, number: { text: `#${id}`, href, csv: String(id) }, group: tags(r.group_name), pickup: when(r.pickup_at), return: when(r.return_at),
					status: { status: isLate ? ['overdue'] : [r.status], ...(note ? { note } : {}) }, late: isLate ? lateCell(r.return_at, now) : undefined,
					out: { text: `${Number(r.out)} of ${Number(r.units)}` }, ...reach(r), made: when(r.created_at), note: r.note ? { text: r.note } : undefined, ...extra(id)
				}
			};
		})
	};
}

/** What plugins put in the columns that are drawn, by booking. */
async function cellsOf(who: Looker, list: 'bookings' | 'out', on: ListColumn[], ids: number[], s?: Store): Promise<(id: number) => Record<string, ListCell>> {
	const wanted = on.filter((c) => c.from).map((c) => c.key);
	const got = wanted.length && ids.length ? await bookingColumns(who, { list, bookingIds: ids, wanted }, s) : [];
	return (id) => Object.fromEntries(got.filter((c) => wanted.includes(c.key) && c.cells[id]).map((c) => [c.key, c.cells[id]]));
}

const OUT_VIEWS = ['all', 'overdue', 'today', 'dropped', 'open'] as const;
/** What Who has what can be put in groups by. */
const UNDER = ['person', 'group', 'booking', 'model', 'category'] as const;

/**
 * Everything that is out, one row for each thing, as an address asks for it.
 * @param p `show` (all, overdue, today, dropped or open), `q` (a name, a code, a serial, a person or a booking's number),
 *          `group`, `category`, a plugin's own filters by their column's key, `by` (person, group, booking, model or category) and `sort`.
 * @param who Whoever is looking: phone and email are columns for a role that sees people.
 * @param cols What this device chose, from `readColumns`.
 * @param size How many rows to read, once it is known how many there are.
 * @returns As for `bookingList`, with how many things, people and late things it comes to.
 */
export async function outList(p: URLSearchParams, who: Looker, cols: Record<string, boolean>, size: (total: number) => number, now = new Date(), s?: Store): Promise<ListAnswer & { things: number; people: number; late: number }> {
	const q = word(p, 'q'), v = p.get('show') ?? '', show = (OUT_VIEWS as readonly string[]).includes(v) ? v : 'all';
	const h = await people(who, p, s), asked = await bookingColumns(who, { list: 'out', bookingIds: [] }, s), theirs = pluginChoices(p, asked);
	const columns: ListColumn[] = [
		{ key: 'person', label: h.t.borrower, sort: true, always: true, people: true }, ...h.columns.group,
		{ key: 'item', label: 'Item', sort: true, always: true, phone: 'lead' }, { key: 'code', label: 'Code', sort: true, kind: 'code', phone: 'end' }, { key: 'category', label: 'Category', sort: true, kind: 'category' },
		{ key: 'due', label: 'Due', sort: true }, { key: 'late', label: 'Days late', sort: true, kind: 'number' }, { key: 'booking', label: h.t.booking, sort: true, kind: 'code', phone: 'hide' },
		...pluginColumns(asked), { key: 'since', label: 'Out since', sort: true, off: true }, { key: 'kit', label: 'Kit', sort: true, off: true }, { key: 'serial', label: 'Serial', sort: true, off: true }, ...h.columns.reach
	];
	const heads = { person: h.t.borrower, group: h.narrow.group.label, booking: h.t.booking, model: 'Item', category: 'Category' };
	const by = chosen(p, 'by', [...UNDER]) as (typeof UNDER)[number] | '';
	const narrow: NarrowChoice[] = [
		h.narrow.group, ...theirs, h.narrow.category,
		{ name: 'by', label: 'Grouped by', none: 'Not grouped', value: by, options: UNDER.filter((k) => k !== 'group' || h.columns.group.length).map((k) => ({ value: k, label: heads[k] })) }
	];
	const late = (r: OutRow) => !r.dropped_at && new Date(r.return_at).getTime() < now.getTime();
	const today = startOfDay(now).getTime(), tomorrow = dayAt(now, 1, 0).getTime();
	const every = await whoHasWhat(s), code = q ? await readScan(q, s) : '', words = q.toLowerCase().split(/\s+/).filter(Boolean);
	const kept = every.filter((r) => {
		if (h.group && r.group_name !== h.group) return false;
		if (h.category && r.category_id !== h.category.id) return false;
		if (!q || (code && [r.item_code, r.kit_code].some((x) => x && x.toUpperCase() === code.toUpperCase())) || q.replace(/^#/, '') === String(r.booking_id)) return true;
		const said = [r.model, r.item_code, r.serial, r.kit_name, r.borrower, r.group_name].join('\n').toLowerCase();
		return words.every((w) => said.includes(w));
	});
	const left = theirs.some((c) => c.value) ? await leftBy(who, 'out', theirs, [...new Set(kept.map((r) => r.booking_id))], s) : null;
	const found = left ? kept.filter((r) => left.has(r.booking_id)) : kept;
	const views: Record<string, (r: OutRow) => boolean> = {
		all: () => true, overdue: late, dropped: (r) => !!r.dropped_at, open: (r) => isNoEnd(r.return_at) && !r.dropped_at,
		today: (r) => { const d = new Date(r.return_at).getTime(); return !r.dropped_at && !late(r) && d >= today && d < tomorrow; }
	};
	const counts = Object.fromEntries(OUT_VIEWS.map((k) => [k, found.filter(views[k]).length]));
	// Usually what is due first comes first: what is late is at the top.
	const seen = found.filter(views[show]).sort((a, b) => a.return_at.localeCompare(b.return_at) || a.borrower.toLowerCase().localeCompare(b.borrower.toLowerCase()) || a.model.localeCompare(b.model) || a.key.localeCompare(b.key));
	const want = p.get('sort') ?? '', key = want.replace(/^-/, ''), plug = asked.find((x) => x.key === key), own = columns.some((x) => x.key === sortKey(want) && x.sort);
	const theirCells = plug ? (await bookingColumns(who, { list: 'out', bookingIds: seen.map((r) => r.booking_id), wanted: [key] }, s)).find((x) => x.key === key)?.cells ?? {} : {};
	const value = (r: OutRow, k: string): SortValue => ({
		person: r.borrower, [`person${LAST}`]: lastFirst(r.borrower), group: r.group_name, item: r.model, code: r.item_code, category: r.category, due: r.return_at, late: late(r) ? now.getTime() - new Date(r.return_at).getTime() : null,
		booking: r.booking_id, since: r.out_at, kit: r.kit_name, serial: r.serial, email: r.email
	} as Record<string, SortValue>)[k] ?? (plug ? sortOf(theirCells[r.booking_id]) : null);
	let rows = sortRows(seen, own ? want : '', value);
	const under = (r: OutRow) => ({ person: r.borrower, group: r.group_name, booking: `#${r.booking_id} ${r.borrower}`, model: r.model, category: r.category ?? '' })[by || 'person'];
	const same = (r: OutRow) => (by === 'person' ? String(r.borrower_id) : under(r)), many = new Map<string, number>();
	if (by) {
		for (const r of rows) many.set(same(r), (many.get(same(r)) ?? 0) + r.qty);
		rows = sortRows(rows, 'under', (r) => (by === 'booking' ? r.booking_id : under(r) || null));
		// Two people of one name stay two groups.
		if (by === 'person') { const place = new Map<string, number>(); for (const r of rows) if (!place.has(same(r))) place.set(same(r), place.size); rows = sortRows(rows, 'under', (r) => place.get(same(r))!); }
	}
	const total = rows.length, some = rows.slice(0, size(total)), on = columnsOn(columns, cols), extra = await cellsOf(who, 'out', on, [...new Set(some.map((r) => r.booking_id))], s);
	const person = (r: OutRow) => (h.details ? `/admin/borrowers/${r.borrower_id}` : undefined);
	return {
		columns, on, total, sort: own ? want : '', narrow, q, show, counts,
		things: rows.reduce((n, r) => n + r.qty, 0), people: new Set(rows.map((r) => r.borrower_id)).size, late: rows.reduce((n, r) => n + (late(r) ? r.qty : 0), 0),
		rows: some.map((r): ListRow => ({
			id: r.key,
			...(by ? { under: { label: under(r) || `No ${lower(heads[by])}`, note: `${many.get(same(r))} out`, href: by === 'person' ? person(r) : by === 'booking' ? `/admin/bookings/${r.booking_id}` : undefined } } : {}),
			cells: {
				person: { text: r.borrower, href: person(r) }, group: tags(r.group_name),
				item: { text: r.model, href: r.counted ? `/admin/models/${r.model_id}` : `/admin/items/${r.item_id}`, ...(r.counted ? { pre: `${r.qty} ×`, note: 'counted' } : r.kit_name ? { note: `in ${r.kit_name}` } : {}) },
				code: r.item_code ? { text: r.item_code } : undefined, category: tags(r.category),
				due: { ...when(r.return_at), ...(r.dropped_at ? { note: 'dropped off, not scanned in', csv: `${when(r.return_at).csv} (dropped off)` } : {}), ...(late(r) ? { tone: 'danger' as const } : {}) },
				late: late(r) ? lateCell(r.return_at, now) : undefined, booking: { text: `#${r.booking_id}`, href: `/admin/bookings/${r.booking_id}`, csv: String(r.booking_id) },
				since: when(r.out_at), kit: r.kit_name ? { text: r.kit_name } : undefined, serial: r.serial ? { text: r.serial } : undefined, ...reach(r), ...extra(r.booking_id)
			}
		}))
	};
}

