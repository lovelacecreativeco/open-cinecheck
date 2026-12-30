// Blank labels: printed before the gear is in the list, given to items and kits as they are added, and to nothing else.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { addPieces, makeKit } from '../../src/lib/server/gear-records';
import { blankSheets, codesIn, dropBlanks, isBlank, makeBlanks } from '../../src/lib/server/label-blanks';
import { labelsFor, scopeFrom } from '../../src/lib/server/label-data';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { addCode } from '../../src/lib/server/item-codes';
import { isItemCode } from '../../src/lib/item-code';
import { freshWhere } from '../fresh-db';

let s: Store, m: number;
const waiting = async () => Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM label_queue WHERE printed_at IS NULL`, s))!.n);
beforeEach(async () => {
	s = await openStore(await freshWhere('blanks'));
	useStore(s);
	m = await modelId('Headset', 'Audio', s);
});

describe('blank labels', () => {
	it('a sheet is made, printed as one, and each code is a real one that nothing else has', async () => {
		const a = await makeBlanks(30, null, s), b = await makeBlanks(2, null, s);
		expect(new Set([...a.codes, ...b.codes]).size).toBe(32);
		expect(a.codes.every(isItemCode)).toBe(true);
		expect(a.at).not.toBe(b.at);
		expect((await labelsFor(scopeFrom(new URLSearchParams({ blank: a.at })))).map((l) => l.code)).toEqual([...a.codes].sort());
		expect(await blankSheets(s)).toEqual([{ at: b.at, left: 2 }, { at: a.at, left: 30 }]);
		expect((await makeBlanks(5000, null, s)).codes.length).toBe(300);
		// An address that names no sheet prints nothing, never everything.
		expect(await labelsFor(scopeFrom(new URLSearchParams({ blank: '2020-01-01T00:00:00.000Z' })))).toEqual([]);
	});

	it('items take them in order with their serial numbers, and aren’t printed again', async () => {
		const { codes, at } = await makeBlanks(4, null, s);
		const r = await addPieces(m, { serials: ['S1', 'S2'], codes: codes.slice(0, 2) }, null, s);
		expect(r.ok).toBe(true);
		expect(await all(sql`SELECT code, serial FROM items ORDER BY id`, s)).toEqual([{ code: codes[0], serial: 'S1' }, { code: codes[1], serial: 'S2' }]);
		expect(await waiting()).toBe(0);
		expect(await blankSheets(s)).toEqual([{ at, left: 2 }]);
		// Without serials the labels say how many there are; one without a label still gets its own printed.
		expect(await addPieces(m, { count: 1, codes: [codes[2]] }, null, s)).toMatchObject({ ok: true });
		expect(await addPieces(m, { count: 1 }, null, s)).toMatchObject({ ok: true });
		expect(await waiting()).toBe(1);
		const kit = await makeKit({ name: 'Headset case 1', code: codes[3] }, null, s);
		expect(kit.ok).toBe(true);
		expect(await get(sql`SELECT code FROM kits`, s)).toEqual({ code: codes[3] });
		expect(await waiting()).toBe(1);
		expect(await blankSheets(s)).toEqual([]);
	});

	it('refused whole: twice the same, one already on something, one that isn’t ours, or not one for each', async () => {
		const { codes } = await makeBlanks(3, null, s);
		expect(await addPieces(m, { codes: [codes[0], codes[0]] }, null, s)).toMatchObject({ ok: false, field: 'codes', message: expect.stringMatching(/twice/) });
		expect(await addPieces(m, { codes: [codes[0], 'ABC123'] }, null, s)).toMatchObject({ ok: false, field: 'codes' });
		expect(await addPieces(m, { serials: ['A', 'B', 'C'], codes: codes.slice(0, 2) }, null, s)).toMatchObject({ ok: false, message: expect.stringMatching(/3 serial numbers and 2 labels/) });
		expect(await get(sql`SELECT count(*) AS n FROM items`, s)).toEqual({ n: 0 });
		expect((await blankSheets(s))[0].left).toBe(3);
		expect(await addPieces(m, { codes: [codes[0]] }, null, s)).toMatchObject({ ok: true });
		expect(await addPieces(m, { codes: [codes[0]] }, null, s)).toMatchObject({ ok: false });
		expect(await makeKit({ name: 'Case', code: codes[0] }, null, s)).toMatchObject({ ok: false, field: 'code' });
		expect(await get(sql`SELECT count(*) AS n FROM kits`, s)).toEqual({ n: 0 });
	});

	it('scanned before it is on anything it says it is blank; put on gear that is here already it isn’t blank any more', async () => {
		const { codes, at } = await makeBlanks(2, null, s);
		const who = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', '2026-12-01')`, s)).lastInsertRowid;
		await addPieces(m, { count: 1 }, null, s);
		const b = await createBooking({ borrowerId: Number(who), pickupAt: new Date(Date.now() - 1000), returnAt: new Date(Date.now() + 86_400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error();
		expect(await scanOut(b.id, codes[0], null, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/is a blank label/) });
		expect((await addCode({ itemId: 1 }, codes[0], '', null, s)).ok).toBe(true);
		expect(await isBlank(codes[0], s)).toBe(false);
		expect(await scanOut(b.id, codes[0], null, new Date(), s)).toMatchObject({ ok: true });
		expect(await dropBlanks(at, null, s)).toBe(1);
		expect(await dropBlanks(at, null, s)).toBe(0);
		expect(await scanOut(b.id, codes[1], null, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/No item or kit has/) });
	});

	it('reads what a scanner or a person puts in the box', () => {
		expect(codesIn(' ab2cde\nQ3K9ZZ, x y\n\n')).toEqual(['AB2CDE', 'Q3K9ZZ', 'X', 'Y']);
	});
});
