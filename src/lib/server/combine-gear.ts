// Two records of the same gear made one: a model typed two ways, or two kinds of kit that are one kind. Everything that
// names the second names the first after it: items, bookings past and coming, prices, pictures, what plugins keep. It
// is found from the database's own catalog and from what each plugin says it keeps (`gearColumns`), so a plugin that is
// switched off counts too. One transaction: all of it, or nothing. It can't be undone, so the page shows it first.
import { sql } from 'kysely';
import type { GearColumn } from '../plugin-api.ts';
import { all, audit, get, here, immediate, nowIso, run, type Store } from './db.ts';
import { noteCombined } from './combined.ts';
import { fieldsOn, type LiveField } from './record-fields.ts';
import { startOf } from '../record-fields.ts';
import { tableWords, uniques } from './merge-people.ts';
import { MAX_OPTIONS } from './stock.ts';

/** What can be combined. */
export type GearKind = 'model' | 'kit_model';
/** A plugin, as far as this needs it. */
export interface KeepsGear { id: string; name: string; gearColumns?: readonly GearColumn[] }
/** A record that may be combined, as the page shows it. */
export interface CombineSide { id: number; name: string; category: string; tracking: 'serial' | 'bulk'; pieces: number; bookings: number; pictures: number }
/** What moved, or why nothing did. */
export type CombineAnswer = { ok: true; id: number; name: string; moved: number } | { ok: false; message: string; field?: 'name' | 'with' };

const KINDS = {
	model: { table: 'models', column: 'model_id', letter: 'm', word: 'model' },
	kit_model: { table: 'kit_models', column: 'kit_model_id', letter: 'k', word: 'kit model' }
} as const;
const NAME = /^[a-z_][a-z0-9_]*$/i;
/** Tables done by hand below, or that only remember. */
const APART = new Set(['booking_lines', 'model_options', 'combined_records']);
type Link = { tbl: string; col: string };

/**
 * One of the two, with what a person tells them apart by.
 * @param kind A model, or a kind of kit.
 * @param id Its id.
 * @returns Undefined when there is no such record.
 */
export async function sideOf(kind: GearKind, id: number, s?: Store): Promise<CombineSide | undefined> {
	const r = kind === 'model'
		? await get<CombineSide>(
				sql`SELECT m.id, m.name, coalesce(c.name, '') AS category, m.tracking,
				           CASE WHEN m.tracking = 'bulk' THEN m.on_hand + (SELECT coalesce(sum(o.on_hand), 0) FROM model_options o WHERE o.model_id = m.id) ELSE (SELECT count(*) FROM items i WHERE i.model_id = m.id) END AS pieces,
				           (SELECT count(DISTINCT l.booking_id) FROM booking_lines l WHERE l.model_id = m.id) AS bookings, (SELECT count(*) FROM model_pictures p WHERE p.model_id = m.id) AS pictures
				    FROM models m LEFT JOIN categories c ON c.id = m.category_id WHERE m.id = ${id}`,
				s
			)
		: await get<CombineSide>(
				sql`SELECT k.id, k.name, '' AS category, 'serial' AS tracking, (SELECT count(*) FROM kits x WHERE x.kit_model_id = k.id) AS pieces,
				           (SELECT count(DISTINCT l.booking_id) FROM booking_lines l WHERE l.kit_model_id = k.id) AS bookings, (SELECT count(*) FROM model_pictures p WHERE p.kit_model_id = k.id) AS pictures
				    FROM kit_models k WHERE k.id = ${id}`,
				s
			);
	return r && { ...r, id: Number(r.id), pieces: Number(r.pieces), bookings: Number(r.bookings), pictures: Number(r.pictures) };
}

/** Columns that name a record of this table: its foreign keys, and whole-number columns of the usual name without one. */
async function linksTo(table: 'models' | 'kit_models' | 'model_options', column: string, st: Store): Promise<Link[]> {
	const pg = st.dialect === 'postgres';
	const fk = pg
		? await st.query<Link>(
				`SELECT c.conrelid::regclass::text AS tbl, a.attname AS col FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
				 WHERE c.contype = 'f' AND c.confrelid = '${table}'::regclass AND array_length(c.conkey, 1) = 1`
			)
		: await st.query<Link>(`SELECT m.name AS tbl, f."from" AS col FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f."table" = ?`, [table]);
	const named = pg
		? await st.query<Link>(
			// Tables only: a view (an old name kept for a table that moved) lists columns too, and can't be changed.
			`SELECT table_name AS tbl, column_name AS col FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = ? AND data_type IN ('integer', 'bigint')
			 AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE')`,
			[column]
		)
		: await st.query<Link>(`SELECT m.name AS tbl, c.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name = ? AND upper(c.type) LIKE '%INT%'`, [column]);
	const by = new Map([...fk, ...named].map((l) => [`${l.tbl}.${l.col}`, l]));
	return [...by.values()].filter((l) => NAME.test(l.tbl) && NAME.test(l.col) && !APART.has(l.tbl)).sort((a, b) => `${a.tbl}.${a.col}`.localeCompare(`${b.tbl}.${b.col}`));
}

/** What plugins say they keep, of the tables that are there. */
async function declared(plugins: readonly KeepsGear[], st: Store): Promise<GearColumn[]> {
	const there = new Set(
		(await st.query<{ name: string }>(
			st.dialect === 'postgres' ? `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'` : `SELECT name FROM sqlite_master WHERE type = 'table'`
		)).map((r) => r.name)
	);
	return plugins.flatMap((p) => (p.gearColumns ?? []).filter((c) => there.has(c.table) && [c.table, c.column, c.kind?.column, c.made, c.add?.column].every((n) => n === undefined || NAME.test(n))));
}

/**
 * One value of a column made another. Where a rule allows only one row of the two, the row that already has the new
 * value stays: with `add`, what the other one counted is added to it.
 * @param l The column.
 * @param from The value that goes.
 * @param to The value that stands for it.
 * @param st The database, inside the transaction.
 * @param add A count to add up, and the most it may be.
 * @param only A condition every row must meet, for a column that names more than one kind of thing.
 * @returns How many rows changed.
 */
async function moveValue(l: Link, from: string | number, to: string | number, st: Store, add?: { column: string; most?: number }, only?: { column: string; is: string }): Promise<number> {
	const mine = only ? ` AND "${only.column}" = '${only.is.replaceAll("'", "''")}'` : '';
	let n = 0;
	for (const u of await uniques(l.tbl, st)) {
		if (!u.cols.includes(l.col) || u.cols.some((c) => !NAME.test(c))) continue;
		const rest = u.cols.filter((c) => c !== l.col), cond = `${mine}${u.where ? ` AND (${u.where})` : ''}`;
		// A partial rule (one open entry a person) is about the rows it covers, so both of the two must be covered.
		const same = rest.map((c) => ` AND y."${c}" = "${l.tbl}"."${c}"`).join('') + (u.where ? ` AND (${u.where})` : '');
		if (add) {
			const sum = `"${add.column}" + (SELECT sum(y."${add.column}") FROM "${l.tbl}" y WHERE y."${l.col}" = ?${same})`;
			await st.exec(
				`UPDATE "${l.tbl}" SET "${add.column}" = ${add.most ? `CASE WHEN ${sum} > ${Math.floor(add.most)} THEN ${Math.floor(add.most)} ELSE ${sum} END` : sum} WHERE "${l.col}" = ?${cond} AND EXISTS (SELECT 1 FROM "${l.tbl}" y WHERE y."${l.col}" = ?${same})`,
				add.most ? [from, from, to, from] : [from, to, from]
			);
		}
		n += (await st.exec(`DELETE FROM "${l.tbl}" WHERE "${l.col}" = ?${cond} AND EXISTS (SELECT 1 FROM "${l.tbl}" y WHERE y."${l.col}" = ?${same})`, [from, to])).changes;
	}
	return n + (await st.exec(`UPDATE "${l.tbl}" SET "${l.col}" = ? WHERE "${l.col}" = ?${mine}`, [to, from])).changes;
}

/** What one record became, for words and lists that name gear by a key. */
interface Moves { kind: GearKind; from: number; to: number; options: Map<number, number>; lines: Map<number, number> }
const newTarget = (m: Moves, t: string): string => {
	const x = /^([mk])(\d+)(?:o(\d+))?$/.exec(t);
	if (!x || x[1] !== KINDS[m.kind].letter || Number(x[2]) !== m.from) return t;
	return `${x[1]}${m.to}${x[3] ? `o${m.options.get(Number(x[3])) ?? x[3]}` : ''}`;
};
/** What a kept list's entry is for, and what it counts. */
const NAMES = ['modelId', 'optionId', 'kitModelId', 'target', 'key', 'line'], COUNTS = ['qty', 'n'];
/** The same list with the ids changed: `modelId`, `optionId`, `kitModelId`, `target` or `key`, and `line` (a booking's
 *  line). Two entries that are for the same thing now are one, with their counts added. */
function newJson(m: Moves, v: unknown): unknown {
	if (Array.isArray(v)) {
		const out: unknown[] = [], by = new Map<string, Record<string, unknown>>();
		for (const x of v.map((y) => newJson(m, y))) {
			const o = x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
			const count = o && COUNTS.find((k) => typeof o[k] === 'number');
			const id = o && count && NAMES.some((k) => o[k] !== undefined) ? JSON.stringify(NAMES.map((k) => o[k] ?? null)) : null;
			const had = id ? by.get(id) : undefined;
			if (had && count) had[count] = Number(had[count]) + Number(o![count]);
			else {
				out.push(x);
				if (id) by.set(id, o!);
			}
		}
		return out;
	}
	if (!v || typeof v !== 'object') return v;
	return Object.fromEntries(
		Object.entries(v).map(([k, x]) => [
			k,
			(k === 'modelId' && m.kind === 'model') || (k === 'kitModelId' && m.kind === 'kit_model') ? (Number(x) === m.from && x !== null ? m.to : x)
			: k === 'optionId' && typeof x === 'number' ? (m.options.get(x) ?? x)
			: k === 'line' && typeof x === 'number' ? (m.lines.get(x) ?? x)
			: (k === 'target' || k === 'key') && typeof x === 'string' ? newTarget(m, x)
			: newJson(m, x)
		])
	);
}
const reread = (raw: string, f: (v: unknown) => unknown) => {
	try {
		return JSON.stringify(f(JSON.parse(raw)));
	} catch {
		return raw;
	}
};

/** Moves what one plugin column says. */
async function moveDeclared(c: GearColumn, m: Moves, made: string, st: Store): Promise<number> {
	const l = { tbl: c.table, col: c.column };
	if (c.as === 'id') {
		const is = c.kind?.[m.kind];
		if (!is) return 0;
		const n = await moveValue(l, m.from, m.to, st, c.add, { column: c.kind!.column, is });
		if (c.made) await st.exec(`UPDATE "${c.table}" SET "${c.made}" = ? WHERE "${c.column}" = ? AND "${c.kind!.column}" = ?`, [made, m.to, is]);
		return n;
	}
	let n = 0;
	for (const { v } of await st.query<{ v: string }>(`SELECT DISTINCT "${c.column}" AS v FROM "${c.table}" WHERE "${c.column}" IS NOT NULL`)) {
		const now = c.as === 'target' ? newTarget(m, v) : reread(v, (x) => newJson(m, x));
		if (now !== (c.as === 'target' ? v : reread(v, (x) => x))) n += c.as === 'target'
			? await moveValue(l, v, now, st, c.add)
			: (await st.exec(`UPDATE "${c.table}" SET "${c.column}" = ? WHERE "${c.column}" = ?`, [now, v])).changes;
	}
	return n;
}

const CORE_WORDS: Record<string, string> = {
	items: 'Items', kits: 'Kits', booking_lines: 'Bookings', model_pictures: 'Pictures', picture_links: 'Links to pictures', model_options: 'Options', kit_contents: 'Kit lists',
	kit_models: 'Main item of a kit model', bulk_moves: 'Counted in and out', model_codes: 'Old labels'
};
/**
 * What would move, by where it is kept, for the page that asks.
 * @param kind What it is.
 * @param from The record that would go.
 * @param plugins Every plugin, on or off.
 * @returns Each place in words, with how many records there name it.
 */
export async function combinePreview(kind: GearKind, from: number, plugins: readonly KeepsGear[], s?: Store): Promise<Array<{ what: string; n: number }>> {
	const st = await here(s), k = KINDS[kind], by = new Map<string, number>();
	const count = async (tbl: string, where: string, p: unknown[]) => {
		const n = Number((await st.query<{ n: number }>(`SELECT count(*) AS n FROM "${tbl}" WHERE ${where}`, p))[0]?.n ?? 0);
		const w = CORE_WORDS[tbl] ?? tableWords(tbl, plugins);
		if (n) by.set(w, (by.get(w) ?? 0) + n);
	};
	await count('booking_lines', `${k.column} = ?`, [from]);
	const links = await linksTo(k.table, k.column, st), done = new Set(links.map((l) => l.tbl));
	for (const l of links) await count(l.tbl, `"${l.col}" = ?`, [from]);
	if (kind === 'model') await count('model_options', 'model_id = ?', [from]);
	for (const c of await declared(plugins, st)) {
		if (done.has(c.table) || c.as === 'json') continue;
		if (c.as === 'id' && c.kind?.[kind]) await count(c.table, `"${c.column}" = ? AND "${c.kind.column}" = ?`, [from, c.kind[kind]]);
		if (c.as === 'target') await count(c.table, `("${c.column}" = ? OR "${c.column}" LIKE ?)`, [k.letter + from, `${k.letter}${from}o%`]);
	}
	return [...by].map(([what, n]) => ({ what, n }));
}

/** Why these two can't be one, or null. */
export function combineProblem(kind: GearKind, a: CombineSide | undefined, b: CombineSide | undefined): string | null {
	const word = KINDS[kind].word;
	if (!a || !b) return `One of them isn’t in the catalog any more.`;
	if (a.id === b.id) return `That is the same ${word}. Choose the other one.`;
	if (a.tracking !== b.tracking) return `${a.tracking === 'bulk' ? a.name : b.name} is counted and ${a.tracking === 'bulk' ? b.name : a.name} has a label on each piece, so they can’t be one. Change how one of them is kept first.`;
	return null;
}

/** The lines of one booking that would now be two lines of the same thing become one, with its scans and its count. */
async function moveBookings(m: Moves, st: Store): Promise<number> {
	const col = KINDS[m.kind].column;
	const lines = await st.query<{ id: number; booking_id: number; qty: number; option_id: number | null }>(
		`SELECT id, booking_id, qty, option_id FROM booking_lines WHERE ${col} = ? ORDER BY id`, [m.from]
	);
	for (const l of lines) {
		const option = l.option_id === null ? null : (m.options.get(Number(l.option_id)) ?? Number(l.option_id));
		const into = (await st.query<{ id: number }>(
			`SELECT id FROM booking_lines WHERE booking_id = ? AND ${col} = ? AND coalesce(option_id, 0) = ? ORDER BY id LIMIT 1`,
			[l.booking_id, m.to, option ?? 0]
		))[0];
		if (!into) {
			await st.exec(`UPDATE booking_lines SET ${col} = ?, option_id = ? WHERE id = ?`, [m.to, option, l.id]);
			continue;
		}
		for (const t of ['assignments', 'bulk_moves']) await st.exec(`UPDATE ${t} SET line_id = ? WHERE line_id = ?`, [into.id, l.id]);
		await st.exec(`UPDATE booking_lines SET qty = qty + ? WHERE id = ?`, [Number(l.qty), into.id]);
		await st.exec(`DELETE FROM booking_lines WHERE id = ?`, [l.id]);
		m.lines.set(Number(l.id), Number(into.id));
	}
	return lines.length;
}

/** Options of the one that goes: one with the same name is that option, any other comes along. */
async function moveOptions(m: Moves, s?: Store): Promise<string | null> {
	const of = (id: number) =>
		all<{ id: number; name: string; on_hand: number; in_repair: number; code: string | null }>(sql`SELECT id, name, on_hand, in_repair, code FROM model_options WHERE model_id = ${id} ORDER BY id`, s);
	const has = await of(m.to), comes = await of(m.from);
	const twin = (name: string) => has.find((h) => h.name.trim().toLowerCase() === name.trim().toLowerCase());
	if (has.length + comes.filter((o) => !twin(o.name)).length > MAX_OPTIONS) return `Together they have more than ${MAX_OPTIONS} options, the most a model can have. Remove some first.`;
	for (const o of comes) {
		const t = twin(o.name);
		if (!t) {
			await run(sql`UPDATE model_options SET model_id = ${m.to} WHERE id = ${o.id}`, s);
			continue;
		}
		m.options.set(Number(o.id), Number(t.id));
		await run(sql`UPDATE model_options SET on_hand = on_hand + ${o.on_hand}, in_repair = in_repair + ${o.in_repair} WHERE id = ${t.id}`, s);
	}
	return null;
}

/**
 * Makes `from` part of `keep`. What the kept one says of itself wins; what it leaves blank comes from the other.
 * @param kind A model, or a kind of kit.
 * @param keep The record that stays.
 * @param from The record that goes.
 * @param name What the one record is called from now on; the kept one's name when left out.
 * @param staffId Who did it.
 * @param plugins Every plugin, on or off, for what they keep.
 * @returns How many records moved, or why it can't be done. Nothing has changed then.
 */
export async function combineGear(kind: GearKind, keep: number, from: number, name: string | null, staffId: number | null, plugins: readonly KeepsGear[], s?: Store): Promise<CombineAnswer> {
	const k = KINDS[kind];
	class Stop extends Error {}
	try {
		return await immediate(async (): Promise<CombineAnswer> => {
			const st = await here(s);
			const a = await sideOf(kind, keep, s), b = await sideOf(kind, from, s);
			const why = combineProblem(kind, a, b);
			if (why) return { ok: false, message: why, field: 'with' };
			const called = (name ?? a!.name).trim().replace(/\s+/g, ' ').slice(0, 120);
			if (!called) return { ok: false, message: 'Say what it is called.', field: 'name' };
			if (await get(
				sql`SELECT 1 AS x FROM ${sql.table(k.table)} WHERE lower(name) = lower(${called}) AND id NOT IN (${keep}, ${from})`, s
			)) return { ok: false, message: `Another ${k.word} is already called ${called}.`, field: 'name' };
			const m: Moves = { kind, from, to: keep, options: new Map(), lines: new Map() };
			if (kind === 'model') {
				const no = await moveOptions(m, s);
				if (no) throw new Stop(no);
			}
			let moved = await moveBookings(m, st);
			for (const c of await declared(plugins, st)) moved += await moveDeclared(
				c, m, (await get<{ at: string }>(sql`SELECT created_at AS at FROM ${sql.table(k.table)} WHERE id = ${keep}`, s))!.at, st
			);

			// Pictures come after the ones there are; the same picture twice is one.
			const col = sql.ref(k.column);
			await run(sql`DELETE FROM model_pictures WHERE ${col} = ${from} AND hash IN (SELECT hash FROM model_pictures WHERE ${col} = ${keep})`, s);
			await run(sql`UPDATE model_pictures SET sort = sort + 1 + (SELECT coalesce(max(p.sort), 0) FROM model_pictures p WHERE p.${col} = ${keep}) WHERE ${col} = ${from}`, s);
			// What a kit of the kept kind should hold is its own list; only when it has none is the other's taken.
			if (kind === 'kit_model' && (await get(sql`SELECT 1 AS x FROM kit_contents WHERE kit_model_id = ${keep}`, s))) await run(sql`DELETE FROM kit_contents WHERE kit_model_id = ${from}`, s);
			for (const l of await linksTo(k.table, k.column, st)) moved += await moveValue(l, from, keep, st, l.tbl === 'kit_contents' && kind === 'model' ? { column: 'qty', most: 999 } : undefined);
			if (kind === 'model') {
				const optionLinks = await linksTo('model_options', 'option_id', st);
				for (const [old, now] of m.options) for (const l of optionLinks) await moveValue(l, old, now, st);
			}

			// Labels of counted gear are on the bin already: they go on meaning this.
			if (kind === 'model') {
				const codes = await all<{ code: string; option_id: number | null }>(
					sql`SELECT code, NULL AS option_id FROM models WHERE id = ${from} AND code IS NOT NULL UNION ALL SELECT code, id AS option_id FROM model_options WHERE model_id = ${from} AND code IS NOT NULL`,
					s
				);
				const counts = (await get<{ on_hand: number; in_repair: number }>(sql`SELECT on_hand, in_repair FROM models WHERE id = ${from}`, s))!;
				await run(sql`DELETE FROM model_options WHERE model_id = ${from}`, s);
				for (const c of codes) await run(
					sql`INSERT INTO model_codes (code, model_id, option_id) VALUES (${c.code.toUpperCase()}, ${keep}, ${c.option_id === null ? null : (m.options.get(Number(c.option_id)) ?? null)})`,
					s
				);
				await run(
					sql`UPDATE models SET on_hand = on_hand + ${counts.on_hand}, in_repair = in_repair + ${counts.in_repair},
					    category_id = coalesce(category_id, (SELECT f.category_id FROM models f WHERE f.id = ${from})),
					    location_id = coalesce(location_id, (SELECT f.location_id FROM models f WHERE f.id = ${from})),
					    description = CASE WHEN trim(description) = '' THEN (SELECT f.description FROM models f WHERE f.id = ${from}) ELSE description END,
					    option_label = CASE WHEN option_label = '' THEN (SELECT f.option_label FROM models f WHERE f.id = ${from}) ELSE option_label END WHERE id = ${keep}`,
					s
				);
				await run(sql`DELETE FROM rules WHERE scope = 'model' AND scope_id = ${from} AND rule IN (SELECT rule FROM rules WHERE scope = 'model' AND scope_id = ${keep})`, s);
				await run(sql`UPDATE rules SET scope_id = ${keep} WHERE scope = 'model' AND scope_id = ${from}`, s);
				// Who may borrow it: the kept model's groups, or else the other's.
				if (await get(sql`SELECT 1 AS x FROM lent_only WHERE scope = 'model' AND scope_id = ${keep}`, s)) await run(sql`DELETE FROM lent_only WHERE scope = 'model' AND scope_id = ${from}`, s);
				else await run(sql`UPDATE lent_only SET scope_id = ${keep} WHERE scope = 'model' AND scope_id = ${from}`, s);
			} else await run(sql`UPDATE kit_models SET main_model_id = coalesce(main_model_id, (SELECT f.main_model_id FROM kit_models f WHERE f.id = ${from})) WHERE id = ${keep}`, s);

			// Details plugins and the program keep on it: the kept record's answers win, the other's fill the blanks. A tick that
			// starts on and that nobody took off the kept one is an answer: it stays on.
			const onThere: LiveField[] = [];
			for (const f of (await fieldsOn(kind, s)).filter((x) => startOf(x.field)))
				if (!(await get(sql`SELECT 1 AS x FROM record_fields WHERE plugin = ${f.plugin} AND field = ${f.field.key} AND entity = ${kind} AND entity_id = ${keep}`, s))) onThere.push(f);
			await run(
				sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT f.plugin, f.field, ${kind}, ${keep}, t.created_at, f.value FROM record_fields f JOIN ${sql.table(k.table)} t ON t.id = ${keep}
				    JOIN ${sql.table(k.table)} o ON o.id = ${from} AND o.created_at = f.made
				    WHERE f.entity = ${kind} AND f.entity_id = ${from} AND NOT EXISTS (SELECT 1 FROM record_fields h WHERE h.entity = ${kind} AND h.entity_id = ${keep} AND h.plugin = f.plugin AND h.field = f.field)`,
				s
			);
			await run(sql`DELETE FROM record_fields WHERE entity = ${kind} AND entity_id = ${from}`, s);
			for (const f of onThere) await run(sql`DELETE FROM record_fields WHERE plugin = ${f.plugin} AND field = ${f.field.key} AND entity = ${kind} AND entity_id = ${keep} AND value = '0'`, s);
			await run(sql`DELETE FROM ${sql.table(k.table)} WHERE id = ${from}`, s);
			await run(sql`UPDATE ${sql.table(k.table)} SET name = ${called} WHERE id = ${keep}`, s);
			// Its old name too, when the one is called something else now: a spreadsheet may still say it.
			for (const [old, now] of m.options) await noteCombined('option', old, now, '', s);
			await noteCombined(kind, from, keep, b!.name, s);
			if (a!.name.toLowerCase() !== called.toLowerCase()) await run(
				sql`INSERT INTO combined_records (kind, old_id, new_id, name, combined_at) VALUES (${kind}, ${keep}, ${keep}, ${a!.name}, ${nowIso()})`,
				s
			);
			await audit(kind === 'model' ? 'models_combined' : 'kit_models_combined', kind, keep, { from, was: b!.name, moved }, staffId, s);
			return { ok: true, id: keep, name: called, moved };
		}, s);
	} catch (e) {
		if (e instanceof Stop) return { ok: false, message: e.message, field: 'with' };
		throw e;
	}
}

const words = (n: string) => new Set(n.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)));
/** How alike two names are, from 0 to 1: the share of their words they have in common, or that they are written the same
 *  but for spaces and signs. */
export function likeness(a: string, b: string): number {
	const x = words(a), y = words(b);
	if ([...x].sort().join('') === [...y].sort().join('') || a.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) return 1;
	const both = [...x].filter((w) => y.has(w)).length;
	return both / (x.size + y.size - both || 1);
}

/** Records to combine with this one, by name: with no words, the ones whose names are most alike. */
export async function combineChoices(kind: GearKind, keep: number, q: string, s?: Store): Promise<Array<{ id: number; name: string }>> {
	const mine = await sideOf(kind, keep, s);
	if (!mine) return [];
	const rows = kind === 'model'
		? await all<{ id: number; name: string }>(sql`SELECT id, name FROM models WHERE id <> ${keep} AND tracking = ${mine.tracking} ORDER BY lower(name), id`, s)
		: await all<{ id: number; name: string }>(sql`SELECT id, name FROM kit_models WHERE id <> ${keep} ORDER BY lower(name), id`, s);
	const ask = q.trim().toLowerCase();
	return (ask
		? rows.filter((r) => r.name.toLowerCase().includes(ask)).slice(0, 20)
		: rows.map((r) => ({ r, n: likeness(mine.name, r.name) })).filter((x) => x.n >= 0.5).sort((x, y) => y.n - x.n).slice(0, 8).map((x) => x.r)).map((r) => ({ id: Number(r.id), name: r.name }));
}
