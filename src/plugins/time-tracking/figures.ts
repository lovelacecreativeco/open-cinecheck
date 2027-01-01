// Clocked hours in the reports (opencinecheck.com/docs/plugins/dashboards). Whose hours they are is for whoever may see the time cards.
import type { Dimension, Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';

const shifts = (ctx: FigureContext) =>
	ctx.db.all<{ at: string; out_at: string; staff_id: number }>(
		'SELECT in_at AS at, out_at, staff_id FROM p_time_tracking_shifts WHERE removed_at IS NULL AND out_at IS NOT NULL AND in_at >= ? AND in_at < ?',
		...span(ctx)
	);
/** Whose time card it is: apart from the program's “Staff member”, so that the names need the right to see time cards. */
export const dimensions: Dimension[] = [{ key: 'time_card', label: 'Time card', permission: 'time-tracking.admin', names: namesFrom('SELECT id, name AS label FROM staff WHERE id IN (?)') }];
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'hours', section: 'staff', label: 'Hours clocked',
		about: 'Finished shifts, on the day each began. One nobody clocked out of isn’t in it until it is put right.', unit: 'hours',
		by: ['time_card', 'weekday'],
		load: async (ctx) => (await shifts(ctx)).map((r) => ({ at: r.at, value: (Date.parse(r.out_at) - Date.parse(r.at)) / 36e5, in: { time_card: r.staff_id } }))
	},
	{
		key: 'shifts', section: 'staff', label: 'Shifts clocked', about: 'How many finished shifts began in these days.',
		by: ['time_card', 'weekday'],
		load: async (ctx) => (await shifts(ctx)).map((r) => ({ at: r.at, value: 1, in: { time_card: r.staff_id } }))
	}
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'hours', section: 'staff', title: 'Hours', about: 'How much people worked, and on which days.', words: 'time clock payroll timesheet shifts', figures: ['hours', 'shifts'],
		parts: [{ title: 'Hours by person', figure: 'hours', by: 'time_card' }, { title: 'Hours by day of the week', figure: 'hours', by: 'weekday' }] }
];
