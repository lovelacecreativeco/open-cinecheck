// Projects' widgets for Home: the projects under way and the day's deliveries and collections.
import type { HomeWidget, PluginDb } from '../../lib/plugin-api.ts';
import { dayAt, startOfDay } from '../../lib/format.ts';
import { AHEAD, daysOf, listOf } from '../home-kit.ts';
import { day, timeOnly, when } from '../kit.ts';

/** `words` says a status in the program's own words, and whether it still counts as under way. */
export const homeWidgets = (words: (key: string, settings: Record<string, unknown>) => { text: string; over: boolean }): HomeWidget[] => [
	{ key: 'active', title: 'Projects under way', about: 'Projects that aren’t finished, the newest first, with where each stands.', group: 'planning', icon: 'film', async load(ctx) {
		const rows = (await ctx.db.all<{ id: number; name: string; status: string; jobs: number }>(
			'SELECT p.id, p.name, p.status, (SELECT count(*) FROM p_projects_jobs j WHERE j.project_id = p.id) AS jobs FROM p_projects_projects p ORDER BY p.id DESC LIMIT 1000'
		)).map((r) => ({ ...r, is: words(r.status, ctx.settings) })).filter((r) => !r.is.over);
		return listOf(
			ctx, 'Projects under way',
			rows.map((r) => ({ text: r.name, href: `/p/projects/project?id=${r.id}`, note: `${r.jobs} ${Number(r.jobs) === 1 ? 'job' : 'jobs'}`, badge: { text: r.is.text, tone: 'info' as const } })),
			{ empty: 'No project is under way.', all: '/p/projects' }
		);
	} },
	runs('delivery', 'Deliveries', 'out'), runs('collection', 'Collections', 'back')
];
function runs(kind: 'delivery' | 'collection', title: string, way: string): HomeWidget {
	return { key: kind, title, about: `Gear to drive ${way}, by time, with the driver.`, group: 'planning', icon: kind === 'delivery'
		? 'checkout'
		: 'checkin', choices: [AHEAD[1], AHEAD[0], AHEAD[2]], async load(ctx) {
		const n = daysOf(ctx, 1), rows = await list(ctx.db, kind, startOfDay(ctx.now).toISOString(), dayAt(ctx.now, n, 0).toISOString());
		return listOf(
			ctx, n === 1 ? `${title} today` : title,
			rows.map((r) =>
				({
					ref: `#${r.booking_id}`, text: r.address.split('\n')[0].slice(0, 80), href: `/p/projects/job?booking=${r.booking_id}`,
					note: `${n === 1 ? timeOnly(r.starts_at, ctx.zone) : when(r.starts_at, ctx.zone)}, ${r.driver ?? 'no driver yet'}`,
					...(r.status === 'done' ? { badge: { text: 'Done', tone: 'ok' as const } } : {})
				})),
			{ empty: n === 1 ? `None on ${day(ctx.now, ctx.zone)}.` : 'None in these days.', all: '/p/projects/runs' }
		);
	} };
}
const list = (db: PluginDb, kind: string, from: string, to: string) =>
	db.all<{ booking_id: number; address: string; starts_at: string; status: string; driver: string | null }>(
		"SELECT d.booking_id, d.address, d.starts_at, d.status, st.name AS driver FROM p_projects_deliveries d LEFT JOIN staff st ON st.id = d.driver_id WHERE d.kind = ? AND d.status <> 'cancelled' AND d.starts_at >= ? AND d.starts_at < ? ORDER BY d.starts_at LIMIT 500",
		kind, from, to
	);
