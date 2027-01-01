// The waitlist in the reports (opencinecheck.com/docs/plugins/dashboards): what people asked for that wasn't there.
import type { Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { span } from '../../lib/figure-names.ts';

const asked = (ctx: FigureContext) =>
	ctx.db.all<{ at: string; qty: number; status: string; model_id: number | null; borrower_id: number }>(
		'SELECT created_at AS at, qty, status, model_id, borrower_id FROM p_waitlist_entries WHERE created_at >= ? AND created_at < ?',
		...span(ctx)
	);
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'asked', section: 'gear', label: 'Waited for',
		about: 'Pieces somebody put themselves down for in these days because none was free.', by: ['model', 'borrower', 'weekday'],
		load: async (ctx) => (await asked(ctx)).map((r) => ({ at: r.at, value: Number(r.qty), in: { model: r.model_id, borrower: r.borrower_id } }))
	},
	{
		key: 'got_it', section: 'gear', label: 'Who got it in the end',
		about: 'Of the turns asked for in these days, how many became a booking so far.', unit: 'percent', good: 'up',
		by: ['model', 'borrower'],
		load: async (ctx) => (await asked(ctx)).map((r) => ({ at: r.at, value: r.status === 'booked' ? 1 : 0, of: 1, in: { model: r.model_id, borrower: r.borrower_id } }))
	}
];
/** Its reports. */
export const reports: Report[] = [
	{
		key: 'short', section: 'gear', title: 'What there is too little of', about: 'What people waited for: the first things to buy more of.',
		words: 'demand shortage waitlist purchase uncovered', figures: ['asked', 'got_it'],
		parts: [{ title: 'Waited for, by model', figure: 'asked', by: 'model' }, { title: 'Waited for, by category', figure: 'asked', by: 'category' }]
	}
];
