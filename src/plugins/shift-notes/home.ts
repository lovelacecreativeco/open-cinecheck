// Shift notes' widget for Home: what the last shift left for this one.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { when } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'up', title: 'Shift notes', about: 'Notes the staff left for each other that aren’t done.', group: 'crew', icon: 'chat', async load(ctx) {
		const rows = await ctx.db.all<{ body: string; created_at: string; writer: string | null }>(
			'SELECT n.body, n.created_at, st.name AS writer FROM p_shift_notes_notes n LEFT JOIN staff st ON st.id = n.created_by WHERE n.done_at IS NULL AND (n.until_at IS NULL OR n.until_at > ?) ORDER BY n.until_at IS NOT NULL, n.id DESC LIMIT 200',
			ctx.now.toISOString()
		);
		return listOf(
			ctx, 'Shift notes',
			rows.map((r) => ({ text: r.body.length > 160 ? `${r.body.slice(0, 159)}…` : r.body, note: `${r.writer ? `${r.writer}, ` : ''}${when(r.created_at, ctx.zone)}` })),
			{ empty: 'No notes for this shift.', all: '/p/shift-notes' }
		);
	} }
];
