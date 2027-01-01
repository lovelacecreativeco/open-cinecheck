// The walks for models, kits and counted stock, and what every walk shares. Parts of sheet-walk.ts.
import { sql } from 'kysely';
import { all, get, here, nowIso, run, type Store } from './db.ts';
import { queueLabels } from './label-queue.ts';
import { newCode } from './codes.ts';
import { earlierNames } from './combined.ts';
import { codeHolder, codesOf, codesProblem, codesText, parseCodes, setCodes, writeCode } from './item-codes.ts';
import { outOfServiceProblem } from './custody.ts';
import { CLEAR, countOf, MAX_COUNTED, readOptions, type SheetRow } from '../sheets.ts';
import { type UndoEntry, low, key, rowOnModel, rowExtras, rowPictures, type Walk } from './sheet-rows.ts';

/** The text value a cell asks for on a record that has `had`: empty leaves it, a dash empties it. */
/** The other codes a row leaves its record with: the ones its Other codes column gives (or the ones it has), and the tags
 *  of a column that is only about tags added to them. */
export function codesGiven(c: Record<string, string>, had: string[]): string[] {
	const base = c.other_codes === CLEAR ? [] : c.other_codes ? parseCodes(c.other_codes, had) : had;
	return c.tag_codes ? parseCodes(codesText([...base, c.tag_codes]), had) : base;
}
/** What a cell asks for: an empty one leaves what was there, “(clear)” empties it. */
export const want = (cell: string | undefined, had: string): string => (cell === undefined || cell === '' ? had : cell === CLEAR ? '' : cell);

/** A problem with one line of the file. */
export function say(w: Walk, line: number, message: string) {
	w.problems.push({ line, message });
}
/** Counts something made along the way (a category, a location), with the first few names. */
export function note(w: Walk, what: string, name?: string) {
	w.also.set(what, (w.also.get(what) ?? 0) + 1);
	const names = w.alsoNames.get(what) ?? [];
	if (name && names.length < ALSO_NAMES) names.push(name.trim());
	w.alsoNames.set(what, names);
}
/** How many names a check lists for each kind it adds on the way. */
const ALSO_NAMES = 8;

/** What an added row looked like when the import wrote it: Undo leaves it if anyone changed it since. */
export type Printed = 'items' | 'borrowers' | 'bookings' | 'models' | 'kits' | 'kit_models' | 'categories' | 'locations';
const PRINT: Record<Printed, readonly string[]> = {
	items: ['model_id', 'serial', 'status', 'kit_id', 'notes', 'location_id'],
	borrowers: ['name', 'email', 'phone', 'group_name', 'notes'],
	bookings: ['borrower_id', 'pickup_at', 'return_at', 'status', 'note'],
	models: ['name', 'category_id', 'description'],
	kits: ['name', 'kit_model_id', 'status'],
	kit_models: ['name'],
	categories: ['name'],
	locations: ['name']
};
/**
 * What a record held right after the import wrote it. Undo compares with this, so a record somebody changed since
 * is left alone.
 * @param t The table.
 * @param id The record it is about.
 * @returns Its values as one text, or null when it is gone.
 */
export async function rowPrint(t: Printed, id: number, s?: Store): Promise<string | null> {
	const cols = PRINT[t];
	const st = await here(s);
	// Table and columns are this file's fixed lists, never a sheet's.
	const r = (await st.query<Record<string, unknown>>(`SELECT ${cols.join(', ')} FROM ${t} WHERE id = ?`, [id]))[0];
	if (!r) return null;
	const lines = t === 'bookings'
		? (await st.query<{ k: string }>(
			`SELECT coalesce('m' || model_id, 'k' || kit_model_id) || coalesce('o' || option_id, '') || ':' || qty AS k FROM booking_lines WHERE booking_id = ? ORDER BY id`,
			[id]
		)).map((x) => x.k)
		: [];
	// Counted stock's place came later than the prints kept with older imports, so it is written only when there is one.
	const place = t === 'models' ? (await st.query<{ p: number | null }>('SELECT location_id AS p FROM models WHERE id = ?', [id]))[0]?.p : null;
	return JSON.stringify([...cols.map((c) => r[c] ?? null), ...lines, ...(place ? [`at ${place}`] : [])]);
}
/** Notes a record the import made, as it was then, so Undo can tell whether somebody changed it since. */
export async function added(w: Walk, t: Printed, id: number, known?: Record<string, unknown>) {
	// A row just written with values we hold needs no read back (a 20,000-row sheet on Postgres: one query a row, not
	// two). Same shape as rowPrint's, so Undo compares like with like.
	const to = known && t !== 'bookings' ? JSON.stringify(PRINT[t].map((c) => known[c] ?? null)) : await rowPrint(t, id, w.s);
	w.undo.push({ t, id, col: '', from: null, to });
}

/** A row this import added, written to again: Undo compares with what the import left, so its record follows. */
export async function reprint(w: Walk, t: Printed, id: number) {
	const e = w.undo.find((x) => x.t === t && x.id === id && x.col === '');
	if (e) e.to = await rowPrint(t, id, w.s);
}

/** Changes one value and notes what stood there before. */
export async function setCol(w: Walk, t: UndoEntry['t'], id: number, col: string, from: string | number | null, to: string | number | null) {
	// col comes from this file's fixed lists only, never from a sheet.
	await w.s!.exec(`UPDATE ${t} SET ${col} = ? WHERE id = ?`, [to, id]);
	w.undo.push({ t, id, col, from, to });
}

/** Ids by name for one kind, read once per walk and kept up to date as the walk adds (a file naming
 *  10,000 new models looked each one up with a scan of every model, 5 seconds for 10,000 rows). */
const nameIds = new WeakMap<Walk, Map<string, Map<string, number>>>();
/**
 * The ids of a table's names, read once for a whole sheet.
 * @param w The walk: who, when, and what it has found so far.
 * @param t The table.
 * @returns Id by name, in small letters.
 */
export async function idsOf(w: Walk, t: 'models' | 'categories' | 'kit_models' | 'locations'): Promise<Map<string, number>> {
	const all_ = nameIds.get(w) ?? new Map<string, Map<string, number>>();
	nameIds.set(w, all_);
	let m = all_.get(t);
	if (!m) {
		m = new Map();
		// Oldest first, so a name two rows share (a case twin) keeps the first, as `lower(name) = …` did.
		const rows = await all<{ id: number; name: string }>(sql`SELECT id, name FROM ${sql.table(t)} ORDER BY id`, w.s);
		for (const r of rows) {
			const k = r.name.trim().toLowerCase();
			if (!m.has(k)) m.set(k, r.id);
		}
		// A file from before two records were combined still says the old name: it is the one they are now.
		if (t === 'models' || t === 'kit_models') for (const [k, { id }] of await earlierNames(t === 'models' ? 'model' : 'kit_model', w.s)) if (!m.has(k)) m.set(k, id);
		all_.set(t, m);
	}
	return m;
}
/**
 * The id for a name, making the record when there is none.
 * @param w The walk: who, when, and what it has found so far.
 * @param t The table.
 * @param what What one is called, for the check’s “also makes”.
 * @param name Its name.
 * @returns Its id.
 */
export async function ensureNamed(w: Walk, t: 'models' | 'categories' | 'kit_models' | 'locations', what: string, name: string): Promise<number> {
	const ids = await idsOf(w, t);
	const k = name.trim().toLowerCase();
	const known = ids.get(k);
	if (known !== undefined) return known;
	note(w, what, name);
	const id = (
		await run(
			t === 'categories' || t === 'locations'
				? sql`INSERT INTO ${sql.table(t)} (name, import_id) VALUES (${name.trim()}, ${w.imp})`
				: sql`INSERT INTO ${sql.table(t)} (name, created_at, import_id) VALUES (${name.trim()}, ${nowIso()}, ${w.imp})`,
			w.s
		)
	).lastInsertRowid;
	await added(w, t, id);
	ids.set(k, id);
	return id;
}
/** The category with this name, made when there is none. */
export const ensureCategory = (w: Walk, name: string) => ensureNamed(w, 'categories', 'category', name);
/** The kit model with this name, made when there is none. */
export const ensureKitModel = (w: Walk, name: string) => ensureNamed(w, 'kit_models', 'kit model', name);
/** The location with this name, made when there is none. */
export const ensureLocation = (w: Walk, name: string) => ensureNamed(w, 'locations', 'location', name);
/** What has this code already, as its own or as another of its codes (a tag, in any way of writing it), or null. */
async function codeTaken(code: string, s?: Store) {
	return await codeHolder(code, '', null, s);
}
/** Whether an item, or any piece of a kit, is out now. */
export async function isOut(where: { item?: number; kit?: number }, s?: Store) {
	return where.item !== undefined
		? !!(await get(sql`SELECT 1 AS x FROM assignments WHERE item_id = ${where.item} AND in_at IS NULL`, s))
		: !!(await get(sql`SELECT 1 AS x FROM assignments WHERE kit_id = ${where.kit!} AND in_at IS NULL`, s));
}

/** One row per name in the file: a second row with the same key is said, not applied twice. */
export function firstOnly(w: Walk) {
	const seen = new Map<string, number>();
	return (key: string, line: number, what: string, then = '') => {
		const at = seen.get(key);
		if (at !== undefined) {
			say(w, line, `${what} is already on row ${at} of this file.${then ? ` ${then}` : ''}`);
			return false;
		}
		seen.set(key, line);
		return true;
	};
}

/**
 * Reads the sheets that are only names: categories and kit models.
 * @param w The walk: who, when, and what it has found so far.
 * @param rows The sheet’s rows, as read.
 * @param table Which of the two.
 * @param what What one is called.
 */
export async function walkNames(w: Walk, rows: SheetRow[], table: 'categories' | 'kit_models', what: string) {
	const once = firstOnly(w);
	for (const r of rows) {
		const name = r.cells.name;
		if (!name) {
			say(w, r.line, 'No name.');
			continue;
		}
		if (!once(key(name), r.line, name)) continue;
		// A kit model's main model: a model already here (the Models sheet comes first), or a dash for none.
		const main = table === 'kit_models' ? r.cells.main_model : undefined;
		let mainTo: number | null | undefined;
		if (main === CLEAR) mainTo = null;
		else if (main) {
			mainTo = (await idsOf(w, 'models')).get(main.trim().toLowerCase());
			if (mainTo === undefined) {
				say(w, r.line, `No model is called ${main}. Bring it in on the Models sheet first, or check the spelling.`);
				continue;
			}
		}
		const ids = await idsOf(w, table);
		const hadId = ids.get(name.trim().toLowerCase());
		const had = hadId === undefined ? undefined : { id: hadId };
		if (had) {
			const changes = mainTo === undefined ? [] : await setMainModel(w, had.id, mainTo, main!);
			if (table === 'kit_models') changes.push(...(await rowExtras(w, r, had.id)), ...(await rowPictures(w, r, { kind: 'kit', id: had.id })));
			w.rows.push(changes.length ? { line: r.line, action: 'change', what: `${what} ${name}`, changes } : { line: r.line, action: 'same', what: name });
		} else {
			const id =
				table === 'categories'
					? (await run(sql`INSERT INTO categories (name, import_id) VALUES (${name}, ${w.imp})`, w.s)).lastInsertRowid
					: (await run(sql`INSERT INTO kit_models (name, created_at, import_id) VALUES (${name}, ${nowIso()}, ${w.imp})`, w.s)).lastInsertRowid;
			await added(w, table, id);
			ids.set(name.trim().toLowerCase(), id);
			if (mainTo !== undefined) await setMainModel(w, id, mainTo, main!);
			if (table === 'kit_models') await rowExtras(w, r, id);
			const pics = table === 'kit_models' ? await rowPictures(w, r, { kind: 'kit', id }) : [];
			w.rows.push({ line: r.line, action: 'add', what: `${what} ${name}`, ...(pics.length ? { changes: pics } : {}) });
		}
	}
}

/** Set a kit model's main model; the change in words, or none when it was that already. */
async function setMainModel(w: Walk, kitModelId: number, to: number | null, typed: string): Promise<string[]> {
	const had = await get<{ main_model_id: number | null; name: string | null }>(
		sql`SELECT km.main_model_id, m.name FROM kit_models km LEFT JOIN models m ON m.id = km.main_model_id WHERE km.id = ${kitModelId}`, w.s
	);
	const from = had?.main_model_id ?? null;
	if (from === to) return [];
	await setCol(w, 'kit_models', kitModelId, 'main_model_id', from, to);
	return [`main model ${had?.name ?? '(none)'} → ${to === null ? '(none)' : typed.trim()}`];
}

/**
 * Reads the Models sheet.
 * @param w The walk: who, when, and what it has found so far.
 * @param rows The sheet’s rows, as read.
 */
export async function walkModels(w: Walk, rows: SheetRow[]) {
	const once = firstOnly(w);
	type Had = { id: number; category_id: number | null; description: string; cat: string | null; tracking: string; on_hand: number; in_repair: number; option_label: string; location_id: number | null; place: string | null };
	// Every model read once, oldest first so a case twin keeps the first (as the per-row lookup did).
	const byName = new Map<string, Had>();
	for (const m of await all<Had & { name: string }>(
		sql`SELECT m.id, m.name, m.category_id, m.description, c.name AS cat, m.tracking, m.on_hand, m.in_repair, m.option_label, m.location_id, l.name AS place
		    FROM models m LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN locations l ON l.id = m.location_id ORDER BY m.id`,
		w.s
	)) {
		const k = m.name.trim().toLowerCase();
		if (!byName.has(k)) byName.set(k, m);
	}
	const ids = await idsOf(w, 'models');
	const namesNow = new Map([...byName.values()].map((m) => [Number(m.id), (m as Had & { name: string }).name]));
	const combined = (id: number | undefined) => (id === undefined ? undefined : namesNow.get(Number(id)));
	for (const r of rows) {
		const name = r.cells.name;
		if (!name) {
			say(w, r.line, 'No name.');
			continue;
		}
		if (!once(key(name), r.line, name)) continue;
		const had = byName.get(name.trim().toLowerCase());
		const now = had ? undefined : combined(ids.get(name.trim().toLowerCase()));
		if (now) {
			say(w, r.line, `${name} is part of ${now} here since the two were combined. Take this row out, or change ${now} on its own row.`);
			continue;
		}
		const cat = r.cells.category;
		// Counted stock and options (opencinecheck.com/docs/catalog/counted-stock), read before anything is written.
		const counted = r.cells.kept ? r.cells.kept === 'counted' : had ? had.tracking === 'bulk' : false;
		const onHand = r.cells.on_hand ? countOf(r.cells.on_hand) : null;
		const inRepair = r.cells.in_repair ? countOf(r.cells.in_repair) : null;
		if ((r.cells.on_hand && onHand === null) || (r.cells.in_repair && inRepair === null)) {
			say(w, r.line, `${name}: on hand and in repair are whole numbers from 0 to ${(100000).toLocaleString('en-US')}.`);
			continue;
		}
		if (!counted && (onHand || inRepair)) {
			say(w, r.line, `${name} isn’t counted: its items each have a label (the Items sheet). Give it “counted” in Kept as, or leave on hand empty.`);
			continue;
		}
		if ((inRepair ?? 0) > (onHand ?? had?.on_hand ?? 0)) {
			say(w, r.line, `${name}: in repair can’t be more than on hand.`);
			continue;
		}
		const opts = r.cells.options ? readOptions(r.cells.options) : { label: '', options: [] };
		if (!opts) {
			say(w, r.line, `${name}: options must read like “Mount: PL, EF” (up to 20, each up to 40 characters, no name twice).`);
			continue;
		}
		if (!counted && opts.options.some((o) => o.count !== null)) {
			say(w, r.line, `${name}: a count beside an option is for counted stock. Give it “counted” in Kept as, or write the options without “= n”.`);
			continue;
		}
		// Only counted stock has a place of its own. A labeled model's is left out and said: its items have theirs.
		const place = r.cells.stock_location, away = !counted && place && place !== CLEAR ? ' (its location is left out: set it on its items)' : '';
		if (!had) {
			const cid = cat && cat !== CLEAR ? await ensureCategory(w, cat) : null;
			const at = counted && place && place !== CLEAR ? await ensureLocation(w, place) : null;
			const mid = (
				await run(
					sql`INSERT INTO models (name, category_id, description, tracking, on_hand, in_repair, code, option_label, location_id, created_at, import_id)
					    VALUES (${name}, ${cid}, ${want(r.cells.description, '')}, ${counted ? 'bulk' : 'serial'}, ${counted ? (onHand ?? 0) : 0}, ${counted ? (inRepair ?? 0) : 0}, ${counted ? await newCode(w.s) : null}, ${opts.label}, ${at}, ${nowIso()}, ${w.imp})`,
					w.s
				)
			).lastInsertRowid;
			await added(w, 'models', mid);
			ids.set(name.trim().toLowerCase(), mid);
			for (const o of opts.options) await addSheetOption(w, mid, o.name, counted ? (o.count ?? 0) : 0, counted);
			await rowExtras(w, r, mid);
			const pics = await rowPictures(w, r, { kind: 'model', id: mid });
			w.rows.push({
				line: r.line, action: 'add', what: `model ${name}${counted ? ` (counted, ${onHand ?? 0} on hand)` : ''}${opts.options.length ? `, ${opts.options.length} options` : ''}${away}`,
				...(pics.length ? { changes: pics } : {})
			});
			continue;
		}
		// A model that is here: how it is kept and its counts change on its page (they are checked against bookings).
		if (r.cells.kept && counted !== (had.tracking === 'bulk')) {
			say(w, r.line, `${name} is kept as ${had.tracking === 'bulk' ? 'counted' : 'items'} here. Change how it is kept on its page: that checks its bookings first.`);
			continue;
		}
		if ((onHand !== null && onHand !== had.on_hand) || (inRepair !== null && inRepair !== had.in_repair)) {
			say(w, r.line, `${name} has ${had.on_hand} on hand${had.in_repair ? `, ${had.in_repair} in repair` : ''} here. Count it on its page: that checks its bookings first.`);
			continue;
		}
		const hasOpts = await all<{ id: number; name: string; on_hand: number }>(sql`SELECT id, name, on_hand FROM model_options WHERE model_id = ${had.id}`, w.s);
		const clash = opts.options.find((o) => o.count !== null && hasOpts.some((h) => low(h.name) === low(o.name) && h.on_hand !== o.count));
		if (clash) {
			say(w, r.line, `${name} (${clash.name}) has another count here. Count it on its page: that checks its bookings first.`);
			continue;
		}
		const fresh = opts.options.filter((o) => !hasOpts.some((h) => low(h.name) === low(o.name)));
		if (hasOpts.length + fresh.length > 20) {
			say(w, r.line, `${name} can have up to 20 options.`);
			continue;
		}
		const changes: string[] = [];
		if (cat === CLEAR ? had.category_id !== null : cat && low(cat) !== low(had.cat ?? '')) {
			const to = cat === CLEAR ? null : await ensureCategory(w, cat);
			await setCol(w, 'models', had.id, 'category_id', had.category_id, to);
			changes.push(`category ${had.cat ?? '(none)'} → ${cat === CLEAR ? '(none)' : cat}`);
		}
		const desc = want(r.cells.description, had.description);
		if (desc !== had.description) {
			await setCol(w, 'models', had.id, 'description', had.description, desc);
			changes.push('description');
		}
		if (counted && (place === CLEAR ? had.location_id !== null : !!place && low(place) !== low(had.place ?? ''))) {
			const to = place === CLEAR ? null : await ensureLocation(w, place);
			await setCol(w, 'models', had.id, 'location_id', had.location_id, to);
			changes.push(`location ${had.place ?? '(none)'} → ${place === CLEAR ? '(none)' : place.trim()}`);
		}
		if (opts.label && opts.label !== had.option_label) {
			await setCol(w, 'models', had.id, 'option_label', had.option_label, opts.label);
			changes.push(`options are of ${opts.label}`);
		}
		for (const o of fresh) await addSheetOption(w, had.id, o.name, counted ? (o.count ?? 0) : 0, counted);
		if (fresh.length) changes.push(`options added: ${fresh.map((o) => o.name).join(', ')}`);
		changes.push(...(await rowExtras(w, r, had.id)), ...(await rowPictures(w, r, { kind: 'model', id: had.id })));
		w.rows.push(changes.length ? { line: r.line, action: 'change', what: `model ${name}${away}`, changes } : { line: r.line, action: 'same', what: `${name}${away}` });
	}
}
/** An option a sheet adds (Undo takes it off again while nothing uses it). Counted stock's options get labels. */
async function addSheetOption(w: Walk, modelId: number, name: string, onHand: number, counted: boolean) {
	const id = (await run(
		sql`INSERT INTO model_options (model_id, name, on_hand, in_repair, code, created_at) VALUES (${modelId}, ${name}, ${onHand}, 0, ${counted ? await newCode(w.s) : null}, ${nowIso()})`,
		w.s
	)).lastInsertRowid;
	w.undo.push({ t: 'model_options', id, col: '', from: null, to: null });
}

/**
 * Reads the Kits sheet.
 * @param w The walk: who, when, and what it has found so far.
 * @param rows The sheet’s rows, as read.
 */
export async function walkKits(w: Walk, rows: SheetRow[]) {
	const once = firstOnly(w);
	for (const r of rows) {
		const c = r.cells;
		const code = (c.code ?? '').trim();
		let had: { id: number; code: string; name: string; kit_model_id: number; km: string; status: string } | undefined;
		if (code) {
			if (!once('c' + code.toUpperCase(), r.line, `Code ${code}`)) continue;
			had = await get(
				sql`SELECT k.id, k.code, k.name, k.kit_model_id, km.name AS km, k.status FROM kits k JOIN kit_models km ON km.id = k.kit_model_id WHERE upper(k.code) = ${code.toUpperCase()}`,
				w.s
			);
			const whose = had ? null : await codeTaken(code, w.s);
			if (whose) {
				say(w, r.line, `Code ${code} is the code of ${whose.what} already. Give the kit another code, or leave it empty for a new one.`);
				continue;
			}
		} else if (c.name) {
			const named = await all<typeof had & object>(
				sql`SELECT k.id, k.code, k.name, k.kit_model_id, km.name AS km, k.status FROM kits k JOIN kit_models km ON km.id = k.kit_model_id WHERE lower(k.name) = lower(${(c.name).trim()})`,
				w.s
			);
			if (!once('n' + key(c.name), r.line, c.name)) continue;
			if (named.length > 1) {
				say(w, r.line, `${named.length} kits are called ${c.name}. Give this row the code of the one you mean.`);
				continue;
			}
			had = named[0];
		}
		if (!had) {
			if (!c.name || !c.kit_model) {
				say(
					w, r.line,
					`${code ? `No kit here has the code ${code}. To add it, give the row ` : 'A new kit needs '}${!c.name && !c.kit_model ? 'a name and a kit model' : !c.name ? 'a name' : 'a kit model'}.`
				);
				continue;
			}
			const newCodes = codesGiven(c, []);
			const codesWhy = newCodes.includes(code.toUpperCase()) ? `${code} is this kit’s own code already.` : await codesProblem(newCodes, null, w.s, 'kit');
			if (codesWhy) {
				say(w, r.line, codesWhy);
				continue;
			}
			const km = await ensureKitModel(w, c.kit_model);
			const newCodeFor = code || (await newCode(w.s));
			const kid = (await run(
				sql`INSERT INTO kits (kit_model_id, code, name, status, created_at, import_id) VALUES (${km}, ${newCodeFor}, ${c.name}, ${c.status || 'in_service'}, ${nowIso()}, ${w.imp})`,
				w.s
			)).lastInsertRowid;
			await added(w, 'kits', kid);
			if (!code) await queueLabels({ kits: [kid], why: 'new' }, null, w.s);
			if (newCodes.length) await setCodes({ kitId: kid }, newCodes, w.s);
			w.rows.push({ line: r.line, action: 'add', what: `kit ${c.name}${code ? ` (${code})` : ''}` });
			continue;
		}
		// Every refusal is decided before anything on the row is written: a row the check calls left out changes
		// nothing.
		const kmMoves = !!c.kit_model && low(c.kit_model) !== low(had.km);
		if (kmMoves) {
			if (await isOut({ kit: had.id }, w.s)) {
				say(w, r.line, `${had.name} is out, so its kit model can’t change now. Check it in first.`);
				continue;
			}
			// Moving it takes one kit from its old kit model, as taking it out of service would.
			const why = await outOfServiceProblem({ kitId: had.id }, 'maintenance', w.s, w.now);
			if (why) {
				say(w, r.line, `${had.name}: its kit model can’t change now. ${why.replace(/^.*?: /, '')}`);
				continue;
			}
		}
		const statusMoves = !!c.status && c.status !== had.status;
		if (statusMoves) {
			const why = await outOfServiceProblem({ kitId: had.id }, c.status!, w.s, w.now);
			if (why) {
				say(w, r.line, `${had.name}: ${why}`);
				continue;
			}
		}
		const codesHad = c.other_codes || c.tag_codes ? (await codesOf({ kitId: had.id }, w.s)).map(writeCode) : [];
		const codesTo = codesGiven(c, codesHad);
		const codesMove = codesText(codesTo) !== codesText(codesHad);
		const codesWhy = codesMove ? await codesProblem(codesTo, { kitId: had.id }, w.s) : null;
		if (codesWhy) {
			say(w, r.line, `${had.name}: ${codesWhy}`);
			continue;
		}
		const changes: string[] = [];
		const name = want(c.name, had.name);
		if (name !== had.name) {
			await setCol(w, 'kits', had.id, 'name', had.name, name);
			changes.push(`name ${had.name} → ${name}`);
		}
		if (kmMoves) {
			await setCol(w, 'kits', had.id, 'kit_model_id', had.kit_model_id, await ensureKitModel(w, c.kit_model!));
			changes.push(`kit model ${had.km} → ${c.kit_model}`);
		}
		if (statusMoves) {
			await setCol(w, 'kits', had.id, 'status', had.status, c.status!);
			changes.push(`status ${had.status.replace('_', ' ')} → ${c.status!.replace('_', ' ')}`);
		}
		if (codesMove) {
			await setCodes({ kitId: had.id }, codesTo, w.s);
			w.undo.push({ t: 'kits', id: had.id, col: 'codes', from: codesText(codesHad) || null, to: codesText(codesTo) || null });
			changes.push(`other codes ${codesText(codesHad) || '(none)'} → ${codesText(codesTo) || '(none)'}`);
		}
		w.rows.push(changes.length ? { line: r.line, action: 'change', what: `kit ${had.name}`, changes } : { line: r.line, action: 'same', what: had.name });
	}
}

/**
 * An Items row of a model this file adds as counted stock: its pieces go on hand, and no item is made.
 * @param w The walk: who, when, and what it has found so far.
 * @param r The row.
 * @param model The model’s name.
 * @param qty How many pieces the row says.
 * @param single What only a piece with a label of its own can have (a serial number), when the row has it: it is refused.
 * @param counting The counted models of this file so far, by name.
 */
export async function countRow(w: Walk, r: SheetRow, model: string, qty: number, single: string, counting: Map<string, { id: number; on: number; about: string[]; place: string }>) {
	const c = r.cells;
	const k = model.trim().toLowerCase();
	const set = (v: string | undefined) => !!v && v !== CLEAR;
	const no = single || (set(c.kit) ? 'a kit' : set(c.option) ? 'an option' : c.status && c.status !== 'in_service' ? `the status ${c.status.replace(/_/g, ' ')}` : '');
	if (no) {
		say(w, r.line, `${model} is only counted, so this row can’t have ${no}. Keep it as items, or empty that cell.`);
		return;
	}
	const had = counting.get(k);
	const on = (had?.on ?? 0) + qty;
	if (on > MAX_COUNTED) {
		say(w, r.line, `${model}: at most ${MAX_COUNTED.toLocaleString('en-US')} can be on hand.`);
		return;
	}
	// Its notes and a plugin's columns have no place of their own on a counted model, nor has a second location: they go
	// in its description, so nothing in the file is lost.
	const place = had?.place || (set(c.location) ? c.location.trim() : ''), apart = set(c.location) && low(c.location) !== low(place);
	const said = [want(c.notes, ''), apart ? `Also kept in ${c.location}.` : '', ...[...(w.extra?.by ?? [])].map(([col, l]) => (set(c[col]) ? `${l.label}: ${c[col]}` : ''))].filter(Boolean);
	const lines = [...new Set([...(had?.about ?? []), ...said])];
	const about = lines.join('\n');
	if (had) {
		if (place && !had.place) await run(sql`UPDATE models SET location_id = ${await ensureLocation(w, place)} WHERE id = ${had.id}`, w.s);
		had.place = place;
		await run(sql`UPDATE models SET on_hand = ${on}, description = ${about} WHERE id = ${had.id}`, w.s);
		had.on = on;
		had.about = lines;
		await reprint(w, 'models', had.id);
	} else {
		const cid = set(c.category) ? await ensureCategory(w, c.category) : null, at = place ? await ensureLocation(w, place) : null;
		const mid = (
			await run(
				sql`INSERT INTO models (name, category_id, description, tracking, on_hand, in_repair, code, option_label, location_id, created_at, import_id)
				    VALUES (${model.trim()}, ${cid}, ${about}, 'bulk', ${on}, 0, ${await newCode(w.s)}, '', ${at}, ${nowIso()}, ${w.imp})`,
				w.s
			)
		).lastInsertRowid;
		await added(w, 'models', mid);
		(await idsOf(w, 'models')).set(k, mid);
		counting.set(k, { id: mid, on, about: lines, place });
		note(w, 'counted model', model);
	}
	await rowOnModel(w, r, counting.get(k)!.id, model);
	await rowPictures(w, r, { kind: 'model', id: counting.get(k)!.id }, true);
	w.countable.set(k, { name: w.countable.get(k)?.name ?? model.trim(), qty: on, counted: true });
	w.rows.push({ line: r.line, action: 'add', ...(qty > 1 ? { n: qty } : {}), what: `${qty.toLocaleString('en-US')} × ${model}, only counted` });
}
