// Productions' widget for Home: the forms to read and answer.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { day } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'waiting', title: 'Productions to approve', about: 'Production forms sent in and not answered, the oldest first.', group: 'planning', icon: 'film', async load(ctx) {
		const rows = await ctx.db.all<{ id: number; title: string; name: string; created_at: string }>(
			"SELECT p.id, p.title, b.name, p.created_at FROM p_productions_items p JOIN borrowers b ON b.id = p.borrower_id WHERE p.status = 'submitted' ORDER BY p.created_at, p.id LIMIT 500"
		);
		return listOf(
			ctx, 'Productions to approve',
			rows.map((r) => ({ text: r.title, href: `/p/productions/view?id=${r.id}`, note: `${r.name}, ${day(r.created_at, ctx.zone)}` })),
			{ empty: 'No form is waiting.', all: '/p/productions' }
		);
	} }
];
