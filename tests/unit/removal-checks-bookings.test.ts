// Deleting an item, undoing an import and emptying a kit check what is booked first.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, applyImport, deleteRecord, kitByName, kitModelId, modelId, undoImport } from '../../src/lib/server/catalog';
import { availableFor, capacityOf, createBooking, outOfServiceProblem, removalProblem, verifyLedger } from '../../src/lib/server/custody';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);
const borrower = async (name: string) => (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid;

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-r3'));
});

describe('gear that leaves for good never leaves a booking short', () => {
	it('deleting an item every booking needs is refused, naming the booking', async () => {
		const m = await modelId('Manfrotto Tripod', 'Grip', s);
		const ids = await addItems(m, 2, [], null, s);
		const b = await createBooking({ borrowerId: await borrower('Ada Park'), pickupAt: at(24), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		expect(b.ok).toBe(true);
		const why = await deleteRecord('item', ids[0], null, s);
		expect(why).toMatch(/Manfrotto Tripod: without this one, the bookings ahead would be short/);
		expect(why).toMatch(/#\d+ \(Ada Park\)/);
		expect(await capacityOf({ modelId: m }, s)).toBe(2);
		expect(await verifyLedger(s)).toEqual([]);
		// One spare: it can go.
		await addItems(m, 1, [], null, s);
		expect(await deleteRecord('item', ids[0], null, s)).toBeNull();
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('undoing an import whose items are booked is refused and changes nothing', async () => {
		const done = await applyImport([{ line: 2, name: 'Drone', category: 'Cameras', serial: '', quantity: 1, kit: '' }], null, 0, s);
		const m = await modelId('Drone', 'Cameras', s);
		const b = await createBooking({ borrowerId: await borrower('Ben Ortiz'), pickupAt: at(24), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		expect(b.ok).toBe(true);
		const r = await undoImport(done.id, null, s);
		expect(r && 'refused' in r && r.refused).toMatch(/Drone: without this one, the bookings ahead would be short.*Ben Ortiz/);
		expect(await capacityOf({ modelId: m }, s)).toBe(1);
		expect(await get(sql`SELECT undone_at FROM imports WHERE id = ${done.id}`, s)).toEqual({ undone_at: null });
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('the last item cannot leave a booked kit, and an empty kit is not offered', async () => {
		const kit = await kitByName('Audio kit 1', s);
		const [rec] = await addItems(await modelId('Recorder', 'Sound', s), 1, [], kit, s);
		const km = await kitModelId('Audio kit', s);
		expect(await capacityOf({ kitModelId: km }, s)).toBe(1);
		const b = await createBooking({ borrowerId: await borrower('Cy Lee'), pickupAt: at(24), returnAt: at(48), lines: [{ target: { kitModelId: km }, qty: 1 }], staffId: null }, s);
		expect(b.ok).toBe(true);
		expect(await removalProblem([rec], s)).toMatch(/Audio kit.*Cy Lee/);
		// Retiring the last item in the kit is the same loss.
		expect(await outOfServiceProblem({ itemId: rec }, 'retired', s)).toMatch(/Audio kit/);
		// With no booking, emptying it is fine, and the empty kit is no longer counted as free.
		await run(sql`UPDATE bookings SET status = 'cancelled'`, s);
		expect(await removalProblem([rec], s)).toBeNull();
		await run(sql`UPDATE items SET kit_id = NULL WHERE id = ${rec}`, s);
		expect(await capacityOf({ kitModelId: km }, s)).toBe(0);
		expect(await availableFor({ kitModelId: km }, at(24), at(48), {}, s)).toBe(0);
	});
});

describe('starter models', () => {
	it('template models still empty after an import are dropped; ones the sheet used stay', async () => {
		await modelId('Camcorder', 'Cameras', s);
		await modelId('Tripod', 'Grip', s);
		await applyImport([{ line: 2, name: 'Tripod', category: 'Grip', serial: '', quantity: 2, kit: '' }, { line: 3, name: 'Canon XA60 Camcorder', category: 'Cameras', serial: '', quantity: 1, kit: '' }], null, 0, s);
		const names = (await all<{ name: string }>(sql`SELECT name FROM models ORDER BY name`, s)).map((r) => r.name);
		expect(names).toEqual(['Canon XA60 Camcorder', 'Tripod']);
	});
});
