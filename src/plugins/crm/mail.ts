// Email beside the CRM: what other plugins hold about a company, a person or a deal, and what an email can become here.
// Nothing asks for the Mailboxes plugin by name: every installed plugin gets the same question.
import type { Block, HookContext } from '../../lib/plugin-api.ts';
import { when } from '../kit.ts';

type Core = Pick<HookContext, 'core'>;
export interface Conversation { id: number; subject: string; from: string; at: string; mails: number; href: string }
const each = async <X>(ctx: Core, service: string, args: unknown): Promise<X[]> => {
	const out: X[] = [];
	for (const id of await ctx.core.installed()) if (id !== 'crm') { const got = await ctx.core.use(id, service, args).catch(() => null); if (got) out.push(got as X); }
	return out;
};
/** The conversations people shared about these records, the newest first. */
export async function mailsAbout(ctx: Core, about: Array<{ kind: string; id: number }>): Promise<Conversation[]> {
	const seen = new Set<string>();
	return (await each<unknown>(ctx, 'conversations', { about })).flatMap((l) => (Array.isArray(l) ? (l as Conversation[]) : [])).filter((c) =>
		typeof c?.subject === 'string' && typeof c.href === 'string' && !seen.has(c.href) && !!seen.add(c.href)).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 100);
}
/** Somebody or something was deleted for good: whoever holds email shared about it lets it go. */
export const forgetMail = async (ctx: Core, about: Array<{ kind: string; id: number }>): Promise<void> => void (await each(ctx, 'forgetAbout', { about }));
export const emailBlocks = (mails: Conversation[], zone: string): Block[] =>
	(mails.length
		? [{
			type: 'section', title: 'Email', id: 'email',
			blocks: [{
				type: 'table', caption: 'Shared conversations', columns: ['Conversation', 'From', 'Newest'],
				rows: mails.map((m) => ({ cells: [{ text: m.subject, href: m.href, note: m.mails === 1 ? '1 email' : `${m.mails} emails` }, m.from, when(m.at, zone)] }))
			}]
		}]
		: []);
/** A link to write to somebody from this person's own mailbox, or null when they have none here. */
export async function writeTo(ctx: Core, name: string, email: string, subject = ''): Promise<{ label: string; href: string } | null> {
	const got = (await each<{ label?: unknown; href?: unknown }>(ctx, 'writeTo', { name, email, subject })).find((x) => typeof x.label === 'string' && typeof x.href === 'string');
	return got ? { label: got.label as string, href: got.href as string } : null;
}
