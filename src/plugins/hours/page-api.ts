// Closures and “back in a moment” in the API (src/lib/page-api.ts): the same buttons as the page.
import { fault, nullable, S } from '../../lib/api-kit.ts';
import { dayBox, textBox, wholeBox, yesBox, type PageApi } from '../../lib/page-api.ts';

const HM = 'Hours and minutes, like 13:30. Left out: all day.';
export const pageApi: PageApi = {
	scope: 'hours',
	scopes: [
		{ key: 'hours:read', label: 'Read the days you are closed', hint: 'With why.', permission: 'hours.use' },
		{ key: 'hours:write', label: 'Say you are back in a moment', hint: 'A line on the home page, for a while.', permission: 'hours.use' },
		{ key: 'hours:manage', label: 'Close and open days', hint: 'Bookings that fall on one have to move.', permission: 'hours.admin' }
	],
	records: [
		{
			schema: 'Closure', word: 'closure', table: 'p_hours_closures', path: '/closures', fields: {
				date: ['t.date', { type: 'string', format: 'date' }], from: ['t.from_time', { ...nullable(S.str), description: 'Null: all day.' }],
				to: ['t.to_time', nullable(S.str)], name: ['t.name', S.str]
			},
			list: { op: 'listClosures', summary: 'List the days you are closed' }
		}
	],
	acts: [
		{
			op: 'addClosure', path: '/closures', page: '', action: 'close', summary: 'Close on a day', description: 'When bookings fall on it, it is refused until you send `anyway`.', answers: 'Closure', which: 'made',
			takes: {
				date: dayBox('date', '', true), name: textBox('name', 80, 'Why.', true), from: textBox('from', 5, HM), to: textBox('to', 5),
				anyway: yesBox('sure', 'Close though bookings fall on it.'), email: yesBox('email', 'Tell the people whose bookings move.')
			},
			look: (r) => (/[?&]close=1/.test(String(r.redirect ?? '')) ? fault(409, 'refused', 'Bookings fall on that time. Send `anyway` to close all the same.', 'anyway') : null)
		},
		{ op: 'removeClosure', method: 'DELETE', path: '/closures/{id}', page: '', action: 'reopen', id: 'id', idOf: 'The closure.', summary: 'Open again on a day', undoes: true },
		{
			op: 'backInAMoment', path: '/back-in-a-moment', page: '', action: 'away',
			summary: 'Say on the home page that you are back in a moment',
			takes: { minutes: { ...wholeBox('minutes', 0, 60, '', true), schema: { type: 'integer', enum: [0, 5, 10, 15, 20, 30, 45, 60], description: '0 takes the line away.' } } },
			undoes: true
		}
	]
};
