// Sign in with Google Workspace, with the administrator's own OAuth client (Google Cloud console). Only staff
// accounts that already exist with the same email are signed in, and with a Workspace domain set only that
// domain's accounts. With "Email features" ticked, an administrator can also connect one Gmail mailbox: the
// program then sends its email through it (Settings → Email) and the AI helper can read its inbox. Off by default:
// sign-in alone asks Google for nothing but the email address.
import { serviceAgain } from '../../lib/auto-emails.ts';
import type { Block, CoreApi, InboxMessage, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { notice } from '../kit.ts';
import { access, authUrl, claimsOf, claimsProblem, dropAccess, forgetMailbox, keepMailbox, mailbox, mailboxTable, mailboxToken, plainText, tokenCall } from '../sso-kit.ts';

const AUTH = () => (process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth');
const TOKEN = () => (process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token');
const GMAIL = () => (process.env.GOOGLE_GMAIL_URL || 'https://gmail.googleapis.com').replace(/\/+$/, '');
const MAIL_SCOPES = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

const domainOf = (s: Record<string, unknown>) => String(s.domain ?? '').trim().toLowerCase().replace(/^@/, '');
const ready = (s: Record<string, unknown>) =>
	/^[\w.-]+\.apps\.googleusercontent\.com$/.test(String(s.client_id ?? '').trim()) && String(s.client_secret ?? '')
		? null
		: 'Add the OAuth client ID and secret under Settings → Plugins → Google Workspace sign-in.';

const asked = (settings: Record<string, unknown>, refresh: string, f: typeof fetch) =>
	access(f, 'google', TOKEN(), { refresh_token: refresh, client_id: String(settings.client_id).trim(), client_secret: String(settings.client_secret) });
const gmailToken = (
	c: { settings: Record<string, unknown>; fetch: typeof fetch; db: PluginDb; core: CoreApi }, refresh: string
) => mailboxToken(c.db, c.core, 'google', asked(c.settings, refresh, c.fetch));
/** One permission for all of a person's own mail: read, sort, send. Google has no smaller one that mail servers take. */
const OWN_SCOPE = 'https://mail.google.com/';

const b64 = (t: string) => Buffer.from(t, 'utf8').toString('base64');
/** A MIME message for Gmail's send (text and HTML), headers encoded so a name with accents survives. */
export function mime(
	m: { from: string; to: string; replyTo?: string; subject: string; text: string; html: string; attachments?: Array<{ filename: string; type: string; content: Uint8Array }> }
): string {
	const boundary = `cc${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
	const files = m.attachments ?? [];
	const enc = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${b64(v)}?=`);
	const clean = (v: string) => v.replace(/[\r\n]+/g, ' ');
	return [
		`From: ${clean(m.from)}`,
		`To: ${clean(m.to)}`,
		...(m.replyTo ? [`Reply-To: ${clean(m.replyTo)}`] : []),
		`Subject: ${enc(clean(m.subject))}`,
		'MIME-Version: 1.0',
		...(files.length ? [`Content-Type: multipart/mixed; boundary="${boundary}m"`, '', `--${boundary}m`] : []),
		`Content-Type: multipart/alternative; boundary="${boundary}"`,
		'',
		`--${boundary}`,
		'Content-Type: text/plain; charset=UTF-8',
		'Content-Transfer-Encoding: base64',
		'',
		b64(m.text),
		`--${boundary}`,
		'Content-Type: text/html; charset=UTF-8',
		'Content-Transfer-Encoding: base64',
		'',
		b64(m.html),
		`--${boundary}--`,
		...files.flatMap((f) =>
			[
				`--${boundary}m`, `Content-Type: ${f.type}; name="${f.filename}"`, `Content-Disposition: attachment; filename="${f.filename}"`,
				'Content-Transfer-Encoding: base64', '', Buffer.from(f.content).toString('base64').replace(/.{76}/g, '$&\r\n')
			]),
		...(files.length ? [`--${boundary}m--`] : []),
		''
	].join('\r\n');
}

interface Part { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: Array<{ name: string; value: string }> }
function bodyOf(p: Part): { text: string; html: string } {
	const out = { text: '', html: '' };
	const walk = (x: Part) => {
		const d = x.body?.data ? Buffer.from(x.body.data, 'base64url').toString('utf8') : '';
		if (x.mimeType === 'text/plain' && !out.text) out.text = d;
		else if (x.mimeType === 'text/html' && !out.html) out.html = d;
		for (const c of x.parts ?? []) walk(c);
	};
	walk(p);
	return out;
}

export const google: Plugin = {
	id: 'google',
	name: 'Google Workspace sign-in',
	description: 'Staff sign in with their Google Workspace account. Optionally, connect one Gmail mailbox to send the program’s email and let the AI helper read its inbox.',
	version: 1,
	category: 'Connections',
	bestFor: ['everyone'],
	icon: 'people',
	adds: ['A Sign in with Google button for staff who already have an account', 'Only your Workspace domain, if you set one', 'Email features (a tick): send through Gmail and read one inbox'],
	settings: [
		{
			key: 'client_id', label: 'OAuth client ID', type: 'text', required: true, default: '',
			hint: 'Google Cloud console → APIs & Services → Credentials → a Web application client. Authorized redirect URI: <this app’s address>/signin/with/google/back'
		},
		{ key: 'client_secret', label: 'OAuth client secret', type: 'secret', required: true, default: '' },
		{ key: 'domain', label: 'Workspace domain (only these accounts)', type: 'text', default: '', hint: 'Like example.edu. Leave empty to allow any Google account whose email is a staff account’s.' },
		{
			key: 'mail', label: 'Email features: let an administrator connect a mailbox for sending and reading email', type: 'boolean',
			default: false,
			hint: 'Off: Google is asked for sign-in only. On: add the Gmail API to your Google Cloud project; connecting asks for permission to read and send that mailbox’s email.'
		},
		{
			key: 'own_mail', label: 'Let people connect their own Gmail', type: 'boolean', default: false,
			hint: 'Off: nobody’s own mail is asked for. On: each person on the staff can connect their own mailbox, which only they see. Needs a plugin with a mail page (Mailboxes). Google counts reading mail as a restricted permission: use an Internal app in your Workspace.'
		}
	],
	migrations: [{ name: '001_mailbox', sql: mailboxTable('google') }],
	signIn: {
		label: 'Google',
		ready,
		authorizeUrl(s, r) {
			const own = r.purpose === 'own-mail', mail = own || (r.purpose === 'mailbox' && s.mail === true);
			const d = domainOf(s);
			return authUrl(AUTH(), {
				client_id: String(s.client_id).trim(),
				redirect_uri: r.redirectUri,
				response_type: 'code',
				scope: `openid email profile${mail ? ` ${own ? OWN_SCOPE : MAIL_SCOPES}` : ''}`,
				state: r.state,
				nonce: r.nonce,
				code_challenge: r.challenge,
				code_challenge_method: 'S256',
				...(d ? { hd: d } : {}),
				...(mail ? { access_type: 'offline', prompt: 'consent' } : { prompt: 'select_account' })
			});
		},
		async finish({ settings, fetch, db, core, staffId }, r) {
			if ((r.purpose === 'mailbox' && settings.mail !== true)
				|| (r.purpose === 'own-mail' && settings.own_mail !== true)) return { ok: false, error: 'Email features are switched off for this plugin.' };
			const j = await tokenCall(fetch, TOKEN(), {
				grant_type: 'authorization_code', code: r.code, redirect_uri: r.redirectUri, client_id: String(settings.client_id).trim(),
				client_secret: String(settings.client_secret), code_verifier: r.verifier
			});
			if (!j || typeof j.id_token !== 'string') return { ok: false, error: 'Google didn’t accept the sign-in. Check the client ID, secret and redirect address.' };
			const c = claimsOf(j.id_token);
			const why = claimsProblem(c, { issuer: (i) => ISSUERS.includes(i), clientId: String(settings.client_id).trim(), nonce: r.nonce });
			if (why) return { ok: false, error: why };
			const email = String(c!.email ?? '').toLowerCase();
			if (!email || !(c!.email_verified === true || c!.email_verified === 'true')) return { ok: false, error: 'Google hasn’t verified that account’s email.' };
			const d = domainOf(settings);
			if (d && (c!.hd ?? '').toLowerCase() !== d) return { ok: false, error: `Only ${d} accounts can sign in here.` };
			if (r.purpose === 'mailbox') {
				if (typeof j.refresh_token !== 'string') return { ok: false, error: 'Google didn’t give lasting access. Remove CineCheck under the account’s third-party access and connect again.' };
				const scopes = String(j.scope ?? '');
				if (!scopes.includes('gmail.readonly') || !scopes.includes('gmail.send')) return { ok: false, error: 'Permission to read and send email wasn’t given. Connect again and tick both.' };
				await keepMailbox(db, core, 'google', email, j.refresh_token, staffId);
			}
			if (r.purpose === 'own-mail') {
				if (typeof j.refresh_token !== 'string' || !String(j.scope ?? '').includes(OWN_SCOPE)) return { ok: false, error: 'Permission for the mail wasn’t given. Connect again and tick it.' };
				return { ok: true, email, refresh: j.refresh_token };
			}
			return { ok: true, email, name: typeof c!.name === 'string' ? c!.name : undefined };
		}
	},
	ownMail: {
		label: 'Gmail',
		ready: (s) => ready(s) ?? (s.own_mail === true ? null : 'Tick “Let people connect their own Gmail” in the settings of Google Workspace sign-in.'),
		imap: { host: 'imap.gmail.com', port: 993, secure: 'tls' }, smtp: { host: 'smtp.gmail.com', port: 465, secure: 'tls' }, keepsSent: true,
		token: ({ settings, fetch }, refresh) => asked(settings, refresh, fetch)
	},
	email: {
		label: 'Gmail (connected mailbox)',
		ready: (s) => ready(s) ?? (s.mail === true ? null : 'Tick Email features for Google Workspace sign-in and connect a mailbox.'),
		async send(ctx, m) {
			const { fetch, db, core } = ctx;
			const box = await mailbox(db, core, 'google');
			if (!box) return { ok: false, error: 'No Gmail mailbox is connected (Google Workspace sign-in page).', later: true };
			const tok = await gmailToken(ctx, box.refresh);
			if (!tok) return { ok: false, error: 'Google refused the mailbox’s access. Connect it again.', later: true };
			// Gmail sends as the mailbox; the name from Settings → Email is kept.
			const name = /^(.*)<[^>]+>\s*$/.exec(m.from)?.[1]?.trim().replace(/^"|"$/g, '');
			const from = name ? `"${name.replace(/"/g, '')}" <${box.address}>` : box.address;
			const r = await fetch(`${GMAIL()}/gmail/v1/users/me/messages/send`, {
				method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
				body: JSON.stringify({ raw: Buffer.from(mime({ ...m, from }), 'utf8').toString('base64url') })
			});
			const b = (await r.json().catch(() => ({}))) as { id?: string };
			if (r.status === 401) dropAccess('google', box.refresh);
			return r.ok ? { ok: true, id: b.id } : { ok: false, error: `Gmail answered ${r.status}.`, ...serviceAgain(r.status) };
		}
	},
	inbox: {
		label: 'Gmail inbox',
		async ready({ settings, db, core }) {
			if (ready(settings)) return ready(settings);
			if (settings.mail !== true) return 'Email features are off for Google Workspace sign-in.';
			return (await mailbox(db, core, 'google')) ? null : 'No Gmail mailbox is connected yet.';
		},
		async list(ctx, o): Promise<InboxMessage[]> {
			const { fetch, db, core } = ctx, box = await mailbox(db, core, 'google');
			if (!box) return [];
			const tok = await gmailToken(ctx, box.refresh);
			if (!tok) throw new Error('no access token');
			const h = { authorization: `Bearer ${tok}` };
			const ids = (await (await fetch(`${GMAIL()}/gmail/v1/users/me/messages?maxResults=${o.max}&labelIds=INBOX`, { headers: h })).json()) as { messages?: Array<{ id: string }> };
			const out: InboxMessage[] = [];
			for (const { id } of ids.messages ?? []) {
				if (!/^[\w-]{1,64}$/.test(id)) continue;
				const msg = (await (await fetch(`${GMAIL()}/gmail/v1/users/me/messages/${id}?format=full`, { headers: h })).json()) as { id: string; internalDate?: string; payload?: Part };
				const head = (n: string) => msg.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? '';
				const b = msg.payload ? bodyOf(msg.payload) : { text: '', html: '' };
				out.push({
					id, from: head('from').slice(0, 300), subject: head('subject').slice(0, 300),
					at: new Date(Number(msg.internalDate ?? 0)).toISOString(), text: (b.text || plainText(b.html)).slice(0, 20_000)
				});
			}
			return out;
		}
	},
	pages: {
		'': {
			admin: true,
			async load(ctx) {
				const blocks: Block[] = [];
				if (ctx.url.searchParams.get('connected') === '1') blocks.push(notice('ok', 'Mailbox connected', 'The program can now send through it (choose it under Settings → Email) and read its inbox.'));
				const sso = ctx.url.searchParams.get('sso');
				if (sso) blocks.push(
					notice('error', 'Not connected', sso === 'notyou' ? 'Only the administrator who started can finish connecting.' : 'Google didn’t finish connecting the mailbox. Try again.')
				);
				const not = ready(ctx.settings);
				if (not) blocks.push(notice('warn', 'Not set up yet', not));
				blocks.push({
					type: 'text',
					text: `Staff sign in with Google only if a staff account already uses the same email${domainOf(ctx.settings) ? `, and only with a ${domainOf(ctx.settings)} account` : ''}. Passwords keep working.`
				});
				if (ctx.settings.mail !== true) {
					blocks.push({ type: 'text', text: 'Email features are off: Google is asked for sign-in only. Tick them in the plugin’s settings to connect a mailbox.' });
					return { title: 'Google Workspace', blocks };
				}
				const box = await mailbox(ctx.db, ctx.core, 'google');
				blocks.push({ type: 'facts', items: [{ label: 'Mailbox', value: box ? box.address : 'Not connected' }, ...(box ? [{ label: 'Connected', value: box.connected_at.slice(0, 10) }] : [])] });
				if (!not) blocks.push({ type: 'links', items: [{ label: box ? 'Connect a different mailbox' : 'Connect a mailbox', href: '/signin/with/google?purpose=mailbox' }] });
				if (box) blocks.push({ type: 'form', action: 'disconnect', submit: 'Disconnect the mailbox', id: 'disconnect', tone: 'danger', fields: [] });
				return { title: 'Google Workspace', blocks };
			},
			actions: {
				async disconnect(ctx) {
					await forgetMailbox(ctx.db, ctx.core, 'google');
					return { ok: true, message: 'Disconnected. The program no longer reads or sends through it. Remove CineCheck from the account’s third-party access in Google too.' };
				}
			}
		}
	}
};
