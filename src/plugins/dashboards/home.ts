// Any figure from the reports on somebody's Home: as one number, or drawn over time.
import type { HomeWidget, HookContext, WidgetContext } from '../../lib/plugin-api.ts';
import { bodyOf } from './boards.ts';

/** How one is shown on Home, in the corner of the widget. */
const CHOICES = [
	{ key: 'over-30', label: '30 days, drawn' }, { key: 'over-365', label: 'A year, drawn' }, { key: 'number-1', label: 'Today' },
	{ key: 'number-7', label: 'Last 7 days' }, { key: 'number-30', label: 'Last 30 days' }, { key: 'number-this_month', label: 'This month' },
	{ key: 'number-this_year', label: 'This year' }
];
/** One widget for each figure this person may see. */
export async function homeWidgets(ctx: HookContext): Promise<HomeWidget[]> {
	const reports = ctx.staffId ? await ctx.core.reports?.(ctx.staffId) : null;
	return (reports?.figures() ?? []).map((f) => ({
		key: f.key.replace('.', '--'), title: f.label, about: f.about, group: 'reports' as const, icon: 'chart' as const, slow: true, sizes: f.now
			? ['quarter', 'third', 'sixth', 'half'] as const
			: ['half', 'third', 'quarter', 'sixth', 'full'] as const, ...(f.now ? {} : { choices: CHOICES }), permission: 'reports',
		async load(c: WidgetContext) {
			const [kind, span] = (c.choice ?? 'number-30').split('-'), k = f.key.replace('.', '--');
			return bodyOf(c, reports!, `${f.now ? 'number' : kind}.${k}`, { choice: 'area', rows: c.rows, ask: { span }, query: f.now ? '' : `span=${span}` });
		}
	})) as unknown as HomeWidget[];
}
