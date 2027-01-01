// Crew on jobs in the API (opencinecheck.com/docs/developers/api): each button of its pages as an address, and its records read back.
import type { HookContext } from '../../lib/plugin-api.ts';
import { nullable, S } from '../../lib/api-kit.ts';
import { centsBox, dayBox, idBox, oneBox, textBox, timeBox, wholeBox, yesBox, type Box, type PageApi } from '../../lib/page-api.ts';
import { moneyInputText } from '../../lib/money.ts';
import { toWall } from '../kit.ts';
import { ASK, AWAY, ID, PEOPLE, PERS, personOf, PLACE, placeOf, SEE_COST } from './store.ts';

const only = (sql: string, description: string) => ({ sql, param: { type: 'integer' as const, description } });
const DATE = { type: 'string', format: 'date' }, PER = { type: 'string', enum: PERS };
const staff = (col: string) => `coalesce((SELECT s.${col} FROM staff s WHERE s.id = t.staff_id), t.${col})`;
const job: Record<string, Box> = {
	role: textBox('role', 60, 'What they do: “Grip”.'), start: timeBox('start'), end: timeBox('end'), where: textBox('where', 200), note: textBox('note', 1000, 'They read it.')
};
const who: Record<string, Box> = { phone: textBox('phone', 40), does: textBox('does', 200, 'What they do, with commas between.'), notes: textBox('notes', 1000, 'Only planners read them.') };
const needed = (b: Box): Box => ({ ...b, required: true });
const other: Record<string, Box> = { kind: oneBox('kind', ['freelancer', 'company']), name: textBox('name', 120), email: textBox('email', 200), ...who };
const placeId = async (ctx: HookContext, ask: number | null) => Number((await ctx.db.get<{ place_id: number }>(`SELECT place_id FROM ${ASK} WHERE id = ?`, ask ?? 0))?.place_id ?? 0) || null;

export const pageApi: PageApi = {
	scope: ID,
	scopes: [
		{ key: `${ID}:read`, label: 'Read crew', hint: 'Places on bookings, who is on them, who was asked, and the crew list with emails and phones, from Crew on jobs.', permission: `${ID}.use` },
		{ key: `${ID}:write`, label: 'Answer for oneself', hint: 'Say yes or no to a job, or that one can’t come after all.', permission: `${ID}.use` },
		{ key: `${ID}:manage`, label: 'Plan crew', hint: 'Keep the crew list, add places to bookings, ask people and put them on.', permission: `${ID}.admin` },
		{ key: `${ID}-costs:read`, label: 'Read what crew costs', hint: 'What people get, and what places on bookings cost and bring in.', permission: SEE_COST },
		{ key: `${ID}-costs:write`, label: 'Set what crew costs', hint: 'What people get, and what places on bookings cost and bring in.', permission: SEE_COST }
	],
	records: [
		{
			schema: 'CrewPlace', word: 'place', table: PLACE, path: '/crew-places',
			fields: {
				booking_id: ['t.booking_id', S.id], role: ['t.role', S.str], start: ['t.start_at', S.time], end: ['t.end_at', S.time], where: ['t.at_where', S.str], note: ['t.note', S.str],
				person_id: ['t.person_id', { ...nullable(S.id), description: 'Who is on it.' }],
				state: [
					`CASE WHEN t.person_id IS NOT NULL AND t.agreed_start = t.start_at AND t.agreed_end = t.end_at THEN 'on' WHEN t.person_id IS NOT NULL THEN 'changed' WHEN EXISTS (SELECT 1 FROM ${ASK} a WHERE a.place_id = t.id AND a.answer = '') THEN 'asked' ELSE 'open' END`,
					{ type: 'string', enum: ['on', 'changed', 'asked', 'open'], description: '`changed`: somebody is on it, and said yes to other times.' }
				]
			},
			list: { op: 'listCrewPlaces', summary: 'List places for crew on bookings', only: {
				booking_id: only('t.booking_id = ?', 'Only on this booking.'), person_id: only('t.person_id = ?', 'Only those this person is on.'),
				ends_after: { sql: 't.end_at > ?', param: { type: 'string', format: 'date-time', description: 'Only those that end after this moment, in UTC (`2027-03-01T00:00:00.000Z`).' } }
			} },
			get: { op: 'getCrewPlace', summary: 'One place' }
		},
		{
			schema: 'CrewMember', word: 'person', table: PEOPLE, path: '/crew', where: 't.removed_at IS NULL', permission: `${ID}.admin`,
			fields: { staff_id: ['t.staff_id', nullable(S.id)], kind: ['t.kind', { type: 'string', enum: ['staff', 'freelancer', 'company'] }], name: [staff('name'), S.str], email: [staff('email'), S.str], phone: ['t.phone', S.str], does: ['t.does', S.str], notes: ['t.notes', S.str] },
			list: { op: 'listCrewMembers', summary: 'List the crew' }, get: { op: 'getCrewMember', summary: 'One of the crew' }
		},
		{
			schema: 'CrewAsk', word: 'question', table: ASK, path: '/crew-asks', permission: `${ID}.admin`,
			fields: {
				place_id: ['t.place_id', S.id], person_id: ['t.person_id', S.id], start: ['t.start_at', S.time], end: ['t.end_at', S.time], asked_at: ['t.asked_at', S.time],
				answer: ['t.answer', { type: 'string', enum: ['', 'yes', 'no', 'late', 'stopped', 'out'], description: '`late`: a yes after somebody else’s. `out`: a yes taken back.' }], answered_at: ['t.answered_at', nullable(S.time)], words: ['t.words', S.str]
			},
			list: { op: 'listCrewAsks', summary: 'List who was asked and what they said', only: { place_id: only('t.place_id = ?', 'Only for this place.'), person_id: only('t.person_id = ?', 'Only this person.') } }
		},
		{
			schema: 'CrewAway', word: 'days away', table: AWAY, path: '/crew-away', permission: `${ID}.admin`,
			fields: { person_id: ['t.person_id', S.id], from: ['t.from_on', DATE], to: ['t.to_on', DATE], note: ['t.note', S.str] }, list: { op: 'listCrewAway', summary: 'List days people are away', only: { person_id: only('t.person_id = ?', 'Only this person.') } }
		},
		{
			schema: 'CrewCost', word: 'place', table: PLACE, path: '/crew-costs', scope: `${ID}-costs`, permission: SEE_COST,
			fields: {
				booking_id: ['t.booking_id', S.id], cost_cents: ['CASE WHEN t.person_id IS NULL THEN t.plan_cents ELSE t.pay_cents END', { ...nullable(S.int), description: 'What whoever does it gets, for one `per`.' }],
				per: ['CASE WHEN t.person_id IS NULL THEN t.per ELSE coalesce(t.pay_per, t.per) END', PER], hours_hundredths: ['t.hours', { ...nullable(S.int), description: 'Hours in all, in hundredths: 950 is 9.5 hours.' }],
				bill_cents: ['t.bill_cents', { ...nullable(S.int), description: 'What the customer pays, for one `bill_per`.' }], bill_per: ["coalesce(t.bill_per, 'day')", PER], paid_cents: ['t.paid_cents', { ...nullable(S.int), description: 'What it came to in the end; it counts in place of the rate.' }]
			},
			list: { op: 'listCrewCosts', summary: 'List what places cost and bring in', description: 'The id is the place’s.', only: { booking_id: only('t.booking_id = ?', 'Only on this booking.') } }, get: { op: 'getCrewCost', summary: 'What one place costs' }
		},
		{
			schema: 'CrewPay', word: 'person', table: PEOPLE, path: '/crew-pay', where: 't.removed_at IS NULL', scope: `${ID}-costs`, permission: SEE_COST, fields: { cents: ['t.rate_cents', nullable(S.int)], per: ['t.per', PER] },
			list: { op: 'listCrewPay', summary: 'List what people usually get', description: 'The id is the person’s.' }
		}
	],
	acts: [
		{ op: 'addCrewMember', path: '/crew', page: 'add', action: 'add', summary: 'Add a freelancer or a company', description: 'Somebody on staff: `POST /crew/staff`.', takes: { ...other, name: needed(other.name) }, answers: 'CrewMember', which: 'made' },
		{ op: 'addCrewStaff', path: '/crew/staff', page: 'add', action: 'staff', summary: 'Put somebody on staff on the crew list', takes: { staff_id: idBox('staff', '', true), does: who.does }, answers: 'CrewMember', which: 'made' },
		{
			op: 'updateCrewMember', method: 'PATCH', path: '/crew/{id}', page: 'person', action: 'save', id: 'person', idOf: 'The person.', summary: 'Change somebody on the crew', description: 'What you leave out stays as it is. The name and email of somebody on staff are their account’s.', takes: other, answers: 'CrewMember', undoes: true,
			fill: async (ctx, id) => { const p = await personOf(ctx.db, id); return p ? { kind: p.kind, name: p.name, email: p.email, phone: p.phone, does: p.does, notes: p.notes } : {}; }
		},
		{ op: 'removeCrewMember', method: 'DELETE', path: '/crew/{id}', page: 'person', action: 'remove', id: 'person', idOf: 'The person.', summary: 'Take somebody off the crew list', description: 'Refused while they are on a job to come. Their email, phone, pay and notes go for good.', undoes: true },
		{ op: 'addCrewAway', path: '/crew/{id}/away', page: 'person', action: 'away', id: 'person', idOf: 'The person.', summary: 'Write days somebody is away', takes: { from: dayBox('from', '', true), to: dayBox('to', 'The last day; one day when left out.'), note: textBox('note', 120) }, answers: 'CrewMember' },
		{ op: 'removeCrewAway', method: 'DELETE', path: '/crew-away/{id}', page: 'person', action: 'back', id: 'away', idOf: 'The days away.', summary: 'Take days away off again', undoes: true },
		{
			op: 'addCrewPlaces', path: '/crew-places', page: 'booking', action: 'add', summary: 'Add places for crew to a booking', description: 'With `count`, as many alike; the answer is the last one.',
			takes: { booking_id: idBox('booking', '', true), count: wholeBox('count', 1, 20), ...job, role: needed(job.role), start: timeBox('start', '', true), end: timeBox('end', '', true) }, answers: 'CrewPlace', which: 'made'
		},
		{
			op: 'updateCrewPlace', method: 'PATCH', path: '/crew-places/{id}', page: 'place', action: 'save', id: 'place', idOf: 'The place.', summary: 'Change a place', description: 'What you leave out stays as it is. Whoever is on it stays, and their yes was to the times before.', takes: job, answers: 'CrewPlace', undoes: true,
			fill: async (ctx, id) => { const p = await placeOf(ctx.db, id); return p ? { role: p.role, start: toWall(new Date(p.start_at), ctx.zone), end: toWall(new Date(p.end_at), ctx.zone), where: p.at_where, note: p.note } : {}; }
		},
		{ op: 'removeCrewPlace', method: 'DELETE', path: '/crew-places/{id}', page: 'place', action: 'drop', id: 'place', idOf: 'The place.', summary: 'Take a place off a booking', undoes: true },
		{ op: 'askCrew', path: '/crew-places/{id}/ask', page: 'place', action: 'ask', id: 'place', idOf: 'The place.', summary: 'Ask somebody for a place', description: 'The first yes has it, so several may be asked, one call each. The email goes when “Crew: can you do this job?” is on.', takes: { person_id: idBox('person', '', true) }, answers: 'CrewAsk', which: 'made' },
		{ op: 'stopCrewAsk', path: '/crew-asks/{id}/stop', page: 'place', action: 'stop', id: 'ask', idOf: 'The question.', summary: 'Take a question back', answers: 'CrewPlace', which: placeId, undoes: true },
		{ op: 'putCrewOn', path: '/crew-places/{id}/person', page: 'place', action: 'on', id: 'place', idOf: 'The place.', summary: 'Put somebody on a place', description: 'Refused when they are on another booking then, and on a day they are away unless `anyway`.', takes: { person_id: idBox('person', '', true), anyway: yesBox('anyway', 'They come although they are away.') }, answers: 'CrewPlace' },
		{ op: 'takeCrewOff', method: 'DELETE', path: '/crew-places/{id}/person', page: 'place', action: 'off', id: 'place', idOf: 'The place.', summary: 'Take somebody off a place', answers: 'CrewPlace', undoes: true },
		{ op: 'moveCrew', path: '/bookings/{id}/crew/move', page: 'booking', action: 'along', id: 'booking', idOf: 'The booking.', summary: 'Move the crew along with a booking that moved', description: 'Refused, with the name, when somebody is on another booking at the new time.', undoes: true },
		{ op: 'keepCrew', path: '/bookings/{id}/crew/keep', page: 'booking', action: 'keep', id: 'booking', idOf: 'The booking.', summary: 'Keep the crew’s times on a booking that moved' },
		{ op: 'acceptCrewAsk', path: '/crew-asks/{id}/yes', page: 'mine', action: 'yes', id: 'ask', idOf: 'The question.', summary: 'Say yes to a job', description: 'Only whoever was asked can.', takes: { words: textBox('words', 300) } },
		{ op: 'declineCrewAsk', path: '/crew-asks/{id}/no', page: 'mine', action: 'no', id: 'ask', idOf: 'The question.', summary: 'Say no to a job', description: 'Only whoever was asked can.', takes: { words: textBox('words', 300) } },
		{ op: 'leaveCrewPlace', path: '/crew-places/{id}/leave', page: 'mine', action: 'out', id: 'place', idOf: 'The place.', summary: 'Say one can’t come after all', description: 'Only whoever is on it can, before it begins.', takes: { words: textBox('words', 300) }, undoes: true },
		{
			op: 'setCrewCost', method: 'PATCH', path: '/crew-costs/{id}', page: 'costs', action: 'save', id: 'place', idOf: 'The place.', scope: `${ID}-costs`, summary: 'Set what a place costs and brings in', description: 'What you leave out stays as it is.', answers: 'CrewCost', undoes: true,
			takes: { cost_cents: centsBox('cost'), per: oneBox('per', PERS), hours: textBox('hours', 10, 'Hours in all: “9.5”.'), bill_cents: centsBox('bill'), bill_per: oneBox('bill_per', PERS), paid_cents: centsBox('paid', 'What it came to in the end.') },
			fill: async (ctx, id) => {
				const p = await placeOf(ctx.db, id);
				return p ? { cost: moneyInputText(p.person_id ? p.pay_cents : p.plan_cents), per: p.person_id ? p.pay_per ?? p.per : p.per, hours: p.hours === null ? '' : String(p.hours / 100), bill: moneyInputText(p.bill_cents), bill_per: p.bill_per ?? 'day', paid: moneyInputText(p.paid_cents) } : {};
			}
		},
		{
			op: 'setCrewPay', method: 'PATCH', path: '/crew-pay/{id}', page: 'costs', action: 'pay', id: 'person', idOf: 'The person.', scope: `${ID}-costs`, summary: 'Set what somebody usually gets', description: 'What was agreed on a booking stays.', answers: 'CrewPay', undoes: true,
			takes: { cents: centsBox('pay'), per: oneBox('pay_per', PERS) }, fill: async (ctx, id) => { const p = await personOf(ctx.db, id); return { pay: moneyInputText(p?.rate_cents ?? null), pay_per: p?.per ?? 'day' }; }
		}
	]
};
