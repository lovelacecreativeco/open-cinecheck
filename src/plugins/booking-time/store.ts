// Who worked on a booking, how long, and what an hour of them costs. A cost an hour is copied onto the time the first time it
// is known, so a raise doesn't change what last year's work cost. Time nobody wrote down is read from scans (scans.ts).
import type { HookContext } from '../../lib/plugin-api.ts';
import type { SetContext as Ctx } from '../../lib/types/plugin-context.ts';
import { formatMoney } from '../../lib/money.ts';
import { dayAt, marks, mig, toDay } from '../kit.ts';
import { fromScans, hourCost, timeWords, type Moment, type Stretch } from './scans.ts';

export const ID = 'booking-time', HOME = `/p/${ID}` as const, SEE_COST = `${ID}.costs`;
export const TIME = 'p_booking_time_spent', RATE = 'p_booking_time_rates', USE = 'p_booking_time_use';
export const NOTE = 200, MOST_MINUTES = 24 * 60, MOST_PAY = 100_000_000;
const DAY = 864e5, MIN = 60_000;

export const migrations = [mig('001_booking_time', `CREATE TABLE ${RATE} (
	id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL UNIQUE REFERENCES staff(id), per TEXT NOT NULL CHECK (per IN ('hour', 'year')),
	pay_cents INTEGER NOT NULL CHECK (pay_cents >= 0), year_hours INTEGER, extra_pct INTEGER NOT NULL DEFAULT 0, hour_cents INTEGER NOT NULL
);
CREATE TABLE ${TIME} (
	id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, staff_id INTEGER NOT NULL REFERENCES staff(id),
	work TEXT NOT NULL, side TEXT NOT NULL, how TEXT NOT NULL CHECK (how IN ('timer', 'typed', 'scan')),
	started_at TEXT NOT NULL, ended_at TEXT, seconds INTEGER, hour_cents INTEGER, note TEXT NOT NULL DEFAULT '',
	forgot_at TEXT, written_at TEXT, made_by INTEGER, removed_at TEXT, removed_by INTEGER
);
CREATE UNIQUE INDEX ${TIME}_one_open ON ${TIME}(staff_id) WHERE ended_at IS NULL AND removed_at IS NULL;
CREATE UNIQUE INDEX ${TIME}_one_scan ON ${TIME}(booking_id, staff_id, side) WHERE how = 'scan' AND removed_at IS NULL;
CREATE INDEX ${TIME}_booking ON ${TIME}(booking_id);
CREATE INDEX ${TIME}_when ON ${TIME}(started_at);
CREATE TABLE ${USE} (id INTEGER PRIMARY KEY, since TEXT NOT NULL, upto TEXT NOT NULL)`)];

/** Before the gear goes out, or once it is back. */
export type Side = 'out' | 'back' | '';
export const WORK = {
	prep: { label: 'Prep', side: 'out' }, pull: { label: 'Pull and hand over', side: 'out' }, checkin: { label: 'Check in', side: 'back' },
	putaway: { label: 'Clean and put away', side: 'back' }, other: { label: 'Something else', side: '' }
} as const satisfies Record<string, { label: string; side: Side }>;
export type Work = keyof typeof WORK;
export const WORKS = Object.keys(WORK) as Work[];
export const isWork = (v: unknown): v is Work => typeof v === 'string' && Object.hasOwn(WORK, v);
/** Putting gear away comes after it was scanned back: that time is beside the scans, never in their place. */
const inPlaceOf = (work: string, side: string) => side !== '' && work !== 'putaway';
/** The work somebody most likely starts on, from where a booking stands. */
export const likely = (status: string, toGo = 0): Work => (status === 'reserved' ? 'prep' : status === 'out' ? (toGo > 0 ? 'pull' : 'checkin') : status === 'returned' ? 'putaway' : 'other');

/** One stretch of work. `seconds` is null while its timer runs. */
export interface Spent {
	id: number; booking_id: number; staff_id: number; name: string; work: Work; side: Side; how: 'timer' | 'typed' | 'scan'; started_at: string; ended_at: string | null;
	seconds: number | null; hour_cents: number | null; note: string; forgot_at: string | null; made_by: number | null; status: string; borrower: string
}
const SELECT = `SELECT t.*, s.name, b.status, p.name AS borrower FROM ${TIME} t JOIN staff s ON s.id = t.staff_id JOIN bookings b ON b.id = t.booking_id JOIN borrowers p ON p.id = b.borrower_id`;
const clean = (r: Spent): Spent => ({
	...r, id: Number(r.id), booking_id: Number(r.booking_id), staff_id: Number(r.staff_id), seconds: r.seconds === null ? null : Number(r.seconds),
	hour_cents: r.hour_cents === null ? null : Number(r.hour_cents), made_by: r.made_by === null ? null : Number(r.made_by)
});
/** Time that wasn't taken off, by a condition on `t`. */
export const spentWhere = async (db: HookContext['db'], where: string, ...args: unknown[]): Promise<Spent[]> =>
	(await db.all<Spent>(`${SELECT} WHERE t.removed_at IS NULL AND ${where} ORDER BY t.started_at DESC, t.id DESC`, ...args)).map(clean);
export const oneSpent = async (db: HookContext['db'], id: number) => (await spentWhere(db, 't.id = ?', id))[0];
/** The timer somebody has running. */
export const running = async (db: HookContext['db'], staffId: number) => (await spentWhere(db, 't.staff_id = ? AND t.ended_at IS NULL', staffId))[0];
export const bookingTime = (id: number): `/p/${string}` => `${HOME}/booking?id=${id}`;

const between = (v: unknown, usual: number, least: number, most: number) => {
	const n = Number(v ?? usual);
	return Number.isFinite(n) ? Math.min(most, Math.max(least, n)) : usual;
};
export const breakMs = (s: Record<string, unknown>) => between(s.break_min, 20, 1, 240) * MIN;
export const leadMs = (s: Record<string, unknown>) => between(s.lead_min, 5, 0, 60) * MIN;

/** When this plugin was put to use, or now before its first minute. Bookings that were over by then keep the margin they had. */
export const since = async (ctx: Pick<HookContext, 'db' | 'now'>): Promise<string> =>
	(await ctx.db.get<{ since: string }>(`SELECT since FROM ${USE} WHERE id = 1`))?.since ?? ctx.now.toISOString();
const begin = (ctx: Pick<HookContext, 'db' | 'now'>) =>
	ctx.db.run(`INSERT INTO ${USE} (id, since, upto) VALUES (1, ?, ?) ON CONFLICT (id) DO NOTHING`, ctx.now.toISOString(), ctx.now.toISOString());

/** Every scan by staff: gear set aside, handed over and taken back. `why` is a condition on each part, asked as often as there are parts. */
const scans = (why: (booking: string, staff: string, at: string) => string) => [
	['booking_id', 'out_by', 'out_at', `'out'`, 'assignments', 'out_by IS NOT NULL'],
	['booking_id', 'in_by', 'coalesce(in_recorded_at, in_at)', `'back'`, 'assignments', 'in_by IS NOT NULL AND in_at IS NOT NULL'],
	['booking_id', 'staff_id', 'at', `CASE WHEN kind = 'out' THEN 'out' ELSE 'back' END`, 'bulk_moves', 'staff_id IS NOT NULL'],
	['entity_id', 'staff_id', 'at', `'out'`, 'audit_log', `entity = 'booking' AND action = 'gear_set_aside' AND staff_id IS NOT NULL`]
].map(([booking, staff, at, side, table, there]) => `SELECT ${booking} AS booking_id, ${staff} AS staff_id, ${at} AS at, ${side} AS side FROM ${table} WHERE ${there} AND ${why(booking, staff, at)}`).join(' UNION ALL ');
interface Scan { booking_id: number; staff_id: number; at: string; side: 'out' | 'back' }
const four = (args: unknown[]) => [...args, ...args, ...args, ...args];

type Kept = { id: number; booking_id: number; staff_id: number; work: string; side: Side; how: string; seconds: number | null; started_at: string; ended_at: string | null; removed_at: string | null; written_at: string | null };
type Look = Pick<HookContext, 'db' | 'now' | 'settings' | 'zone'>;
interface Estimate { id: number | null; booking: number; staff: number; side: 'out' | 'back'; seconds: number; from: string; to: string }
const keyOf = (r: { booking_id: number; staff_id: number; side: string }) => `${Number(r.booking_id)}:${Number(r.staff_id)}:${r.side}`;

/**
 * What the scans on these bookings say now, against what is kept of them. Reads only. A scan isn't read when a timer of theirs
 * ran then, when they typed that work for that day afterwards, or when the estimate it was part of was changed or taken off.
 * Every other scan is: a timer for one job never hides another. A booking that is long over is left as it is.
 * @param ids Bookings, at most a few hundred.
 * @returns The estimates that are new or changed, and the kept ones that no longer stand.
 */
async function estimate(ctx: Look, ids: number[]): Promise<{ now: Estimate[]; gone: number[] }> {
	const from = await since(ctx), q = marks(ids.length), lately = new Date(ctx.now.getTime() - 7 * DAY).toISOString(), last = new Map<number, string>();
	const own = await ctx.db.all<Scan>(scans((b, _s, at) => `${b} IN (${q}) AND ${at} >= ?`), ...four([...ids, from]));
	for (const m of own) if (m.at > (last.get(Number(m.booking_id)) ?? '')) last.set(Number(m.booking_id), m.at);
	const kept = await ctx.db.all<Kept>(`SELECT id, booking_id, staff_id, work, side, how, seconds, started_at, ended_at, removed_at, written_at FROM ${TIME} WHERE booking_id IN (${q})`, ...ids);
	const had = new Map(kept.filter((r) => r.how === 'scan' && !r.removed_at).map((r) => [keyOf(r), r])), off = new Map<string, string>(), typed = new Map<string, string>();
	const later = (m: Map<string, string>, k: string, at: string) => { if (at > (m.get(k) ?? '')) m.set(k, at); }, dayOf = (at: string) => toDay(new Date(at), ctx.zone);
	for (const r of kept) {
		if (r.how === 'scan' && r.removed_at) later(off, keyOf(r), r.ended_at ?? '');
		if (r.how === 'typed' && !r.removed_at && inPlaceOf(r.work, r.side)) later(typed, `${keyOf(r)}:${dayOf(r.started_at)}`, r.written_at ?? '');
	}
	/** Somebody said already how long this was: up to the last scan of an estimate they changed or took off, and what they typed for the day. */
	const settled = (m: Scan) => m.at <= (off.get(keyOf(m)) ?? '') || m.at <= (typed.get(`${keyOf(m)}:${dayOf(m.at)}`) ?? '');
	const there = new Set(own.map(keyOf)), open = own.filter((m) => !settled(m)), left = new Set(open.map(keyOf)), out = { now: [] as Estimate[], gone: [] as number[] };
	// Written down since, or the scan was undone.
	for (const [k, r] of had) if (!left.has(k) && (there.has(k) || r.started_at >= lately)) out.gone.push(Number(r.id));
	// Of one that is long over only what was never read is read: its scans may be cleared from the activity record since.
	const live = open.filter((m) => !had.has(keyOf(m)) || (last.get(Number(m.booking_id)) ?? '') >= lately);
	const asked = new Set(live.map(keyOf)), gap = breakMs(ctx.settings), lead = leadMs(ctx.settings);
	for (const who of new Set(live.map((m) => Number(m.staff_id)))) {
		const mine = live.filter((m) => Number(m.staff_id) === who).map((m) => m.at).sort(), reach = [new Date(Date.parse(mine[0]) - gap - lead).toISOString(), mine.at(-1)!];
		// All their scans of those days, other bookings' too: what they did for those isn't time on these.
		const all = await ctx.db.all<Scan>(scans((_b, s, at) => `${s} = ? AND ${at} >= ? AND ${at} <= ?`), ...four([who, ...reach]));
		const timers = await ctx.db.all<{ started_at: string; ended_at: string | null }>(
			`SELECT started_at, ended_at FROM ${TIME} WHERE staff_id = ? AND how = 'timer' AND removed_at IS NULL AND started_at <= ? AND (ended_at IS NULL OR ended_at >= ?)`, who, reach[1], reach[0]
		);
		const runs: Stretch[] = timers.map((t) => ({ from: Date.parse(t.started_at), to: t.ended_at ? Date.parse(t.ended_at) : ctx.now.getTime() }));
		for (const [k, x] of fromScans(all.map((m): Moment => ({ at: Date.parse(m.at), key: settled(m) ? '' : keyOf(m) })), runs, gap, lead)) {
			const h = had.get(k), seconds = Math.round(x.ms / 1000), [booking, , side] = k.split(':');
			if (!asked.has(k)) continue;
			if (!seconds) { if (h) out.gone.push(Number(h.id)); }
			else if (Number(h?.seconds) !== seconds) out.now.push({
				id: h ? Number(h.id) : null, booking: Number(booking), staff: who, side: side as 'out' | 'back', seconds, from: new Date(x.from).toISOString(), to: new Date(x.to).toISOString()
			});
		}
	}
	return out;
}
const kindOf = (side: 'out' | 'back'): Work => (side === 'out' ? 'pull' : 'checkin');

/**
 * Keeps what the scans on these bookings say, with today's cost an hour.
 * @param ids Bookings.
 */
export async function settle(ctx: Pick<Ctx, 'db' | 'now' | 'settings' | 'zone'>, ids: number[]): Promise<void> {
	await begin(ctx);
	for (let i = 0; i < ids.length; i += 200) {
		const e = await estimate(ctx, ids.slice(i, i + 200));
		for (const id of e.gone) await ctx.db.run(`DELETE FROM ${TIME} WHERE id = ?`, id);
		for (const x of e.now) {
			if (x.id) await ctx.db.run(`UPDATE ${TIME} SET started_at = ?, ended_at = ?, seconds = ? WHERE id = ?`, x.from, x.to, x.seconds, x.id);
			else await ctx.db.run(
				`INSERT INTO ${TIME} (booking_id, staff_id, work, side, how, started_at, ended_at, seconds) VALUES (?, ?, ?, ?, 'scan', ?, ?, ?) ON CONFLICT DO NOTHING`,
				x.booking, x.staff, kindOf(x.side), x.side, x.from, x.to, x.seconds
			);
		}
	}
	await price(ctx);
}
/** All time on these bookings as it stands this moment, with scans of the last minute and today's costs. Reads only. */
export async function timeOn(ctx: Look, ids: number[]): Promise<Spent[]> {
	const out: Spent[] = [], q = (part: unknown[]) => marks(part.length);
	for (let i = 0; i < ids.length; i += 200) {
		const part = ids.slice(i, i + 200), e = await estimate(ctx, part), gone = new Set(e.gone), now = new Map(e.now.map((x) => [x.id, x]));
		for (const r of await spentWhere(ctx.db, `t.booking_id IN (${q(part)})`, ...part)) {
			const x = now.get(r.id);
			if (!gone.has(r.id)) out.push(x ? { ...r, seconds: x.seconds, started_at: x.from, ended_at: x.to } : r);
		}
		const fresh = e.now.filter((x) => !x.id);
		if (!fresh.length) continue;
		const who = new Map((await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM staff WHERE id IN (${q(fresh)})`, ...fresh.map((x) => x.staff))).map((r) => [Number(r.id), r.name]));
		out.push(...fresh.map((x): Spent => ({
			id: 0, booking_id: x.booking, staff_id: x.staff, name: who.get(x.staff) ?? '', work: kindOf(x.side), side: x.side, how: 'scan', started_at: x.from, ended_at: x.to,
			seconds: x.seconds, hour_cents: null, note: '', forgot_at: null, made_by: null, status: '', borrower: ''
		})));
	}
	if (out.some((r) => r.hour_cents === null)) {
		const avg = ctx.settings.average === true ? await average(ctx.db) : null;
		const own = new Map((await ctx.db.all<{ staff_id: number; hour_cents: number }>(`SELECT staff_id, hour_cents FROM ${RATE}`)).map((r) => [Number(r.staff_id), Number(r.hour_cents)]));
		for (const r of out) if (r.seconds !== null) r.hour_cents ??= ctx.settings.average === true ? avg : own.get(r.staff_id) ?? null;
	}
	return out;
}
/** The minute's work: bookings scanned since the last look. */
export async function settleNew(ctx: Pick<Ctx, 'db' | 'now' | 'settings' | 'zone'>): Promise<void> {
	await begin(ctx);
	const upto = (await ctx.db.get<{ upto: string }>(`SELECT upto FROM ${USE} WHERE id = 1`))!.upto, now = ctx.now.toISOString();
	const ids = (await ctx.db.all<{ id: number }>(`SELECT DISTINCT booking_id AS id FROM (${scans((_b, _s, at) => `${at} >= ?`)}) x WHERE booking_id IS NOT NULL`, ...four([upto]))).map((r) => Number(r.id));
	if (ids.length) await settle(ctx, ids);
	// A minute back: a scan still being written as this was read is read next time.
	await ctx.db.run(`UPDATE ${USE} SET upto = ? WHERE id = 1`, new Date(Date.parse(now) - MIN).toISOString());
}

/** Writes today's cost an hour onto time that has none yet. With “everybody at the average”, that is what is written. */
export async function price(ctx: Pick<Ctx, 'db' | 'settings'>): Promise<void> {
	if (ctx.settings.average === true) {
		const avg = await average(ctx.db);
		if (avg !== null) await ctx.db.run(`UPDATE ${TIME} SET hour_cents = ? WHERE hour_cents IS NULL AND seconds IS NOT NULL`, avg);
	} else await ctx.db.run(
		`UPDATE ${TIME} SET hour_cents = (SELECT r.hour_cents FROM ${RATE} r WHERE r.staff_id = ${TIME}.staff_id)
		 WHERE hour_cents IS NULL AND seconds IS NOT NULL AND EXISTS (SELECT 1 FROM ${RATE} r WHERE r.staff_id = ${TIME}.staff_id)`
	);
}
/** What an hour of the staff costs on average, or null when nobody's is known. */
export async function average(db: HookContext['db']): Promise<number | null> {
	const rows = await db.all<{ hour_cents: number }>(`SELECT r.hour_cents FROM ${RATE} r JOIN staff s ON s.id = r.staff_id WHERE s.removed_at IS NULL`);
	return rows.length ? Math.round(rows.reduce((n, r) => n + Number(r.hour_cents), 0) / rows.length) : null;
}

type Answer = { ok: true; message: string; id?: number } | { ok: false; message: string; field?: string };
const no = (message: string, field?: string): Answer => ({ ok: false, message, field });

async function workable(ctx: Pick<Ctx, 'core' | 'db'>, bookingId: number): Promise<string | null> {
	const b = await ctx.core.booking(bookingId);
	return !b ? 'No booking has that number.' : b.status === 'draft' ? 'That booking isn’t made yet.' : null;
}
const nameOf = async (db: HookContext['db'], id: number) => (await db.get<{ name: string }>(`SELECT name FROM staff WHERE id = ?`, id))?.name ?? '';
/** On the activity record: whose time, what kind of work and how long, each by itself for a workflow (`gives` of the events), and
 *  in words what it was and is. */
const changed = async (ctx: Pick<Ctx, 'core' | 'db'>, action: string, bookingId: number, who: number, work: Work, seconds: number | null, long = '') => {
	const person = await nameOf(ctx.db, who);
	await ctx.core.audit(action, 'booking', bookingId, {
		who, person, work: WORK[work].label, ...(seconds === null ? {} : { minutes: Math.round(seconds / 60) }), changed: [person, long].filter(Boolean).join(': ')
	});
};

/** Starts somebody's timer on a booking. One that runs already is stopped first: nobody works on two at once. */
export async function start(ctx: Ctx, bookingId: number, staffId: number, work: Work): Promise<Answer> {
	const bad = await workable(ctx, bookingId);
	if (bad) return no(bad, 'booking');
	if (!(await ctx.db.get(`SELECT 1 AS x FROM staff WHERE id = ? AND removed_at IS NULL`, staffId))) return no('Choose somebody on the staff.', 'who');
	return ctx.core.transaction(async () => {
		const had = await running(ctx.db, staffId);
		if (had && had.booking_id === bookingId && had.work === work) return { ok: true as const, message: 'Your timer is running already.', id: had.id };
		if (had) await end(ctx, had, ctx.now);
		const made = await ctx.db.run(
			`INSERT INTO ${TIME} (booking_id, staff_id, work, side, how, started_at, made_by) VALUES (?, ?, ?, ?, 'timer', ?, ?) ON CONFLICT DO NOTHING`, bookingId, staffId, work, WORK[work].side, ctx.now.toISOString(), ctx.staffId
		);
		// Two presses at the same moment: the index lets one through.
		if (!made.changes) return { ok: true as const, message: 'Your timer is running already.' };
		await changed(ctx, 'staff_time_started', bookingId, staffId, work, null, WORK[work].label);
		return { ok: true as const, message: `Started${had ? `. Your timer on #${had.booking_id} was stopped` : ''}.`, id: Number(made.lastInsertRowid) };
	});
}
/** Ends a timer. Under ten seconds is a slip of the finger, and isn't kept. */
async function end(ctx: Ctx, t: Spent, at: Date, note = ''): Promise<number> {
	const seconds = Math.max(0, Math.round((at.getTime() - Date.parse(t.started_at)) / 1000));
	if (seconds < 10) await ctx.db.run(`DELETE FROM ${TIME} WHERE id = ?`, t.id);
	else await ctx.db.run(`UPDATE ${TIME} SET ended_at = ?, seconds = ?, note = CASE WHEN ? = '' THEN note ELSE ? END WHERE id = ? AND ended_at IS NULL`, new Date(Date.parse(t.started_at) + seconds * 1000).toISOString(), seconds, note, note, t.id);
	await settle(ctx, [t.booking_id]);
	await price(ctx);
	await changed(ctx, 'staff_time_stopped', t.booking_id, t.staff_id, t.work, seconds < 10 ? 0 : seconds, seconds < 10 ? 'a few seconds, not counted' : timeWords(seconds));
	return seconds;
}
/** Stops somebody's running timer, now or when they clocked out. */
export async function stop(ctx: Ctx, staffId: number, note = '', at = ctx.now): Promise<Answer> {
	return ctx.core.transaction(async () => {
		const t = await running(ctx.db, staffId);
		if (!t) return no('No timer is running.');
		const seconds = await end(ctx, t, at, note.slice(0, NOTE));
		return seconds < 10 ? { ok: true as const, message: 'Stopped after a few seconds, so it isn’t counted.' } : { ok: true as const, message: `Stopped: ${timeWords(seconds)} on #${t.booking_id}.`, id: t.id };
	});
}

export interface Typed { bookingId: number; staffId: number; work: Work; minutes: number | null; at: Date | null; note: string; /** They said it really was that long. */ long?: boolean }
const minutesBad = (n: number | null) => (n === null || !Number.isInteger(n) || n < 0 || n > MOST_MINUTES ? `Write how many minutes, from 0 to ${MOST_MINUTES.toLocaleString('en-US')}. 0 says that it took no time.` : null);
/** More than this for one person in one day is asked about: 900 typed for 90. */
export const LONG_DAY = 12;
/** What can't be true of a day, or has to be said twice; null when it is fine. `but` is the stretch being changed. */
async function dayBad(ctx: Ctx, t: { bookingId: number; staffId: number; seconds: number; at: Date; long?: boolean }, but = 0): Promise<Answer | null> {
	const b = await ctx.db.get<{ created_at: string; pickup_at: string }>(`SELECT created_at, pickup_at FROM bookings WHERE id = ?`, t.bookingId);
	if (b && t.at.getTime() < Math.min(Date.parse(b.created_at), Date.parse(b.pickup_at)) - 60 * DAY) return no('That is long before this booking. Look at the year.', 'day');
	const from = dayAt(t.at, 0, 0, 0, ctx.zone).toISOString(), to = dayAt(t.at, 1, 0, 0, ctx.zone).toISOString();
	const had = Number((await ctx.db.get<{ n: number | null }>(
		`SELECT sum(seconds) AS n FROM ${TIME} WHERE staff_id = ? AND removed_at IS NULL AND how <> 'scan' AND id <> ? AND started_at >= ? AND started_at < ?`, t.staffId, but, from, to
	))?.n ?? 0), all = had + t.seconds, name = await nameOf(ctx.db, t.staffId);
	if (all > DAY / 1000) return no(`That makes ${timeWords(all)} in one day for ${name}. A day has 24 hours.`, 'minutes');
	return all > LONG_DAY * 3600 && !t.long ? no(`That makes ${timeWords(all)} in one day for ${name}. If it really was, tick “Yes, it really was that long”.`, 'long') : null;
}
/** What their scans on one side of a booking came to, as it is kept. */
const guessed = async (db: HookContext['db'], bookingId: number, staffId: number, side: string) => Number((await db.get<{ n: number | null }>(
	`SELECT sum(seconds) AS n FROM ${TIME} WHERE booking_id = ? AND staff_id = ? AND side = ? AND how = 'scan' AND removed_at IS NULL`, bookingId, staffId, side))?.n ?? 0);
/** Writes down time after the work. */
export async function add(ctx: Ctx, t: Typed): Promise<Answer> {
	const bad = await workable(ctx, t.bookingId), wrong = minutesBad(t.minutes);
	if (bad) return no(bad, 'booking');
	if (wrong) return no(wrong, 'minutes');
	if (!t.at) return no('Choose the day.', 'day');
	if (t.at.getTime() > ctx.now.getTime()) return no('That day hasn’t come yet.', 'day');
	if (!(await ctx.db.get(`SELECT 1 AS x FROM staff WHERE id = ?`, t.staffId))) return no('Choose somebody on the staff.', 'who');
	const seconds = t.minutes! * 60, at = t.at, side = WORK[t.work].side, odd = await dayBad(ctx, { ...t, seconds, at });
	if (odd) return odd;
	return ctx.core.transaction(async () => {
		await settle(ctx, [t.bookingId]);
		const before = await guessed(ctx.db, t.bookingId, t.staffId, side);
		const id = Number((await ctx.db.run(
			`INSERT INTO ${TIME} (booking_id, staff_id, work, side, how, started_at, ended_at, seconds, note, written_at, made_by) VALUES (?, ?, ?, ?, 'typed', ?, ?, ?, ?, ?, ?)`,
			t.bookingId, t.staffId, t.work, side, at.toISOString(), at.toISOString(), seconds, t.note.slice(0, NOTE), ctx.now.toISOString(), ctx.staffId
		)).lastInsertRowid);
		await settle(ctx, [t.bookingId]);
		await price(ctx);
		await changed(ctx, 'staff_time_added', t.bookingId, t.staffId, t.work, seconds, `${WORK[t.work].label}, ${timeWords(seconds)}`);
		// What it did to the estimate is said: nobody should wonder where it went, or count one job twice.
		const now = await guessed(ctx.db, t.bookingId, t.staffId, side);
		const said = [before > now ? `It stands in place of ${timeWords(before - now)} estimated from scans.` : '', now ? `${timeWords(now)} estimated from scans stay beside it: take them off if that was the same work.` : ''];
		return { ok: true as const, message: [`Written down: ${timeWords(seconds)}.`, ...said].filter(Boolean).join(' '), id };
	});
}
/** Their own time, or what they wrote down for somebody; an administrator of this plugin, everybody's. */
export const mayChange = (t: Pick<Spent, 'staff_id' | 'made_by'>, me: number | null, admin: boolean) => admin || (me !== null && (t.staff_id === me || t.made_by === me));

/** Puts right how long something took, or what it was. An estimate from scans becomes time somebody wrote down. */
export async function change(ctx: Ctx, id: number, to: { minutes: number | null; work: Work; note: string; long?: boolean }, admin: boolean): Promise<Answer> {
	const t = await oneSpent(ctx.db, id);
	if (!t) return no('That time isn’t here any more.');
	if (!mayChange(t, ctx.staffId, admin)) return no('You can change only your own time.');
	if (t.ended_at === null) return no('Stop the timer first.');
	const wrong = minutesBad(to.minutes);
	if (wrong) return no(wrong, 'minutes');
	const seconds = t.seconds !== null && Math.round(t.seconds / 60) === to.minutes ? t.seconds : to.minutes! * 60, longer = seconds > (t.seconds ?? 0);
	const odd = longer ? await dayBad(ctx, { bookingId: t.booking_id, staffId: t.staff_id, seconds, at: new Date(t.started_at), long: to.long }, id) : null;
	if (odd) return odd;
	return ctx.core.transaction(async () => {
		// A timer keeps its times: what its owner scanned while it ran isn't counted again.
		await ctx.db.run(
			`UPDATE ${TIME} SET work = ?, side = ?, how = ?, seconds = ?, note = ?, forgot_at = NULL, made_by = coalesce(made_by, ?),
			 written_at = CASE WHEN written_at IS NULL OR ? = 1 THEN ? ELSE written_at END WHERE id = ?`,
			to.work, WORK[to.work].side, t.how === 'timer' && !t.forgot_at ? 'timer' : 'typed', seconds, to.note.slice(0, NOTE), ctx.staffId, seconds === t.seconds ? 0 : 1, ctx.now.toISOString(), id
		);
		// The scans it was read from don't make it again, even once this is taken off.
		if (t.how === 'scan') await ctx.db.run(
			`INSERT INTO ${TIME} (booking_id, staff_id, work, side, how, started_at, ended_at, seconds, removed_at, removed_by) VALUES (?, ?, ?, ?, 'scan', ?, ?, 0, ?, ?)`,
			t.booking_id, t.staff_id, t.work, t.side, t.started_at, t.ended_at, ctx.now.toISOString(), ctx.staffId
		);
		await settle(ctx, [t.booking_id]);
		await price(ctx);
		const was = `${WORK[t.work].label}, ${t.forgot_at ? 'not known' : timeWords(t.seconds ?? 0)}`, is = `${WORK[to.work].label}, ${timeWords(seconds)}`;
		await changed(ctx, 'staff_time_changed', t.booking_id, t.staff_id, to.work, seconds, was === is ? 'the note' : `${was} → ${is}`);
		return { ok: true as const, message: 'Saved.', id };
	});
}
/** Takes time off a booking. It is kept, marked, and never counted; an estimate that was taken off doesn't come back. */
export async function remove(ctx: Ctx, id: number, admin: boolean): Promise<Answer> {
	const t = await oneSpent(ctx.db, id);
	if (!t) return no('That time isn’t here any more.');
	if (!mayChange(t, ctx.staffId, admin)) return no('You can take off only your own time.');
	return ctx.core.transaction(async () => {
		const now = ctx.now.toISOString();
		await ctx.db.run(`UPDATE ${TIME} SET removed_at = ?, removed_by = ?, ended_at = coalesce(ended_at, ?), seconds = coalesce(seconds, 0) WHERE id = ? AND removed_at IS NULL`, now, ctx.staffId, now, id);
		await settle(ctx, [t.booking_id]);
		await changed(ctx, 'staff_time_removed', t.booking_id, t.staff_id, t.work, t.seconds, `${WORK[t.work].label}, ${t.seconds === null ? 'still running' : timeWords(t.seconds)}`);
		return { ok: true as const, message: 'Taken off.' };
	});
}

/** Ends timers left on: when their owner clocked out, or, after the hours in Settings, as time nobody knows. */
export async function closeForgotten(ctx: Ctx): Promise<void> {
	const open = await spentWhere(ctx.db, 't.ended_at IS NULL'), hours = between(ctx.settings.forgot_hours, 6, 0, 24);
	if (!open.length) return;
	const left = (await ctx.core.use<Array<{ staffId: number; at: string }>>('time-tracking', 'clockedOut', { shifts: open.map((t) => ({ staffId: t.staff_id, at: t.started_at })) })) ?? [];
	for (const t of open) {
		const out = left.find((x) => x.staffId === t.staff_id);
		if (out) { await stop({ ...ctx, staffId: t.staff_id }, t.staff_id, '', new Date(out.at)); continue; }
		if (!hours || ctx.now.getTime() - Date.parse(t.started_at) < hours * 60 * MIN) continue;
		const r = await ctx.db.run(`UPDATE ${TIME} SET ended_at = started_at, seconds = 0, forgot_at = ? WHERE id = ? AND ended_at IS NULL`, ctx.now.toISOString(), t.id);
		if (r.changes) await changed(ctx, 'staff_timer_left_on', t.booking_id, t.staff_id, t.work, null, WORK[t.work].label);
	}
}

export interface Pay { staffId: number; per: 'hour' | 'year'; payCents: number | null; yearHours: number | null; extraPct: number }
/**
 * Says what somebody costs. Time that has a cost already keeps it.
 * @param past Their time from before takes it too: for a cost that was written down wrong.
 */
export async function setPay(ctx: Ctx, p: Pay, past: boolean): Promise<Answer> {
	const who = await ctx.db.get<{ name: string }>(`SELECT name FROM staff WHERE id = ?`, p.staffId);
	if (!who) return no('Choose somebody on the staff.', 'who');
	if (p.payCents !== null && p.per === 'year' && !(p.yearHours && p.yearHours >= 1 && p.yearHours <= 8784)) return no('Write how many hours they work in a year, like 1,880.', 'hours');
	if (!Number.isInteger(p.extraPct) || p.extraPct < 0 || p.extraPct > 300) return no('Write a percent from 0 to 300.', 'extra');
	return ctx.core.transaction(async () => {
		const had = await ctx.db.get<{ id: number }>(`SELECT id FROM ${RATE} WHERE staff_id = ?`, p.staffId);
		if (p.payCents === null) {
			if (had) { await ctx.db.run(`DELETE FROM ${RATE} WHERE id = ?`, had.id); await ctx.core.audit('staff_cost_removed', 'staff_cost', p.staffId, { person: who.name, changed: who.name }); }
			return { ok: true as const, message: `${who.name} has no cost now. Time from before keeps the one it had.` };
		}
		const hour = hourCost(p.payCents, p.per === 'year' ? p.yearHours : null, p.extraPct);
		if (p.per === 'year' && p.payCents > 0 && p.payCents < p.yearHours! * 100) return no('That is less than 1.00 an hour. Is it what they are paid by the hour?', 'per');
		await ctx.db.run(
			`INSERT INTO ${RATE} (staff_id, per, pay_cents, year_hours, extra_pct, hour_cents) VALUES (?, ?, ?, ?, ?, ?)
			 ON CONFLICT (staff_id) DO UPDATE SET per = excluded.per, pay_cents = excluded.pay_cents, year_hours = excluded.year_hours, extra_pct = excluded.extra_pct, hour_cents = excluded.hour_cents`,
			p.staffId, p.per, p.payCents, p.per === 'year' ? p.yearHours : null, p.extraPct, hour
		);
		if (past) await ctx.db.run(`UPDATE ${TIME} SET hour_cents = NULL WHERE staff_id = ?`, p.staffId);
		await price(ctx);
		await ctx.core.audit('staff_cost_set', 'staff_cost', p.staffId, { past: past ? 1 : 0, person: who.name, changed: past ? `${who.name}, and for their time from before` : who.name });
		return { ok: true as const, message: `Saved for ${who.name}: ${formatMoney(hour, (await ctx.core.currency?.()) ?? 'USD')} an hour.` };
	});
}
/** The bookings whose cost follows what these people cost. */
export const bookingsOf = async (db: HookContext['db'], staff: number[]): Promise<number[]> =>
	staff.length ? (await db.all<{ id: number }>(`SELECT DISTINCT booking_id AS id FROM ${TIME} WHERE staff_id IN (${marks(staff.length)})`, ...staff)).map((r) => Number(r.id)) : [];
