// Sharing a conversation: the one way an email in somebody's mailbox gets in front of others. Its owner chooses it, for one
// company, person, deal or booking; the words are copied then, and what comes later in it follows until they stop.
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { answerOnly, wordsPart } from './mime.ts';
import { wordsFor, isFile } from './sync.ts';
import { F, H, HM, ID, M, no, piecesOf, went, why, type Box, type Ctx, type Done, type Mail } from './store.ts';

/** What a conversation can be about: a record of the core's or of a plugin's (`mailAbout`). */
export interface About { kind: string; id: number; label: string; href: string }
export interface Shared {
	id: number; box_id: number | null; thread: string; subject: string; shared_by: number | null; about_kind: string; about_id: number;
	about_label: string; created_at: string; last_at: string
}
export interface SharedMail { id: number; shared_id: number; message_id: string; from_name: string; from_email: string; to_words: string; at: string; words: string; file_names: string }
const isAbout = (x: unknown): x is About => {
	const a = x as About;
	return !!a && typeof a.kind === 'string' && /^[a-z_]{1,40}$/.test(a.kind) && Number.isInteger(a.id) && a.id > 0 && typeof a.label === 'string' && typeof a.href === 'string';
};

/** What a conversation with these addresses may be about: their bookings, and what the other plugins know them by. */
export async function aboutFor(ctx: Pick<HookContext, 'db' | 'core' | 'now'>, emails: string[], q = ''): Promise<About[]> {
	const of = [...new Set(emails)].slice(0, 30), out: About[] = [];
	for (const id of await ctx.core.installed()) {
		if (id === ID) continue;
		const got = await ctx.core.use(id, 'mailAbout', { emails: of, q }).catch(() => null);
		if (Array.isArray(got)) out.push(...got.filter(isAbout).slice(0, 40).map((a) => ({ kind: a.kind, id: a.id, label: a.label.slice(0, 160), href: a.href })));
	}
	const num = /^#?(\d{1,9})$/.exec(q.trim())?.[1];
	const rows = of.length || num
		? await ctx.db.all<{ id: number; name: string; pickup_at: string }>(
			`SELECT k.id, w.name, k.pickup_at FROM bookings k JOIN borrowers w ON w.id = k.borrower_id WHERE k.status <> 'cancelled' AND (${num ? 'k.id = ?' : `lower(w.email) IN (${of.map(() => '?').join(', ')})`}) ORDER BY k.pickup_at DESC LIMIT 15`,
			...(num ? [Number(num)] : of)
		)
		: [];
	return [...out, ...rows.map((b) => ({ kind: 'booking', id: Number(b.id), label: `Booking #${b.id}, ${b.name}`, href: `/bookings/${b.id}` }))];
}
export const sharedOf = (db: PluginDb, boxId: number, thread: string) => db.all<Shared>(`SELECT * FROM ${H} WHERE box_id = ? AND thread = ? ORDER BY id`, boxId, thread);
/** The conversations shared about these records, the one with the newest email first. */
export async function sharedAbout(db: PluginDb, about: Array<{ kind: string; id: number }>, most = 50): Promise<Array<Shared & { mails: number; from_name: string }>> {
	const a = about.slice(0, 200);
	if (!a.length) return [];
	return db.all(
		`SELECT h.*, (SELECT count(*) FROM ${HM} m WHERE m.shared_id = h.id) AS mails, coalesce((SELECT CASE WHEN m.from_name = '' THEN m.from_email ELSE m.from_name END FROM ${HM} m WHERE m.shared_id = h.id ORDER BY m.at DESC, m.id DESC LIMIT 1), '') AS from_name FROM ${H} h WHERE ${a.map(() => '(h.about_kind = ? AND h.about_id = ?)').join(' OR ')} ORDER BY h.last_at DESC, h.id DESC LIMIT ?`,
		...a.flatMap((x) => [x.kind, x.id]), most
	);
}

/** Copies the emails of a shared conversation that aren't copied yet. Answers how many. `first`: it is shared only now, so
 *  none of them has come in to it. */
async function copy(ctx: Ctx, box: Box, h: Shared, first = false): Promise<number> {
	const mails = [
		...Map.groupBy(
			await ctx.db.all<Mail>(
				`SELECT m.* FROM ${M} m JOIN ${F} f ON f.id = m.folder_id WHERE m.box_id = ? AND m.thread = ? AND f.kind NOT IN ('drafts', 'trash', 'junk') AND NOT EXISTS (SELECT 1 FROM ${HM} x WHERE x.shared_id = ? AND x.message_id = m.message_id) ORDER BY m.at, m.id`,
				box.id, h.thread, h.id
			),
			(m) => m.message_id
		).values()
	].map((l) => l[0]).slice(0, 200);
	if (!mails.length) return 0;
	const words = await wordsFor(ctx, box, mails);
	await ctx.core.transaction(async () => {
		for (const m of mails) {
			const w = words.get(Number(m.id)), p = went(m), pieces = piecesOf(m), to = [...p.to, ...p.cc].map((x) => x.name || x.email).slice(0, 20).join(', ');
			if (w === undefined) continue;
			const done = await ctx.db.run(
				`INSERT INTO ${HM} (shared_id, message_id, from_name, from_email, to_words, at, words, file_names) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (shared_id, message_id) DO NOTHING`,
				h.id, m.message_id, m.from_name, m.from_email, to.slice(0, 500), m.at, (answerOnly(w).said || w).slice(0, 100_000),
				pieces.filter((x) => isFile(x, wordsPart(pieces))).map((x) => x.filename || x.type).join(', ').slice(0, 500)
			);
			if (!first && done.changes && m.from_email !== box.address) await ctx.core.audit('mail_shared_in', h.about_kind, Number(h.about_id), {
				conversation: Number(h.id), subject: h.subject, from_name: m.from_name, from_email: m.from_email, about: h.about_label
			});
		}
		await ctx.db.run(`UPDATE ${H} SET last_at = (SELECT max(at) FROM ${HM} WHERE shared_id = ?) WHERE id = ? AND EXISTS (SELECT 1 FROM ${HM} WHERE shared_id = ?)`, h.id, h.id, h.id);
	});
	return mails.length;
}
/** New emails in this mailbox's shared conversations are copied too. */
export async function keepSharing(ctx: Ctx, box: Box): Promise<void> {
	const open = await ctx.db.all<Shared>(
		`SELECT h.* FROM ${H} h WHERE h.box_id = ? AND EXISTS (SELECT 1 FROM ${M} m JOIN ${F} f ON f.id = m.folder_id WHERE m.box_id = h.box_id AND m.thread = h.thread AND f.kind NOT IN ('drafts', 'trash', 'junk') AND NOT EXISTS (SELECT 1 FROM ${HM} x WHERE x.shared_id = h.id AND x.message_id = m.message_id)) LIMIT 50`,
		box.id
	);
	for (const h of open) await copy(ctx, box, h);
}
/** Shares a conversation about one record. */
export async function share(ctx: Ctx, box: Box, thread: string, about: About): Promise<Done<{ id: number }>> {
	const first = await ctx.db.get<Mail>(`SELECT * FROM ${M} WHERE box_id = ? AND thread = ? ORDER BY at LIMIT 1`, box.id, thread), at = ctx.now.toISOString();
	if (!first) return no('That conversation isn’t in your mailbox any more.');
	const had = (await sharedOf(ctx.db, Number(box.id), thread)).find((h) => h.about_kind === about.kind && Number(h.about_id) === about.id);
	if (had) return { ok: true, id: Number(had.id) };
	try {
		const id = Number((await ctx.db.run(
			`INSERT INTO ${H} (box_id, thread, subject, shared_by, about_kind, about_id, about_label, created_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			box.id, thread, first.subject || 'No subject', ctx.staffId, about.kind, about.id, about.label, at, first.at
		)).lastInsertRowid);
		const h = (await ctx.db.get<Shared>(`SELECT * FROM ${H} WHERE id = ?`, id))!;
		try { await copy(ctx, box, h, true); } catch (e) { await ctx.db.run(`DELETE FROM ${H} WHERE id = ?`, id); throw e; }
		await ctx.core.audit('mail_shared', about.kind, about.id, { conversation: id, subject: h.subject, about: about.label });
		return { ok: true, id };
	} catch (e) { return no(why(e)); }
}
/** Takes a shared conversation away from everybody again. Its owner may, and an administrator. */
export async function unshare(ctx: Ctx, id: number, admin: boolean): Promise<Done> {
	const h = await ctx.db.get<Shared>(`SELECT * FROM ${H} WHERE id = ?`, id);
	if (!h) return no('That conversation isn’t shared any more.');
	if (!admin && Number(h.shared_by) !== ctx.staffId) return no('Only whoever shared it, or an administrator, can stop sharing it.');
	await ctx.db.run(`DELETE FROM ${H} WHERE id = ?`, id);
	await ctx.core.audit('mail_unshared', h.about_kind, Number(h.about_id), { conversation: id, subject: h.subject, about: h.about_label });
	return { ok: true };
}
