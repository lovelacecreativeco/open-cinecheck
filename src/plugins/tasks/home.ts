// Tasks' widgets for Home: what is mine, and what nobody has taken.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { day, toDay } from '../kit.ts';
import { HOME, tasksWhere } from './store.ts';

const widget = (key: string, title: string, about: string, where: string, mine: boolean, all: string, empty: string): HomeWidget => ({
	key, title, about, group: 'crew', icon: 'hands',
	async load(ctx) {
		const today = toDay(ctx.now, ctx.zone), rows = await tasksWhere(ctx.db, `t.done_at IS NULL AND ${where}`, mine ? [ctx.staffId] : [], 200);
		return listOf(ctx, title, rows.map((t) => ({
			text: t.title, href: `${HOME}/task?id=${t.id}`, ...(t.due_on
				? { note: t.due_on < today ? `Late: ${day(`${t.due_on}T12:00:00Z`, 'UTC')}` : t.due_on === today ? 'Today' : day(`${t.due_on}T12:00:00Z`, 'UTC') }
				: {})
		})), { empty, all });
	}
});
export const homeWidgets: HomeWidget[] = [
	widget('mine', 'My tasks', 'What you have to do, the soonest due first.', 't.staff_id = ?', true, HOME, 'Nothing for you to do.'),
	widget('open', 'Tasks nobody has', 'Tasks that aren’t anybody’s yet.', 't.staff_id IS NULL', false, `${HOME}?show=nobody`, 'Every task has somebody.')
];
