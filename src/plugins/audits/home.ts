// Audits' widget for Home: the counts that are open.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { day } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'open', title: 'Open audits', about: 'Audits somebody started and hasn’t closed, with how much is scanned.', group: 'care', icon: 'scan', sizes: ['third', 'half', 'full'], async load(ctx) {
		const rows = await ctx.db.all<{ id: number; scope_name: string; created_at: string; seen: number }>(
			"SELECT r.id, r.scope_name, r.created_at, (SELECT count(*) FROM p_audits_seen s WHERE s.audit_id = r.id) AS seen FROM p_audits_runs r WHERE r.status = 'open' ORDER BY r.id DESC LIMIT 200"
		);
		return listOf(
			ctx, 'Open audits',
			rows.map((r) => ({ text: r.scope_name, href: `/p/audits/run?id=${r.id}`, note: `${r.seen} scanned, since ${day(r.created_at, ctx.zone)}` })),
			{ empty: 'No audit is open.', all: '/p/audits' }
		);
	} }
];
