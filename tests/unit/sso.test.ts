// Sign-in plugins: only an existing staff account with the same email is signed in; the provider's answer must
// match this browser's sealed state, PKCE verifier and nonce, the client, the issuer, Google's domain or
// Microsoft's tenant. Email features are off until ticked; a mailbox is connected only by the administrator who
// started, its token kept sealed, and then Gmail and Outlook send and read through local stand-ins.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { saveSettings, setEnabled, setPluginSource, pluginDb } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { finishSignIn, signInWays, startSignIn } from '../../src/lib/server/sso';
import { sendEmail, saveEmailSettings } from '../../src/lib/server/email';
import { google, mime } from '../../src/plugins/google/index';
import { microsoft } from '../../src/plugins/microsoft/index';
import { claimsProblem } from '../../src/plugins/sso-kit';
import { freshWhere } from '../fresh-db';

const TENANT = '11111111-2222-3333-4444-555555555555';
const MS_CLIENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const G_CLIENT = '123-abc.apps.googleusercontent.com';

let srv: Server;
let base = '';
/** What the next token call answers: the claims of its ID token, and more. */
let claims: Record<string, unknown> = {};
/** The claims served for this round (claims, with this round's nonce unless the test set one). */
let served: Record<string, unknown> = {};
let extra: Record<string, unknown> = {};
const challenges = new Map<string, string>();
const sent: Array<{ path: string; body: string }> = [];

const jwt = (c: Record<string, unknown>) => `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(c)).toString('base64url')}.sig`;

beforeAll(async () => {
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			const u = new URL(req.url!, 'http://x');
			const json = (code: number, o: unknown) => {
				res.writeHead(code, { 'content-type': 'application/json' });
				res.end(JSON.stringify(o));
			};
			if (u.pathname === '/google/token' || u.pathname === `/ms/${TENANT}/oauth2/v2.0/token`) {
				const p = new URLSearchParams(b);
				if (p.get('grant_type') === 'refresh_token') return p.get('refresh_token') === 'refresh-1' ? json(200, { access_token: 'access-1', expires_in: 3600 }) : json(400, {});
				// PKCE: the verifier must hash to the challenge sent with this code.
				const ch = challenges.get(p.get('code') ?? '');
				if (!ch || createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url') !== ch) return json(400, { error: 'invalid_grant' });
				return json(200, { access_token: 'a', id_token: jwt(served), ...extra });
			}
			if (req.headers.authorization !== 'Bearer access-1') return json(401, {});
			sent.push({ path: u.pathname, body: b });
			if (u.pathname === '/gmail/gmail/v1/users/me/messages') return json(200, { messages: [{ id: 'm1' }] });
			if (u.pathname === '/gmail/gmail/v1/users/me/messages/m1')
				return json(200, { id: 'm1', internalDate: String(Date.UTC(2026, 2, 3)), payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: 'Avery <avery@example.org>' }, { name: 'Subject', value: 'Two cameras Friday' }], parts: [{ mimeType: 'text/plain', body: { data: Buffer.from('Can I take two cameras Friday to Monday?').toString('base64url') } }] } });
			if (u.pathname === '/gmail/gmail/v1/users/me/messages/send') return json(200, { id: 'sent-1' });
			if (u.pathname === '/graph/v1.0/me/mailFolders/inbox/messages') return json(200, { value: [{ id: 'x1', subject: 'Lights', receivedDateTime: '2026-03-03T10:00:00Z', from: { emailAddress: { name: 'Sam', address: 'sam@example.org' } }, body: { contentType: 'html', content: '<p>Two <b>lights</b> &amp; stands</p>' } }] });
			if (u.pathname === '/graph/v1.0/me/sendMail') {
				res.writeHead(202);
				return res.end();
			}
			json(404, {});
		});
	});
	// Node closes an idle kept-alive connection after 5 s; under load fetch can reuse one just as it closes ("fetch failed").
	srv.keepAliveTimeout = 120_000;
	await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
	base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
	Object.assign(process.env, { GOOGLE_AUTH_URL: `${base}/google/auth`, GOOGLE_TOKEN_URL: `${base}/google/token`, GOOGLE_GMAIL_URL: `${base}/gmail`, MICROSOFT_LOGIN_URL: `${base}/ms`, MICROSOFT_GRAPH_URL: `${base}/graph` });
});
afterAll(() => {
	srv.close();
	for (const k of ['GOOGLE_AUTH_URL', 'GOOGLE_TOKEN_URL', 'GOOGLE_GMAIL_URL', 'MICROSOFT_LOGIN_URL', 'MICROSOFT_GRAPH_URL']) delete process.env[k];
});

let s: Store;
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};
beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-sso'));
	useStore(s);
	setPluginSource(() => [google, microsoft]);
	const at = new Date().toISOString();
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'admin@example.edu', 'x', 'admin', ${at})`, s);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Jo', 'Jo@Example.edu', 'x', 'staff', ${at})`, s);
	claims = {};
	extra = {};
	sent.length = 0;
});

const ORIGIN = 'https://cc.example';
const now = () => Math.floor(Date.now() / 1000);
async function setupGoogle(o: Record<string, string> = {}) {
	await setEnabled('google', true, 1, s);
	expect((await saveSettings('google', form({ client_id: G_CLIENT, client_secret: 'g-secret', domain: 'example.edu', ...o }), 1, s)).ok).toBe(true);
}
/** Start, then come back with a code the stand-in knows. Returns the result and the authorize address. */
async function round(id: string, purpose: 'signin' | 'mailbox' = 'signin', staffId: number | null = null, who = { staffId: null as number | null, role: null as string | null }, tweak: (st: string, cookie: string) => [string, string] = (a, b) => [a, b]) {
	const go = (await startSignIn(id, { origin: ORIGIN, next: '/bookings', purpose, staffId }, s))!;
	const u = new URL(go.url);
	const code = `code-${Math.random().toString(36).slice(2)}`;
	challenges.set(code, u.searchParams.get('code_challenge')!);
	const nonce = u.searchParams.get('nonce')!;
	served = { ...claims, nonce: 'nonce' in claims ? claims.nonce : nonce };
	const [state, cookie] = tweak(u.searchParams.get('state')!, go.cookie);
	const r = await finishSignIn(id, { state, code, error: '', cookie, origin: ORIGIN, staffId: who.staffId, staffRole: who.role }, s);
	return { r, url: u, nonce };
}
const gClaims = (o: Record<string, unknown> = {}) => ({ iss: 'https://accounts.google.com', aud: G_CLIENT, exp: now() + 300, iat: now(), email: 'jo@example.edu', email_verified: true, hd: 'example.edu', ...o });

describe('Google sign-in', () => {
	it('shows a button only when ready, signs in the staff account with that email, and asks for sign-in only', async () => {
		expect(await signInWays(s)).toEqual([]);
		await setEnabled('google', true, 1, s);
		expect(await signInWays(s)).toEqual([]);
		await setupGoogle();
		expect(await signInWays(s)).toEqual([{ id: 'google', label: 'Google' }]);
		claims = gClaims();
		const { r, url } = await round('google');
		expect(url.origin + url.pathname).toBe(`${base}/google/auth`);
		expect(url.searchParams.get('scope')).toBe('openid email profile');
		expect(url.searchParams.get('code_challenge_method')).toBe('S256');
		expect(url.searchParams.get('hd')).toBe('example.edu');
		expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/signin/with/google/back`);
		expect(r).toMatchObject({ kind: 'signedIn', next: '/admin/bookings' });
		const a = await get<{ staff_id: number; data: string }>(sql`SELECT staff_id, data FROM audit_log WHERE action = 'signin'`, s);
		expect(a).toEqual({ staff_id: 2, data: JSON.stringify({ via: 'google' }) });
		// The client secret is stored sealed.
		expect(JSON.stringify(await all(sql`SELECT settings FROM plugin_state`, s))).not.toContain('g-secret');
	});

	it('refuses: another browser’s state, a stale or forged cookie, the wrong nonce, client, issuer or domain, an unverified email', async () => {
		await setupGoogle();
		claims = gClaims();
		expect((await round('google', 'signin', null, undefined, (st, c) => [st.slice(0, -2) + 'xx', c])).r).toMatchObject({ kind: 'refused', code: 'expired' });
		expect((await round('google', 'signin', null, undefined, (st) => [st, 'not-sealed'])).r).toMatchObject({ kind: 'refused', code: 'expired' });
		// A cookie started for Microsoft can't finish Google.
		const bad = [
			{ nonce: 'other-nonce' },
			{ aud: 'someone-else.apps.googleusercontent.com' },
			{ iss: 'https://evil.example' },
			{ hd: 'other.edu', email: 'jo@other.edu' },
			{ email_verified: false },
			{ exp: now() - 3600 }
		];
		for (const b of bad) {
			claims = gClaims(b);
			expect((await round('google')).r).toMatchObject({ kind: 'refused', code: 'failed' });
		}
		expect(await get(sql`SELECT 1 AS x FROM audit_log WHERE action = 'signin'`, s)).toBeUndefined();
	});

	it('a PKCE verifier that doesn’t match is refused by the provider, so nothing signs in', async () => {
		await setupGoogle();
		claims = gClaims();
		const go = (await startSignIn('google', { origin: ORIGIN, next: '/', purpose: 'signin', staffId: null }, s))!;
		const u = new URL(go.url);
		challenges.set('c1', 'not-the-challenge');
		served = { ...claims, nonce: u.searchParams.get('nonce') };
		expect(await finishSignIn('google', { state: u.searchParams.get('state')!, code: 'c1', error: '', cookie: go.cookie, origin: ORIGIN, staffId: null, staffRole: null }, s)).toMatchObject({ kind: 'refused', code: 'failed' });
	});

	it('nobody gets an account by signing in; the refusal is audited without the address', async () => {
		await setupGoogle();
		claims = gClaims({ email: 'stranger@example.edu' });
		expect((await round('google')).r).toMatchObject({ kind: 'refused', code: 'nouser' });
		expect((await all(sql`SELECT id FROM staff`, s)).length).toBe(2);
		const a = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'signin_refused'`, s);
		expect(a).toHaveLength(1);
		expect(a[0].data).not.toContain('stranger');
		// A removed staff member can't sign in this way either.
		await run(sql`UPDATE staff SET removed_at = ${new Date().toISOString()} WHERE id = 2`, s);
		claims = gClaims();
		expect((await round('google')).r).toMatchObject({ kind: 'refused', code: 'nouser' });
	});

	it('email features: off asks for nothing more; on, only the administrator who started connects, then Gmail sends and reads', async () => {
		await setupGoogle();
		claims = gClaims({ email: 'admin@example.edu' });
		extra = { refresh_token: 'refresh-1', scope: 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send' };
		// Off: the mailbox purpose asks only for sign-in and is refused.
		const off = await round('google', 'mailbox', 1, { staffId: 1, role: 'admin' });
		expect(off.url.searchParams.get('scope')).toBe('openid email profile');
		expect(off.r).toMatchObject({ kind: 'refused', code: 'failed' });
		await setupGoogle({ mail: 'yes' });
		// Someone else's browser, or a staff member, can't finish it.
		expect((await round('google', 'mailbox', 1, { staffId: 2, role: 'staff' })).r).toMatchObject({ kind: 'refused', code: 'notyou' });
		expect((await round('google', 'mailbox', 1, { staffId: null, role: null })).r).toMatchObject({ kind: 'refused', code: 'notyou' });
		const ok = await round('google', 'mailbox', 1, { staffId: 1, role: 'admin' });
		expect(ok.url.searchParams.get('scope')).toContain('gmail.send');
		expect(ok.url.searchParams.get('access_type')).toBe('offline');
		expect(ok.r).toMatchObject({ kind: 'mailbox' });
		expect(JSON.stringify(await all(sql`SELECT * FROM p_google_mailbox`, s))).not.toContain('refresh-1');
		const core = coreFor(1, s);
		expect(await core.inboxes()).toEqual([{ id: 'google', label: 'Gmail inbox' }]);
		const read = await core.readInbox('google', 5);
		expect(read).toEqual({ ok: true, messages: [{ id: 'm1', from: 'Avery <avery@example.org>', subject: 'Two cameras Friday', at: '2026-03-03T00:00:00.000Z', text: 'Can I take two cameras Friday to Monday?' }] });
		// Send through it.
		expect((await saveEmailSettings(form({ via: 'plugin:google', from: 'Media Center <x@example.edu>' }), s)).ok).toBe(true);
		const r = await sendEmail({ to: 'avery@example.org', subject: 'Ready — pick up', text: 'Hi', kind: 'test' }, s);
		expect(r).toMatchObject({ ok: true });
		const raw = Buffer.from(JSON.parse(sent.find((x) => x.path.endsWith('/send'))!.body).raw, 'base64url').toString('utf8');
		expect(raw).toContain('From: "Media Center" <admin@example.edu>');
		expect(raw).toContain('Subject: =?UTF-8?B?');
		// Disconnect: reading stops.
		await google.pages![''].actions!.disconnect({ db: pluginDb(s), core, settings: {}, url: new URL('http://x/'), staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), form: new FormData() } as never);
		expect(await core.inboxes()).toEqual([]);
	});

	it('MIME headers can’t be split by a subject with line breaks', () => {
		const m = mime({ from: 'a@x.org', to: 'b@x.org\r\nBcc: evil@x.org', subject: 'Hi\r\nBcc: evil@x.org', text: 't', html: 'h' });
		expect(m).not.toMatch(/\r\nBcc:/);
	});

	it('a Gmail message carries an attachment as its own part, after the text and HTML', () => {
		const pdf = new Uint8Array(Buffer.from('%PDF-1.7 x'));
		const m = mime({ from: 'a@x.org', to: 'b@x.org', subject: 'Invoice', text: 't', html: 'h', attachments: [{ filename: 'INV-1.pdf', type: 'application/pdf', content: pdf }] });
		expect(m).toMatch(/Content-Type: multipart\/mixed; boundary="(\w+)m"/);
		expect(m).toContain('Content-Disposition: attachment; filename="INV-1.pdf"');
		expect(m).toContain(Buffer.from(pdf).toString('base64'));
		expect(m.indexOf('multipart/alternative')).toBeLessThan(m.indexOf('INV-1.pdf'));
		expect(mime({ from: 'a@x.org', to: 'b@x.org', subject: 's', text: 't', html: 'h' })).not.toContain('multipart/mixed');
	});
});

describe('Microsoft sign-in', () => {
	const msClaims = (o: Record<string, unknown> = {}) => ({ iss: `https://login.microsoftonline.com/${TENANT}/v2.0`, aud: MS_CLIENT, exp: now() + 300, iat: now(), tid: TENANT, preferred_username: 'jo@example.edu', ...o });
	async function setup(o: Record<string, string> = {}) {
		await setEnabled('microsoft', true, 1, s);
		expect((await saveSettings('microsoft', form({ tenant: TENANT, client_id: MS_CLIENT, client_secret: 'm-secret', ...o }), 1, s)).ok).toBe(true);
	}

	it('one tenant only; then Outlook sends and reads with email features on', async () => {
		await setEnabled('microsoft', true, 1, s);
		// An ID that can never work is refused when saved, with where to copy the real one.
		expect(await saveSettings('microsoft', form({ tenant: 'common', client_id: MS_CLIENT, client_secret: 'm' }), 1, s)).toMatchObject({ ok: false, message: expect.stringContaining('Directory (tenant) ID: copy') });
		expect(await saveSettings('microsoft', form({ tenant: TENANT, client_id: 'ms-client-id', client_secret: 'm' }), 1, s)).toMatchObject({ ok: false, message: expect.stringContaining('Overview page') });
		expect(await signInWays(s)).toEqual([]);
		await setup();
		claims = msClaims();
		expect((await round('microsoft')).r).toMatchObject({ kind: 'signedIn' });
		// An `email` claim set to someone else's address signs nobody in as them: only the sign-in name counts.
		claims = msClaims({ preferred_username: 'someone@example.edu', email: 'jo@example.edu' });
		expect((await round('microsoft')).r).toMatchObject({ kind: 'refused' });
		claims = msClaims({ tid: '99999999-2222-3333-4444-555555555555' });
		expect((await round('microsoft')).r).toMatchObject({ kind: 'refused', code: 'failed' });
		claims = msClaims({ iss: 'https://login.microsoftonline.com/99999999-2222-3333-4444-555555555555/v2.0' });
		expect((await round('microsoft')).r).toMatchObject({ kind: 'refused', code: 'failed' });

		await setup({ mail: 'yes' });
		claims = msClaims({ preferred_username: 'admin@example.edu' });
		extra = { refresh_token: 'refresh-1', scope: 'openid https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send' };
		expect((await round('microsoft', 'mailbox', 1, { staffId: 1, role: 'admin' })).r).toMatchObject({ kind: 'mailbox' });
		const read = await coreFor(1, s).readInbox('microsoft', 3);
		expect(read).toEqual({ ok: true, messages: [{ id: 'x1', from: 'Sam <sam@example.org>', subject: 'Lights', at: '2026-03-03T10:00:00Z', text: 'Two lights & stands' }] });
		expect((await saveEmailSettings(form({ via: 'plugin:microsoft', from: 'x@example.edu' }), s)).ok).toBe(true);
		expect(await sendEmail({ to: 'sam@example.org', subject: 'Hi', text: 'Hi', kind: 'test' }, s)).toMatchObject({ ok: true });
		expect(JSON.parse(sent.find((x) => x.path.endsWith('/sendMail'))!.body).message.toRecipients).toEqual([{ emailAddress: { address: 'sam@example.org' } }]);
	});
});

describe('claim checks', () => {
	it('an answer with two audiences must name this app as the party it was given to', () => {
		const base = { iss: 'i', aud: ['me', 'other'], exp: Math.floor(Date.now() / 1000) + 60, nonce: 'n' };
		expect(claimsProblem({ ...base, azp: 'other' }, { issuer: 'i', clientId: 'me', nonce: 'n' })).toMatch(/another app/);
		expect(claimsProblem({ ...base, azp: 'me' }, { issuer: 'i', clientId: 'me', nonce: 'n' })).toBeNull();
		expect(claimsProblem({ ...base, aud: 'me' }, { issuer: 'i', clientId: 'me', nonce: '' })).toMatch(/browser/);
	});
});
