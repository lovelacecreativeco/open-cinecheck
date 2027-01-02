// The spreadsheets brought in lately, and taking one back. One of the parts of sheets.ts.
import { sql } from 'kysely';
import { all, audit, blockingRefs, get, here, immediate, nowIso, run, type Store } from './db.ts';
import { codesOf, codesProblem, codesText, parseCodes, setCodes, writeCode } from './item-codes.ts';
import { outOfServiceProblem, removalProblem } from './custody.ts';
import { optionMoveProblem } from './stock.ts';
import { fieldChanging, TABLE } from './record-fields.ts';
import type { RecordKind } from '../plugin-api.ts';
import { hasTarget } from './pictures.ts';
import { undoLinks } from './picture-links.ts';
import type { UndoEntry } from './sheet-rows.ts';
import { type Printed, rowPrint, isOut } from './sheet-walk.ts';

const UNDO_HOURS = 24;

/** An import that was made. */
export interface SheetImport {
	id: number; sheet: string; added: number; pieces: number; changed: number; skipped: number; created_at: string; undone_at: string | null;
	left: number
}
/** One import, or undefined. */
export async function sheetImport(id: number, s?: Store) {
	return get<SheetImport>(
		sql`SELECT id, sheet, added, pieces, changed, skipped, created_at, undone_at, CASE WHEN left_out <> '' THEN 1 ELSE 0 END AS left FROM imports WHERE id = ${id} AND sheet <> 'gear'`,
		s
	);
}
/** Every import that can still be undone (the last UNDO_HOURS), and at least the last 8 (moving in
 *  is seven sheets and a fix file each, and the eighth pushed the first off the list). */
export async function recentSheetImports(limit = 8, s?: Store) {
	const since = new Date(Date.now() - UNDO_HOURS * 3_600_000).toISOString();
	return all<SheetImport>(
		sql`SELECT id, sheet, added, pieces, changed, skipped, created_at, undone_at, 0 AS left FROM imports WHERE sheet <> 'gear' AND (added > 0 OR changed > 0)
		    AND (created_at >= ${since} OR id IN (SELECT id FROM imports WHERE sheet <> 'gear' AND (added > 0 OR changed > 0) ORDER BY id DESC LIMIT ${limit})) ORDER BY id DESC LIMIT 200`,
		s
	);
}
/** A table that holds on to a record, in words: "an invoice", "a checkout's gear". */
const REF_WORDS: Record<string, string> = {
	assignments: 'gear checked out on it', bookings: 'bookings', booking_lines: 'booking lines', items: 'items', kits: 'kits',
	p_pricing_invoices: 'an invoice', p_productions_links: 'a production linked', p_handoff_requests: 'a handoff'
};
function refWord(t: string) {
	return REF_WORDS[t] ?? `records in ${t.replace(/^p_[a-z0-9]+_/, '').replace(/_/g, ' ')}`;
}

/** Undo a sheet import within UNDO_HOURS: take off what it added that nothing has used since, put back what it
 *  changed where nobody changed it again. Says how many it kept. */
export type UndoAnswer = { removed: number; restored: number; kept: number; notes: string[] } | { refused: string } | null;
/**
 * Undoes an import: what it added goes, what it changed goes back. A record that was changed or used since stays as it
 * is, and the answer says so.
 */
export async function undoSheet(id: number, staffId: number | null, now = new Date(), s?: Store): Promise<UndoAnswer> {
	try {
		return await undoNow(id, staffId, now, s);
	} catch (e) {
		// Whatever a value runs into, the answer is a sentence and nothing was changed (one transaction).
		console.error('sheet undo', id, e instanceof Error ? e.message : e);
		return { refused: 'Something changed since that a value can’t go back over. Nothing was undone; change the records by hand.' };
	}
}

const REFS: Record<string, 'models' | 'kits' | 'kit_models' | 'categories' | 'items' | 'locations'> = {
	location_id: 'locations', model_id: 'models', kit_id: 'kits', kit_model_id: 'kit_models', category_id: 'categories',
	main_model_id: 'models', main_item_id: 'items'
};
const REF_WORD = { models: 'model', kits: 'kit', kit_models: 'kit model', categories: 'category', items: 'item', locations: 'location' } as const;

/** Why a value can't be put back now, or null. */
async function restoreProblem(e: UndoEntry, s: Store | undefined, now: Date): Promise<string | null> {
	const ref = REFS[e.col];
	if (ref && e.from !== null) {
		const st = await here(s);
		if (!(await st.query(`SELECT 1 AS x FROM ${ref} WHERE id = ?`, [e.from])).length) return `The ${REF_WORD[ref]} it was on has been deleted since.`;
	}
	if (e.t === 'items') {
		if (e.col === 'status' && e.from !== 'in_service') return outOfServiceProblem({ itemId: e.id }, String(e.from), s, now);
		if (e.col === 'option_id') return optionMoveProblem(e.id, e.from === null ? null : Number(e.from), now, s);
		if (e.col === 'model_id' || e.col === 'kit_id') {
			if (await isOut({ item: e.id }, s)) return 'An item it moved is out now.';
			return removalProblem([e.id], s, now);
		}
	}
	if (e.t === 'kits') {
		if (e.col === 'status' && e.from !== 'in_service') return outOfServiceProblem({ kitId: e.id }, String(e.from), s, now);
		if (e.col === 'kit_model_id') {
			if (await isOut({ kit: e.id }, s)) return 'A kit it moved is out now.';
			return outOfServiceProblem({ kitId: e.id }, 'maintenance', s, now);
		}
	}
	return null;
}

/**
 * Undoes an import in one transaction: puts back what it changed, then takes off what it added. What was changed
 * or used since stays.
 */
async function undoNow(id: number, staffId: number | null, now: Date, s?: Store): Promise<UndoAnswer> {
	return await immediate(async () => {
		const im = await get<{ id: number; created_at: string; undone_at: string | null; undo: string }>(sql`SELECT id, created_at, undone_at, undo FROM imports WHERE id = ${id} AND sheet <> 'gear'`, s);
		if (!im) return null;
		if (im.undone_at) return { refused: 'It has been undone already.' };
		if (now.getTime() - new Date(im.created_at).getTime() > UNDO_HOURS * 3_600_000) return { refused: `Imports can be undone for ${UNDO_HOURS} hours; this one is older.` };
		const going = (await all<{ id: number }>(sql`SELECT id FROM items WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = items.id)`, s)).map((r) => r.id);
		const why = await removalProblem(going, s, now);
		if (why) return { refused: why };
		let removed = 0;
		let kept = 0;
		const notes: string[] = [];
		// Pictures it asked for go with it: the links still waiting, and what came by them.
		const pictures = await undoLinks(id, staffId, s);
		// Put back what it changed first: an item moved onto a model, kit or kit model this import made must go back before
		// those can be taken off.
		let restored = 0;
		const entries = (JSON.parse(im.undo) as UndoEntry[]).reverse();
		const COLS: Partial<Record<UndoEntry['t'], string[]>> = {
			models: ['category_id', 'description', 'option_label', 'location_id'], kits: ['name', 'kit_model_id', 'status', 'main_item_id'],
			kit_models: ['main_model_id'], items: ['model_id', 'kit_id', 'serial', 'status', 'notes', 'option_id', 'location_id'],
			borrowers: ['name', 'email', 'phone', 'group_name', 'notes']
		};
		const prints = new Map<string, string | null>();
		for (const e of entries) {
			if (e.col === '') {
				prints.set(`${e.t}:${e.id}`, (e.to as string | null) ?? null);
				continue;
			}
			if (e.col.startsWith('rf:')) {
				// A plugin's field on the record (a day rate): put back only a value nobody changed since.
				const [, plugin, field] = e.col.split(':');
				const kind = (Object.entries(TABLE) as Array<[RecordKind, string]>).find(([, t]) => t === e.t)?.[0];
				if (!kind) continue;
				const cur = await get<{ value: string; made: string; c: string | null }>(
					sql`SELECT f.value, f.made, (SELECT created_at FROM ${sql.table(e.t)} WHERE id = ${e.id}) AS c FROM record_fields f WHERE f.plugin = ${plugin} AND f.field = ${field} AND f.entity = ${kind} AND f.entity_id = ${e.id}`,
					s
				);
				const now = cur && cur.made === cur.c ? cur.value : null;
				if ((now ?? null) !== ((e.to as string | null) ?? null)) {
					kept++;
					continue;
				}
				await fieldChanging({ plugin, field: { key: field } }, kind, e.id, now, e.from === null ? null : String(e.from), staffId, s);
				await run(sql`DELETE FROM record_fields WHERE plugin = ${plugin} AND field = ${field} AND entity = ${kind} AND entity_id = ${e.id}`, s);
				const made = (await get<{ c: string }>(sql`SELECT created_at AS c FROM ${sql.table(e.t)} WHERE id = ${e.id}`, s))?.c;
				if (e.from !== null && made) await run(
					sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES (${plugin}, ${field}, ${kind}, ${e.id}, ${made}, ${String(e.from)})`,
					s
				);
				restored++;
				continue;
			}
			if ((e.t === 'items' || e.t === 'kits') && e.col === 'codes') {
				const owner = e.t === 'items' ? { itemId: e.id } : { kitId: e.id };
				const now = codesText((await codesOf(owner, s)).map(writeCode)) || null;
				const back = e.from ? parseCodes(String(e.from)) : [];
				const why = now === ((e.to as string | null) ?? null) ? await codesProblem(back, owner, s) : 'changed';
				if (why) {
					kept++;
					if (why !== 'changed' && notes.length < 5 && !notes.includes(why)) notes.push(why);
					continue;
				}
				await setCodes(owner, back, s, true);
				restored++;
				continue;
			}
			if (!COLS[e.t]?.includes(e.col)) continue;
			const st = await here(s);
			const cur = (await st.query<{ v: unknown }>(`SELECT ${e.col} AS v FROM ${e.t} WHERE id = ?`, [e.id]))[0];
			if (!cur || (cur.v ?? null) !== (e.to ?? null)) {
				kept++;
				continue;
			}
			// Ask what an edit asks: a value that would take gear from a booking made since, or point at a record deleted
			// since, stays as it is and is counted.
			const why = await restoreProblem(e, s, now);
			if (why) {
				kept++;
				if (notes.length < 5 && !notes.includes(why)) notes.push(why);
				continue;
			}
			await st.exec(`UPDATE ${e.t} SET ${e.col} = ? WHERE id = ?`, [e.from, e.id]);
			restored++;
		}
		/** An added row nobody changed since (rows from before fingerprints were kept count as unchanged). */
		const untouched = async (t: Printed, rid: number) => {
			const was = prints.get(`${t}:${rid}`);
			return was === undefined || was === (await rowPrint(t, rid, s));
		};
		const bookings = (await all<{ id: number }>(
			sql`SELECT id FROM bookings WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = bookings.id)`, s
		)).map((r) => r.id);
		/** Why an added row stays, in words, for the answer ("used or changed since" named nothing). */
		const held = (what: string, refs: string[]) => {
			const words = [...new Set(refs.map(refWord))];
			const why = words.length ? `${what} is kept: it has ${words.join(' and ')} now.` : `${what} is kept: it was changed since.`;
			if (notes.length < 5 && !notes.includes(why)) notes.push(why);
		};
		for (const b of bookings) {
			const refs = (await blockingRefs('bookings', b, s)).filter((t) => t !== 'booking_lines');
			if (!(await untouched('bookings', b)) || refs.length) {
				held(`Booking #${b}`, refs);
				continue;
			}
			await run(sql`DELETE FROM booking_lines WHERE booking_id = ${b}`, s);
			removed += (await run(sql`DELETE FROM bookings WHERE id = ${b}`, s)).changes;
		}
		for (const it of (await all<{ id: number }>(sql`SELECT id FROM items WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = items.id)`, s)).map((r) => r.id)) {
			if (!(await untouched('items', it)) || (await blockingRefs('items', it, s)).length) continue;
			removed += (await run(sql`DELETE FROM items WHERE id = ${it}`, s)).changes;
		}
		// Options it added (opencinecheck.com/docs/catalog/counted-stock), while no item, booking line or count uses them and nothing is on hand
		// beyond what the sheet said.
		for (const e of entries)
			if (e.t === 'model_options' && e.col === '')
				removed += (await run(
					sql`DELETE FROM model_options WHERE id = ${e.id} AND NOT EXISTS (SELECT 1 FROM items i WHERE i.option_id = ${e.id}) AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.option_id = ${e.id}) AND NOT EXISTS (SELECT 1 FROM bulk_moves b WHERE b.option_id = ${e.id})`,
					s
				)).changes;
		// Kits, then kit models, models and categories: each only when nothing points at it and nobody changed it since.
		const UNUSED: Record<'kits' | 'kit_models' | 'models' | 'categories' | 'locations', string> = {
			kits: 'NOT EXISTS (SELECT 1 FROM items i WHERE i.kit_id = t.id) AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.kit_id = t.id)',
			kit_models: 'NOT EXISTS (SELECT 1 FROM kits k WHERE k.kit_model_id = t.id) AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.kit_model_id = t.id)',
			models: 'NOT EXISTS (SELECT 1 FROM items i WHERE i.model_id = t.id) AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.model_id = t.id) AND NOT EXISTS (SELECT 1 FROM model_options o WHERE o.model_id = t.id) AND NOT EXISTS (SELECT 1 FROM bulk_moves b WHERE b.model_id = t.id)',
			categories: 'NOT EXISTS (SELECT 1 FROM models m WHERE m.category_id = t.id)',
			locations: 'NOT EXISTS (SELECT 1 FROM items i WHERE i.location_id = t.id) AND NOT EXISTS (SELECT 1 FROM models m WHERE m.location_id = t.id)'
		};
		for (const t of ['kits', 'kit_models', 'models', 'categories', 'locations'] as const) {
			const st = await here(s);
			// Table names and conditions are this file's fixed lists.
			for (const { id: rid } of await st.query<{ id: number }>(`SELECT t.id FROM ${t} t WHERE t.import_id = ? AND ${UNUSED[t]}`, [id])) {
				if (!(await untouched(t, rid)) || (await blockingRefs(t, rid, s)).length) continue;
				removed += (await st.exec(`DELETE FROM ${t} WHERE id = ?`, [rid])).changes;
			}
		}
		for (const b of (await all<{ id: number }>(
			sql`SELECT id FROM borrowers WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x.borrower_id = borrowers.id)`, s
		)).map((r) => r.id)) {
			if (!(await untouched('borrowers', b)) || (await blockingRefs('borrowers', b, s)).length) continue;
			removed += (await run(sql`DELETE FROM borrowers WHERE id = ${b}`, s)).changes;
		}
		// Whatever it added that is still here was used or changed since, and is kept.
		for (const t of ['bookings', 'items', 'kits', 'kit_models', 'models', 'categories', 'locations', 'borrowers'] as const)
			kept += Number((await (await here(s)).query<{ n: number }>(`SELECT count(*) AS n FROM ${t} WHERE import_id = ?`, [id]))[0].n);
		// Each picture on a record that stays is something taken off; one on a model that went, went with it.
		for (const t of pictures) if (await hasTarget(t, s)) removed++;
		// Nothing taken back: say so, and leave the import as it was (it was marked "undone").
		if (!removed && !restored) return { refused: `Everything it added or changed is used or changed since, so it all stays.${notes.length ? ` ${notes.join(' ')}` : ''}` };
		await run(sql`UPDATE imports SET undone_at = ${nowIso()} WHERE id = ${id}`, s);
		await audit('sheet_import_undone', 'import', id, { removed, restored, kept }, staffId, s);
		return { removed, restored, kept, notes };
	}, s);
}
