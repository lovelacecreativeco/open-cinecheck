// Rooms' widgets for Home: the day's rooms and the requests to decide.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { dayAt, startOfDay } from '../../lib/format.ts';
import { AHEAD, daysOf, listOf } from '../home-kit.ts';
import { timeOnly, when } from '../kit.ts';

type Row = { room: string; who: string; start_at: string; end_at: string; purpose: string };
const SELECT = 'SELECT rm.name AS room, r.who, r.start_at, r.end_at, r.purpose FROM p_rooms_requests r JOIN p_rooms_rooms rm ON rm.id = r.room_id';
export const homeWidgets: HomeWidget[] = [
	{ key: 'booked', title: 'Rooms booked', about: 'Who has which room, and when.', group: 'spaces', icon: 'door', choices: [AHEAD[1], AHEAD[0], AHEAD[2]], async load(ctx) {
		const n = daysOf(ctx, 1),
			rows = await ctx.db.all<Row>(
				`${SELECT} WHERE r.status = 'approved' AND r.end_at > ? AND r.start_at < ? ORDER BY r.start_at LIMIT 500`,
				(n === 1 ? startOfDay(ctx.now) : ctx.now).toISOString(), dayAt(ctx.now, n, 0).toISOString()
			);
		return listOf(
			ctx, n === 1 ? 'Rooms booked today' : 'Rooms booked',
			rows.map((r) => ({ text: r.room, note: `${r.who}, ${n === 1 ? timeOnly(r.start_at, ctx.zone) : when(r.start_at, ctx.zone)} to ${timeOnly(r.end_at, ctx.zone)}` })),
			{ empty: 'No room is booked.', all: '/p/rooms' }
		);
	} },
	{ key: 'asked', title: 'Room requests to decide', about: 'Requests nobody has said yes or no to.', group: 'spaces', icon: 'bell', sizes: ['third', 'half'], permission: 'rooms.admin', async load(ctx) {
		const rows = await ctx.db.all<Row>(`${SELECT} WHERE r.status = 'pending' ORDER BY r.start_at LIMIT 500`);
		return listOf(ctx, 'Room requests to decide', rows.map((r) => ({ text: r.room, note: `${r.who}, ${when(r.start_at, ctx.zone)}` })), { empty: 'No request is waiting.', all: '/p/rooms' });
	} }
];
