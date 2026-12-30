// A reservation for a later day can be handed over now: the pickup moves to now only when the gear is free from now.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, pickupNow, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { freshWhere } from '../fresh-db';

describe('hand it over now', () => {
	it('moves the pickup to now when the gear is free, refuses when someone holds it until later, and is audited', async () => {
		const s = await openStore(await freshWhere('cc'));
		const H = 3600_000, t0 = Date.now();
		const at = (h: number) => new Date(t0 + h * H);
		const m = await modelId('Camcorder', 'Cameras', s);
		const [item] = await addItems(m, 1, [], null, s);
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
		const who = async (n: string) => (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${n}, ${new Date().toISOString()})`, s)).lastInsertRowid;
		const staff = (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s)).lastInsertRowid;
		// Ben's is for two days from now; nothing else holds the one camcorder, so it can go now.
		const ben = await createBooking({ borrowerId: await who('Ben'), pickupAt: at(48), returnAt: at(52), lines: [{ target: { modelId: m }, qty: 1 }], staffId: staff }, s);
		expect(ben.ok).toBe(true);
		if (!ben.ok) return;
		expect((await scanOut(ben.id, code, null, new Date(), s)).ok).toBe(false);
		const r = await pickupNow(ben.id, staff, new Date(), s);
		expect(r.ok).toBe(true);
		const b = await get<{ pickup_at: string }>(sql`SELECT pickup_at FROM bookings WHERE id = ${ben.id}`, s);
		expect(new Date(b!.pickup_at).getTime()).toBeLessThanOrEqual(Date.now());
		const a = await get<{ staff_id: number }>(sql`SELECT staff_id FROM audit_log WHERE action = 'booking_pickup_changed' AND entity_id = ${ben.id}`, s);
		expect(a?.staff_id).toBe(staff);
		expect((await scanOut(ben.id, code, null, new Date(), s)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('refuses in words when the gear is booked by someone else before the pickup', async () => {
		const s = await openStore(await freshWhere('cc'));
		const H = 3600_000, t0 = Date.now();
		const at = (h: number) => new Date(t0 + h * H);
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 1, [], null, s);
		const who = async (n: string) => (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${n}, ${new Date().toISOString()})`, s)).lastInsertRowid;
		const ada = await createBooking({ borrowerId: await who('Ada'), pickupAt: at(1), returnAt: at(20), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const ben = await createBooking({ borrowerId: await who('Ben'), pickupAt: at(48), returnAt: at(52), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(ada.ok && ben.ok).toBe(true);
		if (!ben.ok) return;
		const was = (await get<{ pickup_at: string }>(sql`SELECT pickup_at FROM bookings WHERE id = ${ben.id}`, s))!.pickup_at;
		const r = await pickupNow(ben.id, null, new Date(), s);
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.message).toMatch(/Tripod isn’t free from now/);
		expect((await get<{ pickup_at: string }>(sql`SELECT pickup_at FROM bookings WHERE id = ${ben.id}`, s))!.pickup_at).toBe(was);
		expect(await get(sql`SELECT 1 AS x FROM audit_log WHERE action = 'booking_pickup_changed'`, s)).toBeUndefined();
	});

	it('refuses a booking that is not reserved', async () => {
		const s = await openStore(await freshWhere('cc'));
		const t0 = Date.now();
		const m = await modelId('Light', 'Lighting', s);
		await addItems(m, 1, [], null, s);
		const id = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Cy', ${new Date().toISOString()})`, s)).lastInsertRowid;
		const b = await createBooking({ borrowerId: id, pickupAt: new Date(t0 + 48 * 3600_000), returnAt: new Date(t0 + 50 * 3600_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error('not booked');
		await run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${b.id}`, s);
		const r = await pickupNow(b.id, null, new Date(), s);
		expect(r).toEqual({ ok: false, message: 'This booking is cancelled, so its pickup time can’t change.' });
	});
});
