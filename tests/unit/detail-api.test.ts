// The record's own fields and the spreadsheets through the API, by the rules of their pages.
import { beforeEach, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { addCustomField } from '../../src/lib/server/custom-fields';
import { setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { freshWhere } from '../fresh-db';

type Json = Record<string, unknown>;
let s: Store, item = 0, sam = 0;
const op = async (o: string, a: Json, as = 1) => { const f = coreFor(as, s).operate; if (!f) throw new Error('no operate'); return (await f(o, a, as)) as Json; };
const valueOf = (r: Json, label: string) => (r.fields as Array<{ label: string; value: string }>).find((f) => f.label === label)?.value;
beforeEach(async () => {
	s = await openStore(await freshWhere('details'));
	useStore(s);
	setPluginSource(() => []);
	const at = '2026-01-01T00:00:00.000Z';
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${at})`, s);
	sam = (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 's@example.org', 'x', 'staff', ${at})`, s)).lastInsertRowid;
	const m = await modelId('Camera', 'Cameras', s);
	[item] = await addItems(m, 1, [], null, s);
	await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${at})`, s);
	for (const x of [['item', 'Brand', 'text', ''], ['item', 'Shelf', 'select', 'A\nB'], ['item', 'Insured', 'yesno', ''], ['item', 'Bought', 'date', ''], ['borrower', 'Badge', 'text', '']])
		expect((await addCustomField({ entity: x[0], label: x[1], type: x[2], choices: x[3], hint: '', listColumn: false }, 1, s)).ok).toBe(true);
});

it('lists the details, sets one by its name, empties it, and refuses what the page would', async () => {
	const list = (await op('listDetailFields', { on: 'item' })).data as Array<{ label: string; choices: string[]; key: string }>;
	expect(list.map((f) => f.label)).toEqual(expect.arrayContaining(['Brand', 'Shelf', 'Insured', 'Bought']));
	expect(list.find((f) => f.label === 'Shelf')!.choices).toEqual(['A', 'B']);
	expect(valueOf(await op('setItemDetail', { id: item, field: 'brand', value: 'Canon' }), 'Brand')).toBe('Canon');
	expect(valueOf(await op('setItemDetail', { id: item, field: list.find((f) => f.label === 'Bought')!.key, value: '2026-02-03' }), 'Bought')).toBe('2026-02-03');
	expect(valueOf(await op('setItemDetail', { id: item, field: 'Insured', value: 'yes' }), 'Insured')).toBe('yes');
	expect(valueOf(await op('setItemDetail', { id: item, field: 'Insured', value: 'no' }), 'Insured')).toBe('');
	await expect(op('setItemDetail', { id: item, field: 'Shelf', value: 'C' })).rejects.toThrow();
	await expect(op('setItemDetail', { id: item, field: 'Weather', value: 'x' })).rejects.toThrow(/no detail called Weather/);
	await expect(op('setItemDetail', { id: 999, field: 'Brand', value: 'x' })).rejects.toThrow(/No item/);
	expect(valueOf(await op('setItemDetail', { id: item, field: 'Brand' }), 'Brand')).toBe('');
	expect(valueOf(await op('setBorrowerDetail', { id: 1, field: 'Badge', value: '77' }), 'Badge')).toBe('77');
	// The record says that a detail changed, never what to.
	const log = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'fields_saved'`, s);
	expect(log.length).toBe(6);
	expect(JSON.stringify(log)).not.toContain('Canon');
});

it('gives a spreadsheet, and people’s only to an administrator', async () => {
	const x = await op('getSheet', { sheet: 'items' });
	expect(x.filename).toMatch(/^items-\d{4}-\d\d-\d\d\.xlsx$/);
	expect(Buffer.from(x.base64 as string, 'base64').toString('latin1', 0, 4)).toBe('PK\x03\x04');
	expect(Buffer.from((await op('getSheet', { sheet: 'borrowers', file: 'csv' })).base64 as string, 'base64').toString('utf8')).toContain('Ada Park');
	await expect(op('getSheet', { sheet: 'borrowers' }, sam)).rejects.toThrow(/administrator|scope|may/i);
	await expect(op('getSheet', { sheet: 'secrets' })).rejects.toThrow(/sheet/);
	expect((await all(sql`SELECT id FROM audit_log WHERE action = 'sheet_exported'`, s)).length).toBe(2);
});
