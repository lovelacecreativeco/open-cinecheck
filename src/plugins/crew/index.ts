// Crew on jobs: who a booking needs besides its gear, and who does it. Staff, freelancers and companies on one list, places
// on a booking, a plan of who is where, a question by email with a yes or no, and what it all costs.
import type { Plugin } from '../../lib/plugin-api.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { isDay, lw, parseDay } from '../kit.ts';
import { askPage } from './ask.ts';
import { bookingSums, charges, crewOf } from './costs.ts';
import { dimensions, figures, reports } from './figures.ts';
import { homeWidgets } from './home.ts';
import { pageApi } from './page-api.ts';
import { pages } from './pages.ts';
import { asksWhere, HOLDS, HOME, ID, migrations, ofStaff, people, PLACE, placesOn, placesWhere, SEE_COST, stateOf } from './store.ts';
import { bookingBack, bookingMoved, bookingOff, giveOn, toCome, warnShort } from './work.ts';

const PLACE_HOLES = [{ key: 'name', label: 'their first name' }, { key: 'role', label: 'what they would do' }, { key: 'when', label: 'from when to when' }];
const some = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

export const crew: Plugin = withPageApi({
	id: ID,
	name: 'Crew on jobs',
	description: 'Put people on a booking: your own staff, freelancers and companies. Ask them by email, see who is where on one plan, and count what they cost.',
	version: 1,
	category: 'Business',
	bestFor: ['rental', 'education', 'higher-ed'],
	icon: 'who',
	adds: [
		'A crew list: staff, freelancers without a sign-in, and staffing companies', 'Places on a booking: what somebody does, from when to when, and where',
		'A plan of who is where, one or two weeks at a time: drag a job onto a person',
		'A question by email or link with a yes or a no: the first yes has it', 'Nobody on two bookings at the same time',
		'What the crew costs in a booking’s profit, and what the customer pays for it on the bill'
	],
	worksWith: [
		{ id: 'pricing', line: 'what the customer pays for crew is a line of its own on a new quote or invoice, and the costs page says when there is one already.' },
		{ id: 'staffing', line: 'shifts and approved time off show on the plan.' },
		{ id: 'vehicles', line: 'trips somebody drives show on the plan.' },
		{ id: 'projects', line: 'deliveries somebody drives show on the plan.' },
		{ id: 'calendar', line: 'crew shows on the week.' },
		{ id: 'workflows', line: 'a workflow can start when somebody says yes or no, or when a place is still open.' }
	],
	permissions: [{ key: SEE_COST, label: 'See and set what crew costs', hint: 'What people get, what a place on a booking costs, and what the customer pays for it.', admin: true }],
	migrations,
	settings: [
		{ key: 'warn_days', label: 'Say so when a place is open this many days ahead', type: 'number', default: 3, min: 0, max: 60, hint: 'Once for each booking, under the bell and by email if that is on. 0 says nothing.' },
		{
			key: 'tell', label: 'Who gets the email about open places', type: 'text', maxLength: 300, default: '',
			hint: 'One or more addresses, with commas between them. The email itself is switched on under Settings, Email, Automatic emails.'
		}
	],
	autoEmails: [
		{
			key: 'asked', on: false, label: 'Crew: can you do this job?', when: 'Somebody is asked for a place on a booking', to: 'Whoever is asked',
			without: 'You send them the link yourself: it is on the place’s page.', event: 'crew.asked', subject: 'Can you do {{role}}, {{when}}?',
			body: 'Hi {{name}},\n\nWe need somebody for a job:\n\n{{role}}\n{{when}}\nWhere: {{where}}\nPay: {{pay}}\n{{note}}\n\nSay yes or no here:\n{{link}}\n\nWhoever says yes first has it.\n\n{{business}}',
			placeholders: [...PLACE_HOLES, { key: 'where', label: 'where it is' }, { key: 'pay', label: 'what they get' }, { key: 'note', label: 'the note on the place' }, { key: 'link', label: 'the page where they answer' }]
		},
		{
			key: 'off', on: false, label: 'Crew: not needed any more', when: 'Somebody is taken off a place, or its booking is cancelled', to: 'Whoever was on it',
			without: 'You tell them yourself.', event: 'crew.off', subject: 'Not needed any more: {{role}}, {{when}}',
			body: 'Hi {{name}},\n\nYou were on this job, and it isn’t needed any more:\n\n{{role}}\n{{when}}\n\nThank you for keeping the time free. Get in touch if you have a question.\n\n{{business}}', placeholders: PLACE_HOLES
		},
		{
			key: 'answered', on: false, label: 'Crew: somebody answered', when: 'Somebody says yes or no, or can’t come after all', to: 'Whoever asked them',
			without: 'They still see it under the bell.', event: 'crew.answered', subject: '{{person}} {{answer}}: {{role}}, {{when}}', body: '{{person}} {{answer}}.\n\n{{role}}\n{{when}}\n{{words}}\n\n{{link}}\n\n{{business}}',
			placeholders: [
				{ key: 'person', label: 'who answered' }, { key: 'answer', label: 'said yes, said no, or can’t come after all' }, ...PLACE_HOLES.slice(1),
				{ key: 'words', label: 'what they wrote' }, { key: 'link', label: 'the crew of the booking' }
			]
		},
		{
			key: 'short', on: false, label: 'Crew: a place is still open', when: 'A booking begins soon and a place on it has nobody', to: 'The addresses in the settings of Crew on jobs',
			without: 'Administrators still see it under the bell and on Home.', subject: '{{booking}} has nobody yet for {{roles}}',
			body: '{{booking}}, {{when}}: nobody yet for {{roles}}.\n\n{{link}}\n\n{{business}}',
			placeholders: [{ key: 'booking', label: 'its number' }, { key: 'count', label: 'how many places are open' }, { key: 'roles', label: 'what is missing, like “Grip, Driver”' }, PLACE_HOLES[2], { key: 'link', label: 'the crew of the booking' }]
		}
	],
	events: [
		{ type: 'asked', label: 'Somebody is asked for a job (Crew on jobs plugin)', actions: ['crew_asked'], about: 'crew_place' },
		{ type: 'answered', label: 'Somebody says yes or no to a job, or backs out (Crew on jobs plugin)', actions: ['crew_yes', 'crew_no', 'crew_backed_out'], about: 'crew_place' },
		{ type: 'put_on', label: 'Somebody is put on a job (Crew on jobs plugin)', actions: ['crew_put_on'], about: 'crew_place' },
		{ type: 'off', label: 'Somebody is taken off a job, or it is cancelled (Crew on jobs plugin)', actions: ['crew_off'], about: 'crew_place' },
		{ type: 'short', label: 'A job begins soon with nobody on a place (Crew on jobs plugin)', actions: ['due_crew_short'], about: 'booking' },
		{ type: 'question_stopped', label: 'A question to the crew is taken back (Crew on jobs plugin)', actions: ['crew_ask_stopped'], about: 'crew_place' },
		{ type: 'place_added', label: 'A place for crew is added to a booking (Crew on jobs plugin)', actions: ['crew_place_added'], about: 'crew_place' },
		{ type: 'place_changed', label: 'A place for crew is changed (Crew on jobs plugin)', actions: ['crew_place_changed'], about: 'crew_place' },
		{ type: 'place_removed', label: 'A place for crew is taken off a booking (Crew on jobs plugin)', actions: ['crew_place_removed'] },
		{ type: 'cost_set', label: 'What a place for crew costs is written down (Crew on jobs plugin)', actions: ['crew_cost_set'], about: 'crew_place', permission: SEE_COST },
		{ type: 'pay_set', label: 'What somebody on the crew gets is changed (Crew on jobs plugin)', actions: ['crew_pay_set'], about: 'crew_member', permission: SEE_COST },
		{ type: 'person_added', label: 'Somebody is added to the crew list (Crew on jobs plugin)', actions: ['crew_person_added'], about: 'crew_member' },
		{ type: 'person_changed', label: 'Somebody on the crew list is changed, or their days away are (Crew on jobs plugin)', actions: ['crew_person_changed', 'crew_away'], about: 'crew_member' },
		{ type: 'person_removed', label: 'Somebody is taken off the crew list (Crew on jobs plugin)', actions: ['crew_person_removed'] }
	],
	menu: [{
		label: 'Crew', href: HOME, group: 'crew', icon: 'who',
		sub: [{ label: 'Your jobs', href: `${HOME}/mine` }, { label: 'Crew list', href: `${HOME}/people`, admin: true }, { label: 'Add somebody', href: `${HOME}/add`, admin: true }]
	}],
	pages,
	public: { ask: askPage },
	homeWidgets,
	figures, dimensions, reports,
	provides: {
		/** Calendar's week: who is on a job, and places nobody is on yet. */
		calendar: async (ctx, args) => {
			const a = (args ?? {}) as { from?: unknown; to?: unknown }, from = String(a.from ?? ''), to = String(a.to ?? '');
			if (!isDay(from) || !isDay(to)) return [];
			const rows = await placesWhere(ctx.db, `b.status IN ${HOLDS} AND p.start_at >= ? AND p.start_at < ?`, parseDay(from, ctx.zone)!.toISOString(), parseDay(to, ctx.zone)!.toISOString());
			return rows.slice(0, 300).map((p) => ({ at: p.start_at, end: p.end_at, what: `Crew: ${p.role}`, who: `${p.person ?? 'Nobody yet'} (#${p.booking_id})`, href: crewOf(p.booking_id), detail: p.at_where, status: p.person ? 'Planned' : 'Open' }));
		},
		/** Jobs staff are on between two instants, for another plugin that plans people. */
		busy: async (ctx, args) => {
			const a = (args ?? {}) as { from?: unknown; to?: unknown };
			const staff = new Map((await people(ctx.db)).filter((p) => p.staff_id).map((p) => [p.id, p.staff_id!]));
			return (await placesWhere(ctx.db, `p.person_id IS NOT NULL AND b.status IN ${HOLDS} AND p.start_at < ? AND p.end_at > ?`, String(a.to ?? ''), String(a.from ?? '')))
				.filter((p) => staff.has(p.person_id!)).map((p) => ({ staffId: staff.get(p.person_id!)!, start: p.start_at, end: p.end_at, what: `${p.role} on #${p.booking_id}`, bookingId: p.booking_id, href: crewOf(p.booking_id) }));
		}
	},
	beforeUninstall: async ({ db }) => {
		const n = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${PLACE}`))!.n), who = (await people(db)).length;
		return n || who ? `The crew list (${some(who, 'person', 'people')}) and ${some(n, 'place', 'places')} on bookings, with who was asked and what they get.` : '';
	},
	hooks: {
		afterCancel: (ctx, e) => bookingOff(ctx, e.bookingId),
		async afterReopen(ctx, e) { await bookingBack(ctx, e.bookingId); },
		bookingCosts: (ctx, e) => bookingSums(ctx, e.bookingIds),
		extraCharges: (ctx, e) => charges(ctx, e.bookingId),
		async bookingNotices(ctx, e) {
			if (e.status !== 'reserved' && e.status !== 'out') return [];
			const on = await placesOn(ctx.db, [e.bookingId]), ahead = on.filter((p) => new Date(p.end_at) > ctx.now), out = [], action = { label: 'Open its crew', href: crewOf(e.bookingId) };
			const open = ahead.filter((p) => !p.person_id), asked = open.filter((p) => p.asked).length;
			if (on.some(bookingMoved)) out.push({ tone: 'warn' as const, title: `This ${lw(ctx.terms?.booking, 'booking')} moved after its crew was planned`, text: 'Move the crew along, or keep their times.', action });
			else if (ahead.some((p) => stateOf(p) === 'changed')) out.push({ tone: 'warn' as const, title: 'Somebody on the crew said yes to other times', text: 'Ask them again, or put them on again once they know.', action });
			if (open.length) out.push({
				tone: 'warn' as const, title: `${open.length} of ${some(on.length, 'crew place has', 'crew places have')} nobody yet`,
				text: `${[...new Set(open.map((p) => p.role))].join(', ')}${asked ? `. Asked and waiting: ${asked}` : ''}`, action
			});
			return out;
		},
		async bookingLinks(ctx, e) {
			const on = await placesOn(ctx.db, [e.bookingId]);
			if (!on.length && e.status !== 'reserved' && e.status !== 'out') return [];
			return [{ label: on.length ? `Crew: ${on.filter((p) => p.person_id).length} of ${on.length}` : 'Add crew', href: crewOf(e.bookingId) }];
		},
		async waiting(ctx) {
			if (ctx.staffRole === 'admin') {
				const soon = new Date(ctx.now.getTime() + 7 * 864e5).toISOString();
				const n = (await placesWhere(ctx.db, `p.person_id IS NULL AND b.status IN ('reserved', 'out') AND p.start_at < ? AND p.end_at > ?`, soon, ctx.now.toISOString())).length;
				if (n) return { count: n, label: n === 1 ? 'crew place this week has nobody' : 'crew places this week have nobody', href: HOME };
			}
			const me = await ofStaff(ctx.db, ctx.staffId);
			const mine = me ? await asksWhere(ctx.db, `a.person_id = ? AND a.answer = '' AND a.end_at > ?`, me.id, ctx.now.toISOString()) : [];
			return mine.length ? { count: mine.length, label: mine.length === 1 ? 'job you are asked for' : 'jobs you are asked for', href: `${HOME}/mine` } : null;
		},
		async find(ctx, e) {
			const words = e.words.toLowerCase(), rows = ctx.can(`${ID}.admin`) ? (await people(ctx.db)).filter((p) => `${p.name} ${p.does}`.toLowerCase().includes(words)).slice(0, 8) : [];
			return rows.length ? { label: 'Crew', rows: rows.map((p) => ({ label: p.name, note: p.does, href: `${HOME}/person?id=${p.id}` })) } : null;
		},
		async staffHolds(ctx, e) {
			const me = await ofStaff(ctx.db, e.staffId);
			if (!me) return [];
			const n = (await toCome(ctx, me.id)).length;
			return [{
				key: 'crew', count: Math.max(n, 1), label: n ? some(n, 'job they are on', 'jobs they are on') : 'A line on the crew list', then: n ? 'give' : 'end', href: `${HOME}/person?id=${me.id}`,
				hint: n ? 'A job goes to them if they are on the crew list and free then. The others are open again.' : 'They come off the list. Jobs they worked keep their name.'
			}];
		},
		async staffLeaves(ctx, e) { return e.keys.includes('crew') ? giveOn(ctx, e.staffId, e.to ? { id: e.to.id, name: e.to.name } : null) : undefined; },
		tick: async (ctx) => { await warnShort(ctx); }
	}
}, pageApi);
