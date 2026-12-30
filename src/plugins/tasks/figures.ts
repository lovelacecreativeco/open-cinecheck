// Tasks in the reports: how many were done, by whom, and how many of them late.
import type { Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { span } from '../../lib/figure-names.ts';
import { toDay } from '../kit.ts';

interface Row { at: string; done_by: number | null; due_on: string | null }
const did = (ctx: FigureContext) => ctx.db.all<Row>('SELECT done_at AS at, done_by, due_on FROM p_tasks_tasks WHERE done_at >= ? AND done_at < ?', ...span(ctx));
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'done', section: 'staff', label: 'Tasks done', about: 'Tasks ticked done in these days. A finished task is kept for a year.',
		good: 'up', by: ['staff', 'weekday'],
		load: async (ctx) => (await did(ctx)).map((r) => ({ at: r.at, value: 1, in: { staff: r.done_by } }))
	},
	{
		key: 'on_time', section: 'staff', label: 'Tasks done in time', about: 'Of the tasks with a day, how many were done on it or before.', unit: 'percent', good: 'up', by: ['staff'],
		load: async (ctx) => (await did(ctx)).filter((r) => r.due_on).map((r) => ({ at: r.at, value: toDay(new Date(r.at), ctx.zone) <= r.due_on! ? 1 : 0, of: 1, in: { staff: r.done_by } }))
	}
];
/** Its report. */
export const reports: Report[] = [{
	key: 'tasks', section: 'staff', title: 'Tasks', about: 'What got done, by whom, and whether it was in time.', words: 'to do chores',
	figures: ['done', 'on_time'], parts: [{ title: 'Tasks done, by person', figure: 'done', by: 'staff' }]
}];
