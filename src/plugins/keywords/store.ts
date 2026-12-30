// Keywords: words of the staff's own on any record. A word may belong to a set ("Season", "Condition"); a set is only
// the name its words share, so there is nothing to set up first and none is left empty.
import type { PlainContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { PluginDb } from '../../lib/plugin-api.ts';
import { madeOf, recordThere } from '../about-records.ts';
import { mig } from '../kit.ts';

export const ID = 'keywords';
export const HOME = `/p/${ID}` as const;
export const W = 'p_keywords_words', ON = 'p_keywords_on';
/** The longest word, name of a set and note, and how many go on one record. */
export const NAME = 40, SET = 40, NOTE = 200, MOST = 30;

export const migrations = [mig('001_keywords', `CREATE TABLE ${W} (
	id INTEGER PRIMARY KEY, name TEXT NOT NULL, same TEXT NOT NULL UNIQUE, in_set TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE ${ON} (
	id INTEGER PRIMARY KEY, word_id INTEGER NOT NULL REFERENCES ${W}(id) ON DELETE CASCADE, about_kind TEXT NOT NULL, about_id INTEGER NOT NULL,
	made TEXT NOT NULL DEFAULT '', put_at TEXT NOT NULL, put_by INTEGER, UNIQUE (word_id, about_kind, about_id)
);
CREATE INDEX ${ON}_about ON ${ON}(about_kind, about_id)`)];

/** A word, and on how many records it is. */
export interface Word { id: number; name: string; in_set: string; note: string; created_at: string; uses: number }
/** Where a word is. */
export interface Use { id: number; word_id: number; about_kind: string; about_id: number; put_at: string }

/** A word as it is kept: one space between, no commas (they part one word from the next). */
export const clean = (s: string, max: number) => s.replace(/[\s,]+/g, ' ').trim().slice(0, max).trim();
/** What makes two words the same one: Grip and grip are. */
export const same = (s: string) => s.normalize('NFKC').toLowerCase();
/** The words in what was typed, each once. */
export const wordsIn = (s: string) => [...new Map(s.split(/[,;\n]/).map((x) => clean(x, NAME)).filter(Boolean).map((x) => [same(x), x])).values()];

const SELECT = `SELECT w.id, w.name, w.in_set, w.note, w.created_at, (SELECT count(*) FROM ${ON} o WHERE o.word_id = w.id) AS uses FROM ${W} w`;
/** Every word, by set and name; those in no set come first. */
export const allWords = async (db: PluginDb): Promise<Word[]> =>
	(await db.all<Word>(SELECT)).map((w) => ({ ...w, uses: Number(w.uses) })).sort((a, b) => a.in_set.localeCompare(b.in_set) || a.name.localeCompare(b.name));
/** One word. */
export const wordOf = async (db: PluginDb, id: number): Promise<Word | undefined> => { const w = await db.get<Word>(`${SELECT} WHERE w.id = ?`, id); return w && { ...w, uses: Number(w.uses) }; };
/** The words on one record, as it is now: another record that got its number has none of them. */
export async function wordsOn(db: PluginDb, kind: string, id: number): Promise<Array<{ id: number; name: string; in_set: string }>> {
	return db.all(
		`SELECT w.id, w.name, w.in_set FROM ${ON} o JOIN ${W} w ON w.id = o.word_id WHERE o.about_kind = ? AND o.about_id = ? AND o.made = ? ORDER BY w.same`,
		kind, id, await madeOf(db, kind, id)
	);
}

type Answer<T = object> = ({ ok: true } & T) | { ok: false; field: string; message: string };
const no = (field: string, message: string) => ({ ok: false as const, field, message });

/** Adds a word, or changes one (`id`). A set that differs only in capitals is the one there is. */
export async function saveWord(ctx: Ctx, said: { name: string; in_set: string; note: string }, id?: number): Promise<Answer<{ id: number }>> {
	const name = clean(said.name, NAME), note = said.note.trim().slice(0, NOTE), was = id ? await wordOf(ctx.db, id) : undefined;
	if (id && !was) return no('', 'That keyword isn’t here any more.');
	if (!name) return no('name', 'Write the keyword.');
	const twin = await ctx.db.get<{ id: number; name: string }>(`SELECT id, name FROM ${W} WHERE same = ?`, same(name));
	if (twin && twin.id !== id) return no('name', `There is a keyword ${twin.name} already.`);
	const typed = clean(said.in_set, SET), others = await ctx.db.all<{ in_set: string }>(`SELECT DISTINCT in_set FROM ${W} WHERE id <> ?`, id ?? 0);
	const in_set = others.find((o) => o.in_set && same(o.in_set) === same(typed))?.in_set ?? typed;
	if (was) {
		if (was.name === name && was.in_set === in_set && was.note === note) return { ok: true, id: was.id };
		await ctx.db.run(`UPDATE ${W} SET name = ?, same = ?, in_set = ?, note = ? WHERE id = ?`, name, same(name), in_set, note, was.id);
		await ctx.core.audit('keyword_changed', 'keyword', was.id, {});
		return { ok: true, id: was.id };
	}
	const made = Number((await ctx.db.run(`INSERT INTO ${W} (name, same, in_set, note, created_at) VALUES (?, ?, ?, ?, ?)`, name, same(name), in_set, note, ctx.now.toISOString())).lastInsertRowid);
	await ctx.core.audit('keyword_added', 'keyword', made, {});
	return { ok: true, id: made };
}

/** Puts words on a record. A word that isn't there yet is made; one that is on it already stays as it is. */
export async function putWords(ctx: Ctx, kind: string, id: number, typed: string): Promise<Answer<{ put: string[] }>> {
	const names = wordsIn(typed);
	if (!names.length) return no('words', 'Write a keyword.');
	if (!id || !(await recordThere(ctx, kind, id))) return no('about_id', 'No record of that kind has that number.');
	return ctx.core.transaction(async (): Promise<Answer<{ put: string[] }>> => {
		const on = new Set((await wordsOn(ctx.db, kind, id)).map((w) => w.id)), made = await madeOf(ctx.db, kind, id), put: string[] = [];
		// Left by a record that had this number before.
		await ctx.db.run(`DELETE FROM ${ON} WHERE about_kind = ? AND about_id = ? AND made <> ?`, kind, id, made);
		const have = new Map((await ctx.db.all<{ id: number; same: string }>(`SELECT id, same FROM ${W}`)).map((w) => [w.same, w.id]));
		if (on.size + names.filter((n) => !on.has(have.get(same(n)) ?? 0)).length > MOST) return no('words', `One record holds up to ${MOST} keywords.`);
		for (const name of names) {
			let word = have.get(same(name));
			if (!word) { const r = await saveWord(ctx, { name, in_set: '', note: '' }); if (!r.ok) return r; word = r.id; }
			if (on.has(word)) continue;
			await ctx.db.run(`INSERT INTO ${ON} (word_id, about_kind, about_id, made, put_at, put_by) VALUES (?, ?, ?, ?, ?, ?)`, word, kind, id, made, ctx.now.toISOString(), ctx.staffId);
			await ctx.core.audit('keyword_put', 'keyword', word, { kind, record: id });
			put.push(name);
		}
		return { ok: true, put };
	});
}
/** Takes a word off a record. One that isn't on it is no mistake: `taken` says which it was. */
export async function takeWord(ctx: Ctx, kind: string, id: number, name: string): Promise<Answer<{ taken: boolean }>> {
	const w = await ctx.db.get<{ id: number }>(`SELECT id FROM ${W} WHERE same = ?`, same(clean(name, NAME)));
	if (!w) return no('word', 'There is no such keyword.');
	const r = await ctx.db.run(`DELETE FROM ${ON} WHERE word_id = ? AND about_kind = ? AND about_id = ?`, w.id, kind, id);
	if (r.changes) await ctx.core.audit('keyword_taken', 'keyword', w.id, { kind, record: id });
	return { ok: true, taken: r.changes > 0 };
}
/** Deletes a word, and takes it off everything. */
export async function deleteWord(ctx: Ctx, id: number): Promise<Answer> {
	const w = await wordOf(ctx.db, id);
	if (!w) return no('', 'That keyword isn’t here any more.');
	await ctx.db.run(`DELETE FROM ${W} WHERE id = ?`, id);
	await ctx.core.audit('keyword_deleted', 'keyword', id, { records: w.uses });
	return { ok: true };
}
