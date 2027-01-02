// Vehicles: a kit with wheels. Never in two places, its trips written by the scans, and told of before a paper runs out.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { coreFor } from '../../src/lib/server/plugin-core';
import { hookContext, pluginDb, recordParts, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { FigureContext, PageContext } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { vehicles } from '../../src/plugins/vehicles/index';
import { figures } from '../../src/plugins/vehicles/figures';
import { mostOfKind, timesOf, tripCost, vehicleOf } from '../../src/plugins/vehicles/store';
import { warn } from '../../src/plugins/vehicles/work';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam: number, jo: number, ada: number, now: Date, settings: Json;
const ZONE = 'America/New_York';
const base = () => ({ db: pluginDb(s), core: coreFor(sam, s), settings, now, zone: ZONE, staffId: sam, terms: {} });
const page = (at = '', form: Json = {}, role = 'admin') => {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, String(v));
	return { ...base(), url: new URL(at, 'http://x/p/vehicles/'), staffRole: role, form: f, rowsAtATime: 25 } as unknown as PageContext & { form: FormData };
};
const press = async (sub: string, action: string, form: Json) => (await vehicles.pages![sub].actions![action](page('', form))) as Json;
const load = async (sub: string, at = '', role = 'admin') => (await vehicles.pages![sub].load!(page(at, {}, role))) as Json;
const van = async (name = 'Sprinter', more: Json = {}) => {
	const r = await press('add', 'add', { name, ...more });
	if (!r.redirect) throw new Error(r.message);
	return (await vehicleOf(pluginDb(s), Number(/id=(\d+)/.exec(r.redirect)![1])))!;
};
const at = (d: string) => new Date(`${d}:00Z`), clock = (d: string) => { now = at(d); vi.setSystemTime(now); };
const book = async (kitModelId: number, from: string, to: string, qty = 1) => {
	const r = await createBooking({ borrowerId: ada, pickupAt: at(from), returnAt: at(to), lines: [{ target: { kitModelId }, qty }], staffId: sam }, s);
	if (!r.ok) throw new Error(JSON.stringify(r.problems));
	return r.id;
};
const trip = async () => (await get<Json>(sql`SELECT * FROM p_vehicles_trips ORDER BY id DESC LIMIT 1`, s))!;
const text = (r: Json) => JSON.stringify(r);

beforeEach(async () => {
	now = at('2026-06-10T14:00'); settings = {};
	vi.useFakeTimers({ toFake: ['Date'], now });
	s = await openStore(await freshWhere('cc-vehicles')); useStore(s); setPluginSource(() => PLUGINS);
	const iso = now.toISOString(),
		staff = async (name: string, role: string) =>
			Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES (${`${name}@example.net`}, 'x', ${name}, ${role}, ${iso})`, s)).lastInsertRowid);
	sam = await staff('Sam', 'admin'); jo = await staff('Jo', 'staff');
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.net', ${iso})`, s)).lastInsertRowid);
	await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', ${ZONE}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, s);
	await setEnabled('vehicles', true, sam, s);
});

describe('adding one', () => {
	it('makes a kit with the vehicle in it, booked by its own name, and its label waits to be printed', async () => {
		const v = await van('Sprinter', { plate: 'ABC 123', seats: 3, rate: '72.50' });
		expect(v).toMatchObject({ name: 'Sprinter', kind: 'Sprinter', plate: 'ABC 123', seats: 3, rate_cents: 7250, out: null });
		expect(
			await all(sql`SELECT m.name, c.name AS category FROM items i JOIN models m ON m.id = i.model_id JOIN categories c ON c.id = m.category_id WHERE i.kit_id = ${v.kit_id}`, s)
		).toEqual([{ name: 'Sprinter', category: 'Vehicles' }]);
		expect(await coreFor(sam, s).available({ kitModelId: v.kit_model_id, from: at('2026-06-12T14:00'), to: at('2026-06-13T14:00') } as never)).toBe(1);
		// One label to stick on it: the kit's, not the piece's too.
		expect((await coreFor(sam, s).labelQueue!()).map((l) => [l.kind, l.name])).toEqual([['kit', 'Sprinter']]);
	});
	it('takes a kit that is here already as it is, once', async () => {
		const m = await modelId('Tripod', 'Support', s); await addItems(m, 1, [], null, s);
		const k = await coreFor(sam, s).addKit!({ name: 'Grip truck' }); if (!k.ok) throw new Error();
		const v = await van('', { kit: k.id });
		expect(v).toMatchObject({ name: 'Grip truck', kit_id: k.id });
		expect(await press('add', 'add', { kit: k.id })).toMatchObject({ ok: false, errors: { kit: 'That kit is a vehicle already.' } });
		await press('vehicle', 'drop', { id: v.id });
		expect((await van('', { kit: k.id })).id).toBe(v.id);
	});
	it('refuses numbers that are no numbers, beside the box', async () => {
		expect(await press('add', 'add', { name: 'Van', seats: 'three' })).toMatchObject({ ok: false, errors: { seats: 'Write a whole number.' } });
		expect(await press('add', 'add', { name: 'Van', rate: 'a lot' })).toMatchObject({ ok: false, errors: { rate: expect.any(String) } });
		expect(await press('add', 'add', {})).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
	});
});

describe('trips', () => {
	it('begin with the scan out, end with the scan back, and cost what the dial says', async () => {
		const v = await van('Sprinter', { distance: 1000, rate: '50', trip: '10' }), b = await book(v.kit_model_id, '2026-06-10T14:00', '2026-06-11T14:00');
		expect(await press('trip', 'save', { booking: b, vehicle: v.id, driver_id: jo })).toMatchObject({ redirect: expect.stringContaining('saved=1') });
		expect(await trip()).toMatchObject({ driver_id: jo, out_at: null });
		await scanOut(b, v.code, sam, now, s);
		expect(await trip()).toMatchObject({ driver_id: jo, out_at: now.toISOString(), distance_out: 1000, back_at: null });
		// While it is out, what it will cost isn't known: said, and never a cost of nothing.
		expect((await coreFor(sam, s).bookingResults!([b]))[0]).toMatchObject({ costCents: 0, missing: expect.arrayContaining(['Driving Sprinter is counted once it is back']) });
		expect((await load('')).rows[0].where.text).toContain('Out with Ada Park');
		clock('2026-06-11T13:00');
		// Its own label is enough while nothing else is in it.
		expect((await scanIn(v.code, sam, { now }, s)).ok).toBe(true);
		expect(await trip()).toMatchObject({ back_at: now.toISOString(), cost_cents: 1000 });
		expect(
			await press('trip', 'save', { booking: b, vehicle: v.id, driver_id: jo, distance_out: 1000, distance_back: 900 })
		).toMatchObject({ ok: false, errors: { distance_back: expect.stringContaining('1,000') } });
		await press('trip', 'save', { booking: b, vehicle: v.id, driver_id: jo, distance_out: 1000, distance_back: 1120 });
		// 120 at 50.00 the hundred, and 10.00 for the trip.
		expect(await trip()).toMatchObject({ cost_cents: 7000 });
		expect((await vehicleOf(pluginDb(s), v.id))!.distance).toBe(1120);
		expect(await coreFor(sam, s).bookingCosts([b])).toEqual([{ plugin: 'vehicles', bookingId: b, label: 'Driving Sprinter', cents: 7000 }]);
		expect((await coreFor(sam, s).bookingResults!([b]))[0].costs).toMatchObject([{ plugin: 'vehicles', cents: 7000, stage: 'final', missing: false }]);
		clock('2026-06-12T13:00');
		const ctx = { ...base(), since: new Date('2026-06-01T00:00:00Z'), until: now, from: new Date('2026-06-01T00:00:00Z'), to: now } as unknown as FigureContext;
		const sum = async (key: string) => (await figures.find((f) => f.key === key)!.load!(ctx)).reduce((n, r) => n + r.value, 0);
		expect(await sum('trips')).toBe(1); expect(await sum('distance')).toBe(120); expect(await sum('trip_cost')).toBe(7000);
	});
	it('go to the van that really left when the plan named another of its kind', async () => {
		const a = await van('Van A', { kind: 'Cargo van' }), b = await van('Van B', { kind: 'Cargo van' }), id = await book(a.kit_model_id, '2026-06-10T14:00', '2026-06-11T14:00');
		await press('trip', 'save', { booking: id, vehicle: a.id, driver: 'Kim' });
		await scanOut(id, b.code, sam, now, s);
		expect(await all(sql`SELECT vehicle_id, driver FROM p_vehicles_trips`, s)).toEqual([{ vehicle_id: b.id, driver: 'Kim' }]);
	});
	it('that were only planned go with a cancelled booking', async () => {
		const v = await van(), b = await book(v.kit_model_id, '2026-06-12T14:00', '2026-06-13T14:00');
		await press('trip', 'save', { booking: b, vehicle: v.id, driver: 'Kim' });
		await cancelBooking(b, sam, s);
		expect(await trip().catch(() => null)).toBeFalsy();
	});
	it('cost nothing until it is back, and the fixed part when a reading is missing', () => {
		const v = { rate_cents: 5000, trip_cents: 1000 };
		expect(tripCost(v, { back_at: null, distance_out: 1, distance_back: 5 })).toBeNull();
		expect(tripCost(v, { back_at: 'x', distance_out: null, distance_back: 5 })).toBe(1000);
		expect(tripCost(v, { back_at: 'x', distance_out: 1, distance_back: 2 })).toBe(1050);
	});
});

describe('days off the road', () => {
	const block = (id: number, start: string, end: string, more: Json = {}) => press('vehicle', 'away', { id, start, end, ...more });
	it('can’t be booked, and are refused when a booking needs it then', async () => {
		const v = await van();
		expect(await block(v.id, '2026-06-20T08:00', '2026-06-22T08:00', { why: 'Paint' })).toMatchObject({ redirect: expect.any(String) });
		await expect(book(v.kit_model_id, '2026-06-21T14:00', '2026-06-23T14:00')).rejects.toThrow();
		const b = await book(v.kit_model_id, '2026-06-22T14:00', '2026-06-23T14:00');
		expect((await block(v.id, '2026-06-23T08:00', '2026-06-24T08:00')).errors.start).toContain(`#${b}`);
		expect(await all(sql`SELECT id FROM p_vehicles_away`, s)).toHaveLength(1);
	});
	it('of one van of two leave the other, and never promise the blocked one', async () => {
		const a = await van('Van A', { kind: 'Cargo van' }); await van('Van B', { kind: 'Cargo van' });
		await block(a.id, '2026-06-20T08:00', '2026-06-22T08:00');
		await book(a.kit_model_id, '2026-06-20T14:00', '2026-06-21T14:00');
		await expect(book(a.kit_model_id, '2026-06-20T15:00', '2026-06-21T14:00')).rejects.toThrow();
		expect(await mostOfKind(base(), a.kit_model_id, at('2026-06-25T00:00'), at('2026-06-26T00:00'), null)).toBeNull();
	});
	it('each week keep the time by the clock when it changes', () => {
		// Mondays 9 to 11 in New York, from before the clocks go back on November 1.
		const w = { start_at: '2026-10-26T13:00:00.000Z', end_at: '2026-10-26T15:00:00.000Z', weekly: 1 };
		expect(
			timesOf(w, at('2026-10-25T00:00'), at('2026-11-10T00:00'), ZONE).map((t) => t.start.toISOString())
		).toEqual(['2026-10-26T13:00:00.000Z', '2026-11-02T14:00:00.000Z', '2026-11-09T14:00:00.000Z']);
		expect(timesOf(w, at('2026-10-27T00:00'), at('2026-11-02T00:00'), ZONE)).toEqual([]);
	});
	it('stop a van at the door, and so does a paper that has run out when that is switched on', async () => {
		const v = await van(), hook = vehicles.hooks!.beforeCheckout!, b = await book(v.kit_model_id, '2026-06-10T14:00', '2026-06-12T14:00');
		const go = () => hook({ ...base() } as never, { bookingId: b, kitId: v.kit_id } as never) as Promise<Json>;
		expect((await go()).ok).toBe(true);
		await press('vehicle', 'paper', { id: v.id, kind: 'insurance', runs_out: '2026-06-09', warn_days: 30 });
		expect((await go()).ok).toBe(true);
		settings = { stop: true };
		expect(await go()).toMatchObject({ ok: false, reason: 'Sprinter: insurance ran out yesterday.' });
	});
});

describe('papers and service', () => {
	it('stand on the kit it is: its plate, the next paper to run out and the next service', async () => {
		const part = async (kit: number) => (await recordParts({ id: jo, role: 'staff', perms: ['vehicles.use'] } as never, { kind: 'kit', id: kit }, s)).find((p) => p.plugin === 'vehicles');
		const v = await van('Sprinter', { plate: 'ABC 123' });
		expect(text((await part(v.kit_id))!)).toMatch(/ABC 123.*None written down/);
		await press('vehicle', 'paper', { id: v.id, kind: 'insurance', runs_out: '2027-01-01', warn_days: 30 });
		await press('vehicle', 'paper', { id: v.id, kind: 'inspection', runs_out: '2026-06-20', warn_days: 14 });
		await run(sql`UPDATE p_vehicles_cars SET distance = 12500, service_at = 12000 WHERE id = ${v.id}`, s);
		const said = (await part(v.kit_id))!;
		expect(said.link!.href).toBe(`/admin/p/vehicles/vehicle?id=${v.id}`);
		expect(text(said)).toMatch(/Inspection: runs out in 10 days \(.*Jun 20.*Due since 12,000 mi/);
		expect(text(said)).not.toContain('Insurance');
		// An ordinary kit has none.
		const plain = Number((await run(sql`INSERT INTO kits (kit_model_id, name, code, created_at) VALUES (${v.kit_model_id}, 'A box', 'BOXBOX', ${now.toISOString()})`, s)).lastInsertRowid);
		expect(await part(plain)).toBeUndefined();
	});
	it('are told of once, by the bell and an event, until a new day is written', async () => {
		const v = await van('Sprinter', { distance: 9000, service_every: 5000, service_at: 12000 });
		await press('vehicle', 'paper', { id: v.id, kind: 'inspection', runs_out: '2026-06-30', warn_days: 14 });
		expect(await warn(base())).toBe(0);
		clock('2026-06-17T14:00');
		expect(await warn(base())).toBe(1); expect(await warn(base())).toBe(0);
		expect(await all(sql`SELECT action, entity_id FROM audit_log WHERE action = 'due_vehicles_due'`, s)).toEqual([{ action: 'due_vehicles_due', entity_id: v.id }]);
		expect(text(await load('vehicle', `?id=${v.id}`))).toContain('Inspection runs out in 13 days');
		const p = Number((await get<Json>(sql`SELECT id FROM p_vehicles_papers`, s))!.id);
		await press('vehicle', 'paper', { id: v.id, paper: p, kind: 'inspection', runs_out: '2027-06-30', warn_days: 14 });
		expect(await warn(base())).toBe(0);
		await press('vehicle', 'log', { id: v.id, kind: 'fuel', at: '2026-06-17', distance: 12500, cost: '80' });
		expect(await warn(base())).toBe(1);
		await press('vehicle', 'log', { id: v.id, kind: 'service', at: '2026-06-17', distance: 12500, cost: '300' });
		expect((await vehicleOf(pluginDb(s), v.id))!.service_at).toBe(17500);
		expect(await warn(base())).toBe(0);
	});
	it('are for administrators to remove, and a wrong day is refused', async () => {
		const v = await van();
		expect(await press('vehicle', 'paper', { id: v.id, kind: 'other', runs_out: '2026-07-01', warn_days: 3 })).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
		expect(await press('vehicle', 'log', { id: v.id, kind: 'fuel', at: '2026-07-01' })).toMatchObject({ ok: false, errors: { at: 'That day hasn’t come yet.' } });
		expect(vehicles.pages!.vehicle.adminActions).toEqual(expect.arrayContaining(['save', 'drop', 'unlog']));
	});
});

describe('loadouts and the rest of the program', () => {
	it('offers a package with a vehicle, and says so when Packages is off', async () => {
		const v = await van();
		expect(text(await load('vehicle', `?id=${v.id}`))).toContain('Install Packages');
		await setEnabled('packages', true, sam, s);
		const m = await modelId('Camera', 'Cameras', s); await addItems(m, 3, [], null, s);
		const id = Number((await run(sql`INSERT INTO p_packages_list (name, created_at) VALUES ('Three-camera live', ${now.toISOString()})`, s)).lastInsertRowid);
		await run(sql`INSERT INTO p_packages_parts (package_id, target, model_id, qty) VALUES (${id}, ${`m${m}`}, ${m}, 3)`, s);
		expect(await press('vehicle', 'offer', { id: v.id, package: id })).toMatchObject({ redirect: expect.any(String) });
		expect(text(await load('vehicle', `?id=${v.id}`))).toContain(`/bookings/new?k_${v.kit_model_id}=1&s_${id}=1`);
		const b = await book(v.kit_model_id, '2026-06-12T14:00', '2026-06-13T14:00');
		expect(text(await load('trip', `?booking=${b}`))).toContain('Add Three-camera live');
	});
	it('gives the trips of somebody who leaves to somebody else, and forgets a driver’s name with the person', async () => {
		const v = await van(), b = await book(v.kit_model_id, '2026-06-12T14:00', '2026-06-13T14:00'), ctx = await hookContext(s, {}, sam);
		await press('trip', 'save', { booking: b, vehicle: v.id, driver_id: jo, note: 'Ada’s brother drives back' });
		expect(await vehicles.hooks!.staffHolds!(ctx, { staffId: jo } as never)).toMatchObject([{ key: 'trips', count: 1 }]);
		await vehicles.hooks!.staffLeaves!(ctx, { staffId: jo, name: 'Jo', to: { id: sam, name: 'Sam' }, keys: ['trips'] } as never);
		expect(await trip()).toMatchObject({ driver_id: sam });
		await vehicles.hooks!.forgetPerson!(ctx, { borrowerId: ada } as never);
		expect(await trip()).toMatchObject({ note: '', driver: '' });
	});
	it('stops being a vehicle without losing its kit', async () => {
		const v = await van(); await press('vehicle', 'drop', { id: v.id });
		expect((await load('')).rows).toEqual([]);
		expect(await get(sql`SELECT status FROM kits WHERE id = ${v.kit_id}`, s)).toEqual({ status: 'in_service' });
	});
});
