// The staffing schedule's widgets for Home: who is on today, your own shifts, and where nobody covers.
import type { HomeWidget, WidgetContext } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { clock, DAY_NAMES } from './schedule.ts';
import { local, places } from './week.ts';

type Row = { staff_id: number; place: string; weekday: number; start_min: number; end_min: number; name: string };
const shifts = (ctx: WidgetContext) =>
	ctx.db.all<Row>(
		'SELECT s.staff_id, s.place, s.weekday, s.start_min, s.end_min, st.name FROM p_staffing_shifts s JOIN staff st ON st.id = s.staff_id WHERE s.published = 1 AND st.removed_at IS NULL ORDER BY s.weekday, s.start_min, st.name'
	);
const named = async (ctx: WidgetContext) => { const all = await places(ctx); return (key: string) => all.find((p) => p.key === key)?.name ?? ''; };

export const homeWidgets: HomeWidget[] = [
	{ key: 'today', title: 'On shift today', about: 'Who the published schedule has on today, where and when.', group: 'crew', icon: 'people', choices: [
		{ key: 'today', label: 'Today' }, { key: 'tomorrow', label: 'Tomorrow' }
	], async load(ctx) {
		const now = local(ctx.now, ctx.zone), day = ctx.choice === 'tomorrow' ? (now.weekday % 7) + 1 : now.weekday, where = await named(ctx), say = ctx.choice === 'tomorrow' ? 'tomorrow' : 'today';
		return listOf(
			ctx, `On shift ${say}`,
			(await shifts(ctx)).filter((s) => s.weekday === day).map((s) =>
				({
					text: s.name, note: `${clock(s.start_min)} to ${clock(s.end_min)}, ${where(s.place)}`,
					...(day === now.weekday && s.start_min <= now.minute && s.end_min > now.minute ? { badge: { text: 'Now', tone: 'ok' as const } } : {})
				})),
			{ empty: `Nobody is on the schedule ${say}.`, all: '/p/staffing' }
		);
	} },
	{ key: 'mine', title: 'Your shifts', about: 'Your own shifts, the next one first.', group: 'crew', icon: 'calendar', sizes: ['third', 'half'], async load(ctx) {
		const now = local(ctx.now, ctx.zone),
			where = await named(ctx),
			ahead = (s: Row) => (s.weekday - now.weekday + (s.weekday === now.weekday && s.end_min <= now.minute ? 7 : 0) + 7) % 7 || (s.weekday === now.weekday && s.end_min <= now.minute ? 7 : 0);
		const mine = (await shifts(ctx)).filter((s) => s.staff_id === ctx.staffId).sort((a, b) => ahead(a) - ahead(b) || a.start_min - b.start_min);
		return {
			rows: mine.slice(0, ctx.rows).map((s) => ({ text: ahead(s) === 0 ? 'Today' : DAY_NAMES[s.weekday], note: `${clock(s.start_min)} to ${clock(s.end_min)}, ${where(s.place)}` })),
			empty: 'You have no shifts on the schedule.', links: [{ label: 'View all', href: '/p/staffing' }]
		};
	} }
];
