// Gear that comes back early frees its stock, and a live line can be lowered to what has gone out.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, kitModelId, modelId } from '../../src/lib/server/catalog';
import { availableFor, changeReturn, closeEmptyDue, createBooking, scanIn, scanOut, setLine, verifyLedger } from '../../src/lib/server/custody';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);
const borrower = async (name: string) => (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid;
const code = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
const kcode = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${id}`, s))!.code;

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-r3f2'));
});

describe('early returns', () => {
	it('a camcorder scanned back while the kit is still out is free for the next borrower', async () => {
		const cam = await modelId('Canon XA60 Camcorder', 'Cameras', s);
		const cams = await addItems(cam, 3, [], null, s);
		const kit = await kitByName('Camera kit A', s);
		await addItems(await modelId('Shotgun mic', 'Sound', s), 1, [], kit, s);
		const km = await kitModelId('Camera kit', s);
		const ada = await createBooking({ borrowerId: await borrower('Ada Park'), pickupAt: at(-1), returnAt: at(48), lines: [{ target: { modelId: cam }, qty: 3 }, { target: { kitModelId: km }, qty: 1 }], staffId: null }, s);
		if (!ada.ok) throw new Error('booking');
		for (const c of cams) expect((await scanOut(ada.id, await code(c), null, new Date(), s)).ok).toBe(true);
		expect((await scanOut(ada.id, await kcode(kit), null, new Date(), s)).ok).toBe(true);
		expect(await availableFor({ modelId: cam }, at(1), at(5), {}, s)).toBe(0);
		expect((await scanIn(await code(cams[0]), null, {}, s)).ok).toBe(true);
		expect((await scanIn(await code(cams[1]), null, {}, s)).ok).toBe(true);
		expect(await availableFor({ modelId: cam }, at(1), at(5), {}, s)).toBe(2);
		const ben = await createBooking({ borrowerId: await borrower('Ben Ortiz'), pickupAt: at(-1), returnAt: at(5), lines: [{ target: { modelId: cam }, qty: 1 }], staffId: null }, s);
		if (!ben.ok) throw new Error('ben');
		expect((await scanOut(ben.id, await code(cams[0]), null, new Date(), s)).ok).toBe(true);
		// Ada's returned slots are done: the camcorder can't go out on her booking again.
		const again = await scanOut(ada.id, await code(cams[1]), null, new Date(), s);
		expect(again.ok).toBe(false);
		expect(again.message).toMatch(/came back/);
		// She keeps her last one longer: only that one has to fit.
		expect((await changeReturn(ada.id, at(72), null, new Date(), s)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('a rental stays open while booked pieces are still to go out and it isn’t due back; it closes when they are taken off or it is due', async () => {
		const cam = await modelId('Cinema camera', 'Cameras', s);
		const bat = await modelId('V-mount battery', 'Power', s);
		const [c] = await addItems(cam, 1, [], null, s);
		await addItems(bat, 2, [], null, s);
		const b = await createBooking({ borrowerId: await borrower('Rita Vale'), pickupAt: at(-1), returnAt: at(48), lines: [{ target: { modelId: cam }, qty: 1 }, { target: { modelId: bat }, qty: 2 }], staffId: null }, s);
		if (!b.ok) throw new Error('b');
		const status = async () => (await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${b.id}`, s))!.status;
		expect((await scanOut(b.id, await code(c), null, new Date(), s)).ok).toBe(true);
		const back = await scanIn(await code(c), null, {}, s);
		expect(back.message).toMatch(/Nothing is out on booking #\d+ now\. It stays open: 2 booked pieces are still to go out, until it is due back\./);
		expect(await status()).toBe('reserved');
		expect(await verifyLedger(s)).toEqual([]);
		// Taking the batteries off closes it: everything that went out is back.
		expect((await setLine(b.id, { modelId: bat }, 0, null, s)).ok).toBe(true);
		expect(await status()).toBe('returned');
		// Another kept open past its return time closes on the minute job.
		const b2 = await createBooking({ borrowerId: await borrower('Sam Hale'), pickupAt: at(-1), returnAt: at(2), lines: [{ target: { modelId: cam }, qty: 1 }, { target: { modelId: bat }, qty: 1 }], staffId: null }, s);
		if (!b2.ok) throw new Error('b2');
		expect((await scanOut(b2.id, await code(c), null, new Date(), s)).ok).toBe(true);
		expect((await scanIn(await code(c), null, {}, s)).ok).toBe(true);
		expect(await closeEmptyDue(at(1), s)).toBe(0);
		expect(await closeEmptyDue(at(3), s)).toBe(1);
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${b2.id}`, s))!.status).toBe('returned');
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('a line can be lowered to what has gone out, never below', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		const ids = await addItems(m, 3, [], null, s);
		const b = await createBooking({ borrowerId: await borrower('Cy Lee'), pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 3 }], staffId: null }, s);
		if (!b.ok) throw new Error('b');
		expect((await scanOut(b.id, await code(ids[0]), null, new Date(), s)).ok).toBe(true);
		expect((await scanOut(b.id, await code(ids[1]), null, new Date(), s)).ok).toBe(true);
		expect((await scanIn(await code(ids[1]), null, {}, s)).ok).toBe(true);
		const low = await setLine(b.id, { modelId: m }, 1, null, s);
		expect(low.ok).toBe(false);
		expect(!low.ok && low.message).toMatch(/2 of these have gone out/);
		expect((await setLine(b.id, { modelId: m }, 2, null, s)).ok).toBe(true);
		expect(await availableFor({ modelId: m }, at(1), at(5), {}, s)).toBe(2);
		expect(await verifyLedger(s)).toEqual([]);
	});
});
