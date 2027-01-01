// Walks a spreadsheet that is brought in, row by row, one walk per kind of sheet. The check is the same walk, undone at its end,
// so what is shown first is what is then done. One of the parts of sheets.ts.
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { audit, here, immediate, nowIso, run, type Store } from './db.ts';
import { readSettings } from './settings.ts';
import { CLEAR, matchKey, readSheet, sheetFor, type Column, type Problem, type SheetKey, type SheetRow } from '../sheets.ts';
import { type LiveField } from './record-fields.ts';
import { readValue } from '../record-fields.ts';
import { sheetMatches } from './sheet-matches.ts';
import { pictureSites } from './picture-links.ts';
import { siteAllowed } from '../picture-links.ts';
import { type PlanRow, type KeptOnModel, sheetExtras, type Walk } from './sheet-rows.ts';
import { walkNames, walkModels, walkKits } from './sheet-walk-gear.ts';
import { walkItems } from './sheet-walk-items.ts';
import { walkBorrowers, walkBookings } from './sheet-walk-people.ts';
export { rowPrint, isOut, type Printed } from './sheet-walk-gear.ts';


/** What a sheet would do, line by line, before anything is written. */
export interface SheetPlan {
	keptOnModel?: KeptOnModel[];
	sheet: SheetKey;
	rows: PlanRow[];
	problems: Problem[];
	columns: { read: string[]; ignored: string[]; counts?: string[]; guessed?: Array<{ said: string; key: string; kept?: boolean }> };
	/** Status words the sheet didn't know, by column (the matching step offers to read them as ours). */
	unknown: Record<string, string[]>;
	/** What it adds, a row of eight counted as eight. */
	added: number;
	changed: number;
	/** How many of those are only counted, with no label. */
	pieces: number;
	/** A list pasted with no headings, as it was read (sheets.ts plainList). Its rows are one lower than its lines. */
	list?: Array<{ name: string; qty: number }>;
	/** Its lines that look like headings (CAMERAS, Grip:): asked about, ticked as headings to start with. */
	titles?: string[];
	/** Of those, the ones that may as well be gear: their tick starts off. */
	maybe?: string[];
	/** New models whose names differ from another's only in how they are written: is it that one? */
	alike?: Alike[];
	/** On a plain list, prices that didn't say they are for a day, where models have a day rate: the page asks. */
	prices?: Array<{ name: string; said: string }>;
	/** When this same file was imported in the last day and not undone. */
	again?: string;
	/** The rows that add or change something. */
	doing: number;
	same: number;
	/** New models on the Items sheet with several pieces and no codes: labeled one by one, or only counted? */
	countable: Array<{ name: string; qty: number; counted: boolean }>;
	/** Other records the sheet adds on the way (a new category named on the Models sheet). */
	also: string[];
	/** "a day rate on 4 models": what the rows set on models that had none. */
	sets?: string[];
	/** New items with no code and no serial: imported again, they would be added again. */
	noKey: number;
	/** Links to pictures: how many it asks for, from which sites (and whether each is on the list now), and the ones that
	 *  can't be used. The rest of their rows comes in. */
	pictures?: { asked: number; sites: Array<{ site: string; n: number; allowed: boolean }>; left: Array<{ line: number; said: string; why: string }>; leftTotal: number };
	/** What the check saw: Apply refuses when its own run differs. */
	print: string;
}

class DryRun extends Error {
	plan: SheetPlan & { id: number };
	constructor(plan: SheetPlan & { id: number }) {
		super('dry run');
		this.plan = plan;
	}
}
/** The Models sheet's plugin columns an Items file may carry too (a day rate): they go on the model of the row. */
export async function modelExtras(k: SheetKey, s?: Store, staffId?: number | null): Promise<{ cols: Column[]; by: Map<string, LiveField> }> {
	if (k !== 'items') return { cols: [], by: new Map() };
	const names = (c: Column) => [c.key, c.label, ...(c.aliases ?? [])].map(matchKey);
	const taken = new Set([...sheetFor('items').columns, ...((await sheetExtras('items', s, staffId))?.cols ?? [])].flatMap(names));
	const all_ = await sheetExtras('models', s, staffId);
	const cols = (all_?.cols ?? []).filter((c) => !names(c).some((x) => taken.has(x)));
	return { cols, by: new Map(cols.map((c) => [c.key, all_!.by.get(c.key)!])) };
}

/** The function that reads each sheet. */
const WALK: Record<SheetKey, (w: Walk, rows: SheetRow[]) => Promise<void>> = {
	categories: (w, r) => walkNames(w, r, 'categories', 'category'),
	kit_models: (w, r) => walkNames(w, r, 'kit_models', 'kit model'),
	models: walkModels,
	kits: walkKits,
	items: walkItems,
	borrowers: walkBorrowers,
	bookings: walkBookings
};

/** The kept check was used already: the same import sent twice. */
export class Used extends Error {}

/**
 * Reads a sheet and does what it says, all in one transaction. A check does the same and rolls it back, so the
 * check and the import can't disagree.
 * @param k Which sheet.
 * @param text The file, as CSV text.
 * @param dry Roll it back: only say what it would do.
 * @param claim The kept check this import uses up.
 * @returns What it did, or would do, with the import’s number.
 * @throws {Used} When that check was used already.
 */
export async function walk(k: SheetKey, text: string, staffId: number | null, dry: boolean, now: Date, s?: Store, claim?: number): Promise<SheetPlan & { id: number }> {
	const ex = await sheetExtras(k, s, staffId);
	const onModel = await modelExtras(k, s, staffId);
	const read = readSheet(k, text, [...(ex?.cols ?? []), ...onModel.cols], await sheetMatches(k, s));
	// A plugin cell that doesn't read (an amount that isn't one) leaves its row out, before anything is written.
	if (ex || onModel.by.size)
		read.rows = read.rows.filter((r) => {
			const bad = [...(ex?.by ?? []), ...onModel.by].flatMap(([col, l]) => {
				const v = r.cells[col];
				if (!v || v === CLEAR) return [];
				const x = readValue(l.field, v, false);
				return 'error' in x ? [x.error.replace(l.field.label, l.label)] : [];
			});
			if (bad.length) read.problems.push({ line: r.line, message: bad.join(' ') });
			return !bad.length;
		});
	const tz = (await readSettings(s)).timeZone;
	const go = async () => {
		const st = await here(s);
		// A kept check is claimed in the same transaction as the write: the second Apply of one check finds it used.
		if (claim !== undefined && !(await run(sql`UPDATE sheet_checks SET used_at = ${nowIso()} WHERE id = ${claim} AND used_at IS NULL`, st)).changes) throw new Used();
		const imp = (await run(sql`INSERT INTO imports (staff_id, sheet, created_at) VALUES (${staffId}, ${k}, ${nowIso()})`, st)).lastInsertRowid;
		const w: Walk = {
			imp, staffId, tz, now, rows: [], problems: [...read.problems], countable: new Map(), undo: [], sets: new Map(), also: new Map(),
			alsoNames: new Map(), noKey: 0, s: st, extra: ex ? { kind: ex.kind, by: ex.by } : undefined, onModel, kept: new Map(),
			pictures: { sites: new Map(), left: [] }
		};
		await WALK[k](w, read.rows);
		w.problems.sort((a, b) => a.line - b.line);
		w.rows.sort((a, b) => a.line - b.line);
		const adds = w.rows.filter((r) => r.action === 'add');
		const added = adds.reduce((n, r) => n + (r.n ?? 1), 0);
		const changed = w.rows.filter((r) => r.action === 'change').length;
		const also = [...w.also].map(([what, n]) => {
			const count = `${n} ${n === 1 ? what : what.endsWith('y') ? `${what.slice(0, -1)}ies` : `${what}s`}`;
			const names = w.alsoNames.get(what) ?? [];
			if (!names.length) return count;
			return `${count} (${names.join(', ')}${n > names.length ? ` and ${n - names.length} more` : ''})`;
		});
		const body = {
			...(w.sets.size ? { sets: [...w.sets].map(([what, n]) => `${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what} on ${n.toLocaleString('en-US')} ${n === 1 ? 'model' : 'models'}`) } : {}),
			...(w.kept.size ? { keptOnModel: [...w.kept.values()] } : {}), sheet: k, rows: w.rows, problems: w.problems, columns: read.columns,
			unknown: read.unknown ?? {}, added, pieces: [...w.countable.values()].reduce((n, m) => n + (m.counted ? m.qty : 0), 0), changed,
			doing: adds.length + changed, same: w.rows.length - adds.length - changed,
			countable: [...w.countable.values()].filter((m) => m.qty > 1).sort((a, b) => b.qty - a.qty || (a.name < b.name ? -1 : 1)), also,
			noKey: w.noKey
		};
		// Beside the print, not in it: allowing a site between the check and Apply is no reason to refuse.
		const allowed = w.pictures.sites.size ? await pictureSites(st) : [];
		const pictures = w.pictures.sites.size || w.pictures.left.length
			? {
				asked: [...w.pictures.sites.values()].reduce((a, b) => a + b, 0), sites: [...w.pictures.sites].map(([site, n]) => ({ site, n, allowed: siteAllowed(allowed, site) })).sort((a, b) => b.n - a.n || (a.site < b.site ? -1 : 1)),
				left: w.pictures.left.slice(0, 50), leftTotal: w.pictures.left.length
			}
			: undefined;
		const plan: SheetPlan & { id: number } = { ...body, ...(pictures ? { pictures } : {}), id: imp, print: createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 24) };
		if (dry) throw new DryRun(plan);
		await run(sql`UPDATE imports SET added = ${added}, pieces = ${body.pieces}, changed = ${changed}, skipped = ${w.problems.length}, undo = ${JSON.stringify(w.undo)} WHERE id = ${imp}`, st);
		await audit('sheet_imported', 'import', imp, { sheet: k, added, changed, problems: w.problems.length }, staffId, st);
		return plan;
	};
	try {
		return await immediate(go, s);
	} catch (e) {
		if (e instanceof DryRun) return e.plan;
		throw e;
	}
}
/** A name in the file and the model it may be; `qty` when it reads as that many of it ("C-stand 6"). */
export interface Alike { said: string; is: string; qty?: number }
