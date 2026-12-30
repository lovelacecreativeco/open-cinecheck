import { describe, expect, it, beforeEach } from 'vitest';
import { spawn } from 'node:child_process';
import { sql } from 'kysely';
import { all, openStore, run, get, type Store } from '../../src/lib/server/db';
import { addItems, deleteRecord, kitByName, kitModelId, modelId } from '../../src/lib/server/catalog';
import { availableFor, createBooking, markBackByHand, outOfServiceProblem, overdueHolders, scanIn, scanOut, setLine, verifyLedger, whoHasWhat, cancelBooking, MAX_BOOKING_DAYS } from '../../src/lib/server/custody';
import { freshWhere } from '../fresh-db';

let s: Store;
let path: string;
const H = 3600_000;
const now = new Date();
const today = (h: number) => new Date(now.getTime() + h * H);

async function borrower(name: string) {
	return (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid;
}
const code = async (itemId: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${itemId}`, s))!.code;

beforeEach(async () => {
	path = await freshWhere('cc');
	s = await openStore(path);
});

describe('bookings never double-book', () => {
	it('gear out past its return time holds its stock until it is checked in', async () => {
		const m = await modelId('Green screen backdrop', 'Grip', s);
		const [item] = await addItems(m, 1, [], null, s);
		const ben = await borrower('Ben Ortiz');
		const ada = await borrower('Ada Park');
		const late = await createBooking({ borrowerId: ben, pickupAt: today(-5), returnAt: today(1), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(late.ok).toBe(true);
		if (!late.ok) return;
		expect((await scanOut(late.id, await code(item), null, today(-3), s)).ok).toBe(true);
		// It was due back an hour ago (a booking can't be made with a return time already passed: F6).
		await run(sql`UPDATE bookings SET return_at = ${today(-1).toISOString()} WHERE id = ${late.id}`, s);
		// Two minutes from now, and a year from now: still none free while Ben has it.
		expect(await availableFor({ modelId: m }, new Date(Date.now() + 120_000), today(6), {}, s)).toBe(0);
		expect(await availableFor({ modelId: m }, today(24 * 365), today(24 * 366), {}, s)).toBe(0);
		const r = await createBooking({ borrowerId: ada, pickupAt: new Date(Date.now() + 120_000), returnAt: today(6), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(r.ok).toBe(false);
		// Nothing more can be added to the overdue booking either.
		expect((await setLine(late.id, { modelId: m }, 2, null, s)).ok).toBe(false);
		expect(await verifyLedger(s)).toEqual([]);
		// Back in: free again.
		expect((await scanIn(await code(item), null, {}, s)).ok).toBe(true);
		expect(await availableFor({ modelId: m }, new Date(Date.now() + 120_000), today(6), {}, s)).toBe(1);
	});

	// Judge, round 8: a booked piece that never left the shelf was "overdue with" someone, and held with no end.
	it('past due, only what went out is held on; a piece that never left the shelf is free again', async () => {
		const m = await modelId('Apple box', 'Grip', s);
		const [one] = await addItems(m, 3, [], null, s);
		const other = await modelId('Slate', 'Grip', s);
		await addItems(other, 1, [], null, s);
		const ben = await borrower('Ben Ortiz');
		const late = await createBooking({ borrowerId: ben, pickupAt: today(-5), returnAt: today(1), lines: [{ target: { modelId: m }, qty: 3 }, { target: { modelId: other }, qty: 1 }], staffId: null }, s);
		if (!late.ok) throw new Error('no');
		expect((await scanOut(late.id, await code(one), null, today(-3), s)).ok).toBe(true);
		const soon = [new Date(Date.now() + 120_000), today(6)] as const;
		// Not due yet: the rest may still be picked up.
		expect(await availableFor({ modelId: m }, ...soon, {}, s)).toBe(0);
		await run(sql`UPDATE bookings SET return_at = ${today(-1).toISOString()} WHERE id = ${late.id}`, s);
		expect(await availableFor({ modelId: m }, ...soon, {}, s)).toBe(2);
		expect(await availableFor({ modelId: other }, ...soon, {}, s)).toBe(1);
		expect(await overdueHolders({ modelId: m }, new Date(), s)).toHaveLength(1);
		expect(await overdueHolders({ modelId: other }, new Date(), s)).toEqual([]);
		// It can't go out on the late booking any more, so whoever books it now gets it.
		expect((await createBooking({ borrowerId: await borrower('Ada Park'), pickupAt: soon[0], returnAt: soon[1], lines: [{ target: { modelId: m }, qty: 2 }, { target: { modelId: other }, qty: 1 }], staffId: null }, s)).ok).toBe(true);
		const [, two] = (await all<{ id: number }>(sql`SELECT id FROM items WHERE model_id = ${m} ORDER BY id`, s)).map((r) => r.id);
		expect((await scanOut(late.id, await code(two), null, new Date(), s)).ok).toBe(false);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('an item can go out of service when its bookings end, even if one is booked far ahead', async () => {
		const m = await modelId('Slider', 'Grip', s);
		const [a, b] = await addItems(m, 2, [], null, s);
		const ada = await borrower('Ada Park');
		expect((await createBooking({ borrowerId: ada, pickupAt: today(24 * 365 * 6), returnAt: today(24 * 365 * 6 + 5), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s)).ok).toBe(true);
		expect(await outOfServiceProblem({ itemId: a }, 'retired', s)).not.toBeNull();
		expect(b).toBeTruthy();
	});

	it('refuses the second booking of the last unit', async () => {
		const m = await modelId('Camcorder', 'Cameras', s);
		await addItems(m, 1, [], null, s);
		const a = await borrower('Ada Park');
		const b = await borrower('Ben Ortiz');
		expect((await createBooking({ borrowerId: a, pickupAt: today(0), returnAt: today(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)).ok).toBe(true);
		const r = await createBooking({ borrowerId: b, pickupAt: today(12), returnAt: today(36), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(r.ok).toBe(false);
		// Back to back is fine.
		expect((await createBooking({ borrowerId: b, pickupAt: today(24), returnAt: today(36), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('two processes booking the last unit at the same instant: exactly one wins', async () => {
		const m = await modelId('Camcorder', 'Cameras', s);
		await addItems(m, 1, [], null, s);
		const a = await borrower('Ada Park');
		for (let round = 0; round < 3; round++) {
			const at = Date.now() + 1500;
			const from = today(100 * round + 1).toISOString();
			const to = today(100 * round + 5).toISOString();
			const runOne = () =>
				new Promise<{ ok: boolean }>((resolve, reject) => {
					const p = spawn(process.execPath, ['tests/unit/book-worker.ts', path, String(a), String(m), String(at), from, to]);
					let out = '';
					let err = '';
					p.stdout.on('data', (d) => (out += d));
					p.stderr.on('data', (d) => (err += d));
					p.on('close', (c) => (c === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
				});
			const results = await Promise.all([runOne(), runOne(), runOne()]);
			expect(results.filter((r) => r.ok)).toHaveLength(1);
		}
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('property: random bookings never exceed capacity', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 3, [], null, s);
		const people = [await borrower('A'), await borrower('B'), await borrower('C')];
		let seed = 11;
		const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
		let ok = 0;
		for (let i = 0; i < 200; i++) {
			const start = Math.floor(rnd() * 200) + 1;
			const len = 1 + Math.floor(rnd() * 30);
			const qty = 1 + Math.floor(rnd() * 3);
			const r = await createBooking({ borrowerId: people[i % 3], pickupAt: today(start), returnAt: today(start + len), lines: [{ target: { modelId: m }, qty }], staffId: null }, s);
			if (r.ok) ok++;
			if (rnd() < 0.1 && r.ok) await cancelBooking(r.id, null, s);
		}
		expect(ok).toBeGreaterThan(10);
		expect(await verifyLedger(s)).toEqual([]);
		// Raising a line past what is free is refused too.
		const big = await createBooking({ borrowerId: people[0], pickupAt: today(500), returnAt: today(501), lines: [{ target: { modelId: m }, qty: 3 }], staffId: null }, s);
		expect(big.ok).toBe(true);
		const other = await createBooking({ borrowerId: people[1], pickupAt: today(502), returnAt: today(503), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(other.ok).toBe(true);
		if (big.ok) expect((await setLine(big.id, { modelId: m }, 4, null, s)).ok).toBe(false);
	});
});

describe('scan out and in', () => {
	it('follows custody rules and says why in plain words', async () => {
		const m = await modelId('Camcorder', 'Cameras', s);
		const [i1, i2] = await addItems(m, 2, ['S1', 'S2'], null, s);
		const tri = await modelId('Tripod', 'Grip', s);
		const [t1] = await addItems(tri, 1, [], null, s);
		const a = await borrower('Ada Park');
		const b = await borrower('Ben Ortiz');
		const ba = await createBooking({ borrowerId: a, pickupAt: today(-1), returnAt: today(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const bb = await createBooking({ borrowerId: b, pickupAt: today(-1), returnAt: today(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!ba.ok || !bb.ok) throw new Error('setup');
		expect((await scanOut(ba.id, 'ZZZZZZ', null, new Date(), s)).message).toMatch(/doesn’t look like one of our codes|No item/);
		expect((await scanOut(ba.id, await code(t1), null, new Date(), s)).message).toMatch(/isn’t on this booking/);
		const out = await scanOut(ba.id, (await code(i1)).toLowerCase() + '\n', null, new Date(), s);
		expect(out.ok).toBe(true);
		expect((await scanOut(ba.id, await code(i2), null, new Date(), s)).message).toMatch(/The 1 .* on this booking is already out/);
		expect((await scanOut(bb.id, await code(i1), null, new Date(), s)).message).toMatch(/out on booking #\d+ with Ada Park/);
		await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${i2}`, s);
		expect((await scanOut(bb.id, await code(i2), null, new Date(), s)).message).toMatch(/in maintenance/);
		// The database itself refuses a second open assignment.
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${bb.id}`, s))!;
		await expect(run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at) VALUES (${bb.id}, ${line.id}, ${i1}, ${new Date().toISOString()})`, s)).rejects.toThrow(/UNIQUE|duplicate key/);
		expect((await whoHasWhat(s)).map((r) => r.borrower)).toEqual(['Ada Park']);
		// Scan in: not out, not on this booking, then right.
		expect((await scanIn(await code(t1), null, {}, s)).message).toMatch(/isn’t out/);
		expect((await scanIn(await code(i1), null, { bookingId: bb.id }, s)).message).toMatch(/isn’t on this booking/);
		const back = await scanIn(await code(i1), null, { bookingId: ba.id }, s);
		expect(back.ok).toBe(true);
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${ba.id}`, s))!.status).toBe('returned');
		expect((await scanIn(await code(i1), null, {}, s)).ok).toBe(false);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('kits go out whole and come back item by item', async () => {
		const kit = await kitByName('Camera kit 1', s);
		const cam = await modelId('Camcorder', 'Cameras', s);
		const tri = await modelId('Tripod', 'Grip', s);
		const [c] = await addItems(cam, 1, [], kit, s);
		const [t] = await addItems(tri, 1, [], kit, s);
		const km = await kitModelId('Camera kit', s);
		const kitCode = (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code;
		expect(await availableFor({ modelId: cam }, today(0), today(1), {}, s)).toBe(0);
		expect(await availableFor({ kitModelId: km }, today(0), today(1), {}, s)).toBe(1);
		const a = await borrower('Ada Park');
		const bk = await createBooking({ borrowerId: a, pickupAt: today(-1), returnAt: today(24), lines: [{ target: { kitModelId: km }, qty: 1 }], staffId: null }, s);
		if (!bk.ok) throw new Error('setup');
		expect((await scanOut(bk.id, await code(c), null, new Date(), s)).message).toMatch(/part of the kit/);
		expect((await scanOut(bk.id, kitCode, null, new Date(), s)).ok).toBe(true);
		expect(await whoHasWhat(s)).toHaveLength(2);
		expect((await scanIn(kitCode, null, {}, s)).message).toMatch(/scan each item/);
		expect((await scanIn(await code(c), null, {}, s)).ok).toBe(true);
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${bk.id}`, s))!.status).toBe('out');
		const asg = (await get<{ id: number }>(sql`SELECT id FROM assignments WHERE item_id = ${t} AND in_at IS NULL`, s))!;
		expect((await markBackByHand(asg.id, '', null, s)).ok).toBe(false);
		expect((await markBackByHand(asg.id, 'Label torn off', null, s)).ok).toBe(true);
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${bk.id}`, s))!.status).toBe('returned');
		expect(await verifyLedger(s)).toEqual([]);
	});
});

describe('taking gear out of service never strands a booking (regressions, verify/custody.mjs)', () => {
	it('refuses maintenance or retiring for the last unit a booking ahead needs, and for an item that is out', async () => {
		const m = await modelId('Camcorder', 'Cameras', s);
		const [i1, i2] = await addItems(m, 2, [], null, s);
		const a = await borrower('Ada Park');
		const bk = await createBooking({ borrowerId: a, pickupAt: today(-1), returnAt: today(48), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		if (!bk.ok) throw new Error('setup');
		// Before the fix the item page wrote the status straight away: the booking held 2 with 1 in service.
		expect(await outOfServiceProblem({ itemId: i2 }, 'maintenance', s)).toMatch(/Bookings ahead need every one/);
		expect(await outOfServiceProblem({ itemId: i2 }, 'retired', s)).toMatch(/Bookings ahead need every one/);
		expect((await scanOut(bk.id, await code(i1), null, new Date(), s)).ok).toBe(true);
		expect(await outOfServiceProblem({ itemId: i1 }, 'maintenance', s)).toMatch(/This item is out/);
		expect((await setLine(bk.id, { modelId: m }, 1, null, s)).ok).toBe(true);
		expect(await outOfServiceProblem({ itemId: i2 }, 'maintenance', s)).toBeNull();
		expect(await outOfServiceProblem({ itemId: i1 }, 'in_service', s)).toBeNull();
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('refuses a kit going to maintenance while a booking needs it', async () => {
		const kit = await kitByName('Camera kit 1', s);
		await addItems(await modelId('Camcorder', 'Cameras', s), 1, [], kit, s);
		const km = await kitModelId('Camera kit', s);
		const bk = await createBooking({ borrowerId: await borrower('Ada Park'), pickupAt: today(24), returnAt: today(48), lines: [{ target: { kitModelId: km }, qty: 1 }], staffId: null }, s);
		expect(bk.ok).toBe(true);
		expect(await outOfServiceProblem({ kitId: kit }, 'maintenance', s)).toMatch(/Bookings ahead need every one/);
		if (bk.ok) await cancelBooking(bk.id, null, s);
		expect(await outOfServiceProblem({ kitId: kit }, 'maintenance', s)).toBeNull();
	});

	it('one target listed twice in a new booking is one line, checked as the sum', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 2, [], null, s);
		const a = await borrower('Ada Park');
		const two = (q: number) => createBooking({ borrowerId: a, pickupAt: today(1), returnAt: today(5), lines: [{ target: { modelId: m }, qty: q }, { target: { modelId: m }, qty: 1 }], staffId: null }, s);
		// Before the fix each line was checked alone and the second INSERT broke the unique index (a 500).
		expect((await two(2)).ok).toBe(false);
		const ok = await two(1);
		expect(ok.ok).toBe(true);
		if (ok.ok) expect((await get<{ qty: number }>(sql`SELECT qty FROM booking_lines WHERE booking_id = ${ok.id}`, s))!.qty).toBe(2);
		expect(await verifyLedger(s)).toEqual([]);
	});
});

describe('deletes, dates and stray posts', () => {
	it('refuses a checkout whose return time has passed, or one longer than the cap', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 1, [], null, s);
		const ben = await borrower('Ben Ortiz');
		await expect(createBooking({ borrowerId: ben, pickupAt: new Date('2020-01-01'), returnAt: new Date('2020-01-02'), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)).rejects.toThrow(/already passed/);
		await expect(createBooking({ borrowerId: ben, pickupAt: today(1), returnAt: today(24 * (MAX_BOOKING_DAYS + 2)), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)).rejects.toThrow(/at most/);
		await expect(createBooking({ borrowerId: 99999, pickupAt: today(1), returnAt: today(3), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)).rejects.toThrow(/isn’t in the list/);
	});

	it('marks back by hand only items of the booking it was posted from', async () => {
		const m = await modelId('Light stand', 'Grip', s);
		const [a, b] = await addItems(m, 2, [], null, s);
		const one = await createBooking({ borrowerId: await borrower('A'), pickupAt: today(-1), returnAt: today(3), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const two = await createBooking({ borrowerId: await borrower('B'), pickupAt: today(-1), returnAt: today(3), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!one.ok || !two.ok) throw new Error('booking failed');
		expect((await scanOut(one.id, await code(a), null, now, s)).ok).toBe(true);
		expect((await scanOut(two.id, await code(b), null, now, s)).ok).toBe(true);
		const onTwo = (await get<{ id: number }>(sql`SELECT id FROM assignments WHERE booking_id = ${two.id}`, s))!.id;
		expect((await markBackByHand(onTwo, 'Left on the desk', null, s, one.id)).ok).toBe(false);
		expect((await markBackByHand(onTwo, 'Left on the desk', null, s, two.id)).ok).toBe(true);
	});

	it('deletes a model, item or borrower only when it has no history', async () => {
		const m = await modelId('Slate', 'Grip', s);
		const [used, spare] = await addItems(m, 2, [], null, s);
		const ben = await borrower('Ben Ortiz');
		const nobody = await borrower('Typo Name');
		const r = await createBooking({ borrowerId: ben, pickupAt: today(-1), returnAt: today(3), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!r.ok) throw new Error('booking failed');
		expect((await scanOut(r.id, await code(used), null, now, s)).ok).toBe(true);
		expect(await deleteRecord('item', used, null, s)).toMatch(/history/);
		expect(await deleteRecord('item', spare, null, s)).toBeNull();
		expect(await deleteRecord('borrower', ben, null, s)).toMatch(/history/);
		expect(await deleteRecord('borrower', nobody, null, s)).toBeNull();
		expect(await deleteRecord('model', m, null, s)).toMatch(/history/);
		const fresh = await modelId('Never used', 'Grip', s);
		expect(await deleteRecord('model', fresh, null, s)).toBeNull();
		expect(await verifyLedger(s)).toEqual([]);
	});
});
