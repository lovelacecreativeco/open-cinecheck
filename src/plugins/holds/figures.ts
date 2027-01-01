// Strikes in the reports (opencinecheck.com/docs/plugins/dashboards).
import type { Dimension, Figure, Report } from '../../lib/plugin-api.ts';
import { span } from '../../lib/figure-names.ts';

/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [{
	key: 'strike_kind', label: 'What for',
	names: async () => ({ late: { label: 'Returned late' }, no_show: { label: 'Never picked up' }, manual: { label: 'Given by hand' } })
}];
/** What it counts. */
export const figures: Figure[] = [
	{ key: 'strikes', section: 'people', label: 'Strikes', about: 'Given in these days and not taken back.', good: 'down', by: ['borrower', 'booking', 'strike_kind'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; borrower_id: number; booking_id: number | null; kind: string }>(
			'SELECT at, borrower_id, booking_id, kind FROM p_holds_strikes WHERE removed_at IS NULL AND at >= ? AND at < ?', ...span(ctx)
		)).map((r) => ({ at: r.at, value: 1, in: { borrower: r.borrower_id, booking: r.booking_id, strike_kind: r.kind } })) },
	{ key: 'on_hold', section: 'people', label: 'On hold now', about: '{borrowers} who can’t book or take anything out until their hold ends or is lifted.', now: true, good: 'down', by: ['borrower'], load: async (ctx) =>
		(await ctx.db.all<{ b: number }>(
			'SELECT DISTINCT borrower_id AS b FROM p_holds_holds WHERE lifted_at IS NULL AND (until IS NULL OR until > ?)', ctx.now.toISOString()
		)).map((r) => ({ value: 1, in: { borrower: r.b } })) }
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'strikes', section: 'people', title: 'Holds and strikes', about: 'Who keeps being late or not coming, and who is on hold.', words: 'penalty late no-show blocked', figures: ['strikes', 'on_hold'],
		parts: [
			{ title: 'Strikes by what for', figure: 'strikes', by: 'strike_kind' },
			{ title: 'Strikes by {borrower}', figure: 'strikes', by: 'borrower' }, { title: 'Strikes by {group}', figure: 'strikes', by: 'group' }
		] }
];
