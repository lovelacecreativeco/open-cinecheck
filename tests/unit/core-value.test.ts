// Value and purchase details in core (opencinecheck.com/docs/developers/core-and-plugins, step 5): every install has a Value on models, kit
// models and items and an item's purchase date, price and reference, on the record's page and its spreadsheet. Only an
// administrator changes a Value (a lower one lowers a loss charge).
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { fieldViews, saveFields } from '../../src/lib/server/record-fields';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { itemValues, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { uploadProblems } from '../../src/lib/server/plugin-uploads';
import { pricing } from '../../src/plugins/pricing/index';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-value'));
	useStore(s);
});
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};

describe('value and purchase', () => {
	it('are on an item’s page with no plugin, the value for administrators only', async () => {
		const [id] = await addItems(await modelId('Lens', 'Lenses', s), 1, [], null, s);
		const views = await fieldViews('item', id, 'staff', s);
		expect(views.map((v) => [v.label, v.pluginName, !!v.locked])).toEqual([
			['Value', 'Basics', true],
			['Purchase date', 'Basics', false],
			['Purchase price', 'Basics', false],
			['Purchase reference', 'Basics', false]
		]);
		await saveFields('item', id, form({ f_core__value: '1', f_core__purchased: '3/2/2025', f_core__purchase_ref: 'PO-77' }), 'staff', 1, s);
		const after = await fieldViews('item', id, 'admin', s);
		expect(after.map((v) => v.shown)).toEqual(['', 'Mar 2, 2025', '', 'PO-77']);
	});

	it('come in and go out on the Models and Items sheets, and an item’s own value wins', async () => {
		const models = 'name,category,replacement_value\nLens,Lenses,1200\n';
		const pm = await checkSheet('models', models, null, new Date(), s);
		expect(pm.problems).toEqual([]);
		expect(pm.columns.read).toContain('replacement_value as value');
		expect((await applySheet('models', models, pm.print, null, new Date(), s)).ok).toBe(true);
		const items = 'model,code,purchase date,cost,po,value\nLens,LN-1,2025-03-02,950,INV-9,\nLens,LN-2,,,,1500\n';
		const pi = await checkSheet('items', items, null, new Date(), s);
		expect(pi.problems).toEqual([]);
		expect((await applySheet('items', items, pi.print, null, new Date(), s)).ok).toBe(true);
		const ids = async (code: string) => (await get<{ id: number }>(sql`SELECT id FROM items WHERE code = ${code}`, s))!.id;
		const [a, b] = [await ids('LN-1'), await ids('LN-2')];
		expect(await itemValues([a, b], s)).toEqual({ values: { [a]: 120000, [b]: 150000 }, known: true });
		const out = await exportSheet('items', s);
		expect(out.split('\r\n')[0]).toMatch(/,value,purchased,purchase_price,purchase_ref$/);
		expect(out).toContain(',,2025-03-02,950.00,INV-9');
		expect(await checkSheet('items', out, null, new Date(), s)).toMatchObject({ added: 0, changed: 0 });
	});

	it('a day rate in a gear list goes on the models it adds, and never over one that is there', async () => {
		setPluginSource(() => [pricing]);
		await setEnabled('pricing', true, null, s);
		const rate = async (name: string) => (await get<{ v: string }>(sql`SELECT value AS v FROM record_fields WHERE plugin = 'pricing' AND field = 'day_rate' AND entity_id = (SELECT id FROM models WHERE name = ${name})`, s))?.v ?? null;
		const go = async (text: string) => {
			const p = await checkSheet('items', text, null, new Date(), s);
			const r = await applySheet('items', text, p.print, null, new Date(), s);
			if (!r.ok) throw new Error('not applied');
			return { p, id: r.id };
		};
		await modelId('Old dolly', 'Grip', s);
		const { p, id } = await go('Name,Qty,Kept as,Day rate\nDolly,2,,$45.00\nSandbag,20,counted,2\nOld dolly,1,,30\n');
		expect(p.problems).toEqual([]);
		expect(p.columns.ignored).toEqual([]);
		const was = await rate('Dolly');
		expect(was).toMatch(/^45/);
		expect(await rate('Sandbag')).toMatch(/^2/);
		expect(await rate('Old dolly')).toMatch(/^30/);
		const again = await go('Name,Qty,Day rate\nDolly,1,50\nDolly,1,45\n');
		expect(again.p.keptOnModel).toEqual([{ model: 'Dolly', label: 'Day rate', here: expect.stringContaining('45.00'), said: expect.stringContaining('50.00') }]);
		expect(await rate('Dolly')).toBe(was);
		expect((await checkSheet('items', 'Name,Day rate\nDolly,lots\n', null, new Date(), s)).problems).toHaveLength(1);
		// Undone, the rate goes with it.
		await undoSheet(again.id, 1, new Date(), s);
		await undoSheet(id, 1, new Date(), s);
		expect(await rate('Old dolly')).toBeNull();
	});

	it('keeps the plugin id core for itself', () => {
		expect(uploadProblems({ id: 'core', name: 'X', description: '', migrations: [] }, [])).toContain('“core” is kept for the fields every install has (brand, value and purchase). Choose another id.');
	});
});
