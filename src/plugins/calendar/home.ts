// The calendar's widget for Home: the day ahead in order, pickups and returns together.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { dayAt } from '../../lib/format.ts';
import { listOf } from '../home-kit.ts';
import { timeOnly } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'agenda', title: 'The day, hour by hour', about: 'What goes out and comes back, in the order it happens.', group: 'planning', icon: 'calendar', choices: [
		{ key: 'today', label: 'Today' }, { key: 'tomorrow', label: 'Tomorrow' }
	], async load(ctx) {
		const t = ctx.choice === 'tomorrow' ? 1 : 0, from = t ? dayAt(ctx.now, 1, 0).toISOString() : ctx.now.toISOString(), to = dayAt(ctx.now, t + 1, 0).toISOString();
		const rows = await ctx.db.all<{ id: number; name: string; at: string; way: string }>(
			"SELECT * FROM (SELECT b.id, br.name, b.pickup_at AS at, 'out' AS way FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.status = 'reserved' AND b.pickup_at >= ? AND b.pickup_at < ? UNION ALL SELECT b.id, br.name, b.return_at AS at, 'back' AS way FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.status IN ('reserved', 'out') AND b.return_at >= ? AND b.return_at < ?) AS x ORDER BY at, id LIMIT 500",
			from, to, from, to
		);
		return listOf(
			ctx, t ? 'Tomorrow, hour by hour' : 'The rest of today',
			rows.map((r) =>
				({
					ref: timeOnly(r.at, ctx.zone), text: r.name, href: `/admin/bookings/${r.id}`,
					badge: r.way === 'out' ? { text: 'Pickup', tone: 'info' as const } : { text: 'Return', tone: 'ok' as const }
				})),
			{ empty: 'Nothing more is planned.', all: '/p/calendar' }
		);
	} }
];
