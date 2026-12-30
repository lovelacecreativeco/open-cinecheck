// Time on bookings: who worked on a booking, how long, and what that cost. A timer or typed minutes; where nobody wrote
// anything, an estimate from their scans. Job profit takes the cost from here (the `bookingCosts` hook).
import type { Plugin } from '../../lib/plugin-api.ts';
import { nullable, S } from '../../lib/api-kit.ts';
import { centsBox, dayBox, idBox, oneBox, textBox, wholeBox, withPageApi, yesBox } from '../../lib/page-api.ts';
import { bookingSums } from './costs.ts';
import { dimensions, figures, reports } from './figures.ts';
import { homeWidgets } from './home.ts';
import { bookingNotice, pages } from './pages.ts';
import { bookingsOf, bookingTime, closeForgotten, HOME, ID, LONG_DAY, migrations, MOST_MINUTES, NOTE, RATE, running, SEE_COST, settleNew, spentWhere, stop, TIME, WORKS } from './store.ts';

const WHO = idBox('who', 'Whose time. Left out, the person who asks; a key has to say.');
const WORK_BOX = oneBox('work', WORKS, 'What was done. Left out when starting, it is guessed from where the booking stands.');
const WHOSE = [{ key: 'person', label: 'Who worked' }, { key: 'work', label: 'What kind of work' }], MINUTES_TOO = [...WHOSE, { key: 'minutes', label: 'How many minutes' }];
const MINUTES = wholeBox('minutes', 0, MOST_MINUTES, 'How many minutes. 0 says that it took no time.', true), NOTE_BOX = textBox('note', NOTE, 'Anything worth saying.');
const LONG_BOX = yesBox('long', `It really was that long: needed when it makes more than ${LONG_DAY} hours in one day for one person.`);

export const bookingTimePlugin: Plugin = withPageApi({
	id: ID,
	name: 'Time on bookings',
	description: 'How long staff worked on each booking, from prep to putting it back, and what that cost. With Job profit it is part of what a booking earned.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	icon: 'clock',
	adds: [
		'A timer on every booking’s page: one press to start, one to stop', 'Minutes typed after the work, for yourself or for somebody who helped',
		'An estimate from scans where nobody wrote anything down', 'What an hour of each person costs, by the hour or by the year, seen only by whoever you choose',
		'Reports: which bookings and gear take the most work, and where paid hours go'
	],
	worksWith: [{ id: 'time-tracking', line: 'clocking out stops a timer, and reports show how many paid hours were on bookings' }],
	migrations,
	permissions: [{ key: SEE_COST, label: 'See and set what staff cost', hint: 'What an hour of each person costs. Whoever sees margins in Job profit sees sums made of it, and could work one out from a booking one person did alone.', admin: true }],
	settings: [
		{ key: 'on_booking', label: 'Show staff time and the timer on a booking’s page', type: 'boolean', default: true },
		{ key: 'average', label: 'Count everybody at the average', type: 'boolean', default: false, hint: 'New time costs the average of what your staff cost, whoever worked. Margins then say nothing about one person’s pay.' },
		{ key: 'break_min', label: 'Minutes between two scans that are a break', type: 'number', default: 20, min: 1, max: 240, hint: 'For estimates from scans: a longer wait isn’t counted as work.' },
		{ key: 'lead_min', label: 'Minutes that count before the first scan', type: 'number', default: 5, min: 0, max: 60, hint: 'For estimates from scans: reading the list, walking over.' },
		{ key: 'guess_min', label: 'Minutes a booking takes, until there are five to go by', type: 'number', default: 0, min: 0, max: 1440, hint: 'For margins before the work is done. 0: they say that the staff time isn’t known yet.' },
		{ key: 'forgot_hours', label: 'End a timer nobody stopped after (hours)', type: 'number', default: 6, min: 0, max: 24, hint: 'It counts nothing until somebody says how long it took. 0 leaves it running.' }
	],
	events: [
		{ type: 'started', label: 'Somebody starts work on a booking (Time on bookings plugin)', actions: ['staff_time_started'], about: 'booking', gives: WHOSE },
		{ type: 'stopped', label: 'Somebody stops work on a booking (Time on bookings plugin)', actions: ['staff_time_stopped'], about: 'booking', gives: MINUTES_TOO },
		{ type: 'added', label: 'Staff time is written on a booking (Time on bookings plugin)', actions: ['staff_time_added'], about: 'booking', gives: MINUTES_TOO },
		{ type: 'changed', label: 'Staff time on a booking is changed (Time on bookings plugin)', actions: ['staff_time_changed'], about: 'booking', gives: MINUTES_TOO },
		{ type: 'removed', label: 'Staff time is taken off a booking (Time on bookings plugin)', actions: ['staff_time_removed'], about: 'booking', gives: MINUTES_TOO },
		{ type: 'forgotten', label: 'A timer nobody stopped is ended (Time on bookings plugin)', actions: ['staff_timer_left_on'], about: 'booking', gives: WHOSE },
		{ type: 'cost_set', label: 'What somebody costs is changed (Time on bookings plugin)', actions: ['staff_cost_set', 'staff_cost_removed'], permission: SEE_COST, gives: [{ key: 'person', label: 'Whose cost' }] }
	],
	menu: [{
		label: 'Time on bookings', href: HOME, group: 'crew', icon: 'clock', words: 'timer labor labour prep hours wages staff cost',
		sub: [{ label: 'My time', href: HOME }, { label: 'What staff cost', href: `${HOME}/costs` }]
	}],
	dimensions, figures, reports, homeWidgets,
	hooks: {
		bookingCosts: (ctx, e) => bookingSums(ctx, e.bookingIds),
		bookingsBehind: (ctx, e) => bookingsOf(ctx.db, e.records.filter((r) => r.kind === 'staff_cost').map((r) => r.id)),
		bookingNotices: (ctx, e) => (ctx.settings.on_booking === false ? [] : bookingNotice(ctx, e)),
		async tick(ctx) {
			await closeForgotten(ctx);
			await settleNew(ctx);
		},
		async waiting(ctx) {
			const mine = ctx.staffRole === 'admin' ? await spentWhere(ctx.db, 't.forgot_at IS NOT NULL') : await spentWhere(ctx.db, 't.forgot_at IS NOT NULL AND t.staff_id = ?', ctx.staffId);
			return mine.length ? { count: mine.length, label: mine.length === 1 ? 'timer nobody stopped' : 'timers nobody stopped', href: HOME } : null;
		},
		async staffHolds(ctx, e) {
			const t = await running(ctx.db, e.staffId);
			return t ? [{ key: 'timer', count: 1, label: `A timer running on #${t.booking_id}`, then: 'end', href: bookingTime(t.booking_id) }] : [];
		},
		async staffLeaves(ctx, e) { if (e.keys.includes('timer')) { const r = await stop({ ...ctx, staffId: e.staffId }, e.staffId); return r.ok ? [r.message] : []; } }
	},
	pages
}, {
	scope: ID,
	scopes: [
		{ key: `${ID}:read`, label: 'Read staff time on bookings', hint: 'Who worked on what, and how long. Not what they cost.', permission: `${ID}.use` },
		{ key: `${ID}:write`, label: 'Start timers and write down time', hint: 'On bookings, and put right what was written.', permission: `${ID}.use` },
		{ key: `${ID}-costs:read`, label: 'Read what staff cost', hint: 'What an hour of each person costs.', permission: SEE_COST },
		{ key: `${ID}-costs:write`, label: 'Set what staff cost', hint: 'Pay by the hour or the year, and what comes on top.', permission: SEE_COST }
	],
	records: [
		{
			schema: 'BookingTime', word: 'time', table: TIME, where: 't.removed_at IS NULL', path: '/booking-time',
			fields: {
				booking_id: ['t.booking_id', S.id], staff_id: ['t.staff_id', S.id], work: ['t.work', { type: 'string', enum: WORKS, description: 'What was done.' }],
				how: ['t.how', { type: 'string', enum: ['timer', 'typed', 'scan'], description: 'How it is known. `scan` is an estimate from their scans.' }],
				started_at: ['t.started_at', S.time], ended_at: ['t.ended_at', nullable(S.time)],
				seconds: ['t.seconds', { type: 'integer', nullable: true, description: 'How long. Null while the timer runs.' }], note: ['t.note', S.str],
				forgotten: ['CASE WHEN t.forgot_at IS NULL THEN 0 ELSE 1 END', { type: 'boolean', description: 'A timer nobody stopped: how long it took isn’t known.' }]
			},
			list: { op: 'listBookingTime', summary: 'Staff time on bookings', only: {
				booking_id: { sql: 't.booking_id = ?', param: { type: 'integer', description: 'Only this booking’s.' } }, staff_id: { sql: 't.staff_id = ?', param: { type: 'integer', description: 'Only this person’s.' } }
			} },
			get: { op: 'getBookingTime', summary: 'One stretch of staff time' }
		},
		{
			schema: 'StaffCost', word: 'staff cost', table: RATE, path: '/staff-costs', scope: `${ID}-costs`, permission: SEE_COST,
			fields: {
				staff_id: ['t.staff_id', S.id], per: ['t.per', { type: 'string', enum: ['hour', 'year'], description: 'What the pay is for.' }], pay_cents: ['t.pay_cents', { type: 'integer', description: 'The pay, in whole cents.' }],
				year_hours: ['t.year_hours', { type: 'integer', nullable: true, description: 'Hours worked in a year, for pay by the year.' }], extra_percent: ['t.extra_pct', { type: 'integer', description: 'What comes on top of the pay.' }],
				hour_cents: ['t.hour_cents', { type: 'integer', description: 'What an hour costs, all together.' }]
			},
			list: { op: 'listStaffCosts', summary: 'What an hour of each person costs', description: 'Somebody who isn’t in the list has no cost written down.' }
		}
	],
	acts: [
		{
			op: 'startBookingTimer', path: '/booking-time/start', page: '', action: 'start', summary: 'Start somebody’s timer on a booking', description: 'One that runs already is stopped first.',
			takes: { booking_id: idBox('booking', 'The booking.', true), staff_id: WHO, work: WORK_BOX }, answers: 'BookingTime', which: 'made'
		},
		{ op: 'stopBookingTimer', path: '/booking-time/stop', page: '', action: 'stop', summary: 'Stop somebody’s timer', takes: { staff_id: WHO, note: NOTE_BOX } },
		{
			op: 'addBookingTime', path: '/booking-time', page: 'booking', action: 'add', summary: 'Write down staff time on a booking', answers: 'BookingTime', which: 'made',
			takes: { booking_id: idBox('booking', 'The booking.', true), staff_id: WHO, minutes: MINUTES, work: WORK_BOX, day: dayBox('day', 'The day it was worked.', true), note: NOTE_BOX, really_that_long: LONG_BOX }
		},
		{
			op: 'changeBookingTime', path: '/booking-time/{id}', method: 'PATCH', page: 'booking', action: 'change', id: 'time', idOf: 'The time.', summary: 'Put right how long something took',
			description: 'An estimate from scans, or a timer nobody stopped, becomes time somebody wrote down.', takes: { minutes: MINUTES, work: WORK_BOX, note: NOTE_BOX, really_that_long: LONG_BOX }, answers: 'BookingTime',
			async fill(ctx, id) { const t = id ? (await spentWhere(ctx.db, 't.id = ?', id))[0] : undefined; return t ? { note: t.note } : {}; }
		},
		{ op: 'deleteBookingTime', path: '/booking-time/{id}', method: 'DELETE', page: 'booking', action: 'remove', id: 'time', idOf: 'The time.', summary: 'Take staff time off a booking', undoes: true },
		{
			op: 'setStaffCost', path: '/staff-costs', page: 'costs', action: 'pay', scope: `${ID}-costs`, summary: 'Say what somebody costs',
			description: 'Without `pay_cents` their cost is taken away. Time from before keeps the cost it had, unless `past_too` is true.',
			takes: {
				staff_id: idBox('who', 'Who.', true), per: oneBox('per', ['hour', 'year'], 'What the pay is for. An hour when left out.'), pay_cents: centsBox('pay', 'The pay, in whole cents.'),
				year_hours: wholeBox('hours', 1, 8784, 'Hours they work in a year, for pay by the year.'), extra_percent: wholeBox('extra', 0, 300, 'What comes on top of the pay.'), past_too: yesBox('past', 'Their time from before takes it too.')
			}
		}
	]
});
