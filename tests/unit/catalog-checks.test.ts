import { describe, expect, it, beforeEach } from 'vitest';
import { openStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId, serialProblem } from '../../src/lib/server/catalog';
import { scopeFrom } from '../../src/lib/server/label-data';
import { sql } from 'kysely';
import { get } from '../../src/lib/server/db';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc'));
});

describe('serial numbers on one model', () => {
	it('refuses one typed twice, ignoring case', async () => {
		const m = await modelId('Camera', 'Cameras', s);
		expect(await serialProblem(m, ['AB1', 'ab1'], null, s)).toBe('Serial number ab1 is in the list twice. Each item has its own.');
	});
	it('refuses one another item of the model already has, and names that item', async () => {
		const m = await modelId('Camera', 'Cameras', s);
		const [id] = await addItems(m, 1, ['SN-9'], null, s);
		const code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
		expect(await serialProblem(m, ['sn-9'], null, s)).toBe(`Item ${code} of this model already has serial number sn-9.`);
		// The item keeping its own serial is fine, and another model may have the same serial.
		expect(await serialProblem(m, ['SN-9'], id, s)).toBeNull();
		expect(await serialProblem(await modelId('Tripod', 'Support', s), ['SN-9'], null, s)).toBeNull();
		expect(await serialProblem(m, ['', '  '], null, s)).toBeNull();
	});
});

describe('labels for ticked items', () => {
	it('reads repeated ids, numbers only, without duplicates', () => {
		expect(scopeFrom(new URLSearchParams('ids=3&ids=1&ids=3&ids=x&status='))).toEqual({ kind: 'items', ids: [3, 1] });
	});
	it('keeps the other scopes as they were', () => {
		expect(scopeFrom(new URLSearchParams('item=4'))).toEqual({ kind: 'item', id: 4 });
		expect(scopeFrom(new URLSearchParams(''))).toEqual({ kind: 'all' });
	});
});
