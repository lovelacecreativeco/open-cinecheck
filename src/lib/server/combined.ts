// What became of a record that was made part of another (combine-gear.ts, merge-people.ts), so an old link, an old
// spreadsheet and a program that kept its id find the one that stands for it.
import { sql } from 'kysely';
import { all, get, nowIso, run, type Store } from './db.ts';

/** What can be made part of another of its kind. */
export type CombinedKind = 'model' | 'kit_model' | 'option' | 'borrower';
const TABLES = { model: 'models', kit_model: 'kit_models', option: 'model_options', borrower: 'borrowers' } as const;

/**
 * Writes down that one record is part of another now. One that was made part of the first before follows it.
 * @param kind What they are.
 * @param from The record that went.
 * @param to The record that stands for it.
 * @param name What it was called, or '' for a person: nothing of a merged person is kept here but the number.
 */
export async function noteCombined(kind: CombinedKind, from: number, to: number, name: string, s?: Store): Promise<void> {
	await run(sql`UPDATE combined_records SET new_id = ${to} WHERE kind = ${kind} AND new_id = ${from}`, s);
	await run(sql`INSERT INTO combined_records (kind, old_id, new_id, name, combined_at) VALUES (${kind}, ${from}, ${to}, ${name}, ${nowIso()})`, s);
}

/**
 * The record that stands for one that was combined into another, or null: for an old link or a kept id.
 * @param made When the record you mean was made. The database gives a number out again: a newer record that has it now
 * is another one, and what the old one became is still found.
 */
export async function combinedInto(kind: CombinedKind, oldId: number, s?: Store, made = ''): Promise<{ id: number; name: string } | null> {
	const t = sql.table(TABLES[kind]);
	if (!Number.isInteger(oldId) || (await get(sql`SELECT 1 AS x FROM ${t} WHERE id = ${oldId} AND ${made && kind !== 'option' ? sql`created_at = ${made}` : sql`1 = 1`}`, s))) return null;
	const r = await get<{ id: number; name: string }>(
		sql`SELECT t.id, t.name FROM combined_records c JOIN ${t} t ON t.id = c.new_id WHERE c.kind = ${kind} AND c.old_id = ${oldId} AND c.combined_at >= ${made} ORDER BY ${made ? sql`c.id` : sql`c.id DESC`} LIMIT 1`,
		s
	);
	return r ? { id: Number(r.id), name: r.name } : null;
}

/** Names records had before they were combined, with the record each means now, for a spreadsheet written before. A name some
 *  record has now is that record's. */
export async function earlierNames(kind: 'model' | 'kit_model', s?: Store): Promise<Map<string, { id: number; name: string }>> {
	const t = sql.table(TABLES[kind]);
	const rows = await all<{ was: string; id: number; name: string }>(
		sql`SELECT c.name AS was, t.id, t.name FROM combined_records c JOIN ${t} t ON t.id = c.new_id WHERE c.kind = ${kind} AND NOT EXISTS (SELECT 1 FROM ${t} x WHERE lower(x.name) = lower(c.name)) ORDER BY c.id`,
		s
	);
	return new Map(rows.map((r) => [r.was.trim().toLowerCase(), { id: Number(r.id), name: r.name }]));
}
