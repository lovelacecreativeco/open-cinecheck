// The address written on a tag (src/routes/g/[code]): staff land on the gear, and a stranger is told the same thing
// whether or not the code is on anything.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { load } from '../../src/routes/g/[code]/+page.server';
import { freshWhere } from '../fresh-db';

let s: Store, item: string, kit: string, itemId: number, kitId: number;
const now = new Date().toISOString();
let n = 0;
async function open(code: string, staff = false): Promise<unknown> {
	try {
		return await load({
			params: { code }, locals: { staff: staff ? { id: 1, role: 'staff' } : null }, url: new URL(`https://gear.example/g/${encodeURIComponent(code)}`),
			cookies: { get: () => undefined, getAll: () => [], set() {}, delete() {}, serialize: () => '' }, getClientAddress: () => `10.0.0.${++n}`, setHeaders() {}
		} as unknown as Parameters<typeof load>[0]);
	} catch (e) {
		return (e as { location?: string }).location ?? e;
	}
}
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-found'));
	useStore(s);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', ${now})`, s);
	kitId = await kitByName('Light kit B', s);
	[itemId] = await addItems(await modelId('Lens', 'Lenses', s), 1, [], kitId, s);
	item = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${itemId}`, s))!.code;
	kit = (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kitId}`, s))!.code;
});

describe('the address on a tag', () => {
	it('takes staff to the gear it is on', async () => {
		expect(await open(item, true)).toBe(`/admin/items/${itemId}`);
		expect(await open(kit.toLowerCase(), true)).toBe(`/admin/kits/${kitId}`);
		expect(await open('ZZZZZZ', true)).toMatchObject({ tag: { unknown: true, code: 'ZZZZZZ' } });
	});
	it('tells a stranger nothing about whether the code is on anything', async () => {
		const said = async (code: string) => JSON.stringify(await open(code)).replaceAll(code, '*');
		const none = await said('ZZZZZZ');
		expect(await said(item)).toBe(none);
		expect(await said(kit)).toBe(none);
		expect(none).not.toMatch(/Lens|Light kit/);
	});
	it('never repeats words somebody put in the address', async () => {
		for (const bad of ['Call 555 0100 now', '<b>hi</b>', 'x'.repeat(60)]) expect(await open(bad), bad).toMatchObject({ tag: { code: '' } });
	});
});
