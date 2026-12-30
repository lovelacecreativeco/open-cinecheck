// Moving a live checkout's return time never takes gear booked by someone after it.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { changeReturn, createBooking, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { freshWhere } from '../fresh-db';

describe('change the return time', () => {
	it('allows later while free, refuses into the next booking, always allows earlier', async () => {
		const s = await openStore(await freshWhere('cc'));
		const H = 3600_000, t0 = Date.now();
		const at = (h: number) => new Date(t0 + h * H);
		const m = await modelId('Camcorder', 'Cameras', s);
		const [item] = await addItems(m, 1, [], null, s);
		const who = async (n: string) => (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${n}, ${new Date().toISOString()})`, s)).lastInsertRowid;
		const a = await createBooking({ borrowerId: await who('Ada'), pickupAt: at(-1), returnAt: at(4), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		const b = await createBooking({ borrowerId: await who('Ben'), pickupAt: at(48), returnAt: at(52), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(a.ok && b.ok).toBe(true);
		if (!a.ok) return;
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
		expect((await scanOut(a.id, code, null, new Date(), s)).ok).toBe(true);
		expect((await changeReturn(a.id, at(24), null, new Date(), s)).ok).toBe(true);
		expect((await changeReturn(a.id, at(50), null, new Date(), s)).ok).toBe(false);
		expect((await changeReturn(a.id, at(2), null, new Date(), s)).ok).toBe(true);
		expect((await changeReturn(a.id, at(-0.5), null, new Date(), s)).ok).toBe(false);
		expect(await verifyLedger(s)).toEqual([]);
	});
});
