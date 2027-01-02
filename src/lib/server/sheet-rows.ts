// A spreadsheet’s rows as they are written out, and what a row says about its model and your own fields.
// One of the parts of sheets.ts, which everything else imports from.
import { sql } from 'kysely';
import { all, get, run, type Store } from './db.ts';
import { isNoEnd, NO_END_WORDS } from '../no-end.ts';
import { allKitCodes, allOtherCodes, codesText } from './item-codes.ts';
import { readSettings } from './settings.ts';
import { fromWall } from '../format.ts';
import { CLEAR, optionsCell, sheetFor, toCsv, type Column, type Problem, type SheetKey, type SheetRow } from '../sheets.ts';
import { holderOfStaff } from './roles.ts';
import { fieldChanging, fieldsOn, TABLE, valuesOf, type LiveField } from './record-fields.ts';
import { emptied, inputText, readValue, shownText, startOf, textMax } from '../record-fields.ts';
import { CUSTOM } from './custom-fields.ts';
import { CORE, CORE_ALIASES } from './core-fields.ts';
import { linkFacts, queueLinks, type LinkFacts } from './picture-links.ts';
import type { Target } from './pictures.ts';
import type { RecordKind } from '../plugin-api.ts';

/** What a line does: it adds, it changes, or it says what is there already. */
export type RowAction = 'add' | 'change' | 'same';
/** `n`: how many it adds, when a row adds more than one ("Tripod, 8"). */
export interface PlanRow { line: number; action: RowAction; what: string; changes?: string[]; n?: number }
/** A model here that has its own value (a day rate) while the file says another: it stays, and the check says so. */
export interface KeptOnModel { model: string; label: string; here: string; said: string }
/** One value an import changed, with what stood there before, so it can be put back. */
export interface UndoEntry {
	t: 'models' | 'model_options' | 'kits' | 'items' | 'borrowers' | 'bookings' | 'kit_models' | 'categories' | 'locations'; id: number;
	col: string; from: string | number | null; to: string | number | null
}

/** A name as it is compared: no spaces around it, small letters. */
export const low = (s: string) => s.trim().toLowerCase();
/** How the database tells two names apart (SQLite's NOCASE folds A to Z only), for "already on row N of this file". */
export const key = (s: string) => s.trim().replace(/[A-Z]/g, (c) => c.toLowerCase());

function wallText(iso: string, tz: string): string {
	const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
	const p: Record<string, string> = {};
	for (const x of f.formatToParts(new Date(iso))) p[x.type] = x.value;
	return `${p.year}-${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}
/** The wall time, or (on the hour the clocks go back, when that wall time happens twice) the instant with its offset. */
function whenText(iso: string, tz: string): string {
	if (isNoEnd(iso)) return NO_END_WORDS;
	const w = wallText(iso, tz);
	const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(w)!;
	const back = fromWall(+m[1], +m[2], +m[3], +m[4], +m[5], tz);
	if (Math.floor(back.getTime() / 60_000) === Math.floor(new Date(iso).getTime() / 60_000)) return w;
	const off = Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - Math.floor(new Date(iso).getTime() / 60_000) * 60_000) / 60_000);
	const a = Math.abs(off);
	return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}${off < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

// ---------- plugin columns ----------

const SHEET_KIND: Partial<Record<SheetKey, RecordKind>> = { models: 'model', kit_models: 'kit_model', items: 'item', borrowers: 'borrower' };
const FORMAT: Record<LiveField['field']['type'], string> = {
	money: 'An amount like 25.00; a dash (-) empties it',
	number: 'A whole number; a dash (-) empties it',
	date: 'A date like 2026-07-29 (or 7/29/2026); a dash (-) empties it',
	text: 'Text; a dash (-) empties it',
	yesno: 'yes or no',
	select: 'One of the choices; a dash (-) empties it'
};
/**
 * The columns switched-on plugins add to this sheet: a field's key, or plugin_key when the key is taken.
 * @param k Which sheet.
 * @param staffId Who asks: a column only some may see is left out for anybody else.
 * @returns Null for a sheet whose records have no fields.
 */
export async function sheetExtras(k: SheetKey, s?: Store, staffId?: number | null): Promise<{ kind: RecordKind; cols: Column[]; by: Map<string, LiveField> } | null> {
	const kind = SHEET_KIND[k];
	if (!kind) return null;
	const taken = new Set(sheetFor(k).columns.flatMap((c) => [c.key, ...(c.yields ? [] : (c.aliases ?? []))]));
	const by = new Map<string, LiveField>();
	const cols: Column[] = [];
	for (const l of await fieldsOn(kind, s, staffId ? ((await holderOfStaff(staffId, s)) ?? undefined) : undefined)) {
		const key = taken.has(l.field.key) ? `${l.plugin}_${l.field.key}` : l.field.key;
		if (taken.has(key)) continue;
		taken.add(key);
		by.set(key, l);
		const choices = l.field.type === 'select' ? `: ${l.field.options!.map((o) => o.value).join(', ')}` : '';
		cols.push({
			key, label: l.label, kind: 'text', format: FORMAT[l.field.type] + choices,
			about: l.plugin === CORE ? (l.field.hint ?? l.label) : l.plugin === CUSTOM ? `${l.field.hint ?? l.label} (a custom field)` : `${l.field.hint ?? l.label} (from the ${l.pluginName} plugin)`,
			max: l.field.type === 'text' ? textMax(l.field) : 500, clearable: true, aliases: l.plugin === CORE ? CORE_ALIASES[l.field.key] : l.field.aliases
		});
	}
	return { kind, cols, by };
}
/**
 * What an Items row says about its model (a day rate): given to a model that has none, said when it has another.
 * @param w The walk: who, when, and what it has found so far.
 * @param r The row.
 * @param id The model.
 * @param name The model’s name, for the words.
 * @returns What was given to the model, in words.
 */
export async function rowOnModel(w: Walk, r: SheetRow, id: number, name: string): Promise<string[]> {
	const said: string[] = [];
	for (const [col, l] of w.onModel?.by ?? []) {
		const v = r.cells[col];
		if (!v || v === CLEAR) continue;
		const typed = readValue(l.field, v, false), no = emptied(l.field);
		// A no for a tick that starts on is an answer too.
		const read = 'clear' in typed && no !== null ? { set: no } : typed;
		if (!('set' in read)) continue;
		const here = await fieldNow('model', id, l, w.s);
		if ((here ?? startOf(l.field)) === read.set) continue;
		const words = (x: string) => shownText(l.field, x, l.unit);
		if (here !== null) {
			w.kept.set(`${id}:${col}`, { model: name.trim(), label: l.label.replace(/ \([^()]*\)$/, ''), here: words(here), said: words(read.set) });
			continue;
		}
		await fieldSet('model', id, l, here, read.set, w.staffId, w.s);
		w.sets.set(l.label.replace(/ \([^()]*\)$/, '').toLowerCase(), (w.sets.get(l.label.replace(/ \([^()]*\)$/, '').toLowerCase()) ?? 0) + 1);
		w.undo.push({ t: 'models', id, col: `rf:${l.plugin}:${l.field.key}`, from: null, to: read.set });
		said.push(`${l.label.replace(/ \([^()]*\)$/, '')} on the model (none) → ${words(read.set)}`);
	}
	return said;
}
async function fieldNow(kind: RecordKind, id: number, l: LiveField, s?: Store): Promise<string | null> {
	const r = await get<{ value: string }>(
		sql`SELECT f.value FROM record_fields f JOIN ${sql.table(TABLE[kind])} r ON r.id = f.entity_id AND r.created_at = f.made WHERE f.plugin = ${l.plugin} AND f.field = ${l.field.key} AND f.entity = ${kind} AND f.entity_id = ${id}`,
		s
	);
	return r?.value ?? null;
}
async function fieldSet(kind: RecordKind, id: number, l: LiveField, from: string | null, to: string | null, staffId: number | null, s?: Store) {
	await fieldChanging(l, kind, id, from, to, staffId, s);
	await run(sql`DELETE FROM record_fields WHERE plugin = ${l.plugin} AND field = ${l.field.key} AND entity = ${kind} AND entity_id = ${id}`, s);
	if (to === null) return;
	const made = (await get<{ c: string }>(sql`SELECT created_at AS c FROM ${sql.table(TABLE[kind])} WHERE id = ${id}`, s))?.c;
	if (made) await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES (${l.plugin}, ${l.field.key}, ${kind}, ${id}, ${made}, ${to})`, s);
}
/**
 * Write a row's plugin cells to its record (checked already in walk()); returns what changed, in words.
 * @param w The walk: who, when, and what it has found so far.
 * @param r The row.
 * @param id The record it is about.
 * @returns What changed, in words.
 */
export async function rowExtras(w: Walk, r: SheetRow, id: number): Promise<string[]> {
	if (!w.extra) return [];
	const { kind, by } = w.extra;
	const said: string[] = [];
	for (const [col, l] of by) {
		const v = r.cells[col];
		if (v === undefined || v === '') continue;
		const read = v === CLEAR ? { clear: true as const } : readValue(l.field, v, false);
		if ('error' in read || 'leave' in read) continue;
		const to = 'set' in read ? read.set : emptied(l.field);
		const from = await fieldNow(kind, id, l, w.s);
		if ((from ?? startOf(l.field) ?? null) === to) continue;
		await fieldSet(kind, id, l, from, to, w.staffId, w.s);
		w.undo.push({ t: TABLE[kind] as UndoEntry['t'], id, col: `rf:${l.plugin}:${l.field.key}`, from, to });
		said.push(`${l.label} ${shownText(l.field, from ?? undefined, l.unit) || '(none)'} → ${shownText(l.field, to ?? undefined, l.unit) || '(none)'}`);
	}
	return said;
}

/**
 * Puts a row's links to pictures in the queue (picture-links.ts); nothing is fetched here.
 * @param w The walk: who, when, and what it has found so far.
 * @param r The row.
 * @param t The model or kit model they are of.
 * @param whenNone Only the first, and only for a model with no picture: an Items row speaks for one piece of it.
 * @returns What was asked for, in words. A link that can't be used is noted beside the plan; the row still comes in.
 */
export async function rowPictures(w: Walk, r: SheetRow, t: Target, whenNone = false): Promise<string[]> {
	const cell = r.cells.picture_link;
	if (!cell || cell === CLEAR) return [];
	w.pictures.facts ??= await linkFacts(w.s);
	const q = await queueLinks(t, cell, { staffId: w.staffId, import: w.imp, facts: w.pictures.facts, whenNone, now: w.now }, w.s);
	for (const site of q.sites) w.pictures.sites.set(site, (w.pictures.sites.get(site) ?? 0) + 1);
	w.pictures.left.push(...q.left.map((l) => ({ line: r.line, ...l })));
	const from = [...new Set(q.sites)].join(', ');
	return q.sites.length ? [`${q.sites.length === 1 ? 'a picture' : `${q.sites.length} pictures`} from ${from}`] : [];
}

// ---------- export ----------

/** The links a model's or kit model's pictures came by, for its export: brought in elsewhere, the pictures come along. */
async function linkCells(c: 'model_id' | 'kit_model_id', s?: Store): Promise<Map<number, string>> {
	const out = new Map<number, string>();
	for (const r of await all<{ id: number; url: string }>(
		sql`SELECT p.${sql.ref(c)} AS id, p.url FROM picture_links p LEFT JOIN model_pictures x ON x.id = p.picture_id
		    WHERE p.${sql.ref(c)} IS NOT NULL AND (p.state = 'waiting' OR x.id IS NOT NULL) ORDER BY coalesce(x.sort, 1000), p.id`,
		s
	)) out.set(Number(r.id), [out.get(Number(r.id)), r.url].filter(Boolean).join(' '));
	return out;
}

/**
 * A sheet with everything on file, as CSV. It can be changed and brought back.
 * @param k Which sheet.
 * @returns The file's text, its columns named as the import reads them.
 */
export async function exportSheet(k: SheetKey, s?: Store, staffId?: number | null): Promise<string> {
	const sheet = sheetFor(k);
	const ex = await sheetExtras(k, s, staffId);
	const head = [...sheet.columns.filter((c) => !c.importOnly).map((c) => c.key), ...(ex?.cols.map((c) => c.key) ?? [])];
	// Plugin columns go after the sheet's own, in the order of an id list kept beside the rows.
	const ids: number[] = [];
	const tz = (await readSettings(s)).timeZone;
	let rows: string[][] = [];
	if (k === 'categories') rows = (await all<{ name: string }>(sql`SELECT name FROM categories ORDER BY lower(name)`, s)).map((r) => [r.name]);
	else if (k === 'kit_models') {
		const links = await linkCells('kit_model_id', s);
		rows = (await all<{ id: number; name: string; main: string | null }>(
		sql`SELECT km.id, km.name, m.name AS main FROM kit_models km LEFT JOIN models m ON m.id = km.main_model_id ORDER BY lower(km.name)`, s
	)).map((r) => (ids.push(r.id), [r.name, r.main ?? '', links.get(Number(r.id)) ?? '']));
	}
	else if (k === 'models') {
		const links = await linkCells('model_id', s);
		const opts = new Map<number, Array<{ name: string; count: number | null }>>();
		for (const o of await all<{ model_id: number; name: string; on_hand: number; bulk: number }>(
			sql`SELECT o.model_id, o.name, o.on_hand, CASE WHEN m.tracking = 'bulk' THEN 1 ELSE 0 END AS bulk FROM model_options o JOIN models m ON m.id = o.model_id ORDER BY o.id`,
			s
		))
			opts.set(o.model_id, [...(opts.get(o.model_id) ?? []), { name: o.name, count: Number(o.bulk) ? Number(o.on_hand) : null }]);
		rows = (await all<{ id: number; name: string; category: string | null; description: string; tracking: string; on_hand: number; in_repair: number; option_label: string; place: string | null }>(
			sql`SELECT m.id, m.name, c.name AS category, m.description, m.tracking, m.on_hand, m.in_repair, m.option_label, l.name AS place
			    FROM models m LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN locations l ON l.id = m.location_id ORDER BY lower(m.name)`,
			s
		)).map((r) => {
			ids.push(r.id);
			const bulk = r.tracking === 'bulk';
			return [r.name, r.category ?? '', r.description, bulk ? 'counted' : 'items', bulk ? String(r.on_hand) : '', bulk ? String(r.in_repair) : '', optionsCell(r.option_label, opts.get(r.id) ?? []),
				bulk ? (r.place ?? '') : '', links.get(Number(r.id)) ?? ''
			];
		});
	}
	else if (k === 'kits')
		{
		const others = await allKitCodes(s);
		rows = (await all<{ id: number; code: string; name: string; km: string; status: string }>(
			sql`SELECT k.id, k.code, k.name, km.name AS km, k.status FROM kits k JOIN kit_models km ON km.id = k.kit_model_id ORDER BY lower(km.name), lower(k.name), k.code`,
			s
		)).map((r) => [r.code, r.name, r.km, r.status, codesText(others.get(Number(r.id)) ?? [])]);
	}
	else if (k === 'items') {
		const others = await allOtherCodes(s);
		rows = (await all<{
			id: number; code: string; model: string; category: string | null; serial: string; status: string; option: string | null;
			kit: string | null; main: number; location: string | null; notes: string
		}>(
			sql`SELECT i.id, i.code, m.name AS model, c.name AS category, i.serial, i.status, o.name AS option, k.code AS kit, CASE WHEN k.main_item_id = i.id THEN 1 ELSE 0 END AS main, l.name AS location, i.notes FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN locations l ON l.id = i.location_id ORDER BY lower(m.name), i.code`,
			s
		)).map((r) =>
			(ids.push(r.id), [
				r.code, r.model, r.category ?? '', r.serial, r.status, r.option ?? '', r.kit ?? '', Number(r.main) ? 'yes' : '', r.location ?? '',
				codesText(others.get(Number(r.id)) ?? []), r.notes
			]));
	}
	else if (k === 'borrowers')
		rows = (await all<{ id: number; name: string; email: string; phone: string; group_name: string; notes: string }>(
			sql`SELECT id, name, email, phone, group_name, notes FROM borrowers WHERE forgotten_at IS NULL ORDER BY id`, s
		)).map((r) => (ids.push(r.id), [String(r.id), r.name, r.email, r.phone, r.group_name, r.notes]));
	else {
		const emails = new Map<string, number>();
		for (const r of await all<{ e: string; n: number }>(sql`SELECT lower(email) AS e, count(*) AS n FROM borrowers WHERE email <> '' GROUP BY lower(email)`, s)) emails.set(r.e, r.n);
		const names = new Map<string, number>();
		for (const r of await all<{ e: string; n: number }>(sql`SELECT lower(name) AS e, count(*) AS n FROM borrowers GROUP BY lower(name)`, s)) names.set(r.e, r.n);
		const bs = await all<{ id: number; bid: number; email: string; name: string; pickup_at: string; return_at: string; status: string; note: string }>(
			sql`SELECT b.id, b.borrower_id AS bid, w.email, w.name, b.pickup_at, b.return_at, b.status, b.note FROM bookings b JOIN borrowers w ON w.id = b.borrower_id ORDER BY b.id`,
			s
		);
		const lines = await all<{ booking_id: number; model: string | null; km: string | null; qty: number; option: string | null; any: number }>(
			sql`SELECT l.booking_id, m.name AS model, km.name AS km, l.qty, o.name AS option,
			      CASE WHEN l.option_id IS NULL AND EXISTS (SELECT 1 FROM model_options x WHERE x.model_id = l.model_id) THEN 1 ELSE 0 END AS any
			    FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id ORDER BY l.booking_id, l.id`,
			s
		);
		const byBooking = new Map<number, typeof lines>();
		for (const l of lines) byBooking.set(l.booking_id, [...(byBooking.get(l.booking_id) ?? []), l]);
		for (const b of bs) {
			// The person by their unique email, else their unique name; a number only beside the name, so a file moved to
			// another program never lands on whoever has that number there.
			const who = b.email && emails.get(low(b.email)) === 1 ? b.email : names.get(low(b.name)) === 1 && b.name.trim() && !/^#|@/.test(b.name.trim()) ? b.name : `#${b.bid} ${b.name}`;
			const ls = byBooking.get(b.id) ?? [];
			const base = [String(b.id), who, whenText(b.pickup_at, tz), whenText(b.return_at, tz), b.status];
			if (!ls.length) rows.push([...base, b.note, '', '', '', '']);
			ls.forEach((l, i) => rows.push([...base, i === 0 ? b.note : '', l.model ?? '', l.km ?? '', l.option ?? (Number(l.any) ? 'any' : ''), String(l.qty)]));
		}
	}
	if (ex && ex.cols.length) {
		const vals = new Map<number, Record<string, string>>();
		for (const [id, v] of await valuesOf(ex.kind, ids, s)) vals.set(id, v);
		rows = rows.map((row, i) => [...row, ...[...ex.by.values()].map((l) => inputText(l.field, vals.get(ids[i])?.[l.name]))]);
	}
	return toCsv(head, rows);
}

/** How many rows an export of this sheet has (a booking has one row per line). */
export async function sheetRowCount(k: SheetKey, s?: Store): Promise<number> {
	const q =
		k === 'bookings'
			? sql`SELECT (SELECT count(*) FROM booking_lines) + (SELECT count(*) FROM bookings b WHERE NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id)) AS n`
			: sql`SELECT count(*) AS n FROM ${sql.table(k)}`;
	return Number((await get<{ n: number }>(q, s))?.n ?? 0);
}

// ---------- the walk ----------

/** What the walks through a sheet share: the import, who makes it, its problems, and what it wrote. */
export interface Walk {
	imp: number;
	staffId: number | null;
	tz: string;
	now: Date;
	rows: PlanRow[];
	problems: Problem[];
	undo: UndoEntry[];
	also: Map<string, number>;
	/** What the rows set on models that had none (a day rate), and on how many. */
	sets: Map<string, number>;
	/** The names of what a check adds on the way, so a near-twin of something already here is seen before Apply. */
	alsoNames: Map<string, string[]>;
	/** New items with no code and no serial: nothing can recognize them if the file comes in again. */
	noKey: number;
	countable: Map<string, { name: string; qty: number; counted: boolean }>;
	/** Columns plugins add to this sheet (a day rate on Models), by column key. */
	extra?: { kind: RecordKind; by: Map<string, LiveField> };
	/** Columns of an Items file that belong to the row's model, and what a model here keeps though the file says another. */
	onModel?: { by: Map<string, LiveField> };
	kept: Map<string, KeptOnModel>;
	/** Links to pictures the rows gave: how many are asked for, from which sites, and the ones that can't be. */
	pictures: { facts?: LinkFacts; sites: Map<string, number>; left: Array<{ line: number; said: string; why: string }> };
	s?: Store;
}
