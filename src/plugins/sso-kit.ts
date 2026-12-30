// Shared by the sign-in plugins (Google Workspace, Microsoft Entra): OpenID Connect with the authorization code and
// PKCE. The ID token comes straight from the provider's token endpoint over TLS with the client secret, so (as
// OpenID Connect Core 3.1.3.7 allows) its claims are checked, not its signature: issuer, audience, expiry, nonce.
import { createHash } from 'node:crypto';
import type { PluginDb, CoreApi } from '../lib/plugin-api.ts';
import { perPlace } from '../lib/per-place.ts';

/** What an ID token says about the person and about itself. Anything may be missing, so all of it is checked. */
export interface Claims {
	iss?: string; aud?: string | string[]; azp?: string; exp?: number; iat?: number; nonce?: string; email?: string;
	email_verified?: boolean | string; name?: string; hd?: string; tid?: string; preferred_username?: string; upn?: string; idp?: string
}

/** The claims of a JWT (no signature check: see above), or null when it isn't one. */
export function claimsOf(jwt: string): Claims | null {
	const part = jwt.split('.')[1];
	if (!part || jwt.split('.').length !== 3) return null;
	try {
		const c = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
		return c && typeof c === 'object' ? (c as Claims) : null;
	} catch {
		return null;
	}
}

/** The problem with these claims, or null. */
export function claimsProblem(c: Claims | null, want: { issuer: string | ((iss: string) => boolean); clientId: string; nonce: string; now?: number }): string | null {
	if (!c) return 'The provider’s answer couldn’t be read.';
	const now = Math.floor((want.now ?? Date.now()) / 1000);
	const issOk = typeof want.issuer === 'string' ? c.iss === want.issuer : !!c.iss && want.issuer(c.iss);
	if (!issOk) return 'The answer didn’t come from the expected provider.';
	const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
	if (!aud.includes(want.clientId) || (aud.length > 1 && c.azp !== want.clientId)) return 'The answer was for another app.';
	if (typeof c.exp !== 'number' || c.exp < now - 60) return 'The sign-in took too long. Try again.';
	if (typeof c.iat === 'number' && c.iat > now + 300) return 'The provider’s clock is far off. Try again.';
	if (!want.nonce || c.nonce !== want.nonce) return 'The sign-in didn’t match this browser. Try again.';
	return null;
}

/** The provider’s sign-in page with these questions in its address. */
export const authUrl = (base: string, q: Record<string, string>) => `${base}?${new URLSearchParams(q).toString()}`;

/** POST a token request (form encoded); the JSON answer, or null. */
export async function tokenCall(fetcher: typeof fetch, url: string, body: Record<string, string>): Promise<Record<string, unknown> | null> {
	const r = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(body).toString() });
	const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
	return r.ok && j ? j : null;
}

const MB = (id: string) => `p_${id}_mailbox`;
/**
 * SQL for the one-row table of a plugin’s connected mailbox.
 * @param id The plugin’s id.
 */
export const mailboxTable = (id: string) =>
	`CREATE TABLE ${MB(id)} (id INTEGER PRIMARY KEY CHECK (id = 1), address TEXT NOT NULL, refresh TEXT NOT NULL, connected_at TEXT NOT NULL, connected_by INTEGER);`;

/** Keep a connected mailbox's offline token, sealed. One mailbox per plugin. */
export async function keepMailbox(db: PluginDb, core: CoreApi, id: string, address: string, refresh: string, staffId: number | null) {
	const sealed = core.seal(refresh);
	await db.run(`DELETE FROM ${MB(id)}`);
	await db.run(`INSERT INTO ${MB(id)} (id, address, refresh, connected_at, connected_by) VALUES (1, ?, ?, ?, ?)`, address, sealed, new Date().toISOString(), staffId);
	await core.audit('mailbox_connected', 'plugin', null, { plugin: id });
}
/** The connected mailbox with its token opened. Null when none is connected, or when the server’s key has changed. */
export async function mailbox(db: PluginDb, core: CoreApi, id: string): Promise<{ address: string; refresh: string; connected_at: string } | null> {
	const r = await db.get<{ address: string; refresh: string; connected_at: string }>(`SELECT address, refresh, connected_at FROM ${MB(id)} WHERE id = 1`);
	const plain = r ? core.unseal(r.refresh) : null;
	return r && plain ? { ...r, refresh: plain } : null;
}
/** Disconnects the mailbox. The audit log keeps who did it. */
export async function forgetMailbox(db: PluginDb, core: CoreApi, id: string) {
	await db.run(`DELETE FROM ${MB(id)}`);
	await core.audit('mailbox_disconnected', 'plugin', null, { plugin: id });
}

const cache = perPlace(() => new Map<string, { token: string; until: number }>());
const keyOf = (provider: string, refresh: string) => `${provider}:${createHash('sha256').update(refresh).digest('base64url').slice(0, 24)}`;
/** A short-lived key to a mailbox, with a new lasting one when the provider gave one (Microsoft does each time: keep it, the
 *  old one runs out). `refused`: the permission was taken back; without it the provider couldn't be asked just now. */
export type Access = { token: string; refresh?: string } | { token: null; refused: boolean };
/**
 * A short-lived access token from a mailbox's offline token (kept in memory only, until a minute before it runs out).
 * @param provider A short name, so two services' tokens are never mixed up.
 * @param body What the provider wants beside the grant: `refresh_token`, the client's id and secret, the scope.
 */
export async function access(fetcher: typeof fetch, provider: string, tokenUrl: string, body: Record<string, string> & { refresh_token: string }): Promise<Access> {
	const hit = cache.get(keyOf(provider, body.refresh_token));
	if (hit && hit.until > Date.now()) return { token: hit.token };
	let r: Response;
	try {
		r = await fetcher(tokenUrl, {
			method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
			body: new URLSearchParams({ grant_type: 'refresh_token', ...body }).toString()
		});
	} catch {
		return { token: null, refused: false };
	}
	const j = (await r.json().catch(() => null)) as Record<string, unknown> | null, t = r.ok && typeof j?.access_token === 'string' ? j.access_token : null;
	if (!t) return { token: null, refused: r.status === 400 || r.status === 401 };
	const fresh = typeof j!.refresh_token === 'string' && j!.refresh_token !== body.refresh_token ? j!.refresh_token : undefined;
	cache.set(keyOf(provider, fresh ?? body.refresh_token), { token: t, until: Date.now() + (Math.max(120, Number(j!.expires_in ?? 3600)) - 60) * 1000 });
	return { token: t, ...(fresh ? { refresh: fresh } : {}) };
}
/** Forgets a kept access token, after the provider refused it. */
export const dropAccess = (provider: string, refresh: string) => cache.delete(keyOf(provider, refresh));
/** The access token of the plugin's one connected mailbox (`keepMailbox`), or null. A new lasting token is kept at once. */
export async function mailboxToken(db: PluginDb, core: CoreApi, id: string, ask: Promise<Access>): Promise<string | null> {
	const a = await ask;
	if (a.token && a.refresh) await db.run(`UPDATE ${MB(id)} SET refresh = ? WHERE id = 1`, core.seal(a.refresh));
	return a.token;
}

/** A plain-text email body from HTML (tags out, entities in, at most 20,000 characters). */
export function plainText(html: string): string {
	return html
		.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
		.replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
		.replace(/<[^>]+>/g, '')
		.replace(/&nbsp;/g, ' ')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&amp;/g, '&')
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim()
		.slice(0, 20_000);
}
