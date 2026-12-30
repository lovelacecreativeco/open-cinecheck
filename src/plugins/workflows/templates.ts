// Workflows that come ready to use. Taking one makes a copy, a draft, to look over and change; the copy has nothing to
// do with the template any more. A test publishes every one of them.
import type { Conds } from './values.ts';
import type { Arm, Flow, Step, Trigger } from './flow.ts';
import { every } from './flow.ts';

export const GROUPS = ['At the counter', 'People', 'Gear', 'Money', 'The team', 'Other systems'] as const;
export interface Template { id: string; group: (typeof GROUPS)[number]; title: string; does: string; /** What a person still has to fill in before it can run. */ asks?: string; flow: Flow }

type Draft = Omit<Step, 'id' | 'arms'> & { arms?: Array<Omit<Arm, 'steps'> & { steps: Draft[] }> };
const step = (kind: string, name: string, set: Record<string, string | number> = {}, arms?: Draft['arms']): Draft =>
	({ kind, name, set: Object.fromEntries(Object.entries(set).map(([k, v]) => [k, String(v)])), ...(arms ? { arms } : {}) });
const op = (name: string, title: string, set: Record<string, string | number> = {}): Draft => step(`op:${name}`, title, set);
const so = (...list: Array<[string, string, string?]>): Conds => ({ join: 'all', list: list.map(([left, o, right]) => ({ left, op: o, ...(right === undefined ? {} : { right }) })) });
const when = (name: string, c: Conds, yes: Draft[], no: Draft[] = []): Draft => step('if', name, {}, [{ key: 'yes', label: 'Yes', when: c, steps: yes }, { key: 'no', label: 'No', steps: no }]);
const each = (name: string, list: string, steps: Draft[]): Draft => step('each', name, { list, most: 100 }, [{ key: 'each', steps }]);
const mail = (name: string, to: string, subject: string, body: string, paper?: [what: string, whose: string]): Draft =>
	step('email', name, { to, subject, body, ...(paper ? { paper: paper[0], paper_id: paper[1] } : {}) });
const ask = (name: string, who: 'staff' | 'admins', title: string, more: string, days: number, yes: Draft[], no: Draft[], late: Draft[] = []): Draft =>
	step(
		'ask', name, { who, title, more, n: days, unit: 'days' },
		[{ key: 'yes', label: 'Yes', steps: yes }, { key: 'no', label: 'No', steps: no }, { key: 'late', label: 'No answer in time', steps: late }]
	);
const tell = (name: string, who: 'staff' | 'admins' | 'maker', title: string, href = ''): Draft => step('notify', name, { who, title, ...(href ? { href } : {}) });
const task = (name: string, title: string, about: [kind: string, id: string] | null, more: Record<string, string | number> = {}): Draft =>
	op('addTask', name, { title, ...(about ? { about_kind: about[0], about_id: about[1] } : {}), ...more });
const event = (events: string, only?: Conds, once = 'each'): Trigger => ({ kind: 'event', set: { events, once }, ...(only ? { only } : {}) });
const at = (every_: string, time: string, more: Record<string, string> = {}): Trigger => ({ kind: 'schedule', set: { every: every_, at: time, ...more } });
/** The steps are numbered from top to bottom, an arm's own before the step after it: s1, s2, … */
function flow(trigger: Trigger, ...steps: Draft[]): Flow {
	let n = 1;
	const number = (list: Draft[]): Step[] =>
		list.map((d) => { const { arms, ...s } = d, id = `s${n++}`; return { id, ...s, ...(arms ? { arms: arms.map((a) => ({ ...a, steps: number(a.steps) })) } : {}) }; });
	return { trigger, steps: number(steps), next: n };
}

export const TEMPLATES: Template[] = [
	{
		id: 'tomorrow', group: 'At the counter', title: 'Tomorrow’s pickups, the evening before', does: 'At 5 pm it looks who picks up tomorrow. When there is anybody, the staff get a notice with the names.',
		flow: flow(at('day', '17:00'), step('date', 'Tomorrow', { at: '{{now}}', side: 'after', n: 1, unit: 'days' }), op('getToday', 'Who picks up', { date: '{{s1.date}}' }),
			when('Is there anybody?', so(['{{s2.pickups}}', 'full']), [tell('Tell the staff', 'staff', 'Tomorrow {{s2.pickups|count}} to pick up: {{s2.pickups|names}}', '/')]))
	},
	{
		id: 'back-tomorrow', group: 'At the counter', title: 'Bring it back tomorrow', does: 'Every morning it writes to everybody whose gear is due back the next day.',
		flow: flow(at('day', '09:00'), step('date', 'Tomorrow', { at: '{{now}}', side: 'after', n: 1, unit: 'days' }), op('getToday', 'What is due back', { date: '{{s1.date}}' }),
			each('For each booking', '{{s2.due_back}}', [op('getBooking', 'The booking', { id: '{{s3.item.booking_id}}' }), op('getBorrower', 'Whose it is', { id: '{{s4.borrower_id}}' }),
				when(
					'Is there an address?', so(['{{s5.email}}', 'full']),
					[mail(
						'Write to them', '{{s5.email}}', 'Your gear is due back tomorrow',
						'Hello {{s5.name}},\n\nYour gear on booking #{{s4.id}} is due back {{s4.return_at|date}}:\n{{s3.item.gear|lines}}\n\nNeed it longer? Ask us before then.'
					)]
				)]))
	},
	{
		id: 'late', group: 'At the counter', title: 'Write to everybody who is late', does: 'On weekday mornings it finds the bookings past their return time, writes to each person, and tells the staff how many there were.',
		flow: flow(at('weekdays', '10:00'), op('listBookings', 'What is late', { overdue: 'yes', limit: 100 }),
			when('Is anything late?', so(['{{s1.data}}', 'full']), [
				each(
					'For each late booking', '{{s1.data}}',
					[
						op('getBorrower', 'Who has it', { id: '{{s3.item.borrower_id}}' }),
						when(
							'Is there an address?', so(['{{s4.email}}', 'full']),
							[mail(
								'Write to them', '{{s4.email}}', 'Your gear was due back {{s3.item.return_at|day}}',
								'Hello {{s4.name}},\n\nThe gear on booking #{{s3.item.id}} was due back {{s3.item.return_at|date}}. Please bring it back as soon as you can, or call us.'
							)]
						)
					]
				),
				tell('Tell the staff', 'staff', '{{s1.data|count}} late: {{s1.data|names}}', '/')
			]))
	},
	{
		id: 'not-collected', group: 'At the counter', title: 'Nobody came to pick it up', does: 'Two hours after a pickup time it looks again. When the gear still hasn’t gone out, the staff are told.',
		flow: flow(event('booking.created', undefined, 'once'), step('wait_until', 'Two hours after the pickup', {
			at: '{{trigger.booking.pickup_at}}', side: 'after', n: 2, unit: 'hours', past: 'stop'
		}), op('getBooking', 'Look at it again', { id: '{{trigger.id}}' }),
			when('Is it still reserved?', so(['{{s2.status}}', 'is', 'reserved']), [tell('Tell the staff', 'staff', '{{s2.borrower}} hasn’t picked up booking #{{s2.id}}', '/bookings/{{s2.id}}')]))
	},
	{
		id: 'dropped-off', group: 'At the counter', title: 'Dropped off, and still not scanned', does: 'When gear was dropped off and nobody checked it in for two hours, it asks again, up to five times.',
		flow: flow(event('booking.dropped_off'), step('repeat', 'Until it is scanned', { most: 5 }, [{ key: 'again', when: so(['{{s3.dropped_off_at}}', 'empty']), steps: [step('wait', 'Two hours', { n: 2, unit: 'hours' }), op('getBooking', 'Look at it again', { id: '{{trigger.id}}' }),
			when(
				'Is it still lying there?', so(['{{s3.dropped_off_at}}', 'full']),
				[tell('Tell the staff', 'staff', 'Booking #{{s3.id}} was dropped off and isn’t scanned yet', '/bookings/{{s3.id}}')]
			)] }]))
	},
	{
		id: 'big-booking', group: 'At the counter', title: 'A big booking needs a yes', does: 'When somebody books more than five kinds of gear, an administrator is asked. On a no the booking is cancelled and the person hears why.',
		flow: flow(event('booking.created', so(['{{trigger.booking.lines|count}}', 'more', '5']), 'once'), step('ask', 'Ask an administrator', {
			who: 'admins', title: 'Is booking #{{trigger.id}} for {{trigger.booking.borrower}} all right?',
			more: 'It has {{trigger.booking.lines|count}} kinds of gear, from {{trigger.booking.pickup_at|date}} to {{trigger.booking.return_at|date}}.',
			n: 2, unit: 'days'
		}, [
			{ key: 'yes', label: 'Yes', steps: [] },
			{
				key: 'no', label: 'No',
				steps: [
					op('cancelBooking', 'Cancel it', { id: '{{trigger.id}}' }),
					op('getBorrower', 'Whose it was', { id: '{{trigger.booking.borrower_id}}' }),
					mail('Say why', '{{s3.email}}', 'Your booking #{{trigger.id}} was cancelled', 'Hello {{s3.name}},\n\nWe couldn’t confirm this booking.\n{{s1.note|or:Call us if you have a question.}}')
				]
			},
			{ key: 'late', label: 'No answer in time', steps: [tell('Remind them', 'admins', 'Nobody answered about booking #{{trigger.id}}', '/bookings/{{trigger.id}}')] }
		]))
	},
	{
		id: 'ready-button', group: 'At the counter', title: 'A button: your gear is ready', does: 'Puts a button on every booking’s page. Whoever presses it can add a line, and the person gets an email.',
		flow: flow(
			{ kind: 'hand', set: { on: 'booking', who: 'staff', form: 'Anything to add | text' } },
			op('getBorrower', 'Whose booking it is', { id: '{{trigger.booking.borrower_id}}' }),
			mail(
				'Write to them', '{{s1.email}}', 'Your gear is ready to pick up',
				'Hello {{s1.name}},\n\nEverything on booking #{{trigger.id}} is ready. Pick it up {{trigger.booking.pickup_at|date}}.\n\n{{trigger.form.anything_to_add|or:See you then.}}'
			)
		)
	},
	{
		id: 'day-ahead', group: 'At the counter', title: 'A reminder two days before pickup', does: 'Two days before the pickup it looks whether the booking still stands, then reminds the person when to come and what they booked.',
		flow: flow(event('booking.created', undefined, 'once'), step('wait_until', 'Two days before the pickup', {
			at: '{{trigger.booking.pickup_at}}', side: 'before', n: 2, unit: 'days', past: 'stop'
		}), op('getBooking', 'Look at it again', { id: '{{trigger.id}}' }),
			when(
				'Is it still reserved?', so(['{{s2.status}}', 'is', 'reserved']),
				[
					op('getBorrower', 'Whose it is', { id: '{{s2.borrower_id}}' }),
					when(
						'Is there an address?', so(['{{s4.email}}', 'full']),
						[mail(
							'Remind them', '{{s4.email}}', 'Your pickup is {{s2.pickup_at|day}}',
							'Hello {{s4.name}},\n\nBooking #{{s2.id}} is ready for you {{s2.pickup_at|date}}. It is due back {{s2.return_at|date}}.\n\nIf your plans changed, tell us today, so somebody else can have the gear.'
						)]
					)
				]
			))
	},
	{
		id: 'pull-list', group: 'At the counter', title: 'The pull list, the day before', does: 'The day before each pickup it emails the pull list as a PDF to whoever gets the gear ready.', asks: 'who gets it',
		flow: flow(event('booking.created', undefined, 'once'), step('wait_until', 'The day before', {
			at: '{{trigger.booking.pickup_at}}', side: 'before', n: 1, unit: 'days', past: 'go'
		}), op('getBooking', 'Look at it again', { id: '{{trigger.id}}' }),
			when(
				'Is it still reserved?', so(['{{s2.status}}', 'is', 'reserved']),
				[mail('Send the list', '', 'Get ready: booking #{{s2.id}} for {{s2.borrower}}', 'Picked up {{s2.pickup_at|date}}. The pull list is with this email.', ['getBookingList:pull', '{{s2.id}}'])]
			))
	},
	{
		id: 'cancelled', group: 'At the counter', title: 'A cancelled booking within two days', does: 'When a booking that was about to be picked up is cancelled, the staff hear what is free again.',
		flow: flow(
			event('booking.cancelled'), step('date', 'Two days from now', { at: '{{now}}', side: 'after', n: 2, unit: 'days' }),
			when(
				'Was it soon?', so(['{{trigger.booking.pickup_at}}', 'less', '{{s1.at}}']),
				[tell('Tell the staff', 'staff', 'Booking #{{trigger.id}} is off. Its gear is free again from {{trigger.booking.pickup_at|day}}', '/bookings/{{trigger.id}}')]
			)
		)
	},
	{
		id: 'day-report', group: 'At the counter', title: 'The day in one email', does: 'Every evening it emails who picks up tomorrow, what is due back tomorrow and what is late.', asks: 'who gets it',
		flow: flow(at('day', '18:00'), step('date', 'Tomorrow', { at: '{{now}}', side: 'after', n: 1, unit: 'days' }), op('getToday', 'Tomorrow', { date: '{{s1.date}}' }), op('getToday', 'Today'),
			mail(
				'Send it', '', 'Tomorrow: {{s2.pickups|count}} out, {{s2.due_back|count}} back',
				'Going out tomorrow ({{s2.pickups|count}}):\n{{s2.pickups|lines}}\n\nDue back tomorrow ({{s2.due_back|count}}):\n{{s2.due_back|lines}}\n\nLate now ({{s3.overdue|count}}):\n{{s3.overdue|lines}}'
			))
	},
	{
		id: 'short', group: 'At the counter', title: 'A booking is short of gear', does: 'When a reserved booking can’t be filled any more, because something broke, was lost or came back late, it looks what is free instead, tells the staff and makes a task for it.',
		flow: flow(
			event('booking.short', undefined, 'once'), op('getWaysOut', 'What is missing, and what is free', { id: '{{trigger.id}}' }),
			when('Is it still short?', so(['{{s1.shortages}}', 'full']), [
				tell('Tell the staff', 'staff', 'Booking #{{trigger.id}} for {{trigger.booking.borrower}} is short of {{s1.instead|names}}', '/bookings/{{trigger.id}}'),
				task(
					'Put it on the list', 'Find gear for booking #{{trigger.id}}', ['booking', '{{trigger.id}}'],
					{ due_on: '{{trigger.booking.pickup_at}}', notes: 'Short of {{s1.instead|names}}. The booking’s page says what is free instead.' }
				)
			])
		)
	},
	{
		id: 'prepare', group: 'At the counter', title: 'A big booking gets its preparation', does: 'A booking of five lines or more gets a task to get it ready, due the day before it is picked up.',
		flow: flow(
			event('booking.created', undefined, 'once'),
			when('Is it a big one?', so(['{{trigger.booking.lines|count}}', 'more', '4']), [
				step('date', 'The day before', { at: '{{trigger.booking.pickup_at}}', side: 'before', n: 1, unit: 'days' }),
				task('Put it on the list', 'Get booking #{{trigger.id}} ready for {{trigger.booking.borrower}}', ['booking', '{{trigger.id}}'], { due_on: '{{s2.date}}' })
			])
		)
	},
	{
		id: 'dates', group: 'At the counter', title: 'The dates of a booking changed', does: 'When a pickup or a return time changes, the person who booked gets an email with both times as they are now.',
		flow: flow(event(
			'booking.pickup_changed, booking.return_changed'
		), step('wait', 'In case more changes', { n: 10, unit: 'minutes' }), op('getBooking', 'The booking as it is now', { id: '{{trigger.id}}' }), when('Is it still on?', so(
			['{{s2.status}}', 'is_not', 'cancelled'], ['{{s2.status}}', 'is_not', 'returned']
		), [op('getBorrower', 'Whose it is', { id: '{{s2.borrower_id}}' }),
			when(
				'Is there an address?', so(['{{s4.email}}', 'full']),
				[mail(
					'Tell them', '{{s4.email}}', 'New times for booking #{{trigger.id}}',
					'Hello {{s4.name}},\n\nYour booking changed. Pickup: {{s2.pickup_at|date}}. Return: {{s2.return_at|date}}.\n\nCall us if that isn’t right.'
				)]
			)]))
	},
	{
		id: 'room', group: 'At the counter', title: 'A room request, with one press', does: 'When somebody asks for a room, the staff are asked. A yes or a no is written to the request.',
		flow: flow(event('rooms.asked', undefined, 'once'), when('Does it wait for a yes?', so([
			'{{trigger.room_booking.status}}', 'is', 'pending'
		]), [ask('Ask the staff', 'staff', '{{trigger.room_booking.room}} for {{trigger.room_booking.who}}?', '{{trigger.room_booking.start_at|date}} to {{trigger.room_booking.end_at|date}}. {{trigger.room_booking.purpose}}', 1,
			[op('approveRoomBooking', 'Say yes', { id: '{{trigger.id}}' })], [op('denyRoomBooking', 'Say no', { id: '{{trigger.id}}' })], [
				tell('Remind them', 'admins', '{{trigger.room_booking.room}}: a request still waits', '/p/rooms')
			])]))
	},
	{
		id: 'welcome', group: 'People', title: 'Welcome somebody new', does: 'When a person is added, they get an email that says how it works here.',
		flow: flow(
			event('borrower.added', so(['{{trigger.borrower.email}}', 'full']), 'once'),
			mail(
				'Welcome them', '{{trigger.borrower.email}}', 'You can borrow from us now',
				'Hello {{trigger.borrower.name}},\n\nYou are on our list, so you can book gear from today. Bring your ID when you pick it up, and check that everything is there before you leave.'
			)
		)
	},
	{
		id: 'invite', group: 'People', title: 'Invite somebody new to their own page', does: 'Somebody added with an email address gets an invitation to sign in and see their own bookings and papers.',
		flow: flow(event('borrower.added', so(['{{trigger.borrower.email}}', 'full']), 'once'), op('inviteToPortal', 'Send the invitation', { id: '{{trigger.id}}' }))
	},
	{
		id: 'mail-sort', group: 'People', title: 'An email is sorted by what it asks', does: 'When an email comes in to a shared conversation, an AI model reads it and says what it is about. A problem goes to the staff at once, a request for gear becomes a task. Anything else is left alone.',
		flow: flow(
			event('mailbox.shared_mail_came'), op('getSharedMail', 'What it says', { id: '{{trigger.data.conversation}}' }),
			op('classifyWithAi', 'What is it about?', {
				text: '{{trigger.data.subject}}\n\n{{s1.emails.last.text}}', choices: 'A problem with gear, Asks for gear or a price, Something else', question: 'What does the person who wrote this want?'
			}),
			step('switch', 'By what it is about', {}, [
				{
					key: 'a', label: 'A problem', when: so(['{{s2.choice}}', 'is', 'A problem with gear']),
					steps: [tell('Tell the staff', 'staff', '{{trigger.data.from_name}} writes about a problem: {{trigger.data.subject}}', '/p/mailbox')]
				},
				{
					key: 'b', label: 'Asks for gear', when: so(['{{s2.choice}}', 'is', 'Asks for gear or a price']),
					steps: [task('Put it on the list', 'Answer {{trigger.data.from_name}}: {{trigger.data.subject}}', null, { due_on: '{{now}}', notes: '{{s2.why}}' })]
				},
				{ key: 'otherwise', label: 'Otherwise', steps: [] }
			])
		)
	},
	{
		id: 'thanks', group: 'People', title: 'Ask how it went', does: 'Two days after everything on a booking is back, the person is asked how it went.',
		flow: flow(
			event('booking.finished', undefined, 'once'), step('wait', 'Two days', { n: 2, unit: 'days' }),
			op('getBorrower', 'Who had it', { id: '{{trigger.booking.borrower_id}}' }),
			when(
				'Is there an address?', so(['{{s2.email}}', 'full']),
				[mail(
					'Ask them', '{{s2.email}}', 'How did it go?',
					'Hello {{s2.name}},\n\nThank you for bringing everything back. Was anything missing or not working? Answer this email and we will look at it.'
				)]
			)
		)
	},
	{
		id: 'more-time', group: 'People', title: 'More time, with one press', does: 'When somebody asks to keep gear longer, the staff are asked. A yes gives them the time, a no says so to them.',
		flow: flow(event('portal.more_time_asked'), op('listMoreTime', 'Who asks'), step('find', 'The one for this booking', {
			list: '{{s1.data}}', of: 'booking_id', op: 'is', with: '{{trigger.id}}'
		}), when('Is it still open?', so(['{{s2.found}}', 'yes']), [step('ask', 'Ask the staff', {
			who: 'staff', title: 'May {{trigger.booking.borrower}} keep booking #{{trigger.id}} until {{s2.item.wanted_at|date}}?',
			more: '{{s2.item.note|or:They gave no reason.}}', n: 1, unit: 'days'
		}, [
			{ key: 'yes', label: 'Yes', steps: [op('giveMoreTime', 'Give them the time', { id: '{{s2.item.id}}' })] },
			{ key: 'no', label: 'No', steps: [op('refuseMoreTime', 'Say no', { id: '{{s2.item.id}}', answer: '{{s4.note|or:Somebody else needs it.}}' })] },
			{ key: 'late', label: 'No answer in time', steps: [] }
		])]))
	},
	{
		id: 'hold-note', group: 'People', title: 'A note for the counter when somebody is on hold', does: 'Whoever stands at the counter next reads that this person can’t borrow for now.',
		flow: flow(event('holds.hold_placed'), op('addShiftNote', 'Leave the note', { text: '{{trigger.borrower.name}} is on hold. Look at their page before anything goes out.', until: 'done' }))
	},
	{
		id: 'cert-needed', group: 'People', title: 'Somebody needs a training first', does: 'When a booking is stopped because a training is missing, the staff hear about it, so they can offer one.',
		flow: flow(event('certifications.needed', undefined, 'once'), tell('Tell the staff', 'staff', 'Somebody wanted gear that needs a training first', '/p/certifications'))
	},
	{
		id: 'insurance', group: 'People', title: 'A new insurance certificate to look at', does: 'When a certificate is added for somebody, an administrator is asked to look at it before the next booking.',
		flow: flow(event('insurance.cert_added'), tell('Ask an administrator', 'admins', 'Look at the new insurance certificate of {{trigger.borrower.name}}', '/borrowers/{{trigger.borrower.id}}'))
	},
	{
		id: 'production', group: 'People', title: 'A production form, with one press', does: 'When a production is sent in, an administrator is asked. A yes approves it, a no sends it back with what they wrote.',
		flow: flow(event('productions.sent'), ask('Ask an administrator', 'admins', 'Approve {{trigger.production.title}}?', 'It runs {{trigger.production.starts_on|day}} to {{trigger.production.ends_on|day}}.', 3,
			[op('approveProduction', 'Approve it', { id: '{{trigger.id}}' })], [
				op('sendProductionBack', 'Send it back', { id: '{{trigger.id}}', note: '{{s1.note|or:Please look at it once more.}}' })
			], [tell('Remind them', 'admins', '{{trigger.production.title}} still waits for an answer', '/p/productions')]))
	},
	{
		id: 'maintenance', group: 'Gear', title: 'Still in maintenance after a week', does: 'When an item goes into maintenance it looks again each week, up to eight times, and tells the administrators while it is still there.',
		flow: flow(event(
			'item.changed', so(['{{trigger.item.status}}', 'is', 'maintenance'])
		), step('repeat', 'Until it is back in service', { most: 8 }, [{ key: 'again', when: so([
			'{{s3.status}}', 'is_not', 'maintenance'
		]), steps: [step('wait', 'A week', { n: 1, unit: 'weeks' }), op('getItem', 'Look at it again', { id: '{{trigger.id}}' }),
			when('Is it still there?', so(['{{s3.status}}', 'is', 'maintenance']), [tell('Tell the administrators', 'admins', '{{s3.model}} {{s3.code}} is still in maintenance', '/items/{{s3.id}}')])] }]))
	},
	{
		id: 'look-over', group: 'Gear', title: 'Look the gear over when it is back', does: 'When everything on a booking is back, the staff are asked to look it over, with a link to the booking.',
		flow: flow(event('booking.finished', undefined, 'once'), tell('Tell the staff', 'staff', 'Booking #{{trigger.id}} is back: look the gear over', '/bookings/{{trigger.id}}'))
	},
	{
		id: 'repaired', group: 'Gear', title: 'A repair is done', does: 'When a repair ticket is closed, the staff are told, so the gear goes back on its shelf.',
		flow: flow(
			event('incidents.repair_status', so(['{{trigger.data.to}}', 'is', 'done'])),
			tell('Tell the staff', 'staff', 'A repair is done: {{trigger.incident.summary}}', '/p/incidents/incident?id={{trigger.id}}')
		)
	},
	{
		id: 'lost', group: 'Gear', title: 'Something is lost', does: 'The moment an item is marked lost, the administrators are told, with a link to it.',
		flow: flow(
			event('item.changed', so(['{{trigger.item.status}}', 'is', 'lost'])),
			tell('Tell the administrators', 'admins', '{{trigger.item.model}} {{trigger.item.code}} is lost', '/items/{{trigger.id}}')
		)
	},
	{
		id: 'gear-list', group: 'Gear', title: 'What is in maintenance, each Monday', does: 'Every Monday it emails the list of what is waiting for a repair.', asks: 'who gets it',
		flow: flow(
			at('week', '08:00', { weekday: 'mon' }), op('listItems', 'What is in maintenance', { status: 'maintenance', limit: 100 }),
			when('Is there anything?', so(['{{s1.data}}', 'full']), [mail('Send the list', '', '{{s1.data|count}} in maintenance', 'In maintenance now:\n{{s1.data|lines}}')])
		)
	},
	{
		id: 'incident-task', group: 'Gear', title: 'An incident gets a task', does: 'When damage, a loss or a problem is written down, somebody has a task to look at it by the next day.',
		flow: flow(
			event('incidents.opened', undefined, 'once'), step('date', 'Tomorrow', { at: '{{now}}', side: 'after', n: 1, unit: 'days' }),
			task('Put it on the list', 'Look at an incident: {{trigger.incident.summary}}', ['incident', '{{trigger.id}}'], { due_on: '{{s1.date}}' })
		)
	},
	{
		id: 'new-gear', group: 'Gear', title: 'New gear gets its first tasks', does: 'When items are added there are three tasks for them: stick the labels on, take a picture, and write down what they are worth.',
		flow: flow(
			event('item.added'), task('Labels', 'Label the new {{trigger.model.name}}', ['model', '{{trigger.id}}']),
			task('A picture', 'Take a picture of the {{trigger.model.name}}', ['model', '{{trigger.id}}']),
			task('What it is worth', 'Write down the value and serial numbers of the new {{trigger.model.name}}', ['model', '{{trigger.id}}'])
		)
	},
	{
		id: 'keyword', group: 'Gear', title: 'Somebody puts a keyword on a record', does: 'Each time a keyword is put on something, the staff hear which one and on what. Add “Only when” to do it for one word.',
		flow: flow(event('keywords.put'), tell('Tell the staff', 'staff', '“{{trigger.keyword.name}}” was put on {{trigger.data.kind}} {{trigger.data.record}}', '/p/keywords/word?id={{trigger.id}}'))
	},
	{
		id: 'gear-file', group: 'Gear', title: 'Every item as a spreadsheet, each month', does: 'On the first of the month the whole list of items goes out as an Excel file, for whoever keeps the books or the insurance.', asks: 'who gets it',
		flow: flow(
			at('month', '07:00', { monthday: '1' }),
			step('email', 'Send it', { to: '', subject: 'Every item we have, {{now|day}}', body: 'The whole list of items is attached, as it was this morning.', paper: 'getSheet:items' })
		)
	},
	{
		id: 'incident', group: 'Gear', title: 'An incident nobody picked up', does: 'When something is reported it waits a day. If the incident is still only open, the administrators are told, and again two days later.',
		flow: flow(event('incidents.opened', undefined, 'once'), step('wait', 'A day', { n: 1, unit: 'days' }), op('getIncident', 'Look at it again', { id: '{{trigger.id}}' }), when('Is it still only open?', so(['{{s2.status}}', 'is', 'open']), [
			tell(
				'Tell the administrators', 'admins', 'Nobody looked at an incident yet: {{s2.summary}}', '/p/incidents/incident?id={{s2.id}}'
			), step('wait', 'Two days', { n: 2, unit: 'days' }), op('getIncident', 'Look once more', { id: '{{trigger.id}}' }),
			when('Still only open?', so(['{{s6.status}}', 'is', 'open']), [tell('Tell them again', 'admins', 'Three days, and nobody looked at it: {{s6.summary}}', '/p/incidents/incident?id={{s6.id}}')])
		]))
	},
	{
		id: 'incidents-week', group: 'Gear', title: 'Open incidents, each Monday', does: 'Every Monday it counts what is still open and tells the administrators.',
		flow: flow(
			at('week', '09:00', { weekday: 'mon' }), op('listIncidents', 'What is open', { status: 'open', limit: 100 }),
			when('Is there any?', so(['{{s1.data}}', 'full']), [tell('Tell the administrators', 'admins', 'Open incidents: {{s1.data|count}}', '/p/incidents')])
		)
	},
	{
		id: 'subrental-in', group: 'Gear', title: 'Rented-in gear arrived', does: 'When gear from another rental house is received, the staff hear which booking it is for.',
		flow: flow(event('supply.subrental_received'), tell('Tell the staff', 'staff', 'Rented-in gear is here: look which booking waits for it', '/p/supply/subrental?id={{trigger.id}}'))
	},
	{
		id: 'subrental-back', group: 'Gear', title: 'Rented-in gear has to go back', does: 'The day before rented-in gear is due back at its supplier it looks whether it is still here, and tells the staff.',
		flow: flow(
			event('supply.subrental_received', undefined, 'once'),
			step('wait_until', 'The day before', { at: '{{trigger.subrental.end_at}}', side: 'before', n: 1, unit: 'days', past: 'go' }),
			op('getSubrental', 'Look at it again', { id: '{{trigger.id}}' }),
			when(
				'Is it still here?', so(['{{s2.status}}', 'is', 'received']),
				[tell('Tell the staff', 'staff', 'Rented-in gear is due back at its supplier {{s2.end_at|day}}', '/p/supply/subrental?id={{s2.id}}')]
			)
		)
	},
	{
		id: 'order-in', group: 'Gear', title: 'An order arrived: label it', does: 'When a purchase order is received, the staff are reminded to print labels before anything goes on a shelf.',
		flow: flow(event('supply.order_received'), tell('Tell the staff', 'staff', 'Purchase order {{trigger.purchase_order.number}} arrived. Label it before it goes on a shelf', '/labels'))
	},
	{
		id: 'van-paper', group: 'Gear', title: 'A van’s papers run out', does: 'When an inspection, insurance or a service comes up, the administrators are told, and a week later it looks whether it was renewed and asks again if not.',
		flow: flow(event('vehicles.due'), tell(
			'Tell the administrators', 'admins', '{{trigger.vehicle.name}}: a paper or a service is due soon', '/p/vehicles/papers'
		), step('wait', 'A week', { n: 7, unit: 'days' }), step('date', 'Two weeks from now', { at: '{{now}}', side: 'after', n: 14, unit: 'days' }), op('listVehiclePapers', 'What still runs out', {
			vehicle_id: '{{trigger.id}}', before: '{{s3.date}}'
		}),
			when('Is anything still not renewed?', so(['{{s4.data}}', 'full']), [tell('Say it again', 'admins', '{{trigger.vehicle.name}}: {{s4.data|count}} not renewed yet', '/p/vehicles/papers')]))
	},
	{
		id: 'van-back', group: 'Gear', title: 'A van came back: write down the trip', does: 'An hour after a van is checked in it looks whether somebody wrote the distance down. If not, the staff are asked to.',
		flow: flow(event('vehicles.back', undefined, 'once'), step('wait', 'An hour', { n: 1, unit: 'hours' }), op('getVehicleTrip', 'Look at the trip', { id: '{{trigger.id}}' }),
			when(
				'Is the distance missing?', so(['{{s2.distance_back}}', 'empty']),
				[tell('Ask the staff', 'staff', 'What does the van’s dial say after booking #{{s2.booking_id}}?', '/bookings/{{s2.booking_id}}')]
			))
	},
	{
		id: 'low-margin', group: 'Money', title: 'A booking keeps too little', does: 'When a booking costs more than it brings in, or keeps less than the percent in Job profit’s settings, the administrators are told and can look where it goes.',
		flow: flow(
			event('profit.low', undefined, 'once'),
			tell('Tell the administrators', 'admins', 'Booking #{{trigger.id}} keeps too little of what it brings in', '/p/profit/booking?id={{trigger.id}}')
		)
	},
	{
		id: 'deal-won', group: 'Money', title: 'A deal is won: get going', does: 'The moment a deal is won, the staff are told and a note is left for the next shift to make the booking.',
		flow: flow(
			event('crm.deal_won', undefined, 'once'),
			tell('Tell the staff', 'staff', 'Won: {{trigger.crm_deal.name}}, {{trigger.crm_deal.value_cents|money}}', '/p/crm/deals'),
			op('addShiftNote', 'Leave a note', { text: 'We won {{trigger.crm_deal.name}}. Make the booking and send the quote.' })
		)
	},
	{
		id: 'deal-stage', group: 'Money', title: 'A deal moves on', does: 'When a deal goes to another stage, the staff are told from where to where.',
		flow: flow(event('crm.deal_moved'), tell('Tell the staff', 'staff', '{{trigger.crm_deal.name}}: from {{trigger.data.from}} to {{trigger.data.to}}', '/p/crm/deal?id={{trigger.id}}'))
	},
	{
		id: 'deal-quiet', group: 'Money', title: 'A deal nobody touched', does: 'Two weeks after a deal is added it looks again. If it is still open and hasn’t moved, the administrators are told.',
		flow: flow(event('crm.deal_added', undefined, 'once'), step('wait', 'Two weeks', { n: 14, unit: 'days' }), op('getDeal', 'Look at it again', { id: '{{trigger.id}}' }),
			when(
				'Is it still where it was?', so(['{{s2.state}}', 'is', 'open'], ['{{s2.stage_id}}', 'is', '{{trigger.crm_deal.stage_id}}']),
				[tell('Tell the administrators', 'admins', '{{s2.name}} hasn’t moved in two weeks', '/p/crm/deals')]
			))
	},
	{
		id: 'mail-label', group: 'People', title: 'An email gets a label', does: 'When a mailbox puts a label that tells workflows on an email, the staff get a notice with who wrote and what about. What the email says stays in the mailbox.',
		flow: flow(event('mailbox.labeled'), tell('Tell the staff', 'staff', '{{trigger.data.label}}: {{trigger.data.from_name}}, {{trigger.data.subject}}'))
	},
	{
		id: 'quote-silent', group: 'Money', title: 'A quote nobody answered', does: 'Five days after a quote is sent it looks whether there is an answer. If not, the customer gets the quote once more.',
		flow: flow(event(
			'pricing.quote.sent', undefined, 'once'
		), step('wait', 'Five days', { n: 5, unit: 'days' }), op('getQuote', 'Look at it again', { id: '{{trigger.id}}' }), when('Is there no answer yet?', so(['{{s2.status}}', 'is', 'sent']), [op('getBorrower', 'Whose it is', { id: '{{s2.borrower_id}}' }),
			when(
				'Is there an address?', so(['{{s4.email}}', 'full']),
				[mail(
					'Ask them', '{{s4.email}}', 'Quote {{s2.number}}: any questions?',
					'Hello {{s4.name}},\n\nHere is quote {{s2.number}} once more, for {{s2.total_cents|money}}. It holds until {{s2.valid_until|day}}.\n\nTell us if something in it should change.',
					['getQuotePdf', '{{s2.id}}']
				)]
			)]))
	},
	{
		id: 'quote-yes', group: 'Money', title: 'Somebody accepted a quote', does: 'The staff are told, and whoever is at the counter next finds a line about it in the shift notes.',
		flow: flow(
			event('pricing.quote.accepted', undefined, 'once'), op('getBorrower', 'Whose it is', { id: '{{trigger.quote.borrower_id}}' }),
			tell('Tell the staff', 'staff', '{{s1.name}} accepted quote {{trigger.quote.number}}', '/p/pricing/quote?id={{trigger.id}}'),
			op('addShiftNote', 'Leave a note', { text: 'Quote {{trigger.quote.number}} for {{s1.name}} was accepted. Get the gear ready.' })
		)
	},
	{
		id: 'quotes-week', group: 'Money', title: 'Quotes that run out this week', does: 'Every Monday it looks which quotes still wait for an answer and end within seven days. If there are any, you are told how many and for how much.',
		flow: flow(at('week', '09:00', { weekday: 'mon' }), step('date', 'A week from now', {
			at: '{{now}}', side: 'after', n: 7, unit: 'days'
		}), op('listQuotes', 'Quotes without an answer', { status: 'sent', limit: 100 }), step('filter', 'Those that end by then', {
			list: '{{s2.data}}', of: 'valid_until', op: 'less', with: '{{s1.date}}'
		}), step('filter', 'Those that didn’t end yet', { list: '{{s3.list}}', of: 'valid_until', op: 'more', with: '{{now}}' }),
			when(
				'Are there any?', so(['{{s4.count}}', 'more', '0']),
				[
					step('sum', 'How much', { list: '{{s4.list}}', of: 'total_cents' }),
					tell('Tell yourself', 'maker', '{{s4.count}} quotes end this week, {{s6.sum|money}} in all', '/p/pricing/quotes?status=sent')
				]
			))
	},
	{
		id: 'quote-seen', group: 'Money', title: 'A quote was looked at, and then nothing', does: 'Two days after a customer first opened a quote it looks whether they answered. If not, somebody has a task to call them.',
		flow: flow(
			event('pricing.quote.seen', undefined, 'once'), step('wait', 'Two days', { n: 2, unit: 'days' }), op('getQuote', 'Look at it again', { id: '{{trigger.id}}' }),
			when('Is there no answer yet?', so(['{{s2.status}}', 'is', 'sent'], ['{{s2.change_asked}}', 'empty']), [
				op('getBorrower', 'Whose it is', { id: '{{s2.borrower_id}}' }),
				task(
					'Put it on the list', 'Call {{s4.name}} about quote {{s2.number}}', ['quote', '{{s2.id}}'],
					{ due_on: '{{now}}', notes: 'They opened it {{s2.seen_at|date}} and haven’t answered. {{s4.phone}}' }
				)
			])
		)
	},
	{
		id: 'change-asked', group: 'Money', title: 'A customer asks for a change', does: 'When somebody asks for a change to a quote or a contract from its link, there is a task for it the same day.',
		flow: flow(
			event('pricing.quote.change_asked,pricing.contract.change_asked'),
			tell('Tell the staff', 'staff', 'A customer asks for a change to a quote or contract', '/p/pricing/quotes'),
			task('Put it on the list', 'Answer the change a customer asked for', null, { due_on: '{{now}}' })
		)
	},
	{
		id: 'deal-quoted', group: 'Money', title: 'A deal moves when its quote goes out', does: 'When a quote is sent, the deals it stands on go to the stage you choose.', asks: 'which stage',
		flow: flow(
			event('pricing.quote.sent'), op('listDealLinks', 'Which deals it stands on', { kind: 'quote', record_id: '{{trigger.id}}' }),
			each('For each of them', '{{s1.data}}', [op('moveDeal', 'Move the deal', { id: '{{s2.item.deal_id}}', stage_id: '' })])
		)
	},
	{
		id: 'deal-accepted', group: 'Money', title: 'A deal is won when its quote is accepted', does: 'When a customer accepts a quote, the deals it stands on go to the stage you choose, and the staff hear it.', asks: 'which stage',
		flow: flow(
			event('pricing.quote.accepted'), op('listDealLinks', 'Which deals it stands on', { kind: 'quote', record_id: '{{trigger.id}}' }),
			each('For each of them', '{{s1.data}}', [
				op('moveDeal', 'Move the deal', { id: '{{s2.item.deal_id}}', stage_id: '' }), tell('Tell the staff', 'staff', 'Won: {{s3.name}}, {{s3.value_cents|money}}', '/p/crm/deal?id={{s3.id}}')
			])
		)
	},
	{
		id: 'bill', group: 'Money', title: 'A supplier’s bill to pay', does: 'A few days before a supplier’s bill is due there is a task to pay it, with what is still owed.',
		flow: flow(
			event('supply.bill_due', undefined, 'once'), op('getSupplierBill', 'The bill', { id: '{{trigger.id}}' }),
			when('Is it still open?', so(['{{s1.status}}', 'is', 'open']), [
				task('Put it on the list', 'Pay {{s1.supplier}}, bill {{s1.number}}', ['bill', '{{s1.id}}'], { due_on: '{{s1.due_on}}' })
			])
		)
	},
	{
		id: 'quote-no', group: 'Money', title: 'Somebody declined a quote', does: 'You are told the same minute, so you can call them while it is fresh.',
		flow: flow(
			event('pricing.quote.declined'), op('getBorrower', 'Whose it is', { id: '{{trigger.quote.borrower_id}}' }),
			tell('Tell yourself', 'maker', '{{s1.name}} declined quote {{trigger.quote.number}} for {{trigger.quote.total_cents|money}}', '/p/pricing/quote?id={{trigger.id}}')
		)
	},
	{
		id: 'contract', group: 'Money', title: 'A contract nobody signed', does: 'Two days after a contract is made it looks for the customer’s signature. Without one they are asked, with the contract in the email.',
		flow: flow(event(
			'pricing.contract.made', undefined, 'once'
		), step('wait', 'Two days', { n: 2, unit: 'days' }), op('getContract', 'Look at it again', { id: '{{trigger.id}}' }), when('Is it still unsigned?', so(
			['{{s2.signed_by_customer}}', 'no'], ['{{s2.status}}', 'is_not', 'void']
		), [op('getBorrower', 'Whose it is', { id: '{{s2.borrower_id}}' }),
			when(
				'Is there an address?', so(['{{s4.email}}', 'full']),
				[mail(
					'Ask them', '{{s4.email}}', 'Please sign contract {{s2.number}}',
					'Hello {{s4.name}},\n\nContract {{s2.number}} still needs your signature. It is with this email.', ['getContractPdf', '{{s2.id}}']
				)]
			)]))
	},
	{
		id: 'delivery', group: 'Money', title: 'A button: send the delivery note', does: 'Puts a button on every booking’s page. One press emails the customer the delivery note as a PDF.',
		flow: flow(
			{ kind: 'hand', set: { on: 'booking', who: 'staff', form: '' } },
			op('getBorrower', 'Whose booking it is', { id: '{{trigger.booking.borrower_id}}' }),
			mail(
				'Send it', '{{s1.email}}', 'Delivery note for booking #{{trigger.id}}',
				'Hello {{s1.name}},\n\nThe delivery note for your booking is with this email.', ['getDeliveryNotePdf', '{{trigger.id}}']
			)
		)
	},
	{
		id: 'invoice-out', group: 'Money', title: 'Send each invoice when it is issued', does: 'The moment an invoice is issued, the customer gets it as a PDF.',
		flow: flow(
			event('pricing.invoice.issued', undefined, 'once'), op('getBorrower', 'Whose it is', { id: '{{trigger.invoice.borrower_id}}' }),
			when(
				'Is there an address?', so(['{{s1.email}}', 'full']),
				[mail(
					'Send it', '{{s1.email}}', 'Invoice {{trigger.invoice.number}}',
					'Hello {{s1.name}},\n\nInvoice {{trigger.invoice.number}} for {{trigger.invoice.total_cents|money}} is with this email.',
					['getInvoicePdf', '{{trigger.id}}']
				)],
				[tell('Tell yourself', 'maker', '{{s1.name}} has no email address for invoice {{trigger.invoice.number}}', '/p/pricing/invoice?id={{trigger.id}}')]
			)
		)
	},
	{
		id: 'payment-look', group: 'Money', title: 'A payment to look at', does: 'Card and online payments check themselves. When one is written down by hand, an administrator is told to hold it against the bank or the drawer.',
		flow: flow(
			event('pricing.invoice.payment', so(['{{trigger.data.provider}}', 'is_not', 'stripe'], ['{{trigger.data.provider}}', 'is_not', 'paypal'])),
			tell(
				'Tell the administrators', 'admins',
				'{{trigger.data.amount_cents|money}} ({{trigger.data.provider}}) on invoice {{trigger.invoice.number}}: check that it came in',
				'/p/pricing/invoice?id={{trigger.id}}'
			)
		)
	},
	{
		id: 'unpaid', group: 'Money', title: 'An invoice nobody paid', does: 'On the day it is due it looks whether the invoice is paid. If not, the customer is asked, and asked again a week later. After that you are told.',
		flow: flow(event(
			'pricing.invoice.issued', so(['{{trigger.invoice.due_on}}', 'full']), 'once'
		), op('getBorrower', 'Whose it is', { id: '{{trigger.invoice.borrower_id}}' }), step('wait_until', 'Until it is due', {
			at: '{{trigger.invoice.due_on}}', side: 'after', n: 10, unit: 'hours', past: 'go'
		}), op('getInvoice', 'Look at it again', { id: '{{trigger.id}}' }),
			when('Is it still unpaid?', so(['{{s3.status}}', 'is', 'open'], ['{{s3.owed_cents}}', 'more', '0']), [
				mail(
					'Ask them', '{{s1.email}}', 'Invoice {{s3.number}} is due today',
					'Hello {{s1.name}},\n\nInvoice {{s3.number}} is due today. {{s3.owed_cents|money}} is still open.\n\nIf you paid it already, thank you: this crossed with your payment.'
				),
				step('wait', 'A week', { n: 1, unit: 'weeks' }), op('getInvoice', 'Look once more', { id: '{{trigger.id}}' }),
				when(
					'Still unpaid?', so(['{{s7.status}}', 'is', 'open'], ['{{s7.owed_cents}}', 'more', '0']),
					[
						mail(
							'Ask again', '{{s1.email}}', 'Invoice {{s7.number}} is a week late',
							'Hello {{s1.name}},\n\n{{s7.owed_cents|money}} on invoice {{s7.number}} was due a week ago. Please pay it now, or call us if something is wrong with it.'
						),
						tell('Tell yourself', 'maker', 'Invoice {{s7.number}} is a week late: {{s7.owed_cents|money}}', '/p/pricing/invoice?id={{s7.id}}')
					]
				)
			]))
	},
	{
		id: 'paid', group: 'Money', title: 'Thank you for paying', does: 'When an invoice is paid in full, the customer gets a line that says so.',
		flow: flow(
			event('pricing.invoice.paid', undefined, 'once'), op('getBorrower', 'Who paid', { id: '{{trigger.invoice.borrower_id}}' }),
			when(
				'Is there an address?', so(['{{s1.email}}', 'full']),
				[mail('Thank them', '{{s1.email}}', 'Invoice {{trigger.invoice.number}} is paid', 'Hello {{s1.name}},\n\nWe have your payment of {{trigger.invoice.total_cents|money}}. Thank you.')]
			)
		)
	},
	{
		id: 'past-due', group: 'Money', title: 'What is past due, each Monday', does: 'Every Monday it adds up the invoices that are past their day, and tells the administrators how many and how much.',
		flow: flow(
			at('week', '09:00', { weekday: 'mon' }), op('listInvoices', 'Open invoices', { status: 'open', limit: 100 }),
			step('filter', 'Those past their day', { list: '{{s1.data}}', of: 'due_on', op: 'less', with: '{{now}}' }),
			when(
				'Are there any?', so(['{{s2.count}}', 'more', '0']),
				[step('sum', 'How much', { list: '{{s2.list}}', of: 'owed_cents' }), tell('Tell the administrators', 'admins', '{{s2.count}} invoices past due, {{s4.sum|money}} in all', '/p/pricing')]
			)
		)
	},
	{
		id: 'schedule-out', group: 'The team', title: 'The new schedule is out', does: 'When the staff schedule is published, everybody on the staff gets a notice to look at their shifts.',
		flow: flow(event('staffing.published'), tell('Tell the staff', 'staff', 'The new schedule is out: {{trigger.data.shifts}} shifts', '/p/staffing'))
	},
	{
		id: 'time-off', group: 'The team', title: 'Time off, with one press', does: 'When somebody asks for time off, the administrators get the question. Yes approves it, no declines it with the note they write. The person hears it either way.',
		flow: flow(
			event('staffing.leave_asked', undefined, 'once'), op('getTimeOff', 'What they ask', { id: '{{trigger.id}}' }),
			ask(
				'Ask the administrators', 'admins', '{{s1.name}} asks for time off, {{s1.from|day}} to {{s1.to|day}}', '{{s1.note|or:They wrote nothing with it.}}', 5,
				[op('approveTimeOff', 'Say yes', { id: '{{s1.id}}', answer: '{{s2.note}}' })], [op('declineTimeOff', 'Say no', { id: '{{s1.id}}', answer: '{{s2.note|or:We can’t do without you then.}}' })],
				[tell('Say it again', 'admins', '{{s1.name}} still waits for an answer about time off', '/p/staffing/leave')]
			)
		)
	},
	{
		id: 'tasks-late', group: 'The team', title: 'Tasks past their day', does: 'On weekday mornings it looks for tasks that should be done by now and tells the staff how many there are and what they are.',
		flow: flow(
			at('weekdays', '09:00'), step('date', 'Yesterday', { at: '{{now}}', side: 'before', n: 1, unit: 'days' }), op('listTasks', 'What is late', { state: 'open', due_by: '{{s1.date}}', limit: 100 }),
			when('Is anything late?', so(['{{s2.data}}', 'full']), [tell('Tell the staff', 'staff', 'Late tasks, {{s2.data|count}}: {{s2.data|names}}', '/p/tasks?show=all')])
		)
	},
	{
		id: 'no-driver', group: 'The team', title: 'Deliveries tomorrow without a driver', does: 'Every afternoon it looks at the deliveries and collections up to tomorrow night. If one has nobody to drive it, the administrators are told.',
		flow: flow(at('day', '15:00'), step('date', 'Tomorrow night', {
			at: '{{now}}', side: 'after', n: 33, unit: 'hours'
		}), op('listDeliveries', 'What is planned', { status: 'planned', limit: 100 }), step('filter', 'Up to tomorrow night', {
			list: '{{s2.data}}', of: 'starts_at', op: 'less', with: '{{s1.date}}'
		}), step('filter', 'Those nobody drives', { list: '{{s3.list}}', of: 'driver_id', op: 'empty' }),
			when('Are there any?', so(['{{s4.count}}', 'more', '0']), [tell('Tell the administrators', 'admins', '{{s4.count}} deliveries up to tomorrow night have no driver', '/p/projects/runs')]))
	},
	{
		id: 'chat', group: 'The team', title: 'New bookings in the chat', does: 'Each new booking is one line in your Slack or Teams channel. When the chat can’t be reached, the staff get a notice instead.',
		flow: flow(
			event('booking.created', undefined, 'once'),
			step(
				'try', 'Post it', {},
				[
					{
						key: 'do', label: 'Try this',
						steps: [step('chat', 'Post in the chat', { text: '{{trigger.booking.borrower}} booked #{{trigger.id}}, {{trigger.booking.pickup_at|date}} to {{trigger.booking.return_at|date}}' })]
					},
					{ key: 'failed', label: 'If it fails', steps: [tell('Tell the staff', 'staff', 'New booking #{{trigger.id}} for {{trigger.booking.borrower}}', '/bookings/{{trigger.id}}')] }
				]
			)
		)
	},
	{
		id: 'left', group: 'The team', title: 'Somebody left the staff', does: 'When a person is taken off the staff, the administrators are reminded to look at the workflows and keys they made.',
		flow: flow(event('staff.removed'), tell('Remind the administrators', 'admins', 'Somebody left. Look at the workflows and API keys they made', '/p/workflows'))
	},
	{
		id: 'week', group: 'The team', title: 'Last week in an email', does: 'Every Monday it emails how many bookings went out last week, what is out now and what is late.', asks: 'who gets it',
		flow: flow(
			at('week', '08:00', { weekday: 'mon' }), step('date', 'A week ago', { at: '{{now}}', side: 'before', n: 7, unit: 'days' }),
			op('listBookings', 'Picked up last week', { pickup_from: '{{s1.date}}', pickup_to: '{{now}}', limit: 100 }),
			op('listBookings', 'Late now', { overdue: 'yes', limit: 100 }),
			mail('Send it', '', 'Last week: {{s2.data|count}} bookings', 'Since {{s1.date|day}}:\n\n{{s2.data|count}} bookings were picked up.\n{{s3.data|count}} are late now:\n{{s3.data|lines}}')
		)
	},
	{
		id: 'money-week', group: 'Money', title: 'What is open, each Friday', does: 'Every Friday it adds up what is still open on invoices and emails it.', asks: 'who gets it',
		flow: flow(
			at('week', '16:00', { weekday: 'fri' }), op('listInvoices', 'Open invoices', { status: 'open', limit: 100 }),
			step('sum', 'How much', { list: '{{s1.data}}', of: 'owed_cents' }),
			mail('Send it', '', 'Still open: {{s2.sum|money}}', '{{s1.data|count}} invoices are open, {{s2.sum|money}} in all.')
		)
	},
	{
		id: 'send-out', group: 'Other systems', title: 'Tell another system about each booking', does: 'Posts every new booking as JSON to an address of yours, and tries again when it can’t be reached.', asks: 'the address',
		flow: flow(
			event('booking.created', undefined, 'once'),
			step('request', 'Post it', {
				method: 'POST', url: '',
				body: '{\n  "booking": {{trigger.id}},\n  "who": "{{trigger.booking.borrower}}",\n  "from": "{{trigger.booking.pickup_at}}",\n  "to": "{{trigger.booking.return_at}}"\n}',
				tries: 5
			})
		)
	},
	{
		id: 'take-in', group: 'Other systems', title: 'Another system adds a person', does: 'A form or another program posts a name and an email address. Whoever isn’t here yet is added.',
		flow: flow(
			{ kind: 'web', set: {}, only: so(['{{trigger.given.email}}', 'full'], ['{{trigger.given.name}}', 'full']) },
			op('listBorrowers', 'Are they here?', { q: '{{trigger.given.email}}', limit: 1 }),
			when('Are they new?', so(['{{s1.data}}', 'empty']), [op('createBorrower', 'Add them', { name: '{{trigger.given.name}}', email: '{{trigger.given.email}}' })])
		)
	}
];

/** The plugins a workflow leans on that aren't here now, by what its steps and events ask for. */
export function missingFor(f: Flow, has: { kinds: Set<string>; events: Set<string>; plugins: Map<string, string> }): string[] {
	const out = new Set<string>();
	if (f.trigger.kind === 'event') for (const e of (f.trigger.set.events ?? '').split(',').filter(Boolean)) if (!has.events.has(e)) out.add(has.plugins.get(e.split('.')[0]) ?? e.split('.')[0]);
	for (const s of every(f.steps)) if (s.kind.startsWith('op:') && !has.kinds.has(s.kind)) out.add(has.plugins.get(OPS_OF[s.kind.slice(3)] ?? '') ?? 'another plugin');
	return [...out];
}
/** Which plugin the operations above belong to, for the word on a template whose plugin isn't installed. */
const OPS_OF: Record<string, string> = {
	addShiftNote: 'shift-notes', getInvoice: 'pricing', listInvoices: 'pricing', listMoreTime: 'portal', giveMoreTime: 'portal',
	refuseMoreTime: 'portal', getQuote: 'pricing', getContract: 'pricing', getIncident: 'incidents', listIncidents: 'incidents',
	getSubrental: 'supply', approveRoomBooking: 'rooms', denyRoomBooking: 'rooms', approveProduction: 'productions',
	sendProductionBack: 'productions', listVehiclePapers: 'vehicles', getVehicleTrip: 'vehicles', getDeal: 'crm',
	addTask: 'tasks', listTasks: 'tasks', getTimeOff: 'staffing', approveTimeOff: 'staffing', declineTimeOff: 'staffing', getSupplierBill: 'supply',
	listDealLinks: 'crm', moveDeal: 'crm', getSharedMail: 'mailbox', classifyWithAi: 'assistant', inviteToPortal: 'portal', listDeliveries: 'projects'
};
/** What those plugins are called, also while they aren't installed. */
export const PLUGIN_NAMES = new Map([
	['shift-notes', 'Shift notes'], ['pricing', 'Pricing and invoices'], ['portal', 'Customer portal'],
	['holds', 'Holds, strikes and no-shows'], ['incidents', 'Incidents and repairs'], ['supply', 'Suppliers and subrentals'],
	['rooms', 'Room bookings'], ['productions', 'Productions'], ['certifications', 'Training and certifications'],
	['insurance', 'Insurance certificates'], ['vehicles', 'Vehicles'], ['crm', 'CRM'], ['mailbox', 'Mailboxes'], ['tasks', 'Tasks'],
	['staffing', 'Staffing schedule'], ['profit', 'Job profit'], ['assistant', 'AI booking helper'], ['keywords', 'Keywords'], ['projects', 'Projects']
]);
