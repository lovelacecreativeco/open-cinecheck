// Labels: each person's own, on whole conversations, put on by hand or by a plain rule when an email comes in. No guessing:
// a rule says which sender, subject or words, and a page shows what it would have caught.
import type { PluginDb } from '../../lib/plugin-api.ts';
import type { Imap } from './imap.ts';
import { F, L, M, no, T, type Box, type Ctx, type Done, type Folder, type Mail } from './store.ts';

export const TONES = ['blue', 'teal', 'violet', 'pink', 'gold'] as const;
/** What an email must be for a label to go on by itself: every box that is filled in, any of its words. */
export interface Rule { from?: string; subject?: string; words?: string; files?: boolean; bulk?: boolean }
/** What else happens then. `tell`: workflows hear of it, with who wrote and the subject. */
export type LabelAct = 'star' | 'read' | 'tell';
export const LABEL_ACTS: Record<LabelAct, string> = { star: 'Star it', read: 'Mark it as read', tell: 'Tell workflows' };
export interface Label { id: number; staff_id: number; name: string; tone: string; rule: Rule; acts: LabelAct[] }
interface Row { id: number; staff_id: number; name: string; tone: string; rule: string; acts: string }
const read = (r: Row): Label => ({ ...r, id: Number(r.id), staff_id: Number(r.staff_id), rule: JSON.parse(r.rule) as Rule, acts: JSON.parse(r.acts) as LabelAct[] });
export const labelsOf = async (db: PluginDb, staffId: number | null): Promise<Label[]> =>
	(staffId === null ? [] : (await db.all<Row>(`SELECT * FROM ${L} WHERE staff_id = ? ORDER BY lower(name), id`, staffId)).map(read));

const any = (text: string, want: string) => { const t = text.toLowerCase(), w = want.toLowerCase().split(',').map((x) => x.trim()).filter(Boolean); return w.some((x) => t.includes(x)); };
export const hasRule = (r: Rule) => !!(r.from || r.subject || r.words || r.files || r.bulk);
/** Whether an email is what a rule asks for. A rule with nothing in it fits nothing. */
export const fits = (r: Rule, m: Pick<Mail, 'from_name' | 'from_email' | 'subject' | 'first_words' | 'files' | 'bulk'>) =>
	hasRule(r)
		&& (!r.from || any(`${m.from_name} ${m.from_email}`, r.from))
		&& (!r.subject || any(m.subject, r.subject))
		&& (!r.words || any(`${m.subject} ${m.first_words}`, r.words))
		&& (!r.files || Number(m.files) > 0)
		&& (!r.bulk || !!Number(m.bulk));

/** Keeps a new label, or a change to one. */
export async function saveLabel(ctx: Ctx, id: number | null, i: { name: string; tone: string; rule: Rule; acts: LabelAct[] }): Promise<Done<{ id: number }>> {
	const name = i.name.replace(/\s+/g, ' ').trim().slice(0, 40);
	if (ctx.staffId === null) return no('Only a person has labels.');
	if (!name) return no('Give it a name.', 'name');
	const mine = await labelsOf(ctx.db, ctx.staffId);
	if (mine.some((l) => l.id !== id && l.name.toLowerCase() === name.toLowerCase())) return no('You have a label with that name.', 'name');
	if (id !== null && !mine.some((l) => l.id === id)) return no('That label isn’t here any more.');
	if (id === null && mine.length >= 50) return no('That is 50 labels, the most there can be. Take one away first.');
	if (i.acts.length && !hasRule(i.rule)) return no('Say which emails it is for first: without that nothing gets it by itself.', 'from');
	const kept = [name, TONES.includes(i.tone as (typeof TONES)[number]) ? i.tone : 'blue', JSON.stringify(i.rule), JSON.stringify(i.acts)];
	if (id !== null) { await ctx.db.run(`UPDATE ${L} SET name = ?, tone = ?, rule = ?, acts = ? WHERE id = ?`, ...kept, id); return { ok: true, id }; }
	return {
		ok: true,
		id: Number((await ctx.db.run(`INSERT INTO ${L} (name, tone, rule, acts, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`, ...kept, ctx.staffId, ctx.now.toISOString())).lastInsertRowid)
	};
}
export async function dropLabel(ctx: Ctx, id: number): Promise<Done> {
	const r = await ctx.db.run(`DELETE FROM ${L} WHERE id = ? AND staff_id = ?`, id, ctx.staffId);
	return r.changes ? { ok: true } : no('That label isn’t here any more.');
}
/** Puts a label on conversations, or takes it off. */
export async function tag(ctx: Ctx, box: Box, threads: string[], labelId: number, on: boolean): Promise<Done<{ count: number }>> {
	if (!(await labelsOf(ctx.db, ctx.staffId)).some((l) => l.id === labelId)) return no('That label isn’t here any more.');
	let n = 0;
	for (const t of [...new Set(threads)].slice(0, 500)) {
		if (on && !(await ctx.db.get(`SELECT 1 AS x FROM ${M} WHERE box_id = ? AND thread = ? LIMIT 1`, box.id, t))) continue;
		n += Number((await (on
			? ctx.db.run(`INSERT INTO ${T} (box_id, thread, label_id) VALUES (?, ?, ?) ON CONFLICT (box_id, thread, label_id) DO NOTHING`, box.id, t, labelId)
			: ctx.db.run(`DELETE FROM ${T} WHERE box_id = ? AND thread = ? AND label_id = ?`, box.id, t, labelId))).changes);
	}
	return { ok: true, count: n };
}
/** Puts a label on everything in the inboxes that its rule fits. */
export async function tagWhatIsHere(ctx: Ctx, boxes: Box[], label: Label): Promise<number> {
	let n = 0;
	for (const b of boxes) {
		const there = await ctx.db.all<Mail>(`SELECT m.* FROM ${M} m JOIN ${F} f ON f.id = m.folder_id AND f.kind = 'inbox' WHERE m.box_id = ? ORDER BY m.at DESC LIMIT 4000`, b.id);
		const r = await tag(ctx, b, there.filter((m) => fits(label.rule, m)).map((m) => m.thread), label.id, true);
		if (r.ok) n += r.count;
	}
	return n;
}

/**
 * New emails came into a folder that is open: the owner's rules put labels on, and do what they say.
 * @param first The folder is read for the first time: old mail gets its labels, but nothing is starred, read or told.
 */
export async function arrived(ctx: Ctx, box: Box, folder: Folder, made: number[], first: boolean, c: Imap): Promise<void> {
	if (folder.kind !== 'inbox') return;
	const rules = (await labelsOf(ctx.db, Number(box.staff_id))).filter((l) => hasRule(l.rule));
	if (!rules.length) return;
	const mails = await ctx.db.all<Mail>(`SELECT * FROM ${M} WHERE id IN (${made.map(() => '?').join(', ')}) ORDER BY id`, ...made);
	for (const l of rules) {
		const hit = mails.filter((m) => fits(l.rule, m)), ids = hit.map((m) => Number(m.id));
		if (!hit.length) continue;
		await tag({ ...ctx, staffId: Number(box.staff_id) }, box, hit.map((m) => m.thread), l.id, true);
		if (first) continue;
		for (const [act, mark, col] of [['star', '\\Flagged', 'starred'], ['read', '\\Seen', 'seen']] as const) if (l.acts.includes(act)) {
			await c.mark(hit.map((m) => Number(m.uid)), [mark], true);
			await ctx.db.run(`UPDATE ${M} SET ${col} = 1 WHERE id IN (${ids.map(() => '?').join(', ')})`, ...ids);
		}
		if (l.acts.includes('tell')) for (const m of hit) await ctx.core.audit('mail_labeled', 'mailbox', Number(box.id), {
			label: l.name, from_name: m.from_name, from_email: m.from_email, subject: m.subject, first_words: m.first_words,
			files: Number(m.files), address: box.address
		});
	}
}
