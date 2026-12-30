// Slack alerts: short messages in a Slack channel when something happens here (chat-alerts.ts has how and when). Only
// https://hooks.slack.com/services/… is ever posted to (SLACK_API_URL points it at a stand-in server in tests).
import { at } from '../../lib/addresses.ts';
import { chatAlerts, wordMessage, type ChatWay, type Told, type Words } from '../chat-alerts.ts';
export { BACKOFF_MIN, MAX_ATTEMPTS } from '../chat-alerts.ts';

/** Where a pasted address is really posted: SLACK_API_URL, when set, stands in for https://hooks.slack.com. */
const API = () => (process.env.SLACK_API_URL || 'https://hooks.slack.com').replace(/\/+$/, '');

/** Why this isn't a Slack incoming-webhook address, or null. Only https://hooks.slack.com/services/… is taken. */
export function addressProblem(v: unknown): string | null {
	const t = String(v ?? '').trim();
	if (!t) return 'Add the Slack webhook address under Settings → Plugins → Slack alerts first.';
	let u: URL;
	try {
		u = new URL(t);
	} catch {
		return 'That isn’t a web address. A Slack webhook address starts with https://hooks.slack.com/services/.';
	}
	if (u.protocol !== 'https:'
		|| u.hostname.toLowerCase() !== 'hooks.slack.com'
		|| u.port
		|| u.username
		|| u.password
		|| !/^\/services\/[A-Za-z0-9/_-]+$/.test(u.pathname)
		|| u.search
		|| u.hash
		|| t.length > 500)
		return 'That isn’t a Slack webhook address. Copy it from Slack (your app → Incoming Webhooks); it starts with https://hooks.slack.com/services/.';
	return null;
}
/** The address a message is posted to (the stand-in's, in tests). */
const target = (v: string) => `${API()}${new URL(v.trim()).pathname}`;

/** Slack reads <, > and & as markup: a name like "<!channel>" must arrive as text. */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const WAY: ChatWay = {
	id: 'slack', name: 'Slack', full: 'Slack',
	description: 'Post a short message to a Slack channel when a booking is made, or gear goes out, comes back or is overdue. Also when a payment comes in or an incident is reported. Sent in the background, retried, with a log.',
	adds: 'Messages in one Slack channel for the events you tick',
	hint: 'In Slack: your app → Incoming Webhooks → Add New Webhook, choose the channel, copy the address. It starts with https://hooks.slack.com/services/.',
	problem: addressProblem, target, esc,
	link: (origin, href) => (origin ? ` <${origin}${at(href)}|Open it>` : ''),
	plain: (t) => t.replace(/ <[^|>]+\|Open it>$/, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'),
	body: (text) => ({ text, unfurl_links: false, unfurl_media: false }),
	refused: (status) => status === 404 || status === 410
		? ': the webhook address was removed, or its channel archived. Make a new one in Slack.'
		: status === 403 ? ': it refused this webhook address.' : '.'
};
/** One message, as it is posted. */
export const message = (kind: Parameters<typeof wordMessage>[1], w: Words, e: Told) => wordMessage(WAY, kind, w, e);

export const slack = chatAlerts(WAY);
