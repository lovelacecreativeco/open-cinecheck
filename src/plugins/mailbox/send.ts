// Writing: an email from somebody's own address, sent by their own mail server, once, and kept with their sent mail. A
// draft stays at the mail server too, so it can be finished on a phone.
import { escapeHtml as esc } from '../../lib/text.ts';
import { randomBytes } from 'node:crypto';
import { connect as plainConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import nodemailer from 'nodemailer';
import addressparser from 'nodemailer/lib/addressparser';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { EmailAttachment, EmailResult, MailServer, PluginDb } from '../../lib/plugin-api.ts';
import { isEmailAddress } from '../../lib/email-address.ts';
import { guarded } from '../net.ts';
import { ImapError, netWords } from './imap.ts';
import { fileNameOf, headerWords, wordsPart, type Person } from './mime.ts';
import { FILE_MOST, fileFrom, isFile, syncFolder, wordsFor } from './sync.ts';
import { B, boxOf, boxesOf, F, folderKind, inBox, keysOf, M, no, O, piecesOf, W, went, why, type Box, type Ctx, type Done, type Folder, type Mail } from './store.ts';

/** A file on its way out. */
export interface Attached { filename: string; type: string; content: Uint8Array }
/** An email being written. */
export interface Writing {
	to: string; cc: string; bcc: string; subject: string; body: string; files: Attached[];
	/** Files of emails here that go along, as `<email>:<piece>`. */
	carry: string[];
	/** The email it answers, and the draft it was. */
	answers: number | null; draft: number | null;
}
export const MOST_TO = 100, MOST_FILES = 10;

/** Addresses somebody typed, or which of them isn't one. */
export function addresses(v: string): { ok: true; list: Person[] } | { ok: false; message: string } {
	const list: Person[] = [];
	for (const p of addressparser(v.replace(/[\r\n;]+/g, ',').slice(0, 20_000), { flatten: true })) {
		const email = p.address.trim();
		if (!email && !p.name) continue;
		const good: boolean = isEmailAddress(email);
		if (!good) return { ok: false, message: `“${(email || p.name).slice(0, 80)}” isn’t an email address.` };
		if (!list.some((x) => x.email === email.toLowerCase())) list.push({ name: headerWords(p.name).slice(0, 150), email: email.toLowerCase() });
	}
	return { ok: true, list };
}
/** People as they are typed into an address box. */
export const typed = (l: Person[]) =>
	l.map((p) => (p.name && p.name.toLowerCase() !== p.email ? `${/^[\w .'’-]+$/u.test(p.name) ? p.name : `"${p.name.replace(/["\\]/g, '')}"`} <${p.email}>` : p.email)).join(', ');

/** Plain words as a plain page: paragraphs, and quoted lines set in. Nothing else, so it looks like an email from a person. */
export function asPage(text: string): string {
	const out: string[] = []; let deep = 0;
	for (const line of text.split('\n')) {
		const m = /^(>+) ?(.*)$/.exec(line), d = m ? Math.min(m[1].length, 10) : 0;
		while (deep < d) { out.push('<blockquote type="cite">'); deep++; }
		while (deep > d) { out.push('</blockquote>'); deep--; }
		out.push(`${esc(m ? m[2] : line).replace(/ {2}/g, '&nbsp; ')}<br>`);
	}
	return `<div>${out.join('\n')}${'</blockquote>'.repeat(deep)}</div>`;
}

/** The email as it travels, and as the sender's own copy keeps it (with who got a blind copy). */
async function build(
	box: Pick<Box, 'address' | 'name'>,
	i: { to: Person[]; cc: Person[]; bcc: Person[]; subject: string; body: string; files: Attached[]; answers?: Pick<Mail, 'message_id' | 'refs'>; id?: string }
): Promise<{ id: string; raw: Buffer; own: Buffer }> {
	const id = i.id ?? `<${randomBytes(18).toString('base64url')}@${box.address.split('@')[1]}>`,
		text = i.body.replace(/\r\n?/g, '\n').trimEnd() + '\n',
		at = (l: Person[]) => l.map((p) => ({ name: p.name, address: p.email }));
	const real = i.answers && !i.answers.message_id.startsWith('<none.') ? i.answers : undefined;
	const make = (keepBcc: boolean) => {
		const node = new MailComposer({
			from: { name: box.name, address: box.address }, to: at(i.to), cc: at(i.cc), bcc: at(i.bcc), subject: i.subject, messageId: id, text, html: asPage(text), date: new Date(), disableFileAccess: true, disableUrlAccess: true,
			...(real ? { inReplyTo: real.message_id, references: [...real.refs.split(' ').filter(Boolean).slice(-20), real.message_id] } : {}),
			attachments: i.files.map((f) => ({ filename: f.filename, contentType: f.type, content: Buffer.from(f.content) }))
		}).compile();
		(node as unknown as { keepBcc: boolean }).keepBcc = keepBcc;
		return node.build();
	};
	return { id, raw: await make(false), own: await make(true) };
}

/** A connection to a mail server, never to one on the inside. */
const dial = (s: MailServer) => new Promise<Socket>((done, fail) => {
	const o = { host: s.host, port: s.port, lookup: guarded },
		sock: Socket = s.secure === 'tls' ? tlsConnect({ ...o, servername: isIP(s.host) ? '' : s.host, minVersion: 'TLSv1.2' }, () => done(sock)) : plainConnect(o, () => done(sock));
	sock.setTimeout(20_000, () => sock.destroy(new Error('The mail server didn’t answer in time.')));
	sock.once('error', fail);
});
/** What went wrong while sending, and whether it may have gone all the same. */
function sendWords(e: unknown, handedOver: boolean): { message: string; unsure: boolean } {
	const err = e as { code?: string; responseCode?: number; response?: string; message?: string };
	if (err.code === 'EAUTH' || err.responseCode === 535) return { message: 'The mail server refused to send with that password. Connect the mailbox again.', unsure: false };
	if (err.responseCode) return { message: `The mail server wouldn’t take it: ${(err.response ?? '').replace(/^\d{3}[ -]?(\d\.\d\.\d\s*)?/, '').slice(0, 200) || err.responseCode}`, unsure: false };
	return handedOver
		? { message: 'The connection broke off at the very end, so it may have gone. Look in your sent mail before you send it again.', unsure: true }
		: { message: e instanceof ImapError ? e.message : netWords(err), unsure: false };
}
/** A way to a mail server, signed in as the mailbox. `over` hears that the whole email was handed to the server. */
async function way(ctx: Ctx, box: Box, over: () => void) {
	const nothing = () => {}, server = JSON.parse(box.smtp) as MailServer, k = await keysOf(ctx, box);
	return nodemailer.createTransport({
		logger: { level: nothing, trace: nothing, debug: nothing, warn: nothing, error: nothing, fatal: nothing, info: (x: unknown) => { if ((x as { tnx?: string } | null)?.tnx === 'message') over(); } },
		host: server.host, port: server.port, secure: server.secure === 'tls', requireTLS: server.secure === 'starttls', ignoreTLS: server.secure === 'none',
		auth: k.token ? { type: 'OAuth2', user: k.login, accessToken: k.token } : { user: k.login, pass: k.pass ?? '' },
		getSocket: (_: unknown, cb: (e: Error | null, o?: object) => void) => {
			dial(server).then((connection) => { connection.setTimeout(0); connection.removeAllListeners('error'); cb(null, { connection, secured: server.secure === 'tls' }); }, (e: Error) => cb(e));
		},
		connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000
	});
}
async function post(ctx: Ctx, box: Box, to: string[], raw: Buffer): Promise<{ ok: true } | { ok: false; message: string; unsure: boolean }> {
	let handedOver = false;
	try {
		const t = await way(ctx, box, () => { handedOver = true; });
		try { await t.sendMail({ envelope: { from: box.address, to }, raw }); } finally { t.close(); }
		return { ok: true };
	} catch (e) { return { ok: false, ...sendWords(e, handedOver) }; }
}
/** Why a mailbox's sending side doesn't take the sign-in, or null when it does. */
export async function sendingProblem(ctx: Ctx, box: Box): Promise<string | null> {
	try {
		const t = await way(ctx, box, () => {});
		try { await t.verify(); } finally { t.close(); }
		return null;
	} catch (e) { return sendWords(e, false).message; }
}
/** The sender's own copy, where the mail service doesn't keep one by itself. A copy that can't be kept never says the email failed. */
async function keepCopy(ctx: Ctx, box: Box, own: Buffer): Promise<boolean> {
	const sent = await folderKind(ctx.db, box.id, 'sent');
	if (!sent) return !!Number(box.keeps_sent);
	try {
		await inBox(ctx, box, async (c) => {
			if (!Number(box.keeps_sent)) await c.add(sent.path, own, ['\\Seen']);
			await syncFolder(ctx, box, Number(sent.id), c, Date.now() + 3000);
		});
		return true;
	} catch { return !!Number(box.keeps_sent); }
}

/** Everything about an email being written that has to be right before it goes, or what isn't. */
async function ready(ctx: Ctx, box: Box, w: Writing, sending: boolean) {
	const lists: Person[][] = [];
	for (const field of ['to', 'cc', 'bcc'] as const) { const a = addresses(w[field]); if (a.ok) lists.push(a.list); else if (sending) return no(a.message, field); else lists.push([]); }
	const [to, cc, bcc] = lists, n = to.length + cc.length + bcc.length;
	if (sending && !n) return no('Say who it goes to.', 'to');
	if (n > MOST_TO) return no(`That is ${n} people; one email goes to at most ${MOST_TO}.`, 'to');
	if (w.body.length > 500_000) return no('That is too long for one email.', 'body');
	const files = [...w.files];
	for (const c of w.carry.slice(0, MOST_FILES)) {
		const [id, part] = c.split(':'),
			m = await ctx.db.get<Mail>(`SELECT * FROM ${M} WHERE id = ? AND box_id = ?`, Number(id) || 0, box.id),
			f = m && /^[\d.]{1,20}$/.test(part ?? '') ? await fileFrom(ctx, box, m, part).catch(() => null) : null;
		if (!f) return no('A file that was to go along couldn’t be fetched from the mail server. Take it off, or try again.', 'files');
		files.push({ filename: fileNameOf(f.p.filename) || 'file', type: f.p.type, content: f.bytes });
	}
	if (files.length > MOST_FILES) return no(`One email carries at most ${MOST_FILES} files.`, 'files');
	if (files.reduce((s, f) => s + f.content.byteLength, 0) > FILE_MOST) return no('The files are more than 25 MB together, which most mail servers turn away.', 'files');
	const answers = w.answers ? await ctx.db.get<Mail>(`SELECT * FROM ${M} WHERE id = ? AND box_id = ?`, w.answers, box.id) : undefined;
	return { ok: true as const, mail: { to, cc, bcc, subject: w.subject.replace(/\s+/g, ' ').trim().slice(0, 300), body: w.body, files, answers } };
}
/** Takes a draft out of the drafts, once it was sent or saved again. */
async function dropDraft(ctx: Ctx, box: Box, id: number | null) {
	const d = id
		? await ctx.db.get<Mail & { path: string; valid: number }>(
			`SELECT m.*, f.path, f.valid FROM ${M} m JOIN ${F} f ON f.id = m.folder_id AND f.kind = 'drafts' WHERE m.id = ? AND m.box_id = ?`, id,
			box.id
		)
		: undefined;
	if (!d) return;
	await inBox(ctx, box, async (c) => { if ((await c.open(d.path)).valid === Number(d.valid)) await c.drop([Number(d.uid)]); });
	await ctx.db.run(`DELETE FROM ${M} WHERE id = ?`, d.id);
}

/**
 * Sends an email from somebody's own mailbox, once.
 * @param once A word from the form: a second press with the same one sends nothing.
 */
export async function send(ctx: Ctx, boxId: number, w: Writing, once: string): Promise<Done<{ to: string[]; kept: boolean; id: string }>> {
	const box = await boxOf(ctx.db, ctx.staffId, boxId);
	if (!box) return no('That mailbox isn’t connected any more.');
	if (box.state === 'stopped') return no(box.problem);
	const r = await ready(ctx, box, w, true);
	if (!r.ok) return r;
	const key = `${ctx.staffId}:${once.slice(0, 60)}`;
	await ctx.db.run(`DELETE FROM ${O} WHERE at < ?`, new Date(ctx.now.getTime() - 7 * 86_400_000).toISOString());
	if (!(await ctx.db.run(
		`INSERT INTO ${O} (once_key, staff_id, at) VALUES (?, ?, ?) ON CONFLICT (once_key) DO NOTHING`, key, ctx.staffId, ctx.now.toISOString()
	)).changes) return no('That email was sent already. Look in your sent mail.');
	const m = await build(box, r.mail), all = [...r.mail.to, ...r.mail.cc, ...r.mail.bcc].map((p) => p.email), gone = await post(ctx, box, all, m.raw);
	if (!gone.ok) {
		if (!gone.unsure) await ctx.db.run(`DELETE FROM ${O} WHERE once_key = ?`, key);
		return no(gone.message);
	}
	await ctx.core.audit('mail_sent', 'mailbox', Number(box.id), { people: all.length, files: r.mail.files.length });
	const kept = await keepCopy(ctx, box, m.own);
	try {
		if (r.mail.answers) {
			const f = await ctx.db.get<Folder>(`SELECT * FROM ${F} WHERE id = ?`, r.mail.answers.folder_id);
			if (f) await inBox(ctx, box, async (c) => { if ((await c.open(f.path)).valid === Number(f.valid)) await c.mark([Number(r.mail.answers!.uid)], ['\\Answered'], true); });
		}
		await dropDraft(ctx, box, w.draft);
	} catch { /* It went: what is only tidying up can't make it a failure. */ }
	return { ok: true, id: m.id, to: all, kept };
}
/** Keeps what was written with the drafts at the mail server, in place of the draft it was. Answers the draft's number here. */
export async function saveDraft(ctx: Ctx, boxId: number, w: Writing): Promise<Done<{ draft: number | null }>> {
	const box = await boxOf(ctx.db, ctx.staffId, boxId), folder = box && (await folderKind(ctx.db, box.id, 'drafts'));
	if (!box) return no('That mailbox isn’t connected any more.');
	if (!folder) return no('This mailbox has no folder for drafts.');
	const r = await ready(ctx, box, w, false);
	if (!r.ok) return r;
	try {
		const m = await build(box, r.mail);
		await inBox(ctx, box, async (c) => { await c.add(folder.path, m.own, ['\\Draft', '\\Seen']); await syncFolder(ctx, box, Number(folder.id), c, Date.now() + 3000); });
		await dropDraft(ctx, box, w.draft);
		return { ok: true, draft: Number((await ctx.db.get<{ id: number }>(`SELECT id FROM ${M} WHERE folder_id = ? AND message_id = ?`, folder.id, m.id))?.id ?? 0) || null };
	} catch (e) { return no(why(e)); }
}
/** Throws a draft away. */
export async function discard(ctx: Ctx, boxId: number, draft: number): Promise<Done> {
	const box = await boxOf(ctx.db, ctx.staffId, boxId);
	if (!box) return no('That mailbox isn’t connected any more.');
	try { await dropDraft(ctx, box, draft); return { ok: true }; } catch (e) { return no(why(e)); }
}

/** An email somebody sends with a button elsewhere (an invoice, a quote): from their own address when they chose that. */
export async function sendAs(ctx: Ctx, e: { to: string; subject: string; text: string; attachments: EmailAttachment[] }): Promise<EmailResult | null> {
	const box = (await boxesOf(ctx.db, ctx.staffId)).find((b) => Number(b.papers));
	if (!box) return null;
	if (box.state === 'stopped') return { ok: false, error: `Your mailbox ${box.address} stopped: ${box.problem} Until then, untick sending papers from it on Mailboxes → Settings.` };
	const m = await build(box, { to: [{ name: '', email: e.to }], cc: [], bcc: [], subject: e.subject, body: box.signature ? `${e.text.trimEnd()}\n\n${box.signature}` : e.text, files: e.attachments }),
		gone = await post(ctx, box, [e.to], m.raw);
	if (!gone.ok) return { ok: false, error: `From ${box.address}: ${gone.message}`, ...(gone.unsure ? { unsure: true } : {}) };
	await keepCopy(ctx, box, m.own);
	return { ok: true, id: m.id };
}

// ---------- starting one ----------

const day = (iso: string, zone: string) =>
	new Date(iso).toLocaleString('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const again = (s: string, word: string) => (new RegExp(`^${word}:`, 'i').test(s) ? s : `${word}: ${s}`);
export type From = { how: 'reply' | 'all' | 'forward' | 'draft'; mail: Mail };
/** What stands in the boxes when somebody answers, passes on or goes on writing. */
export async function begin(ctx: Ctx, box: Box, from: From): Promise<{ values: Omit<Writing, 'files'>; carried: Array<{ key: string; name: string; size: number }>; lost: boolean }> {
	const m = from.mail,
		p = went(m),
		words = (await wordsFor(ctx, box, [m])).get(Number(m.id)) ?? '',
		pieces = piecesOf(m),
		own = wordsPart(pieces),
		files = pieces.filter((x) => isFile(x, own)).map((x) =>
			({ key: `${m.id}:${x.part}`, name: x.filename || x.type, size: Math.round(x.encoding.toLowerCase() === 'base64' ? x.size * 0.74 : x.size) }));
	const who = m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email, blank = { to: '', cc: '', bcc: '', answers: null, draft: null, carry: [] as string[] };
	const sign = box.signature ? `\n\n${box.signature}` : '';
	if (from.how === 'draft') {
		const parent = m.refs ? await ctx.db.get<{ id: number }>(`SELECT id FROM ${M} WHERE box_id = ? AND message_id = ? LIMIT 1`, box.id, m.refs.split(' ').at(-1)) : undefined;
		return {
			values: {
				...blank, to: typed(p.to), cc: typed(p.cc), bcc: typed(p.bcc ?? []), subject: m.subject, body: words,
				answers: parent ? Number(parent.id) : null, draft: Number(m.id), carry: files.map((f) => f.key)
			},
			carried: files, lost: own?.type === 'text/html'
		};
	}
	if (from.how === 'forward') return {
		values: {
			...blank, subject: again(m.subject, 'Fwd'),
			body: `${sign}\n\n---------- Forwarded email ----------\nFrom: ${who}\nDate: ${day(m.at, ctx.zone)}\nSubject: ${m.subject}\nTo: ${typed(p.to)}\n\n${words}`,
			carry: files.map((f) => f.key)
		},
		carried: files, lost: false
	};
	const mine = m.from_email === box.address, to = mine ? p.to : p.reply.length ? p.reply : [{ name: m.from_name, email: m.from_email }];
	const cc = from.how === 'all' ? [...(mine ? [] : p.to), ...p.cc].filter((x) => x.email !== box.address && !to.some((t) => t.email === x.email)) : [];
	return {
		values: {
			...blank, to: typed(to), cc: typed(cc), subject: again(m.subject, 'Re'),
			body: `${sign}\n\nOn ${day(m.at, ctx.zone)}, ${m.from_name || m.from_email} wrote:\n${words.trimEnd().split('\n').map((l) => (l.startsWith('>') ? `>${l}` : `> ${l}`)).join('\n')}\n`,
			answers: Number(m.id)
		},
		carried: [], lost: false
	};
}

// ---------- ready-made words ----------

export interface Template { id: number; staff_id: number | null; shared: number; name: string; subject: string; body: string; updated_at: string }
/** This person's own templates and those anybody shared. */
export const templatesOf = (db: PluginDb, staffId: number | null) => db.all<Template>(`SELECT * FROM ${W} WHERE shared = 1 OR staff_id = ? ORDER BY lower(name), id`, staffId ?? 0);
/** What may stand in a template, filled in from who the email goes to and who writes it. */
export const HOLES = [['{name}', 'Who it goes to'], ['{first name}', 'Their first name'], ['{my name}', 'Your name']] as const;
export const filled = (text: string, to: string, me: string) => {
	const a = addresses(to), n = a.ok ? (a.list[0]?.name ?? '') : '';
	return text.replaceAll('{name}', n || 'there').replaceAll('{first name}', n.split(/[\s,]+/)[0] || 'there').replaceAll('{my name}', me);
};
export async function saveTemplate(ctx: Ctx, id: number | null, i: { name: string; subject: string; body: string; shared: boolean }): Promise<Done<{ id: number }>> {
	const name = i.name.replace(/\s+/g, ' ').trim().slice(0, 80), body = i.body.replace(/\r\n?/g, '\n').slice(0, 20_000);
	if (!name) return no('Give it a name.', 'name');
	if (!body.trim()) return no('Write the words first.', 'body');
	const had = id === null ? undefined : (await templatesOf(ctx.db, ctx.staffId)).find((t) => Number(t.id) === id);
	if (id !== null && !had) return no('That template isn’t here any more.');
	if (had && Number(had.staff_id) !== ctx.staffId) return no('Only whoever made a shared template can change it.');
	const kept = [name, i.subject.replace(/\s+/g, ' ').trim().slice(0, 300), body, i.shared ? 1 : 0, ctx.now.toISOString()];
	if (id !== null) { await ctx.db.run(`UPDATE ${W} SET name = ?, subject = ?, body = ?, shared = ?, updated_at = ? WHERE id = ?`, ...kept, id); return { ok: true, id }; }
	return { ok: true, id: Number((await ctx.db.run(`INSERT INTO ${W} (name, subject, body, shared, updated_at, staff_id) VALUES (?, ?, ?, ?, ?, ?)`, ...kept, ctx.staffId)).lastInsertRowid) };
}
export async function dropTemplate(ctx: Ctx, id: number, admin: boolean): Promise<Done> {
	const r = await ctx.db.run(`DELETE FROM ${W} WHERE id = ? AND (staff_id = ?${admin ? ' OR shared = 1' : ''})`, id, ctx.staffId);
	return r.changes ? { ok: true } : no('Only whoever made a shared template can take it away.');
}
/** What somebody chose for one of their mailboxes: their name on it, what stands under an email, and whether papers go from it. */
export async function saveBox(ctx: Ctx, id: number, i: { name: string; signature: string; papers: boolean }): Promise<Done> {
	if (!(await boxOf(ctx.db, ctx.staffId, id))) return no('That mailbox isn’t connected any more.');
	if (i.papers) await ctx.db.run(`UPDATE ${B} SET papers = 0 WHERE staff_id = ?`, ctx.staffId);
	await ctx.db.run(
		`UPDATE ${B} SET name = ?, signature = ?, papers = ? WHERE id = ?`, i.name.replace(/[\r\n]+/g, ' ').trim().slice(0, 120),
		i.signature.replace(/\r\n?/g, '\n').trimEnd().slice(0, 2000), i.papers ? 1 : 0, id
	);
	return { ok: true };
}
