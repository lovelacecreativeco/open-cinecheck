// Custom fields an administrator adds (opencinecheck.com/docs/developers/core-and-plugins): kept like a plugin's record fields, so they show on
// the record's page and come in and out of its spreadsheet; renaming keeps the values; removing takes them away.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { addCustomField, changeCustomField, choicesFrom, customFields, keyFrom, removeCustomField } from '../../src/lib/server/custom-fields';
import { fieldViews } from '../../src/lib/server/record-fields';
import { applySheet, checkSheet, exportSheet } from '../../src/lib/server/sheets';
import { dayOf, dayText, readValue } from '../../src/lib/record-fields';
import { uploadProblems } from '../../src/lib/server/plugin-uploads';
import { freshWhere } from '../fresh-db';

let s: Store;
const field = (over: Partial<Parameters<typeof addCustomField>[0]> = {}) => ({ entity: 'item', label: 'Brand', type: 'text', choices: '', hint: '', listColumn: false, ...over });
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-custom'));
	useStore(s);
});

describe('custom fields', () => {
	it('makes a key from the name once, and keeps it when the field is renamed', async () => {
		expect(keyFrom('Purchase order #')).toBe('purchase_order');
		expect(keyFrom('2nd label')).toBe('f_2nd_label');
		const a = await addCustomField(field({ label: 'Purchase order #' }), null, s);
		expect(a).toMatchObject({ ok: true, key: 'purchase_order' });
		const b = await addCustomField(field({ label: 'Purchase order' }), null, s);
		expect(b).toMatchObject({ ok: true, key: 'purchase_order_2' });
		expect(await addCustomField(field({ label: 'purchase ORDER' }), null, s)).toMatchObject({ ok: false });
		if (!a.ok) throw new Error();
		await changeCustomField(a.id, { label: 'PO number', choices: '', hint: 'From the order.', listColumn: true }, null, s);
		expect((await customFields('item', s)).find((f) => f.id === a.id)).toMatchObject({ key: 'purchase_order', label: 'PO number', hint: 'From the order.', listColumn: true });
	});

	it('says what is wrong in words', async () => {
		const r = await addCustomField(field({ entity: 'kit', label: ' ', type: 'colour' }), null, s);
		expect(r.ok).toBe(false);
		if (r.ok) return;
		expect(Object.keys(r.errors).sort()).toEqual(['entity', 'label', 'type']);
		expect(await addCustomField(field({ type: 'select', choices: ' , ' }), null, s)).toMatchObject({ ok: false, errors: { choices: expect.any(String) } });
		expect(choicesFrom('Camera\ncamera, Sound\n\nGrip')).toEqual([{ value: 'Camera', label: 'Camera' }, { value: 'Sound', label: 'Sound' }, { value: 'Grip', label: 'Grip' }]);
	});

	it('shows on the record’s page and goes in and out of its spreadsheet', async () => {
		await addCustomField(field(), null, s);
		await addCustomField(field({ label: 'Bought on', type: 'date' }), null, s);
		await addCustomField(field({ label: 'Department', type: 'select', choices: 'Camera\nSound' }), null, s);
		const m = await modelId('Field recorder', 'Audio', s);
		const [id] = await addItems(m, 1, [], null, s);
		const code = (await all<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))[0].code;
		const csv = `code,brand,bought_on,department\n${code},Zoom,7/29/2026,sound\n`;
		const plan = await checkSheet('items', csv, null, new Date(), s);
		expect(plan.problems).toEqual([]);
		expect(plan.columns.ignored).toEqual([]);
		expect((await applySheet('items', csv, plan.print, null, new Date(), s)).ok).toBe(true);
		const views = await fieldViews('item', id, 'admin', s);
		expect(views.filter((v) => v.pluginName === 'More details').map((v) => [v.label, v.shown, v.pluginName])).toEqual([
			['Brand', 'Zoom', 'More details'],
			['Bought on', 'Jul 29, 2026', 'More details'],
			['Department', 'Sound', 'More details']
		]);
		const out = await exportSheet('items', s);
		expect(out.split('\r\n')[0]).toMatch(/,brand,bought_on,department$/);
		expect(out).toContain(',Zoom,2026-07-29,Sound');
		const bad = await checkSheet('items', `code,bought_on,department\n${code},31/12/2026,Grip\n`, null, new Date(), s);
		expect(bad.problems[0].message).toMatch(/Write bought on as a date.*Department is one of: Camera, Sound/);
	});

	it('keeps a choice that is still in use, and removing a field takes its values with it', async () => {
		const d = await addCustomField(field({ label: 'Department', type: 'select', choices: 'Camera\nSound' }), null, s);
		if (!d.ok) throw new Error();
		const m = await modelId('Boom pole', 'Audio', s);
		const [id] = await addItems(m, 1, [], null, s);
		const made = (await all<{ c: string }>(sql`SELECT created_at AS c FROM items WHERE id = ${id}`, s))[0].c;
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('custom', 'department', 'item', ${id}, ${made}, 'Sound')`, s);
		expect(await changeCustomField(d.id, { label: 'Department', choices: 'Camera', hint: '', listColumn: false }, null, s)).toMatchObject({ ok: false, errors: { choices: expect.stringContaining('Sound (1)') } });
		expect(await removeCustomField(d.id, null, s)).toBe(1);
		expect(await all(sql`SELECT * FROM record_fields WHERE plugin = 'custom'`, s)).toEqual([]);
		expect(await removeCustomField(d.id, null, s)).toBeNull();
	});

	it('reads dates the way people write them', () => {
		expect(dayOf('2026-07-29')).toBe('2026-07-29');
		expect(dayOf('2026/7/9')).toBe('2026-07-09');
		expect(dayOf('7/29/2026')).toBe('2026-07-29');
		expect(dayOf('2026-02-30')).toBeNull();
		expect(dayOf('29.07.26')).toBeNull();
		expect(dayText('2026-07-29')).toBe('Jul 29, 2026');
		expect(readValue({ key: 'p', on: ['item'], label: 'Purchased', type: 'date' }, 'soon', false)).toEqual({ error: 'Write purchased as a date, like 2026-07-29.' });
	});

	it('keeps the plugin id custom for itself', () => {
		expect(uploadProblems({ id: 'custom', name: 'X', description: '', migrations: [] }, [])).toContain('“custom” is kept for the fields administrators add (Settings → Custom fields). Choose another id.');
	});
});
