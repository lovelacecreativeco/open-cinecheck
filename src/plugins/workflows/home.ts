// Workflows' widgets for Home: the ones you start by hand, and runs that failed.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { when } from '../kit.ts';
import { buttonsFor } from './starts.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'by_hand', title: 'Start a workflow', about: 'The workflows that begin when you press them.', group: 'workflows', icon: 'bolt', sizes: ['third', 'half'], async load(ctx) {
		return {
			rows: (await buttonsFor(ctx, '')).slice(0, ctx.rows).map((f) => ({ text: f.name, href: `/p/workflows/start?id=${f.id}` })),
			empty: 'No workflow starts by hand yet.', links: [{ label: 'All workflows', href: '/p/workflows' }]
		};
	} },
	{ key: 'failed', title: 'Workflow runs that failed', about: 'Runs from the last 7 days that stopped with an error, the newest first.', group: 'workflows', icon: 'alert', permission: 'workflows.admin', async load(ctx) {
		const rows = await ctx.db.all<{ id: number; name: string; error: string; at: string }>(
			"SELECT r.id, f.name, r.error, coalesce(r.ended_at, r.created_at) AS at FROM p_workflows_runs r JOIN p_workflows_flows f ON f.id = r.flow_id WHERE r.status IN ('failed', 'unsure') AND r.created_at > ? ORDER BY r.id DESC LIMIT 200",
			new Date(ctx.now.getTime() - 7 * 864e5).toISOString()
		);
		return listOf(
			ctx, 'Workflow runs that failed',
			rows.map((r) => ({ text: r.name, href: `/p/workflows/run?id=${r.id}`, note: `${when(r.at, ctx.zone)}${r.error ? `: ${r.error.slice(0, 120)}` : ''}` })),
			{ empty: 'No run failed in the last 7 days.', all: '/p/workflows/runs' }
		);
	} }
];
