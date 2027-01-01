// Service and repairs in the reports (opencinecheck.com/docs/plugins/dashboards).
import type { Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { span } from '../../lib/figure-names.ts';

const logged = async (ctx: FigureContext, kind: 'service' | 'repair') => [
	...(await ctx.db.all<{ at: string; item_id: number; by_staff: number | null }>(
		'SELECT at, item_id, by_staff FROM p_maintenance_log WHERE kind = ? AND at >= ? AND at < ?', kind, ...span(ctx)
	)).map((r) => ({ at: r.at, value: 1, in: { item: r.item_id, staff: r.by_staff } })),
	...(await ctx.db.all<{ at: string; by_staff: number | null }>(
		'SELECT at, by_staff FROM p_maintenance_kit_log WHERE kind = ? AND at >= ? AND at < ?', kind, ...span(ctx)
	)).map((r) => ({ at: r.at, value: 1, in: { item: null, staff: r.by_staff } }))
];
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'services', section: 'care', label: 'Services done', about: 'Written in the service log in these days, for items and kits.',
		good: 'up', by: ['item', 'staff', 'weekday'], load: (ctx) => logged(ctx, 'service')
	},
	{ key: 'repairs', section: 'care', label: 'Repairs done', about: 'Written in the service log in these days as a repair.', by: ['item', 'staff', 'weekday'], load: (ctx) => logged(ctx, 'repair') },
	{
		key: 'waiting', section: 'care', label: 'In maintenance now', about: 'Items that can’t go out until somebody has seen to them.',
		now: true, good: 'down', by: ['item'],
		load: async (ctx) => (await ctx.db.all<{ id: number }>(`SELECT id FROM items WHERE status = 'maintenance'`)).map((r) => ({ value: 1, in: { item: r.id } }))
	}
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'service', section: 'care', title: 'Service and repairs', about: 'What was looked after, by whom, and what is still on the bench.', words: 'maintenance workshop technician bench', figures: ['services', 'repairs', 'waiting'],
		parts: [
			{ title: 'Repairs by model', figure: 'repairs', by: 'model' }, { title: 'Services by category', figure: 'services', by: 'category' },
			{ title: 'Services by staff member', figure: 'services', by: 'staff' },
			{ title: 'In maintenance by category', figure: 'waiting', by: 'category' }
		] }
];
