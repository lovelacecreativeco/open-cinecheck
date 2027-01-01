// Staffing schedule: who covers the counter (and each lab, with Lab check in and out) in a repeating week. Staff
// say when they can work; an administrator sets what each place needs, asks for a suggestion, accepts it (each shift
// checked again) and publishes the week. Busy times learn from the program's own bookings and lab visits: counts
// only, never who. The rules are in schedule.ts and busy.ts (pure, unit-tested).
//
// The weekly most (`max_minutes` in p_staffing_people) lives here only. The Student workers plugin reads and changes
// it in this same table, so there is one number per person whichever page it is set on.
import type { Block, PageContext, Plugin } from '../../lib/plugin-api.ts';
import { csvCell, mig, refuse } from '../kit.ts';
import { CELLS, DAY_END, DAY_NAMES, DAY_SHORT, cellKey, clock, hoursWords } from './schedule.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { apiRoutes, apiSchemas } from './api.ts';
import { homeWidgets } from './home.ts';
import { awayDays, busyBetween, L, leavePage, waitingFor } from './leave.ts';
import {
	PEOPLE, AV, NEEDS, SH, LOOKBACK_DAYS, type Ctx, type ShiftRow, hhmm, days, openHours, places, placeName, shiftRows, putShift, busyFor,
	setNeedsFromBusy, fromBusyTick, busyId, busyCharts
} from './week.ts';
import { weekWords, placeOptions, availabilityPage, schedulePage } from './pages.ts';
export { hoursField, needsSetFromBusyAt } from './pages.ts';

export {
	PEOPLE, places, people, saveAvailability, setMax, putShift, moveShift, suggestion, acceptAll, publish, local, handoverTimes, busyFor,
	busyWeights, setNeedsFromBusy, type Place
} from './week.ts';

const SHIFT_HOLES = [{ key: 'name', label: 'their first name' }, { key: 'shifts', label: 'every shift they have, a line each' }, { key: 'link', label: 'the Staffing page' }];
/** The weekdays the program schedules, 1 for Monday. */
export const week = days;
/** The weekly most someone has set (null: the default applies). Student workers reads this too. */
export async function maxOf(db: PageContext['db'], staffId: number): Promise<number | null> {
	return (await db.get<{ max_minutes: number | null }>(`SELECT max_minutes FROM ${PEOPLE} WHERE staff_id = ?`, staffId))?.max_minutes ?? null;
}

/** Past this many places, their charts are shown one place at a time. */
const MANY_PLACES = 6;

export const staffing: Plugin = withPageApi({
	get apiRoutes() { return apiRoutes; },
	get apiSchemas() { return apiSchemas; },
	id: 'staffing',
	name: 'Staffing schedule',
	description: 'Schedule staff to cover the counter (and labs) in a repeating week. Staff say when they can work; the app suggests shifts from how busy each half hour has been.',
	version: 1,
	category: 'People',
	bestFor: ['education', 'rental'],
	icon: 'calendar',
	adds: [
		'Your availability: tick the half hours you can work', 'Your shifts, once a week is published',
		'Time off: ask, answer, and see the shifts nobody covers',
		'A schedule: needs, suggested shifts, publish (administrators)', 'How busy it gets, learned from bookings and lab visits (counts only)'
	],
	provides: {
		/** Semesters' list at the end of a term: a week's schedule repeats until somebody changes it. */
		async endOfTerm(ctx) {
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${SH} WHERE published = 1`))?.n ?? 0);
			return [{ count: n, label: 'Shifts a week that go on after the term', href: '/p/staffing/schedule' }];
		},
		/** When staff are taken between two instants: shifts and time off. Never why. */
		busy(ctx, args) {
			const a = (args ?? {}) as { from?: unknown; to?: unknown }, from = new Date(String(a.from)), to = new Date(String(a.to));
			return from < to ? busyBetween(ctx, from, to) : [];
		},
		/** Who is off between two days, for the Calendar: `{ from, to }` (days, to not included). Never why. */
		calendar: (ctx, args) => awayDays(ctx, String((args as { from?: unknown })?.from ?? ''), String((args as { to?: unknown })?.to ?? ''))
	},
	settings: [
		{
			key: 'days', label: 'Days to schedule', type: 'text', default: 'mon-fri',
			options: [{ value: 'mon-fri', label: 'Monday to Friday' }, { value: 'mon-sat', label: 'Monday to Saturday' }, { value: 'all', label: 'Every day' }]
		},
		{
			key: 'openFrom', label: 'The counter opens at', type: 'text', default: '09:00',
			options: CELLS.map((m) => ({ value: hhmm(m), label: clock(m) })), hint: 'Busy times ask for at least one person from then.'
		},
		{ key: 'openUntil', label: 'The counter closes at', type: 'text', default: '17:00', options: [...CELLS.slice(1), DAY_END].map((m) => ({ value: hhmm(m), label: clock(m) })) },
		{ key: 'perPerson', label: 'Pick-ups and returns an hour one person handles', type: 'number', default: 6, min: 1, max: 100 },
		{ key: 'labPerPerson', label: 'People in a lab one person looks after', type: 'number', default: 20, min: 1, max: 500 },
		{ key: 'defaultMax', label: 'Most hours a week, when none is set for someone', type: 'number', default: 20, min: 1, max: 80 },
		{ key: 'leaveDays', label: 'Vacation days a year', type: 'number', default: 0, min: 0, max: 366, hint: '0 doesn’t count them. You can set it for one person on the Time off page.' }
	],
	autoEmails: [
		{
			key: 'your_shifts', on: false, label: 'Your shifts', when: 'The week is published with new shifts for somebody',
			to: 'That person on staff', without: 'They see their shifts on the Staffing page only.', subject: 'Your shifts at {{business}}',
			body: 'Hi {{name}},\n\nThese are your shifts each week now:\n\n{{shifts}}\n\nSee the week: {{link}}', placeholders: SHIFT_HOLES
		},
		{
			key: 'shift_gone', on: false, label: 'A shift taken off', when: 'A shift somebody was already told about is removed',
			to: 'That person on staff', without: 'They see it on the Staffing page only.', subject: 'Your shift was taken off: {{shift}}',
			body: 'Hi {{name}},\n\nYou don’t work this shift any more: {{shift}}.\n\nYour shifts each week now:\n\n{{shifts}}\n\nSee the week: {{link}}',
			placeholders: [...SHIFT_HOLES, { key: 'shift', label: 'the shift taken off' }]
		},
		{
			key: 'leave_asked', on: false, label: 'Somebody asks for time off', when: 'Time off is asked for', to: 'Every administrator',
			without: 'It waits on the Time off page and under the bell.', subject: '{{name}} asks for time off: {{days}}', event: 'staffing.leave_asked',
			body: '{{name}} asks for time off ({{kind}}): {{days}}.\n\n{{note}}\n\nTheir shifts on those days:\n\n{{shifts}}\n\nAnswer it: {{link}}',
			placeholders: [
				{ key: 'name', label: 'who asks' }, { key: 'days', label: 'the days' }, { key: 'kind', label: 'what kind' }, { key: 'note', label: 'their note' },
				{ key: 'shifts', label: 'their shifts on those days, a line each' }, { key: 'link', label: 'the Time off page' }
			]
		},
		{
			key: 'leave_answered', on: false, label: 'Time off is answered', when: 'An administrator approves or declines time off', to: 'Whoever asked',
			without: 'They see the answer on the Time off page and under the bell.', subject: 'Your time off is {{answer}}: {{days}}',
			body: 'Hi {{name}},\n\nYour time off, {{days}}, is {{answer}}.\n\n{{note}}\n\n{{link}}',
			placeholders: [
				{ key: 'name', label: 'their first name' }, { key: 'days', label: 'the days' }, { key: 'answer', label: '“approved” or “declined”' },
				{ key: 'note', label: 'what the administrator wrote' }, { key: 'link', label: 'the Time off page' }
			]
		}
	],
	events: [
		{ type: 'availability_changed', label: 'Somebody says when they can work (Staffing schedule plugin)', actions: ['staffing_availability_saved'] },
		{ type: 'need_added', label: 'The schedule needs more people somewhere (Staffing schedule plugin)', actions: ['staffing_need_added'] },
		{ type: 'published', label: 'The staff schedule is published (Staffing schedule plugin)', actions: ['staffing_published'] },
		{ type: 'shift_added', label: 'A shift is added (Staffing schedule plugin)', actions: ['staffing_shift_added'] },
		{ type: 'shift_removed', label: 'A shift is removed (Staffing schedule plugin)', actions: ['staffing_shift_removed'] },
		{ type: 'availability', label: 'Somebody says when they can work (Staffing schedule plugin)', actions: ['staffing_availability_saved'] },
		{ type: 'leave_asked', label: 'Somebody asks for time off (Staffing schedule plugin)', actions: ['staffing_leave_asked'], about: 'time_off' },
		{ type: 'leave_approved', label: 'Time off is approved (Staffing schedule plugin)', actions: ['staffing_leave_approved'], about: 'time_off' },
		{ type: 'leave_declined', label: 'Time off is declined (Staffing schedule plugin)', actions: ['staffing_leave_declined'], about: 'time_off' },
		{ type: 'leave_cancelled', label: 'Time off is taken back (Staffing schedule plugin)', actions: ['staffing_leave_cancelled'], about: 'time_off' },
		{ type: 'shift_moved', label: 'A shift is given to somebody else (Staffing schedule plugin)', actions: ['staffing_shift_moved'] }
	],
	migrations: [
		mig('001_schedule', `CREATE TABLE ${PEOPLE} (staff_id INTEGER PRIMARY KEY REFERENCES staff(id), max_minutes INTEGER, wish_minutes INTEGER, updated_at TEXT NOT NULL);
CREATE TABLE ${AV} (staff_id INTEGER NOT NULL REFERENCES staff(id), weekday INTEGER NOT NULL, minute INTEGER NOT NULL, PRIMARY KEY (staff_id, weekday, minute));
CREATE TABLE ${NEEDS} (id INTEGER PRIMARY KEY, place TEXT NOT NULL, weekday INTEGER NOT NULL, start_min INTEGER NOT NULL, end_min INTEGER NOT NULL, people INTEGER NOT NULL, created_at TEXT NOT NULL, CHECK (end_min > start_min AND people > 0));
CREATE TABLE ${SH} (id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), place TEXT NOT NULL, weekday INTEGER NOT NULL, start_min INTEGER NOT NULL, end_min INTEGER NOT NULL, published INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT NOT NULL, CHECK (end_min > start_min));
CREATE INDEX ${SH}_who ON ${SH}(staff_id, weekday)`),
		mig('002_from_busy', `ALTER TABLE ${NEEDS} ADD COLUMN from_busy INTEGER NOT NULL DEFAULT 0`),
		mig('003_leave', `ALTER TABLE ${PEOPLE} ADD COLUMN leave_days INTEGER;
CREATE TABLE ${L} (id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), kind TEXT NOT NULL, from_on TEXT NOT NULL, to_on TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL, days INTEGER NOT NULL, asked_at TEXT NOT NULL, decided_at TEXT, decided_by INTEGER, answer TEXT NOT NULL DEFAULT '');
CREATE INDEX ${L}_when ON ${L}(status, from_on, to_on);
CREATE INDEX ${L}_who ON ${L}(staff_id, from_on)`)
	],
	homeWidgets,
	hooks: {
		async waiting(ctx) {
			const n = ctx.staffRole === 'admin' ? await waitingFor(ctx.db) : 0;
			return n ? { count: n, label: n === 1 ? 'request for time off' : 'requests for time off', href: '/p/staffing/leave' } : null;
		},
		async staffHolds(ctx, e) {
			const r = await ctx.db.get<{ n: number; m: number | null }>(`SELECT count(*) AS n, sum(end_min - start_min) AS m FROM ${SH} WHERE staff_id = ?`, e.staffId), n = Number(r?.n ?? 0);
			return [{
				key: 'shifts', count: n, label: `${n} ${n === 1 ? 'shift' : 'shifts'} a week, ${hoursWords(Number(r?.m ?? 0))}`, then: 'give',
				href: '/p/staffing/schedule',
				hint: 'Each is checked against the hours the other person has already. One that doesn’t fit is left open.'
			}];
		},
		async staffLeaves(ctx, e) {
			const c = { ...ctx, staffId: ctx.staffId ?? 0 } as Ctx, ps = await places(c);
			const mine = await ctx.db.all<ShiftRow>(`SELECT * FROM ${SH} WHERE staff_id = ? ORDER BY weekday, start_min`, e.staffId), open: string[] = [], notes: string[] = [];
			await ctx.db.run(`DELETE FROM ${SH} WHERE staff_id = ?`, e.staffId);
			for (const s of mine) if (!e.to
				|| !(await putShift(
					c, { personId: e.to.id, place: s.place, weekday: s.weekday, start: s.start_min, end: s.end_min }, false
				)).ok) open.push(`${DAY_SHORT[s.weekday]} ${clock(s.start_min)} to ${clock(s.end_min)}, ${placeName(ps, s.place)}`);
			const given = mine.length - open.length;
			if (given) notes.push(`${given} ${given === 1 ? 'shift is' : 'shifts are'} ${e.to!.name}’s now. Publish the week under Staffing schedule so they see ${given === 1 ? 'it' : 'them'}.`);
			if (open.length) notes.push(`${open.length} ${open.length === 1 ? 'shift has' : 'shifts have'} nobody: ${open.slice(0, 6).join('; ')}${open.length > 6 ? `, and ${open.length - 6} more` : ''}.`);
			return notes;
		}
	},
	menu: [
		{ label: 'Your shifts', href: '/p/staffing', group: 'crew', icon: 'calendar' },
		{ label: 'Your availability', href: '/p/staffing/availability', group: 'crew', icon: 'clock' },
		{ label: 'Time off', href: '/p/staffing/leave', group: 'crew', icon: 'light', words: 'vacation holiday sick leave absence days off' },
		{ label: 'Staffing schedule', href: '/p/staffing/schedule', group: 'crew', admin: true, icon: 'who', sub: [{ label: 'How busy it gets', href: '/p/staffing/busy' }] }
	],
	files: {
		busy: {
			admin: true,
			async make(ctx) {
				const busy = await busyFor(ctx);
				const lines = [['Place', 'Day', 'From', 'Average'].map(csvCell).join(',')];
				for (const p of await places(ctx)) for (const wd of days(ctx)) for (const m of CELLS) {
					const v = busy.get(p.key)!.avg.get(cellKey(wd, m)) ?? 0;
					if (v) lines.push([p.name, DAY_NAMES[wd], clock(m), v.toFixed(2)].map(csvCell).join(','));
				}
				return { filename: 'how-busy.csv', type: 'text/csv', body: lines.join('\r\n') + '\r\n' };
			}
		},
		shifts: {
			admin: true,
			async make(ctx) {
				const ps = await places(ctx);
				const lines = [['Day', 'From', 'Until', 'Place', 'Name', 'Hours', 'Published'].map(csvCell).join(',')];
				for (const r of await shiftRows(ctx)) lines.push([
					DAY_NAMES[r.weekday], clock(r.start_min), clock(r.end_min), placeName(ps, r.place), r.name,
					((r.end_min - r.start_min) / 60).toFixed(2), r.published ? 'yes' : 'not yet'
				].map(csvCell).join(','));
				return { filename: 'staffing-week.csv', type: 'text/csv', body: lines.join('\r\n') + '\r\n' };
			}
		}
	},
	pages: {
		'': {
			async load(ctx) {
				const ps = await places(ctx);
				const mine = (await shiftRows(ctx, ctx.staffId)).filter((r) => r.published);
				const total = mine.reduce((n, r) => n + (r.end_min - r.start_min), 0);
				const blocks: Block[] = [
					mine.length
						? { type: 'stats', items: [{ label: 'Your hours a week', value: weekWords(total) }, { label: 'Shifts', value: mine.length }] }
						: {
							type: 'notice', tone: 'info', title: 'No shifts published for you yet',
							text: 'Tick the times you can work under Your availability. Your shifts show here once an administrator publishes the week.',
							action: { label: 'Your availability', href: '/p/staffing/availability' }
						},
					{
						type: 'table', caption: 'Your shifts, every week', columns: ['Day', 'From', 'Until', 'Where'], empty: 'None yet.',
						rows: mine.map((r) => ({ cells: [DAY_NAMES[r.weekday], clock(r.start_min), clock(r.end_min), placeName(ps, r.place)] }))
					},
					{
						type: 'links', style: 'plain',
						items: [{ label: 'Your availability', href: '/p/staffing/availability' }, ...(ctx.staffRole === 'admin' ? [{ label: 'Staffing schedule', href: '/p/staffing/schedule' }] : [])]
					}
				];
				return { title: 'Your shifts', intro: 'The same every week until the schedule changes.', blocks };
			}
		},
		availability: availabilityPage,
		leave: leavePage(days),
		schedule: schedulePage,
		busy: {
			admin: true,
			later: busyCharts,
			async load(ctx) {
				const open = openHours(ctx);
				// A few places are all drawn; with many, one at a time, the counter first.
				const ps = await places(ctx), many = ps.length > MANY_PLACES;
				const place = ps.find((p) => p.key === ctx.url.searchParams.get('place')) ?? ps[0];
				const blocks: Block[] = [
					...(many
						? [{
							type: 'form' as const, id: 'which', method: 'get' as const, action: '', submit: 'Show', inline: true, tone: 'quiet' as const,
							fields: [{ name: 'place', label: 'Place', type: 'select' as const, required: true, value: place.key, options: placeOptions(ps) }]
						}]
						: []),
					...(many ? [place] : ps).map((p) => ({ type: 'later' as const, id: busyId(p.key), title: p.name }))
				];
				blocks.push(
					{ type: 'links', items: [{ label: 'Download it all (CSV)', href: '/p/staffing/files/busy' }] },
					{ type: 'form', id: 'from-busy', action: 'fromBusy', submit: 'Set needs from busy times', title: 'Set the needs from this', tone: 'quiet', fields: [fromBusyTick(ctx, open)] },
					{
						type: 'fold', title: 'How this is counted',
						blocks: [{
							type: 'text',
							text: `Averages over the last ${LOOKBACK_DAYS} days: for the counter, the times gear really went out and came back in each half hour (a booking nobody collected doesn’t count); for a lab, people there. Each weekday is averaged over the days of it that had any. Counts only, never who.`
						}]
					}
				);
				return { title: 'How busy it gets', intro: `A usual week, from the last ${LOOKBACK_DAYS} days.`, blocks };
			},
			actions: {
				async fromBusy(ctx) {
					if (ctx.form.get('sure') !== 'yes') return refuse('Tick that every need you have now is replaced.', 'sure');
					const r = await setNeedsFromBusy(ctx);
					return { ...r, action: { label: 'See the needs', href: '/p/staffing/schedule#needs' } };
				}
			}
		}
	}
}, pageApi);
