// Sign in with Microsoft Entra ID (Microsoft 365), with the administrator's own app registration in one tenant.
// Only staff accounts that already exist with the same email are signed in, and only from that tenant. With
// "Email features" ticked, an administrator can also connect one Outlook mailbox: the program then sends its
// email through it (Settings → Email) and the AI helper can read its inbox. Off by default.
import { serviceAgain } from '../../lib/auto-emails.ts';
import type { Block, CoreApi, InboxMessage, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { notice } from '../kit.ts';
import { access, authUrl, claimsOf, claimsProblem, dropAccess, forgetMailbox, keepMailbox, mailbox, mailboxTable, mailboxToken, plainText, tokenCall } from '../sso-kit.ts';

const LOGIN = () => (process.env.MICROSOFT_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/+$/, '');
const GRAPH = () => (process.env.MICROSOFT_GRAPH_URL || 'https://graph.microsoft.com').replace(/\/+$/, '');
const MAIL_SCOPES = 'offline_access https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const tenant = (s: Record<string, unknown>) => String(s.tenant ?? '').trim().toLowerCase();
const ready = (s: Record<string, unknown>) =>
	!GUID.test(tenant(s))
		? 'Add the directory (tenant) ID under Settings → Plugins → Microsoft Entra sign-in.'
		: !GUID.test(String(s.client_id ?? '').trim().toLowerCase()) || !String(s.client_secret ?? '')
			? 'Add the application (client) ID and a client secret under Settings → Plugins → Microsoft Entra sign-in.'
			: null;
const tokenUrl = (s: Record<string, unknown>) => `${LOGIN()}/${tenant(s)}/oauth2/v2.0/token`;

const asked = (s: Record<string, unknown>, refresh: string, f: typeof fetch, scope: string) =>
	access(f, 'microsoft', tokenUrl(s), { refresh_token: refresh, client_id: String(s.client_id).trim(), client_secret: String(s.client_secret), scope });
const graphToken = (
	c: { settings: Record<string, unknown>; fetch: typeof fetch; db: PluginDb; core: CoreApi }, refresh: string
) => mailboxToken(c.db, c.core, 'microsoft', asked(c.settings, refresh, c.fetch, MAIL_SCOPES));
/** A person's own mail, over the ways mail programs use (IMAP and SMTP). */
const OWN_SCOPES = 'offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send';

export const microsoft: Plugin = {
	id: 'microsoft',
	name: 'Microsoft Entra sign-in',
	description: 'Staff sign in with their Microsoft 365 work account. Optionally, connect one Outlook mailbox to send the program’s email and let the AI helper read its inbox.',
	version: 1,
	category: 'Connections',
	bestFor: ['education', 'rental'],
	icon: 'people',
	adds: ['A Sign in with Microsoft button for staff who already have an account', 'Only your organization’s tenant', 'Email features (a tick): send through Outlook and read one inbox'],
	settings: [
		{
			key: 'tenant', label: 'Directory (tenant) ID', type: 'text', required: true, default: '',
			shape: { pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', message: 'copy the Directory (tenant) ID from the Overview page in Entra: 36 characters, like 0f1e2d3c-…' },
			hint: 'Entra admin center → Overview. Only accounts in this tenant can sign in, matched by their sign-in name (user principal name): give each staff member that address here.'
		},
		{
			key: 'client_id', label: 'Application (client) ID', type: 'text', required: true, default: '',
			shape: {
				pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
				message: 'copy the Application (client) ID from the app’s Overview page in Entra: 36 characters, like 0f1e2d3c-…'
			},
			hint: 'App registrations → your app. Redirect URI (Web): <this app’s address>/signin/with/microsoft/back'
		},
		{ key: 'client_secret', label: 'Client secret', type: 'secret', required: true, default: '', hint: 'Certificates & secrets → New client secret (its Value).' },
		{
			key: 'mail', label: 'Email features: let an administrator connect a mailbox for sending and reading email', type: 'boolean',
			default: false, hint: 'Off: Microsoft is asked for sign-in only. On: connecting asks for Mail.Read and Mail.Send on that mailbox.'
		},
		{
			key: 'own_mail', label: 'Let people connect their own Outlook', type: 'boolean', default: false,
			hint: 'Off: nobody’s own mail is asked for. On: each person on the staff can connect their own mailbox, which only they see. Needs a plugin with a mail page (Mailboxes), and in Entra the permissions IMAP.AccessAsUser.All and SMTP.Send, with “Authenticated SMTP” allowed for the mailboxes.'
		}
	],
	migrations: [{ name: '001_mailbox', sql: mailboxTable('microsoft') }],
	signIn: {
		label: 'Microsoft',
		ready,
		authorizeUrl(s, r) {
			const own = r.purpose === 'own-mail', mail = own || (r.purpose === 'mailbox' && s.mail === true);
			return authUrl(`${LOGIN()}/${tenant(s)}/oauth2/v2.0/authorize`, {
				client_id: String(s.client_id).trim(),
				redirect_uri: r.redirectUri,
				response_type: 'code',
				response_mode: 'query',
				scope: `openid email profile${mail ? ` ${own ? OWN_SCOPES : MAIL_SCOPES}` : ''}`,
				state: r.state,
				nonce: r.nonce,
				code_challenge: r.challenge,
				code_challenge_method: 'S256',
				prompt: mail ? 'consent' : 'select_account'
			});
		},
		async finish({ settings, fetch, db, core, staffId }, r) {
			if ((r.purpose === 'mailbox' && settings.mail !== true)
				|| (r.purpose === 'own-mail' && settings.own_mail !== true)) return { ok: false, error: 'Email features are switched off for this plugin.' };
			const t = tenant(settings);
			const j = await tokenCall(fetch, tokenUrl(settings), {
				grant_type: 'authorization_code',
				code: r.code,
				redirect_uri: r.redirectUri,
				client_id: String(settings.client_id).trim(),
				client_secret: String(settings.client_secret),
				code_verifier: r.verifier,
				scope: `openid email profile${r.purpose === 'mailbox' ? ` ${MAIL_SCOPES}` : r.purpose === 'own-mail' ? ` ${OWN_SCOPES}` : ''}`
			});
			if (!j || typeof j.id_token !== 'string') return { ok: false, error: 'Microsoft didn’t accept the sign-in. Check the tenant, client ID, secret and redirect address.' };
			const c = claimsOf(j.id_token);
			const why = claimsProblem(c, { issuer: `https://login.microsoftonline.com/${t}/v2.0`, clientId: String(settings.client_id).trim().toLowerCase(), nonce: r.nonce });
			if (why) return { ok: false, error: why };
			if ((c!.tid ?? '').toLowerCase() !== t) return { ok: false, error: 'Only accounts in your organization can sign in here.' };
			// The sign-in name (preferred_username), never the `email` claim: Entra lets a user's mail attribute be set to
			// anything, while the sign-in name is the account's own. Staff emails here are their Microsoft sign-in names.
			// A guest (B2B) account signs in through this tenant with a name another organization controls: its `idp` claim
			// names the other directory. Only the tenant's own members sign in here.
			const idp = typeof c!.idp === 'string' ? c!.idp.toLowerCase() : '';
			if (idp && !idp.includes(t)) return { ok: false, error: 'Guest accounts from other organizations can’t sign in here. Use an account in your own Microsoft 365 directory.' };
			const email = String(c!.preferred_username || '').toLowerCase();
			if (!/^[^\s@]+@[^\s@]+$/.test(email)) return { ok: false, error: 'That Microsoft account has no sign-in name that is an email address.' };
			if (r.purpose === 'mailbox') {
				if (typeof j.refresh_token !== 'string') return { ok: false, error: 'Microsoft didn’t give lasting access. Connect again and accept every permission.' };
				const scopes = String(j.scope ?? '').toLowerCase();
				if (!scopes.includes('mail.read') || !scopes.includes('mail.send')) return { ok: false, error: 'Permission to read and send email wasn’t given. Connect again and accept both.' };
				await keepMailbox(db, core, 'microsoft', email, j.refresh_token, staffId);
			}
			if (r.purpose === 'own-mail') {
				const scopes = String(j.scope ?? '').toLowerCase();
				if (typeof j.refresh_token !== 'string'
					|| !scopes.includes('imap.accessasuser.all')
					|| !scopes.includes('smtp.send')) return { ok: false, error: 'Permission for the mail wasn’t given. Connect again and accept every one.' };
				return { ok: true, email, refresh: j.refresh_token };
			}
			return { ok: true, email, name: typeof c!.name === 'string' ? c!.name : undefined };
		}
	},
	ownMail: {
		label: 'Outlook',
		ready: (s) => ready(s) ?? (s.own_mail === true ? null : 'Tick “Let people connect their own Outlook” in the settings of Microsoft Entra sign-in.'),
		imap: { host: 'outlook.office365.com', port: 993, secure: 'tls' }, smtp: { host: 'smtp.office365.com', port: 587, secure: 'starttls' }, keepsSent: true,
		token: ({ settings, fetch }, refresh) => asked(settings, refresh, fetch, OWN_SCOPES)
	},
	email: {
		label: 'Outlook (connected mailbox)',
		ready: (s) => ready(s) ?? (s.mail === true ? null : 'Tick Email features for Microsoft Entra sign-in and connect a mailbox.'),
		async send(ctx, m) {
			const { fetch, db, core } = ctx;
			const box = await mailbox(db, core, 'microsoft');
			if (!box) return { ok: false, error: 'No Outlook mailbox is connected (Microsoft Entra sign-in page).', later: true };
			const tok = await graphToken(ctx, box.refresh);
			if (!tok) return { ok: false, error: 'Microsoft refused the mailbox’s access. Connect it again.', later: true };
			const reply = /<([^>]+)>/.exec(m.replyTo ?? '')?.[1] ?? m.replyTo;
			const r = await fetch(`${GRAPH()}/v1.0/me/sendMail`, {
				method: 'POST',
				headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
				body: JSON.stringify({
					message: {
						subject: m.subject, body: { contentType: 'HTML', content: m.html }, toRecipients: [{ emailAddress: { address: m.to } }],
						...(reply ? { replyTo: [{ emailAddress: { address: reply } }] } : {}),
						...(m.attachments?.length
							? { attachments: m.attachments.map((a) =>
								({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.filename, contentType: a.type, contentBytes: Buffer.from(a.content).toString('base64') })) }
							: {})
					},
					saveToSentItems: true
				})
			});
			if (r.status === 401) dropAccess('microsoft', box.refresh);
			return r.status === 202 || r.ok ? { ok: true } : { ok: false, error: `Outlook answered ${r.status}.`, ...serviceAgain(r.status) };
		}
	},
	inbox: {
		label: 'Outlook inbox',
		async ready({ settings, db, core }) {
			if (ready(settings)) return ready(settings);
			if (settings.mail !== true) return 'Email features are off for Microsoft Entra sign-in.';
			return (await mailbox(db, core, 'microsoft')) ? null : 'No Outlook mailbox is connected yet.';
		},
		async list(ctx, o): Promise<InboxMessage[]> {
			const { fetch, db, core } = ctx, box = await mailbox(db, core, 'microsoft');
			if (!box) return [];
			const tok = await graphToken(ctx, box.refresh);
			if (!tok) throw new Error('no access token');
			const r = await fetch(
				`${GRAPH()}/v1.0/me/mailFolders/inbox/messages?$top=${o.max}&$orderby=receivedDateTime%20desc&$select=id,subject,from,receivedDateTime,body`,
				{ headers: { authorization: `Bearer ${tok}`, prefer: 'outlook.body-content-type="text"' } }
			);
			if (!r.ok) throw new Error(`graph ${r.status}`);
			const j = (await r.json()) as {
				value?: Array<{ id: string; subject?: string; receivedDateTime?: string; from?: { emailAddress?: { name?: string; address?: string } }; body?: { contentType?: string; content?: string } }>
			};
			return (j.value ?? []).map((m) => ({
				id: String(m.id).slice(0, 300),
				from: `${m.from?.emailAddress?.name ?? ''} <${m.from?.emailAddress?.address ?? ''}>`.trim().slice(0, 300),
				subject: String(m.subject ?? '').slice(0, 300),
				at: String(m.receivedDateTime ?? ''),
				text: (m.body?.contentType === 'html' ? plainText(m.body?.content ?? '') : String(m.body?.content ?? '')).slice(0, 20_000)
			}));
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
					notice('error', 'Not connected', sso === 'notyou' ? 'Only the administrator who started can finish connecting.' : 'Microsoft didn’t finish connecting the mailbox. Try again.')
				);
				const not = ready(ctx.settings);
				if (not) blocks.push(notice('warn', 'Not set up yet', not));
				blocks.push({ type: 'text', text: 'Staff sign in with Microsoft only if a staff account already uses the same email, from your tenant. Passwords keep working.' });
				if (ctx.settings.mail !== true) {
					blocks.push({ type: 'text', text: 'Email features are off: Microsoft is asked for sign-in only. Tick them in the plugin’s settings to connect a mailbox.' });
					return { title: 'Microsoft Entra', blocks };
				}
				const box = await mailbox(ctx.db, ctx.core, 'microsoft');
				blocks.push({ type: 'facts', items: [{ label: 'Mailbox', value: box ? box.address : 'Not connected' }, ...(box ? [{ label: 'Connected', value: box.connected_at.slice(0, 10) }] : [])] });
				if (!not) blocks.push({ type: 'links', items: [{ label: box ? 'Connect a different mailbox' : 'Connect a mailbox', href: '/signin/with/microsoft?purpose=mailbox' }] });
				if (box) blocks.push({ type: 'form', action: 'disconnect', submit: 'Disconnect the mailbox', id: 'disconnect', tone: 'danger', fields: [] });
				return { title: 'Microsoft Entra', blocks };
			},
			actions: {
				async disconnect(ctx) {
					await forgetMailbox(ctx.db, ctx.core, 'microsoft');
					return { ok: true, message: 'Disconnected. The program no longer reads or sends through it. Remove the app’s consent in Entra too.' };
				}
			}
		}
	}
};
