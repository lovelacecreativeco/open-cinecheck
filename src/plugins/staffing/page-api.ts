// The staffing schedule in the API (src/lib/page-api.ts): the same buttons as its page.
import { nullable, S } from '../../lib/api-kit.ts';
import { dayBox, idBox, oneBox, textBox, wholeBox, yesBox, type PageApi } from '../../lib/page-api.ts';
import { KINDS } from './leave.ts';

const minutes = 'Minutes after midnight, in half hours: 540 is 9:00.';
export const pageApi: PageApi = {
	scope: 'schedule',
	scopes: [
		{ key: 'schedule:read', label: 'Read the staffing schedule', hint: 'Who works where and when, each week.', permission: 'staffing.use' },
		{ key: 'schedule:manage', label: 'Change the staffing schedule', hint: 'Shifts that aren’t published are seen by administrators only.', permission: 'staffing.admin' },
		{ key: 'time-off:read', label: 'Read time off', hint: 'Who is away or asks to be, what for, and their note.', permission: 'staffing.admin' },
		{ key: 'time-off:write', label: 'Ask for time off', hint: 'For whoever the key acts as.', permission: 'staffing.use' },
		{ key: 'time-off:manage', label: 'Answer time off', hint: 'Approve and decline it, and write it down for anybody.', permission: 'staffing.admin' }
	],
	records: [
		{
			schema: 'ScheduledShift', word: 'shift', table: 'p_staffing_shifts', path: '/schedule', where: 't.published = 1',
			fields: {
				staff_id: ['t.staff_id', S.id], place: ['t.place', S.str], weekday: ['t.weekday', { ...S.int, description: '1 is Monday, 7 is Sunday.' }],
				start_minute: ['t.start_min', { ...S.int, description: minutes }], end_minute: ['t.end_min', S.int]
			},
			list: {
				op: 'listScheduledShifts', summary: 'List the published schedule', description: 'It repeats each week.',
				only: { staff_id: { sql: 't.staff_id = ?', param: { type: 'integer', description: 'Only this person’s.' } } }
			}
		},
		{
			schema: 'TimeOff', word: 'request for time off', table: 'p_staffing_leave', path: '/time-off', scope: 'time-off', permission: 'staffing.admin',
			fields: {
				staff_id: ['t.staff_id', S.id], name: ['(SELECT s.name FROM staff s WHERE s.id = t.staff_id)', S.str],
				kind: ['t.kind', { type: 'string', enum: Object.keys(KINDS) }], from: ['t.from_on', { type: 'string', format: 'date' }], to: [
					't.to_on', { type: 'string', format: 'date', description: 'The last day, counted in.' }
				],
				days: ['t.days', { ...S.int, description: 'How many of them the schedule has.' }], note: ['t.note', S.str],
				status: ['t.status', { type: 'string', enum: ['asked', 'approved', 'declined', 'cancelled'] }], answer: ['t.answer', S.str],
				asked_at: ['t.asked_at', S.time], decided_at: ['t.decided_at', nullable(S.time)]
			},
			list: {
				op: 'listTimeOff', summary: 'List time off', description: 'Who is away and who asks to be. For administrators, as the note is.',
				only: {
					status: { sql: 't.status = ?', param: { type: 'string', values: ['asked', 'approved', 'declined', 'cancelled'], description: 'Only these.' } },
					staff_id: { sql: 't.staff_id = ?', param: { type: 'integer', description: 'Only this person’s.' } },
					from: { sql: 't.to_on >= ?', param: { type: 'string', format: 'date', description: 'Only what goes on to this day or later.' } },
					to: { sql: 't.from_on <= ?', param: { type: 'string', format: 'date', description: 'Only what begins on this day or before.' } }
				}
			},
			get: { op: 'getTimeOff', summary: 'One request for time off' }
		}
	],
	acts: [
		{
			op: 'addScheduledShift', path: '/schedule', page: 'schedule', action: 'addShift', summary: 'Put a shift on the schedule',
			description: 'A draft until the schedule is published.',
			takes: {
				staff_id: idBox('who', '', true), place: textBox('place', 20, 'The place’s key: counter, or a lab’s.', true),
				weekday: wholeBox('day', 1, 7, '1 is Monday, 7 is Sunday.', true), start_minute: wholeBox('start', 0, 1440, minutes, true),
				end_minute: wholeBox('end', 0, 1440, minutes, true)
			}
		},
		{
			op: 'removeScheduledShift', method: 'DELETE', path: '/schedule/{id}', page: 'schedule', action: 'removeShift', id: 'id',
			idOf: 'The shift.', summary: 'Take a shift off the schedule', undoes: true
		},
		{
			op: 'moveScheduledShift', path: '/schedule/{id}/give', page: 'schedule', action: 'moveShift', id: 'id', idOf: 'The shift.',
			summary: 'Give a shift to somebody else', description: 'Refused when they work somewhere else then, or have too many hours.', takes: {
				staff_id: idBox('who', 'Who takes it.', true)
			}, undoes: true
		},
		{
			op: 'askTimeOff', path: '/time-off', page: 'leave', action: 'ask', summary: 'Ask for time off', description: 'Or write down what was settled: an administrator’s key, with `approved`.', scope: 'time-off',
			takes: {
				staff_id: idBox('who', 'Whose; left out, your own.'), from: dayBox('from', 'The first day.', true), to: dayBox('to', 'The last day; left out, one day.'),
				kind: oneBox('kind', Object.keys(KINDS), 'What for.'), note: textBox('note', 300), approved: yesBox('approved', 'Approve it now.')
			},
			answers: 'TimeOff', which: 'made'
		},
		{
			op: 'approveTimeOff', path: '/time-off/{id}/approve', page: 'leave', action: 'approve', id: 'id', idOf: 'The request.',
			summary: 'Approve time off', takes: { answer: textBox('answer', 300, 'A few words to them.') }, answers: 'TimeOff', scope: 'time-off'
		},
		{
			op: 'declineTimeOff', path: '/time-off/{id}/decline', page: 'leave', action: 'decline', id: 'id', idOf: 'The request.',
			summary: 'Decline time off', takes: { answer: textBox('answer', 300, 'A few words to them.') }, answers: 'TimeOff', scope: 'time-off',
			undoes: true
		},
		{
			op: 'cancelTimeOff', path: '/time-off/{id}/cancel', page: 'leave', action: 'cancel', id: 'id', idOf: 'The request.',
			summary: 'Take time off back', answers: 'TimeOff', scope: 'time-off', undoes: true
		},
		{ op: 'publishSchedule', path: '/schedule/publish', page: 'schedule', action: 'publish', summary: 'Publish the schedule', description: 'Everyone sees their shifts.', undoes: true }
	]
};
