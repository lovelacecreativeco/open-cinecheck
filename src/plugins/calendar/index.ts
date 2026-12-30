// Calendar: a week of pick-ups and returns for staff, and a private calendar feed (iCalendar) a phone or a
// calendar app subscribes to. A feed link is made by a staff member, shown once, and only the SHA-256 of its token
// is kept; revoked or unknown, it answers 404 the same way. The feed carries reserved and out bookings from 30 days
// back to 180 days ahead.
import { sha256 as tokenHash } from '../../lib/server/sha256.ts';
import { randomBytes } from 'node:crypto';
import { at } from '../../lib/addresses.ts';
import type { Block, Cell, PageContext, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { STATUS_WORDS } from '../../lib/format.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { day, intOf, parseDay, str, timeOnly, toDay, when, zoneWords, gearWords } from '../kit.ts';
import { buildIcs, summaryOf, type IcsEvent } from './ics.ts';
import { homeWidgets } from './home.ts';
export { tokenHash };

export const ID = 'calendar';
const F = 'p_calendar_feeds';
const DAY = 86400_000;
/** How far back and ahead the feed reaches. */
export const FEED_BACK_DAYS = 30;
export const FEED_AHEAD_DAYS = 180;
const FEED_MAX = 2000;

export const TOKEN = /^[0-9a-f]{48}$/;


/** The Monday (YYYY-MM-DD) of the week holding `v` (a date), or of today's week. */
export function mondayOf(v: string | null, now: Date, zone: string): string {
	const ymd = v && parseDay(v, zone) ? v : toDay(now, zone);
	const [y, m, d] = ymd.split('-').map(Number);
	const u = new Date(Date.UTC(y, m - 1, d));
	u.setUTCDate(u.getUTCDate() - ((u.getUTCDay() + 6) % 7));
	return u.toISOString().slice(0, 10);
}
export function addDays(ymd: string, n: number): string {
	const [y, m, d] = ymd.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

type BookingRow = { id: number; borrower: string; status: string; pickup_at: string; return_at: string; dropped_at: string | null };
type LineRow = { booking_id: number; name: string; qty: number };

/** Each booking's lines, in the order they were added. */
async function linesOf(db: PluginDb, ids: number[]): Promise<Map<number, Array<{ name: string; qty: number }>>> {
	const out = new Map<number, Array<{ name: string; qty: number }>>();
	for (let i = 0; i < ids.length; i += 500) {
		const part = ids.slice(i, i + 500);
		const rows = await db.all<LineRow>(
			`SELECT l.booking_id, coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name) AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id
			 WHERE l.booking_id IN (${part.map(() => '?').join(', ')}) ORDER BY l.booking_id, l.id`,
			...part
		);
		for (const r of rows) {
			const list = out.get(r.booking_id) ?? [];
			list.push({ name: r.name, qty: Number(r.qty) });
			out.set(r.booking_id, list);
		}
	}
	return out;
}

/** The feed's events: reserved and out bookings in the window, then `others` (rooms booked) that have an end. */
export async function feedEvents(db: PluginDb, now: Date, origin: string, others: CalendarItem[] = []): Promise<IcsEvent[]> {
	const rows = await db.all<BookingRow>(
		`SELECT b.id, br.name AS borrower, b.status, b.pickup_at, b.return_at, b.dropped_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id
		 WHERE b.status IN ('reserved', 'out') AND (b.return_at >= ? OR b.status = 'out') AND b.pickup_at <= ? ORDER BY b.pickup_at, b.id LIMIT ${FEED_MAX}`,
		new Date(now.getTime() - FEED_BACK_DAYS * DAY).toISOString(), new Date(now.getTime() + FEED_AHEAD_DAYS * DAY).toISOString()
	);
	const lines = await linesOf(db, rows.map((r) => r.id));
	let host = 'cinecheck.invalid';
	try {
		if (origin) host = new URL(origin).hostname || host;
	} catch {
		/* keep the fallback */
	}
	const bookings = rows.map((r) => {
		const ls = lines.get(r.id) ?? [];
		const overdue = r.status === 'out' && !r.dropped_at && new Date(r.return_at).getTime() < now.getTime();
		return {
			uid: `booking-${r.id}@${host}`,
			start: new Date(r.pickup_at),
			// No end date: the hand-over is on the calendar, not a bar that never stops.
			end: isNoEnd(r.return_at) ? new Date(new Date(r.pickup_at).getTime() + 30 * 60_000) : new Date(r.return_at),
			summary: summaryOf(r.borrower, ls),
			description: [`Booking #${r.id} • ${overdue ? 'Overdue' : STATUS_WORDS[r.status]}`, ...ls.map((l) => `${l.qty} × ${l.name}`)].join('\n'),
			url: origin ? `${origin}${at(`/bookings/${r.id}`)}` : undefined
		};
	});
	return [...bookings, ...others.filter((o) => o.id && o.at && o.end).map((o) => ({
		uid: `room-${o.id}@${host}`, start: new Date(o.at!), end: new Date(o.end!), summary: `${o.what}: ${o.who}`, description: o.detail || undefined, url: origin && o.href
			? `${origin}${at(o.href)}`
			: undefined
	}))];
}

/** Make a feed link: the token is returned once, only its hash is kept. */
export async function makeFeed(db: PluginDb, label: string, staffId: number | null, now: Date): Promise<{ id: number; token: string }> {
	const token = randomBytes(24).toString('hex');
	const r = await db.run(`INSERT INTO ${F} (token_hash, label, created_at, created_by) VALUES (?, ?, ?, ?)`, tokenHash(token), label, now.toISOString(), staffId);
	return { id: Number(r.lastInsertRowid), token };
}

/** The live feed a token opens, or undefined (unknown, revoked, or not a token at all: the same answer). */
export async function feedFor(db: PluginDb, token: string): Promise<{ id: number } | undefined> {
	if (!TOKEN.test(token)) return undefined;
	return db.get<{ id: number }>(`SELECT id FROM ${F} WHERE token_hash = ? AND revoked_at IS NULL`, tokenHash(token));
}

const feedUrl = (origin: string, token: string) => `${origin}/pub/${ID}/files/feed/${token}.ics`;
const MISSING = 'There is no such calendar feed. It may have been turned off; ask for a new link.';

const mig = (d: 'sqlite' | 'postgres') => `CREATE TABLE ${F} (
	${d === 'postgres' ? 'id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY' : 'id INTEGER PRIMARY KEY'},
	token_hash TEXT NOT NULL UNIQUE,
	label TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	created_by INTEGER REFERENCES staff(id),
	last_used_at TEXT,
	revoked_at TEXT,
	revoked_by INTEGER REFERENCES staff(id)
);`;

/** What a plugin puts on the week, through its `calendar` service: `{ from, to }` (days, to not included) answers items
 *  with a time (`at`) or a whole day (`day`). Every installed plugin is asked. */
interface CalendarItem {
	id?: number; at?: string; end?: string; day?: string; what: string; who: string; href?: string; detail?: string; status?: string
}

async function weekPage(ctx: PageContext) {
	const monday = mondayOf(ctx.url.searchParams.get('week'), ctx.now, ctx.zone);
	const model = intOf(ctx.url.searchParams, 'model');
	const start = parseDay(monday, ctx.zone)!;
	const end = parseDay(addDays(monday, 7), ctx.zone)!;
	const models = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM models ORDER BY lower(name)`);
	const filt = model ? ' AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id AND l.model_id = ?)' : '';
	const rows = await ctx.db.all<BookingRow>(
		`SELECT b.id, br.name AS borrower, b.status, b.pickup_at, b.return_at, b.dropped_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id
		 WHERE b.status IN ('reserved', 'out', 'returned') AND ((b.pickup_at >= ? AND b.pickup_at < ?) OR (b.return_at >= ? AND b.return_at < ?))${filt}
		 ORDER BY b.pickup_at, b.id LIMIT 1000`,
		start.toISOString(), end.toISOString(), start.toISOString(), end.toISOString(), ...(model ? [model] : [])
	);
	const lines = await linesOf(ctx.db, rows.map((r) => r.id));
	const keep = (w: string, d?: string) => `/p/${ID}?week=${w}${model ? `&model=${model}` : ''}${d ? `&day=${d}` : ''}`;
	// One day of the week alone, or the whole week.
	const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i)), today = toDay(ctx.now, ctx.zone);
	const one = week.indexOf(ctx.url.searchParams.get('day') ?? '');
	type Ev = { at: number; cells: Cell[] };
	const days: Ev[][] = Array.from({ length: 7 }, () => []);
	let pickups = 0, returns = 0;
	const statusCell = (r: BookingRow): Cell => {
		const overdue = r.status === 'out' && !r.dropped_at && new Date(r.return_at).getTime() < ctx.now.getTime();
		const status = overdue ? 'overdue' : r.status;
		return { text: STATUS_WORDS[status] ?? status, status };
	};
	for (const r of rows) {
		const gear = gearWords(lines.get(r.id) ?? []) || 'No gear yet';
		const person: Cell = { text: `${r.borrower} (#${r.id})`, href: `/bookings/${r.id}` };
		for (const [what, iso] of [['Pick-up', r.pickup_at], ['Due back', r.return_at]] as const) {
			const t = new Date(iso);
			if (t < start || t >= end) continue;
			const i = Math.floor((parseDay(toDay(t, ctx.zone), ctx.zone)!.getTime() - start.getTime()) / DAY + 0.5);
			if (i < 0 || i > 6) continue;
			if (what === 'Pick-up') pickups++;
			else returns++;
			days[i].push({ at: t.getTime(), cells: [timeOnly(t, ctx.zone), what, person, gear, statusCell(r)] });
		}
	}
	// Days other plugins put on the week: shoot days, deliveries, rooms booked, term days, tasks, time off. Not with one
	// model chosen: they hold no gear.
	if (!model) {
		for (const id of (await ctx.core.installed()).filter((x) => x !== ID)) {
			const items = await ctx.core.use<CalendarItem[]>(id, 'calendar', { from: monday, to: addDays(monday, 7) }).catch(() => null);
			for (const it of items ?? []) {
				const at = it.at ? new Date(it.at) : it.day ? parseDay(it.day, ctx.zone) : null;
				if (!at || Number.isNaN(at.getTime()) || at < start || at >= end) continue;
				const i = Math.floor((parseDay(toDay(at, ctx.zone), ctx.zone)!.getTime() - start.getTime()) / DAY + 0.5);
				if (i < 0 || i > 6) continue;
				days[i].push({
					at: it.at ? at.getTime() : at.getTime() - 1,
					cells: [
						it.at ? timeOnly(at, ctx.zone) : 'All day', it.what,
						{ text: it.who, ...(it.href ? { href: it.href } : {}), ...(it.detail ? { note: it.detail } : {}) }, '',
						it.status ? { text: it.status, tone: 'info' } : ''
					]
				});
			}
		}
	}
	const blocks: Block[] = [
		{
			type: 'links', style: 'buttons',
			items: [
				{ label: 'Previous week', href: keep(addDays(monday, -7)) }, { label: 'This week', href: keep(mondayOf(null, ctx.now, ctx.zone)) },
				{ label: 'Next week', href: keep(addDays(monday, 7)) }
			]
		},
		{
			type: 'form', method: 'get', action: '', submit: 'Show', inline: true, tone: 'quiet', fields: [
				{ name: 'week', label: 'Week', type: 'hidden', value: monday },
				...(one >= 0 ? [{ name: 'day', label: 'Day', type: 'hidden' as const, value: week[one] }] : []),
				{
					name: 'model', label: 'Only this model', type: 'select', optionalText: false, value: model ?? '',
					options: [{ value: '', label: 'Every model' }, ...models.map((m) => ({ value: m.id, label: m.name }))]
				}
			]
		},
		{ type: 'stats', items: [{ label: 'Pick-ups this week', value: pickups }, { label: 'Due back this week', value: returns }] },
		{
			type: 'links', style: 'choices', label: 'Which days',
			items: [
				{ label: 'Whole week', href: keep(monday), current: one < 0 },
				...week.map((d, i) => ({ label: day(parseDay(d, ctx.zone)!, ctx.zone).replace(/,? \w+ /, ' '), href: keep(monday, d), current: i === one, count: days[i].length }))
			]
		}
	];
	for (let i = 0; i < 7; i++) {
		if (one >= 0 && i !== one) continue;
		const ymd = week[i];
		blocks.push({
			type: 'table',
			caption: day(parseDay(ymd, ctx.zone)!, ctx.zone),
			columns: ['Time', 'What', 'Who or what', 'Gear', 'Status'],
			rows: days[i].sort((a, b) => a.at - b.at).map((e) => ({ cells: e.cells })),
			empty: 'Nothing on this day.',
			// The whole week starts short, today longest, so every day is a short scroll away.
			...(one < 0 ? { first: ymd === today ? 10 : 5 } : {})
		});
	}
	blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Calendar feeds for your phone or calendar app', href: `/p/${ID}/feeds` }] });
	const chosen = model ? models.find((m) => m.id === model)?.name : null;
	return { title: 'Calendar', intro: `Week of ${day(start, ctx.zone)}${chosen ? `, ${chosen} only` : ''}. Times are ${zoneWords(ctx.zone)}.`, blocks };
}

export const calendar: Plugin = {
	id: ID,
	name: 'Calendar',
	description: 'A week of pick-ups and returns for staff, and a private calendar feed to subscribe to from a phone or calendar app.',
	version: 1,
	category: 'Checkout',
	bestFor: ['everyone'],
	worksWith: [
		{ id: 'productions', line: 'shoot days show on the week' }, { id: 'projects', line: 'deliveries and collections show on the week' },
		{ id: 'semesters', line: 'term days and breaks show on the week' }
	],
	icon: 'calendar',
	adds: ['A week view of pick-ups and returns, filtered by model', 'Private calendar feed links (iCalendar), shown once and revocable'],
	migrations: [{ name: '001_calendar', sql: mig('sqlite'), postgres: mig('postgres') }],
	menu: [{ label: 'Calendar', href: `/p/${ID}`, group: 'planning', icon: 'calendar', everyday: true, sub: [{ label: 'Calendar feeds', href: `/p/${ID}/feeds` }] }],
	pages: {
		'': { load: weekPage },
		feeds: {
			async load(ctx) {
				const admin = ctx.staffRole === 'admin';
				const feeds = await ctx.db.all<{ id: number; label: string; created_at: string; created_by: number | null; last_used_at: string | null; maker: string | null }>(
					`SELECT f.id, f.label, f.created_at, f.created_by, f.last_used_at, s.name AS maker FROM ${F} f LEFT JOIN staff s ON s.id = f.created_by
					 WHERE f.revoked_at IS NULL${admin ? '' : ' AND f.created_by = ?'} ORDER BY f.id DESC`,
					...(admin ? [] : [ctx.staffId])
				);
				const origin = ctx.core.origin();
				const blocks: Block[] = [
					{ type: 'links', style: 'plain', items: [{ label: 'Back to the week', href: `/p/${ID}` }] },
					{
						type: 'text',
						text: `A feed shows reserved and out ${(ctx.terms.bookings ?? 'bookings').toLowerCase()} from ${FEED_BACK_DAYS} days back to ${FEED_AHEAD_DAYS} days ahead, with each ${(ctx.terms.borrower ?? 'borrower').toLowerCase()}’s name. Anyone with the link can read it, so keep it to yourself and turn it off when you no longer use it.`
					}
				];
				if (!origin) blocks.push({
					type: 'notice', tone: 'warn', title: 'This app’s address isn’t set',
					text: 'The link is shown as a path. Put this app’s address in front of it, or ask whoever runs the server to set the address people use (its ORIGIN setting).'
				});
				blocks.push({
					type: 'form', id: 'make', action: 'make', submit: 'Make a feed link',
					fields: [{ name: 'label', label: 'Name it', type: 'text', max: 80, hint: 'Like “My phone”, so you know which one to turn off later.' }]
				});
				blocks.push({
					type: 'table', caption: admin ? 'Feed links in use' : 'Your feed links', columns: admin
						? ['Name', 'Made by', 'Made', 'Last read']
						: ['Name', 'Made', 'Last read'], empty: 'No feed links yet.',
					rows: feeds.map((f) => ({
						cells: [f.label || 'Unnamed', ...(admin ? [f.maker ?? 'Someone who has left'] : []), when(f.created_at, ctx.zone), f.last_used_at ? when(f.last_used_at, ctx.zone) : 'Never'],
						actions: [{ label: 'Turn off', action: 'revoke', values: { id: f.id }, confirm: 'Turn this feed off? Calendars subscribed to it stop updating at once.', tone: 'danger' }]
					}))
				});
				return { title: 'Calendar feeds', intro: 'Subscribe to a feed from your phone or calendar app to see pick-ups and returns there.', blocks };
			},
			actions: {
				async make(ctx) {
					const label = str(ctx.form, 'label', 80);
					const { id, token } = await makeFeed(ctx.db, label, ctx.staffId, ctx.now);
					await ctx.core.audit('calendar_feed_made', 'calendar_feed', id, {});
					const url = feedUrl(ctx.core.origin(), token);
					return {
						ok: true, message: 'Made. Copy the link from the top of this page and add it to your calendar app as a subscription.',
						reveal: { label: 'Your calendar feed link', value: url, hint: 'It can’t be shown again. Anyone with it can read the calendar; turn it off below if it is shared by mistake.' }
					};
				},
				async revoke(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0;
					const f = await ctx.db.get<{ created_by: number | null }>(`SELECT created_by FROM ${F} WHERE id = ? AND revoked_at IS NULL`, id);
					if (!f) return { ok: false, message: 'That feed is already off.' };
					if (ctx.staffRole !== 'admin' && f.created_by !== ctx.staffId) return { ok: false, message: 'Only the person who made it, or an administrator, can turn it off.' };
					const r = await ctx.db.run(`UPDATE ${F} SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL`, ctx.now.toISOString(), ctx.staffId, id);
					if (r.changes) await ctx.core.audit('calendar_feed_revoked', 'calendar_feed', id, {});
					return { ok: r.changes > 0, message: r.changes ? 'Turned off. That link answers “not found” from now on.' : 'That feed is already off.' };
				}
			}
		}
	},
	publicFiles: {
		async feed(ctx) {
			const m = /^([0-9a-f]{48})\.ics$/.exec(ctx.rest);
			const f = m ? await feedFor(ctx.db, m[1]) : undefined;
			if (!f) return { missing: MISSING };
			await ctx.db.run(`UPDATE ${F} SET last_used_at = ? WHERE id = ?`, ctx.now.toISOString(), f.id);
			const from = addDays(toDay(ctx.now, ctx.zone), -FEED_BACK_DAYS), to = addDays(toDay(ctx.now, ctx.zone), FEED_AHEAD_DAYS);
			const events = await feedEvents(ctx.db, ctx.now, ctx.core.origin(), (await ctx.core.use<CalendarItem[]>('rooms', 'calendar', { from, to })) ?? []);
			return { filename: 'calendar.ics', type: 'text/calendar', body: buildIcs({ name: ctx.program || 'CineCheck', events, now: ctx.now }) };
		}
	},
	homeWidgets,
	hooks: {
		// The address is the key: whoever has it reads the calendar, on the staff or not.
		async staffHolds(ctx, e) {
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${F} WHERE created_by = ? AND revoked_at IS NULL`, e.staffId))?.n ?? 0);
			return [{
				key: 'feeds', count: n, label: `Turn off ${n} calendar ${n === 1 ? 'link' : 'links'} they made`, then: 'end', ticked: false,
				href: '/p/calendar',
				hint: `${n === 1 ? 'It keeps' : 'They keep'} working after they leave: whoever has the address sees who booked what. Turn ${n === 1 ? 'it' : 'them'} off unless others here use ${n === 1 ? 'it' : 'them'}.`
			}];
		},
		async staffLeaves(ctx, e) {
			for (const f of await ctx.db.all<{ id: number }>(`SELECT id FROM ${F} WHERE created_by = ? AND revoked_at IS NULL`, e.staffId)) {
				await ctx.db.run(`UPDATE ${F} SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL`, ctx.now.toISOString(), ctx.staffId, f.id);
				await ctx.core.audit('calendar_feed_revoked', 'calendar_feed', f.id);
			}
		}
	},
	beforeUninstall: async ({ db }) => {
		const n = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${F} WHERE revoked_at IS NULL`))?.n ?? 0);
		return n ? `${n} calendar feed link${n === 1 ? '' : 's'} stop${n === 1 ? 's' : ''} updating until it is installed again.` : null;
	}
};
