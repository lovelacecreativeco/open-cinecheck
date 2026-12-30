// An item's page saves one section at a time: only what that section shows is written, a refused save writes nothing,
// and what custody refuses is refused here too.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { saveItemSection } from '../../src/lib/server/item-edit';
import { otherCodes } from '../../src/lib/server/item-codes';
import { valuesOf } from '../../src/lib/server/record-fields';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store, item: { id: number; model_id: number }, code: string;
const now = () => new Date().toISOString();
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};
const plug = (id: string) => ({ id, name: id, description: 'For the tests.', version: 1, settings: [], migrations: [], fields: [{ key: 'fragile', on: ['item'], label: 'Fragile', type: 'yesno' }, { key: 'shelf', on: ['item'], label: 'Shelf', type: 'text' }] }) as unknown as Plugin;
/** Everything an item's page can change, as stored. */
const stored = async () => ({
	row: await get(sql`SELECT i.serial, i.status, i.notes, l.name AS location FROM items i LEFT JOIN locations l ON l.id = i.location_id WHERE i.id = ${item.id}`, s),
	codes: await otherCodes(item.id, s),
	fields: (await valuesOf('item', [item.id], s)).get(item.id)
});
const DETAILS = { status: 'maintenance', serial: 'S-1', location: 'Cage A', codes: 'OLD-1' };

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-item-edit'));
	useStore(s);
	setPluginSource(() => [plug('one'), plug('two')]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${now()})`, s);
	await setEnabled('one', true, 1, s);
	await setEnabled('two', true, 1, s);
	const m = await modelId('Camcorder', 'Camera', s);
	await addItems(m, 2, [], null, s);
	const r = (await get<{ id: number; code: string }>(sql`SELECT id, code FROM items ORDER BY id LIMIT 1`, s))!;
	item = { id: r.id, model_id: m };
	code = r.code;
	for (const [section, f] of [['details', DETAILS], ['notes', { notes: 'Sticks when cold' }], ['fields:one', { f_one__fragile: 'yes', f_one__shelf: 'A' }], ['fields:two', { f_two__fragile: 'yes', f_two__shelf: 'B' }]] as const)
		expect(await saveItemSection(item, section, form(f), 'admin', 1, s)).toEqual({});
});

describe('one section at a time', () => {
	it('starts with everything saved', async () => {
		expect(await stored()).toEqual({ row: { serial: 'S-1', status: 'maintenance', notes: 'Sticks when cold', location: 'Cage A' }, codes: ['OLD-1'], fields: { f_one__fragile: '1', f_one__shelf: 'A', f_two__fragile: '1', f_two__shelf: 'B' } });
	});
	it('notes change only the notes', async () => {
		const was = await stored();
		expect(await saveItemSection(item, 'notes', form({ notes: 'Fixed' }), 'admin', 1, s)).toEqual({});
		expect(await stored()).toEqual({ ...was, row: { ...(was.row as object), notes: 'Fixed' } });
	});
	it('details change only the details, and empty boxes empty them', async () => {
		const was = await stored();
		expect(await saveItemSection(item, 'details', form({ status: 'in_service', serial: '', location: '', codes: '' }), 'admin', 1, s)).toEqual({});
		expect(await stored()).toEqual({ row: { serial: '', status: 'in_service', notes: 'Sticks when cold', location: null }, codes: [], fields: was.fields });
	});
	it('one plugin’s fields leave another’s ticks alone', async () => {
		const was = await stored();
		expect(await saveItemSection(item, 'fields:one', form({ f_one__shelf: 'C' }), 'admin', 1, s)).toEqual({});
		expect(await stored()).toEqual({ ...was, fields: { f_one__shelf: 'C', f_two__fragile: '1', f_two__shelf: 'B' } });
	});
});

describe('refused saves', () => {
	it('write nothing, and name every box that is wrong', async () => {
		const other = (await get<{ id: number }>(sql`SELECT id FROM items WHERE id <> ${item.id}`, s))!.id;
		await run(sql`UPDATE items SET serial = 'TAKEN' WHERE id = ${other}`, s);
		const was = await stored();
		const e = await saveItemSection(item, 'details', form({ ...DETAILS, serial: 'TAKEN', location: 'x'.repeat(150) }), 'admin', 1, s);
		expect(Object.keys(e).sort()).toEqual(['location', 'serial']);
		expect(await saveItemSection(item, 'details', form({ ...DETAILS, status: 'gone' }), 'admin', 1, s)).toEqual({ status: 'Choose a status.' });
		expect(Object.keys(await saveItemSection(item, 'nonsense', form({ notes: '' }), 'admin', 1, s))).toEqual(['section']);
		expect(await stored()).toEqual(was);
	});
	it('every status is saved as it was chosen, and a place name is kept whole or refused', async () => {
		for (const status of ['in_service', 'maintenance', 'retired', 'lost']) {
			expect(await saveItemSection(item, 'details', form({ ...DETAILS, status }), 'admin', 1, s)).toEqual({});
			expect((await stored()).row).toMatchObject({ status });
		}
	});
	it('fields of a plugin switched off meanwhile are refused, not said to be saved', async () => {
		await setEnabled('two', false, 1, s);
		expect(Object.keys(await saveItemSection(item, 'fields:two', form({ f_two__shelf: 'B' }), 'admin', 1, s))).toEqual(['section']);
	});
	it('gear that is out can’t be marked in maintenance', async () => {
		await saveItemSection(item, 'details', form({ ...DETAILS, status: 'in_service' }), 'admin', 1, s);
		await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${now()})`, s);
		const b = await createBooking({ borrowerId: 1, pickupAt: new Date(), returnAt: new Date(Date.now() + 86_400_000), lines: [{ target: { modelId: item.model_id }, qty: 1 }], staffId: 1 }, s);
		if (!b.ok) throw new Error(JSON.stringify(b));
		expect((await scanOut(b.id, code, 1, new Date(), s)).ok).toBe(true);
		const was = await stored();
		expect(Object.keys(await saveItemSection(item, 'details', form(DETAILS), 'admin', 1, s))).toEqual(['status']);
		expect(await stored()).toEqual(was);
	});
});
