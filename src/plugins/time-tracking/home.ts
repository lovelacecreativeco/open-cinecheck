// The time clock's widgets for Home: who is clocked in and your own hours this week.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { dayAt, startOfDay } from '../../lib/format.ts';
import { listOf } from '../home-kit.ts';
import { timeOnly, toDay } from '../kit.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'in_now', title: 'Clocked in now', about: 'Who of the staff is clocked in, and since when.', group: 'crew', icon: 'clock', permission: 'time-tracking.admin', async load(ctx) {
		const rows = await ctx.db.all<{ name: string; in_at: string }>(
			'SELECT st.name, s.in_at FROM p_time_tracking_shifts s JOIN staff st ON st.id = s.staff_id WHERE s.out_at IS NULL AND s.removed_at IS NULL ORDER BY s.in_at LIMIT 200'
		);
		return listOf(ctx, 'Clocked in now', rows.map((r) => ({ text: r.name, note: `since ${timeOnly(r.in_at, ctx.zone)}` })), { empty: 'Nobody is clocked in.', all: '/p/time-tracking/hours' });
	} },
	{ key: 'my_week', title: 'Your hours this week', about: 'What you have worked since Monday, and whether you are clocked in.', group: 'crew', icon: 'clock', sizes: ['quarter', 'third', 'sixth'], async load(ctx) {
		const [y, m, d] = toDay(ctx.now, ctx.zone).split('-').map(Number), back = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7, monday = back ? dayAt(ctx.now, -back, 0) : startOfDay(ctx.now);
		const rows = await ctx.db.all<{ in_at: string; out_at: string | null }>(
			'SELECT in_at, out_at FROM p_time_tracking_shifts WHERE staff_id = ? AND removed_at IS NULL AND (out_at IS NULL OR out_at > ?)',
			ctx.staffId, monday.toISOString()
		);
		const min = Math.round(rows.reduce((s, r) => s + Math.max(0, +(r.out_at ? new Date(r.out_at) : ctx.now) - Math.max(+new Date(r.in_at), +monday)), 0) / 60_000), open = rows.find((r) => !r.out_at);
		return { number: { value: `${Math.floor(min / 60)} h ${min % 60} min`, hint: open ? `Clocked in since ${timeOnly(open.in_at, ctx.zone)}` : 'Not clocked in', href: '/p/time-tracking' } };
	} }
];
