// What people and scans do to a vehicle: add one, write a trip, log a service, keep it off the road, and what follows by
// itself (a trip opened by the scan out and closed by the scan in, a paper that is about to run out said once).
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { day, dayAt, lw, span, toDay, when } from '../kit.ts';
import { AWAY, awayIn, CAR, CARS_MOST, daysTo, EACH_MOST, far, FUEL, ID, LOADOUT, LOG, onBooking, PAPER, paperName, papers, PAPERS, paperState, paperWords, serviceDue, TRIP, tripCost, tripOf, units, vehicleOf, ofKit, type Paper, type Vehicle } from './store.ts';

export type Ctx = Pick<HookContext, 'db' | 'core' | 'now' | 'zone' | 'staffId' | 'settings' | 'terms'>;
export type Done<T = object> = ({ ok: true } & T) | { ok: false; message: string; field?: string };
const no = (message: string, field?: string) => ({ ok: false as const, message, ...(field ? { field } : {}) });
const GONE = no('That vehicle isn’t here any more.');

/** What is written about a vehicle itself. */
export interface Details {
	plate: string; seats: number | null; payload: number | null; inside: string; distance: number | null; rate_cents: number;
	trip_cents: number; service_every: number | null; service_at: number | null; notes: string
}
const COLUMNS: Array<keyof Details> = ['plate', 'seats', 'payload', 'inside', 'distance', 'rate_cents', 'trip_cents', 'service_every', 'service_at', 'notes'];

/**
 * Adds a vehicle: a new kit with the van itself in it, or a kit that is here already.
 * @param i.name What it is called, for a new one.
 * @param i.kind What is booked when any one of several will do ("Cargo van"); left out, this one is booked by its own name.
 * @param i.kitId A kit to make a vehicle of, in place of a new one.
 * @param d What is written about it.
 * @returns The vehicle's id.
 */
export async function addVehicle(ctx: Ctx, i: { name: string; kind: string; kitId: number | null }, d: Details): Promise<Done<{ id: number }>> {
	if (!i.kitId && !i.name) return no('Give the vehicle a name, like “Sprinter”.', 'name');
	return await ctx.core.transaction(async (): Promise<Done<{ id: number }>> => {
		if (Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${CAR} WHERE removed_at IS NULL`))!.n) >= CARS_MOST) return no(
			`${CARS_MOST} vehicles are here already, the most there can be.`, 'name'
		);
		let kitId = i.kitId;
		if (kitId) {
			const k = await ctx.db.get<{ status: string }>('SELECT status FROM kits WHERE id = ?', kitId);
			if (!k || k.status === 'retired') return no('Choose a kit from the list.', 'kit');
			const was = await ctx.db.get<{ id: number; removed_at: string | null }>(`SELECT id, removed_at FROM ${CAR} WHERE kit_id = ?`, kitId);
			if (was && !was.removed_at) return no('That kit is a vehicle already.', 'kit');
			if (was) await ctx.db.run(`UPDATE ${CAR} SET removed_at = NULL WHERE id = ?`, was.id);
		} else {
			const kind = i.kind || i.name, made = await ctx.core.addKit!({ name: i.name, kind });
			if (!made.ok) return no(made.message, 'name');
			kitId = made.id;
			// The van itself is a piece of gear in its kit: an empty kit can't go out, and damage is written on a piece.
			const model = Number((await ctx.db.get<{ id: number }>("SELECT id FROM models WHERE lower(name) = lower(?) AND tracking = 'serial'", kind))?.id ?? 0) || (await freshModel(ctx, kind));
			const items = await ctx.core.addItems({ modelId: model, count: 1 });
			if (!items.ok) throw new Error(items.message);
			const put = await ctx.core.putInKit!({ kitId, itemId: items.ids[0] });
			if (!put.ok) throw new Error(put.message);
			// One label on the van: its kit's. A second one, for the piece, would be the wrong one to scan.
			await ctx.core.dropLabels?.({ items: items.ids });
		}
		const there = await ctx.db.get<{ id: number }>(`SELECT id FROM ${CAR} WHERE kit_id = ?`, kitId);
		const id = there ? Number(there.id) : Number((await ctx.db.run(`INSERT INTO ${CAR} (kit_id, created_at) VALUES (?, ?)`, kitId, ctx.now.toISOString())).lastInsertRowid);
		await write(ctx.db, id, d);
		await ctx.core.audit('vehicle_added', 'vehicle', id, { kit: kitId });
		return { ok: true, id };
	});
}
/** A model for the van itself. Its name may be taken by a counted model: then it says what it is. */
async function freshModel(ctx: Ctx, name: string): Promise<number> {
	for (const n of [name, `${name} (vehicle)`]) {
		const m = await ctx.core.addModel!({ name: n, category: 'Vehicles', tracking: 'serial' });
		if (m.ok) return m.id;
	}
	throw new Error('No model could be made for the vehicle.');
}
const write = async (db: PluginDb, id: number, d: Details) => { await db.run(`UPDATE ${CAR} SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...COLUMNS.map((c) => d[c]), id); };
/** Changes what is written about a vehicle. A new distance for its next service is said again when it comes. */
export async function changeVehicle(ctx: Ctx, id: number, d: Details): Promise<Done> {
	const v = await vehicleOf(ctx.db, id);
	if (!v || v.removed_at) return GONE;
	await write(ctx.db, id, d);
	if (d.service_at !== v.service_at) await ctx.db.run(`UPDATE ${CAR} SET service_told = NULL WHERE id = ?`, id);
	await ctx.core.audit('vehicle_changed', 'vehicle', id, {});
	return { ok: true };
}
/** Stops keeping a kit as a vehicle. The kit, its gear and its bookings stay; its trips and log stay for the reports. */
export async function dropVehicle(ctx: Ctx, id: number): Promise<Done> {
	const v = await vehicleOf(ctx.db, id);
	if (!v || v.removed_at) return GONE;
	await ctx.db.run(`UPDATE ${CAR} SET removed_at = ? WHERE id = ?`, ctx.now.toISOString(), id);
	await ctx.db.run(`DELETE FROM ${TRIP} WHERE vehicle_id = ? AND out_at IS NULL`, id);
	await ctx.core.audit('vehicle_removed', 'vehicle', id, {});
	return { ok: true };
}

/**
 * Writes a paper with the day it runs out, or renews one.
 * @param paperId The one to change, or null for a new one.
 * @returns The paper's id. A new day is warned about again.
 */
export async function savePaper(ctx: Ctx, vehicleId: number, paperId: number | null, i: { kind: string; name: string; runs_out: string; warn_days: number }): Promise<Done<{ id: number }>> {
	const v = await vehicleOf(ctx.db, vehicleId);
	if (!v || v.removed_at) return GONE;
	if (!Object.hasOwn(PAPERS, i.kind)) return no('Choose what it is.', 'kind');
	if (i.kind === 'other' && !i.name) return no('Say what it is, like “Lift gate certificate”.', 'name');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(i.runs_out) || Number.isNaN(Date.parse(`${i.runs_out}T00:00:00Z`))) return no('Enter the last day it is good for.', 'runs_out');
	if (Math.abs(daysTo(toDay(ctx.now, ctx.zone), i.runs_out)) > 36_600) return no('Check the year.', 'runs_out');
	const have = (await papers(ctx.db, vehicleId));
	if (paperId && !have.some((p) => p.id === paperId)) return no('That paper isn’t here any more.');
	if (!paperId && have.length >= EACH_MOST) return no(`One vehicle can have ${EACH_MOST} papers.`);
	const id = paperId
		?? Number((await ctx.db.run(`INSERT INTO ${PAPER} (vehicle_id, kind, name, runs_out, warn_days) VALUES (?, ?, ?, ?, ?)`, vehicleId, i.kind, i.name, i.runs_out, i.warn_days)).lastInsertRowid);
	if (paperId) await ctx.db.run(
		`UPDATE ${PAPER} SET kind = ?, name = ?, told = CASE WHEN runs_out = ? THEN told ELSE NULL END, runs_out = ?, warn_days = ? WHERE id = ?`,
		i.kind, i.name, i.runs_out, i.runs_out, i.warn_days, id
	);
	await ctx.core.audit('vehicle_paper', 'vehicle', vehicleId, { paper: id, runs_out: i.runs_out });
	return { ok: true, id };
}
/** Takes a paper off its vehicle. */
export async function dropPaper(ctx: Ctx, id: number): Promise<Done<{ vehicleId: number }>> {
	const p = await ctx.db.get<Paper>(`SELECT * FROM ${PAPER} WHERE id = ?`, id);
	if (!p) return no('That paper isn’t here any more.');
	await ctx.db.run(`DELETE FROM ${PAPER} WHERE id = ?`, id);
	await ctx.core.audit('vehicle_paper_removed', 'vehicle', Number(p.vehicle_id), { paper: id });
	return { ok: true, vehicleId: Number(p.vehicle_id) };
}

/** Moves the dial on, never back: an old reading written late changes nothing. */
const dial = async (db: PluginDb, id: number, n: number | null) => { if (n !== null) await db.run(`UPDATE ${CAR} SET distance = ? WHERE id = ? AND (distance IS NULL OR distance < ?)`, n, id, n); };
/**
 * Writes a service, a fill-up or another cost in a vehicle's log. A service at a known distance sets when the next is due.
 * @returns The line's id.
 */
export async function addLog(ctx: Ctx, vehicleId: number, i: { kind: string; at: string; distance: number | null; cents: number; note: string }): Promise<Done<{ id: number }>> {
	const v = await vehicleOf(ctx.db, vehicleId);
	if (!v || v.removed_at) return GONE;
	if (!['service', 'fuel', 'other'].includes(i.kind)) return no('Choose what it was.', 'kind');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(i.at)) return no('Enter the day.', 'at');
	if (i.at > toDay(ctx.now, ctx.zone)) return no('That day hasn’t come yet.', 'at');
	const [y, m, d] = i.at.split('-').map(Number), at = dayAt(new Date(Date.UTC(y, m - 1, d, 12)), 0, 12, 0, 'UTC').toISOString();
	return await ctx.core.transaction(async (): Promise<Done<{ id: number }>> => {
		const id = Number((await ctx.db.run(
			`INSERT INTO ${LOG} (vehicle_id, kind, at, distance, cents, note, by_staff) VALUES (?, ?, ?, ?, ?, ?, ?)`, vehicleId, i.kind, at,
			i.distance, i.cents, i.note, ctx.staffId
		)).lastInsertRowid);
		await dial(ctx.db, vehicleId, i.distance);
		if (i.kind === 'service' && v.service_every && i.distance !== null) await ctx.db.run(`UPDATE ${CAR} SET service_at = ?, service_told = NULL WHERE id = ?`, i.distance + v.service_every, vehicleId);
		await ctx.core.audit('vehicle_logged', 'vehicle', vehicleId, { line: id, kind: i.kind });
		return { ok: true, id };
	});
}
export async function dropLog(ctx: Ctx, id: number): Promise<Done<{ vehicleId: number }>> {
	const l = await ctx.db.get<{ vehicle_id: number }>(`SELECT vehicle_id FROM ${LOG} WHERE id = ?`, id);
	if (!l) return no('That line isn’t here any more.');
	await ctx.db.run(`DELETE FROM ${LOG} WHERE id = ?`, id);
	await ctx.core.audit('vehicle_log_removed', 'vehicle', Number(l.vehicle_id), { line: id });
	return { ok: true, vehicleId: Number(l.vehicle_id) };
}

/**
 * Keeps a vehicle off the road for a time, once or each week. Refused when a booking needs it then: the booking is moved
 * first, so nobody learns at the counter that their van isn't there.
 * @returns The blocked time's id.
 */
export async function blockVehicle(ctx: Ctx, vehicleId: number, i: { start: Date | null; end: Date | null; weekly: boolean; why: string }): Promise<Done<{ id: number }>> {
	if (!i.start) return no('Enter from when.', 'start');
	if (!i.end) return no('Enter until when.', 'end');
	const start = i.start, end = i.end;
	if (end <= start) return no('The end must be after the start.', 'end');
	if (i.weekly && end.getTime() - start.getTime() > 6 * 86_400_000) return no('A time that comes back each week can last six days at most.', 'end');
	if (!i.weekly && end <= ctx.now) return no('That time is over already.', 'end');
	return await ctx.core.transaction(async (): Promise<Done<{ id: number }>> => {
		const v = await vehicleOf(ctx.db, vehicleId);
		if (!v || v.removed_at) return GONE;
		if (Number((await ctx.db.get<{ n: number }>(
			`SELECT count(*) AS n FROM ${AWAY} WHERE vehicle_id = ? AND (weekly = 1 OR end_at > ?)`, vehicleId, ctx.now.toISOString()
		))!.n) >= EACH_MOST) return no(`One vehicle can have ${EACH_MOST} blocked times.`);
		const id = Number((await ctx.db.run(
			`INSERT INTO ${AWAY} (vehicle_id, start_at, end_at, weekly, why, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, vehicleId,
			start.toISOString(), end.toISOString(), i.weekly ? 1 : 0, i.why, ctx.staffId, ctx.now.toISOString()
		)).lastInsertRowid);
		// Written first, so the core counts with it; a booking that no longer fits takes it out again.
		const clash = v.status === 'in_service' ? await clashOf(ctx, v, id, start, i.weekly) : null;
		if (clash) { await ctx.db.run(`DELETE FROM ${AWAY} WHERE id = ?`, id); return no(clash, 'start'); }
		await ctx.core.audit('vehicle_blocked', 'vehicle', vehicleId, { from: start.toISOString(), until: end.toISOString(), weekly: i.weekly });
		return { ok: true, id };
	});
}
/** The first booking that a new blocked time leaves without a vehicle, in words, or null. */
async function clashOf(ctx: Ctx, v: Vehicle, awayId: number, start: Date, weekly: boolean): Promise<string | null> {
	const live = await ctx.db.all<{ id: number; borrower: string; pickup_at: string; return_at: string; status: string; qty: number }>(
		`SELECT b.id, w.name AS borrower, b.pickup_at, b.return_at, b.status, l.qty FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN borrowers w ON w.id = b.borrower_id WHERE l.kit_model_id = ? AND l.qty > 0 AND b.status IN ('reserved', 'out') AND (b.return_at > ? OR b.status = 'out') ORDER BY b.pickup_at, b.id LIMIT 500`,
		v.kit_model_id, (start < ctx.now ? ctx.now : start).toISOString()
	);
	void weekly;
	const all = Number((await ctx.db.get<{ n: number }>(
		`SELECT count(*) AS n FROM kits k WHERE k.kit_model_id = ? AND k.status = 'in_service' AND EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id)`,
		v.kit_model_id
	))!.n);
	const cars = (await ctx.db.all<{ id: number }>(
		`SELECT v.id FROM ${CAR} v JOIN kits k ON k.id = v.kit_id WHERE k.kit_model_id = ? AND k.status = 'in_service' AND v.removed_at IS NULL`,
		v.kit_model_id
	)).map((r) => Number(r.id));
	for (const b of live) {
		const from = new Date(b.pickup_at), to = b.status === 'out' && new Date(b.return_at) < ctx.now ? ctx.now : new Date(b.return_at), away = await awayIn(ctx, cars, from, to);
		if (!away.some((a) => a.id === awayId)) continue;
		// This very van is out on it, or too few are left for everyone booked at that time.
		const held = live.filter((o) => new Date(o.pickup_at) < to && (new Date(o.return_at) > from || o.status === 'out')).reduce((n, o) => n + Number(o.qty), 0);
		if ((v.out !== null && v.out === Number(b.id))
			|| all - new Set(away.map((a) => a.vehicleId)).size < held) return `${v.name} is needed then: ${lw(ctx.terms?.booking, 'booking')} #${b.id} for ${b.borrower}, ${span(b.pickup_at, b.return_at, ctx.zone)}. Move that first. If it broke down, mark its kit as in maintenance instead.`;
	}
	return null;
}
export async function unblock(ctx: Ctx, id: number): Promise<Done<{ vehicleId: number }>> {
	const a = await ctx.db.get<{ vehicle_id: number }>(`SELECT vehicle_id FROM ${AWAY} WHERE id = ?`, id);
	if (!a) return no('That blocked time isn’t here any more.');
	await ctx.db.run(`DELETE FROM ${AWAY} WHERE id = ?`, id);
	await ctx.core.audit('vehicle_unblocked', 'vehicle', Number(a.vehicle_id), {});
	return { ok: true, vehicleId: Number(a.vehicle_id) };
}

// ---------- loadouts ----------

/** A package, as Packages tells of it. */
export interface Loadout { id: number; name: string; words: string; parts: Array<{ name: string; qty: number }> }
/** Every package that can be booked, or null while Packages is off. */
export const allLoadouts = (core: Ctx['core']) => core.use<Loadout[]>('packages', 'all', {});
/** The packages offered for a vehicle, by name. */
export async function loadoutsOf(ctx: Pick<Ctx, 'db' | 'core'>, vehicleId: number): Promise<Loadout[]> {
	const mine = new Set((await ctx.db.all<{ package_id: number }>(`SELECT package_id FROM ${LOADOUT} WHERE vehicle_id = ?`, vehicleId)).map((r) => Number(r.package_id)));
	return mine.size ? ((await allLoadouts(ctx.core)) ?? []).filter((p) => mine.has(p.id)) : [];
}
/** Offers a package for a vehicle, or stops offering it. */
export async function offerLoadout(ctx: Ctx, vehicleId: number, packageId: number, on: boolean): Promise<Done> {
	const v = await vehicleOf(ctx.db, vehicleId);
	if (!v || v.removed_at) return GONE;
	if (on) {
		if (!((await allLoadouts(ctx.core)) ?? []).some((p) => p.id === packageId)) return no('Choose a package from the list.', 'package');
		await ctx.db.run(`INSERT INTO ${LOADOUT} (vehicle_id, package_id) VALUES (?, ?) ON CONFLICT (vehicle_id, package_id) DO NOTHING`, vehicleId, packageId);
	} else await ctx.db.run(`DELETE FROM ${LOADOUT} WHERE vehicle_id = ? AND package_id = ?`, vehicleId, packageId);
	await ctx.core.audit('vehicle_loadout', 'vehicle', vehicleId, { package: packageId, offered: on });
	return { ok: true };
}

// ---------- trips ----------

/** What a person writes on a trip. What is left out (`undefined`) stays. */
export interface TripInput { driver_id?: number | null; driver?: string; distance_out?: number | null; distance_back?: number | null; fuel_out?: string; fuel_back?: string; note?: string }
/**
 * Writes who drives and what the dial and the tank say, before, during or after a trip.
 * @returns The trip's id.
 */
export async function saveTrip(ctx: Ctx, vehicleId: number, bookingId: number, i: TripInput): Promise<Done<{ id: number }>> {
	const v = await vehicleOf(ctx.db, vehicleId), b = await ctx.core.booking(bookingId);
	if (!v) return GONE;
	if (!b) return no(`That ${lw(ctx.terms?.booking, 'booking')} isn’t here any more.`);
	const had = await tripOf(ctx.db, vehicleId, bookingId);
	if (!had && (b.status === 'cancelled'
		|| !(await onBooking(ctx.db, bookingId)).some((x) => x.id === vehicleId))) return no(`${v.name} isn’t on that ${lw(ctx.terms?.booking, 'booking')}.`, 'vehicle');
	if (i.driver_id && !(await ctx.core.staff()).some((s) => s.id === i.driver_id)) return no('Choose who drives from the list.', 'driver_id');
	for (const k of ['fuel_out', 'fuel_back'] as const) if (i[k] && !Object.hasOwn(FUEL, i[k]!)) return no('Choose how full it is.', k);
	const now = {
		...{ driver_id: null, driver: '', distance_out: null, distance_back: null, fuel_out: '', fuel_back: '', note: '', back_at: null as string | null },
		...had, ...Object.fromEntries(Object.entries(i).filter(([, x]) => x !== undefined))
	};
	if (now.distance_out !== null && now.distance_back !== null && now.distance_back < now.distance_out) return no(
		`It can’t come back with less on the dial than the ${far(now.distance_out)} it left with.`, 'distance_back'
	);
	return await ctx.core.transaction(async (): Promise<Done<{ id: number }>> => {
		// One trip a kind and booking until it is scanned out: choosing another van moves the plan to it.
		if (!had) await ctx.db.run(
			`DELETE FROM ${TRIP} WHERE booking_id = ? AND out_at IS NULL AND vehicle_id IN (SELECT o.id FROM ${CAR} o JOIN kits k ON k.id = o.kit_id WHERE k.kit_model_id = ?)`,
			bookingId, v.kit_model_id
		);
		await ctx.db.run(`INSERT INTO ${TRIP} (vehicle_id, booking_id, driver_id, driver, distance_out, distance_back, fuel_out, fuel_back, note, cost_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (vehicle_id, booking_id) DO UPDATE SET driver_id = excluded.driver_id, driver = excluded.driver, distance_out = excluded.distance_out, distance_back = excluded.distance_back, fuel_out = excluded.fuel_out, fuel_back = excluded.fuel_back, note = excluded.note, cost_cents = excluded.cost_cents`,
			vehicleId, bookingId, now.driver_id, now.driver_id ? '' : now.driver, now.distance_out, now.distance_back, now.fuel_out, now.fuel_back, now.note, tripCost(v, now));
		await dial(ctx.db, vehicleId, now.distance_back ?? now.distance_out);
		const id = Number((await ctx.db.get<{ id: number }>(`SELECT id FROM ${TRIP} WHERE vehicle_id = ? AND booking_id = ?`, vehicleId, bookingId))!.id);
		await ctx.core.audit('vehicle_trip', 'vehicle_trip', id, { vehicle: vehicleId, booking: bookingId });
		return { ok: true, id };
	});
}
/** A vehicle's kit went out by a scan: its trip begins. Asked once for each piece in it, and done once. */
export async function wentOut(ctx: Ctx, kitId: number | null, bookingId: number): Promise<void> {
	const v = await ofKit(ctx.db, kitId);
	if (!v) return;
	const at = ctx.now.toISOString();
	await ctx.core.transaction(async () => {
		const had = await tripOf(ctx.db, v.id, bookingId);
		if (had?.out_at && !had.back_at) return;
		// The plan named another van of the same kind: whoever drives and what was written goes with the one that left.
		if (!had) await ctx.db.run(
			`UPDATE ${TRIP} SET vehicle_id = ? WHERE id = (SELECT min(t.id) FROM ${TRIP} t JOIN ${CAR} o ON o.id = t.vehicle_id JOIN kits k ON k.id = o.kit_id WHERE t.booking_id = ? AND t.out_at IS NULL AND k.kit_model_id = ?)`,
			v.id, bookingId, v.kit_model_id
		);
		await ctx.db.run(
			`INSERT INTO ${TRIP} (vehicle_id, booking_id, out_at, distance_out) VALUES (?, ?, ?, ?) ON CONFLICT (vehicle_id, booking_id) DO UPDATE SET out_at = coalesce(${TRIP}.out_at, excluded.out_at), distance_out = coalesce(${TRIP}.distance_out, excluded.distance_out), back_at = NULL, cost_cents = NULL`,
			v.id, bookingId, at, v.distance
		);
		await ctx.core.audit('vehicle_out', 'vehicle_trip', (await tripOf(ctx.db, v.id, bookingId))!.id, { vehicle: v.id, booking: bookingId });
	});
}
/** A piece came back: when it was the last of a vehicle's kit, the trip is over. */
export async function cameBack(ctx: Ctx, assignmentId: number, bookingId: number): Promise<void> {
	if (!assignmentId) return;
	const a = await ctx.db.get<{ kit_id: number | null }>('SELECT kit_id FROM assignments WHERE id = ?', assignmentId), v = await ofKit(ctx.db, a?.kit_id ? Number(a.kit_id) : null);
	if (!v || (await ctx.db.get('SELECT 1 AS x FROM assignments WHERE kit_id = ? AND booking_id = ? AND in_at IS NULL LIMIT 1', v.kit_id, bookingId))) return;
	await ctx.core.transaction(async () => {
		const t = await tripOf(ctx.db, v.id, bookingId);
		if (!t?.out_at) return;
		const back_at = ctx.now.toISOString();
		await ctx.db.run(`UPDATE ${TRIP} SET back_at = ?, cost_cents = ? WHERE id = ?`, back_at, tripCost(v, { ...t, back_at }), t.id);
		if (!t.back_at) await ctx.core.audit('vehicle_back', 'vehicle_trip', t.id, { vehicle: v.id, booking: bookingId });
	});
}

// ---------- what warns by itself ----------

/** Why a vehicle can't go out until a time, in words, or null. */
export async function whyNot(ctx: Ctx, v: Vehicle, until: Date): Promise<string | null> {
	const a = (await awayIn(ctx, [v.id], ctx.now, until))[0];
	if (a) return `${v.name} is kept off the road ${span(a.start, a.end, ctx.zone)}${a.why ? ` (${a.why})` : ''}, before this is due back.`;
	if (ctx.settings.stop !== true) return null;
	const today = toDay(ctx.now, ctx.zone), p = (await papers(ctx.db, v.id)).find((x) => paperState(x, today) === 'over');
	return p ? `${v.name}: ${paperName(p).toLowerCase()} ${paperWords(p, today)}.` : null;
}
/** What to say about a vehicle somebody just scanned out. */
export async function saidAtScan(ctx: Ctx, v: Vehicle): Promise<string[]> {
	const today = toDay(ctx.now, ctx.zone), u = units(ctx.settings);
	return [
		...(await papers(ctx.db, v.id)).filter((p) => paperState(p, today) === 'over').map((p) => `${v.name}: ${paperName(p).toLowerCase()} ${paperWords(p, today)}.`),
		...(serviceDue(v) ? [`${v.name} is due for service: it was to have one at ${far(v.service_at!)} ${u.many}.`] : [])
	];
}
/** Says each paper that is about to run out, and each service that is due, once: an event, an email when it is on, and the bell. */
export async function warn(ctx: Ctx): Promise<number> {
	const today = toDay(ctx.now, ctx.zone), to = String(ctx.settings.tell ?? '').split(/[,;\s]+/).filter(Boolean), u = units(ctx.settings);
	let said = 0;
	const say = async (vehicleId: number, name: string, once: string, what: string, words: string, data: Record<string, string | number>) => {
		const r = await ctx.core.autoEmail(`${ID}.due`, { to, once, kind: 'vehicle_due', about: { entity: 'vehicle', id: vehicleId }, data, values: { vehicle: name, what, when: words } });
		if (r.did === 'refused' || r.did === 'unknown') return false;
		await ctx.core.notify?.({ role: 'admin', title: `${name}: ${what.toLowerCase()} ${words}`.slice(0, 140), href: `/p/${ID}/vehicle?id=${vehicleId}`, kind: `${ID}.due` });
		said++;
		return true;
	};
	for (const p of await papers(ctx.db)) {
		if (p.told === p.runs_out || paperState(p, today) === 'fine') continue;
		if (await say(
			p.vehicle_id, p.vehicle, `paper:${p.id}:${p.runs_out}`, paperName(p),
			`${paperWords(p, today)} (${day(`${p.runs_out}T12:00:00Z`, 'UTC')})`, { paper: p.kind, runs_out: p.runs_out }
		)) await ctx.db.run(`UPDATE ${PAPER} SET told = ? WHERE id = ?`, p.runs_out, p.id);
	}
	for (const v of await ctx.db.all<{ id: number; name: string; service_at: number; distance: number }>(
		`SELECT v.id, k.name, v.service_at, v.distance FROM ${CAR} v JOIN kits k ON k.id = v.kit_id WHERE v.removed_at IS NULL AND k.status <> 'retired' AND v.service_at IS NOT NULL AND v.distance >= v.service_at AND (v.service_told IS NULL OR v.service_told <> v.service_at)`
	))
		if (await say(
			Number(v.id), v.name, `service:${v.id}:${v.service_at}`, 'Service',
			`is due: ${far(Number(v.distance))} ${u.many}, and it was to have one at ${far(Number(v.service_at))}`,
			{ paper: 'service', distance: Number(v.distance) }
		)) await ctx.db.run(`UPDATE ${CAR} SET service_told = service_at WHERE id = ?`, v.id);
	return said;
}
/** Where a vehicle is, in a few words. */
export async function whereIs(ctx: Ctx, v: Vehicle): Promise<{ text: string; href?: string; tone: 'ok' | 'info' | 'warn' }> {
	if (v.out) {
		const b = await ctx.core.booking(v.out), late = !!b && new Date(b.return_at) < ctx.now;
		return { text: b ? `Out with ${b.borrower}, ${late ? 'due back' : 'until'} ${when(b.return_at, ctx.zone)}` : 'Out', href: `/bookings/${v.out}`, tone: late ? 'warn' : 'info' };
	}
	if (v.status !== 'in_service') return { text: v.status === 'maintenance' ? 'In maintenance' : v.status === 'lost' ? 'Missing' : 'Retired', tone: 'warn' };
	const a = (await awayIn(ctx, [v.id], ctx.now, new Date(ctx.now.getTime() + 1000)))[0];
	return a ? { text: `Off the road until ${when(a.end, ctx.zone)}${a.why ? `: ${a.why}` : ''}`, tone: 'warn' } : { text: 'Here', tone: 'ok' };
}
