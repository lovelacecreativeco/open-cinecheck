// Locations (opencinecheck.com/docs/developers/core-and-plugins, step 4): one flat list; an item has one or none. Made by name, renamed and
// removed on Settings; the Items sheet reads, writes and undoes them.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { addLocation, locationId, locations, moveLocation, placeLocation, removeLocation, renameLocation } from '../../src/lib/server/locations';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-loc'));
	useStore(s);
});
const placeOf = async (code: string) => (await get<{ name: string | null }>(sql`SELECT l.name FROM items i LEFT JOIN locations l ON l.id = i.location_id WHERE i.code = ${code}`, s))?.name ?? null;

describe('locations', () => {
	it('are made once by name, renamed, and removed leaving their items with none', async () => {
		const a = await locationId('Cage A', null, s);
		expect(await locationId(' cage a ', null, s)).toBe(a);
		expect(await locationId('', null, s)).toBeNull();
		expect(await addLocation('CAGE A', null, s)).toEqual({ ok: false, message: 'There is a location called CAGE A already.' });
		const b = await addLocation('Room 104', null, s);
		if (!b.ok) throw new Error();
		expect(await renameLocation(b.id, 'cage a', null, s)).toMatchObject({ ok: false });
		expect(await renameLocation(b.id, 'Room 105', null, s)).toEqual({ ok: true });
		expect((await locations(s)).map((l) => l.name)).toEqual(['Cage A', 'Room 105']);
		expect(await removeLocation(a!, null, s)).toBe(0);
		expect(await removeLocation(a!, null, s)).toBeNull();
	});

	it('stand A to Z until somebody sets an order to walk them in; a new one then goes last', async () => {
		for (const n of ['Vault', 'Cage A', 'Room 104']) await addLocation(n, null, s);
		const names = async () => (await locations(s)).map((l) => l.name);
		expect(await names()).toEqual(['Cage A', 'Room 104', 'Vault']);
		const vault = (await locationId('Vault', null, s))!;
		expect(await moveLocation(vault, true, null, s)).toBe(true);
		expect(await names()).toEqual(['Cage A', 'Vault', 'Room 104']);
		expect(await moveLocation(vault, true, null, s)).toBe(true);
		expect(await moveLocation(vault, true, null, s)).toBe(false);
		await addLocation('Aisle 1', null, s);
		expect(await names()).toEqual(['Vault', 'Cage A', 'Room 104', 'Aisle 1']);
		expect(await moveLocation(9999, false, null, s)).toBe(false);
	});

	it('removing one takes it off exactly its own items, which stay', async () => {
		const a = (await locationId('Cage A', null, s))!, b = (await locationId('Cage B', null, s))!;
		const ids = await addItems(await modelId('Tripod', 'Grip', s), 3, [], null, s);
		await run(sql`UPDATE items SET location_id = ${a} WHERE id <> ${ids[2]}`, s);
		await run(sql`UPDATE items SET location_id = ${b} WHERE id = ${ids[2]}`, s);
		expect(await locations(s)).toEqual([{ id: a, name: 'Cage A', items: 2, counted: 0 }, { id: b, name: 'Cage B', items: 1, counted: 0 }]);
		expect(await removeLocation(a, null, s)).toBe(2);
		expect((await all<{ l: number | null }>(sql`SELECT location_id AS l FROM items ORDER BY id`, s)).map((r) => r.l)).toEqual([null, null, b]);
		// A name with nothing in it, or too much, is refused and changes nothing.
		expect(await renameLocation(b, '  ', null, s)).toEqual({ ok: false, message: 'Write the location’s name.' });
		expect(await addLocation('x'.repeat(81), null, s)).toMatchObject({ ok: false });
		expect(await addLocation('x'.repeat(80), null, s)).toMatchObject({ ok: true });
		expect(await renameLocation(a, 'Cage C', null, s)).toEqual({ ok: false, message: 'That location was removed.' });
		// Its own name written another way is a rename, not a clash.
		expect(await renameLocation(b, 'CAGE B', null, s)).toEqual({ ok: true });
	});

	it('come in on the Items sheet, go out in its export, and Undo takes the new ones off', async () => {
		const csv = 'model,code,location\nTripod,TR-1,Cage A\nTripod,TR-2,\n';
		const plan = await checkSheet('items', csv, null, new Date(), s);
		expect(plan.problems).toEqual([]);
		expect(plan.also).toContain('1 location (Cage A)');
		const r = await applySheet('items', csv, plan.print, null, new Date(), s);
		if (!r.ok) throw new Error();
		expect(await placeOf('TR-1')).toBe('Cage A');
		expect(await placeOf('TR-2')).toBeNull();
		const out = await exportSheet('items', s);
		expect(out.split('\r\n')[0]).toContain(',kit_main,location,other_codes,notes');
		expect(await checkSheet('items', out, null, new Date(), s)).toMatchObject({ changed: 0, added: 0 });

		// A change, and a dash to empty it.
		const moved = 'code,location\nTR-1,Cage B\nTR-2,-\n';
		const p2 = await checkSheet('items', moved, null, new Date(), s);
		expect(p2.rows[0]).toMatchObject({ action: 'change', changes: ['location Cage A → Cage B'] });
		const r2 = await applySheet('items', moved, p2.print, null, new Date(), s);
		if (!r2.ok) throw new Error();
		expect(await placeOf('TR-1')).toBe('Cage B');
		await undoSheet(r2.id, null, new Date(), s);
		expect(await placeOf('TR-1')).toBe('Cage A');
		expect((await all<{ name: string }>(sql`SELECT name FROM locations ORDER BY name`, s)).map((x) => x.name)).toEqual(['Cage A']);
	});
});

it('one is put at a place by number; a place there isn’t changes nothing', async () => {
	useStore(s);
	for (const n of ['A', 'B', 'C', 'D']) await addLocation(n, null, s);
	const names = async () => (await locations(s)).map((l) => l.name).join('');
	const d = (await locationId('D', null, s))!;
	expect(await placeLocation(d, 2, null, s)).toBe(true);
	expect(await names()).toBe('ADBC');
	for (const p of [2, 0, 5, 1.5, NaN]) expect(await placeLocation(d, p, null, s)).toBe(false);
	expect(await placeLocation(d, 4, null, s)).toBe(true);
	expect(await names()).toBe('ABCD');
});
