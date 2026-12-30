// Vehicles: the tables, and the rules that need no page. A vehicle is a kit with wheels: the kit holds its label, what
// lives in it and its bookings, so it can't be in two places at once. This plugin adds what a kit doesn't know: the plate,
// papers that run out, days it is kept off the road, and what each trip was and cost.
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { dayAt, mig, toDay } from '../kit.ts';

export const ID = 'vehicles';
export const CAR = 'p_vehicles_cars', PAPER = 'p_vehicles_papers', TRIP = 'p_vehicles_trips', LOG = 'p_vehicles_log', AWAY = 'p_vehicles_away', LOADOUT = 'p_vehicles_loadouts';
/** The most a distance on the dial can say, and the most vehicles, papers or blocked times for one. */
export const DIAL_MOST = 9_999_999, CARS_MOST = 500, EACH_MOST = 50;

export const migrations = [
	mig('001_vehicles', `CREATE TABLE ${CAR} (
		id INTEGER PRIMARY KEY, kit_id INTEGER NOT NULL UNIQUE REFERENCES kits(id) ON DELETE CASCADE, plate TEXT NOT NULL DEFAULT '', seats INTEGER, payload INTEGER,
		inside TEXT NOT NULL DEFAULT '', distance INTEGER, rate_cents INTEGER NOT NULL DEFAULT 0, trip_cents INTEGER NOT NULL DEFAULT 0, service_every INTEGER, service_at INTEGER, service_told INTEGER,
		notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, removed_at TEXT
	);
	CREATE TABLE ${PAPER} (id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES ${CAR}(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('inspection', 'insurance', 'registration', 'other')), name TEXT NOT NULL DEFAULT '', runs_out TEXT NOT NULL, warn_days INTEGER NOT NULL DEFAULT 30, told TEXT);
	CREATE INDEX ${PAPER}_day ON ${PAPER}(runs_out);
	CREATE TABLE ${TRIP} (
		id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES ${CAR}(id) ON DELETE CASCADE, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, driver_id INTEGER REFERENCES staff(id) ON DELETE SET NULL, driver TEXT NOT NULL DEFAULT '',
		out_at TEXT, back_at TEXT, distance_out INTEGER, distance_back INTEGER, fuel_out TEXT NOT NULL DEFAULT '', fuel_back TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', cost_cents INTEGER, UNIQUE (vehicle_id, booking_id)
	);
	CREATE INDEX ${TRIP}_booking ON ${TRIP}(booking_id);
	CREATE TABLE ${LOG} (id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES ${CAR}(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('service', 'fuel', 'other')), at TEXT NOT NULL, distance INTEGER, cents INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', by_staff INTEGER);
	CREATE INDEX ${LOG}_vehicle ON ${LOG}(vehicle_id, at);
	CREATE TABLE ${AWAY} (id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES ${CAR}(id) ON DELETE CASCADE, start_at TEXT NOT NULL, end_at TEXT NOT NULL, weekly INTEGER NOT NULL DEFAULT 0, why TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at TEXT NOT NULL);
	CREATE INDEX ${AWAY}_vehicle ON ${AWAY}(vehicle_id, start_at);
	CREATE TABLE ${LOADOUT} (vehicle_id INTEGER NOT NULL REFERENCES ${CAR}(id) ON DELETE CASCADE, package_id INTEGER NOT NULL, PRIMARY KEY (vehicle_id, package_id))`)
];

export interface Vehicle {
	id: number; kit_id: number; plate: string; seats: number | null; payload: number | null; inside: string; distance: number | null; rate_cents: number; trip_cents: number; service_every: number | null; service_at: number | null; notes: string; removed_at: string | null;
	name: string; code: string; status: string; kit_model_id: number; kind: string;
	/** Which booking it is out on. */
	out: number | null;
}
export interface Paper { id: number; vehicle_id: number; kind: keyof typeof PAPERS; name: string; runs_out: string; warn_days: number; told: string | null }
export interface Trip {
	id: number; vehicle_id: number; booking_id: number; driver_id: number | null; driver: string; out_at: string | null;
	back_at: string | null; distance_out: number | null; distance_back: number | null; fuel_out: string; fuel_back: string; note: string;
	cost_cents: number | null
}
export interface Away { id: number; vehicle_id: number; start_at: string; end_at: string; weekly: number; why: string }
/** Papers a vehicle has, in words. */
export const PAPERS = { inspection: 'Inspection', insurance: 'Insurance', registration: 'Registration', other: 'Something else' } as const;
/** How much is in the tank, in words a dial shows. An electric one reads the same way. */
export const FUEL = { full: 'Full', '3/4': 'Three quarters', '1/2': 'Half', '1/4': 'A quarter', empty: 'Empty' } as const;
export const paperName = (p: Pick<Paper, 'kind' | 'name'>) => (p.kind === 'other' ? p.name || PAPERS.other : p.name ? `${PAPERS[p.kind]} (${p.name})` : PAPERS[p.kind]);

const numbers = <T extends object>(r: T, keys: Array<keyof T>): T => { for (const k of keys) if (r[k] !== null && r[k] !== undefined) (r[k] as unknown) = Number(r[k]); return r; };
const SELECT = `SELECT v.*, k.name, k.code, k.status, k.kit_model_id, km.name AS kind, (SELECT min(a.booking_id) FROM assignments a WHERE a.kit_id = v.kit_id AND a.in_at IS NULL) AS out FROM ${CAR} v JOIN kits k ON k.id = v.kit_id JOIN kit_models km ON km.id = k.kit_model_id`;
const asVehicle = (r: Vehicle) => numbers(r, ['id', 'kit_id', 'seats', 'payload', 'distance', 'rate_cents', 'trip_cents', 'service_every', 'service_at', 'kit_model_id', 'out']);
/** Every vehicle in use, by name. */
export const vehicles = async (db: PluginDb): Promise<Vehicle[]> =>
	(await db.all<Vehicle>(`${SELECT} WHERE v.removed_at IS NULL AND k.status <> 'retired' ORDER BY lower(k.name), v.id`)).map(asVehicle);
/** One vehicle, also one that isn't kept as a vehicle any more. */
export async function vehicleOf(db: PluginDb, id: number | null): Promise<Vehicle | undefined> {
	const r = id ? await db.get<Vehicle>(`${SELECT} WHERE v.id = ?`, id) : undefined;
	return r && asVehicle(r);
}
/** The vehicle a kit is, if it is one. */
export async function ofKit(db: PluginDb, kitId: number | null): Promise<Vehicle | undefined> {
	const r = kitId ? await db.get<Vehicle>(`${SELECT} WHERE v.kit_id = ? AND v.removed_at IS NULL`, kitId) : undefined;
	return r && asVehicle(r);
}
const asTrip = (t: Trip) => numbers(t, ['id', 'vehicle_id', 'booking_id', 'driver_id', 'distance_out', 'distance_back', 'cost_cents']);
export async function tripOf(db: PluginDb, vehicleId: number, bookingId: number): Promise<Trip | undefined> {
	const t = await db.get<Trip>(`SELECT * FROM ${TRIP} WHERE vehicle_id = ? AND booking_id = ?`, vehicleId, bookingId);
	return t && asTrip(t);
}

/**
 * The vehicles a booking has: those out on it or written on a trip for it, and those of a kind it books. A kind with one
 * vehicle is that vehicle; of a kind with several, `sure` is false until one is chosen or scanned.
 */
export async function onBooking(db: PluginDb, bookingId: number): Promise<Array<Vehicle & { sure: boolean }>> {
	const rows = (await db.all<Vehicle & { trip: number; went: number; booked: number; many: number }>(
		`SELECT x.*, (SELECT count(*) FROM ${TRIP} t WHERE t.vehicle_id = x.id AND t.booking_id = ?) AS trip, (SELECT count(*) FROM ${TRIP} t WHERE t.vehicle_id = x.id AND t.booking_id = ? AND t.out_at IS NOT NULL) AS went, (SELECT count(*) FROM kits o WHERE o.kit_model_id = x.kit_model_id AND o.status <> 'retired') AS many, (SELECT count(*) FROM booking_lines l WHERE l.booking_id = ? AND l.kit_model_id = x.kit_model_id AND l.qty > 0) AS booked FROM (${SELECT} WHERE v.removed_at IS NULL) x ORDER BY lower(x.name), x.id`,
		bookingId, bookingId, bookingId
	)).map((r) =>
		({ ...asVehicle(r), trip: Number(r.trip), went: Number(r.went), booked: Number(r.booked), many: Number(r.many) })).filter((r) => r.went || (r.booked && (r.trip || r.status !== 'retired')));
	const named = new Set(rows.filter((r) => r.trip).map((r) => r.kit_model_id));
	return rows.filter((r) => r.trip || !named.has(r.kit_model_id)).map(({ trip, many, went, booked, ...v }) => { void went; void booked; return { ...v, sure: trip > 0 || many === 1 }; });
}

const WEEK = 7;
/**
 * When a blocked time falls inside a span: once, or each week from its first day on, at the same time by the clock.
 * @param a The blocked time.
 * @param from Where the span starts.
 * @param to Where it ends.
 * @param zone The time zone the clock is read in.
 * @returns Each time it falls there, the first one first; at most 60 of them.
 */
export function timesOf(a: Pick<Away, 'start_at' | 'end_at' | 'weekly'>, from: Date, to: Date, zone: string): Array<{ start: Date; end: Date }> {
	const start = new Date(a.start_at), end = new Date(a.end_at);
	if (!Number(a.weekly)) return start < to && end > from ? [{ start, end }] : [];
	const clock = (d: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(d).split(':').map(Number);
	const [h, m] = clock(start), [eh, em] = clock(end), across = Math.round((Date.parse(`${toDay(end, zone)}T00:00:00Z`) - Date.parse(`${toDay(start, zone)}T00:00:00Z`)) / 86_400_000);
	const out: Array<{ start: Date; end: Date }> = [];
	for (let n = Math.max(0, Math.floor((from.getTime() - end.getTime()) / (WEEK * 86_400_000)) - 1); out.length < 60; n++) {
		const s = dayAt(start, n * WEEK, h, m, zone), e = dayAt(start, n * WEEK + across, eh, em, zone);
		if (s >= to) break;
		if (e > from) out.push({ start: s, end: e });
	}
	return out;
}
/** The blocked times of these vehicles that fall inside a span. */
export async function awayIn(ctx: Pick<HookContext, 'db' | 'zone'>, ids: number[], from: Date, to: Date): Promise<Array<{
	id: number; vehicleId: number; start: Date; end: Date; why: string; weekly: boolean
}>> {
	if (!ids.length) return [];
	const rows = await ctx.db.all<Away>(
		`SELECT * FROM ${AWAY} WHERE vehicle_id IN (${ids.map(() => '?').join(', ')}) AND start_at < ? AND (weekly = 1 OR end_at > ?) ORDER BY start_at, id`,
		...ids, to.toISOString(), from.toISOString()
	);
	return rows.flatMap((a) =>
		timesOf(a, from, to, ctx.zone).map((t) =>
			({ id: Number(a.id), vehicleId: Number(a.vehicle_id), why: a.why, weekly: !!Number(a.weekly), ...t }))).sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * How many vehicles of a kind a booking may have, given the days some are kept off the road, or null when none is. Counted
 * the careful way: every other booking that touches the time holds one, so a blocked van is never promised twice.
 */
export async function mostOfKind(ctx: Pick<HookContext, 'db' | 'zone' | 'now'>, kitModelId: number, from: Date, to: Date, bookingId: number | null): Promise<number | null> {
	const cars = (await ctx.db.all<{ id: number }>(
		`SELECT v.id FROM ${CAR} v JOIN kits k ON k.id = v.kit_id WHERE k.kit_model_id = ? AND k.status = 'in_service' AND v.removed_at IS NULL AND EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id)`,
		kitModelId
	)).map((r) => Number(r.id));
	const gone = new Set((await awayIn(ctx, cars, from, to)).map((a) => a.vehicleId)).size;
	if (!gone) return null;
	const all = Number((await ctx.db.get<{ n: number }>(
		`SELECT count(*) AS n FROM kits k WHERE k.kit_model_id = ? AND k.status = 'in_service' AND EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id)`,
		kitModelId
	))!.n);
	const held = Number((await ctx.db.get<{ n: number }>(
		`SELECT coalesce(sum(l.qty), 0) AS n FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE l.kit_model_id = ? AND b.id <> ? AND b.status IN ('reserved', 'out') AND b.pickup_at < ? AND (b.return_at > ? OR (b.status = 'out' AND b.return_at < ?))`,
		kitModelId, bookingId ?? 0, to.toISOString(), from.toISOString(), ctx.now.toISOString()
	))!.n);
	return Math.max(0, all - gone - held);
}

/** Papers of vehicles in use, the soonest to run out first. */
export async function papers(db: PluginDb, vehicleId?: number): Promise<Array<Paper & { vehicle: string }>> {
	return (await db.all<Paper & { vehicle: string }>(
		`SELECT p.*, k.name AS vehicle FROM ${PAPER} p JOIN ${CAR} v ON v.id = p.vehicle_id JOIN kits k ON k.id = v.kit_id WHERE v.removed_at IS NULL AND k.status <> 'retired' ${vehicleId ? 'AND v.id = ?' : ''} ORDER BY p.runs_out, p.id`,
		...(vehicleId ? [vehicleId] : [])
	)).map((p) => numbers(p, ['id', 'vehicle_id', 'warn_days']));
}
/** Days from one day to another, both YYYY-MM-DD. */
export const daysTo = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
/** Whether a paper has run out, runs out soon, or is fine, on a day. It counts through its last day. */
export const paperState = (p: Pick<Paper, 'runs_out' | 'warn_days'>, today: string): 'over' | 'soon' | 'fine' => {
	const n = daysTo(today, p.runs_out);
	return n < 0 ? 'over' : n <= Number(p.warn_days) ? 'soon' : 'fine';
};
/** How that is said. */
export function paperWords(p: Pick<Paper, 'runs_out'>, today: string): string {
	const n = daysTo(today, p.runs_out);
	return n < -1 ? `ran out ${-n} days ago` : n === -1 ? 'ran out yesterday' : n === 0 ? 'runs out today' : n === 1 ? 'runs out tomorrow' : `runs out in ${n} days`;
}
/** Whether its service is due by the distance on the dial. */
export const serviceDue = (v: Pick<Vehicle, 'distance' | 'service_at'>) => v.service_at !== null && v.distance !== null && v.distance >= v.service_at;

/** What a trip cost: the fixed part, and the distance driven when both readings are there. Null while it isn't back, and when nothing was said about what it costs. */
export function tripCost(v: Pick<Vehicle, 'rate_cents' | 'trip_cents'>, t: Pick<Trip, 'back_at' | 'distance_out' | 'distance_back'>): number | null {
	if (!t.back_at || (!v.rate_cents && !v.trip_cents)) return null;
	const far = t.distance_out !== null && t.distance_back !== null ? Math.max(0, t.distance_back - t.distance_out) : 0;
	return v.trip_cents + Math.round((far * v.rate_cents) / 100);
}
/** The program's words for distance and weight. */
export const units = (settings: Record<string, unknown>) =>
	(settings.units === 'metric' ? { one: 'kilometer', many: 'kilometers', short: 'km', weight: 'kg' } : { one: 'mile', many: 'miles', short: 'mi', weight: 'lb' });
export const far = (n: number) => n.toLocaleString('en-US');
