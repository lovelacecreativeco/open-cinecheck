// Sending email (Settings → Email). Three ways, one at a time:
//   - SMTP from the server's environment (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_SECURITY, EMAIL_FROM):
//     when SMTP_HOST is set it is used and the page shows it read-only;
//   - SMTP typed into Settings (the password kept encrypted, secrets.ts);
//   - a plugin that sends email (Postmark, EmailIt), with its own key.
// Nothing is sent until an administrator chooses one. A send never throws: it answers ok or the reason, and is logged
// in email_log (who and whether, never the body). One that didn't go because the way out is down waits and is tried
// again (email-queue.ts). Nothing here calls out except to the server the admin set up.
import { escapeHtml as esc } from '../text.ts';
import { sql } from 'kysely';
import nodemailer from 'nodemailer';
import { isEmailAddress } from '../email-address.ts';
import { onColor } from '../palette.ts';
import { all, get, nowIso, run, type Store } from './db.ts';
import { readSettings, setSetting } from './settings.ts';
import { seal, secretsProblem, unseal } from './secrets.ts';
import { enabledPlugins, pluginDb, sentAs } from './plugins.ts';
import { keepForLater, keepWords } from './email-queue.ts';
import type { EmailAttachment, EmailResult, OutgoingEmail } from '../plugin-api.ts';
import { placeNow } from './place.ts';

/** How the connection to the mail server is protected. */
export type Security = 'starttls' | 'tls' | 'none';
/** A mail server and how to sign in to it. */
export interface SmtpConfig { host: string; port: number; user: string; pass: string; security: Security }
/** How mail is sent now, for the settings page. It says that there is a password, not which. */
export interface EmailConfig {
	/** 'off', 'smtp', or 'plugin:<id>'. */
	via: string;
	from: string;
	replyTo: string;
	/** SMTP set by the server's environment: read-only on the page. */
	fromEnv: boolean;
	smtp: Omit<SmtpConfig, 'pass'> & { hasPass: boolean };
	/** Tell a borrower by email when a booking is made for them. */
	bookingNotice: boolean;
}

const KEYS = ['email_via', 'email_from', 'email_reply_to', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass', 'smtp_security', 'email_booking_notice'] as const;
const security = (v: unknown, port: number): Security => (v === 'tls' || v === 'none' || v === 'starttls' ? v : port === 465 ? 'tls' : 'starttls');
/** Can mail be sent to this address? */
export const emailLooksOk = isEmailAddress;

async function raw(s?: Store): Promise<Map<string, string>> {
	const rows = await all<{ key: string; value: string }>(sql`SELECT key, value FROM settings WHERE key IN (${sql.join([...KEYS])})`, s);
	return new Map(rows.map((r) => [r.key, r.value]));
}

/** SMTP with its password, for sending (server only). */
async function smtpWithPass(s?: Store): Promise<SmtpConfig | null> {
	const env = process.env;
	if (env.SMTP_HOST) {
		const port = Number(env.SMTP_PORT) || 587;
		return { host: env.SMTP_HOST, port, user: env.SMTP_USER ?? '', pass: env.SMTP_PASSWORD ?? '', security: security(env.SMTP_SECURITY, port) };
	}
	const m = await raw(s);
	const host = m.get('smtp_host') ?? '';
	if (!host) return null;
	const port = Number(m.get('smtp_port')) || 587;
	return { host, port, user: m.get('smtp_user') ?? '', pass: unseal(m.get('smtp_pass')) ?? '', security: security(m.get('smtp_security'), port) };
}

/** Reads how mail is sent. A mail server set in the environment wins over the page. */
export async function emailConfig(s?: Store): Promise<EmailConfig> {
	const m = await raw(s);
	const fromEnv = !!process.env.SMTP_HOST;
	const smtp = await smtpWithPass(s);
	return {
		via: fromEnv && !m.get('email_via') ? 'smtp' : (m.get('email_via') ?? 'off'),
		from: (fromEnv ? process.env.EMAIL_FROM : undefined) || m.get('email_from') || '',
		replyTo: m.get('email_reply_to') ?? '',
		fromEnv,
		smtp: { host: smtp?.host ?? '', port: smtp?.port ?? 587, user: smtp?.user ?? '', security: smtp?.security ?? 'starttls', hasPass: !!smtp?.pass },
		bookingNotice: m.get('email_booking_notice') === '1'
	};
}

/** One way to send email. `cameBack` is whether it says which emails came back: null when it can't. */
export interface EmailWay { value: string; label: string; problem: string | null; fix?: string; cameBack?: boolean | null }
/** The ways this program could send now: SMTP when a host is set, each email plugin that is on. */
export async function emailWays(s?: Store): Promise<EmailWay[]> {
	const c = await emailConfig(s);
	const out: EmailWay[] = [{ value: 'off', label: 'Don’t send email', problem: null }];
	out.push({ value: 'smtp', label: c.fromEnv ? 'SMTP (set by the server)' : 'SMTP', problem: c.smtp.host ? null : 'Fill in the SMTP server below first.', fix: '#smtp_host' });
	// Each way that isn't ready links to where it is set up, not a path in words.
	for (const { plugin, settings } of await enabledPlugins(s)) if (plugin.email) out.push({
		value: `plugin:${plugin.id}`, label: plugin.email.label, problem: safeReady(plugin.email, settings),
		fix: `/admin/settings/plugins/${plugin.id}`, cameBack: plugin.email.cameBack?.(settings) ?? null
	});
	return out;
}
/** Whether email can be sent now: a way is chosen and it is ready. */
export async function emailReady(s?: Store): Promise<boolean> {
	const via = (await emailConfig(s)).via;
	if (via === 'off') return false;
	const w = (await emailWays(s)).find((x) => x.value === via);
	return !!w && !w.problem;
}
function safeReady(p: { ready(s: Record<string, unknown>): string | null }, settings: Record<string, unknown>) {
	try {
		return p.ready(settings);
	} catch {
		return 'Its settings can’t be read.';
	}
}

/**
 * Save Settings → Email. The password is kept unless a new one is typed or Remove is ticked.
 * @param f The posted form.
 * @returns An error for each box that is wrong. Nothing is saved then.
 */
export async function saveEmailSettings(f: FormData, s?: Store): Promise<{ ok: true } | { ok: false; errors: Record<string, string> }> {
	const errors: Record<string, string> = {};
	// No "Send with" in the post is a form that lost its choice, never a choice to turn email off.
	const via = String(f.get('via') ?? '');
	const ways = await emailWays(s);
	if (!via) errors.via = 'Choose how to send email (Off is one of the choices).';
	else if (!ways.some((w) => w.value === via)) errors.via = 'Choose one of the ways listed.';
	const from = String(f.get('from') ?? '').trim();
	const replyTo = String(f.get('reply_to') ?? '').trim();
	if (from
		&& !/^[^<>]*<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>$/.test(from)
		&& !emailLooksOk(from)) errors.from = 'Write an address, like gear@example.org, or a name and an address, like Media Center <gear@example.org>.';
	if (via && via !== 'off' && !from && !process.env.EMAIL_FROM) errors.from = 'Email needs a From address.';
	if (replyTo && !emailLooksOk(replyTo)) errors.reply_to = 'That isn’t an email address.';
	const env = !!process.env.SMTP_HOST;
	const host = String(f.get('smtp_host') ?? '').trim();
	const portText = String(f.get('smtp_port') ?? '').trim();
	const port = portText ? Number(portText) : 587;
	if (!env) {
		if (host && !/^[a-z0-9.-]+$/i.test(host)) errors.smtp_host = 'Write the server’s name, like smtp.example.org.';
		if (!Number.isInteger(port) || port < 1 || port > 65535) errors.smtp_port = 'A port is a whole number, like 587.';
	}
	const pass = String(f.get('smtp_pass') ?? '');
	if (!env && pass && secretsProblem()) errors.smtp_pass = secretsProblem()!;
	if (Object.keys(errors).length) return { ok: false, errors };
	await setSetting('email_via', via, s);
	await setSetting('email_from', from, s);
	await setSetting('email_reply_to', replyTo, s);
	// Its switch is on Automatic emails now; a form that still says it is heard.
	if (f.has('booking_notice')) await setSetting('email_booking_notice', f.get('booking_notice') === 'yes' ? '1' : '0', s);
	if (!env) {
		await setSetting('smtp_host', host, s);
		await setSetting('smtp_port', String(port), s);
		await setSetting('smtp_user', String(f.get('smtp_user') ?? '').trim().slice(0, 200), s);
		await setSetting('smtp_security', security(f.get('smtp_security'), port), s);
		if (f.get('smtp_pass_clear') === 'yes') await setSetting('smtp_pass', '', s);
		else if (pass) await setSetting('smtp_pass', seal(pass), s);
	}
	return { ok: true };
}

/** How the program's emails look: its color, and its logo when a mail program can fetch it from this server. */
export interface EmailLook { accent: string; logo?: { url: string; alt: string } }

/**
 * The program's layout around an email's words: its logo or name on top, paragraphs, links made clickable. A link that
 * stands alone is a button, with its address in small letters under it, so nobody presses blind and a printout works.
 * @param program Its name, said even where the logo doesn't load.
 * @param text The email in plain words, which goes with it unchanged for readers without pictures.
 * @param look The program's color and logo.
 * @returns A whole HTML page.
 */
export function emailHtml(program: string, text: string, look?: EmailLook): string {
	const accent = look && /^#[0-9a-f]{6}$/i.test(look.accent) ? look.accent : '#1f5fd6';
	const paras = text
		.trim()
		.split(/\n{2,}/)
		.map((p) =>
			(/^https?:\/\/[^\s<>"]+$/.test(p.trim())
				? `<p><a class="go" href="${esc(p.trim())}">Open the page</a></p><p class="small">${esc(p.trim())}</p>`
				: `<p>${esc(p).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`))
		.join('');
	const top = look?.logo ? `<p class="from"><img src="${esc(look.logo.url)}" alt="${esc(look.logo.alt || program)}" height="40"></p>` : `<p class="from">${esc(program)}</p>`;
	// A style block, not attributes: email clients read it, and no page of the app ever writes a style attribute.
	const css = `body{margin:0;padding:24px;background:#f4f5f7;font:16px/1.5 system-ui,sans-serif;color:#111}.box{max-width:560px;margin:0 auto;background:#fff;border-top:4px solid ${accent};border-radius:10px;padding:24px}p{margin:0 0 16px}.from{font-weight:700}.from img{height:40px;width:auto;max-width:240px}.go{display:inline-block;padding:12px 20px;border-radius:6px;background:${accent};color:${onColor(accent)};font-weight:700;text-decoration:none}.small{font-size:13px;color:#5b6270;overflow-wrap:anywhere}`;
	return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style></head><body><div class="box">${top}${paras}</div></body></html>`;
}
/** The look of this program's emails now. The logo needs an https address of our own: a mail program fetches it from there. */
async function lookNow(s?: Store): Promise<EmailLook> {
	const p = await readSettings(s), origin = (process.env.ORIGIN ?? '').replace(/\/+$/, '');
	return { accent: p.accent, ...(p.hasLogo && origin.startsWith('https://') ? { logo: { url: `${origin}/logo?v=${encodeURIComponent(p.look)}`, alt: p.logoAlt } } : {}) };
}


/** Sends one email through the mail server. A failure comes back in words and is never thrown. */
async function viaSmtp(cfg: SmtpConfig, msg: OutgoingEmail): Promise<EmailResult> {
	// The library says "timeout" the same way before and after the message was handed over. Its log says when the whole
	// message had gone out: a line dropped after that may have been taken by the server, so it isn't tried again.
	let handedOver = false;
	const nothing = () => {};
	const t = nodemailer.createTransport({
		logger: {
			level: nothing, trace: nothing, debug: nothing, warn: nothing, error: nothing, fatal: nothing,
			info: (e: unknown) => { if ((e as { tnx?: string } | null)?.tnx === 'message') handedOver = true; }
		},
		host: cfg.host,
		port: cfg.port,
		secure: cfg.security === 'tls',
		requireTLS: cfg.security === 'starttls',
		ignoreTLS: cfg.security === 'none',
		auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
		connectionTimeout: 10_000,
		greetingTimeout: 10_000,
		socketTimeout: 20_000
	});
	try {
		// The recipient goes in as one address, never as text to be read as a list.
		const r = await t.sendMail({
			from: msg.from, to: { name: '', address: msg.to }, replyTo: msg.replyTo || undefined, subject: msg.subject, text: msg.text,
			html: msg.html,
			attachments: msg.attachments?.map((a) => ({ filename: a.filename, contentType: a.type, content: Buffer.from(a.content) }))
		});
		return { ok: true, id: String(r.messageId ?? '') };
	} catch (e) {
		return { ok: false, error: smtpWords(e), ...smtpAgain(e, handedOver) };
	} finally {
		t.close();
	}
}

/**
 * Whether an SMTP failure is worth another try. Pure.
 * @param e What the mail library threw.
 * @param handedOver The whole message had gone out before it failed.
 * @returns `later`: nothing went out and it may work later (no answer, a "try again" from the server, a sign-in it
 * refused: somebody will put that right). `unsure`: it may have been taken. Neither: the server said no to this email.
 */
export function smtpAgain(e: unknown, handedOver: boolean): { later?: true; unsure?: true } {
	const err = e as { code?: string; responseCode?: number };
	const said = Number(err.responseCode ?? 0);
	if (err.code === 'EAUTH' || said === 535 || said === 530) return { later: true };
	if (said >= 400 && said < 500) return { later: true };
	if (said >= 500) return {};
	if (handedOver) return { unsure: true };
	return ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EDNS', 'ETIMEDOUT', 'ECONNECTION', 'ECONNRESET', 'ESOCKET', 'ETLS', 'EPROTOCOL', 'EHOSTUNREACH', 'ENETUNREACH'].includes(err.code ?? '')
		? { later: true }
		: {};
}

/** What a plugin that sends mail threw: no connection at all is worth another try, a reply that never came is not sure. */
export function threwAgain(e: unknown): { later?: true; unsure?: true } {
	const err = e as { name?: string; code?: string; cause?: { code?: string } };
	const code = err?.cause?.code ?? err?.code ?? '';
	if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) return { later: true };
	return err?.name === 'TimeoutError' || err?.name === 'AbortError' || code ? { unsure: true } : {};
}

/** An SMTP failure in words a person can act on. Never the password. */
export function smtpWords(e: unknown): string {
	const err = e as { code?: string; responseCode?: number; message?: string };
	if (err.code === 'EAUTH' || err.responseCode === 535) return 'The SMTP server refused the user name or password.';
	const m = err.message ?? '';
	if (err.code === 'ECONNREFUSED' || /ECONNREFUSED/.test(m)) return 'Nothing answered at that SMTP server and port.';
	if (err.code === 'ENOTFOUND' || err.code === 'EDNS' || /ENOTFOUND|EAI_AGAIN/.test(m)) return 'That SMTP server name can’t be found.';
	if (err.code === 'ETIMEDOUT'
		|| err.code === 'ECONNECTION'
		|| err.code === 'ESOCKET') return 'The SMTP server didn’t answer in time, or the security setting doesn’t match its port (587 is usually STARTTLS, 465 TLS).';
	if (err.responseCode && err.responseCode >= 500) return `The SMTP server refused the message (${err.responseCode}).`;
	return `Sending failed${err.code ? ` (${err.code})` : ''}.`;
}

/** One email to send. `kind` says what it is about, for the list of recent mail. */
export interface SendInput {
	to: string; subject: string; text: string; kind: string; bookingId?: number | null; attachments?: EmailAttachment[];
	/** Worth sending until then (three days when not said): after it a waiting email is given up. */
	until?: Date;
	/** It holds a link that signs somebody in: its words are kept encrypted while it waits, and never sent again by hand. */
	secret?: boolean;
	/** One try, now: a test. */
	once?: boolean;
}

const ATTACH_TYPES: readonly string[] = ['application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
/** The most attachments on one email. */
export const ATTACH_MAX = 3;
/** The most bytes in all attachments of one email. */
export const ATTACH_BYTES = 5 * 1024 * 1024;
/** The attachments a send may carry: known types, a safe file name, at most 3 and 5 MB together; null when too many or too big. */
export function cleanAttachments(list: EmailAttachment[] | undefined): EmailAttachment[] | null {
	const out = (list ?? []).filter((a) => a && a.content instanceof Uint8Array && ATTACH_TYPES.includes(a.type));
	if (out.length > ATTACH_MAX || out.reduce((n, a) => n + a.content.byteLength, 0) > ATTACH_BYTES) return null;
	return out.map((a) => ({ type: a.type, content: a.content, filename: String(a.filename).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80) || 'attachment' }));
}

/**
 * Hand one email to the way out Settings → Email says, once. Logs nothing and never throws.
 * @param input What to send.
 * @returns How it went, and by which way (`via`). `off` when email is off.
 */
export async function deliver(input: SendInput, s?: Store): Promise<{ via: string; off?: true; r: EmailResult }> {
	const c = await emailConfig(s);
	if (c.via === 'off') return { via: 'off', off: true, r: { ok: false, error: 'Email is off. Choose how to send it under Settings → Email.' } };
	const no = (error: string, more: { later?: true; unsure?: true } = {}) => ({ via: c.via, r: { ok: false as const, error, ...more } });
	if (!emailLooksOk(input.to)) return no('That isn’t an email address.');
	const attachments = cleanAttachments(input.attachments);
	if (!attachments) return no(`An email can carry at most ${ATTACH_MAX} files, 5 MB together.`);
	// How email is sent isn't finished, or stopped being: the email waits for whoever puts it right.
	if (!c.from) return no('There is no From address. Set it under Settings → Email.', { later: true });
	const program = (await readSettings(s)).name;
	const msg: OutgoingEmail = {
		to: input.to, from: c.from, replyTo: c.replyTo || undefined, subject: input.subject, text: input.text,
		html: emailHtml(program, input.text, await lookNow(s)), ...(attachments.length ? { attachments } : {})
	};
	const place = placeNow();
	if (place) { // a demo: the visitor reads it on /demo/emails, and it goes to nobody
		place.mail(msg);
		return { via: c.via, r: { ok: true, id: 'demo' } };
	}
	if (c.via === 'smtp') {
		const cfg = await smtpWithPass(s);
		return cfg ? { via: 'smtp', r: await viaSmtp(cfg, msg) } : no('No SMTP server is set.', { later: true });
	}
	const id = c.via.replace(/^plugin:/, '');
	const on = (await enabledPlugins(s)).find((p) => p.plugin.id === id && p.plugin.email);
	if (!on) return no('The plugin chosen to send email isn’t installed any more. Choose another way under Settings → Email.', { later: true });
	const not = safeReady(on.plugin.email!, on.settings);
	if (not) return no(not, { later: true });
	try {
		const { coreFor } = await import('./plugin-core.ts');
		return {
			via: c.via,
			r: await on.plugin.email!.send({ settings: on.settings, fetch: (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(15_000) }), db: pluginDb(s), core: coreFor(null, s) }, msg)
		};
	} catch (e) {
		console.error(`[email] ${id} failed:`, (e as Error).message);
		return no(`${on.plugin.email!.label} failed to send.`, threwAgain(e));
	}
}

/**
 * Send one email now, the way Settings → Email says. Never throws. One that can't go now because the way out is down
 * waits and is tried again by itself (`waiting`): the answer says so in words, and it isn't lost.
 * @param input Who to, the subject, the words, and up to three files (5 MB together).
 * @param by Whoever pressed the button: a plugin may send it from their own address (`sendAs`).
 * @returns Sent, or why not. The email log has both, unless email is off.
 */
export async function sendEmail(input: SendInput, s?: Store, by: number | null = null): Promise<EmailResult> {
	const files = by === null || input.once || input.secret || !emailLooksOk(input.to) ? null : cleanAttachments(input.attachments);
	const own = files && (await sentAs({ to: input.to, subject: input.subject, text: input.text, kind: input.kind, attachments: files }, by!, s));
	const { via, off, r } = own ? { via: `person:${own.plugin}`, off: false, r: own.r.ok ? own.r : { ...own.r, later: false } } : await deliver(input, s);
	if (off) return r;
	const waits = !r.ok && r.later && !input.once ? await keepForLater(input, via, r.error, s) : false;
	if (!waits) {
		const id = Number((await run(
			sql`INSERT INTO email_log (at, kind, to_email, subject, via, status, error, provider_id, booking_id)
			    VALUES (${nowIso()}, ${input.kind}, ${input.to}, ${input.subject.slice(0, 200)}, ${via}, ${r.ok ? 'sent' : r.unsure ? 'unsure' : 'failed'}, ${r.ok ? '' : r.error.slice(0, 300)}, ${r.ok ? (r.id ?? '').slice(0, 200) : ''}, ${input.bookingId ?? null})`,
			s
		)).lastInsertRowid);
		if (!r.ok && !input.once) await keepWords(id, input, s);
		return r;
	}
	return { ok: false, error: `${(r as { error: string }).error} It is waiting, and is sent by itself once it can be.`, waiting: true };
}

/**
 * The emails about one booking, or those a person got: about any booking of theirs, or sent to their address about none.
 * @param of The booking or the person, and how many at most.
 * @returns Newest first.
 */
export async function emailsAbout(of: { bookingId: number } | { borrowerId: number }, limit: number, s?: Store) {
	const where = 'bookingId' in of ? sql`l.booking_id = ${of.bookingId}`
		: sql`(l.booking_id IN (SELECT id FROM bookings WHERE borrower_id = ${of.borrowerId}) OR (l.booking_id IS NULL AND EXISTS (SELECT 1 FROM borrowers w WHERE w.id = ${of.borrowerId} AND w.email <> '' AND lower(w.email) = lower(l.to_email))))`;
	return all<{ id: number; at: string; kind: string; to_email: string; subject: string; status: string; came_back: string; error: string; tries: number; next_at: string | null }>(
		sql`SELECT l.id, l.at, l.kind, l.to_email, l.subject, l.status, l.came_back, l.error, l.tries, o.next_at FROM email_log l LEFT JOIN email_outbox o ON o.log_id = l.id WHERE ${where} ORDER BY l.id DESC LIMIT ${limit}`, s);
}

/** How many emails the log has. */
export const emailCount = async (s?: Store): Promise<number> => Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM email_log`, s))?.n ?? 0);

/** The last emails: the ones still waiting, then the rest, newest first. */
export async function recentEmail(limit = 20, s?: Store) {
	return all<{
		id: number; at: string; kind: string; to_email: string; subject: string; via: string; status: string; came_back: string; error: string; tries: number;
		next_at: string | null; again: number
	}>(
		sql`SELECT l.id, l.at, l.kind, l.to_email, l.subject, l.via, l.status, l.came_back, l.error, l.tries, o.next_at, CASE WHEN o.log_id IS NOT NULL AND o.secret = 0 AND l.status IN ('failed', 'unsure', 'stopped') THEN 1 ELSE 0 END AS again FROM email_log l LEFT JOIN email_outbox o ON o.log_id = l.id ORDER BY CASE WHEN l.status = 'waiting' THEN 0 ELSE 1 END, l.id DESC LIMIT ${limit}`,
		s
	);
}

/**
 * Tell a borrower their booking is made, when Settings → Email says to and they have an address.
 * @param bookingId The booking.
 */
export async function bookingMadeEmail(bookingId: number, s?: Store): Promise<void> {
	const { bookingValues } = await import('./booking-emails.ts');
	const b = await bookingValues(bookingId, s);
	if (!b) return;
	const { autoEmail } = await import('./auto-emails.ts');
	await autoEmail('core.booking_made', { to: b.email, once: String(bookingId), bookingId, kind: 'booking_made', values: b.values }, null, s);
}
