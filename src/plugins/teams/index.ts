// Microsoft Teams alerts: short messages in a Teams channel when something happens here (chat-alerts.ts has how and when).
// An administrator makes a webhook for the channel in Teams (the Workflows app: "Post to a channel when a webhook request is
// received", or an older channel Incoming Webhook). Each message is an Adaptive Card: one sentence and an "Open it" button.
// Only Microsoft's webhook hosts are ever posted to (TEAMS_API_URL points them at a stand-in server in tests).
import { at } from '../../lib/addresses.ts';
import { chatAlerts, wordMessage, type ChatWay, type Told, type Words } from '../chat-alerts.ts';
export { BACKOFF_MIN } from '../chat-alerts.ts';

/** Where a pasted address is really posted: TEAMS_API_URL, when set, stands in for Microsoft's host. */
const API = () => (process.env.TEAMS_API_URL || '').replace(/\/+$/, '');
/** Microsoft's hosts for channel webhooks: Workflows (Power Automate, Logic Apps) and the older Incoming Webhook. */
const HOSTS = [/\.logic\.azure\.com$/, /\.api\.powerplatform\.com$/, /\.webhook\.office\.com$/];

/** Why this isn't a Teams webhook address, or null. Only Microsoft's own webhook hosts, over https, are taken. */
export function addressProblem(v: unknown): string | null {
	const t = String(v ?? '').trim();
	if (!t) return 'Add the Teams webhook address under Settings → Plugins → Microsoft Teams alerts first.';
	let u: URL;
	try {
		u = new URL(t);
	} catch {
		return 'That isn’t a web address. Copy the webhook address from Teams; it starts with https://.';
	}
	const host = u.hostname.toLowerCase();
	if (u.protocol !== 'https:' || !HOSTS.some((h) => h.test(host)) || u.port || u.username || u.password || u.hash || t.length > 1000)
		return 'That isn’t a Teams webhook address. In Teams, open the channel’s Workflows, choose “Post to a channel when a webhook request is received”, and copy the address it gives (it ends in logic.azure.com, powerplatform.com or webhook.office.com).';
	return null;
}
/** The address a message is posted to (the stand-in's, in tests). */
const target = (v: string) => {
	const u = new URL(v.trim());
	return API() ? `${API()}${u.pathname}${u.search}` : u.toString();
};

/** Teams cards read Markdown: a name like "*boss*" or "[x](y)" must arrive as text. */
export const esc = (s: string) => s.replace(/[\\`*_[\]<>#|~]/g, (c) => `\\${c}`);
/** One message as Teams takes it: an Adaptive Card with the sentence and, when there is one, an Open it button. */
export function card(stored: string) {
	const [text, href] = stored.split('\u001f');
	return {
		type: 'message',
		attachments: [
			{
				contentType: 'application/vnd.microsoft.card.adaptive',
				contentUrl: null,
				content: {
					$schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
					type: 'AdaptiveCard',
					version: '1.4',
					body: [{ type: 'TextBlock', text: text.trim(), wrap: true }],
					...(href ? { actions: [{ type: 'Action.OpenUrl', title: 'Open it', url: href.trim() }] } : {})
				}
			}
		]
	};
}

const WAY: ChatWay = {
	id: 'teams', name: 'Teams', full: 'Microsoft Teams',
	description: 'Post a short card to a Microsoft Teams channel when a booking is made, or gear goes out, comes back or is overdue. Also when a payment comes in or an incident is reported. Sent in the background, retried, with a log.',
	adds: 'Cards in one Teams channel for the events you tick, each with an Open it button',
	hint: 'In Teams: the channel’s … menu → Workflows → “Post to a channel when a webhook request is received”, pick the team and channel, copy the address it gives. An older channel Incoming Webhook address works too.',
	problem: addressProblem, target, esc,
	// A marker `card` reads, for the button.
	link: (origin, href) => (origin ? ` \u001f${origin}${at(href)}` : ''),
	plain: (t) => t.split('\u001f')[0].replace(/\\(.)/g, '$1').trim(),
	body: card,
	refused: (status) => status === 404 || status === 410
		? ': the workflow or webhook was removed. Make a new one in Teams.'
		: status === 401 || status === 403
			? ': it refused this address. Copy it again from the workflow.'
			: status === 429 ? ': too many messages at once. It is tried again.' : '.'
};
/** One message, as it is posted. */
export const message = (kind: Parameters<typeof wordMessage>[1], w: Words, e: Told) => wordMessage(WAY, kind, w, e);

export const teams = chatAlerts(WAY);
