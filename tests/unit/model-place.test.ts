// Where counted stock and kits are kept: a counted model has a location of its own, a kit is where its pieces are.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { changeKit, changeModel, makeKit, makeModel } from '../../src/lib/server/gear-records';
import { kitPlaces, locationId, locations, removeLocation } from '../../src/lib/server/locations';
import { modelsLike } from '../../src/lib/server/gear-narrow';
import { convertModel } from '../../src/lib/server/stock';
import { createBooking } from '../../src/lib/server/custody';
import { gearList } from '../../src/lib/server/gear-lists';
import { gearGroups, setGroupBy } from '../../src/lib/server/gear-groups';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { freshWhere } from '../fresh-db';

let s: Store, bags: number;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-place'));
	useStore(s);
	const r = await makeModel({ name: 'Sandbag', category: 'Grip', tracking: 'bulk', count: 20 }, null, s);
	if (!r.ok) throw new Error(r.message);
	bags = r.id;
});
const place = async (id = bags) => (await get<{ name: string | null }>(sql`SELECT l.name FROM models m LEFT JOIN locations l ON l.id = m.location_id WHERE m.id = ${id}`, s))!.name;
const kitWith = async (name: string, n: number) => {
	const k = await makeKit({ name }, null, s);
	if (!k.ok) throw new Error(k.message);
	const ids = await addItems(await modelId('Lamp', 'Lights', s), n, [], null, s);
	await run(sql`UPDATE items SET kit_id = ${k.id} WHERE id IN (${sql.join(ids)})`, s);
	return { id: k.id, ids };
};

describe('counted stock', () => {
	it('is kept at one location, by name; a labeled model has none of its own', async () => {
		expect(await changeModel(bags, { location: 'Cage A' }, null, s)).toMatchObject({ ok: true });
		expect(await place()).toBe('Cage A');
		expect(await locations(s)).toMatchObject([{ name: 'Cage A', items: 0, counted: 1 }]);
		// Left out, it stays; empty takes it off.
		await changeModel(bags, { name: 'Sand bag' }, null, s);
		expect(await place()).toBe('Cage A');
		await changeModel(bags, { location: ' ' }, null, s);
		expect(await place()).toBeNull();
		const tripod = await modelId('Tripod', 'Grip', s);
		expect(await changeModel(tripod, { location: 'Cage A', name: 'Sticks' }, null, s)).toMatchObject({ ok: false, field: 'location' });
		expect(await get(sql`SELECT name FROM models WHERE id = ${tripod}`, s)).toEqual({ name: 'Tripod' });
		expect(await changeModel(bags, { location: 'x'.repeat(81) }, null, s)).toMatchObject({ ok: false, field: 'location' });
	});

	it('removing the location leaves it with none', async () => {
		await changeModel(bags, { location: 'Cage A' }, null, s);
		expect(await removeLocation((await locationId('Cage A', null, s))!, null, s)).toBe(1);
		expect(await place()).toBeNull();
	});

	it('says where on a pull list, groups by it, and can be listed by it', async () => {
		await changeModel(bags, { location: 'Cage A' }, null, s);
		const who = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada', 'ada@example.org', '2026-01-01')`, s)).lastInsertRowid;
		const at = (h: number) => new Date(Date.now() + h * 3_600_000);
		const b = await createBooking({ borrowerId: Number(who), pickupAt: at(24), returnAt: at(48), lines: [{ target: { modelId: bags }, qty: 4 }], staffId: null }, s);
		if (!b.ok) throw new Error(JSON.stringify(b));
		expect((await gearList(b.id, 'pull', {}, s))!.groups.flatMap((g) => g.rows).map((r) => [r.name, r.where])).toEqual([['Sandbag', 'Cage A']]);
		await setGroupBy('location', s);
		expect((await gearGroups([{ modelId: bags }], s))[0].name).toBe('Cage A');
		const id = String(await locationId('Cage A', null, s));
		const list = await modelsLike(new URLSearchParams({ location: id }), s);
		expect(await all(sql`SELECT m.name ${list.from} WHERE ${list.where}`, s)).toEqual([{ name: 'Sandbag' }]);
		expect(list.narrow.find((x) => x.name === 'location')?.value).toBe(id);
	});

	it('keeps its place when its pieces get labels, and back again', async () => {
		await changeModel(bags, { location: 'Cage A' }, null, s);
		expect(await convertModel(bags, 'serial', null, s)).toMatchObject({ ok: true });
		expect(await place()).toBeNull();
		expect(await all(sql`SELECT DISTINCT l.name FROM items i LEFT JOIN locations l ON l.id = i.location_id WHERE i.model_id = ${bags}`, s)).toEqual([{ name: 'Cage A' }]);
		// Most of them are in Cage B now.
		await run(sql`UPDATE items SET location_id = ${await locationId('Cage B', null, s)} WHERE model_id = ${bags} AND id % 4 <> 0`, s);
		expect(await convertModel(bags, 'bulk', null, s)).toMatchObject({ ok: true });
		expect(await place()).toBe('Cage B');
	});

	it('goes out and comes in on the Models sheet; Undo puts the old one back; a labeled model’s is left out and said', async () => {
		await changeModel(bags, { location: 'Cage A' }, null, s);
		await modelId('Tripod', 'Grip', s);
		const out = await exportSheet('models', s);
		expect(out.split('\r\n')[0]).toMatch(/,options,stock_location(,|$)/);
		expect(out).toMatch(/Sandbag.*,Cage A(,|\r|$)/m);
		expect(await checkSheet('models', out, null, new Date(), s)).toMatchObject({ added: 0, changed: 0, problems: [] });
		const csv = 'name,kept,on_hand,stock_location\nSandbag,,,Cage B\nTripod,,,Cage C\nClamp,counted,8,Cage B\nGel,items,,Cage C\n';
		const p = await checkSheet('models', csv, null, new Date(), s);
		expect(p.problems).toEqual([]);
		expect(p.rows[0]).toMatchObject({ action: 'change', changes: ['location Cage A → Cage B'] });
		expect(p.rows.filter((r) => /its location is left out/.test(r.what)).map((r) => r.line)).toEqual([3, 5]);
		const r = await applySheet('models', csv, p.print, null, new Date(), s);
		if (!r.ok) throw new Error();
		expect(await place()).toBe('Cage B');
		expect(await undoSheet(r.id, null, new Date(), s)).toMatchObject({ kept: 0 });
		expect(await place()).toBe('Cage A');
		expect((await locations(s)).map((l) => l.name)).toEqual(['Cage A']);
	});
});

describe('a kit', () => {
	it('is put somewhere with every piece in it, and an empty one can’t be', async () => {
		const k = await kitWith('Lamp kit 1', 3);
		expect(await changeKit(k.id, { location: 'Shelf 2' }, null, s)).toMatchObject({ ok: true });
		expect(await kitPlaces([k.id], s)).toEqual({ [k.id]: ['Shelf 2'] });
		await run(sql`UPDATE items SET location_id = ${await locationId('Shelf 3', null, s)} WHERE id = ${k.ids[0]}`, s);
		expect((await kitPlaces([k.id], s))[k.id].sort()).toEqual(['Shelf 2', 'Shelf 3']);
		// What is lost isn't on a shelf: it isn't moved, nor asked.
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${k.ids[0]}`, s);
		await changeKit(k.id, { location: 'Shelf 4' }, null, s);
		expect(await kitPlaces([k.id], s)).toEqual({ [k.id]: ['Shelf 4'] });
		await changeKit(k.id, { location: '' }, null, s);
		expect(await kitPlaces([k.id], s)).toEqual({});
		const none = await makeKit({ name: 'Empty 1' }, null, s);
		if (!none.ok) throw new Error();
		// Refused whole: the new name isn't kept either.
		expect(await changeKit(none.id, { name: 'Other', location: 'Shelf 2' }, null, s)).toMatchObject({ ok: false, field: 'location' });
		expect(await get(sql`SELECT name FROM kits WHERE id = ${none.id}`, s)).toEqual({ name: 'Empty 1' });
	});

	it('that is saved where it is already isn’t a change', async () => {
		const k = await kitWith('Lamp kit 1', 2);
		await changeKit(k.id, { location: 'Shelf 2' }, null, s);
		await changeKit(k.id, { location: 'shelf 2' }, null, s);
		expect(await get(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'kit_location'`, s)).toEqual({ n: 1 });
	});
});
