// Opening hours and closures: the room's weekly hours, holidays and closed days (whole or part). A booking whose
// pick-up or return falls outside them is refused in words (beforeBooking), and so is a return time changed to one
// (beforeBookingChange): a return on a closed day is refused with the next open time to use, never moved without a
// word (and billed for days nobody asked for). Closing a day shows the
// bookings it falls on first, moves the returns due then, says so on each one's page and by email, and keeps the
// pick-ups it leaves listed until someone has dealt with them (closing.ts). A checkout started by scanning is picked up now, at the
// counter, so its pick-up is never refused.
import { readJson } from '../../lib/json.ts';
import type { Block, BlocksPage, HomePart, HookContext, PageContext, Plugin, PluginDb, PluginNotice } from '../../lib/plugin-api.ts';
import { day, dayAt, inSiteWords, parseDay, toDay, when } from '../kit.ts';
import { EMAILS, keepAsIs, keptTable, leftOver, settle, tell, tryOut, type Hours, type Touched } from './closing.ts';
import { clock, collectBy, movedReturn, nextOpen, nextPickup, readWeek, local, spanWords, spansOn, timeProblem, WEEKDAYS, isHm, type Closure, type Week } from './hours.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';

export const ID = 'hours';
const W = 'p_hours_week';
const C = 'p_hours_closures';
/** One row while the counter says it will be back; past its time it says nothing, so nobody has to remember to end it. */
const AWAY = 'p_hours_away';
/** The minutes the counter can say it is away for. */
export const AWAY_MINUTES = [5, 10, 15, 20, 30, 45, 60];

/** When the counter said it will be back, while that is still ahead. */
const awayUntil = async (ctx: Pick<HookContext, 'db' | 'now'>) => {
	const r = await ctx.db.get<{ until: string }>(`SELECT until FROM ${AWAY} WHERE id = 1`);
	return r && new Date(r.until) > ctx.now ? new Date(r.until) : null;
};

export async function weekOf(db: PluginDb): Promise<Week> {
	const out: Week = {};
	for (const r of await db.all<{ weekday: number; opens: string; closes: string }>(`SELECT weekday, opens, closes FROM ${W}`)) out[r.weekday] = { opens: r.opens, closes: r.closes };
	return out;
}
export async function closuresOf(db: PluginDb, fromDate = '0000-00-00'): Promise<Array<Closure & { id: number }>> {
	return db.all<Closure & { id: number }>(`SELECT id, date, from_time AS "from", to_time AS "to", name FROM ${C} WHERE date >= ? ORDER BY date, from_time`, fromDate);
}

type Ctx = Pick<HookContext, 'db' | 'core' | 'zone' | 'now'>;
const hoursNow = async (ctx: Pick<HookContext, 'db' | 'zone' | 'now'>): Promise<Hours> => ({ week: await weekOf(ctx.db), closures: await closuresOf(ctx.db, toDay(ctx.now, ctx.zone)) });

/** Saves a change of hours and settles the bookings it falls on, together: both or neither.
 * @param quiet Nobody is emailed. */
async function changeHours(ctx: Ctx, save: () => Promise<void>, quiet = false): Promise<Touched[]> {
	const before = await hoursNow(ctx);
	return await ctx.core.transaction(async () => {
		await save();
		const touched = await settle(ctx, before, await hoursNow(ctx));
		await tell(ctx, touched, quiet);
		return touched;
	});
}
/** The same without telling anybody, for a look before it is done. */
async function changeHoursQuietly(ctx: Ctx, save: () => Promise<void>): Promise<Touched[]> {
	const before = await hoursNow(ctx);
	await save();
	return await settle(ctx, before, await hoursNow(ctx));
}

/** The page between "Close it" and closing it: every booking the day falls on and what becomes of it. */
async function askFirst(ctx: PageContext, c: { date: string; from: string | null; to: string | null; name: string }): Promise<BlocksPage> {
	const touched = await tryOut(ctx, () => changeHoursQuietly(ctx, () => addClosure(ctx.db, c, ctx.now).then(() => undefined)));
	const told = touched.filter((t) => t.email && (t.now || t.what === 'pickup')).length;
	const ready = (await ctx.core.autoEmailReady(`${ID}.return_moved`)) || (await ctx.core.autoEmailReady(`${ID}.pickup_closed`));
	return {
		title: `Close on ${closureWords(c)}?`,
		intro: touched.length ? 'These were made before. Nothing has changed yet.' : 'Nothing is picked up or due back then.',
		blocks: [
			{
				type: 'table', caption: 'What it falls on', columns: ['Booking', 'Who', 'What', 'When', 'What happens'], empty: 'No pick-ups or returns.',
				rows: touched.map((t) =>
					({ cells: [
						{ text: `#${t.id}`, href: `/bookings/${t.id}` }, t.borrower, t.what === 'pickup' ? 'Pick-up' : 'Return', when(t.was, ctx.zone),
						t.now
							? `Moves to ${when(t.now, ctx.zone)}`
							: t.what === 'pickup' ? { text: 'Stays. Agree another time with them', tone: 'warn' as const } : { text: `Stays. ${t.why}`, tone: 'warn' as const }
					] }))
			},
			{
				type: 'form', id: 'close', action: 'close', submit: 'Close it',
				fields: [
					...(['date', 'name', 'from', 'to'] as const).map((k) => ({ name: k, label: k, type: 'hidden' as const, value: c[k] ?? '' })),
					{ name: 'sure', label: 'sure', type: 'hidden', value: 'yes' },
					...(told && ready
						? [{
							name: 'email', label: `Email the ${told === 1 ? 'person' : `${told} people`} it changes`, type: 'checkbox' as const,
							value: true, hint: 'The words are under Settings → Email → Automatic emails.'
						}]
						: [])
				]
			},
			...(told && !ready ? [{ type: 'text' as const, text: 'Nobody will be emailed: email is off, or these emails are turned off under Settings → Email → Automatic emails. Call them.' }] : []),
			{ type: 'links', plain: true, items: [{ label: 'Leave it open', href: `/p/${ID}` }] } as Block
		]
	};
}

/** What it did, in a sentence or two, for the page's answer. */
function settledWords(t: Touched[]): string {
	const moved = t.filter((x) => x.now).length, left = t.length - moved;
	return `${moved ? ` ${moved} return${moved === 1 ? '' : 's'} due then moved to when we’re open.` : ''}${left ? ` ${left} ${left === 1 ? 'time needs' : 'times need'} a look: ${left === 1 ? 'it is' : 'they are'} under “When we’re closed”.` : ''}`;
}
const addClosure = (db: PluginDb, c: { date: string; from: string | null; to: string | null; name: string }, now: Date) =>
	db.run(`INSERT INTO ${C} (date, from_time, to_time, name, created_at) VALUES (?, ?, ?, ?, ?)`, c.date, c.from, c.to, c.name, now.toISOString());
/** The closure typed on the form, or carried by the page that asks first. */
function readClosure(f: { get(k: string): unknown }, ctx: Pick<HookContext, 'zone' | 'now'>): { ok: true; c: { date: string; from: string | null; to: string | null; name: string } }
	| { ok: false; message: string; errors: Record<string, string>; values: Record<string, string> } {
	const text = (k: string) => String(f.get(k) ?? '').trim();
	const date = text('date'), name = text('name').replace(/\s+/g, ' ').slice(0, 80), from = text('from') || null, to = text('to') || null;
	const no = (field: string, message: string, under = message) => ({ ok: false as const, message, errors: { [field]: under }, values: { date, name, from: from ?? '', to: to ?? '' } });
	if (!parseDay(date, ctx.zone)) return no('date', 'Choose a date.');
	if (date < toDay(ctx.now, ctx.zone)) return no('date', 'That day has passed.');
	if (name.length < 2) return no('name', 'Say why it’s closed.');
	if (!!from !== !!to) return no(from ? 'to' : 'from', 'Give both times for part of a day, or neither for all day.', 'Give both times, or neither.');
	if (from && to && (!isHm(from) || !isHm(to) || to <= from)) return no('to', 'The closure ends before it starts.', 'Ends before it starts.');
	return { ok: true, c: { date, from, to, name } };
}
const closureWords = (c: Closure) => `${day(c.date + 'T12:00:00Z', 'UTC')}${c.from ? `, ${spanWords([{ opens: c.from, closes: c.to! }])}` : ''}`;

/** Why a pick-up or return falls outside opening hours, or null (beforeBooking's rule), and which time it is about, so
 *  the booking form marks that field. A return on a day shut all day is refused too, with the next open time to use. */
async function hoursProblemAt(ctx: Pick<HookContext, 'db' | 'zone'>, pickupAt: Date, returnAt: Date, byScan: boolean): Promise<{ reason: string; field: 'pickup' | 'return' } | null> {
	const week = await weekOf(ctx.db);
	const closures = await closuresOf(ctx.db, toDay(new Date(Math.min(pickupAt.getTime(), Date.now())), ctx.zone));
	if (!byScan) {
		const p = timeProblem('pick-up', pickupAt, ctx.zone, week, closures);
		if (p) return { reason: p, field: 'pickup' };
	}
	const r = returnProblem(returnAt, ctx.zone, week, closures);
	return r ? { reason: r, field: 'return' } : null;
}

/** Why a return can't be then, in words, or null. On a day the room is shut all day it names the next open day's
 *  closing time to use instead ("Use Mon, Dec 21, 5 PM, or an earlier day."). */
export function returnProblem(returnAt: Date, zone: string, week: Week, closures: Closure[]): string | null {
	const p = timeProblem('return', returnAt, zone, week, closures);
	if (!p) return null;
	const shut = !spansOn(toDay(returnAt, zone), week, closures).length;
	const next = shut ? movedReturn(returnAt, zone, week, closures) : null;
	return next ? `${p} Use ${when(next, zone)}, or an earlier day.` : p;
}

/** The home page's hours: open now or when next, the usual week, and closed days in the next two weeks. A closure's name is
 *  for staff, so the page says only that it is closed.
 * @param away The counter is empty for a moment, until then: said only while it would be open. */
export function homeHours(now: Date, zone: string, week: Week, closures: Closure[], away: Date | null = null): NonNullable<HomePart['hours']> | null {
	if (!Object.keys(week).length) return null;
	const l = local(now, zone);
	const span = spansOn(l.date, week, closures).find((s) => l.hm >= s.opens && l.hm < s.closes);
	const next = span ? null : nextOpen(new Date(now.getTime() + 60_000), zone, week, closures);
	const at = next && local(next, zone);
	const dayName = at && (at.date === l.date ? '' : next!.getTime() - now.getTime() < 6 * 86_400_000 ? `${WEEKDAYS[at.weekday - 1]} ` : `${day(next!, zone)}, `);
	const until = toDay(dayAt(now, 14, 12, 0, zone), zone);
	const upper = (t: string) => t.replace(/\b[ap]m\b/g, (x) => x.toUpperCase());
	return {
		now: span && away
			? `Back at ${upper(clock(local(away, zone).hm))}. Open today until ${upper(clock(span.closes))}`
			: span ? `Open now, until ${upper(clock(span.closes))}` : at ? `Closed now. Opens ${dayName}at ${upper(clock(at.hm))}` : 'Closed for now',
		rows: WEEKDAYS.map((label, i) => ({ label, value: week[i + 1] ? upper(spanWords([week[i + 1]!])) : 'Closed', ...(i + 1 === l.weekday ? { today: true } : {}) })),
		notes: [...new Set(
			closures.filter((c) => c.date >= l.date && c.date <= until && week[local(new Date(c.date + 'T12:00:00Z'), 'UTC').weekday]).map((c) =>
				(c.from ? `Closed ${day(c.date + 'T12:00:00Z', 'UTC')} from ${upper(spanWords([{ opens: c.from, closes: c.to! }]))}` : `Closed all day ${day(c.date + 'T12:00:00Z', 'UTC')}`))
		)]
	};
}

const mig = (d: 'sqlite' | 'postgres') => `CREATE TABLE ${W} (
	weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 1 AND 7),
	opens TEXT NOT NULL,
	closes TEXT NOT NULL
);
CREATE TABLE ${C} (
	${d === 'postgres' ? 'id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'id INTEGER PRIMARY KEY'},
	date TEXT NOT NULL,
	from_time TEXT,
	to_time TEXT,
	name TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE INDEX ${C}_date ON ${C}(date);
INSERT INTO ${W} (weekday, opens, closes) VALUES (1, '09:00', '17:00'), (2, '09:00', '17:00'), (3, '09:00', '17:00'), (4, '09:00', '17:00'), (5, '09:00', '17:00');`;

export const hours: Plugin = withPageApi({
	id: ID,
	name: 'Opening hours and closures',
	description: 'Your weekly opening hours, holidays and closed days. Pick-ups and returns outside them are refused, with the reason and the next open time. Closing a day shows the bookings it falls on first, moves the returns, and tells the people.',
	version: 2,
	category: 'Checkout',
	bestFor: ['everyone'],
	worksWith: [{ id: 'semesters', line: 'break days become closures in one press' }, { id: 'storefront', line: 'the website offers only times you are open' }],
	icon: 'clock',
	adds: [
		'Weekly hours, holidays and part-day closures', '“Back at 2:40 PM” on the home page, for a moment away',
		'Bookings and return changes outside hours refused with the reason', 'Before a day is closed: every pick-up and return it falls on',
		'Returns due then move to when you’re open, and the people are emailed',
		'Pick-ups left on a closed day stay listed until someone has dealt with them'
	],
	events: [
		{ type: 'hours_changed', label: 'Opening hours change (Opening hours and closures plugin)', actions: ['hours_saved'] },
		{ type: 'room_open_again', label: 'A room’s closed days are removed (Opening hours and closures plugin)', actions: ['room_closure_removed'] },
		{ type: 'closed_day_added', label: 'A closed day is added (Opening hours and closures plugin)', actions: ['room_closure_added'] },
		{ type: 'return_moved', label: 'A return is moved off a closed day (Opening hours and closures plugin)', actions: ['hours_return_moved'], about: 'booking' },
		{ type: 'away', label: 'The counter says it is away for a moment (Opening hours and closures plugin)', actions: ['counter_away'] },
		{ type: 'back', label: 'The counter is open again (Opening hours and closures plugin)', actions: ['counter_back'] }
	],
	migrations: [
		{ name: '001_hours', sql: mig('sqlite'), postgres: mig('postgres') }, { name: '002_kept', sql: keptTable, postgres: keptTable },
		{ name: '003_away', sql: `CREATE TABLE ${AWAY} (id INTEGER PRIMARY KEY CHECK (id = 1), until TEXT NOT NULL)` }
	],
	autoEmails: EMAILS,
	menu: [{ label: 'Opening hours', href: `/p/${ID}`, group: 'program', icon: 'clock' }],
	// For other plugins, through ctx.core.use('hours', 'week'): the usual week (weekday 1 Monday … 7 Sunday, opens and
	// closes as HH:MM in the program's zone; a day not listed is closed). The Storefront prints it for search engines.
	// `checkTimes` ({ pickupAt, returnAt } as ISO text) answers { problem, pickup, return }: what is wrong with each time by
	// beforeBooking's rule, in words for a customer, or null.
	provides: {
		week: async (ctx) => ({ week: await weekOf(ctx.db) }),
		// The week as a visitor reads it, for another plugin's public page: open now or when next, today marked, closed days.
		front: async (ctx) => homeHours(ctx.now, ctx.zone, await weekOf(ctx.db), await closuresOf(ctx.db, toDay(ctx.now, ctx.zone)), await awayUntil(ctx)),
		// Until when a pick-up could still be collected ({ pickupAt, hours, toClosing }): only open time counts. `at` is null
		// when the room doesn't open again. Holds asks before it lets go of a booking nobody came for.
		collectBy: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>, p = new Date(String(a.pickupAt ?? '')), hours = Number(a.hours);
			if (Number.isNaN(p.getTime()) || !(hours >= 0 && hours <= 720)) return null;
			const week = await weekOf(ctx.db);
			if (!Object.keys(week).length) return { at: new Date(p.getTime() + hours * 3600_000).toISOString() };
			return { at: collectBy(p, hours * 3600_000, a.toClosing === true, ctx.zone, week, await closuresOf(ctx.db, toDay(p, ctx.zone)))?.toISOString() ?? null };
		},
		// Semesters closes the room on each break day: whole days, skipping one already closed all day.
		closeDays: async (ctx, args) => {
			const list = Array.isArray((args as { days?: unknown })?.days) ? ((args as { days: Array<{ day?: unknown; name?: unknown }> }).days) : [];
			let added = 0;
			const touched = await changeHours(ctx, async () => {
				for (const d of list.slice(0, 400)) {
					const date = String(d.day ?? ''), name = String(d.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Closed';
					if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < toDay(ctx.now, ctx.zone)) continue;
					if (await ctx.db.get(`SELECT 1 AS x FROM ${C} WHERE date = ? AND from_time IS NULL`, date)) continue;
					await addClosure(ctx.db, { date, from: null, to: null, name }, ctx.now);
					added++;
				}
				if (added) await ctx.core.audit('room_closure_added', 'plugin', null, { whole: 1, days: added });
			});
			const moved = touched.filter((t) => t.now).length;
			// `left`: pick-ups and returns that now fall on a closed day and that somebody must look at.
			return { added, moved, left: touched.length - moved };
		},
		checkTimes: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
			const p = new Date(String(a.pickupAt ?? '')), r = new Date(String(a.returnAt ?? ''));
			if (Number.isNaN(p.getTime()) || Number.isNaN(r.getTime())) return { problem: null };
			// Read by customers, so without a closure's name (it is for staff), each problem on its own and with a day to use instead.
			const week = await weekOf(ctx.db);
			const closures = (await closuresOf(ctx.db, toDay(new Date(Math.min(p.getTime(), ctx.now.getTime())), ctx.zone))).map((c) => ({ ...c, name: '' }));
			const early = timeProblem('pick-up', p, ctx.zone, week, closures), next = early ? nextPickup(p, ctx.zone, week, closures) : null;
			const pickup = early && (next ? `${early} The next day you can pick up is ${day(next, ctx.zone)}.` : early);
			const ret = returnProblem(r, ctx.zone, week, closures);
			return { problem: pickup ?? ret, pickup, return: ret };
		}
	},
	async home(ctx) {
		const h = homeHours(ctx.now, ctx.zone, await weekOf(ctx.db), await closuresOf(ctx.db, toDay(ctx.now, ctx.zone)), await awayUntil(ctx));
		return h && { hours: h };
	},
	hooks: {
		async beforeBooking(ctx, e) {
			const p = await hoursProblemAt(ctx, e.pickupAt, e.returnAt, e.byScan);
			return p ? { ok: false, reason: p.reason, field: p.field } : { ok: true };
		},
		// A new return time is checked as a new booking's is: a closed day is refused with the time to use instead.
		async beforeBookingChange(ctx, e) {
			if (e.what !== 'return' || !e.returnAt) return { ok: true };
			const p = returnProblem(e.returnAt, ctx.zone, await weekOf(ctx.db), await closuresOf(ctx.db, toDay(new Date(Math.min(e.returnAt.getTime(), Date.now())), ctx.zone)));
			return p ? { ok: false, reason: p, field: 'return' } : { ok: true };
		},
		async bookingNotices(ctx, e) {
			if (!['reserved', 'out'].includes(e.status)) return [];
			const b = await ctx.core.booking(e.bookingId);
			if (!b) return [];
			const out: PluginNotice[] = [];
			// Moved because a closed day was added after it was booked: said here, with the days it adds.
			const moved = await ctx.db.get<{ data: string }>(`SELECT data FROM audit_log WHERE action = 'hours_return_moved' AND entity = 'booking' AND entity_id = ? ORDER BY id DESC LIMIT 1`, e.bookingId);
			if (moved) {
				const d = readJson<{ from?: string; to?: string }>(moved.data, {});
				if (d.from && d.to && new Date(d.to).getTime() === new Date(b.return_at).getTime())
					out.push({
						tone: 'info', title: `Return moved to ${when(d.to, ctx.zone)}`,
						text: `It was due ${when(d.from, ctx.zone)}, when we’re now closed. An invoice made from it counts the days to the new time: change the return time back to an open time first if those days aren’t charged.`
					});
			}
			const early = e.status === 'reserved' && new Date(b.pickup_at) > ctx.now
				? timeProblem('pick-up', new Date(b.pickup_at), ctx.zone, await weekOf(ctx.db), await closuresOf(ctx.db, toDay(ctx.now, ctx.zone)))
				: null;
			if (early) out.push({ tone: 'warn', title: 'Picked up when we’re closed', text: `${early} Change the pick-up time, or make sure someone is there.` });
			const p = timeProblem('return', new Date(b.return_at), ctx.zone, await weekOf(ctx.db), await closuresOf(ctx.db, toDay(new Date(), ctx.zone)));
			if (p) out.push({ tone: 'warn', title: 'Due back when we’re closed', text: `${p} Change the return time so someone is there to take it back.` });
			return out;
		},
		async waiting(ctx) {
			const n = (await leftOver(ctx, await hoursNow(ctx))).length;
			return n ? { count: n, label: n === 1 ? 'pick-up or return when we’re closed' : 'pick-ups and returns when we’re closed', href: `/p/${ID}` } : null;
		}
	},
	// Its own words, in the site's words (Checkout at a school, Rental at a shop); closure names are records, kept.
	pages: inSiteWords({
		'': {
			adminActions: ['week', 'close', 'reopen', 'keep'],
			async load(ctx) {
				const week = await weekOf(ctx.db);
				const today = toDay(ctx.now, ctx.zone);
				const closures = await closuresOf(ctx.db, today);
				const admin = ctx.staffRole === 'admin';
				// Asked before a day with bookings on it is closed: what it does to each, worked out by doing it and taking it back.
				const asked = admin && ctx.url.searchParams.has('close') ? readClosure(ctx.url.searchParams, ctx) : null;
				if (asked?.ok) return askFirst(ctx, asked.c);
				const left = await leftOver(ctx, { week, closures });
				const away = await awayUntil(ctx);
				const blocks: Block[] = [
					away
						? {
							type: 'notice', tone: 'info', title: `Visitors read “Back at ${when(away, ctx.zone).split(', ').at(-1)}”`,
							text: 'It goes by itself then.', action: { label: 'Change it', href: `/p/${ID}#away` }
						}
						: { type: 'text', muted: true, text: 'Stepping out for a moment? Say so below: the home page shows when you’re back.' },
					...(left.length ? [{
						type: 'table' as const,
						caption: 'When we’re closed',
						columns: ['Booking', 'Who', 'What', 'When'],
						rows: left.map((t) => ({
							cells: [{ text: `#${t.id}`, href: `/bookings/${t.id}` }, t.borrower, t.what === 'pickup' ? 'Pick-up' : 'Return', when(t.was, ctx.zone)],
							actions: admin ? [{ label: 'It’s fine', action: 'keep', values: { id: t.id, what: t.what } }] : undefined
						}))
					}, { type: 'text' as const, text: 'These were made before the hours changed. Open each one to change its time, or say it’s fine when someone will be there.' }] : []),
					{
						type: 'table', caption: 'Each week', columns: ['Day', 'Open'], ordered: true,
						rows: WEEKDAYS.map((n, i) => ({ cells: [n, week[i + 1] ? spanWords([week[i + 1]!]) : { text: 'Closed', tone: 'info' as const }] }))
					},
					{
						type: 'table',
						caption: 'Closed days coming up',
						columns: ['Date', 'Closed', 'Why'],
						empty: 'None coming up.',
						rows: closures.map((c) => ({
							cells: [day(c.date + 'T12:00:00Z', 'UTC'), c.from ? `${spanWords([{ opens: c.from, closes: c.to! }])}` : 'All day', c.name],
							actions: admin ? [{ label: 'Open again', action: 'reopen', values: { id: c.id }, confirm: `Open again on ${c.date}? Returns already moved stay where they are.` }] : undefined
						}))
					}
				];
				// Whoever is at the counter steps out, not only an administrator.
				blocks.push({
					type: 'form', id: 'away', title: 'Back in a moment', action: 'away', submit: 'Say it', inline: true,
					fields: [{
						name: 'minutes', label: 'Back in', type: 'select', required: true, value: '10',
						options: [...AWAY_MINUTES.map((m) => ({ value: String(m), label: m === 60 ? '1 hour' : `${m} minutes` })), ...(away ? [{ value: '0', label: 'We’re back now' }] : [])]
					}]
				});
				if (admin) {
					blocks.push({
						type: 'fold',
						title: 'Change the weekly hours',
						id: 'week',
						blocks: [{ type: 'form', action: 'week', submit: 'Save the hours', layout: 'groups', fields: WEEKDAYS.flatMap((n, i) => [
							{ name: `open_${i + 1}`, label: 'Open', type: 'checkbox' as const, value: !!week[i + 1], group: n },
							{ name: `opens_${i + 1}`, label: 'From', type: 'time' as const, value: week[i + 1]?.opens ?? '09:00', group: n },
							{ name: `closes_${i + 1}`, label: 'To', type: 'time' as const, value: week[i + 1]?.closes ?? '17:00', group: n }
						]) }]
					});
					blocks.push({
						type: 'form',
						id: 'close',
						title: 'Close on a day',
						action: 'close',
						submit: 'Close it',
						fields: [
							{ name: 'date', label: 'Date', type: 'date', required: true },
							{ name: 'name', label: 'Why', type: 'text', required: true, hint: 'Shown to staff, like “Thanksgiving” or “Inventory day”.' },
							{ name: 'from', label: 'From (leave empty for all day)', type: 'time' },
							{ name: 'to', label: 'To', type: 'time' }
						]
					});
				}
				return {
					title: 'Opening hours',
					intro: 'Pick-ups and returns have to fall inside these hours: a return on a closed day is refused with the next open time to use. Before a day with bookings on it is closed, you see each one and what happens to it: returns move to when you’re open, and the people are emailed.',
					blocks
				};
			},
			actions: {
				async week(ctx) {
					const r = readWeek(ctx.form);
					if (!r.ok) return { ok: false, message: 'Not saved. Check the days marked below.', errors: r.errors };
					const touched = await changeHours(ctx, async () => {
						await ctx.db.run(`DELETE FROM ${W}`);
						for (const [d, s] of Object.entries(r.week)) await ctx.db.run(`INSERT INTO ${W} (weekday, opens, closes) VALUES (?, ?, ?)`, Number(d), s!.opens, s!.closes);
						await ctx.core.audit('hours_saved', 'plugin', null, { days: Object.keys(r.week).length });
					});
					return { ok: true, message: `Saved.${settledWords(touched)}` };
				},
				async close(ctx) {
					const r = readClosure(ctx.form, ctx);
					if (!r.ok) return r;
					const save = async () => {
						await addClosure(ctx.db, r.c, ctx.now);
						await ctx.core.audit('room_closure_added', 'plugin', null, { whole: r.c.from ? 0 : 1 });
					};
					// Bookings fall on it: said one by one first, and closed on the second press.
					if (ctx.form.get('sure') !== 'yes' && (await tryOut(ctx, () => changeHoursQuietly(ctx, save))).length)
						return { redirect: `/p/${ID}?${new URLSearchParams({ close: '1', date: r.c.date, name: r.c.name, ...(r.c.from ? { from: r.c.from, to: r.c.to! } : {}) })}` };
					const touched = await changeHours(ctx, save, ctx.form.get('sure') === 'yes' && ctx.form.get('email') !== 'yes');
					return { ok: true, message: `Closed on ${closureWords(r.c)}.${settledWords(touched)}` };
				},
				async away(ctx) {
					const m = Number(ctx.form.get('minutes'));
					if (m === 0) {
						const r = await ctx.db.run(`DELETE FROM ${AWAY} WHERE id = 1`);
						if (r.changes) await ctx.core.audit('counter_back', 'plugin', null, {});
						return { ok: true, message: 'The line is gone.' };
					}
					if (!AWAY_MINUTES.includes(m)) return { ok: false, message: 'Choose one of the times.' };
					const until = new Date(ctx.now.getTime() + m * 60_000);
					await ctx.db.run(`INSERT INTO ${AWAY} (id, until) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET until = excluded.until`, until.toISOString());
					await ctx.core.audit('counter_away', 'plugin', null, { minutes: m });
					return { ok: true, message: `The home page says you’re back at ${when(until, ctx.zone).split(', ').at(-1)}, while you’re open.` };
				},
				async keep(ctx) {
					const ok = await keepAsIs(ctx, Number(ctx.form.get('id')) || 0, String(ctx.form.get('what') ?? ''));
					return { ok, message: ok ? 'Taken off the list. If its time changes to another closed one, it comes back.' : 'That one is gone.' };
				},
				async reopen(ctx) {
					const id = Number(ctx.form.get('id'));
					const r = await ctx.db.run(`DELETE FROM ${C} WHERE id = ?`, Number.isInteger(id) ? id : 0);
					if (r.changes) await ctx.core.audit('room_closure_removed', 'plugin', id, {});
					return { ok: r.changes > 0, message: r.changes ? 'Open again that day.' : 'That closure was already gone.' };
				}
			}
		}
	})
}, pageApi);
