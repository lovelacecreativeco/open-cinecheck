// Send the program's email through EmailIt with your own API key. Chosen under Settings → Email.
// EmailIt tells /in/emailit/events about an email that came back, signed with the webhook's own secret.
// Talks only to EmailIt's API (EMAILIT_API_URL overrides it, for a test stand-in), and only once a key is set.
import { serviceAgain } from '../../lib/auto-emails.ts';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingAnswer, Plugin } from '../../lib/plugin-api.ts';

/** Signed less than five minutes ago with this secret: the time, a dot and the body as it came, compared in constant time. */
export function fromEmailIt(headers: Record<string, string>, body: string, secret: string, now: Date): boolean {
	const at = headers['x-emailit-timestamp'] ?? '', given = headers['x-emailit-signature'] ?? '';
	if (secret.length < 16 || !/^\d{9,12}$/.test(at) || Math.abs(now.getTime() / 1000 - Number(at)) > 300 || !/^[0-9a-f]{64}$/.test(given)) return false;
	return timingSafeEqual(Buffer.from(given, 'hex'), createHmac('sha256', secret).update(`${at}.${body}`).digest());
}
/** One thing EmailIt says happened. */
interface Told { type?: string; object?: { id?: unknown; to?: unknown; subject?: unknown }; data?: { object?: { id?: unknown; to?: unknown; subject?: unknown } } }

const API = () => (process.env.EMAILIT_API_URL || 'https://api.emailit.com').replace(/\/+$/, '');

export const emailit: Plugin = {
	id: 'emailit',
	name: 'EmailIt email',
	description: 'Send the program’s email through your EmailIt account instead of an SMTP server.',
	version: 1,
	category: 'Connections',
	bestFor: ['everyone'],
	icon: 'bolt',
	adds: ['EmailIt as a choice under Settings → Email', 'Uses your own API key, stored encrypted', 'Says which emails came back, when you connect it'],
	migrations: [],
	settings: [
		{ key: 'key', label: 'API key', type: 'secret', required: true, default: '', hint: 'From EmailIt: Credentials → API.' },
		{
			key: 'bounce_secret', label: 'Webhook signing secret (optional)', type: 'secret', default: '',
			hint: 'In EmailIt, add a webhook for https://<this app’s address>/in/emailit/events with the events email.bounced and email.complained, and paste its whsec_… here. Then the email log says which emails came back.'
		}
	],
	incoming: {
		/** Up to a hundred things that happened, signed. */
		async events(ctx): Promise<IncomingAnswer> {
			if (ctx.method !== 'POST') return { status: 405 };
			if (!fromEmailIt(ctx.headers, ctx.body, String(ctx.settings.bounce_secret ?? ''), ctx.now)) return { status: 401, body: 'Bad signature.' };
			let list: Told[];
			try {
				const j = JSON.parse(ctx.body) as Told | Told[];
				list = (Array.isArray(j) ? j : [j]).slice(0, 100);
			} catch {
				return { status: 400 };
			}
			for (const e of list) {
				if (e?.type !== 'email.bounced' && e?.type !== 'email.complained') continue;
				const m = e.object ?? e.data?.object ?? {}, t = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
				await ctx.core.emailCameBack?.({ via: 'emailit', to: t(m.to), id: t(m.id), subject: t(m.subject), spam: e.type === 'email.complained' });
			}
			return { status: 200, body: 'ok' };
		}
	},
	email: {
		label: 'EmailIt',
		cameBack: (s) => !!String(s.bounce_secret ?? ''),
		ready: (s) => (String(s.key ?? '') ? null : 'Add your EmailIt API key under Settings → Plugins → EmailIt email.'),
		async send({ settings, fetch }, m) {
			const r = await fetch(`${API()}/v1/emails`, {
				method: 'POST',
				headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${String(settings.key)}` },
				body: JSON.stringify({
					from: m.from, to: m.to, reply_to: m.replyTo, subject: m.subject, text: m.text, html: m.html,
					...(m.attachments?.length ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString('base64'), content_type: a.type })) } : {})
				})
			});
			const body = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
			if (r.ok) return { ok: true, id: body.id };
			if (r.status === 401 || r.status === 403) return { ok: false, error: 'EmailIt refused the API key.', later: true };
			if (r.status === 429) return { ok: false, error: 'EmailIt says too many emails at once.', later: true };
			return { ok: false, error: `EmailIt refused it (HTTP ${r.status}).`, ...serviceAgain(r.status) };
		}
	}
};
