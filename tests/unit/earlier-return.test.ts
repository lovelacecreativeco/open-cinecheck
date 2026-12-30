// A return recorded at its real earlier time (src/lib/earlier.ts), a whole kit checked in with a reason, gear that goes
// out again today, and an ID card held under the gear scanner.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitModelId, modelId } from '../../src/lib/server/catalog';
import { createBooking, countBack, countOut, ID_CARD, kitBack, markBackByHand, notBack, scanIn, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { recentScans, scanStation } from '../../src/lib/server/scan';
import { EARLIER_HOURS, readEarlier, type Earlier } from '../../src/lib/earlier';
import { earlierFrom } from '../../src/lib/server/earlier';
import { setStudentId } from '../../src/lib/server/student-ids';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { activeHold, holds, strikePoints, sweep } from '../../src/plugins/holds/index';
import { setZone, toLocalInput } from '../../src/lib/format';
import { freshWhere } from '../fresh-db';

let s: Store;
let desk = 0;
const H = 3600_000;
const now = new Date();
const at = (h: number) => new Date(now.getTime() + h * H);
const back = (h: number): Earlier => ({ at: at(h), why: 'app_down' });
beforeAll(() => { process.env.SECRET_KEY = 'a-test-key-of-thirty-two-letters'; });
beforeEach(async () => {
	s = await openStore(await freshWhere('earlier'));
	setPluginSource(() => [holds]);
	desk = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'admin', ${now.toISOString()})`, s)).lastInsertRowid);
});
const person = async (name: string) => Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${now.toISOString()})`, s)).lastInsertRowid);
const codeOf = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
const status = async (id: number) => (await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${id}`, s))!.status;
/** One camera out on a booking that was due back at `due` hours from now. */
async function outOne(due: number, outAt = -30) {
	const m = await modelId('Field camera', 'Cameras', s);
	const [item] = await addItems(m, 1, [], null, s);
	const who = await person('Ada Park');
	const b = await createBooking({ borrowerId: who, pickupAt: at(1), returnAt: at(30), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
	if (!b.ok) throw new Error('not booked');
	await run(sql`UPDATE bookings SET pickup_at = ${at(outAt).toISOString()} WHERE id = ${b.id}`, s);
	expect((await scanOut(b.id, await codeOf(item), desk, at(outAt), s)).ok).toBe(true);
	await run(sql`UPDATE bookings SET return_at = ${at(due).toISOString()} WHERE id = ${b.id}`, s);
	return { m, item, who, id: b.id, code: await codeOf(item) };
}

describe('the time and reason as given', () => {
	it('takes a time up to 48 hours back with a reason from the list, and nothing else', () => {
		expect(readEarlier(at(-2), 'app_down', now)).toEqual({ ok: true, earlier: back(-2) });
		expect(readEarlier(at(-EARLIER_HOURS), 'drop_off', now).ok).toBe(true);
		expect(readEarlier(new Date(now.getTime() - EARLIER_HOURS * H - 1), 'drop_off', now).ok).toBe(false);
		expect(readEarlier(new Date(now.getTime() + 1), 'app_down', now).ok).toBe(false);
		expect(readEarlier(null, 'app_down', now).ok).toBe(false);
		expect(readEarlier(at(-2), 'because', now).ok).toBe(false);
	});
	it('is read from the address only for someone who holds the permission', () => {
		setZone('America/Los_Angeles');
		const url = new URL(`http://x/scan?came=${toLocalInput(at(-3))}&why=busy`);
		const staff = (perms: string[]) => ({ id: 1, name: '', email: '', role: 'staff', roleName: '', all: false, perms }) as unknown as App.Locals['staff'];
		expect(earlierFrom(url, staff(['checkin']), now)).toMatchObject({ ok: false });
		expect(earlierFrom(url, staff(['checkin', 'backdate']), now)).toMatchObject({ ok: true, earlier: { why: 'busy' } });
		expect(earlierFrom(new URL('http://x/scan'), staff(['checkin']), now)).toEqual({ ok: true });
	});
});

describe('a return recorded at its real time', () => {
	it('is not late, keeps when it was typed in, and can be undone by who scanned it', async () => {
		const b = await outOne(-10);
		const r = await scanIn(b.code, desk, { now, earlier: back(-12) }, s);
		expect(r).toMatchObject({ ok: true });
		expect(r.message).not.toContain('Late');
		const a = (await get<{ id: number; in_at: string; in_recorded_at: string; in_note: string }>(sql`SELECT id, in_at, in_recorded_at, in_note FROM assignments`, s))!;
		expect(a.in_at).toBe(at(-12).toISOString());
		expect(a.in_recorded_at).toBe(now.toISOString());
		expect(a.in_note).toBe('The app was down');
		expect(await status(b.id)).toBe('returned');
		expect((await recentScans(desk, now, s)).map((x) => x.id)).toEqual([a.id]);
		const log = JSON.parse((await get<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'scan_in'`, s))!.data);
		expect(log).toMatchObject({ came_back: at(-12).toISOString(), why: 'app_down' });
		expect(await verifyLedger(s)).toEqual([]);
	});
	it('undoes: the piece is out again with nothing left of the earlier time', async () => {
		const b = await outOne(20);
		await scanIn(b.code, desk, { now, earlier: back(-20) }, s);
		const a = (await get<{ id: number }>(sql`SELECT id FROM assignments`, s))!;
		expect((await notBack(a.id, desk, now, s)).ok).toBe(true);
		expect(await get(sql`SELECT in_at, in_recorded_at, in_note FROM assignments`, s)).toEqual({ in_at: null, in_recorded_at: null, in_note: '' });
	});
	it('is refused before the piece went out, and nothing changes', async () => {
		const b = await outOne(5, -4);
		for (const r of [await scanIn(b.code, desk, { now, earlier: back(-6) }, s), await markBackByHand(1, 'torn label', desk, s, b.id, back(-6))]) {
			expect(r.ok).toBe(false);
			expect(r.message).toContain('went out');
		}
		expect(await status(b.id)).toBe('out');
	});
	it('counted pieces keep the time they came back, and when it was typed in', async () => {
		const m = await modelId('Sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 10 WHERE id = ${m}`, s);
		const who = await person('Bo Lee');
		const b = await createBooking({ borrowerId: who, pickupAt: now, returnAt: at(5), lines: [{ target: { modelId: m }, qty: 4 }], staffId: null }, s);
		if (!b.ok) throw new Error('not booked');
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines`, s))!.id;
		expect(await countOut(b.id, line, 4, null, desk, at(0), s)).toMatchObject({ ok: true });
		await run(sql`UPDATE bulk_moves SET at = ${at(-20).toISOString()}`, s);
		expect((await countBack(b.id, line, null, { back: 4, missing: 0, damaged: 0, earlier: back(-30) }, desk, now, s)).ok).toBe(false);
		expect((await countBack(b.id, line, null, { back: 4, missing: 0, damaged: 0, earlier: back(-3) }, desk, now, s)).ok).toBe(true);
		expect(await get(sql`SELECT at, recorded_at, note FROM bulk_moves WHERE kind = 'back'`, s)).toEqual({ at: at(-3).toISOString(), recorded_at: now.toISOString(), note: 'The app was down' });
		expect(await verifyLedger(s)).toEqual([]);
	});
	it('takes back the late strike, and the hold those points placed, but never one a person placed', async () => {
		await setEnabled('holds', true, null, s);
		const b = await outOne(-10);
		const ctx = { db: pluginDb(s), core: coreFor(null, s), settings: { no_show_hours: 2, no_show_weight: 1, late_minutes: 60, late_weight: 3, strikes_to_hold: 3, hold_days: 30 }, now, zone: 'UTC' };
		expect((await sweep(ctx)).late).toBe(1);
		expect(await activeHold(pluginDb(s), b.who, now)).toMatchObject({ auto: 1 });
		await scanIn(b.code, desk, { now, earlier: back(-12) }, s);
		expect(await sweep(ctx)).toEqual({ released: 0, late: 0 });
		expect(await strikePoints(pluginDb(s), b.who)).toBe(0);
		expect(await activeHold(pluginDb(s), b.who, now)).toBeFalsy();
		await run(sql`UPDATE p_holds_strikes SET removed_at = NULL`, s);
		await run(sql`INSERT INTO p_holds_holds (borrower_id, note, auto, created_at) VALUES (${b.who}, 'By hand', 0, ${now.toISOString()})`, s);
		await sweep(ctx);
		expect(await strikePoints(pluginDb(s), b.who)).toBe(0);
		expect(await activeHold(pluginDb(s), b.who, now)).toMatchObject({ auto: 0 });
	});
	it('a return that was late even at its real time keeps its strike', async () => {
		await setEnabled('holds', true, null, s);
		const b = await outOne(-10);
		const ctx = { db: pluginDb(s), core: coreFor(null, s), settings: { no_show_hours: 2, no_show_weight: 1, late_minutes: 60, late_weight: 1, strikes_to_hold: 3, hold_days: 30 }, now, zone: 'UTC' };
		await sweep(ctx);
		await scanIn(b.code, desk, { now, earlier: back(-5) }, s);
		await sweep(ctx);
		expect(await strikePoints(pluginDb(s), b.who)).toBe(1);
	});
});

describe('a whole kit back without scanning', () => {
	async function kitOut() {
		const km = await kitModelId('Sound kit', s);
		const m = await modelId('Recorder', 'Audio', s);
		const items = await addItems(m, 3, [], null, s);
		const kit = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, status, created_at) VALUES (${km}, 'KIT-A', 'Sound A', 'in_service', ${now.toISOString()})`, s)).lastInsertRowid);
		for (const i of items.slice(0, 2)) await run(sql`UPDATE items SET kit_id = ${kit} WHERE id = ${i}`, s);
		const b = await createBooking({ borrowerId: await person('Cy Dean'), pickupAt: now, returnAt: at(5), lines: [{ target: { kitModelId: km }, qty: 1 }, { target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('not booked');
		expect((await scanOut(b.id, 'KIT-A', desk, now, s)).ok).toBe(true);
		expect((await scanOut(b.id, await codeOf(items[2]), desk, now, s)).ok).toBe(true);
		return { id: b.id, kit };
	}
	it('brings back everything of that kit and nothing else, only with a reason from the list', async () => {
		const { id, kit } = await kitOut();
		for (const why of ['', 'because']) expect((await kitBack(id, kit, why, desk, { now }, s)).ok).toBe(false);
		expect((await kitBack(id + 99, kit, 'looked', desk, { now }, s)).ok).toBe(false);
		expect(await kitBack(id, kit, 'looked', desk, { now }, s)).toMatchObject({ ok: true });
		const rows = await all<{ kit_id: number | null; in_how: string | null }>(sql`SELECT kit_id, in_how FROM assignments ORDER BY id`, s);
		expect(rows.filter((r) => r.kit_id).every((r) => r.in_how === 'by_hand')).toBe(true);
		expect(rows.filter((r) => !r.kit_id).every((r) => r.in_how === null)).toBe(true);
		expect(await status(id)).toBe('out');
		expect((await kitBack(id, kit, 'looked', desk, { now }, s)).ok).toBe(false);
		expect(await verifyLedger(s)).toEqual([]);
	});
	it('scanning the kit’s label back says where to do it', async () => {
		const { id } = await kitOut();
		expect(await scanIn('KIT-A', desk, { now }, s)).toMatchObject({ ok: false, action: { href: `/admin/bookings/${id}#whole-kit` } });
	});
});

describe('what a scan says besides', () => {
	it('says when the piece goes out again today and there is no other on the shelf, and only then', async () => {
		const noon = new Date(now);
		noon.setUTCHours(12, 0, 0, 0);
		setZone('UTC');
		const m = await modelId('Drone', 'Cameras', s);
		const [one, two] = await addItems(m, 2, [], null, s);
		const first = await createBooking({ borrowerId: await person('Di Fox'), pickupAt: now, returnAt: at(400), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		if (!first.ok) throw new Error('not booked');
		for (const i of [one, two]) await scanOut(first.id, await codeOf(i), desk, now, s);
		await run(sql`UPDATE assignments SET out_at = ${new Date(noon.getTime() - 5 * H).toISOString()}`, s);
		await run(sql`UPDATE bookings SET pickup_at = ${new Date(noon.getTime() - 5 * H).toISOString()}, return_at = ${new Date(noon.getTime() - H).toISOString()}`, s);
		const ada = await person('Ada Park');
		const next = Number((await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, note, created_at) VALUES (${ada}, ${new Date(noon.getTime() + 3 * H).toISOString()}, ${new Date(noon.getTime() + 30 * H).toISOString()}, 'reserved', '', ${now.toISOString()})`, s)).lastInsertRowid);
		await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${next}, ${m}, 1)`, s);
		const r = await scanIn(await codeOf(one), desk, { now: noon }, s);
		expect(r).toMatchObject({ ok: true, again: true });
		expect(r.message).toContain(`goes out again today on booking #${next} for Ada Park`);
		// The first is on the shelf now, which is enough: the second is an ordinary return.
		const r2 = await scanIn(await codeOf(two), desk, { now: noon }, s);
		expect(r2).toMatchObject({ ok: true });
		expect((r2 as { again?: boolean }).again).toBeUndefined();
	});
	it('an ID card under the scanner is said as that, and what was scanned is never repeated', async () => {
		const b = await outOne(5);
		expect((await setStudentId(b.who, '900123456', null, s)).ok).toBe(true);
		for (const r of [await scanIn('900123456', desk, { now }, s), await scanOut(b.id, '900123456', desk, now, s), await scanStation('900123456', desk, now, s)]) {
			expect(r).toMatchObject({ ok: false, message: ID_CARD });
			expect(JSON.stringify(r)).not.toContain('900123456');
		}
		expect((await scanIn('ZZZ999', desk, { now }, s)).message).toContain('ZZZ999');
	});
});
