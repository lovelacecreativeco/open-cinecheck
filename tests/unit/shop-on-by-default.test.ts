// All gear is on the shop until somebody takes it off: a tick that starts on (`default: true` on a yes-or-no field), read
// the same by the gear's page, its list, its filter, bulk edit, the sheet and the shop.
import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { combineGear } from '../../src/lib/server/combine-gear';
import { modelsLike } from '../../src/lib/server/gear-narrow';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { fieldViews, readFields, saveFields, setField, writeFields } from '../../src/lib/server/record-fields';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { pricing } from '../../src/plugins/pricing/index';
import { products, shopOpen, storefront } from '../../src/plugins/storefront/index';
import { freshWhere } from '../fresh-db';

const AT = '2027-01-01T00:00:00.000Z', NAME = 'f_storefront__online';
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};
const names = async (s: Store) => (await products(pluginDb(s))).map((p) => p.name);
const said = async (s: Store) => (await all<{ action: string }>(sql`SELECT action FROM audit_log WHERE action LIKE 'storefront_%listed' ORDER BY id`, s)).map((r) => r.action);
const kept = async (s: Store) => (await all<{ value: string }>(sql`SELECT value FROM record_fields WHERE plugin = 'storefront' AND field = 'online' ORDER BY entity_id`, s)).map((r) => r.value);

async function setup(name: string) {
	const s = await openStore(await freshWhere(name));
	setPluginSource(() => [storefront]);
	await setEnabled('storefront', true, null, s);
	const camera = await modelId('Camera', 'Cameras', s), tripod = await modelId('Tripod', 'Grip', s);
	await addItems(camera, 2, [], null, s);
	await addItems(tripod, 1, [], null, s);
	return { s, camera, tripod };
}

describe('gear on the shop by default', () => {
	it('is there as soon as there is some to rent, and not before', async () => {
		const s = await openStore(await freshWhere('shop-default'));
		setPluginSource(() => [storefront]);
		await setEnabled('storefront', true, null, s);
		const open = () => shopOpen({ db: pluginDb(s), core: coreFor(null, s) });
		const m = await modelId('Camera', 'Cameras', s);
		expect([await names(s), await open()]).toEqual([[], false]);
		await addItems(m, 1, [], null, s);
		expect([await names(s), await open()]).toEqual([['Camera'], true]);
		// Being repaired it is still the shop's gear; gone for good it isn't.
		await run(sql`UPDATE items SET status = 'maintenance'`, s);
		expect(await names(s)).toEqual(['Camera']);
		await run(sql`UPDATE items SET status = 'lost'`, s);
		expect([await names(s), await open()]).toEqual([[], false]);
		// In a kit it goes out with the kit: the kit is what customers see.
		await run(sql`UPDATE items SET status = 'in_service'`, s);
		const km = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Camera kit', ${AT})`, s)).lastInsertRowid);
		const k = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${km}, 'KKKKK1', 'Camera kit A', ${AT})`, s)).lastInsertRowid);
		expect(await names(s)).toEqual(['Camera']);
		await run(sql`UPDATE items SET kit_id = ${k}`, s);
		expect(await names(s)).toEqual(['Camera kit']);
		await run(sql`UPDATE kits SET status = 'retired'`, s);
		expect(await names(s)).toEqual([]);
		// Counted stock.
		await run(sql`INSERT INTO models (name, created_at, tracking, on_hand) VALUES ('Sandbag', ${AT}, 'bulk', 12), ('Gaffer tape', ${AT}, 'bulk', 0)`, s);
		expect(await names(s)).toEqual(['Sandbag']);
	});

	it('comes off with the tick on its page, and goes back with it; a save that changes nothing says nothing', async () => {
		const { s, camera } = await setup('shop-tick');
		const view = async () => (await fieldViews('model', camera, 'admin', s)).find((f) => f.name === NAME)!;
		expect(await view()).toMatchObject({ value: 'yes', shown: 'Yes', type: 'yesno' });
		const save = (on: boolean) => saveFields('model', camera, form(on ? { [NAME]: 'yes' } : {}), 'admin', null, s, 'storefront');
		expect((await save(true)).changed).toBe(0);
		expect([await kept(s), await said(s)]).toEqual([[], []]);
		// An unticked tick sends nothing: that is a no.
		expect((await save(false)).changed).toBe(1);
		expect(await view()).toMatchObject({ value: 'no', shown: 'No' });
		expect([await names(s), await kept(s), await said(s)]).toEqual([['Tripod'], ['0'], ['storefront_unlisted']]);
		expect((await save(false)).changed).toBe(0);
		expect((await save(true)).changed).toBe(1);
		expect([await names(s), await said(s)]).toEqual([['Camera', 'Tripod'], ['storefront_unlisted', 'storefront_listed']]);
		// The API's way, with an empty value a no, and nobody but an administrator.
		for (const v of ['no', '']) {
			await setField('model', camera, 'On the shop', 'yes', 'admin', null, s);
			expect(await setField('model', camera, 'On the shop', v, 'admin', null, s)).toEqual({ ok: true });
			expect(await names(s), v || 'empty').toEqual(['Tripod']);
		}
		expect(await setField('model', camera, 'On the shop', 'yes', 'staff', null, s)).toMatchObject({ ok: false });
		expect(await coreFor(null, s).fieldValues!('model', [camera, 2], [NAME])).toEqual({ [camera]: { [NAME]: 'No' }, 2: { [NAME]: 'Yes' } });
	});

	it('many at once, by No or by Empty, and the list shows which are off', async () => {
		const { s, camera, tripod } = await setup('shop-bulk');
		const change = async (ids: number[], o: Record<string, string>) => writeFields('model', ids, await readFields('model', form(o), 'admin', true, s), s);
		const off = async (v: string) => {
			const l = await modelsLike(new URLSearchParams({ [NAME]: v }), s);
			return (await all<{ name: string }>(sql`SELECT m.name ${l.from} WHERE ${l.where} ORDER BY m.name`, s)).map((r) => r.name);
		};
		expect([await off('yes'), await off('no')]).toEqual([['Camera', 'Tripod'], []]);
		expect(await change([camera, tripod], { [NAME]: '' })).toBe(0);
		expect(await change([camera, tripod], { [NAME]: 'no' })).toBe(2);
		expect([await off('yes'), await off('no'), await names(s)]).toEqual([[], ['Camera', 'Tripod'], []]);
		expect(await change([camera, tripod], { [NAME]: 'yes' })).toBe(2);
		expect(await change([tripod], { [`${NAME}__clear`]: 'yes' })).toBe(1);
		expect([await off('yes'), await off('no')]).toEqual([['Camera'], ['Tripod']]);
	});

	it('the sheet says yes and no, reads them back, and its Undo puts back what was', async () => {
		const { s } = await setup('shop-sheet');
		expect(await exportSheet('models', s)).toMatch(/Camera.*yes/);
		const give = async (csv: string) => {
			const p = await checkSheet('models', csv, null, new Date(), s);
			expect(p.problems).toEqual([]);
			return (await applySheet('models', csv, p.print, null, new Date(), s)) as { ok: boolean; id: number };
		};
		const r = await give('name,on_the_shop\nCamera,no\nTripod,yes\n');
		expect([await names(s), await kept(s)]).toEqual([['Tripod'], ['0']]);
		expect(await exportSheet('models', s)).toMatch(/Camera.*no/);
		expect(await undoSheet(r.id, null, new Date(), s)).toMatchObject({ restored: 1, kept: 0 });
		expect([await names(s), await kept(s)]).toEqual([['Camera', 'Tripod'], []]);
		await give('name,on_the_shop\nCamera,-\n');
		expect(await names(s)).toEqual(['Tripod']);
	});

	it('two made one: the kept one’s answer stands, on or off', async () => {
		const { s, camera, tripod } = await setup('shop-combine');
		await setField('model', tripod, 'On the shop', 'no', 'admin', null, s);
		expect((await combineGear('model', camera, tripod, null, null, [], s)).ok).toBe(true);
		expect(await names(s)).toEqual(['Camera']);
		const lens = await modelId('Lens', 'Lenses', s);
		await addItems(lens, 1, [], null, s);
		await setField('model', lens, 'On the shop', 'no', 'admin', null, s);
		expect((await combineGear('model', lens, camera, null, null, [], s)).ok).toBe(true);
		expect(await names(s)).toEqual([]);
	});

	it('where the shop was here already, gear nobody had put on it stays off after the update', async () => {
		const s = await openStore(await freshWhere('shop-was-here')), db = pluginDb(s);
		setPluginSource(() => [{ ...storefront, migrations: storefront.migrations.slice(0, 8) }]);
		await setEnabled('storefront', true, null, s);
		const on = await modelId('Camera', 'Cameras', s), not = await modelId('Tripod', 'Grip', s);
		for (const m of [on, not]) await addItems(m, 1, [], null, s);
		await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Light kit', ${AT})`, s);
		await db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '1' FROM models WHERE id = ?`, on);
		// A deleted model of the same number had been on the shop, and left its answer: it is not this one's.
		await db.run(`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('storefront', 'online', 'model', ?, '2020-01-01T00:00:00.000Z', '1')`, not);
		setPluginSource(() => [storefront]);
		await setEnabled('storefront', true, null, s);
		expect(await names(s)).toEqual(['Camera']);
		// What the shop says: nothing of what is off and has no words.
		expect(await db.all('SELECT target FROM p_storefront_products')).toEqual([{ target: `m${on}` }]);
		// New gear is on it.
		await addItems(await modelId('Slider', 'Grip', s), 1, [], null, s);
		expect(await names(s)).toEqual(['Camera', 'Slider']);
		// The Storefront page says what is kept off, and puts it on with its words as they were.
		const ctx = async () => ({ db, core: coreFor(1, s), settings: await settingsFor('storefront', s), url: new URL('http://x/p/storefront'), staffId: 1, staffRole: 'admin' as const, terms: {}, zone: 'UTC', now: new Date() });
		const page = JSON.stringify(await storefront.pages![''].load!(await ctx()));
		expect(page).toContain('2 things are on it.');
		expect(page).toContain('Kept off the shop');
		expect(page).toContain(`/models/${not}`);
		await setField('model', not, 'Shop description', 'Sturdy.', 'admin', null, s);
		expect(await storefront.pages![''].actions!.list({ ...(await ctx()), form: form({ target: `m${not}` }) })).toMatchObject({ ok: true });
		expect((await products(db)).find((p) => p.name === 'Tripod')?.blurb).toBe('Sturdy.');
	});

	it('says which gear nobody can book for want of a day rate', async () => {
		const { s, camera, tripod } = await setup('shop-no-rate');
		const db = pluginDb(s);
		const page = async () => JSON.stringify(await storefront.pages![''].load!({ db, core: coreFor(1, s), settings: await settingsFor('storefront', s), url: new URL('http://x/p/storefront'), staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(AT) } as never));
		// Without Pricing the page asks for that first.
		expect(await page()).not.toContain('no day rate');
		setPluginSource(() => [storefront, pricing]);
		await setEnabled('pricing', true, null, s);
		await setField('model', camera, 'f_pricing__day_rate', '45', 'admin', null, s);
		expect(await page()).toContain('1 thing on the shop has no day rate, so nobody can book it online: Tripod.');
		await setField('model', tripod, 'On the shop', 'no', 'admin', null, s);
		expect(await page()).not.toContain('no day rate');
	});
});
