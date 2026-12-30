// What somebody can put on their Home from their own mailboxes. Nobody else's Home ever shows it.
import type { HomeWidget, WidgetContext } from '../../lib/plugin-api.ts';
import { F, M, boxesOf, shownName, type Mail } from './store.ts';

const short = shownName;
/** The newest conversations of this person's inboxes that fit, and how many there are. */
export async function newest(ctx: Pick<WidgetContext, 'db' | 'staffId'>, fits: string, most: number, args: string[] = []): Promise<{ count: number; mails: Mail[] }> {
	const boxes = (await boxesOf(ctx.db, ctx.staffId)).map((b) => Number(b.id));
	if (!boxes.length) return { count: 0, mails: [] };
	const from = `FROM ${M} m JOIN ${F} f ON f.id = m.folder_id AND f.kind = 'inbox' WHERE m.box_id IN (${boxes.map(() => '?').join(', ')}) AND ${fits}`;
	const count = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM (SELECT DISTINCT m.box_id, m.thread ${from}) x`, ...boxes, ...args))?.n ?? 0);
	return {
		count,
		mails: count
			? await ctx.db.all<Mail>(
				`SELECT m.* ${from} AND m.id = (SELECT max(x.id) FROM ${M} x WHERE x.folder_id = m.folder_id AND x.thread = m.thread) ORDER BY m.at DESC LIMIT ?`,
				...boxes, ...args, most
			)
			: []
	};
}
/** Somebody wrote, not a machine or a list, and nothing went back since. */
export const NOT_ANSWERED = `m.bulk = 0 AND m.at < ? AND NOT EXISTS (SELECT 1 FROM ${M} s JOIN ${F} sf ON sf.id = s.folder_id AND sf.kind = 'sent' WHERE s.box_id = m.box_id AND s.thread = m.thread AND s.at > m.at)`;
const rows = (mails: Mail[]) => mails.map((m) => ({ text: m.subject || 'No subject', href: `/p/mailbox/read?folder=${m.folder_id}&thread=${m.thread}` as const, note: short(m), at: m.at }));

export const homeWidgets: HomeWidget[] = [
	{
		key: 'unread', title: 'Unread email', about: 'The newest unread conversations in your own mailbox. Only you see it.', group: 'people', icon: 'mail', sizes: ['third', 'half', 'quarter', 'full'],
		async load(ctx) {
			const boxes = await boxesOf(ctx.db, ctx.staffId);
			if (!boxes.length) return { rows: [], empty: 'No mailbox is connected yet.', more: { label: 'Connect one', href: '/p/mailbox' } };
			const r = await newest(ctx, 'm.seen = 0', ctx.rows);
			return { title: r.count ? `Unread email (${r.count})` : undefined, rows: rows(r.mails), empty: 'Everything is read.', more: { label: 'All unread', href: '/p/mailbox?show=unread' } };
		}
	},
	{
		key: 'waiting', title: 'Email waiting for an answer', about: 'Emails from people, more than a day old, that you haven’t answered. Only you see it.', group: 'people', icon: 'mail', sizes: ['third', 'half', 'quarter', 'full'],
		async load(ctx) {
			const r = await newest(ctx, NOT_ANSWERED, ctx.rows, [new Date(ctx.now.getTime() - 86_400_000).toISOString()]);
			return {
				title: r.count ? `Email waiting for an answer (${r.count})` : undefined, rows: rows(r.mails), empty: 'Nobody is waiting for you.',
				more: { label: 'All of them', href: '/p/mailbox?show=waiting' }
			};
		}
	}
];
