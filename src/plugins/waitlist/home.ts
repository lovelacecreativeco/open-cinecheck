// The waitlist's widget for Home: whose gear came free, and who still waits.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { span } from '../kit.ts';
import { type Entry, NAMED } from './entries.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'waiting', title: 'Waitlist', about: 'Who waits for what, with what came free on top.', group: 'planning', icon: 'clock', async load(ctx) {
		const rows = await ctx.db.all<Entry & { name: string; gear: string }>(
			`${NAMED.replace('e.*,', 'e.*, br.name,')} JOIN borrowers br ON br.id = e.borrower_id WHERE e.status IN ('open', 'free_now') ORDER BY CASE e.status WHEN 'free_now' THEN 0 ELSE 1 END, e.from_at, e.id LIMIT 500`
		);
		return listOf(
			ctx, 'Waitlist',
			rows.map((r) =>
				({ text: r.name, note: `${r.qty} × ${r.gear}, ${span(r.from_at, r.to_at, ctx.zone)}`, ...(r.status === 'free_now' ? { badge: { text: 'Free now', tone: 'ok' as const } } : {}) })),
			{ empty: 'Nobody is waiting.', all: '/p/waitlist' }
		);
	} }
];
