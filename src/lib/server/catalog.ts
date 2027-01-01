// Adding gear and taking it away: names made once and found again, imports and their undo, and what stops a delete.
import { dropExceptionsFor } from './rules.ts';
import { sql } from 'kysely';
import { all, audit, blockingRefs, dbErrorKind, get, immediate, nowIso, run, type Store } from './db.ts';
import { queueLabels } from './label-queue.ts';
import { newCode } from './codes.ts';
import { removalProblem } from './custody.ts';
import { kitModelName, type GearRow } from '../csv.ts';
import { earlierNames } from './combined.ts';
import { TEMPLATES } from '../templates.ts';

/** The category with this name, made when there is none. Null for an empty name: gear needs no category. */
export async function categoryId(name: string, s?: Store): Promise<number | null> {
	const n = name.trim();
	if (!n) return null;
	const had = await get<{ id: number }>(sql`SELECT id FROM categories WHERE lower(name) = lower(${n})`, s);
	return had ? had.id : (await run(sql`INSERT INTO categories (name) VALUES (${n})`, s)).lastInsertRowid;
}

/**
 * The model with this name, made when there is none. Case is ignored, so an import doesn't make "Tripod" and "tripod".
 * @param category Used only for a model that is made here.
 */
export async function modelId(name: string, category: string, s?: Store): Promise<number> {
	const had = await get<{ id: number }>(sql`SELECT id FROM models WHERE lower(name) = lower(${name.trim()})`, s);
	if (had) return had.id;
	return (await run(sql`INSERT INTO models (name, category_id, created_at) VALUES (${name.trim()}, ${await categoryId(category, s)}, ${nowIso()})`, s)).lastInsertRowid;
}

/** The kit model with this name, made when there is none. */
export async function kitModelId(name: string, s?: Store): Promise<number> {
	const had = await get<{ id: number }>(sql`SELECT id FROM kit_models WHERE lower(name) = lower(${name.trim()})`, s);
	if (had) return had.id;
	return (await run(sql`INSERT INTO kit_models (name, created_at) VALUES (${name.trim()}, ${nowIso()})`, s)).lastInsertRowid;
}

/**
 * The kit with this name, made when there is none. Its kit model comes from the name without its number: "Camera kit
 * 3" is a Camera kit.
 */
export async function kitByName(name: string, s?: Store): Promise<number> {
	const had = await get<{ id: number }>(sql`SELECT id FROM kits WHERE lower(name) = lower(${name.trim()})`, s);
	if (had) return had.id;
	const km = await kitModelId(kitModelName(name), s);
	const id = (await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${km}, ${await newCode(s)}, ${name.trim()}, ${nowIso()})`, s)).lastInsertRowid;
	await queueLabels({ kits: [id], why: 'new' }, null, s);
	return id;
}

/**
 * Makes items of a model, each with a code of its own. Its label goes on the print list.
 * @param serials Serial numbers in order; an item past the end gets none.
 * @param codes The codes of labels that are on them already (`takeBlanks` first), in the same order. Those aren't printed.
 * @returns The new items' ids.
 */
export async function addItems(model: number, count: number, serials: string[] = [], kitId: number | null = null, s?: Store, optionId: number | null = null, codes: readonly string[] = []): Promise<number[]> {
	const ids: number[] = [];
	for (let i = 0; i < count; i++)
		ids.push((await run(
			sql`INSERT INTO items (model_id, code, serial, kit_id, created_at, option_id) VALUES (${model}, ${codes[i] ?? await newCode(s)}, ${serials[i] ?? ''}, ${kitId}, ${nowIso()}, ${optionId})`,
			s
		)).lastInsertRowid);
	await queueLabels({ items: ids.slice(codes.length), why: 'new' }, null, s);
	return ids;
}

/** Why these serial numbers can't go on this model: one typed twice, or one another item of the model already has.
 * Case is ignored, as on import. `except` is the item being edited, so keeping its own serial is fine. */
export async function serialProblem(modelId: number, serials: string[], except: number | null = null, s?: Store): Promise<string | null> {
	const seen = new Set<string>();
	for (const raw of serials) {
		const v = raw.trim();
		if (!v) continue;
		if (seen.has(v.toLowerCase())) return `Serial number ${v} is in the list twice. Each item has its own.`;
		seen.add(v.toLowerCase());
		const had = await get<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${modelId} AND lower(serial) = lower(${v}) AND id <> ${except ?? 0}`, s);
		if (had) return `Item ${had.code} of this model already has serial number ${v}.`;
	}
	return null;
}

/** The names there are, so an import can say what is new before it writes. */
export async function existingNames(s?: Store) {
	return {
		categories: (await all<{ name: string }>(sql`SELECT name FROM categories`, s)).map((r) => r.name),
		models: (await all<{ name: string }>(sql`SELECT name FROM models`, s)).map((r) => r.name),
		kits: (await all<{ name: string }>(sql`SELECT name FROM kits`, s)).map((r) => r.name)
	};
}

/**
 * Rows whose serial number is already on an item of that model are skipped and said. A name from before two models were
 * combined is read as the model they are now.
 * @param rows The good rows of the file.
 * @returns The rows left, with the names models have now, and a problem for each one that was taken out.
 */
export async function dropKnownSerials(rows: GearRow[], s?: Store): Promise<{ rows: GearRow[]; problems: Array<{ line: number; message: string }> }> {
	const problems: Array<{ line: number; message: string }> = [];
	const keep: GearRow[] = [];
	const earlier = await earlierNames('model', s);
	for (const row of rows) {
		const r = { ...row, name: earlier.get(row.name.trim().toLowerCase())?.name ?? row.name };
		// Counted stock has no items (opencinecheck.com/docs/catalog/counted-stock): its count is set on its page.
		if (await get(sql`SELECT 1 AS x FROM models WHERE lower(name) = lower(${r.name.trim()}) AND tracking = 'bulk'`, s)) {
			problems.push({ line: r.line, message: `${r.name} is counted stock, so it has no items to add. Set how many are on hand on its page.` });
			continue;
		}
		const had = r.serial
			? await get<{ code: string }>(
					sql`SELECT i.code FROM items i JOIN models m ON m.id = i.model_id WHERE lower(m.name) = lower(${r.name.trim()}) AND lower(i.serial) = lower(${r.serial})`,
					s
				)
			: undefined;
		if (had) problems.push({ line: r.line, message: `${r.name} with serial ${r.serial} is already here (label ${had.code}), so it isn't added again.` });
		else keep.push(r);
	}
	return { rows: keep, problems };
}

/**
 * Write a checked import, all or nothing. Returns the import's id, kept so it can be undone.
 * @param rows The good rows of the file.
 * @param skipped How many lines were left out before, for the record.
 * @returns The import's id, and what was added.
 */
export async function applyImport(rows: GearRow[], staffId: number | null, skipped = 0, s?: Store): Promise<{ id: number; items: number; models: number; kits: number }> {
	return await immediate(async () => {
		const known = await dropKnownSerials(rows, s);
		const id = (await run(sql`INSERT INTO imports (staff_id, skipped, created_at) VALUES (${staffId}, ${skipped + known.problems.length}, ${nowIso()})`, s)).lastInsertRowid;
		const before = (await get<{ m: number; k: number; km: number }>(sql`SELECT (SELECT max(id) FROM models) AS m, (SELECT max(id) FROM kits) AS k, (SELECT max(id) FROM kit_models) AS km`, s))!;
		let items = 0;
		for (const r of known.rows) {
			const m = await modelId(r.name, r.category, s);
			const kit = r.kit ? await kitByName(r.kit, s) : null;
			const made = await addItems(m, r.quantity, r.serial ? [r.serial] : [], kit, s);
			for (const i of made) await run(sql`UPDATE items SET import_id = ${id} WHERE id = ${i}`, s);
			items += made.length;
		}
		await run(sql`UPDATE models SET import_id = ${id} WHERE id > ${before.m ?? 0}`, s);
		await run(sql`UPDATE kits SET import_id = ${id} WHERE id > ${before.k ?? 0}`, s);
		await run(sql`UPDATE kit_models SET import_id = ${id} WHERE id > ${before.km ?? 0}`, s);
		const counts = (await get<{ m: number; k: number }>(sql`SELECT (SELECT count(*) FROM models WHERE import_id = ${id}) AS m, (SELECT count(*) FROM kits WHERE import_id = ${id}) AS k`, s))!;
		await run(sql`UPDATE imports SET items = ${items}, models = ${counts.m}, kits = ${counts.k} WHERE id = ${id}`, s);
		// The template's starter models that are still empty once the program's own gear is in are dropped
		// (no items, never booked, so nothing holds them); the template keeps giving its categories and words.
		if (counts.m > 0) {
			const starters = [...new Set(TEMPLATES.flatMap((t) => t.models.map((m) => m.name.toLowerCase())))];
			for (const m of await all<{ id: number; name: string }>(sql`SELECT id, name FROM models WHERE import_id IS NULL`, s)) {
				if (!starters.includes(m.name.toLowerCase())) continue;
				const used = (await get<{ n: number }>(sql`SELECT (SELECT count(*) FROM items WHERE model_id = ${m.id}) + (SELECT count(*) FROM booking_lines WHERE model_id = ${m.id}) AS n`, s))!.n;
				if (!used) await run(sql`DELETE FROM models WHERE id = ${m.id}`, s);
				if (!used) await dropExceptionsFor('model', m.id, s);
			}
		}
		const out = { id, items, models: counts.m, kits: counts.k };
		await audit('gear_imported', 'import', id, { items, models: counts.m, kits: counts.k }, staffId, s);
		return out;
	}, s);
}

/** An import that was made: what it added, and what of that is left or can't be undone. */
export interface ImportRow { id: number; items: number; models: number; kits: number; skipped: number; created_at: string; undone_at: string | null; left: number; stuck: number }

/** One import of a gear list, or undefined. */
export async function getImport(id: number, s?: Store): Promise<ImportRow | undefined> {
	return await get<ImportRow>(
		sql`SELECT im.*, (SELECT count(*) FROM items i WHERE i.import_id = im.id) AS left,
		           (SELECT count(*) FROM items i WHERE i.import_id = im.id AND EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id)) AS stuck
		    FROM imports im WHERE im.id = ${id} AND im.sheet = 'gear'`,
		s
	);
}

const GEAR_UNDO_HOURS = 24;

/** The last few imports that can still be undone, newest first, so Undo is still there after leaving the page. */
export async function recentImports(limit = 5, s?: Store): Promise<ImportRow[]> {
	return (await all<ImportRow>(
		sql`SELECT im.*, (SELECT count(*) FROM items i WHERE i.import_id = im.id) AS left,
		           (SELECT count(*) FROM items i WHERE i.import_id = im.id AND EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id)) AS stuck
		    FROM imports im WHERE im.undone_at IS NULL AND im.sheet = 'gear' AND im.created_at > ${new Date(Date.now() - GEAR_UNDO_HOURS * 3_600_000).toISOString()} ORDER BY im.id DESC LIMIT ${limit}`,
		s
	)).filter((r) => r.left > r.stuck);
}

/**
 * Undo an import: delete what it made that has no history (never out on a booking), and the models, kits and kit
 * types it made that are left with nothing in them and on no booking. Items with history stay.
 * @param id The import's.
 * @returns How many items went and how many stayed; `refused` says why it can't be undone; null when it isn't a gear
 *   import.
 */
export async function undoImport(id: number, staffId: number | null, s?: Store, now = new Date()): Promise<{ items: number; kept: number } | { refused: string } | null> {
	return await immediate(async () => {
		// Only the quick gear import's own imports: a sheet import has its own Undo, which puts values back too.
		const im = await get<{ id: number; created_at: string; undone_at: string | null }>(sql`SELECT id, created_at, undone_at FROM imports WHERE id = ${id} AND sheet = 'gear'`, s);
		if (!im) return null;
		if (im.undone_at) return { refused: 'It has been undone already.' };
		if (now.getTime() - new Date(im.created_at).getTime() > GEAR_UNDO_HOURS * 3_600_000) return { refused: `Imports can be undone for ${GEAR_UNDO_HOURS} hours; this one is older.` };
		// Taking the items off must not leave a live booking holding gear that no longer exists.
		const going = (await all<{ id: number }>(sql`SELECT id FROM items WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = items.id)`, s)).map((r) => r.id);
		const why = await removalProblem(going, s);
		if (why) return { refused: why };
		// An item changed by hand since (a note, a status) stays, as on the Spreadsheets Undo.
		const gone = (await run(
			sql`DELETE FROM items WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = items.id) AND status = 'in_service' AND notes = ''`,
			s
		)).changes;
		const kept = (await get<{ n: number }>(sql`SELECT count(*) AS n FROM items WHERE import_id = ${id}`, s))!.n;
		await run(sql`DELETE FROM kits WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM items i WHERE i.kit_id = kits.id) AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.kit_id = kits.id)`, s);
		await run(
			sql`DELETE FROM kit_models WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM kits k WHERE k.kit_model_id = kit_models.id) AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.kit_model_id = kit_models.id)`,
			s
		);
		await run(
			sql`DELETE FROM models WHERE import_id = ${id} AND NOT EXISTS (SELECT 1 FROM items i WHERE i.model_id = models.id) AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.model_id = models.id)`,
			s
		);
		// A model that went takes its rule exceptions with it (a new model could get its id).
		await run(sql`DELETE FROM rules WHERE scope = 'model' AND NOT EXISTS (SELECT 1 FROM models m WHERE m.id = rules.scope_id)`, s);
		await run(sql`DELETE FROM lent_only WHERE scope = 'model' AND NOT EXISTS (SELECT 1 FROM models m WHERE m.id = lent_only.scope_id)`, s);
		await run(sql`UPDATE imports SET undone_at = ${nowIso()} WHERE id = ${id}`, s);
		await audit('import_undone', 'import', id, { items: gone, kept }, staffId, s);
		return { items: gone, kept };
	}, s);
}

/**
 * Delete a record that has no history. Anything ever booked, out or borrowed stays: its history is the record of
 * custody. Returns null when it was deleted, or the reason it can't be.
 * @param kind What to delete.
 * @param id Its row.
 * @returns The reason in words, or null.
 */
export async function deleteRecord(kind: 'model' | 'item' | 'borrower', id: number, staffId: number | null, s?: Store): Promise<string | null> {
	return await immediate(async () => {
		if (kind === 'model') {
			const m = await get<{ items: number; lines: number }>(
				sql`SELECT (SELECT count(*) FROM items WHERE model_id = ${id}) AS items, (SELECT count(*) FROM booking_lines WHERE model_id = ${id}) AS lines FROM models WHERE id = ${id}`,
				s
			);
			if (!m) return 'That model doesn’t exist.';
			if (m.lines) return 'It has been booked, so it stays for the history. Hide it from new bookings by retiring its items.';
			if (m.items) return `It still has ${m.items} item${m.items === 1 ? '' : 's'}. Delete or move those first.`;
			if (await get(sql`SELECT 1 AS x FROM bulk_moves WHERE model_id = ${id}`, s)) return 'It has been booked, so it stays for the history.';
			await run(sql`DELETE FROM model_options WHERE model_id = ${id}`, s);
			await run(sql`DELETE FROM models WHERE id = ${id}`, s);
			await dropExceptionsFor('model', id, s);
		} else if (kind === 'item') {
			const i = await get<{ uses: number; kit: number | null }>(sql`SELECT (SELECT count(*) FROM assignments WHERE item_id = ${id}) AS uses, kit_id AS kit FROM items WHERE id = ${id}`, s);
			if (!i) return 'That item doesn’t exist.';
			if (i.uses) return 'It has been out before, so it stays for the history. Set it to Retired instead.';
			// Never leave a live booking holding an item that no longer exists.
			const why = await removalProblem([id], s);
			if (why) return why;
			await run(sql`DELETE FROM items WHERE id = ${id}`, s);
		} else {
			const b = await get<{ n: number }>(sql`SELECT (SELECT count(*) FROM bookings WHERE borrower_id = ${id}) AS n FROM borrowers WHERE id = ${id}`, s);
			if (!b) return 'That borrower doesn’t exist.';
			if (b.n) return 'They have bookings, so they stay for the history.';
			// A plugin's record may point at them (a signed agreement): then they stay too.
			// Ask first: on Postgres a failed DELETE aborts the transaction (it was an Error 500).
			const PLUGIN_REFS = 'A plugin’s records point at them (a room booking, a lab visit, a handoff or a signed agreement), so they stay for the history.';
			if ((await blockingRefs('borrowers', id, s)).length) return PLUGIN_REFS;
			try {
				await run(sql`DELETE FROM borrowers WHERE id = ${id}`, s);
			} catch (e) {
				if (dbErrorKind(e) === 'foreign_key') return PLUGIN_REFS;
				throw e;
			}
		}
		await audit(`${kind}_deleted`, kind, id, {}, staffId, s);
		return null;
	}, s);
}
