// Email that waits to be sent. Two ways in: `queueEmail` writes one inside the caller's own transaction, so "this was
// said" and the email are one thing and neither is lost without the other; and `sendEmail` keeps one here when the way
// out is down. The minute job (`email`) sends what is due, tries again with longer and longer waits, and gives up when
// the email is no longer worth sending. One that may have gone already is never sent again by itself.
//
// The words of an email are kept only here and only while they are needed: until it is sent, or two weeks after it was
// given up, so a person can send it again. email_log never has them.
import { sql } from 'kysely';
import { all, audit, get, immediate, onCommit, run, type Store } from './db.ts';
import { ATTACH_MAX, cleanAttachments, deliver, emailConfig, emailLooksOk, sendEmail, type SendInput } from './email.ts';
import { seal, secretsProblem, unseal } from './secrets.ts';
import type { CameBack, EmailAttachment, EmailLogRow } from '../plugin-api.ts';

/** Minutes to wait before each new try. After the last, every twelve hours until it is given up. */
export const WAITS_MIN = [1, 5, 15, 60, 180, 360];
/** How long an email is worth sending when nobody says. */
export const WORTH_MS = 72 * 3600_000;
/** How long the words of one that wasn't sent are kept. */
export const KEEP_MS = 14 * 86400_000;
/** The most sent in one run of the minute job. */
const PER_RUN = 60;
/** Taken this long ago and not settled: the program stopped in the middle of sending it. */
const LOST_MS = 10 * 60_000;

/** When to try next. Pure. @param tries How many times it was tried. */
export const nextTry = (tries: number, now: Date): Date => new Date(now.getTime() + (WAITS_MIN[Math.max(0, tries - 1)] ?? 720) * 60_000);

const filesText = (list: EmailAttachment[] | undefined) =>
	JSON.stringify((cleanAttachments(list) ?? []).map((a) => ({ filename: a.filename, type: a.type, b64: Buffer.from(a.content).toString('base64') })));
const filesOf = (raw: string): EmailAttachment[] =>
	(JSON.parse(raw) as Array<{ filename: string; type: EmailAttachment['type']; b64: string }>).map((a) =>
		({ filename: a.filename, type: a.type, content: new Uint8Array(Buffer.from(a.b64, 'base64')) }));

/** Puts the words away, encrypted when the server has a SECRET_KEY. False when they may not be kept: a sign-in link, and no key. */
async function put(logId: number, input: SendInput, nextAt: Date | null, now: Date, s?: Store): Promise<boolean> {
	if (input.secret && secretsProblem()) return false;
	const until = input.until ?? new Date(now.getTime() + WORTH_MS);
	await run(
		sql`INSERT INTO email_outbox (log_id, body, sealed, secret, files, next_at, until_at, created_at)
		    VALUES (${logId}, ${secretsProblem() ? input.text : seal(input.text)}, ${secretsProblem() ? 0 : 1}, ${input.secret ? 1 : 0}, ${filesText(input.attachments)}, ${nextAt?.toISOString() ?? null}, ${until.toISOString()}, ${now.toISOString()})`,
		s
	);
	return true;
}

/** Keeps the words of an email that wasn't sent, for "Send again". Never a sign-in link's. */
export async function keepWords(logId: number, input: SendInput, s?: Store): Promise<void> {
	if (!input.secret && emailLooksOk(input.to) && cleanAttachments(input.attachments)) await put(logId, input, null, new Date(), s);
}

/**
 * Keeps an email the way out couldn't take, to be tried again. The same email already waiting (the button was pressed
 * twice) is kept once.
 * @param input The email as it was to go.
 * @param via The way it was tried.
 * @param error Why it didn't go, in words.
 * @returns False when it can't be kept.
 */
export async function keepForLater(input: SendInput, via: string, error: string, s?: Store): Promise<boolean> {
	if (input.secret && secretsProblem()) return false;
	const now = new Date();
	return immediate(async () => {
		const like = input.secret
			? []
			: await all<{ body: string; sealed: number; files: string }>(
				sql`SELECT o.body, o.sealed, o.files FROM email_log l JOIN email_outbox o ON o.log_id = l.id WHERE l.status = 'waiting' AND l.to_email = ${input.to} AND l.kind = ${input.kind} AND l.subject = ${input.subject.slice(0, 200)} LIMIT 20`,
				s
			);
		if (like.some((x) => x.files === filesText(input.attachments) && (Number(x.sealed) ? unseal(x.body) : x.body) === input.text)) return true;
		const id = await line(input, via, error, 1, now, s);
		return put(id, input, nextTry(1, now), now, s);
	}, s);
}

const line = async (input: SendInput, via: string, error: string, tries: number, now: Date, s?: Store, status = 'waiting') =>
	Number((await run(
		sql`INSERT INTO email_log (at, kind, to_email, subject, via, status, error, booking_id, tries)
		    VALUES (${now.toISOString()}, ${input.kind}, ${input.to}, ${input.subject.slice(0, 200)}, ${via}, ${status}, ${error.slice(0, 300)}, ${input.bookingId ?? null}, ${tries})`,
		s
	)).lastInsertRowid);

/**
 * Writes an email to be sent in a moment. Called inside a transaction it is part of it: rolled back, it was never
 * written; committed, it is sent even if the program stops first. A sign-in link on a server with no SECRET_KEY is
 * never written down: it is sent once, right after the commit.
 * @param input What to send.
 * @returns Its line in the email log (0 when it has none yet), or why it can't be sent, which the email log says too.
 */
export async function queueEmail(input: SendInput, s?: Store): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
	const now = new Date();
	const error = !emailLooksOk(input.to) ? 'That isn’t an email address.' : cleanAttachments(input.attachments) ? null : `An email can carry at most ${ATTACH_MAX} files, 5 MB together.`;
	if (error) {
		await line(input, (await emailConfig(s)).via, error, 0, now, s, 'failed');
		return { ok: false, error };
	}
	if (input.secret && secretsProblem()) {
		await onCommit(async () => void (await sendEmail({ ...input, once: true }, s)));
		return { ok: true, id: 0 };
	}
	const id = await immediate(async () => {
		const id = await line(input, (await emailConfig(s)).via, '', 0, now, s);
		await put(id, input, now, now, s);
		return id;
	}, s);
	kick(s, now);
	return { ok: true, id };
}

/** Send what is waiting once this transaction commits, instead of at the next minute. Nobody waits for it. A computer whose clock was
 *  just put back a second still counts what was written `at` as due. */
function kick(s?: Store, at = new Date()) {
	// A test hands in its own store and sends by hand.
	if (s) return;
	void onCommit(async () => {
		setTimeout(() => void sendWaiting(undefined, new Date(Math.max(Date.now(), at.getTime()))).catch((e) => console.error('[email] waiting email:', (e as Error).message)), 50).unref?.();
	});
}

/**
 * The minute job: sends what is due.
 * @returns How many were sent.
 */
export async function sendWaiting(s?: Store, now = new Date()): Promise<number> {
	const iso = now.toISOString(), long = new Date(now.getTime() - LOST_MS).toISOString();
	const lost = await all<{ id: number }>(sql`SELECT log_id AS id FROM email_outbox WHERE taken_at IS NOT NULL AND taken_at < ${long}`, s);
	for (const l of lost) await settle(l.id, 'unsure', 'The program stopped while it was being sent, so it may have gone.', s);
	const old = await all<{ id: number }>(sql`SELECT log_id AS id FROM email_outbox WHERE next_at IS NOT NULL AND taken_at IS NULL AND until_at <= ${iso}`, s);
	for (const l of old) await settle(l.id, 'failed', null, s);
	await run(sql`DELETE FROM email_outbox WHERE next_at IS NULL AND taken_at IS NULL AND created_at < ${new Date(now.getTime() - KEEP_MS).toISOString()}`, s);
	if ((await emailConfig(s)).via === 'off') return 0;
	let sent = 0, downs = 0;
	for (let i = 0; i < PER_RUN && downs < 2; i++) {
		const row = await immediate(async () => {
			const r = await get<{ id: number; body: string; sealed: number; files: string; to_email: string; subject: string; kind: string; booking_id: number | null; tries: number }>(
				sql`SELECT o.log_id AS id, o.body, o.sealed, o.files, l.to_email, l.subject, l.kind, l.booking_id, l.tries FROM email_outbox o JOIN email_log l ON l.id = o.log_id
				    WHERE o.next_at <= ${iso} AND o.taken_at IS NULL ORDER BY o.next_at, o.log_id LIMIT 1`,
				s
			);
			if (r) await run(sql`UPDATE email_outbox SET taken_at = ${new Date().toISOString()} WHERE log_id = ${r.id}`, s);
			return r;
		}, s);
		if (!row) break;
		const text = Number(row.sealed) ? unseal(row.body) : row.body;
		if (text === null) {
			await settle(row.id, 'failed', 'Its words can’t be read any more: the server’s SECRET_KEY changed.', s);
			continue;
		}
		const { via, r } = await deliver({ to: row.to_email, subject: row.subject, text, kind: row.kind, bookingId: row.booking_id, attachments: filesOf(row.files) }, s);
		const tries = Number(row.tries) + 1;
		if (r.ok) {
			sent++;
			await immediate(async () => {
				await run(
					sql`UPDATE email_log SET status = 'sent', error = '', provider_id = ${(r.id ?? '').slice(0, 200)}, via = ${via}, tries = ${tries}, at = ${new Date().toISOString()} WHERE id = ${row.id}`,
					s
				);
				await run(sql`DELETE FROM email_outbox WHERE log_id = ${row.id}`, s);
			}, s);
		} else if (r.later) {
			// Two in a row that found nobody there: the way out is down, and the rest would only find the same.
			downs++;
			await run(sql`UPDATE email_log SET error = ${r.error.slice(0, 300)}, via = ${via}, tries = ${tries} WHERE id = ${row.id}`, s);
			await run(sql`UPDATE email_outbox SET taken_at = NULL, next_at = ${nextTry(tries, now).toISOString()} WHERE log_id = ${row.id}`, s);
			continue;
		} else await settle(row.id, r.unsure ? 'unsure' : 'failed', r.error, s, tries);
		downs = 0;
	}
	return sent;
}

/** An email that isn't tried any more. `error` null keeps the last reason. Its words stay for "Send again", but a sign-in link's go now. */
async function settle(id: number, status: 'failed' | 'unsure' | 'stopped', error: string | null, s?: Store, tries?: number) {
	await immediate(async () => {
		const why = error ?? `It couldn’t be sent in time, so it was given up. ${(await get<{ error: string }>(sql`SELECT error FROM email_log WHERE id = ${id}`, s))?.error ?? ''}`.trim();
		await run(sql`UPDATE email_log SET status = ${status}, error = ${why.slice(0, 300)}, tries = coalesce(${tries ?? null}, tries) WHERE id = ${id}`, s);
		await run(sql`UPDATE email_outbox SET next_at = NULL, taken_at = NULL WHERE log_id = ${id}`, s);
		await run(sql`DELETE FROM email_outbox WHERE log_id = ${id} AND secret = 1`, s);
	}, s);
}

/**
 * Sends one again that failed, may have gone, or was stopped.
 * @param id Its line in the email log.
 * @returns False when its words are gone: a sign-in link, or given up more than two weeks ago.
 */
export async function sendAgain(id: number, staffId: number | null, s?: Store, now = new Date()): Promise<boolean> {
	const ok = await immediate(async () => {
		const done = await run(
			sql`UPDATE email_outbox SET next_at = ${now.toISOString()}, until_at = ${new Date(now.getTime() + WORTH_MS).toISOString()}
			    WHERE log_id = ${id} AND next_at IS NULL AND taken_at IS NULL AND secret = 0 AND EXISTS (SELECT 1 FROM email_log l WHERE l.id = ${id} AND l.status IN ('failed', 'unsure', 'stopped'))`,
			s
		);
		if (!done.changes) return false;
		await run(sql`UPDATE email_log SET status = 'waiting' WHERE id = ${id}`, s);
		await audit('email_sent_again', 'email', id, {}, staffId, s);
		return true;
	}, s);
	if (ok) kick(s);
	return ok;
}

/**
 * Stops one that is waiting.
 * @param id Its line in the email log.
 * @returns False when it isn't waiting any more: it is being sent, or went.
 */
export async function dontSend(id: number, staffId: number | null, s?: Store): Promise<boolean> {
	return immediate(async () => {
		if (!(await get(sql`SELECT 1 AS x FROM email_outbox WHERE log_id = ${id} AND next_at IS NOT NULL AND taken_at IS NULL`, s))) return false;
		await settle(id, 'stopped', '', s);
		await audit('email_stopped', 'email', id, {}, staffId, s);
		return true;
	}, s);
}

/** How long after it was sent an email may still be found by who it went to and its subject. */
const FIND_MS = 5 * 86_400_000;

/**
 * An email that was sent came back: the address doesn't take it, or somebody marked it as spam. Found by the service's
 * own number for it; without one, the newest to that address with that subject in the last five days. Said once, on the
 * person's activity record when a borrower has that address.
 * @param e What the service said. `via` is the plugin that sends through it.
 * @returns False when no such email was sent from here, or it was said before.
 */
export async function emailCameBack(e: CameBack, now = new Date(), s?: Store): Promise<boolean> {
	const to = e.to.trim().toLowerCase(), via = `plugin:${e.via}`, kind = e.spam ? 'spam' : 'bounced';
	if (!to) return false;
	return immediate(async () => {
		type Row = { id: number; booking_id: number | null; came_back: string };
		const mine = sql`FROM email_log WHERE status = 'sent' AND via = ${via} AND lower(to_email) = ${to}`;
		const row = (e.id ? await get<Row>(sql`SELECT id, booking_id, came_back ${mine} AND provider_id = ${e.id.slice(0, 200)} ORDER BY id DESC LIMIT 1`, s) : undefined)
			?? (e.subject ? await get<Row>(
				sql`SELECT id, booking_id, came_back ${mine} AND subject = ${e.subject.slice(0, 200)} AND at >= ${new Date(now.getTime() - FIND_MS).toISOString()} ORDER BY id DESC LIMIT 1`, s
			) : undefined);
		// Spam said after a bounce is news; the same thing again isn't.
		if (!row || row.came_back === 'spam' || row.came_back === kind) return false;
		const why = (e.why ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
		await run(sql`UPDATE email_log SET came_back = ${kind}, error = ${why} WHERE id = ${row.id}`, s);
		const data = { email: Number(row.id), ...(row.booking_id ? { booking: Number(row.booking_id) } : {}), ...(e.spam ? { spam: true } : {}) };
		const people = await all<{ id: number }>(sql`SELECT id FROM borrowers WHERE lower(email) = ${to} ORDER BY id LIMIT 5`, s);
		for (const p of people) await audit('email_came_back', 'borrower', p.id, data, null, s);
		if (!people.length) await audit('email_came_back_other', 'email', row.id, data, null, s);
		return true;
	}, s);
}

/**
 * Whether the last email to this address came back.
 * @param email The address as it is kept now.
 * @returns When it was sent, and why it came back; null when the last one stayed, or none went.
 */
export async function comesBack(email: string, s?: Store): Promise<{ at: string; spam: boolean; why: string } | null> {
	if (!email) return null;
	const r = await get<{ at: string; came_back: string; error: string }>(
		sql`SELECT at, came_back, error FROM email_log WHERE status = 'sent' AND lower(to_email) = lower(${email}) ORDER BY id DESC LIMIT 1`, s
	);
	return r?.came_back ? { at: r.at, spam: r.came_back === 'spam', why: r.error } : null;
}

/** The email log, newest first: who and whether, never the words. */
export async function emailLog(o: { limit?: number; before?: number; status?: string; bookingId?: number } = {}, s?: Store): Promise<EmailLogRow[]> {
	const rows = await all<Omit<EmailLogRow, 'can_send_again'> & { again: number }>(
		sql`SELECT l.id, l.at, l.kind, l.to_email, l.subject, l.status, l.came_back, l.error, l.tries, o.next_at, l.booking_id, CASE WHEN o.log_id IS NOT NULL AND o.secret = 0 AND l.status IN ('failed', 'unsure', 'stopped') THEN 1 ELSE 0 END AS again
		    FROM email_log l LEFT JOIN email_outbox o ON o.log_id = l.id WHERE 1 = 1 ${o.before ? sql`AND l.id < ${o.before}` : sql``} ${o.status ? sql`AND l.status = ${o.status}` : sql``} ${o.bookingId ? sql`AND l.booking_id = ${o.bookingId}` : sql``} ORDER BY l.id DESC LIMIT ${Math.min(201, Math.max(1, o.limit ?? 50))}`,
		s
	);
	return rows.map(({ again, ...r }) => ({ ...r, can_send_again: !!Number(again) }));
}

/** How many wait, since when, and why the one tried last didn't go. */
export async function waitingEmail(s?: Store): Promise<{ n: number; tried: number; since: string | null; why: string }> {
	const r = (await get<{ n: number; tried: number; since: string | null }>(
		sql`SELECT count(*) AS n, coalesce(sum(CASE WHEN tries > 0 THEN 1 ELSE 0 END), 0) AS tried, min(at) AS since FROM email_log WHERE status = 'waiting'`,
		s
	))!;
	const why = Number(r.tried) ? (await get<{ error: string }>(sql`SELECT error FROM email_log WHERE status = 'waiting' AND tries > 0 ORDER BY id DESC LIMIT 1`, s))?.error ?? '' : '';
	return { n: Number(r.n), tried: Number(r.tried), since: r.since, why };
}
