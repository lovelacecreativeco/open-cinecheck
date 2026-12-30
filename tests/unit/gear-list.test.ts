// The program's own list of gear for visitors (/gear, src/lib/server/gear-list.ts): what the program has at least one of,
// by name and kind with a picture, and never how many, where or who. It is off until turned on, and a plugin that has
// /gear for its own page comes first. Runs on SQLite, and on Postgres with TEST_PG set.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { modelId } from '../../src/lib/server/catalog';
import { openStore, run, useStore } from '../../src/lib/server/db';
import { favorites, findGear, kindsOf, publicGear, SETS } from '../../src/lib/server/gear-list';
import { addPicture } from '../../src/lib/server/pictures';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { ownGearList, pluginHasGear, saveHome, siteMenu, type HomeInput } from '../../src/lib/server/site';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

describe('gear for visitors', async () => {
	const s = await openStore(await freshWhere('gearlist'));
	useStore(s);
	const at = '2026-12-01T10:00:00.000Z';
	const item = async (code: string, model: number, status: string) => run(sql`INSERT INTO items (code, model_id, status, notes, created_at) VALUES (${code}, ${model}, ${status}, 'Shelf 9, Ada has it', ${at})`, s);
	const tripod = await modelId('Tripod', 'Support', s), boom = await modelId('Boom pole', 'Audio', s), gone = await modelId('Old deck', 'Audio', s), never = await modelId('Wish list lens', 'Lenses', s), loose = await modelId('Odd bracket', '', s);
	await item('T-1', tripod, 'in_service');
	await item('T-2', tripod, 'in_service');
	await item('B-1', boom, 'maintenance');
	await item('D-1', gone, 'retired');
	await item('O-1', loose, 'in_service');
	void never;

	it('what it has at least one of, being repaired or not; nothing retired, and nothing only written down', async () => {
		const g = await publicGear(s);
		expect(g.map((x) => [x.kindName, x.name])).toEqual([['Audio', 'Boom pole'], ['Support', 'Tripod'], ['Other', 'Odd bracket']]);
	});
	it('says a name, a kind and a picture, and nothing else', async () => {
		const g = await publicGear(s);
		for (const x of g) expect(Object.keys(x).sort()).toEqual(['key', 'kind', 'kindName', 'name', 'picture']);
		expect(JSON.stringify(g)).not.toMatch(/T-1|Shelf|Ada|in_service|maintenance/);
	});
	it('counted stock is there while some is on hand, and a kit while one is in use', async () => {
		const tape = await modelId('Gaffer tape', 'Support', s);
		await run(sql`UPDATE models SET on_hand = 3 WHERE id = ${tape}`, s);
		await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Interview kit', ${at})`, s);
		expect((await publicGear(s)).map((x) => x.name)).toEqual(['Boom pole', 'Gaffer tape', 'Tripod', 'Odd bracket']);
		const id = (await pluginDb(s).get<{ id: number }>(`SELECT id FROM kit_models`))!.id;
		await run(sql`INSERT INTO kits (code, name, kit_model_id, status, created_at) VALUES ('K-1', 'Interview kit 1', ${id}, 'in_service', ${at})`, s);
		expect((await publicGear(s)).at(-1)).toMatchObject({ name: 'Interview kit', kind: SETS, kindName: 'Kits' });
	});
	it('each kind once; a search is every word, in the name or the kind', async () => {
		const g = await publicGear(s), kinds = kindsOf(g);
		expect(kinds.map((k) => k.label)).toEqual(['Audio', 'Support', 'Other', 'Kits']);
		expect(findGear(g, '', '').length).toBe(g.length);
		expect(findGear(g, 'pole AUDIO', '').map((x) => x.name)).toEqual(['Boom pole']);
		expect(findGear(g, 'pole support', '')).toEqual([]);
		expect(findGear(g, 'tape', kinds[0].value)).toEqual([]);
		expect(findGear(g, '', kinds[1].value).map((x) => x.name)).toEqual(['Gaffer tape', 'Tripod']);
	});
	it('with its main picture, and a kind has the first picture in it', async () => {
		await run(sql`INSERT INTO staff (email, name, role, password_hash, created_at) VALUES ('a@example.org', 'Ada', 'admin', 'x', ${at})`, s);
		const staff = Number((await pluginDb(s).get<{ id: number }>(`SELECT id FROM staff`))!.id);
		const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
		expect(await addPicture({ kind: 'model', id: tripod }, png, 'A tripod', staff, s)).toMatchObject({ ok: true });
		const g = await publicGear(s), of = (n: string) => g.find((x) => x.name === n)!.picture;
		expect(of('Tripod')).toMatchObject({ src: expect.stringMatching(/^\/pictures\//), w: 1, h: 1 });
		expect(of('Gaffer tape')).toBeNull();
		// A kit with no picture of its own shows something that is in it, while that is in use.
		const inKit = async (status: string) => { await run(sql`UPDATE items SET kit_id = (SELECT id FROM kits), status = ${status} WHERE code = 'T-2'`, s); return (await publicGear(s)).at(-1)!.picture?.src; };
		expect([await inKit('lost'), await inKit('in_service')]).toEqual([undefined, of('Tripod')!.src]);
		await run(sql`UPDATE items SET kit_id = NULL WHERE code = 'T-2'`, s);
		// Gaffer tape comes first in its kind and has none: the kind has the tripod's.
		expect(kindsOf(g).map((k) => [k.label, !!k.picture])).toEqual([['Audio', false], ['Support', true], ['Other', false], ['Kits', false]]);
	});
	it('the picture for the top of the page is of what is borrowed most', async () => {
		const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
		expect(await addPicture({ kind: 'model', id: boom }, png, 'A boom pole', 1, s)).toMatchObject({ ok: true });
		const g = await publicGear(s), src = (n: string) => g.find((x) => x.name === n)!.picture!.src, tops = async () => (await favorites(g, s)).map((x) => x.src);
		expect(await tops()).toEqual([src('Boom pole'), src('Tripod')]);
		await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Cy', ${at})`, s);
		await run(sql`INSERT INTO bookings (borrower_id, status, pickup_at, return_at, created_at) SELECT id, 'reserved', ${at}, '2026-12-02T10:00:00.000Z', ${at} FROM borrowers`, s);
		await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) SELECT id, ${tripod}, 1 FROM bookings`, s);
		expect(await tops()).toEqual([src('Tripod'), src('Boom pole')]);
	});
	it('off until turned on, off with the home page, and a plugin with /gear comes first', async () => {
		const visit = { url: new URL('http://x.test/') };
		const h: HomeInput = { on: true, headline: '', words: '', notice: '', address: '', phone: '', email: '', steps: [], showSteps: true, showGear: false, showList: false, keep: 'middle', photoAlt: '' };
		const shop: Plugin = { id: 'kiosque', name: 'Kiosque', description: '', version: 1, migrations: [], addresses: { '/gear': 'shop' }, public: { shop: { load: () => ({ title: 'Shop', blocks: [] }) } } };
		setPluginSource(() => [shop]);
		expect(await ownGearList(s)).toBe(false);
		await saveHome({ ...h, showList: true }, null, s);
		expect(await ownGearList(s)).toBe(true);
		expect((await siteMenu(visit)).map((l) => l.href)).toEqual(['/gear']);
		await saveHome({ ...h, on: false, showList: true }, null, s);
		expect(await ownGearList(s)).toBe(false);
		await saveHome({ ...h, showList: true }, null, s);
		await setEnabled('kiosque', true, null, s);
		expect([await pluginHasGear(s), await ownGearList(s), (await siteMenu(visit)).length]).toEqual([true, false, 0]);
		await setEnabled('kiosque', false, null, s);
		expect(await ownGearList(s)).toBe(true);
	});
});
