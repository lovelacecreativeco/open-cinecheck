// Mailboxes as they are kept. A mailbox belongs to one person: every read here asks for that person's own, and nobody else,
// administrators included, has a page, an address or a file that shows it. Kept is the list (who, what about, when, the first
// words); the words themselves stay at the mail server and are fetched when a conversation is opened. Only a conversation its
// owner shares is copied, for everybody who may see it.
import type { SetContext as Ctx } from '../../lib/types/plugin-context.ts';
import { createHash } from 'node:crypto';
import type { MailServer, PluginDb } from '../../lib/plugin-api.ts';
import { isEmailAddress } from '../../lib/email-address.ts';
import { mig } from '../kit.ts';
import { guarded, insideProblem, nearHost, privateHost } from '../net.ts';
import { Imap, ImapError, netWords } from './imap.ts';
import type { Part, Person } from './mime.ts';
import { perPlace } from '../../lib/per-place.ts';
export type { Ctx };

export const ID = 'mailbox';
export const B = 'p_mailbox_boxes',
	F = 'p_mailbox_folders',
	M = 'p_mailbox_mail',
	L = 'p_mailbox_labels',
	T = 'p_mailbox_tagged',
	W = 'p_mailbox_templates',
	H = 'p_mailbox_shared',
	HM = 'p_mailbox_shared_mail',
	O = 'p_mailbox_sending';

export const migrations = [
	mig('001_mailboxes', `
CREATE TABLE ${B} (
	id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE, provider TEXT NOT NULL DEFAULT '', address TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', signature TEXT NOT NULL DEFAULT '',
	imap TEXT NOT NULL, smtp TEXT NOT NULL, login TEXT NOT NULL, secret TEXT NOT NULL, keeps_sent INTEGER NOT NULL DEFAULT 0,
	papers INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'on' CHECK (state IN ('on','stopped')), problem TEXT NOT NULL DEFAULT '', tries INTEGER NOT NULL DEFAULT 0,
	checked_at TEXT, tried_at TEXT, created_at TEXT NOT NULL, UNIQUE (staff_id, address)
);
CREATE TABLE ${F} (id INTEGER PRIMARY KEY, box_id INTEGER NOT NULL REFERENCES ${B}(id) ON DELETE CASCADE, path TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('inbox','sent','drafts','archive','trash','junk','other')), valid INTEGER NOT NULL DEFAULT 0, left_over INTEGER NOT NULL DEFAULT 0, checked_at TEXT, UNIQUE (box_id, path));
CREATE TABLE ${M} (
	id INTEGER PRIMARY KEY, box_id INTEGER NOT NULL REFERENCES ${B}(id) ON DELETE CASCADE, folder_id INTEGER NOT NULL REFERENCES ${F}(id) ON DELETE CASCADE, uid INTEGER NOT NULL,
	message_id TEXT NOT NULL, thread TEXT NOT NULL, refs TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '', from_email TEXT NOT NULL DEFAULT '', people TEXT NOT NULL DEFAULT '{}',
	subject TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, first_words TEXT NOT NULL DEFAULT '', pieces TEXT NOT NULL DEFAULT '[]', files INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0,
	seen INTEGER NOT NULL DEFAULT 0, starred INTEGER NOT NULL DEFAULT 0, bulk INTEGER NOT NULL DEFAULT 0, UNIQUE (folder_id, uid)
);
CREATE INDEX ${M}_list ON ${M} (folder_id, at);
CREATE INDEX ${M}_thread ON ${M} (box_id, thread);
CREATE INDEX ${M}_message ON ${M} (box_id, message_id);
CREATE INDEX ${M}_from ON ${M} (from_email);
CREATE TABLE ${L} (id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE, name TEXT NOT NULL, tone TEXT NOT NULL DEFAULT 'blue', rule TEXT NOT NULL DEFAULT '{}', acts TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
CREATE TABLE ${T} (box_id INTEGER NOT NULL REFERENCES ${B}(id) ON DELETE CASCADE, thread TEXT NOT NULL, label_id INTEGER NOT NULL REFERENCES ${L}(id) ON DELETE CASCADE, PRIMARY KEY (box_id, thread, label_id));
CREATE TABLE ${W} (id INTEGER PRIMARY KEY, staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL, shared INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE ${H} (id INTEGER PRIMARY KEY, box_id INTEGER REFERENCES ${B}(id) ON DELETE SET NULL, thread TEXT NOT NULL, subject TEXT NOT NULL, shared_by INTEGER REFERENCES staff(id) ON DELETE SET NULL, about_kind TEXT NOT NULL, about_id INTEGER NOT NULL, about_label TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_at TEXT NOT NULL);
CREATE INDEX ${H}_about ON ${H} (about_kind, about_id);
CREATE INDEX ${H}_thread ON ${H} (box_id, thread);
CREATE TABLE ${HM} (id INTEGER PRIMARY KEY, shared_id INTEGER NOT NULL REFERENCES ${H}(id) ON DELETE CASCADE, message_id TEXT NOT NULL, from_name TEXT NOT NULL, from_email TEXT NOT NULL, to_words TEXT NOT NULL, at TEXT NOT NULL, words TEXT NOT NULL, file_names TEXT NOT NULL DEFAULT '', UNIQUE (shared_id, message_id));
CREATE TABLE ${O} (once_key TEXT PRIMARY KEY, staff_id INTEGER NOT NULL, at TEXT NOT NULL);`)
];

export type Done<X = object> = ({ ok: true } & X) | { ok: false; message: string; field?: string };
export const no = (message: string, field?: string): { ok: false; message: string; field?: string } => ({ ok: false, message, ...(field ? { field } : {}) });
export type Kind = 'inbox' | 'sent' | 'drafts' | 'archive' | 'trash' | 'junk' | 'other';
export interface Box {
	id: number; staff_id: number; provider: string; address: string; name: string; signature: string; imap: string; smtp: string;
	login: string; secret: string; keeps_sent: number; papers: number; state: 'on' | 'stopped'; problem: string; tries: number;
	checked_at: string | null; tried_at: string | null; created_at: string
}
export interface Folder { id: number; box_id: number; path: string; name: string; kind: Kind; valid: number; left_over: number; checked_at: string | null }
/** Who an email says it is from. Anybody can write anything there, so a name that looks like an address is dropped for the
 *  address it really came from. */
export const shownName = (m: { from_name: string; from_email: string }): string => (!m.from_name || m.from_name.includes('@') ? m.from_email : m.from_name);
export interface Mail {
	id: number; box_id: number; folder_id: number; uid: number; message_id: string; thread: string; refs: string; from_name: string;
	from_email: string; people: string; subject: string; at: string; first_words: string; pieces: string; files: number; size: number;
	seen: number; starred: number; bulk: number
}
/** Who an email went to, as it is kept. */
export interface Went { to: Person[]; cc: Person[]; reply: Person[]; bcc?: Person[] }
export const went = (m: Pick<Mail, 'people'>): Went => {
	const p = JSON.parse(m.people) as Partial<Went>;
	return { to: p.to ?? [], cc: p.cc ?? [], reply: p.reply ?? [], ...(p.bcc?.length ? { bcc: p.bcc } : {}) };
};
export const piecesOf = (m: Pick<Mail, 'pieces'>): Part[] => JSON.parse(m.pieces) as Part[];
/** A conversation's short key, from the id of the email it began with. */
export const threadKey = (messageId: string) => createHash('sha256').update(messageId).digest('base64url').slice(0, 20);
export const isThread = (v: string | null | undefined): v is string => !!v && /^[A-Za-z0-9_-]{20}$/.test(v);

/** The most mailboxes one person connects. */
export const BOXES = 5;
/** This person's mailboxes, or everybody's for the minute's work. */
export const boxesOf = (db: PluginDb, staffId: number | null) => (staffId === null ? Promise.resolve([] as Box[]) : db.all<Box>(`SELECT * FROM ${B} WHERE staff_id = ? ORDER BY id`, staffId));
export const boxOf = (db: PluginDb, staffId: number | null, id: number) =>
	(staffId === null ? Promise.resolve(undefined) : db.get<Box>(`SELECT * FROM ${B} WHERE id = ? AND staff_id = ?`, id, staffId));
export const foldersOf = (db: PluginDb, boxId: number) => db.all<Folder>(`SELECT * FROM ${F} WHERE box_id = ? ORDER BY lower(name), id`, boxId);
export const folderKind = async (db: PluginDb, boxId: number, kind: Kind) => db.get<Folder>(`SELECT * FROM ${F} WHERE box_id = ? AND kind = ? ORDER BY id`, boxId, kind);

// ---------- which servers ----------

/** Mail services whose servers are known by the address, and what somebody needs from them first. */
export const SERVICES: Array<{ id: string; label: string; domains: RegExp; imap: MailServer; smtp: MailServer; keepsSent?: boolean; hint: string; link?: string }> = [
	{
		id: 'icloud', label: 'iCloud', domains: /^(icloud|me|mac)\.com$/, imap: { host: 'imap.mail.me.com', port: 993, secure: 'tls' },
		smtp: { host: 'smtp.mail.me.com', port: 587, secure: 'starttls' }, hint: 'iCloud wants an app password, not the one you sign in with.',
		link: 'https://account.apple.com/account/manage'
	},
	{
		id: 'gmail', label: 'Gmail', domains: /^(gmail|googlemail)\.com$/, imap: { host: 'imap.gmail.com', port: 993, secure: 'tls' },
		smtp: { host: 'smtp.gmail.com', port: 465, secure: 'tls' }, keepsSent: true,
		hint: 'Gmail wants an app password, which needs two-step verification on your account.',
		link: 'https://myaccount.google.com/apppasswords'
	},
	{
		id: 'yahoo', label: 'Yahoo', domains: /^(yahoo\.|ymail\.com|aol\.com)/, imap: { host: 'imap.mail.yahoo.com', port: 993, secure: 'tls' },
		smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: 'tls' }, keepsSent: true,
		hint: 'Yahoo wants an app password, not the one you sign in with.', link: 'https://login.yahoo.com/account/security'
	},
	{
		id: 'fastmail', label: 'Fastmail', domains: /^(fastmail\.|sent\.com|messagingengine\.com)/,
		imap: { host: 'imap.fastmail.com', port: 993, secure: 'tls' }, smtp: { host: 'smtp.fastmail.com', port: 465, secure: 'tls' },
		hint: 'Fastmail wants an app password with mail access.', link: 'https://app.fastmail.com/settings/security/apps'
	},
	{
		id: 'outlook', label: 'Outlook', domains: /^(outlook|hotmail|live|msn)\./,
		imap: { host: 'outlook.office365.com', port: 993, secure: 'tls' }, smtp: { host: 'smtp.office365.com', port: 587, secure: 'starttls' },
		keepsSent: true, hint: 'Microsoft no longer takes a password here: it needs the sign-in below, which an administrator sets up.'
	}
];
export const serviceOf = (address: string) => SERVICES.find((x) => x.domains.test(address.split('@')[1] ?? ''));
/** The servers to try for an address when nobody said which. */
export function guessServers(address: string): { imap: MailServer; smtp: MailServer; keepsSent: boolean } {
	const s = serviceOf(address), d = address.split('@')[1] ?? '';
	return s
		? { imap: s.imap, smtp: s.smtp, keepsSent: !!s.keepsSent }
		: { imap: { host: `imap.${d}`, port: 993, secure: 'tls' }, smtp: { host: `smtp.${d}`, port: 465, secure: 'tls' }, keepsSent: false };
}
/** Servers an administrator wrote down in the settings, one a line: `mail.example.org:993`, with `plain` after one that has no protection. */
export const listed = (settings: Record<string, unknown>) =>
	String(settings.own_servers ?? '').split(/[\n,]+/).map((l) => /^\s*([a-z0-9.-]+):(\d{1,5})(\s+plain)?\s*$/i.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) =>
		({ host: m[1].toLowerCase(), port: Number(m[2]), plain: !!m[3] }));
/**
 * The server somebody typed, or why it can't be used. Anybody on the staff can type one, so only the ports of mail, always
 * protected, and nothing on the server's own network, unless an administrator wrote it down.
 */
export async function serverFor(settings: Record<string, unknown>, host: string, port: number, kind: 'imap' | 'smtp'): Promise<{ ok: true; server: MailServer } | { ok: false; message: string }> {
	const h = host.trim().toLowerCase().replace(/\.$/, ''), known = listed(settings).find((x) => x.host === h && x.port === port);
	if (!/^[a-z0-9]([a-z0-9.-]{0,250}[a-z0-9])?$/.test(h)) return no('Write the server’s name, like imap.example.org.');
	if (!Number.isInteger(port) || port < 1 || port > 65535) return no('A port is a whole number, like 993.');
	const secure = port === 993 || port === 465 ? 'tls' as const : 'starttls' as const;
	if (known) return { ok: true, server: { host: h, port, secure: known.plain ? 'none' : secure } };
	if (nearHost(h) || privateHost(h)) return no('That server is on this program’s own network. An administrator allows it in the settings of Mailboxes.');
	if (!(kind === 'imap' ? [993, 143] : [465, 587]).includes(port)) return no(
		kind === 'imap'
			? 'Mail is read on port 993 (or 143). Another port has to be allowed by an administrator in the settings of Mailboxes.'
			: 'Mail is sent on port 465 or 587. Another port has to be allowed by an administrator in the settings of Mailboxes.'
	);
	const inside = await insideProblem(h);
	return inside ? no('That address leads to the server’s own network, not a mail server.') : { ok: true, server: { host: h, port, secure } };
}

// ---------- reaching one ----------

/** A mailbox that can't be reached until somebody does something about it. */
export class Stopped extends Error {}
/** How to sign in to a box now: its password, or a short-lived key from the service it is at. */
export async function keysOf(ctx: Ctx, box: Box): Promise<{ login: string; pass?: string; token?: string }> {
	const secret = ctx.core.unseal(box.secret);
	if (secret === null) throw new Stopped('The program’s secret key changed, so the password can’t be read any more. Connect the mailbox again.');
	if (!box.provider) return { login: box.login, pass: secret };
	const a = (await ctx.core.ownMailToken?.(box.provider, secret)) ?? { token: null, refused: false };
	if (a.token === null) throw a.refused
		? new Stopped('The permission to read this mailbox was taken back or ran out. Connect it again.')
		: new ImapError('net', 'The sign-in for this mailbox couldn’t be checked just now.');
	if (a.refresh) await ctx.db.run(`UPDATE ${B} SET secret = ? WHERE id = ?`, ctx.core.seal(a.refresh), box.id);
	return { login: box.login, token: a.token };
}
const REST = 60_000;
/** Connections kept open for a minute, so reading ten emails signs in once. One question at a time goes to a mailbox. */
const pool = perPlace(() => new Map<number, { c: Imap; rest: NodeJS.Timeout }>()), turns = perPlace(() => new Map<number, Promise<unknown>>());
/** Lets go of a mailbox's connection: it was disconnected, or a test is over. */
export async function letGo(boxId?: number) {
	for (const [id, p] of [...pool]) if (boxId === undefined || id === boxId) { clearTimeout(p.rest); pool.delete(id); await p.c.close(); }
}
/**
 * Does something in a mailbox, with a connection that is already open where there is one.
 * @throws Stopped when it can't be reached until its owner connects it again: that is written down too. ImapError otherwise.
 */
export async function inBox<X>(ctx: Ctx, box: Box, fn: (c: Imap) => Promise<X>): Promise<X> {
	const run = async () => {
		const had = pool.get(box.id);
		if (had) { clearTimeout(had.rest); pool.delete(box.id); }
		let c = had?.c.alive ? had.c : null, fresh = !c;
		try {
			for (;;) {
				c ??= await Imap.open({ ...(JSON.parse(box.imap) as MailServer), ...(await keysOf(ctx, box)), lookup: guarded });
				try {
					const r = await fn(c);
					const rest = setTimeout(() => { if (pool.get(box.id)?.c === c) pool.delete(box.id); void c!.close(); }, REST);
					rest.unref();
					pool.set(box.id, { c, rest });
					return r;
				} catch (e) {
					// A connection from before may have been closed while it rested: once more, on a new one.
					if (fresh || c.alive) { await c.close(); throw e; }
					c = null; fresh = true;
				}
			}
		} catch (e) {
			const stop = e instanceof Stopped || (e instanceof ImapError && e.kind === 'auth');
			if (stop) {
				const why = e instanceof Stopped
					? e.message
					: box.provider ? 'The mail server refused the sign-in. Connect the mailbox again.' : 'The mail server refused the password. Connect the mailbox again with the right one.';
				await ctx.db.run(`UPDATE ${B} SET state = 'stopped', problem = ? WHERE id = ?`, why, box.id);
				throw new Stopped(why);
			}
			throw e instanceof ImapError ? e : (e as { code?: string }).code ? new ImapError('net', netWords(e as Error)) : e;
		}
	};
	const next = (turns.get(box.id) ?? Promise.resolve()).then(run, run);
	turns.set(box.id, next.catch(() => {}));
	return next;
}
/** What to say when a mailbox didn't do it. Anything unexpected is written to the server's log and said in general words. */
export function why(e: unknown): string {
	if (e instanceof Stopped || e instanceof ImapError) return e.message;
	console.error('[mailbox]', (e as Error).message);
	return 'Something went wrong with the mailbox. Try again in a minute.';
}

// ---------- connecting ----------

/** Folders of these kinds by the marks a server gives, else by the names mail programs use. */
const MARKS: Array<[Kind, string[], RegExp]> = [
	[
		'sent', ['\\sent'], /^(sent( items| messages| mail)?|gesendete?( elemente| objekte)?|enviados|envoyés?|inviata)$/i
	], ['drafts', ['\\drafts'], /^(drafts?|entwürfe|borradores|brouillons|bozze)$/i], ['trash', ['\\trash'], /^(trash|deleted( items| messages)?|papierkorb|papelera|corbeille|cestino|bin)$/i],
	['junk', ['\\junk'], /^(junk( e-?mail)?|spam|bulk mail)$/i], ['archive', ['\\archive', '\\all'], /^(archives?|all mail|archiv)$/i]
];
/** Which folder is which, one of each kind. */
export function sorted(list: Array<{ path: string; between: string; marks: string[]; name: string }>): Array<{ path: string; name: string; kind: Kind }> {
	const kinds = new Map<string, Kind>();
	const inbox = list.find((f) => f.marks.includes('\\inbox') || /^inbox$/i.test(f.path));
	if (inbox) kinds.set(inbox.path, 'inbox');
	for (const [kind, marks, names] of MARKS) {
		const f = marks.map((m) => list.find((x) => x.marks.includes(m) && !kinds.has(x.path))).find(Boolean) ?? list.find((x) => !kinds.has(x.path) && names.test(x.name));
		if (f) kinds.set(f.path, kind);
	}
	return list.map((f) => ({ path: f.path, name: kinds.get(f.path) === 'inbox' ? 'Inbox' : f.name, kind: kinds.get(f.path) ?? 'other' }));
}

export interface NewBox { address: string; name: string; provider: string; secret: string; login: string; imap: MailServer; smtp: MailServer; keepsSent: boolean }
/** Keeps a mailbox somebody connected, or its new password. What is in it is read by `sync`. */
export async function keepBox(ctx: Ctx, i: NewBox): Promise<Done<{ id: number }>> {
	if (ctx.staffId === null) return no('Only a person has a mailbox.');
	if (!isEmailAddress(i.address)) return no('That isn’t an email address.', 'address');
	const bad = ctx.core.secretsProblem();
	if (bad) return no(bad);
	const had = await ctx.db.get<{ id: number }>(`SELECT id FROM ${B} WHERE staff_id = ? AND address = ?`, ctx.staffId, i.address), at = ctx.now.toISOString();
	if (!had && (await boxesOf(ctx.db, ctx.staffId)).length >= BOXES) return no(`You have ${BOXES} mailboxes here already, the most there can be. Disconnect one first.`);
	const kept = [i.provider, JSON.stringify(i.imap), JSON.stringify(i.smtp), i.login, ctx.core.seal(i.secret), i.keepsSent ? 1 : 0];
	let id = Number(had?.id ?? 0);
	if (had) await ctx.db.run(
		`UPDATE ${B} SET provider = ?, imap = ?, smtp = ?, login = ?, secret = ?, keeps_sent = ?, state = 'on', problem = '', tries = 0, tried_at = NULL WHERE id = ?`,
		...kept, id
	);
	else id = Number((await ctx.db.run(
		`INSERT INTO ${B} (staff_id, address, name, provider, imap, smtp, login, secret, keeps_sent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		ctx.staffId, i.address, i.name.slice(0, 120), ...kept, at
	)).lastInsertRowid);
	await letGo(id);
	await ctx.core.audit('mailbox_connected', 'mailbox', id, { again: !!had });
	return { ok: true, id };
}
/** Takes a mailbox out of the program: its list, its password and its connection. Nothing changes at the mail server, and
 *  what was shared stays with whom it was shared with. */
export async function dropBox(ctx: Ctx, id: number): Promise<Done> {
	const box = await boxOf(ctx.db, ctx.staffId, id);
	if (!box) return no('That mailbox isn’t connected any more.');
	await letGo(id);
	await ctx.db.run(`DELETE FROM ${B} WHERE id = ?`, id);
	await ctx.core.audit('mailbox_disconnected', 'mailbox', id, {});
	return { ok: true };
}
