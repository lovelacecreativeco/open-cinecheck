// Two records of one person made one (an old email, a name typed twice). Everything that belongs to the second moves to
// the first, found from the database's own catalog, so installed and switched-off plugins' tables count too; then the
// second is deleted. One transaction: all of it, or nothing. It can't be undone, so the page shows what moves first.
import { sql } from 'kysely';
import { NOTE_MAX } from '../sheets.ts';
import { all, audit, get, here, immediate, run, type Store } from './db.ts';
import { noteCombined } from './combined.ts';

/** A person's record, as the page that joins two shows it. */
export interface MergePerson { id: number; name: string; email: string; phone: string; group_name: string; notes: string; student_key: string | null; student_hint: string }
type Link = { tbl: string; col: string; gone: boolean };
const NAME = /^[a-z_][a-z0-9_]*$/i;

/** One of the two people, or undefined. */
export const personForMerge = (id: number, s?: Store) =>
	get<MergePerson>(sql`SELECT id, name, email, phone, group_name, notes, student_key, student_hint FROM borrowers WHERE id = ${id} AND forgotten_at IS NULL`, s);

/**
 * Every column that names a person: foreign keys to borrowers, and columns called borrower or borrower_id without one.
 * `gone`: rows that go with the person by the table's own rule (sign-ins, an order waiting for its email).
 * @returns The columns, by table.
 */
export async function personLinks(s?: Store): Promise<Link[]> {
	const st = await here(s);
	const pg = st.dialect === 'postgres';
	const fk = pg
		? await st.query<{ tbl: string; col: string; rule: string }>(
				`SELECT c.conrelid::regclass::text AS tbl, a.attname AS col, c.confdeltype AS rule FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
				 WHERE c.contype = 'f' AND c.confrelid = 'borrowers'::regclass AND array_length(c.conkey, 1) = 1`
			)
		: await st.query<{ tbl: string; col: string; rule: string }>(
			`SELECT m.name AS tbl, f."from" AS col, f.on_delete AS rule FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f."table" = 'borrowers'`
		);
	const named = pg
		? await st.query<{ tbl: string; col: string }>(
			`SELECT table_name AS tbl, column_name AS col FROM information_schema.columns WHERE table_schema = current_schema() AND column_name IN ('borrower', 'borrower_id') AND data_type IN ('integer', 'bigint')
			 AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE')`
		)
		: await st.query<{ tbl: string; col: string }>(
			`SELECT m.name AS tbl, c.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name IN ('borrower', 'borrower_id') AND upper(c.type) LIKE '%INT%'`
		);
	const out = new Map<string, Link>();
	for (const r of fk) out.set(`${r.tbl}.${r.col}`, { tbl: r.tbl, col: r.col, gone: r.rule === 'c' || r.rule.toUpperCase() === 'CASCADE' });
	for (const r of named) if (!out.has(`${r.tbl}.${r.col}`)) out.set(`${r.tbl}.${r.col}`, { ...r, gone: false });
	return [...out.values()].filter((l) => NAME.test(l.tbl) && NAME.test(l.col)).sort((a, b) => `${a.tbl}.${a.col}`.localeCompare(`${b.tbl}.${b.col}`));
}

/**
 * Unique rules of a table.
 * @param tbl The table.
 * @param st The database it is in.
 * @returns The columns each covers, and the condition it holds under (a partial index).
 */
export async function uniques(tbl: string, st: Store): Promise<Array<{ cols: string[]; where: string }>> {
	if (st.dialect === 'postgres') {
		const rows = await st.query<{ id: number; col: string | null; pred: string | null }>(
			`SELECT i.indexrelid::int AS id, a.attname AS col, pg_get_expr(i.indpred, i.indrelid) AS pred FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) k LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k
			 WHERE i.indrelid = ?::regclass AND i.indisunique`,
			[tbl]
		);
		const by = new Map<number, { cols: string[]; where: string; odd: boolean }>();
		for (const r of rows) {
			const x = by.get(r.id) ?? { cols: [], where: r.pred ?? '', odd: false };
			if (r.col) x.cols.push(r.col);
			else x.odd = true;
			by.set(r.id, x);
		}
		return [...by.values()].filter((x) => !x.odd);
	}
	const out = [];
	for (const i of await st.query<{ name: string; partial: number }>(`SELECT name, partial FROM pragma_index_list(?) WHERE "unique" = 1`, [tbl])) {
		const cols = (await st.query<{ name: string | null }>(`SELECT name FROM pragma_index_info(?)`, [i.name])).map((c) => c.name);
		if (cols.some((c) => !c)) continue;
		const text = Number(i.partial) ? (await st.query<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?`, [i.name]))[0]?.sql ?? '' : '';
		out.push({ cols: cols as string[], where: /\bWHERE\b([\s\S]+)$/i.exec(text)?.[1].trim() ?? '' });
	}
	return out;
}

/** What a table is to the person reading: the plugin it belongs to, or the core's word. */
export const tableWords = (tbl: string, plugins: ReadonlyArray<{ id: string; name: string }>): string => {
	if (tbl === 'bookings') return 'Bookings';
	const p = plugins.filter((x) => tbl.startsWith(`p_${x.id.replace(/-/g, '_')}_`)).sort((a, b) => b.id.length - a.id.length)[0];
	return p?.name ?? tbl.replace(/^p_/, '').replace(/_/g, ' ');
};

/** What would move, by table, for the page that asks. */
export async function mergePreview(from: number, plugins: ReadonlyArray<{ id: string; name: string }>, s?: Store): Promise<Array<{ what: string; n: number }>> {
	const st = await here(s);
	const by = new Map<string, number>();
	for (const l of await personLinks(st)) {
		if (l.gone) continue;
		const n = Number((await st.query<{ n: number }>(`SELECT count(*) AS n FROM "${l.tbl}" WHERE "${l.col}" = ?`, [from]))[0]?.n ?? 0);
		const w = tableWords(l.tbl, plugins);
		if (n) by.set(w, (by.get(w) ?? 0) + n);
	}
	return [...by].map(([what, n]) => ({ what, n }));
}

/** How many records moved over, or why nothing was changed. */
export type MergeAnswer = { ok: true; moved: number } | { ok: false; message: string };

/**
 * Make `from` part of `keep`. What `keep` has wins; what it is missing comes from the other. Notes are joined.
 * @param keep The record that stays.
 * @param from The record that goes.
 * @param plugins Their names, to say whose table stands in the way.
 * @returns How many rows moved, or why it can't be done. Nothing has changed then.
 */
export async function mergePeople(keep: number, from: number, staffId: number | null, plugins: ReadonlyArray<{ id: string; name: string }> = [], s?: Store): Promise<MergeAnswer> {
	if (keep === from) return { ok: false, message: 'That is the same record. Choose the other one.' };
	return immediate(async (): Promise<MergeAnswer> => {
		const st = await here(s);
		const a = await personForMerge(keep, s);
		const b = await personForMerge(from, s);
		if (!a || !b) return { ok: false, message: 'One of them isn’t on file any more.' };
		const links = (await personLinks(s)).filter((l) => !l.gone);

		// Two of a thing a person has only one of (both checked in to a lab, both a CRM contact): said before anything moves.
		// The same membership twice (both in one class) is one membership.
		const drops: Array<{ l: Link; rest: string[] }> = [];
		for (const l of links) {
			for (const u of await uniques(l.tbl, st)) {
				if (!u.cols.includes(l.col) || u.cols.some((c) => !NAME.test(c))) continue;
				const rest = u.cols.filter((c) => c !== l.col);
				const both = Number(
					(await st.query<{ n: number }>(
						`SELECT count(*) AS n FROM (SELECT * FROM "${l.tbl}"${u.where ? ` WHERE ${u.where}` : ''}) x JOIN (SELECT * FROM "${l.tbl}"${u.where ? ` WHERE ${u.where}` : ''}) y ON ${rest.map((c) => `x."${c}" = y."${c}" AND `).join('')}x."${l.col}" = ? AND y."${l.col}" = ?`,
						[from, keep]
					))[0]?.n ?? 0
				);
				if (!both) continue;
				if (!rest.length || u.where) return {
					ok: false,
					message: `Both have something of their own under ${tableWords(l.tbl, plugins)}, where a person can have only one. Clear one of them there first, then merge.`
				};
				drops.push({ l, rest });
			}
		}
		for (const d of drops) await st.exec(
			`DELETE FROM "${d.l.tbl}" WHERE "${d.l.col}" = ? AND EXISTS (SELECT 1 FROM "${d.l.tbl}" y WHERE y."${d.l.col}" = ? AND ${d.rest.map((c) => `y."${c}" = "${d.l.tbl}"."${c}"`).join(' AND ')})`,
			[from, keep]
		);

		let moved = 0;
		for (const l of links) moved += (await st.exec(`UPDATE "${l.tbl}" SET "${l.col}" = ? WHERE "${l.col}" = ?`, [keep, from])).changes;

		// Details kept on people: the kept record's answers win, the other's fill the blanks (stamped as the kept person's).
		const made = (await get<{ created_at: string }>(sql`SELECT created_at FROM borrowers WHERE id = ${keep}`, s))!.created_at;
		await run(
			sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT f.plugin, f.field, 'borrower', ${keep}, ${made}, f.value FROM record_fields f
			    WHERE f.entity = 'borrower' AND f.entity_id = ${from} AND NOT EXISTS (SELECT 1 FROM record_fields k WHERE k.entity = 'borrower' AND k.entity_id = ${keep} AND k.plugin = f.plugin AND k.field = f.field)`,
			s
		);
		await run(sql`DELETE FROM record_fields WHERE entity = 'borrower' AND entity_id = ${from}`, s);
		await run(sql`DELETE FROM borrowers WHERE id = ${from}`, s);
		const notes = [a.notes, b.notes].map((n) => n.trim()).filter((n, i, x) => n && x.indexOf(n) === i).join('\n').slice(0, NOTE_MAX);
		const id = a.student_key ? a : b;
		await run(
			sql`UPDATE borrowers SET email = ${a.email || b.email}, phone = ${a.phone || b.phone}, group_name = ${a.group_name || b.group_name}, notes = ${notes}, student_key = ${id.student_key}, student_hint = ${id.student_hint} WHERE id = ${keep}`,
			s
		);
		await noteCombined('borrower', from, keep, '', s);
		await audit('borrowers_merged', 'borrower', keep, { from, moved }, staffId, s);
		return { ok: true, moved };
	}, s);
}

/** People to merge with, by name, email or number: never the one being kept. */
export const mergeCandidates = (q: string, keep: number, s?: Store) =>
	all<{ id: number; name: string; email: string; group_name: string }>(
		sql`SELECT id, name, email, group_name FROM borrowers WHERE id <> ${keep} AND forgotten_at IS NULL AND (lower(name) LIKE ${`%${q.toLowerCase()}%`} OR lower(email) LIKE ${`%${q.toLowerCase()}%`}) ORDER BY lower(name), id LIMIT 20`,
		s
	);
