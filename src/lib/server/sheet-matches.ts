// The import's matching step (opencinecheck.com/docs/developers/core-and-plugins): a file's headings the sheet doesn't know, and status words
// it doesn't use, matched once by an administrator. Kept per sheet, so the next file from the same place reads the
// same way with no choices; readSheet applies them (SheetMatch).
import { sql } from 'kysely';
import { matchKey, sheetFor, type SheetKey, type SheetMatch } from '../sheets.ts';
import { all, audit, immediate, run, type Store } from './db.ts';
import { addCustomField, customFields } from './custom-fields.ts';
import { modelExtras, sheetExtras } from './sheets.ts';
import type { RecordKind } from '../plugin-api.ts';

/** Which custom fields a sheet's rows can hold (the Kits, Categories and Bookings sheets have none). */
export const SHEET_FIELD_KIND: Partial<Record<SheetKey, RecordKind>> = { models: 'model', kit_models: 'kit_model', items: 'item', borrowers: 'borrower' };
const MAX_MATCHES = 200;

/** A sheet's saved matches, as readSheet takes them. */
export async function sheetMatches(k: SheetKey, s?: Store): Promise<SheetMatch> {
	const rows = await all<{ kind: string; col: string; said: string; target: string }>(sql`SELECT kind, col, said, target FROM sheet_matches WHERE sheet = ${k}`, s);
	const m: SheetMatch = { headings: {}, words: {} };
	for (const r of rows) {
		if (r.kind === 'column') m.headings[r.said] = r.target;
		else (m.words[r.col] ??= {})[r.said] = r.target;
	}
	return m;
}

/** A sheet's saved matches as people read them, for the page (heading → where it goes). */
export async function matchList(k: SheetKey, s?: Store): Promise<Array<{ kind: 'column' | 'word'; col: string; said: string; to: string }>> {
	const rows = await all<{ kind: 'column' | 'word'; col: string; said: string; target: string }>(sql`SELECT kind, col, said, target FROM sheet_matches WHERE sheet = ${k} ORDER BY kind, col, said`, s);
	const ex = await sheetExtras(k, s);
	const cols = [...sheetFor(k).columns, ...(ex?.cols ?? [])];
	const word = (t: string) => (t === 'notes' ? 'added to notes' : t === 'skip' ? 'left out' : `read as ${cols.find((c) => `col:${c.key}` === t)?.label ?? t.slice(4)}`);
	return rows.map((r) => ({ kind: r.kind, col: r.col, said: r.said, to: r.kind === 'column' ? word(r.target) : `read as ${r.target.replace(/_/g, ' ')}` }));
}

/** What a heading in the sheet stands for. */
export interface MatchChoice { said: string; to: string }
/** What a word in a column stands for. */
export interface WordChoice { col: string; said: string; to: string }

/**
 * Keep what an administrator chose. A heading's `to`: col:<key>, notes, skip, or field (a new custom field named
 * after the heading, which then reads as its column). A word's `to`: one of the column's own values; '' forgets it.
 * Returns the problems in words (nothing is kept when there are any).
 * @param k Which sheet.
 * @param headings What each heading stands for.
 * @param words What each word in a cell stands for.
 * @returns The problems. Empty when it was kept.
 */
export async function saveMatches(k: SheetKey, headings: MatchChoice[], words: WordChoice[], staffId: number | null, s?: Store): Promise<string[]> {
	const spec = sheetFor(k);
	const ex = await sheetExtras(k, s, staffId);
	const cols = [...spec.columns, ...(ex?.cols ?? []), ...(await modelExtras(k, s, staffId)).cols];
	const problems: string[] = [];
	const hasNotes = cols.some((c) => c.key === 'notes');
	for (const h of headings) {
		const ok = h.to === 'skip'
			|| h.to === ''
			|| (h.to === 'notes' && hasNotes)
			|| (h.to === 'field' && !!SHEET_FIELD_KIND[k])
			|| (h.to.startsWith('col:') && cols.some((c) => `col:${c.key}` === h.to));
		if (!ok) problems.push(`“${h.said}” can’t go there.`);
	}
	for (const w of words) {
		const c = spec.columns.find((x) => x.key === w.col && x.kind === 'status');
		if (!c || (w.to && !c.values!.includes(w.to))) problems.push(`“${w.said}” can’t be read as ${w.to || 'that'}.`);
	}
	if (problems.length) return problems;
	const now = new Date().toISOString();
	return immediate(async () => {
		const st = s;
		const out: string[] = [];
		for (const h of headings) {
			let to = h.to;
			if (to === 'field') {
				const kind = SHEET_FIELD_KIND[k]!;
				const label = h.said.trim().slice(0, 60);
				const r = await addCustomField({ entity: kind, label, type: 'text', choices: '', hint: '', listColumn: false }, staffId, st);
				const key = r.ok ? r.key : (await customFields(kind, st)).find((f) => f.label.toLowerCase() === label.toLowerCase())?.key;
				if (!key) {
					out.push(`“${h.said}”: ${r.ok ? '' : Object.values(r.errors).join(' ')}`);
					continue;
				}
				const now2 = await sheetExtras(k, st, staffId);
				const colKey = [...(now2?.by ?? [])].find(([, l]) => l.plugin === 'custom' && l.field.key === key)?.[0] ?? key;
				to = `col:${colKey}`;
			}
			const said = matchKey(h.said);
			await run(sql`DELETE FROM sheet_matches WHERE sheet = ${k} AND kind = 'column' AND col = '' AND said = ${said}`, st);
			if (to) await run(sql`INSERT INTO sheet_matches (sheet, kind, col, said, target, created_at) VALUES (${k}, 'column', '', ${said}, ${to}, ${now})`, st);
		}
		for (const w of words) {
			const said = w.said.trim().toLowerCase();
			await run(sql`DELETE FROM sheet_matches WHERE sheet = ${k} AND kind = 'word' AND col = ${w.col} AND said = ${said}`, st);
			if (w.to) await run(sql`INSERT INTO sheet_matches (sheet, kind, col, said, target, created_at) VALUES (${k}, 'word', ${w.col}, ${said}, ${w.to}, ${now})`, st);
		}
		const n = Number((await all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM sheet_matches WHERE sheet = ${k}`, st))[0]?.n ?? 0);
		if (n > MAX_MATCHES) out.push(`A sheet keeps at most ${MAX_MATCHES} matches. Forget some first.`);
		if (out.length) throw new Refused(out);
		await audit('sheet_matched', 'sheet', null, { sheet: k, headings: headings.length, words: words.length }, staffId, st);
		return [];
	}, s).catch((e) => {
		if (e instanceof Refused) return e.problems;
		throw e;
	});
}
class Refused extends Error {
	problems: string[];
	constructor(problems: string[]) {
		super('refused');
		this.problems = problems;
	}
}

/** Forget a sheet's matches: the next file asks again. */
export async function forgetMatches(k: SheetKey, staffId: number | null, s?: Store): Promise<number> {
	const n = (await run(sql`DELETE FROM sheet_matches WHERE sheet = ${k}`, s)).changes;
	if (n) await audit('sheet_matches_forgotten', 'sheet', null, { sheet: k, matches: n }, staffId, s);
	return n;
}
