// Productions in the reports (opencinecheck.com/docs/plugins/dashboards).
import type { Dimension, Figure, Report } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';

/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [
	{ key: 'production', label: 'Production', names: namesFrom('SELECT id, title AS label FROM p_productions_items WHERE id IN (?)', (id) => `/p/productions/view?id=${id}`) },
	{
		key: 'answer', label: 'Where it stands',
		names: async () => ({ submitted: { label: 'To approve' }, approved: { label: 'Approved' }, returned: { label: 'Sent back' }, withdrawn: { label: 'Withdrawn' } })
	}
];
/** What it counts. */
export const figures: Figure[] = [
	{ key: 'sent', section: 'bookings', label: 'Productions sent in', about: 'Sent for approval in these days.', good: 'up', by: ['production', 'answer', 'borrower', 'weekday'], load: async (ctx) =>
		(await ctx.db.all<{ id: number; at: string; status: string; borrower_id: number }>(
			'SELECT id, created_at AS at, status, borrower_id FROM p_productions_items WHERE created_at >= ? AND created_at < ?', ...span(ctx)
		)).map((r) => ({ at: r.at, value: 1, in: { production: r.id, answer: r.status, borrower: r.borrower_id } })) },
	{ key: 'approval_days', section: 'bookings', label: 'Days until answered', about: 'From sent in to approved or sent back, on average, for those answered in these days.', unit: 'days', average: true, good: 'down', by: ['production', 'answer', 'borrower'], load: async (ctx) =>
		(await ctx.db.all<{ id: number; at: string; created_at: string; status: string; borrower_id: number }>(
			`SELECT id, decided_at AS at, created_at, status, borrower_id FROM p_productions_items WHERE status IN ('approved', 'returned') AND decided_at >= ? AND decided_at < ?`,
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Math.max(0, Date.parse(r.at) - Date.parse(r.created_at)) / 864e5, of: 1, in: { production: r.id, answer: r.status, borrower: r.borrower_id } })) }
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'productions', section: 'bookings', title: 'Productions', about: 'How many were sent in, where they stand, and how long an answer takes.', words: 'approval film project proposals', figures: ['sent', 'approval_days'],
		parts: [
			{ title: 'Where they stand', figure: 'sent', by: 'answer' }, { title: 'Sent in by {group}', figure: 'sent', by: 'group' },
			{ title: 'Days until answered, by {group}', figure: 'approval_days', by: 'group' }
		] }
];
