// Notifications' widget for Home: what you haven't read.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { countOf, listOf } from '../home-kit.ts';
import { when } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'unread', title: 'Unread notifications', about: 'What the app told you and you haven’t read yet.', group: 'communication', icon: 'bell', async load(ctx) {
		const mine = 'FROM p_notify_items WHERE staff_id = ? AND read_at IS NULL AND shown = 1';
		const rows = await ctx.db.all<{ title: string; href: string; created_at: string }>(`SELECT title, href, created_at ${mine} ORDER BY id DESC LIMIT ?`, ctx.staffId, ctx.rows);
		return listOf(
			ctx, 'Unread notifications', rows.map((r) => ({ text: r.title, href: r.href, note: when(r.created_at, ctx.zone) })),
			{ empty: 'Nothing new.', all: '/p/notify', total: await countOf(ctx.db, `SELECT count(*) AS n ${mine}`, ctx.staffId) }
		);
	} }
];
