// Consigned gear on its own page (src/plugins/supply/consign-part.ts): a way in for gear that is all yours, whose it is and
// what they get once it isn't, and another share from now on.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pluginDb, recordParts, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { supply } from '../../src/plugins/supply/index';
import { freshWhere } from '../fresh-db';

type Answer = { ok?: boolean; message?: string; redirect?: string; errors?: Record<string, string> };
let s: Store, owner = '', cam = 0, item = 0, code = '';
const now = new Date('2026-05-01T12:00:00Z');
const part = async (kind: 'item' | 'model', id: number, perms = ['supply.use']) => (await recordParts({ id: 1, role: 'staff', all: false, perms } as never, { kind, id }, s))[0];
const said = async (kind: 'item' | 'model', id: number) => JSON.stringify(await part(kind, id));
const press = async (action: string, o: Record<string, string | number>, record?: { kind: string; id: number }) => {
	const form = new FormData(); for (const [k, v] of Object.entries(o)) form.set(k, String(v));
	return (await supply.pages!.consignment.actions![action]({
		db: pluginDb(s), core: coreFor(null, s), settings: { currency: 'USD' }, now, zone: 'UTC', staffId: null, staffRole: 'staff', terms: {}, url: new URL('http://x/p/supply/consignment'), form, record
	} as never)) as Answer;
};
/** What a form on the page would send: its hidden boxes and the values it starts with. */
const sends = (p: Awaited<ReturnType<typeof part>>) => {
	const fold = p.blocks.findLast((b) => b.type === 'fold') as unknown as { blocks: Array<{ fields: Array<{ name: string; value?: string | number }> }> };
	return Object.fromEntries(fold.blocks[0].fields.filter((f) => f.value !== undefined).map((f) => [f.name, f.value!]));
};
beforeEach(async () => {
	s = await openStore(await freshWhere('consign-part'));
	setPluginSource(() => [supply]);
	await setEnabled('supply', true, null, s);
	cam = await modelId('Camera', 'Cameras', s);
	[item] = await addItems(cam, 2, [], null, s);
	code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
});
const addOwner = async () => {
	owner = `s${Number((await pluginDb(s).run(`INSERT INTO p_supply_suppliers (name, email, pay_days, active, created_at, updated_at) VALUES ('Lens Depot', '', 30, 1, ?, ?)`, now.toISOString(), now.toISOString())).lastInsertRowid)}`;
};

describe('whose gear it is, on its own page', () => {
	it('an item is consigned there, says whose it is, and its share is changed', async () => {
		// Nobody it could belong to: nothing to say and nothing to do.
		expect(await part('item', item)).toBeUndefined();
		await addOwner();
		const way = await part('item', item);
		expect(way).toMatchObject({ title: 'Owner', page: 'consignment', blocks: [{ type: 'fold' }] });
		expect(sends(way)).toMatchObject({ gear: cam, codes: code, kind: 'percent' });
		expect(await press('consign', { ...sends(way), owner }, { kind: 'item', id: item })).toMatchObject({ ok: false, errors: { percent: expect.any(String) } });
		const made = await press('consign', { ...sends(way), owner, percent: '40' }, { kind: 'item', id: item });
		expect(made).toMatchObject({ ok: true, message: expect.stringContaining('CS-1 is made') });
		expect(made.redirect).toBeUndefined();
		expect(await part('item', item)).toMatchObject({ title: 'Consigned', link: { href: '/admin/p/supply/consignment?id=1' } });
		expect(await said('item', item)).toMatch(/Lens Depot.*40% of rental income/);
		expect(sends(await part('item', item))).toMatchObject({ id: 1, percent: '40' });

		expect(await press('share', { id: 1, kind: 'per_day', per_day: '' })).toMatchObject({ ok: false, errors: { per_day: expect.any(String) } });
		expect(await press('share', { id: 1, kind: 'per_day', per_day: '15' })).toMatchObject({ ok: true });
		expect(await said('item', item)).toContain('$15.00 a day for each piece');
		expect(await get(sql`SELECT share_kind, share_bp, per_day_cents FROM p_supply_consignments`, s)).toEqual({ share_kind: 'per_day', share_bp: 0, per_day_cents: 1500 });
		// The record says that it changed, never to what.
		expect(await all(sql`SELECT data FROM audit_log WHERE action = 'supply_consignment_share'`, s)).toEqual([{ data: '{}' }]);
		expect(await part('item', item, [])).toBeUndefined();

		expect(await press('end', { id: 1, how: 'returned', sure: 'yes' })).toMatchObject({ ok: true });
		expect(await press('share', { id: 1, kind: 'percent', percent: '10' })).toMatchObject({ ok: false, message: 'It has ended already.' });
		expect(await said('item', item)).not.toContain('Change their share');
	});
	it('a counted model says how many pieces are whose, and takes no more than are left', async () => {
		await addOwner();
		expect(await part('model', cam)).toBeUndefined();
		const bags = await modelId('Sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 10 WHERE id = ${bags}`, s);
		const way = await part('model', bags);
		expect(await press('consign', { ...sends(way), owner, percent: '50', units: 4 }, { kind: 'model', id: bags })).toMatchObject({ ok: true });
		expect(await said('model', bags)).toMatch(/Consigned pieces.*Lens Depot.*50% of rental income.*Change their share.*More of them/);
		expect(await press('consign', { ...sends(way), owner, percent: '50', units: 7 }, { kind: 'model', id: bags })).toMatchObject({ ok: false });
		expect(await press('consign', { ...sends(way), owner, percent: '20', units: 6 }, { kind: 'model', id: bags })).toMatchObject({ ok: true });
		// Two owners: each share is changed on its own page, and there is nothing left to consign.
		expect(await said('model', bags)).not.toMatch(/"type":"fold"/);
	});
	it('from the list of consignments it still opens the one that was made', async () => {
		await addOwner();
		expect((await press('consign', { gear: cam, codes: code, owner, kind: 'percent', percent: '40', start: '2026-05-01' })).redirect).toBe('/p/supply/consignment?id=1&made=1');
	});
});
