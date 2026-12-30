// Send the program's email through Postmark with your own server token. Chosen under Settings → Email.
// Postmark tells /in/postmark/bounces about an email that came back; it doesn't sign what it posts, so its address there
// carries a password of yours.
// Talks only to Postmark's API (POSTMARK_API_URL overrides it, for a test stand-in), and only once a token is set.
import { serviceAgain } from '../../lib/auto-emails.ts';
import { timingSafeEqual, createHash } from 'node:crypto';
import type { IncomingAnswer, Plugin } from '../../lib/plugin-api.ts';

/** What came back for good: the address doesn't take it, or Postmark won't send there. A full mailbox or a server that was
 *  down (`SoftBounce`), an out-of-office answer and "trying again" aren't: the next email may well arrive. */
const GONE = ['HardBounce', 'BadEmailAddress', 'Blocked', 'DMARCPolicy', 'ManuallyDeactivated', 'SpamNotification'];
const hash = (t: string) => createHash('sha256').update(t).digest();
/** Basic auth with the secret as its password, compared in constant time. */
export const fromPostmark = (header: string, secret: string) => {
	if (secret.length < 16 || !header.startsWith('Basic ')) return false;
	const plain = Buffer.from(header.slice(6), 'base64').toString('utf8');
	return timingSafeEqual(hash(plain.slice(plain.indexOf(':') + 1)), hash(secret));
};

const API = () => (process.env.POSTMARK_API_URL || 'https://api.postmarkapp.com').replace(/\/+$/, '');

export const postmark: Plugin = {
	id: 'postmark',
	name: 'Postmark email',
	description: 'Send the program’s email through your Postmark account instead of an SMTP server.',
	version: 1,
	category: 'Connections',
	bestFor: ['everyone'],
	icon: 'bolt',
	adds: ['Postmark as a choice under Settings → Email', 'Uses your own server token, stored encrypted', 'Says which emails came back, when you connect it'],
	migrations: [],
	settings: [
		{ key: 'token', label: 'Server API token', type: 'secret', required: true, default: '', hint: 'From Postmark: your server → API Tokens.' },
		{ key: 'stream', label: 'Message stream', type: 'text', default: 'outbound', hint: 'Leave as outbound unless you made another transactional stream.' },
		{
			key: 'bounce_secret', label: 'Password for emails that come back (optional)', type: 'secret', default: '',
			hint: 'Make one up: 16 letters and digits or more. In Postmark, add a webhook to your stream for https://postmark:<that password>@<this app’s address>/in/postmark/bounces and tick Bounce and Spam complaint. Then the email log says which emails came back, and why.'
		}
	],
	incoming: {
		/** An email that bounced, or was marked as spam. */
		async bounces(ctx): Promise<IncomingAnswer> {
			if (ctx.method !== 'POST') return { status: 405 };
			if (!fromPostmark(ctx.headers.authorization ?? '', String(ctx.settings.bounce_secret ?? ''))) return { status: 401, body: 'Unauthorized' };
			let j: Record<string, unknown>;
			try {
				j = JSON.parse(ctx.body);
			} catch {
				return { status: 400 };
			}
			const t = (k: string) => (typeof j?.[k] === 'string' ? (j[k] as string) : '');
			const spam = t('RecordType') === 'SpamComplaint' || t('Type') === 'SpamComplaint';
			if (!spam && !(t('RecordType') === 'Bounce' && (GONE.includes(t('Type')) || j.Inactive === true))) return { status: 200, body: 'Nothing to keep.' };
			await ctx.core.emailCameBack?.({ via: 'postmark', to: t('Email'), id: t('MessageID'), subject: t('Subject'), spam, why: t('Description') });
			return { status: 200, body: 'ok' };
		}
	},
	email: {
		label: 'Postmark',
		cameBack: (s) => String(s.bounce_secret ?? '').length >= 16,
		ready: (s) => (String(s.token ?? '') ? null : 'Add your Postmark server token under Settings → Plugins → Postmark email.'),
		async send({ settings, fetch }, m) {
			const r = await fetch(`${API()}/email`, {
				method: 'POST',
				headers: { accept: 'application/json', 'content-type': 'application/json', 'x-postmark-server-token': String(settings.token) },
				body: JSON.stringify({
					From: m.from, To: m.to, ReplyTo: m.replyTo, Subject: m.subject, TextBody: m.text, HtmlBody: m.html,
					MessageStream: String(settings.stream || 'outbound'),
					...(m.attachments?.length ? { Attachments: m.attachments.map((a) => ({ Name: a.filename, Content: Buffer.from(a.content).toString('base64'), ContentType: a.type })) } : {})
				})
			});
			const body = (await r.json().catch(() => ({}))) as { MessageID?: string; ErrorCode?: number; Message?: string };
			if (r.ok && !body.ErrorCode) return { ok: true, id: body.MessageID };
			if (r.status === 401 || body.ErrorCode === 10) return { ok: false, error: 'Postmark refused the server token.', later: true };
			if (body.ErrorCode === 400 || body.ErrorCode === 401) return { ok: false, error: 'Postmark refused the From address: it must be a confirmed sender signature or domain.', later: true };
			return { ok: false, error: `Postmark refused it${body.ErrorCode ? ` (error ${body.ErrorCode})` : ` (HTTP ${r.status})`}.`, ...serviceAgain(r.status) };
		}
	}
};
