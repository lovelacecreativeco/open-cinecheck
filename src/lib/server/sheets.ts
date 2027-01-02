// Spreadsheets for every table, the database half (opencinecheck.com/docs/reference/spreadsheet-columns). One function per sheet walks the rows and
// writes; a check runs exactly the same walk inside a transaction that is then rolled back, so what the check says is
// what Apply does. Apply runs it again and refuses when the answer differs (the data changed since the check).
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { all, get, run, type Store } from './db.ts';
import { parseCsvFull } from '../csv.ts';
import {
	columnAt, isPlainList, keepAs, listLines, listPrices, listTitles, matchKey, maybeTitles, nameKey, plainList, pricesToRates,
	renameModels, tailCount, uncountedLines, untitled, readSheet, sheetFor, type Column, type Problem, type SheetKey
} from '../sheets.ts';
import { sheetMatches } from './sheet-matches.ts';
import { low, sheetExtras } from './sheet-rows.ts';
import { type SheetPlan, modelExtras, Used, walk, type Alike } from './sheet-walk.ts';
export { sheetExtras, exportSheet, sheetRowCount, type RowAction, type PlanRow, type KeptOnModel } from './sheet-rows.ts';
export { modelExtras, type SheetPlan, type Alike } from './sheet-walk.ts';
export { sheetImport, recentSheetImports, undoSheet, type SheetImport, type UndoAnswer } from './sheet-undo.ts';

/** Every plugin column a file for this sheet may have. */
const readCols = async (k: SheetKey, staffId: number | null, s?: Store): Promise<Column[]> => [...((await sheetExtras(k, s, staffId))?.cols ?? []), ...(await modelExtras(k, s, staffId)).cols];

/** What importing this file would do. Writes nothing. */
export async function checkSheet(k: SheetKey, text: string, staffId: number | null, now = new Date(), s?: Store): Promise<SheetPlan> {
	const { id: _id, ...plan } = await walk(k, text, staffId, true, now, s);
	return plan;
}

/**
 * Import it, if it still does what the check said (`print`).
 * @throws An Error when the sheet would do something else now than the check said. Nothing is written then.
 */
export async function applySheet(
	k: SheetKey, text: string, print: string, staffId: number | null, now = new Date(), s?: Store
): Promise<{ ok: true; id: number; plan: SheetPlan } | { ok: false; plan: SheetPlan }> {
	// Dry first: a stale check is refused without writing an imports row.
	const dry = await walk(k, text, staffId, true, now, s);
	if (dry.print !== print || (!dry.added && !dry.changed)) return { ok: false, plan: dry };
	const done = await walk(k, text, staffId, false, now, s);
	if (done.print !== print) throw new Error('The sheet changed between its check and its write.');
	return { ok: true, id: done.id, plan: done };
}

// ---------- kept checks ----------

const CHECK_HOURS = 24;

/** A file as its rows read, so the same list checked twice is known (how pieces are kept doesn't matter). */
async function fileMark(k: SheetKey, text: string, staffId: number | null, s?: Store): Promise<string> {
	const read = readSheet(k, text, await readCols(k, staffId, s), await sheetMatches(k, s));
	return createHash('sha256').update(JSON.stringify(read.rows.map(({ cells: { kept: _kept, ...cells } }) => cells))).digest('hex');
}
/** When the same file was imported in the last day and still stands: applying it again would add its new rows again. */
async function importedAgain(k: SheetKey, text: string, staffId: number | null, s?: Store): Promise<string | undefined> {
	const mark = `imported:${await fileMark(k, text, staffId, s)}:`;
	const done = await all<{ body: string }>(sql`SELECT body FROM sheet_checks WHERE sheet = ${k} AND used_at IS NOT NULL AND body LIKE ${`${mark}%`} ORDER BY id DESC`, s);
	for (const d of done) {
		const i = await get<{ at: string }>(sql`SELECT created_at AS at FROM imports WHERE id = ${Number(d.body.slice(mark.length))} AND undone_at IS NULL`, s);
		if (i) return i.at;
	}
	return undefined;
}

/** Check a file and keep it on the server: Apply sends the returned id, never the file again. */
export async function keepCheck(k: SheetKey, text: string, staffId: number | null, now = new Date(), s?: Store): Promise<SheetPlan & { check: number }> {
	const plan = await checkSheet(k, text, staffId, now, s);
	await run(sql`DELETE FROM sheet_checks WHERE created_at < ${new Date(now.getTime() - CHECK_HOURS * 3_600_000).toISOString()}`, s);
	const check = (await run(sql`INSERT INTO sheet_checks (sheet, staff_id, body, print, created_at) VALUES (${k}, ${staffId}, ${text}, ${plan.print}, ${now.toISOString()})`, s)).lastInsertRowid;
	return { ...plan, check, ...(await listOf(k, text, staffId, s)), again: plan.added ? await importedAgain(k, text, staffId, s) : undefined };
}
const categoryNames = async (s?: Store) => (await all<{ name: string }>(sql`SELECT name FROM categories`, s)).map((c) => c.name);
/** What an Items check asks about beside its plan. */
async function listOf(k: SheetKey, text: string, staffId: number | null, s?: Store): Promise<Pick<SheetPlan, 'list' | 'titles' | 'maybe' | 'alike' | 'prices'>> {
	if (k !== 'items') return {};
	if (!isPlainList(text)) return { alike: await alikeIn(text, staffId, s) };
	// A line that is a model here is that model, however it is written.
	const here = new Set((await all<{ name: string }>(sql`SELECT name FROM models`, s)).map((m) => low(m.name)));
	const cats = await categoryNames(s);
	const titles = listTitles(text, cats).filter((x) => !here.has(low(x)));
	const rated = (await modelExtras('items', s, staffId)).cols.some((c) => c.key === 'day_rate');
	return {
		list: listLines(text), titles, maybe: maybeTitles(text, cats).filter((x) => titles.includes(x)),
		alike: (await alikeIn(text, staffId, s)).filter((a) => !titles.includes(a.said)), prices: rated ? listPrices(text) : []
	};
}
/** A kept check as the page's ticks have it: what Apply would do with every question ticked but these (`not`: the names
 *  somebody took the tick off). Only for showing; what is kept, and its print, stay as they were. */
export async function asTicked<P extends SheetPlan & { check: number }>(plan: P, staffId: number | null, not: string[] = plan.maybe ?? [], now = new Date(), s?: Store): Promise<P> {
	const no = new Set(not.map(low));
	const titles = (plan.titles ?? []).filter((x) => !no.has(low(x)));
	if (!titles.length && !(plan.alike ?? []).some((a) => !no.has(low(a.said)))) return plan;
	const c = await get<{ body: string }>(sql`SELECT body FROM sheet_checks WHERE id = ${plan.check}`, s);
	if (!c) return plan;
	const body = titles.length ? untitled(c.body, titles, await categoryNames(s)) : c.body;
	const { print: _print, sheet: _sheet, columns: _columns, ...does } = await checkSheet(plan.sheet, joinAlike(body, (await alikeIn(body, staffId, s)).filter((a) => !no.has(low(a.said)))), staffId, now, s);
	return { ...plan, ...does };
}
const joinAlike = (text: string, a: Alike[]) =>
	renameModels(text, Object.fromEntries(a.map((x) => [low(x.said), x.is])), Object.fromEntries(a.flatMap((x) => (x.qty ? [[low(x.said), x.qty]] : []))));
/** Names in the file that no model has, beside the model (or the earlier name in the file) they only differ from in
 *  how they are written: a plural, a hyphen, a space. On a plain list also a name with a number after it, where the name
 *  without it is a model or another line: "C-stand 6" may be six of C-stand. */
async function alikeIn(text: string, staffId: number | null, s?: Store): Promise<Alike[]> {
	const read = readSheet('items', text, await readCols('items', staffId, s), await sheetMatches('items', s));
	const here = await all<{ name: string }>(sql`SELECT name FROM models ORDER BY id`, s);
	const exact = new Set(here.map((m) => low(m.name)));
	const by = new Map<string, string>();
	for (const m of here) if (!by.has(nameKey(m.name))) by.set(nameKey(m.name), m.name);
	const out: Alike[] = [];
	const uncounted = uncountedLines(text);
	const inFile = new Map<string, string>();
	if (uncounted.size) for (const r of read.rows) { const said = (r.cells.model ?? '').trim(); if (said && !inFile.has(nameKey(said))) inFile.set(nameKey(said), said); }
	for (const r of read.rows) {
		const said = (r.cells.model ?? '').trim();
		// A row with a code is that item, whatever its model is called.
		if (!said || exact.has(low(said))) continue;
		exact.add(low(said));
		const is = by.get(nameKey(said));
		if (is) {
			out.push({ said, is });
			continue;
		}
		const of = uncounted.has(low(said)) ? tailCount(said) : null;
		const base = of && (by.get(nameKey(of.name)) ?? inFile.get(nameKey(of.name)));
		if (of && base) out.push({ said, is: base, qty: of.qty });
		else by.set(nameKey(said), said);
	}
	return out;
}
/** The names ticked are the models they look like: the kept file says so, and is read again. */
export async function sameModels(check: number, said: string[], staffId: number | null, now = new Date(), s?: Store): Promise<(SheetPlan & { check: number; joined: Alike[] }) | null> {
	const c = await get<{ staff_id: number | null; body: string }>(sql`SELECT staff_id, body FROM sheet_checks WHERE id = ${check} AND sheet = 'items' AND used_at IS NULL`, s);
	if (!c || c.staff_id !== staffId) return null;
	const yes = new Set(said.map(low));
	const joined = (await alikeIn(c.body, staffId, s)).filter((a) => yes.has(low(a.said)));
	await run(sql`UPDATE sheet_checks SET pasted = coalesce(pasted, body), body = ${joinAlike(c.body, joined)} WHERE id = ${check} AND used_at IS NULL`, s);
	const plan = await recheckKept(check, staffId, now, s);
	return plan && { ...plan, joined };
}
/** An Items file with no heading row, read as a plain list where it is one; any other as it is. */
export async function asPlainList(text: string, s?: Store, staffId: number | null = null): Promise<string> {
	const cols = [...sheetFor('items').columns, ...(await readCols('items', staffId, s))];
	const match = await sheetMatches('items', s);
	return plainList(text, (h) => cols.find((c) => [c.key, c.label, ...(c.aliases ?? [])].some((a) => matchKey(a) === matchKey(h)))?.key ?? match.headings[matchKey(h)]?.replace('col:', '') ?? null)
		?? text;
}
/** These headings of a plain list (all it has, when not said) aren't gear: they name the category of what is under them. */
export async function dropTitle(check: number, staffId: number | null, now = new Date(), s?: Store, names?: string[]): Promise<(SheetPlan & { check: number }) | null> {
	const c = await get<{ staff_id: number | null; body: string }>(sql`SELECT staff_id, body FROM sheet_checks WHERE id = ${check} AND sheet = 'items' AND used_at IS NULL`, s);
	if (!c || c.staff_id !== staffId || !isPlainList(c.body)) return null;
	await run(sql`UPDATE sheet_checks SET pasted = coalesce(pasted, body), body = ${untitled(c.body, names, await categoryNames(s))} WHERE id = ${check} AND used_at IS NULL`, s);
	return recheckKept(check, staffId, now, s);
}

/** These lines' prices are day rates, not notes. Null when the check can't be changed any more. */
export async function ratePrices(check: number, names: string[], staffId: number | null, now = new Date(), s?: Store): Promise<(SheetPlan & { check: number }) | null> {
	const c = await get<{ staff_id: number | null; body: string }>(sql`SELECT staff_id, body FROM sheet_checks WHERE id = ${check} AND sheet = 'items' AND used_at IS NULL`, s);
	if (!c || c.staff_id !== staffId || !isPlainList(c.body)) return null;
	await run(sql`UPDATE sheet_checks SET pasted = coalesce(pasted, body), body = ${pricesToRates(c.body, names)} WHERE id = ${check} AND used_at IS NULL`, s);
	return recheckKept(check, staffId, now, s);
}

/**
 * A check that was kept is ready to be written, or why it isn't: it is gone or used, the records changed since, or
 * there is nothing to do.
 */
export type ApplyCheck = { ok: true; id: number; plan: SheetPlan } | { ok: false; plan?: SheetPlan; why: 'gone' | 'used' | 'changed' | 'nothing' | 'since' };

/**
 * Import a kept check once, if it still does what the check said. Only the staff member who checked it.
 * @param check The kept check.
 * @returns The import's id and what it did; or why not (`gone`, `used`, `since`, `nothing` or `changed`), with a new
 *   check where there is one.
 * @throws An Error when the records changed in the moment between the check and the write. Nothing is written
 * then.
 */
export async function applyCheck(check: number, staffId: number | null, now = new Date(), s?: Store): Promise<ApplyCheck> {
	const c = await get<{
		sheet: SheetKey; staff_id: number | null; body: string; print: string; used_at: string | null; created_at: string; pasted: string | null
	}>(sql`SELECT sheet, staff_id, body, pasted, print, used_at, created_at FROM sheet_checks WHERE id = ${check}`, s);
	if (!c || c.staff_id !== staffId || now.getTime() - new Date(c.created_at).getTime() > CHECK_HOURS * 3_600_000) return { ok: false, why: 'gone' };
	if (c.used_at) return { ok: false, why: 'used' };
	// Another import since this check (the same file checked in a second tab and applied there) may have added these
	// very rows: rows with no code or serial would come in twice and look the same to the check.
	const since = await get(sql`SELECT 1 AS x FROM imports WHERE created_at > ${c.created_at} AND undone_at IS NULL LIMIT 1`, s);
	const dry = await walk(c.sheet, c.body, staffId, true, now, s);
	if (since && (dry.added || dry.changed)) return { ok: false, plan: dry, why: 'since' };
	if (!dry.added && !dry.changed) return { ok: false, plan: dry, why: 'nothing' };
	if (dry.print !== c.print) return { ok: false, plan: dry, why: 'changed' };
	try {
		const done = await walk(c.sheet, c.body, staffId, false, now, s, check);
		if (done.print !== c.print) throw new Error('The sheet changed between its check and its write.');
		// Keep only the rows it left out (to fix and bring in on their own); the file itself goes.
		await run(sql`UPDATE imports SET left_out = ${leftOutCsv(c.body, done.problems, c.sheet)} WHERE id = ${done.id}`, s);
		await run(sql`UPDATE sheet_checks SET pasted = NULL, body = ${`imported:${await fileMark(c.sheet, c.pasted ?? c.body, staffId, s)}:${done.id}`} WHERE id = ${check}`, s);
		return { ok: true, id: done.id, plan: { ...done, list: c.sheet === 'items' && isPlainList(c.body) ? listLines(c.body) : undefined } };
	} catch (e) {
		if (e instanceof Used) return { ok: false, why: 'used' };
		throw e;
	}
}
/**
 * The header and the rows at these line numbers, cells as they were (a problem on row 1 is about the whole file).
 * @param text The file that was checked.
 * @param problems What was wrong with it.
 * @param k Which sheet, so that a column whose heading was matched keeps its name.
 * @returns A smaller file to mend and bring back. Empty when no row was left out.
 */
export function leftOutCsv(text: string, problems: Problem[], k?: SheetKey): string {
	const lines = new Set(problems.map((p) => p.line).filter((n) => n > 1));
	if (!lines.size) return '';
	const { rows, numbers } = parseCsvFull(text);
	// The cells as they were, with a formula made inert as the exports do (reading it back takes the guard off, so the
	// fixed file imports the same; a cell already guarded is left as it is).
	const inert = (v: string) => (/^[=+@\t\r]/.test(v) || (/^-/.test(v) && !/^-\d+(\.\d+)?$/.test(v) && v !== '-') ? `'${v}` : v);
	const q = (raw: string) => {
		const v = inert(raw);
		return /[",;\t\r\n]/.test(v) || v !== v.trim() ? `"${v.replace(/"/g, '""')}"` : v;
	};
	// A booking is its rows together: one row's problem leaves the whole booking out, so the file carries every row
	// of it, or the fixed file would bring back a booking with lines missing.
	const at = k === 'bookings' ? columnAt('bookings', rows[0] ?? [], 'booking') : -1;
	const groups = new Set(at < 0 ? [] : rows.flatMap((r, i) => (i > 0 && lines.has(numbers[i]) ? [(r[at] ?? '').trim()] : [])).filter(Boolean));
	const keep = rows.filter((r, i) => i === 0 || lines.has(numbers[i]) || (at >= 0 && groups.has((r[at] ?? '').trim())));
	return keep.length > 1 ? keep.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n' : '';
}
/** The lines an import left out, as a file to put right and bring back. */
export async function leftOut(id: number, s?: Store): Promise<{ sheet: string; csv: string } | null> {
	const r = await get<{ sheet: string; left_out: string }>(sql`SELECT sheet, left_out FROM imports WHERE id = ${id} AND sheet <> 'gear'`, s);
	return r && r.left_out ? { sheet: r.sheet, csv: r.left_out } : null;
}
/** The minute job: day-old checks and left-out rows go (they can hold people's details). */
export async function tidySheets(now = new Date(), s?: Store) {
	const day = new Date(now.getTime() - CHECK_HOURS * 3_600_000).toISOString();
	await run(sql`DELETE FROM sheet_checks WHERE created_at < ${day}`, s);
	await run(sql`UPDATE imports SET left_out = '' WHERE left_out <> '' AND created_at < ${day}`, s);
}

/** Which sheet a kept check is for (to keep the page on it). */
/** A kept check's plan again, for "check it as this sheet anyway" after the page said it looks like another sheet
 * . Only the staff member who checked it, only while it can still be applied. */
export async function keptCheckPlan(check: number, staffId: number | null, now = new Date(), s?: Store): Promise<(SheetPlan & { check: number }) | null> {
	const c = await get<{
		sheet: SheetKey; staff_id: number | null; body: string; pasted: string | null; used_at: string | null; created_at: string
	}>(sql`SELECT sheet, staff_id, body, pasted, used_at, created_at FROM sheet_checks WHERE id = ${check}`, s);
	if (!c || c.used_at || c.staff_id !== staffId || now.getTime() - new Date(c.created_at).getTime() > CHECK_HOURS * 3_600_000) return null;
	const plan = await checkSheet(c.sheet, c.body, staffId, now, s);
	return { ...plan, check, ...(await listOf(c.sheet, c.body, staffId, s)), again: plan.added ? await importedAgain(c.sheet, c.pasted ?? c.body, staffId, s) : undefined };
}
/** A kept check read again after the matching step changed how its sheet reads: its new plan, kept as the one Apply
 *  holds it to. Null when it can't be applied any more. */
export async function recheckKept(check: number, staffId: number | null, now = new Date(), s?: Store): Promise<(SheetPlan & { check: number }) | null> {
	const plan = await keptCheckPlan(check, staffId, now, s);
	if (plan) await run(sql`UPDATE sheet_checks SET print = ${plan.print} WHERE id = ${check}`, s);
	return plan;
}
/** A kept check read again with these new models only counted, or labeled one by one. Null when it can't be applied. */
export async function recount(check: number, kept: Record<string, 'items' | 'counted'>, staffId: number | null, now = new Date(), s?: Store): Promise<(SheetPlan & { check: number }) | null> {
	const c = await get<{ sheet: SheetKey; staff_id: number | null; body: string; used_at: string | null }>(sql`SELECT sheet, staff_id, body, used_at FROM sheet_checks WHERE id = ${check}`, s);
	if (!c || c.sheet !== 'items' || c.used_at || c.staff_id !== staffId) return null;
	const body = keepAs(c.body, kept, await readCols('items', staffId, s), await sheetMatches('items', s));
	await run(sql`UPDATE sheet_checks SET pasted = coalesce(pasted, body), body = ${body} WHERE id = ${check} AND used_at IS NULL`, s);
	return recheckKept(check, staffId, now, s);
}
/** The ticks as they stand on the page: headings, the names that are models already here (`same`), then what is only counted. Null
 *  when the check can't be applied any more. */
export async function tickCheck(check: number, kept: Record<string, 'items' | 'counted'>, same: string[], staffId: number | null, now = new Date(), s?: Store, titles: string[] = []) {
	if (titles.length) await dropTitle(check, staffId, now, s, titles);
	const r = same.length ? await sameModels(check, same, staffId, now, s) : null;
	const joined = r?.joined ?? [];
	// A tick on “C-stands” is about C-stand once they are one, where that is still a new model to ask about.
	const said: Record<string, 'items' | 'counted'> = { ...Object.fromEntries(joined.flatMap((j) => (kept[low(j.said)] ? [[low(j.is), kept[low(j.said)]]] : []))), ...kept };
	const plan = await recount(check, said, staffId, now, s);
	return plan && { ...plan, joined };
}
/** Apply with the ticks as they stand on the page: whoever ticks and presses Apply means both. A file whose answer
 *  changed since its check is refused as ever, before the ticks are read. */
export async function applyTicked(
	check: number, kept: Record<string, 'items' | 'counted'>, staffId: number | null, now = new Date(), s?: Store, same: string[] = [],
	titles: string[] = []
): Promise<ApplyCheck> {
	const c = await get<{ print: string }>(sql`SELECT print FROM sheet_checks WHERE id = ${check}`, s);
	const plan = c && (await keptCheckPlan(check, staffId, now, s));
	if (plan && plan.print === c.print && (same.length || titles.length)) await tickCheck(check, kept, same, staffId, now, s, titles);
	else if (plan
		&& plan.print === c.print
		&& plan.countable.some((m) => (kept[m.name.toLowerCase()] ?? (m.counted ? 'counted' : 'items')) !== (m.counted ? 'counted' : 'items'))) await recount(check, kept, staffId, now, s);
	return applyCheck(check, staffId, now, s);
}
/** Which sheet a kept check is for, or null. */
export async function checkSheetKey(check: number, s?: Store): Promise<SheetKey | null> {
	return (await get<{ sheet: SheetKey }>(sql`SELECT sheet FROM sheet_checks WHERE id = ${check}`, s))?.sheet ?? null;
}
