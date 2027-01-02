// Labs in the reports (opencinecheck.com/docs/plugins/dashboards).
import type { Dimension, Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';

const visits = (ctx: FigureContext) =>
	ctx.db.all<{ at: string; out_at: string | null; lab_id: number; borrower_id: number }>(
		'SELECT in_at AS at, out_at, lab_id, borrower_id FROM p_lab_checkin_visits WHERE in_at >= ? AND in_at < ?', ...span(ctx)
	);
const WAYS = ['lab', 'borrower', 'weekday', 'hour'];
/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [{ key: 'lab', label: 'Lab', names: namesFrom('SELECT id, name AS label FROM p_lab_checkin_labs WHERE id IN (?)') }];
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'visits', section: 'places', label: 'Lab visits', about: 'How many times somebody checked in to a lab in these days.', good: 'up',
		by: WAYS, load: async (ctx) => (await visits(ctx)).map((r) => ({ at: r.at, value: 1, in: { lab: r.lab_id, borrower: r.borrower_id } }))
	},
	{
		key: 'hours', section: 'places', label: 'Hours in labs', about: 'From checking in to checking out, for visits that ended.',
		unit: 'hours', good: 'up', by: WAYS,
		load: async (ctx) =>
			(await visits(ctx)).filter((r) => r.out_at).map((r) => ({ at: r.at, value: (Date.parse(r.out_at!) - Date.parse(r.at)) / 36e5, in: { lab: r.lab_id, borrower: r.borrower_id } }))
	},
	{
		key: 'inside', section: 'places', label: 'In a lab now', about: 'Who checked in to a lab and hasn’t checked out yet.', now: true,
		by: ['lab', 'borrower'],
		load: async (ctx) =>
			(await ctx.db.all<{ lab_id: number; borrower_id: number }>(
				'SELECT lab_id, borrower_id FROM p_lab_checkin_visits WHERE out_at IS NULL'
			)).map((r) => ({ value: 1, in: { lab: r.lab_id, borrower: r.borrower_id } }))
	}
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'labs', section: 'places', title: 'Labs', about: 'How busy each lab is, on which days and at what hours.', words: 'attendance visits check-in', figures: ['visits', 'hours', 'inside'],
		parts: [
			{ title: 'Visits by lab', figure: 'visits', by: 'lab' }, { title: 'Visits by hour', figure: 'visits', by: 'hour' },
			{ title: 'Visits by day of the week', figure: 'visits', by: 'weekday' },
			{ title: 'Visits by {borrower}', figure: 'visits', by: 'borrower' }
		] }
];
