// The group gear is listed under (src/lib/server/gear-groups.ts): one answer for every list and paper.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { addCustomField, customFields } from '../../src/lib/server/custom-fields';
import { gearGroups, groupBy, groupChoices, groupsInvoices, setGroupBy, setGroupsInvoices } from '../../src/lib/server/gear-groups';
import { locationId, moveLocation } from '../../src/lib/server/locations';
import { inGroups } from '../../src/lib/gear-order';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-groups'));
	useStore(s);
});
const names = async (things: Parameters<typeof gearGroups>[0], on?: 'list' | 'invoice') => (await gearGroups(things, s, on)).map((g) => g.name);

describe('the groups gear is listed in', () => {
	it('by category until somebody chooses; gear with none says so, and stands last', async () => {
		const cam = await modelId('Camera', 'Camera', s), odd = await modelId('Odd thing', '', s), grip = await modelId('Stand', 'Grip', s);
		expect((await groupBy(s)).value).toBe('category');
		expect(await names([{ modelId: grip }, { modelId: odd }, { modelId: cam }, { modelId: 9999 }])).toEqual(['Grip', 'No category', 'Camera', 'No category']);
		const g = await gearGroups([{ modelId: grip }, { modelId: odd }, { modelId: cam }], s);
		expect(inGroups(g.map((group, i) => ({ name: String(i), group }))).map((x) => x.group)).toEqual(['Camera', 'Grip', 'No category']);
	});
	it('in none: no names at all; invoices can be left out alone', async () => {
		const cam = await modelId('Camera', 'Camera', s);
		await setGroupsInvoices(false, s);
		expect(await groupsInvoices(s)).toBe(false);
		expect(await names([{ modelId: cam }], 'invoice')).toEqual(['']);
		expect(await names([{ modelId: cam }])).toEqual(['Camera']);
		expect(await setGroupBy('none', s)).toBe(true);
		expect(await names([{ modelId: cam }])).toEqual(['']);
		expect(await setGroupBy('field:not-there', s)).toBe(false);
	});
	it('by location: a model goes where most of its items are, in the order the locations are walked', async () => {
		const cam = await modelId('Camera', 'Camera', s), [a, b, c] = await addItems(cam, 3, [], null, s);
		const vault = (await locationId('Vault', null, s))!, cage = (await locationId('Cage', null, s))!;
		await run(sql`UPDATE items SET location_id = ${vault} WHERE id IN (${a}, ${b})`, s);
		await run(sql`UPDATE items SET location_id = ${cage} WHERE id = ${c}`, s);
		await setGroupBy('location', s);
		expect(await names([{ modelId: cam }, { itemId: c }, { itemId: a }])).toEqual(['Vault', 'Cage', 'Vault']);
		await moveLocation(vault, true, null, s);
		const g = await gearGroups([{ itemId: c }, { itemId: a }], s);
		expect(g[1].sort).toBeLessThan(g[0].sort);
	});
	it('by a field the program added, spelled any way; one taken away since counts as the category', async () => {
		await addCustomField({ entity: 'model', label: 'Department', type: 'text', choices: '', hint: '', listColumn: false }, 1, s);
		const choice = (await groupChoices(s)).find((x) => x.label === 'Department')!;
		expect(choice).toBeTruthy();
		const a = await modelId('Camera', 'Camera', s), b = await modelId('Lens', 'Lens', s);
		const key = choice.value.slice('field:'.length);
		for (const [m, v] of [[a, 'Camera department'], [b, 'camera Department']] as const) await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'custom', ${key}, 'model', id, created_at, ${v} FROM models WHERE id = ${m}`, s);
		expect(await setGroupBy(choice.value, s)).toBe(true);
		const g = await names([{ modelId: a }, { modelId: b }]);
		expect(g[0]).toBe(g[1]);
		expect(g[0].toLowerCase()).toBe('camera department');
		await run(sql`UPDATE settings SET value = 'field:gone' WHERE key = 'gear_group'`, s);
		expect((await groupBy(s)).value).toBe('category');
		expect(await get(sql`SELECT 1 AS x`, s)).toBeTruthy();
	});
	it('offers text and list fields of gear, once by name; never a borrower’s, nor a number, a day or a yes', async () => {
		const add = (entity: string, label: string, type: string, choices = '') => addCustomField({ entity, label, type, choices, hint: '', listColumn: false } as Parameters<typeof addCustomField>[0], 1, s);
		await add('model', 'Department', 'select', 'Sound\nCamera');
		await add('item', 'Department', 'text');
		await add('borrower', 'Team', 'text');
		await add('model', 'Weight', 'number');
		expect((await groupChoices(s)).map((c) => c.label)).toEqual(['Nothing (one list, A to Z)', 'Category', 'Location', 'Department']);
	});
	it('a list’s choices stand in the order written; a kit goes by its own answer, else its main item’s, else what most of it is', async () => {
		const add = (entity: string) => addCustomField({ entity, label: 'Department', type: 'select', choices: 'Sound\nCamera\nGrip', hint: '', listColumn: false } as Parameters<typeof addCustomField>[0], 1, s);
		await add('model');
		await add('kit_model');
		const choice = (await groupChoices(s)).find((c) => c.label === 'Department')!.value, key = choice.slice('field:'.length);
		const options = (await customFields(undefined, s))[0].options;
		const say = (entity: 'model' | 'kit_model', id: number, label: string) => run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'custom', ${key}, ${entity}, id, created_at, ${options.find((o) => o.label === label)!.value} FROM ${sql.table(entity === 'model' ? 'models' : 'kit_models')} WHERE id = ${id}`, s);
		const cam = await modelId('Camera', 'x', s), mic = await modelId('Mic', 'x', s), arm = await modelId('Arm', 'x', s);
		await say('model', cam, 'Camera'); await say('model', mic, 'Sound'); await say('model', arm, 'Grip');
		expect(await setGroupBy(choice, s)).toBe(true);
		const g = await gearGroups([{ modelId: arm }, { modelId: cam }, { modelId: mic }], s);
		expect(g.map((x) => x.name)).toEqual(['Grip', 'Camera', 'Sound']);
		expect(inGroups(g.map((group, i) => ({ name: String(i), group }))).map((x) => x.group)).toEqual(['Sound', 'Camera', 'Grip']);
		const now = new Date().toISOString();
		const kind = async (name: string) => Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES (${name}, ${now})`, s)).lastInsertRowid);
		const kit = async (k: number, code: string, items: number[], main: number | null) => {
			const id = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, main_item_id, created_at) VALUES (${k}, ${code}, ${code}, ${main}, ${now})`, s)).lastInsertRowid);
			await run(sql`UPDATE items SET kit_id = ${id} WHERE id IN (${sql.join(items)})`, s);
			return id;
		};
		const a = await kind('A'), b = await kind('B');
		const [c1] = await addItems(cam, 1, [], null, s), [m1, m2, m3, m4] = await addItems(mic, 4, [], null, s), [r1, r2] = await addItems(arm, 2, [], null, s);
		const led = await kit(a, 'K1', [c1, m1, m2], c1), most = await kit(b, 'K2', [r1, m3, m4], null);
		expect(await names([{ kitId: led }, { kitId: most }])).toEqual(['Camera', 'Sound']);
		// As many of each: the one put in first, whatever its name.
		await run(sql`UPDATE items SET kit_id = ${most} WHERE id = ${r2}`, s);
		expect(await names([{ kitId: most }, { kitModelId: b }])).toEqual(['Sound', 'Sound']);
		await say('kit_model', a, 'Grip');
		expect(await names([{ kitId: led }, { kitModelId: a }])).toEqual(['Grip', 'Grip']);
	});
	it('invoices left out can be put back in', async () => {
		const cam = await modelId('Camera', 'Camera', s);
		expect(await names([{ modelId: cam }], 'invoice')).toEqual(['Camera']);
		await setGroupsInvoices(false, s);
		await setGroupsInvoices(true, s);
		expect(await names([{ modelId: cam }], 'invoice')).toEqual(['Camera']);
	});
});
