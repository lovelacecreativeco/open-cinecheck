// Gear handed over without a scan (labels not printed yet, or one torn): each line of a booking lists the pieces free
// now, and one press checks one out through scanOut itself. And a scan refused only because the booking has no room
// for it says what to add, so the page can offer "Add it and check it out" (scanOutAdding).
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { createBooking, freeToHandOver, scanOut, scanOutAdding, verifyLedger } from '../../src/lib/server/custody';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);
const code = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
let ada: number;
beforeEach(async () => {
	s = await openStore(await freshWhere('hand'));
	ada = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${new Date().toISOString()})`, s)).lastInsertRowid);
});

describe('handing gear over without a scan', () => {
	it('lists the free pieces of each line with their codes and serials, and leaves out what is out, in a kit or not in service', async () => {
		const cam = await modelId('Cinema camera body', 'Cameras', s);
		const [a, b, c, d] = await addItems(cam, 4, ['SN-1', '', '', ''], null, s);
		await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${c}`, s);
		const kit = await kitByName('Camera kit 1', s);
		await run(sql`UPDATE items SET kit_id = ${kit} WHERE id = ${d}`, s);
		const lens = await modelId('Prime lens', 'Lenses', s);
		await addItems(lens, 1, [], kit, s);
		const km = (await get<{ kit_model_id: number }>(sql`SELECT kit_model_id FROM kits WHERE id = ${kit}`, s))!.kit_model_id;
		const kitCode = (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code;
		const bk = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: cam }, qty: 2 }, { target: { kitModelId: km }, qty: 1 }], staffId: null }, s);
		if (!bk.ok) throw new Error('not booked');
		const lines = await s.query<{ id: number; model_id: number | null }>('SELECT id, model_id FROM booking_lines WHERE booking_id = ? ORDER BY id', [bk.id]);
		const camLine = lines.find((l) => l.model_id === cam)!.id, kitLine = lines.find((l) => l.model_id === null)!.id;
		let free = await freeToHandOver(bk.id, 8, s);
		expect(free[camLine].codes.map((x) => x.code).sort()).toEqual([await code(a), await code(b)].sort());
		const codeA = await code(a);
		expect(free[camLine].codes.find((x) => x.code === codeA)?.note).toBe('serial SN-1');
		expect(free[kitLine].codes).toEqual([{ code: kitCode, note: 'Camera kit 1' }]);
		// One press is a scan with that code: every check, then the piece leaves the list.
		const r = await scanOut(bk.id, free[camLine].codes[0].code, null, new Date(), s);
		expect(r.ok).toBe(true);
		free = await freeToHandOver(bk.id, 8, s);
		expect(free[camLine].codes).toHaveLength(1);
		// Past the limit, the list says how many more there are.
		const many = await freeToHandOver(bk.id, 0, s);
		expect(many[camLine]).toEqual({ codes: [], more: 1 });
		expect(await verifyLedger(s)).toEqual([]);
	});
});

describe('a scan refused only for want of room says what to add', () => {
	it('not on the booking, or its line full: addable names the model, and scanOutAdding adds one and checks it out', async () => {
		const cam = await modelId('Cinema camera body', 'Cameras', s);
		const act = await modelId('Action camera', 'Cameras', s);
		const [c1, c2] = await addItems(cam, 2, [], null, s);
		const [a1] = await addItems(act, 1, [], null, s);
		const bk = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: cam }, qty: 1 }], staffId: null }, s);
		if (!bk.ok) throw new Error('not booked');
		const not = await scanOut(bk.id, await code(a1), null, new Date(), s);
		expect(not.ok).toBe(false);
		expect(!not.ok && not.message).toContain('Action camera isn’t on this booking');
		expect(!not.ok && not.addable).toEqual({ target: { modelId: act, optionId: null }, name: 'Action camera', more: false });
		expect((await scanOut(bk.id, await code(c1), null, new Date(), s)).ok).toBe(true);
		const full = await scanOut(bk.id, await code(c2), null, new Date(), s);
		expect(!full.ok && full.addable).toMatchObject({ name: 'Cinema camera body', more: true });
		// Refusals that aren't about room offer nothing.
		await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${c2}`, s);
		const broken = await scanOutAdding(bk.id, await code(c2), null, new Date(), s);
		expect(broken.ok).toBe(false);
		expect(!broken.ok && broken.addable).toBeUndefined();
		// The offer itself: added and out in one press.
		const added = await scanOutAdding(bk.id, await code(a1), null, new Date(), s);
		expect(added).toMatchObject({ ok: true, added: true });
		expect((await get<{ qty: number }>(sql`SELECT qty FROM booking_lines WHERE booking_id = ${bk.id} AND model_id = ${act}`, s))?.qty).toBe(1);
		expect(await verifyLedger(s)).toEqual([]);
	});
});
