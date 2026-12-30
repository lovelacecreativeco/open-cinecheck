// The Items and Models lists by their address: each filter, the order both ways, and "Change all that match", which must
// mean the rows of the list and no others.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { ALL_MAX, itemsLike, meantIds, modelsLike } from '../../src/lib/server/gear-narrow';
import { listOf, sortedAs, sortHref } from '../../src/lib/narrow';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setPluginSource } from '../../src/lib/server/plugins';
import { freshWhere } from '../fresh-db';

let s: Store, camera: number, lens: number, shelf: number;
const now = new Date('2027-03-01T18:00:00Z');
const at = (q: string) => new URLSearchParams(q);
const items = async (q: string) => { const l = await itemsLike(at(q), now, s); return (await all<{ code: string }>(sql`SELECT i.code ${l.from} WHERE ${l.where} ORDER BY ${l.order}`, s)).map((r) => r.code); };
const models = async (q: string) => { const l = await modelsLike(at(q), s); return (await all<{ name: string }>(sql`SELECT * FROM (SELECT m.id, m.name, c.name AS category, 0 AS in_service, 0 AS in_kits, 0 AS "out" ${l.from} WHERE ${l.where}) AS listed ORDER BY ${l.order}`, s)).map((r) => r.name); };
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-narrow'));
	useStore(s);
	setPluginSource(() => []);
	camera = await modelId('Camera A', 'Cameras', s);
	lens = await modelId('Zoom 24', 'Lenses', s);
	await addItems(camera, 3, [], null, s);
	await addItems(lens, 2, [], null, s);
	shelf = Number((await run(sql`INSERT INTO locations (name) VALUES ('Shelf 1')`, s)).lastInsertRowid);
	const rows = await all<{ id: number }>(sql`SELECT id FROM items ORDER BY id`, s);
	for (const [i, r] of rows.entries()) await run(sql`UPDATE items SET code = ${`A0000${i + 1}`}, serial = ${i < 2 ? `S${9 - i}` : ''} WHERE id = ${r.id}`, s);
	await run(sql`UPDATE items SET location_id = ${shelf} WHERE id = ${rows[1].id} OR id = ${rows[3].id}`, s);
	await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${rows[4].id}`, s);
});

describe('the items list', () => {
	it('keeps what each filter says, and all of them together', async () => {
		const cat = (await all<{ id: number }>(sql`SELECT id FROM categories WHERE name = 'Lenses'`, s))[0].id;
		expect(await items('')).toHaveLength(5);
		expect(await items(`category=${cat}`)).toEqual(['A00004', 'A00005']);
		expect(await items(`location=${shelf}`)).toEqual(['A00002', 'A00004']);
		expect(await items(`location=${shelf}&category=${cat}`)).toEqual(['A00004']);
		expect(await items('status=maintenance')).toEqual(['A00005']);
		expect([(await items('kit=in')).length, (await items('kit=loose')).length]).toEqual([0, 5]);
		// Words that mean nothing change nothing.
		expect(await items('kit=x&location=abc&sort=password_hash')).toHaveLength(5);
	});
	it('sorts both ways, with what isn’t filled in last either way', async () => {
		expect(await items('sort=serial')).toEqual(['A00002', 'A00001', 'A00003', 'A00004', 'A00005']);
		expect(await items('sort=-serial')).toEqual(['A00001', 'A00002', 'A00003', 'A00004', 'A00005']);
		expect((await items('sort=-code'))[0]).toBe('A00005');
	});
	it('the API narrows the same way', async () => {
		const boss = Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES ('a@example.org', 'x', 'Sam', 'admin', ${now.toISOString()})`, s)).lastInsertRowid);
		const ask = async (o: Record<string, unknown>) => ((await coreFor(boss, s).operate!('listItems', o, boss)) as { data: Array<{ code: string }> }).data.map((x) => x.code);
		expect(await ask({ location_id: shelf })).toEqual(['A00002', 'A00004']);
		expect(await ask({ location_id: shelf, category_id: 2 })).toHaveLength(1);
		expect([(await ask({ kit: 'in' })).length, (await ask({ kit: 'loose' })).length]).toEqual([0, 5]);
	});
});

describe('the models list', () => {
	it('narrows and sorts', async () => {
		expect(await models('')).toEqual(['Camera A', 'Zoom 24']);
		expect(await models('sort=-name')).toEqual(['Zoom 24', 'Camera A']);
		expect(await models('tracking=bulk')).toEqual([]);
		expect(await models('q=zoom')).toEqual(['Zoom 24']);
	});
});

describe('change all that match', () => {
	it('means the rows of the list, not the ticks, and the ticks alone without it', async () => {
		const ids = async (q: string) => { const l = await itemsLike(at(q), now, s); return (await all<{ id: number }>(sql`SELECT i.id ${l.from} WHERE ${l.where} ORDER BY i.id`, s)).map((r) => Number(r.id)); };
		expect(await meantIds('item', form({ matching: `location=${shelf}` }), [1], now, s)).toEqual({ ids: await ids(`location=${shelf}`) });
		expect(await meantIds('item', form({}), [1], now, s)).toEqual({ ids: [1] });
		expect(await meantIds('model', form({ matching: 'q=zoom' }), [], now, s)).toEqual({ ids: [lens] });
	});
	it('says so when there are too many, and changes none', async () => {
		await addItems(camera, 500, [], null, s);
		expect(await meantIds('item', form({ matching: '' }), [1], now, s)).toEqual({ problem: expect.stringContaining(`More than ${ALL_MAX}`) });
	});
});

describe('its address', () => {
	it('a heading sorts, turns it round, then puts it back, and keeps the filters', () => {
		const u = (q: string) => new URL(`http://x/admin/items${q}`);
		expect(sortHref(u('?location=3&more=50'), 'code')).toBe('?location=3&sort=code');
		expect(sortHref(u('?location=3&sort=code'), 'code')).toBe('?location=3&sort=-code');
		expect(sortHref(u('?sort=-code'), 'code')).toBe('/admin/items');
		expect([sortedAs('code', 'code'), sortedAs('-code', 'code'), sortedAs('due', 'code')]).toEqual(['ascending', 'descending', undefined]);
		expect(String(listOf(u('?/bulk=&q=&location=3')))).toBe('location=3');
	});
});
