// Rooms and who has them in the API (src/lib/page-api.ts): the same buttons as the pages.
import { nullable, S } from '../../lib/api-kit.ts';
import { idBox, textBox, timeBox, yesBox, type PageApi } from '../../lib/page-api.ts';

const STATES = ['pending', 'approved', 'denied', 'cancelled'], one = { id: 'id', idOf: 'The room booking.', answers: 'RoomBooking', undoes: true };
export const pageApi: PageApi = {
	scope: 'rooms',
	scopes: [
		{ key: 'rooms:read', label: 'Read rooms and their bookings', hint: 'Who has which room, when and what for.', permission: 'rooms.use' },
		{ key: 'rooms:write', label: 'Ask for a room', hint: 'And cancel what was asked for.', permission: 'rooms.use' },
		{ key: 'rooms:manage', label: 'Say yes or no to rooms, and add them', hint: 'With this a request is booked at once.', permission: 'rooms.admin' }
	],
	records: [
		{
			schema: 'Room', word: 'room', table: 'p_rooms_rooms', path: '/rooms',
			fields: { name: ['t.name', S.str], notes: ['t.notes', S.str], active: ['t.active', { ...S.yes, description: 'false: taken out of use.' }] },
			list: { op: 'listRooms', summary: 'List rooms' }, get: { op: 'getRoom', summary: 'One room' }
		},
		{
			schema: 'RoomBooking', word: 'room booking', table: 'p_rooms_requests', path: '/room-bookings',
			fields: {
				room_id: ['t.room_id', S.id], room: ['(SELECT r.name FROM p_rooms_rooms r WHERE r.id = t.room_id)', S.str],
				borrower_id: ['t.borrower_id', nullable(S.id)], who: ['t.who', S.str], purpose: ['t.purpose', S.str],
				start_at: ['t.start_at', S.time], end_at: ['t.end_at', S.time], status: ['t.status', { type: 'string', enum: STATES }],
				created_at: ['t.created_at', S.time]
			},
			list: {
				op: 'listRoomBookings', summary: 'List room bookings and requests',
				only: {
					status: { sql: 't.status = ?', param: { type: 'string', values: STATES, description: 'Only these.' } },
					room_id: { sql: 't.room_id = ?', param: { type: 'integer', description: 'Only this room’s.' } }
				}
			},
			get: { op: 'getRoomBooking', summary: 'One room booking' }
		}
	],
	acts: [
		{
			op: 'bookRoom', path: '/room-bookings', page: '', action: 'request', summary: 'Ask for a room',
			description: 'Booked at once when an administrator asks, else it waits for one. Say who it is for: a borrower, or a name.',
			takes: {
				room_id: idBox('room', '', true), start_at: timeBox('start', '', true), end_at: timeBox('end', '', true),
				borrower_id: idBox('borrower'), who: textBox('who', 120, 'A name, for somebody who isn’t in the list.'),
				purpose: textBox('purpose', 200)
			},
			answers: 'RoomBooking', which: 'made'
		},
		{ op: 'approveRoomBooking', path: '/room-bookings/{id}/approve', page: '', action: 'approve', summary: 'Say yes to a room request', ...one },
		{ op: 'denyRoomBooking', path: '/room-bookings/{id}/deny', page: '', action: 'deny', summary: 'Turn a room request down', ...one },
		{ op: 'cancelRoomBooking', path: '/room-bookings/{id}/cancel', page: '', action: 'cancel', summary: 'Cancel a room booking', ...one },
		{
			op: 'addRoom', path: '/rooms', page: 'manage', action: 'add', summary: 'Add a room',
			takes: { name: textBox('name', 80, '', true), notes: textBox('notes', 200) }, answers: 'Room', which: 'made'
		},
		{
			op: 'updateRoom', method: 'PATCH', path: '/rooms/{id}', page: 'manage', action: 'rename', id: 'id', idOf: 'The room.', summary: 'Change a room’s name or notes', description: 'What you leave out stays as it is.',
			takes: { name: textBox('name', 80), notes: textBox('notes', 200) }, answers: 'Room', undoes: true,
			async fill(ctx, id, sent) {
				const r = await ctx.db.get<{ name: string }>('SELECT name FROM p_rooms_rooms WHERE id = ?', id ?? 0);
				return { ...(r ? { name: r.name } : {}), ...(sent.notes === '' ? { clear_notes: 'yes' } : {}) };
			}
		},
		{
			op: 'setRoomInUse', path: '/rooms/{id}/in-use', page: 'manage', action: 'toggle', id: 'id', idOf: 'The room.',
			summary: 'Take a room out of use, or put it back', takes: { in_use: { ...yesBox('on', ''), required: true } },
			join: (sent) => ({ on: sent.in_use ? 'yes' : 'no' }), answers: 'Room', undoes: true
		},
		{ op: 'deleteRoom', method: 'DELETE', path: '/rooms/{id}', page: 'manage', action: 'remove', id: 'id', idOf: 'The room.', summary: 'Delete a room nobody ever booked', undoes: true }
	]
};
