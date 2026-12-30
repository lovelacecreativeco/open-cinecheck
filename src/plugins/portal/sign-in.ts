// How a customer gets into their account: the emailed link or code, the session, and who it may show.
import { shutOut } from './access.ts';
import type { PluginDb, PublicContext } from '../../lib/plugin-api.ts';
import { isEmailAddress } from '../../lib/email-address.ts';
import { str } from '../kit.ts';
import { takeAsked } from './waiting.ts';
import {
	addressKey, isToken, linkState, LINK_MINUTES, networkKey, newToken, PER_ADDRESS_HOUR, PER_NETWORK_HOUR, plusDays, plusMinutes, scopeOf,
	SENT_WORDS, SESSION_DAYS, sessionLive, sha, underLimit, type Scope
} from './portal.ts';

export const ID = 'portal';
export const L = 'p_portal_links';
export const S = 'p_portal_sessions';
export const HO = 'p_portal_handoffs';
export const TR = 'p_portal_tries';
export const SEEN = 'p_portal_seen';
/** The emailed links' and files' address; the account and its sign-in page have short ones (`addresses`, below). */
export const BASE = `/pub/${ID}`;
export const ACCOUNT = '/account';
export const COOKIE = 'session';

// ---- Sessions. ----
export interface Me { sessionId: number; borrowerId: number }
/** The signed-in customer, from the portal's own cookie: a live session, or null. `as` is a customer already known by a
 *  session of another site (visitor.ts), which no cookie carries. */
export async function meOf(ctx: Pick<PublicContext, 'db' | 'cookies' | 'now'> & { as?: Me }): Promise<Me | null> {
	return ctx.as ?? sessionOf(ctx, ctx.cookies?.get(COOKIE), null);
}
/** Whose session a token is, while it lasts. A session belongs to where it was made: `sites` null for this portal's own
 *  pages, or the sites a website key is for. One never works as the other. */
export async function sessionOf(ctx: Pick<PublicContext, 'db' | 'now'>, t: unknown, sites: readonly string[] | null): Promise<Me | null> {
	if (!isToken(t)) return null;
	const row = await ctx.db.get<{
		id: number; borrower_id: number; revoked_at: string | null; expires_at: string; last_used_at: string; site: string | null
	}>(`SELECT id, borrower_id, revoked_at, expires_at, last_used_at, site FROM ${S} WHERE token_hash = ?`, sha(t));
	if (!sessionLive(row, ctx.now) || (sites ? !row!.site || !sites.includes(row!.site) : row!.site)) return null;
	// Last used, at most every five minutes (a page of reads isn't a write each time).
	if (row!.last_used_at < plusMinutes(ctx.now, -5).toISOString()) {
		await ctx.db.run(`UPDATE ${S} SET last_used_at = ? WHERE id = ?`, ctx.now.toISOString(), row!.id);
		await ctx.db.run(`UPDATE ${SEEN} SET last_at = ? WHERE borrower_id = ?`, ctx.now.toISOString(), row!.borrower_id);
	}
	return { sessionId: Number(row!.id), borrowerId: Number(row!.borrower_id) };
}
/** Sign somebody in: a new session's token, in the portal's cookie, or answered for the page of `site` to keep. */
async function startSession(ctx: Pick<PublicContext, 'db' | 'core' | 'now' | 'cookies'>, borrowerId: number, site: string | null = null): Promise<string> {
	const t = newToken();
	const now = ctx.now.toISOString();
	await ctx.db.run(
		`INSERT INTO ${S} (token_hash, borrower_id, created_at, last_used_at, expires_at, site) VALUES (?, ?, ?, ?, ?, ?)`, sha(t), borrowerId,
		now, now, plusDays(ctx.now, SESSION_DAYS).toISOString(), site
	);
	if (await ctx.db.get(`SELECT 1 AS x FROM ${SEEN} WHERE borrower_id = ?`, borrowerId)) await ctx.db.run(`UPDATE ${SEEN} SET last_at = ? WHERE borrower_id = ?`, now, borrowerId);
	else await ctx.db.run(`INSERT INTO ${SEEN} (borrower_id, first_at, last_at) VALUES (?, ?, ?)`, borrowerId, now, now);
	if (!site) ctx.cookies?.set(COOKIE, t, SESSION_DAYS);
	await ctx.core.audit('portal_signed_in', 'borrower', borrowerId, site ? { website: true } : {});
	return t;
}
/** End sessions: one (sign out) or all of a borrower's (sign out everywhere). The count ended. */
export async function endSessions(db: PluginDb, now: Date, borrowerId: number, onlyId?: number): Promise<number> {
	const r = onlyId
		? await db.run(`UPDATE ${S} SET revoked_at = ? WHERE id = ? AND borrower_id = ? AND revoked_at IS NULL`, now.toISOString(), onlyId, borrowerId)
		: await db.run(`UPDATE ${S} SET revoked_at = ? WHERE borrower_id = ? AND revoked_at IS NULL AND expires_at > ?`, now.toISOString(), borrowerId, now.toISOString());
	await db.run(`UPDATE ${HO} SET used_at = ? WHERE used_at IS NULL AND session_id IN (SELECT id FROM ${S} WHERE borrower_id = ? AND revoked_at IS NOT NULL)`, now.toISOString(), borrowerId);
	return Number(r.changes ?? 0);
}

/** Whose records this customer sees: with the CRM, their company's too. */
export async function scopeFor(ctx: Pick<PublicContext, 'core'>, me: number): Promise<Scope> {
	return scopeOf(me, await ctx.core.use<{ company: { id: number; name: string } | null; borrowerIds: number[]; invoiceIds: number[] }>('crm', 'companyScope', { borrowerId: me }));
}

// ---- Limits: per address (hashed) and per network, kept an hour. ----
export async function tries(db: PluginDb, k: string): Promise<string[]> {
	return (await db.all<{ at: string }>(`SELECT at FROM ${TR} WHERE k = ? ORDER BY at DESC LIMIT 50`, k)).map((r) => r.at);
}
export const tried = (db: PluginDb, k: string, now: Date) => db.run(`INSERT INTO ${TR} (k, at) VALUES (?, ?)`, k, now.toISOString());
/** A page of another site that a sign-in link leads to: its site, and the address for a code. */
export interface Elsewhere { site: string; at(code: string): string }
export async function sendLink(
	ctx: Pick<PublicContext, 'db' | 'core' | 'now' | 'program'>, borrowerId: number, to: string, purpose: 'signin' | 'email',
	newEmail: string | null, elsewhere: Elsewhere | null = null
): Promise<boolean> {
	const origin = ctx.core.origin();
	if (!origin) return false;
	const t = newToken();
	await ctx.db.run(
		`INSERT INTO ${L} (token_hash, borrower_id, purpose, new_email, created_at, expires_at, site) VALUES (?, ?, ?, ?, ?, ?, ?)`, sha(t),
		borrowerId, purpose, newEmail, ctx.now.toISOString(), plusMinutes(ctx.now, LINK_MINUTES).toISOString(), elsewhere?.site ?? null
	);
	const url = elsewhere?.at(t) ?? `${origin}${BASE}/link/${t}`;
	const r = await ctx.core.autoEmail(`${ID}.${purpose === 'signin' ? 'signin' : 'new_address'}`, {
		to, kind: purpose === 'signin'
			? 'portal_signin'
			: 'portal_email', secret: true, until: plusMinutes(ctx.now, LINK_MINUTES), about: { entity: 'borrower', id: borrowerId }, values: { link: url, minutes: String(LINK_MINUTES) }
	});
	return r.did === 'queued' || r.did === 'taken';
}

// ---- Public pages. ----
export const head = (ctx: PublicContext, title: string) => ({ title, brand: { name: ctx.program, href: ACCOUNT } });

function signinNote(q: URLSearchParams): string | null {
	if (q.get('out') === '1') return 'You are signed out.';
	if (q.get('ended') === '1') return 'You are signed out on every device.';
	if (q.get('again') === '1') return 'Please sign in again: your session has ended.';
	return null;
}
export async function loadSignin(ctx: PublicContext) {
	if (await meOf(ctx)) return { redirect: ACCOUNT };
	return {
		view: 'signin' as const, note: signinNote(ctx.url.searchParams), emailReady: await ctx.core.autoEmailReady(`${ID}.signin`),
		contact: await ctx.core.contactLines(), linkMinutes: LINK_MINUTES, head: head(ctx, 'Sign in')
	};
}
export async function askForLink(ctx: Pick<PublicContext, 'db' | 'core' | 'now' | 'program' | 'network'> & { form: FormData }, elsewhere: Elsewhere | null = null): Promise<Record<string, unknown>> {
	const email = str(ctx.form, 'email', 200).toLowerCase();
	if (str(ctx.form, 'website')) return { ok: true, sent: true, message: SENT_WORDS };
	if (!email) return { ok: false, message: 'Enter your email address.', errors: { email: 'Enter the email address you gave us when you booked.' }, values: { email } };
	if (email.length > 120 || !isEmailAddress(email)) return {
		ok: false, message: 'Check your email address.',
		errors: { email: 'That doesn’t look like an email address. It should look like name@example.com.' }, values: { email }
	};
	if (!(await ctx.core.autoEmailReady(`${ID}.signin`))) return {
		ok: false, message: 'We can’t send email right now, so signing in isn’t possible. Please get in touch with us instead.',
		values: { email }
	};
	const net = networkKey(ctx.network ?? 'unknown');
	if (!underLimit(await tries(ctx.db, net), ctx.now, PER_NETWORK_HOUR)) return {
		ok: false, code: 'too_many', message: 'Too many sign-in links were asked for from your network. Wait an hour, then try again.',
		values: { email }
	};
	await tried(ctx.db, net, ctx.now);
	const ak = addressKey(email);
	const okForAddress = underLimit(await tries(ctx.db, ak), ctx.now, PER_ADDRESS_HOUR);
	await tried(ctx.db, ak, ctx.now);
	// The same answer whatever happens next: the address may or may not be on file, or have had its links for the hour.
	if (okForAddress) {
		const b = await ctx.db.get<{ id: number; email: string }>(`SELECT id, email FROM borrowers WHERE lower(email) = ? ORDER BY id LIMIT 1`, email);
		// Not waited for: the time a mail server takes would say who is on file. A send that fails is in the email log.
		if (b && !(await shutOut(ctx.db, Number(b.id)))) void sendLink(ctx, Number(b.id), b.email, 'signin', null, elsewhere).catch((e) =>
			console.error(`[plugin ${ID}] a sign-in link wasn’t sent: ${(e as Error).name}`));
	}
	return { ok: true, sent: true, message: SENT_WORDS };
}

export async function loadLink(ctx: PublicContext) {
	const t = ctx.rest;
	const row = isToken(t)
		? await ctx.db.get<{ purpose: string; used_at: string | null; expires_at: string; new_email: string | null }>(
			`SELECT purpose, used_at, expires_at, new_email FROM ${L} WHERE token_hash = ? AND site IS NULL`, sha(t)
		)
		: undefined;
	const state = linkState(row, ctx.now);
	return { view: 'link' as const, state, purpose: row?.purpose ?? 'signin', token: state === 'ok' ? t : '', head: head(ctx, row?.purpose === 'email' ? 'Confirm your new email address' : 'Sign in') };
}
/** Pressing the link's button: the link is taken once, atomically, then the session is made (or the email changed). */
export async function useLink(ctx: PublicContext & { form: FormData }) {
	const t = str(ctx.form, 'token', 60);
	if (!isToken(t) || t !== ctx.rest) return { ok: false, message: 'This link doesn’t work. Ask for a new one.' };
	const now = ctx.now.toISOString();
	const row = await ctx.db.get<{ id: number; borrower_id: number; purpose: string; new_email: string | null }>(
		`SELECT id, borrower_id, purpose, new_email FROM ${L} WHERE token_hash = ? AND site IS NULL`, sha(t)
	);
	if (!row) return { ok: false, message: 'This link doesn’t work. Ask for a new one.' };
	const won = await ctx.db.run(`UPDATE ${L} SET used_at = ?, new_email = NULL WHERE id = ? AND used_at IS NULL AND expires_at > ?`, now, row.id, now);
	if (!won.changes) return { ok: false, message: 'This link has been used or has expired. Ask for a new one.' };
	const who = Number(row.borrower_id);
	if (row.purpose === 'email') {
		const old = await ctx.db.get<{ email: string }>(`SELECT email FROM borrowers WHERE id = ?`, who);
		const r = await ctx.core.updateBorrower(who, { email: row.new_email ?? '' });
		if (!r.ok) return { ok: false, message: r.field === 'email' ? 'That address is already on another customer’s record, so we can’t use it for yours. Please call us.' : r.message };
		await ctx.core.audit('portal_email_changed', 'borrower', who, {});
		await ctx.core.autoEmail(`${ID}.address_changed`, { to: old?.email ?? '', kind: 'portal_email_changed', about: { entity: 'borrower', id: who }, values: {} });
	}
	await startSession(ctx, who);
	return { ok: true, redirect: row.purpose === 'email' ? `${ACCOUNT}/details?email=changed` : (takeAsked(ctx) ?? ACCOUNT) };
}

/** A link that led to another site is taken once, for a session of that site's own. Null when it was used, is too old, or
 *  led to a site this caller isn't. */
export async function takeCode(
	ctx: Pick<PublicContext, 'db' | 'core' | 'now' | 'cookies'>, code: string, sites: readonly string[]
): Promise<{ token: string; expires: Date; borrowerId: number } | null> {
	const now = ctx.now.toISOString();
	const row = isToken(code)
		? await ctx.db.get<{ id: number; borrower_id: number; site: string | null }>(`SELECT id, borrower_id, site FROM ${L} WHERE token_hash = ? AND purpose = 'signin'`, sha(code))
		: undefined;
	if (!row?.site || !sites.includes(row.site)) return null;
	const won = await ctx.db.run(`UPDATE ${L} SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?`, now, row.id, now);
	if (!won.changes) return null;
	return { token: await startSession(ctx, Number(row.borrower_id), row.site), expires: plusDays(ctx.now, SESSION_DAYS), borrowerId: Number(row.borrower_id) };
}
