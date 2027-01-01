// Rooms in the reports (opencinecheck.com/docs/plugins/dashboards).
import type { Dimension, Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';

const held = (ctx: FigureContext) =>
	ctx.db.all<{ at: string; end_at: string; room_id: number; borrower_id: number | null }>(
		`SELECT start_at AS at, end_at, room_id, borrower_id FROM p_rooms_requests WHERE status = 'approved' AND start_at >= ? AND start_at < ?`,
		...span(ctx)
	);
const WAYS = ['room', 'borrower', 'weekday', 'hour'];
/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [{ key: 'room', label: 'Room', names: namesFrom('SELECT id, name AS label FROM p_rooms_rooms WHERE id IN (?)') }];
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'hours', section: 'places', label: 'Hours rooms were booked', about: 'Approved room bookings that begin in these days.',
		unit: 'hours', good: 'up', by: WAYS,
		load: async (ctx) => (await held(ctx)).map((r) => ({ at: r.at, value: (Date.parse(r.end_at) - Date.parse(r.at)) / 36e5, in: { room: r.room_id, borrower: r.borrower_id } }))
	},
	{
		key: 'booked', section: 'places', label: 'Room bookings', about: 'How many approved ones begin in these days.', good: 'up', by: WAYS,
		load: async (ctx) => (await held(ctx)).map((r) => ({ at: r.at, value: 1, in: { room: r.room_id, borrower: r.borrower_id } }))
	},
	{ key: 'refused', section: 'places', label: 'Room requests refused', about: 'Requests for these days that were denied: a sign that there is too little room.', good: 'down', by: ['room', 'borrower', 'weekday'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; room_id: number; borrower_id: number | null }>(
			`SELECT start_at AS at, room_id, borrower_id FROM p_rooms_requests WHERE status = 'denied' AND start_at >= ? AND start_at < ?`,
			...span(ctx)
		)).map((r) => ({ at: r.at, value: 1, in: { room: r.room_id, borrower: r.borrower_id } })) }
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'rooms', section: 'places', title: 'Rooms', about: 'Which rooms are used, when, and by whom.', words: 'studio stage occupancy space', figures: ['hours', 'booked', 'refused'],
		parts: [
			{ title: 'Hours by room', figure: 'hours', by: 'room' },
			{ title: 'Room bookings by day of the week', figure: 'booked', by: 'weekday' },
			{ title: 'Hours by {borrower}', figure: 'hours', by: 'borrower' }
		] }
];
