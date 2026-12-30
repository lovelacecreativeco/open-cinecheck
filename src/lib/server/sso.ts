// Staff sign-in through a sign-in plugin (Google Workspace, Microsoft Entra). The core owns the parts that keep it
// safe whatever the plugin does: a random state, nonce and PKCE verifier sealed into a short-lived cookie for this
// browser, the return address, and the rule that only an existing staff account with the same email is signed in.
// Nobody gets an account by signing in. A mailbox connection runs the same steps for the administrator who started it.
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { at } from '../addresses.ts';
import { audit, get, type Store } from './db.ts';
import { enabledPlugins, ownMailConnected, pluginDb } from './plugins.ts';
import { coreFor } from './plugin-core.ts';
import { seal, secretsProblem, unseal } from './secrets.ts';
import { afterSignIn, createSession } from './auth.ts';
import { stepRules } from './second-step.ts';
import type { Plugin, SignInPurpose } from '../plugin-api.ts';

/** The cookie that ties a sign-in with another service to the browser that started it. It lasts ten minutes. */
export const SSO_COOKIE = 'cc_sso';
const TTL_MS = 10 * 60_000;
interface Pending { p: string; s: string; n: string; v: string; u: SignInPurpose; x: string; e: number; by: number | null }

const rand = () => randomBytes(32).toString('base64url');
/** Where to go after signing in: a path on this site only. No second slash or backslash after the first, and no space
 *  or control character (a browser drops a tab or newline, so "/\t/example.com" would become "//example.com"). */
export const safePath = (n: string | null | undefined, otherwise: string) => (n && /^\/(?![/\\])[^\s\x00-\x1f\x7f]{0,400}$/.test(n) ? n : otherwise);
/** Where staff go next, after signing in or a choice: Home unless a page was asked for. */
export const safeNext = (n: string | null | undefined) => at(safePath(n, '/'));

/**
 * The sign-in buttons to show: plugins switched on and ready.
 * @returns The plugin's id and the words for its button.
 */
export async function signInWays(s?: Store): Promise<Array<{ id: string; label: string }>> {
	if (secretsProblem()) return [];
	const out: Array<{ id: string; label: string }> = [];
	for (const { plugin, settings } of await enabledPlugins(s)) {
		if (!plugin.signIn) continue;
		let not: string | null = 'unreadable';
		try {
			not = plugin.signIn.ready(settings);
		} catch {
			/* left out */
		}
		if (!not) out.push({ id: plugin.id, label: plugin.signIn.label });
	}
	return out;
}

/** The plugin somebody can sign in with, when it is on and set up. */
async function provider(id: string, s?: Store): Promise<{ plugin: Plugin; settings: Record<string, unknown> } | null> {
	const on = (await enabledPlugins(s)).find((p) => p.plugin.id === id && p.plugin.signIn);
	if (!on) return null;
	try {
		return on.plugin.signIn!.ready(on.settings) ? null : on;
	} catch {
		return null;
	}
}

/**
 * The address the other service sends people back to. It has to be entered there exactly like this.
 * @param origin This server's own address.
 */
export const redirectUri = (origin: string, id: string) => `${origin}/signin/with/${id}/back`;

/** Where to send the browser, and the sealed cookie to set; null when the plugin isn't ready. */
export async function startSignIn(id: string, o: { origin: string; next: string; purpose: SignInPurpose; staffId: number | null }, s?: Store): Promise<{ url: string; cookie: string } | null> {
	const on = await provider(id, s);
	if (!on || secretsProblem()) return null;
	const pend: Pending = { p: id, s: rand(), n: rand(), v: rand(), u: o.purpose, x: safeNext(o.next), e: Date.now() + TTL_MS, by: o.staffId };
	const challenge = createHash('sha256').update(pend.v).digest('base64url');
	const url = on.plugin.signIn!.authorizeUrl(on.settings, { redirectUri: redirectUri(o.origin, id), state: pend.s, nonce: pend.n, challenge, purpose: o.purpose });
	// https, or a provider on this machine (a stand-in, a local identity server).
	if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url)) return null;
	return { url, cookie: seal(JSON.stringify(pend)) };
}

/** How such a sign-in ended: signed in, a mailbox connected, or refused and why. */
export type Finish =
	| { kind: 'signedIn'; token: string; expires: Date; next: string }
	| { kind: 'mailbox'; next: string; /** Somebody's own, not the program's. */ own?: boolean }
	| { kind: 'refused'; code: 'expired' | 'nouser' | 'failed' | 'off' | 'notyou'; detail?: string; /** Where somebody connecting their own mailbox came from: they are told there. */ back?: string };

/**
 * The provider sent the browser back. Checked against this browser's cookie before anything else.
 * @param id The plugin.
 * @param q What came back in the address, this browser's cookie, and who is signed in already.
 * @returns Signed in, a mailbox connected, or refused with a code that the sign-in page puts in words.
 */
export async function finishSignIn(
	id: string,
	q: { state: string; code: string; error: string; cookie: string | undefined; origin: string; staffId: number | null; staffRole: string | null; device?: string },
	s?: Store
): Promise<Finish> {
	let pend: Pending | null;
	try {
		const plain = unseal(q.cookie);
		pend = plain ? (JSON.parse(plain) as Pending) : null;
	} catch {
		pend = null;
	}
	if (!pend || pend.p !== id || pend.e < Date.now() || !q.state || q.state.length !== pend.s.length || q.state !== pend.s) return { kind: 'refused', code: 'expired' };
	if (q.error || !q.code) return {
		kind: 'refused', code: 'failed', ...(pend.u === 'own-mail' ? { back: pend.x } : {}),
		detail: q.error === 'access_denied' ? 'You said no on the provider’s page.' : undefined
	};
	if (pend.u === 'mailbox' && (q.staffId === null || q.staffId !== pend.by || q.staffRole !== 'admin')) return { kind: 'refused', code: 'notyou' };
	const own = pend.u === 'own-mail', back = own ? { back: pend.x } : {};
	if (own && (q.staffId === null || q.staffId !== pend.by)) return { kind: 'refused', code: 'notyou', ...back };
	const on = await provider(id, s);
	if (!on) return { kind: 'refused', code: 'off', ...back };
	let r;
	try {
		r = await on.plugin.signIn!.finish(
			{ settings: on.settings, fetch: (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(15_000) }), db: pluginDb(s), core: coreFor(q.staffId, s), staffId: q.staffId },
			{ code: q.code.slice(0, 4000), redirectUri: redirectUri(q.origin, id), nonce: pend.n, verifier: pend.v, purpose: pend.u }
		);
	} catch (e) {
		console.error(`[sso] ${id} failed:`, (e as Error).message);
		return { kind: 'refused', code: 'failed', ...back };
	}
	if (!r.ok) return { kind: 'refused', code: 'failed', detail: r.error, ...back };
	if (own) return r.refresh && (await ownMailConnected({ provider: id, address: r.email.trim().toLowerCase(), refresh: r.refresh }, q.staffId!, s))
		? { kind: 'mailbox', next: pend.x, own }
		: { kind: 'refused', code: 'off', ...back };
	if (pend.u === 'mailbox') return { kind: 'mailbox', next: pend.x };
	const email = r.email.trim().toLowerCase();
	const st = email ? await get<{ id: number }>(sql`SELECT id FROM staff WHERE lower(email) = ${email} AND removed_at IS NULL`, s) : undefined;
	if (!st) {
		await audit('signin_refused', 'plugin', null, { via: id, reason: 'no_account' }, null, s);
		return { kind: 'refused', code: 'nouser' };
	}
	// The provider may have asked for its own second step, but doesn't say so: whether that is enough is the program's choice.
	const { token, expires, waits } = await createSession(st.id, s, q.device, (await stepRules(s)).sso);
	if (!waits) await audit('signin', 'staff', st.id, { via: id }, st.id, s);
	return { kind: 'signedIn', token, expires, next: afterSignIn(waits, pend.x) };
}

/**
 * What the sign-in page says for each refusal. The address only carries the key, so a link can't put words on the
 * page.
 */
export const SSO_WORDS: Record<string, string> = {
	expired: 'That sign-in had expired or started in another browser. Try again.',
	nouser: 'No staff account uses that email. An administrator adds people under Settings → People who run the counter.',
	failed: 'The sign-in didn’t finish. Try again, or sign in with your password.',
	off: 'That way to sign in is switched off.',
	notyou: 'Only the administrator who started connecting the mailbox can finish it.'
};
