// The online shop in the reports (opencinecheck.com/docs/plugins/dashboards).
import type { Dimension, Figure, Report } from '../../lib/plugin-api.ts';
import { MISSED } from './missed.ts';
import { span } from '../../lib/figure-names.ts';

const STATE: Record<string, string> = {
	held: 'To confirm', requested: 'To approve', confirmed: 'Confirmed', declined: 'Declined', expired: 'Never confirmed',
	cancelled: 'Cancelled', let_go: 'Let go, not paid', paid_late: 'Paid too late', late_done: 'Paid too late, sorted out'
};
/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [{ key: 'missed', label: 'Words searched for', names: async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: k }])) }, { key: 'order_state', label: 'What became of it', names: async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: STATE[k] ?? k }])) }];
/** What it counts. */
export const figures: Figure[] = [
	{ key: 'orders', section: 'sales', label: 'Online orders', about: 'Sent from the online shop in these days.', good: 'up', by: ['booking', 'order_state', 'weekday', 'hour'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; booking_id: number; status: string }>(
			'SELECT created_at AS at, booking_id, status FROM p_storefront_orders WHERE created_at >= ? AND created_at < ?', ...span(ctx)
		)).map((r) => ({ at: r.at, value: 1, in: { booking: r.booking_id, order_state: r.status } })) },
	{ key: 'missed', section: 'sales', label: 'Searches that found nothing', about: 'What visitors looked for on the shop that isn’t on it. One place counts once a day. Kept for 90 days.', good: 'down', by: ['missed'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; words: string; looked: number }>(
			`SELECT last_at AS at, words, looked FROM ${MISSED} WHERE last_at >= ? AND last_at < ?`, ...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.looked), in: { missed: r.words } })) }
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'orders', section: 'sales', title: 'Online orders', about: 'What came in through the shop, and what became of it.', words: 'website shop storefront web', figures: ['orders'],
		parts: [
			{ title: 'What became of them', figure: 'orders', by: 'order_state' },
			{ title: 'Searched for, and not on the shop', figure: 'missed', by: 'missed' },
			{ title: 'Orders by day of the week', figure: 'orders', by: 'weekday' }, { title: 'Orders by hour', figure: 'orders', by: 'hour' }
		] }
];
