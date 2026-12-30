// Bringing the list of a mailbox up to date, and doing things to its emails. The mail server is always right: what is kept
// here follows it, and a thing somebody does here is done there first.
import { marks } from '../kit.ts';
import type { PluginDb } from '../../lib/plugin-api.ts';
import { folderName, str, type Imap, type Value } from './imap.ts';
import { firstWords, headers, ids, partsOf, people, subjectOf, unwrap, wordsOf, wordsPart, type Part } from './mime.ts';
import { B, boxesOf, F, folderKind, foldersOf, inBox, M, no, piecesOf, sorted, Stopped, threadKey, why, type Box, type Ctx, type Done, type Folder, type Mail } from './store.ts';
import { arrived } from './labels.ts';
import { keepSharing } from './share.ts';
import { perPlace } from '../../lib/per-place.ts';

/** How far back the first reading goes, how many emails of a folder are kept, and how many are asked about at once. */
export const DAYS = 30, KEPT = 2000, BATCH = 200;
const HEADERS = 'FROM TO CC BCC REPLY-TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES LIST-ID LIST-UNSUBSCRIBE PRECEDENCE AUTO-SUBMITTED';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A long list in parts a database takes. */
export const parts = <X>(l: X[], n = 500): X[][] => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, (i + 1) * n));

/** When an email came, as the server wrote it down; its own Date where that can't be read. Never later than now. */
function cameAt(v: string, date: string, now: Date): string {
	const at = [v.replace(/^\s*(\d+)-(\w{3})-(\d{4})/, '$1 $2 $3'), date].map((x) => new Date(x)).find((d) => !Number.isNaN(d.getTime())) ?? now;
	return new Date(Math.min(at.getTime(), now.getTime())).toISOString();
}

/** The folders as they are now: new ones, renamed ones, ones that are gone. */
export async function syncFolders(ctx: Ctx, box: Box, c: Imap): Promise<Folder[]> {
	const now = sorted((await c.folders()).slice(0, 300).map((f) => ({ ...f, name: folderName(f.between ? f.path.slice(f.path.lastIndexOf(f.between) + 1) : f.path).slice(0, 80) || f.path })));
	await ctx.core.transaction(async () => {
		const had = new Map((await foldersOf(ctx.db, box.id)).map((f) => [f.path, f]));
		for (const f of now) {
			const h = had.get(f.path);
			had.delete(f.path);
			if (!h) await ctx.db.run(`INSERT INTO ${F} (box_id, path, name, kind) VALUES (?, ?, ?, ?)`, box.id, f.path, f.name, f.kind);
			else if (h.name !== f.name || h.kind !== f.kind) await ctx.db.run(`UPDATE ${F} SET name = ?, kind = ? WHERE id = ?`, f.name, f.kind, h.id);
		}
		for (const f of had.values()) await ctx.db.run(`DELETE FROM ${F} WHERE id = ?`, f.id);
	});
	return foldersOf(ctx.db, box.id);
}

/** Which conversation an email belongs to: that of an email it answers which is here, else the one its first reference began. */
async function threadOf(db: PluginDb, boxId: number, id: string, refs: string[]): Promise<string> {
	if (refs.length) {
		const had = await db.get<{ thread: string }>(`SELECT thread FROM ${M} WHERE box_id = ? AND message_id IN (${marks(refs.length)}) ORDER BY at LIMIT 1`, boxId, ...refs);
		if (had) return had.thread;
	}
	return (await db.get<{ thread: string }>(`SELECT thread FROM ${M} WHERE box_id = ? AND message_id = ? LIMIT 1`, boxId, id))?.thread ?? threadKey(refs[0] ?? id);
}

/** Asks about these emails of the open folder and keeps what the list shows. Answers the new rows' ids. */
async function take(ctx: Ctx, box: Box, folder: Folder, c: Imap, uids: number[]): Promise<number[]> {
	const got = await c.fetch(uids, `FLAGS INTERNALDATE RFC822.SIZE BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (${HEADERS})]`);
	const read = [...got].map(([uid, v]) => ({ uid, v, pieces: partsOf(v.get('BODYSTRUCTURE')) }));
	// The first words, asked together for all emails that keep them in the same place.
	const at = new Map<string, number[]>(), first = new Map<number, string>();
	for (const r of read) { const p = wordsPart(r.pieces); if (p) at.set(p.part, [...(at.get(p.part) ?? []), r.uid]); }
	for (const [part, of] of at) {
		const w = await c.fetch(of, `BODY.PEEK[${part}]<0.3000>`);
		for (const [uid, m] of w) {
			const p = wordsPart(read.find((r) => r.uid === uid)?.pieces ?? []), b = [...m].find(([k]) => k.startsWith('BODY['))?.[1];
			if (p && b) first.set(uid, firstWords(wordsOf(p, unwrap(Buffer.isBuffer(b) ? b : Buffer.from(str(b), 'latin1'), p.encoding))));
		}
	}
	const made: number[] = [];
	await ctx.core.transaction(async () => {
		for (const r of read.sort((a, b) => a.uid - b.uid)) {
			const hv = [...r.v].find(([k]) => k.startsWith('BODY[HEADER'))?.[1], h = headers(Buffer.isBuffer(hv) ? hv : Buffer.from(str(hv), 'latin1'));
			const id = ids(h.get('message-id'))[0] ?? `<none.${folder.valid}.${r.uid}.${folder.id}@here>`,
				refs = [...new Set([...ids(h.get('references')), ...ids(h.get('in-reply-to')).slice(0, 1)])].filter((x) => x !== id);
			const from = people(h.get('from'), 1)[0] ?? { name: '', email: '' }, flags = (r.v.get('FLAGS') as Value[] | undefined ?? []).map((x) => str(x).toLowerCase());
			const bulk = h.has('list-id') || h.has('list-unsubscribe') || /bulk|junk|list/i.test(h.get('precedence') ?? '') || /^auto-/i.test(h.get('auto-submitted') ?? '');
			const kept = r.pieces.slice(0, 60), files = kept.filter((p) => isFile(p, wordsPart(kept))).length;
			const done = await ctx.db.run(`INSERT INTO ${M} (box_id, folder_id, uid, message_id, thread, refs, from_name, from_email, people, subject, at, first_words, pieces, files, size, seen, starred, bulk) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (folder_id, uid) DO NOTHING`,
				box.id, folder.id, r.uid, id, await threadOf(ctx.db, box.id, id, refs), refs.join(' '), from.name, from.email, JSON.stringify({
					to: people(h.get('to')), cc: people(h.get('cc')), reply: people(h.get('reply-to'), 5), bcc: people(h.get('bcc'))
				}),
				subjectOf(h.get('subject')), cameAt(
					str(r.v.get('INTERNALDATE')), h.get('date') ?? '', ctx.now
				), first.get(r.uid) ?? '', JSON.stringify(kept), files, Number(str(r.v.get('RFC822.SIZE'))) || 0, flags.includes('\\seen') ? 1 : 0, flags.includes('\\flagged') ? 1 : 0, bulk ? 1 : 0);
			if (done.changes) made.push(Number(done.lastInsertRowid));
		}
	});
	return made;
}
/** Whether a piece is a file to save, not the words or another form of them. */
export const isFile = (p: Part, words: Part | null) =>
	p !== words && (p.attached || !!p.filename || !p.type.startsWith('text/')) && !(p.cid && !p.attached && p.type.startsWith('image/')) && !p.type.startsWith('multipart/');

/**
 * Brings one folder up to date.
 * @param until When to stop reading (milliseconds): the rest waits for the next time, newest emails first.
 * @returns How many new emails came, and how many are still to read.
 */
export async function syncFolder(ctx: Ctx, box: Box, folderId: number, c: Imap, until: number): Promise<{ came: number; left: number }> {
	let folder = (await ctx.db.get<Folder>(`SELECT * FROM ${F} WHERE id = ?`, folderId))!;
	const first = !folder.checked_at, o = await c.open(folder.path);
	if (Number(folder.valid) !== o.valid) {
		await ctx.db.run(`DELETE FROM ${M} WHERE folder_id = ?`, folder.id);
		await ctx.db.run(`UPDATE ${F} SET valid = ? WHERE id = ?`, o.valid, folder.id);
		folder = { ...folder, valid: o.valid };
	}
	const had = new Map((await ctx.db.all<{ id: number; uid: number; seen: number; starred: number }>(
		`SELECT id, uid, seen, starred FROM ${M} WHERE folder_id = ?`, folder.id
	)).map((m) => [Number(m.uid), m]));
	if (had.size && o.count) {
		// What somebody did in another program: emails that went, were read or got a star.
		const low = Math.min(...had.keys()),
			here = new Set(await c.search([`UID ${low}:*`])),
			unread = new Set(await c.search([`UID ${low}:* UNSEEN`])),
			star = new Set(await c.search([`UID ${low}:* FLAGGED`]));
		const gone = [...had].filter(([uid]) => !here.has(uid)).map(([, m]) => Number(m.id)),
			turned = [...had].filter(([uid, m]) => here.has(uid) && (!!Number(m.seen) === unread.has(uid) || !!Number(m.starred) !== star.has(uid)));
		for (const p of parts(gone)) await ctx.db.run(`DELETE FROM ${M} WHERE id IN (${marks(p.length)})`, ...p);
		for (const [uid, m] of turned) await ctx.db.run(`UPDATE ${M} SET seen = ?, starred = ? WHERE id = ?`, unread.has(uid) ? 0 : 1, star.has(uid) ? 1 : 0, m.id);
	} else if (had.size) await ctx.db.run(`DELETE FROM ${M} WHERE folder_id = ?`, folder.id);
	const since = new Date(new Date(box.created_at).getTime() - DAYS * 86_400_000),
		wants = o.count ? (await c.search([`SINCE ${since.getUTCDate()}-${MONTHS[since.getUTCMonth()]}-${since.getUTCFullYear()}`])).filter((u) => !had.has(u)).slice(-KEPT).reverse() : [];
	let came = 0, left = wants.length;
	for (const batch of parts(wants, BATCH)) {
		const made = await take(ctx, box, folder, c, batch);
		came += made.length; left -= batch.length;
		if (made.length) await arrived(ctx, box, folder, made, first, c);
		if (Date.now() > until) break;
	}
	// The oldest make room, except what was found by a search just now.
	await ctx.db.run(`DELETE FROM ${M} WHERE folder_id = ? AND id NOT IN (SELECT id FROM ${M} WHERE folder_id = ? ORDER BY at DESC, id DESC LIMIT ${KEPT * 2})`, folder.id, folder.id);
	await ctx.db.run(`UPDATE ${F} SET left_over = ?, checked_at = ? WHERE id = ?`, left, ctx.now.toISOString(), folder.id);
	return { came, left };
}

/** Brings a mailbox up to date: its folders, its inbox and what was sent, and `also` one more folder. Says it when it can't. */
export async function syncBox(ctx: Ctx, box: Box, o: { also?: number; seconds?: number } = {}): Promise<Done<{ came: number }>> {
	const until = Date.now() + (o.seconds ?? 20) * 1000, at = ctx.now.toISOString();
	try {
		const came = await inBox(ctx, box, async (c) => {
			const all = await syncFolders(ctx, box, c), of = all.filter((f) => f.kind === 'inbox' || f.kind === 'sent' || Number(f.id) === o.also);
			let n = 0;
			for (const f of of.sort((a, b) => Number(Number(b.id) === o.also) - Number(Number(a.id) === o.also))) n += (await syncFolder(ctx, box, f.id, c, until)).came;
			return n;
		});
		await ctx.db.run(`UPDATE ${B} SET state = 'on', problem = '', tries = 0, checked_at = ?, tried_at = ? WHERE id = ?`, at, at, box.id);
		await keepSharing(ctx, box);
		return { ok: true, came };
	} catch (e) {
		const m = why(e);
		if (!(e instanceof Stopped)) await ctx.db.run(`UPDATE ${B} SET problem = ?, tries = tries + 1, tried_at = ? WHERE id = ?`, m, at, box.id);
		return no(m);
	}
}
/** Whether a mailbox is due: every `minutes`, and after a failure 2, 4, 8… up to 60 minutes later. */
export const due = (box: Box, now: Date, minutes: number) =>
	box.state === 'on' && (!box.tried_at || now.getTime() - new Date(box.tried_at).getTime() >= Math.min(60, minutes * 2 ** Math.min(6, Number(box.tries))) * 60_000 - 5_000);
/** The minute's work: every mailbox that is due, a few at a time, for at most 40 seconds. */
export async function tick(ctx: Ctx): Promise<void> {
	const minutes = Number(ctx.settings.every) || 2, end = Date.now() + 40_000;
	const wait = (await ctx.db.all<Box>(
		`SELECT b.* FROM ${B} b JOIN staff s ON s.id = b.staff_id WHERE b.state = 'on' AND s.removed_at IS NULL ORDER BY b.tried_at IS NOT NULL, b.tried_at`
	)).filter((b) => due(b, ctx.now, minutes));
	await Promise.all(
		Array.from({ length: 4 }, async () => { for (let b = wait.shift(); b && Date.now() < end; b = wait.shift()) await syncBox({ ...ctx, staffId: Number(b.staff_id) }, b, { seconds: 10 }); })
	);
}

// ---------- reading ----------

/** An email's words, for ten minutes in memory only, so that a star doesn't fetch a conversation again. */
const held = perPlace(() => new Map<string, { words: string; until: number }>());
export const forget = () => held.clear();
/** The words of these emails, from the mail server, by the row's id. One that is gone there has none. */
export async function wordsFor(ctx: Ctx, box: Box, mails: Mail[]): Promise<Map<number, string>> {
	const out = new Map<number, string>(), ask: Mail[] = [], key = (m: Mail) => `${box.id}:${m.message_id}`;
	for (const m of mails) { const h = held.get(key(m)); if (h && h.until > Date.now()) out.set(Number(m.id), h.words); else ask.push(m); }
	if (!ask.length) return out;
	await inBox(ctx, box, async (c) => {
		for (const [folderId, list] of Map.groupBy(ask, (m) => Number(m.folder_id))) {
			const f = await ctx.db.get<Folder>(`SELECT * FROM ${F} WHERE id = ?`, folderId);
			if (!f) continue;
			const o = await c.open(f.path);
			if (o.valid !== Number(f.valid)) continue;
			for (const [part, of] of Map.groupBy(list, (m) => wordsPart(piecesOf(m))?.part ?? '')) {
				if (!part) { for (const m of of) out.set(Number(m.id), ''); continue; }
				const got = await c.fetch(of.map((m) => Number(m.uid)), `BODY.PEEK[${part}]<0.1000000>`);
				for (const m of of) {
					const b = [...(got.get(Number(m.uid)) ?? [])].find(([k]) => k.startsWith('BODY['))?.[1], p = wordsPart(piecesOf(m))!;
					if (b === undefined) continue;
					const words = wordsOf(p, unwrap(Buffer.isBuffer(b) ? b : Buffer.from(str(b), 'latin1'), p.encoding));
					out.set(Number(m.id), words);
					held.set(key(m), { words, until: Date.now() + 600_000 });
				}
			}
		}
	});
	while (held.size > 500) held.delete(held.keys().next().value!);
	return out;
}
/** The most bytes of one file that goes through here. */
export const FILE_MOST = 25_000_000;
/** One piece of an email, as a file. */
export async function fileFrom(ctx: Ctx, box: Box, m: Mail, part: string): Promise<{ p: Part; bytes: Buffer } | null> {
	const p = piecesOf(m).find((x) => x.part === part), f = await ctx.db.get<Folder>(`SELECT * FROM ${F} WHERE id = ?`, m.folder_id);
	if (!p || !f || p.size > FILE_MOST * 1.4) return null;
	return inBox(ctx, box, async (c) => {
		if ((await c.open(f.path)).valid !== Number(f.valid)) return null;
		const b = [...((await c.fetch([Number(m.uid)], `BODY.PEEK[${part}]`)).get(Number(m.uid)) ?? [])].find(([k]) => k.startsWith('BODY['))?.[1];
		return b === undefined || b === null ? null : { p, bytes: unwrap(Buffer.isBuffer(b) ? b : Buffer.from(str(b), 'latin1'), p.encoding) };
	});
}
/** Looks through a whole folder at the server, for mail from before what is kept here. The newest 50 that fit join the list. */
export async function searchThere(ctx: Ctx, box: Box, folder: Folder, words: string): Promise<Done<{ found: number }>> {
	try {
		return await inBox(ctx, box, async (c) => {
			await c.open(folder.path);
			const ascii = /^[\x20-\x7e]*$/.test(words),
				found = (await c.search([...(ascii ? [] : ['CHARSET UTF-8 ']), 'TEXT ', ascii ? `"${words.replace(/[\\"]/g, '\\$&')}"` : Buffer.from(words, 'utf8')])).slice(-50);
			const had = new Set((await ctx.db.all<{ uid: number }>(`SELECT uid FROM ${M} WHERE folder_id = ?`, folder.id)).map((m) => Number(m.uid)));
			const fresh = found.filter((u) => !had.has(u));
			if (fresh.length) await take(ctx, box, folder, c, fresh);
			return { ok: true as const, found: fresh.length };
		});
	} catch (e) { return no(why(e)); }
}

// ---------- doing something with emails ----------

export type Act = 'star' | 'unstar' | 'read' | 'unread' | 'archive' | 'trash' | 'junk' | 'move';
export const ACT_WORDS: Record<Act, [string, string]> = {
	star: ['Starred', 'star'], unstar: ['Star taken off', 'take the star off'], read: ['Marked as read', 'mark as read'],
	unread: ['Marked as unread', 'mark as unread'], archive: ['Archived', 'archive'], trash: ['Moved to the trash', 'move to the trash'],
	junk: ['Moved to junk', 'move to junk'], move: ['Moved', 'move']
};
/**
 * Does one thing to whole conversations of a folder, at the mail server first.
 * @param to For `move`, the folder's id.
 */
export async function act(ctx: Ctx, box: Box, folderId: number | null, threads: string[], what: Act, to?: number): Promise<Done<{ count: number }>> {
	const one = threads.slice(0, 200), moves = !['star', 'unstar', 'read', 'unread'].includes(what);
	if (!one.length) return no('Tick a conversation first.');
	const target = what === 'move'
		? await ctx.db.get<Folder>(`SELECT * FROM ${F} WHERE id = ? AND box_id = ?`, to ?? 0, box.id)
		: moves ? await folderKind(ctx.db, box.id, what as 'archive' | 'trash' | 'junk') : undefined;
	if (moves && !target) return no(what === 'move' ? 'Choose a folder to move it to.' : `This mailbox has no folder for that. Move it to a folder of your choice instead.`);
	// A star goes on the newest email; the rest is for every email of the conversation here (reading: wherever a copy is).
	let mails = await ctx.db.all<Mail>(
		`SELECT * FROM ${M} WHERE box_id = ? AND thread IN (${marks(one.length)})${folderId !== null && what !== 'read' ? ' AND folder_id = ?' : ''} ORDER BY at DESC, id DESC`,
		box.id, ...one, ...(folderId !== null && what !== 'read' ? [folderId] : [])
	);
	if (what === 'star' || what === 'unread') mails = [...Map.groupBy(mails, (m) => m.thread).values()].map((l) => l[0]);
	if (moves && folderId === null) { const inbox = await folderKind(ctx.db, box.id, 'inbox'); mails = mails.filter((m) => Number(m.folder_id) === Number(inbox?.id)); }
	mails = mails.filter((m) =>
		(what === 'star'
			? !Number(m.starred)
			: what === 'unstar' ? !!Number(m.starred) : what === 'read' ? !Number(m.seen) : what === 'unread' ? !!Number(m.seen) : Number(m.folder_id) !== Number(target!.id)));
	if (!mails.length) return { ok: true, count: 0 };
	const folders = new Map((await foldersOf(ctx.db, box.id)).map((f) => [Number(f.id), f]));
	try {
		await inBox(ctx, box, async (c) => {
			for (const [id, list] of Map.groupBy(mails, (m) => Number(m.folder_id))) {
				const f = folders.get(id)!, uids = list.map((m) => Number(m.uid)), rows = list.map((m) => Number(m.id));
				if ((await c.open(f.path)).valid !== Number(f.valid)) continue;
				if (moves) { await c.move(uids, target!.path); for (const p of parts(rows)) await ctx.db.run(`DELETE FROM ${M} WHERE id IN (${marks(p.length)})`, ...p); continue; }
				const star = what === 'star' || what === 'unstar', on = what === 'star' || what === 'read';
				await c.mark(uids, [star ? '\\Flagged' : '\\Seen'], on);
				for (const p of parts(rows)) await ctx.db.run(`UPDATE ${M} SET ${star ? 'starred' : 'seen'} = ? WHERE id IN (${marks(p.length)})`, on ? 1 : 0, ...p);
			}
			if (moves) await syncFolder(ctx, box, Number(target!.id), c, Date.now() + 3000);
		});
	} catch (e) { return no(why(e)); }
	return { ok: true, count: new Set(mails.map((m) => m.thread)).size };
}
/** This person's mailbox and one of its folders, as an address names them; the inbox of the first one when it doesn't. */
export async function placeOf(ctx: Ctx, boxId: number | null, folderId: number | null): Promise<{ boxes: Box[]; box: Box | null; folders: Folder[]; folder: Folder | null }> {
	const boxes = await boxesOf(ctx.db, ctx.staffId);
	const f = folderId ? await ctx.db.get<Folder>(`SELECT * FROM ${F} WHERE id = ?`, folderId) : undefined,
		box = boxes.find((b) => Number(b.id) === (f ? Number(f.box_id) : boxId)) ?? (boxId || folderId ? null : boxes[0]) ?? null;
	const folders = box ? await foldersOf(ctx.db, box.id) : [];
	return { boxes, box, folders, folder: folders.find((x) => Number(x.id) === folderId) ?? (folderId ? null : folders.find((x) => x.kind === 'inbox')) ?? null };
}
