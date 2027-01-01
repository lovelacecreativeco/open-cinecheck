// Crew on jobs: the tables, and the rules that need no page. A place is one person a booking needs; somebody is on it, or
// asked, or nobody is. Nothing keeps that state: it is read from who is on it and who was asked, so it can't be out of step.
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { parts } from '../../lib/wall.ts';
import { marks, mig, toDay } from '../kit.ts';

export const ID = 'crew', HOME = `/p/${ID}` as const;
export const PEOPLE = 'p_crew_people', PLACE = 'p_crew_places', ASK = 'p_crew_asks', AWAY = 'p_crew_away';
/** The right to see and write what people get and what a place costs. */
export const SEE_COST = `${ID}.costs`, PLAN = `${ID}.admin`;
/** The most people on the list, places on one booking, and people asked for one place. */
export const PEOPLE_MOST = 2000, PLACES_MOST = 100, ASKS_MOST = 25;
/** What pay is for. */
export const PER = { day: 'a day', hour: 'an hour', job: 'for the job' } as const;
export type Per = keyof typeof PER;
export const PERS = Object.keys(PER) as Per[];
export const KINDS = { staff: 'On staff', freelancer: 'Freelancer', company: 'Staffing company' } as const;
export type Kind = keyof typeof KINDS;
/** A link's token. */
export const TOKEN = /^[0-9a-f]{48}$/;

const PER_CHECK = `CHECK (per IN ('day', 'hour', 'job'))`;
export const migrations = [
	mig('001_crew', `CREATE TABLE ${PEOPLE} (
		id INTEGER PRIMARY KEY, staff_id INTEGER UNIQUE REFERENCES staff(id) ON DELETE SET NULL, kind TEXT NOT NULL CHECK (kind IN ('staff', 'freelancer', 'company')),
		name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', does TEXT NOT NULL DEFAULT '', rate_cents INTEGER,
		per TEXT NOT NULL DEFAULT 'day' ${PER_CHECK}, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, removed_at TEXT
	);
	CREATE TABLE ${PLACE} (
		id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, role TEXT NOT NULL, start_at TEXT NOT NULL, end_at TEXT NOT NULL,
		at_where TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', person_id INTEGER REFERENCES ${PEOPLE}(id) ON DELETE SET NULL, agreed_start TEXT, agreed_end TEXT,
		plan_cents INTEGER, per TEXT NOT NULL DEFAULT 'day' ${PER_CHECK}, pay_cents INTEGER, pay_per TEXT, hours INTEGER, paid_cents INTEGER, bill_cents INTEGER, bill_per TEXT,
		told_at TEXT, for_from TEXT NOT NULL, for_to TEXT NOT NULL, created_by INTEGER, created_at TEXT NOT NULL
	);
	CREATE INDEX ${PLACE}_booking ON ${PLACE}(booking_id);
	CREATE INDEX ${PLACE}_person ON ${PLACE}(person_id, start_at);
	CREATE INDEX ${PLACE}_start ON ${PLACE}(start_at);
	CREATE TABLE ${ASK} (
		id INTEGER PRIMARY KEY, place_id INTEGER NOT NULL REFERENCES ${PLACE}(id) ON DELETE CASCADE, person_id INTEGER NOT NULL REFERENCES ${PEOPLE}(id) ON DELETE CASCADE,
		token TEXT NOT NULL UNIQUE, start_at TEXT NOT NULL, end_at TEXT NOT NULL, pay_cents INTEGER, pay_per TEXT, asked_at TEXT NOT NULL, asked_by INTEGER,
		answer TEXT NOT NULL DEFAULT '' CHECK (answer IN ('', 'yes', 'no', 'late', 'stopped', 'out')), answered_at TEXT, words TEXT NOT NULL DEFAULT ''
	);
	CREATE INDEX ${ASK}_place ON ${ASK}(place_id);
	CREATE INDEX ${ASK}_person ON ${ASK}(person_id);
	CREATE TABLE ${AWAY} (id INTEGER PRIMARY KEY, person_id INTEGER NOT NULL REFERENCES ${PEOPLE}(id) ON DELETE CASCADE, from_on TEXT NOT NULL, to_on TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');
	CREATE INDEX ${AWAY}_person ON ${AWAY}(person_id, from_on)`)
];

export interface Person {
	id: number; staff_id: number | null; kind: Kind; name: string; email: string; phone: string; does: string; rate_cents: number | null; per: Per; notes: string; removed_at: string | null
}
export interface Place {
	id: number; booking_id: number; role: string; start_at: string; end_at: string; at_where: string; note: string; person_id: number | null; agreed_start: string | null; agreed_end: string | null;
	/** What was planned for it while nobody is on it, and what the person on it gets. */
	plan_cents: number | null; per: Per; pay_cents: number | null; pay_per: Per | null;
	/** Hours in all, in hundredths, for pay by the hour. */
	hours: number | null;
	/** What it came to in the end. */
	paid_cents: number | null; bill_cents: number | null; bill_per: Per | null; told_at: string | null; created_by: number | null;
	/** When its booking was from and to as this place was planned: when they differ now, the booking has moved. */
	for_from: string; for_to: string;
	person: string | null; status: string; borrower: string; pickup_at: string; return_at: string;
	/** How many were asked and haven't answered. */
	asked: number
}
/** `late` is a yes that came after somebody else's; `out` is a yes taken back later. */
export type Answer = '' | 'yes' | 'no' | 'late' | 'stopped' | 'out';
export interface Ask {
	id: number; place_id: number; person_id: number; token: string; start_at: string; end_at: string; pay_cents: number | null; pay_per: Per | null; asked_at: string; asked_by: number | null;
	answer: Answer; answered_at: string | null; words: string; person: string
}
/** Bookings that hold crew: a cancelled one doesn't, and a draft isn't one yet. */
export const HOLDS = `('reserved', 'out', 'returned')`;
const LIVE = new Set(['reserved', 'out']);
/** Whether anything about its crew can still be planned. */
export const isLive = (p: Pick<Place, 'status'>) => LIVE.has(p.status);

const numbers = <T extends object>(r: T, keys: Array<keyof T>): T => { for (const k of keys) if (r[k] !== null && r[k] !== undefined) (r[k] as unknown) = Number(r[k]); return r; };
const PERSON = `SELECT p.id, p.staff_id, p.kind, coalesce(s.name, p.name) AS name, coalesce(s.email, p.email) AS email, p.phone, p.does, p.rate_cents, p.per, p.notes, p.removed_at
	FROM ${PEOPLE} p LEFT JOIN staff s ON s.id = p.staff_id`;
const asPerson = (r: Person) => numbers(r, ['id', 'staff_id', 'rate_cents']);
/** Everybody on the list, by name. */
export const people = async (db: PluginDb): Promise<Person[]> => (await db.all<Person>(`${PERSON} WHERE p.removed_at IS NULL ORDER BY lower(coalesce(s.name, p.name)), p.id`)).map(asPerson);
/** One of them, also somebody who isn't on the list any more. */
export async function personOf(db: PluginDb, id: number | null): Promise<Person | undefined> {
	const r = id ? await db.get<Person>(`${PERSON} WHERE p.id = ?`, id) : undefined;
	return r && asPerson(r);
}
/** Who a member of staff is on the list, if they are on it. */
export async function ofStaff(db: PluginDb, staffId: number | null): Promise<Person | undefined> {
	const r = staffId ? await db.get<Person>(`${PERSON} WHERE p.staff_id = ? AND p.removed_at IS NULL`, staffId) : undefined;
	return r && asPerson(r);
}

/** Reads places. `where` is on `p`, and `b` is the booking. */
export async function placesWhere(db: PluginDb, where: string, ...args: Array<string | number | null>): Promise<Place[]> {
	const rows = await db.all<Place>(
		`SELECT p.*, coalesce(s.name, c.name) AS person, b.status, w.name AS borrower, b.pickup_at, b.return_at, (SELECT count(*) FROM ${ASK} a WHERE a.place_id = p.id AND a.answer = '') AS asked
		 FROM ${PLACE} p JOIN bookings b ON b.id = p.booking_id JOIN borrowers w ON w.id = b.borrower_id LEFT JOIN ${PEOPLE} c ON c.id = p.person_id LEFT JOIN staff s ON s.id = c.staff_id
		 WHERE ${where} ORDER BY p.start_at, p.id`, ...args
	);
	return rows.map((r) => numbers(r, ['id', 'booking_id', 'person_id', 'plan_cents', 'pay_cents', 'hours', 'paid_cents', 'bill_cents', 'created_by', 'asked']));
}
export const placeOf = async (db: PluginDb, id: number | null): Promise<Place | undefined> => (id ? (await placesWhere(db, 'p.id = ?', id))[0] : undefined);
/** The crew of these bookings, whatever became of them. */
export const placesOn = (db: PluginDb, bookings: number[]): Promise<Place[]> => (bookings.length ? placesWhere(db, `p.booking_id IN (${marks(bookings.length)})`, ...bookings) : Promise.resolve([]));

/** Reads what was asked, the oldest first. `where` is on `a`. */
export async function asksWhere(db: PluginDb, where: string, ...args: Array<string | number | null>): Promise<Ask[]> {
	const rows = await db.all<Ask>(
		`SELECT a.*, coalesce(s.name, c.name) AS person FROM ${ASK} a JOIN ${PEOPLE} c ON c.id = a.person_id LEFT JOIN staff s ON s.id = c.staff_id WHERE ${where} ORDER BY a.asked_at, a.id`, ...args
	);
	return rows.map((r) => numbers(r, ['id', 'place_id', 'person_id', 'pay_cents', 'asked_by']));
}

/** How a place stands: somebody is on it, on it for other times than they said yes to, asked, or open. */
export type State = 'on' | 'changed' | 'asked' | 'open';
export const stateOf = (p: Pick<Place, 'person_id' | 'agreed_start' | 'agreed_end' | 'start_at' | 'end_at' | 'asked'>): State =>
	p.person_id ? (p.agreed_start === p.start_at && p.agreed_end === p.end_at ? 'on' : 'changed') : p.asked ? 'asked' : 'open';
/** A state in words, and its color. */
export const STATE = {
	on: { text: 'On it', tone: 'ok' }, changed: { text: 'Times changed', tone: 'warn' }, asked: { text: 'Asked', tone: 'info' }, open: { text: 'Nobody yet', tone: 'danger' }
} as const;

/**
 * How many days a place is paid for: a day for each time the clock comes round to its start again. Fri 8 AM to Sat 6 PM
 * is two, and a night from 6 PM to 2 AM is one. Read on the wall clock, so a day of 23 or 25 hours is still one.
 */
export function daysOf(start: string | Date, end: string | Date, zone: string): number {
	const a = new Date(start), b = new Date(end), x = parts(a, zone), y = parts(b, zone);
	const nights = Math.round((Date.UTC(y.y, y.mo - 1, y.d) - Date.UTC(x.y, x.mo - 1, x.d)) / 864e5);
	return Math.max(1, nights + (y.h * 60 + y.mi > x.h * 60 + x.mi ? 1 : 0));
}
/** The longest a place may be for its hours to be counted from its times: nobody works a whole weekend through. */
const LONGEST = 16;
/** How much of its pay a place counts, in hundredths: days, hours or one job. Null when nobody can say how many hours. */
export function countOf(p: Pick<Place, 'start_at' | 'end_at' | 'hours'>, per: Per, zone: string): number | null {
	if (per === 'job') return 100;
	if (per === 'day') return daysOf(p.start_at, p.end_at, zone) * 100;
	if (p.hours !== null) return p.hours;
	const h = (Date.parse(p.end_at) - Date.parse(p.start_at)) / 36e5;
	return h <= LONGEST ? Math.round(h * 100) : null;
}
/** "2 days", "6.5 hours", or nothing for a job as a whole. */
export function countWords(n: number, per: Per): string {
	const x = String(n / 100);
	return per === 'job' ? '' : `${x} ${per}${n === 100 ? '' : 's'}`;
}
/** What a rate comes to for a place, in cents; null when its hours aren't known. */
export function sumFor(p: Pick<Place, 'start_at' | 'end_at' | 'hours'>, cents: number, per: Per, zone: string): number | null {
	const n = countOf(p, per, zone);
	return n === null ? null : Math.round((cents * n) / 100);
}

/** What somebody does, as a list: "Grip, Driver". */
export const roles = (does: string) => [...new Map(does.split(',').map((x) => x.trim()).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()];
/** Whether they do it. */
export const doesIt = (p: Pick<Person, 'does'>, role: string) => roles(p.does).some((x) => x.toLowerCase() === role.trim().toLowerCase());

/** A time off written on somebody's own page. */
export interface Away { id: number; person_id: number; from_on: string; to_on: string; note: string }
/** Days people are away that touch a span. */
export const awayIn = async (ctx: Pick<HookContext, 'db' | 'zone'>, ids: number[], from: Date, to: Date): Promise<Away[]> =>
	ids.length
		? (await ctx.db.all<Away>(
			`SELECT * FROM ${AWAY} WHERE person_id IN (${marks(ids.length)}) AND from_on <= ? AND to_on >= ? ORDER BY from_on, id`,
			...ids, toDay(new Date(to.getTime() - 1), ctx.zone), toDay(from, ctx.zone)
		)).map((r) => numbers(r, ['id', 'person_id']))
		: [];
