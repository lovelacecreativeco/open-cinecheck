// A checkout built by scanning. Each label adds one and goes out in one transaction; a refused label leaves
// nothing booked behind, and availability still holds.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOutAdding, verifyLedger } from '../../src/lib/server/custody';
import { freshWhere } from '../fresh-db';

describe('book it by scanning', () => {
	it('adds each scanned item, refuses past what is free, and rolls back a refused label', async () => {
		const s = await openStore(await freshWhere('cc'));
		const now = Date.now();
		const m = await modelId('Camcorder', 'Cameras', s);
		const [a, b] = await addItems(m, 2, [], null, s);
		const code = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
		const who = async (n: string) => (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${n}, ${new Date().toISOString()})`, s)).lastInsertRowid;
		// Someone else holds one camcorder for the same time.
		const other = await createBooking({ borrowerId: await who('Ben'), pickupAt: new Date(now - 60_000), returnAt: new Date(now + 3600_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(other.ok).toBe(true);
		const r = await createBooking({ borrowerId: await who('Ada'), pickupAt: new Date(now - 60_000), returnAt: new Date(now + 3600_000), lines: [], staffId: null, byScan: true }, s);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const first = await scanOutAdding(r.id, await code(a), null, new Date(), s);
		expect(first.ok).toBe(true);
		// The second camcorder is held by Ben's booking, so it can't be added here.
		const second = await scanOutAdding(r.id, await code(b), null, new Date(), s);
		expect(second.ok).toBe(false);
		// The same label again: already out here, refused, and the line stays at 1.
		expect((await scanOutAdding(r.id, await code(a), null, new Date(), s)).ok).toBe(false);
		expect(await all<{ qty: number }>(sql`SELECT qty FROM booking_lines WHERE booking_id = ${r.id}`, s)).toEqual([{ qty: 1 }]);
		expect((await scanOutAdding(r.id, 'QQQQQQ', null, new Date(), s)).ok).toBe(false);
		expect(await verifyLedger(s)).toEqual([]);
	});
});
