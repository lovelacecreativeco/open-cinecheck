// Lost (opencinecheck.com/docs/developers/core-and-plugins, step 3): an item or kit nobody can find leaves stock like Retired, and comes back
// in service when it is found. The migration keeps every item's status, kit and timestamps.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { setServiceStatus } from '../../src/lib/server/service-status';
import { checkSheet } from '../../src/lib/server/sheets';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-lost'));
	useStore(s);
});

describe('the Lost status', () => {
	it('is a status an item takes, and found it goes back in service', async () => {
		const m = await modelId('Lav mic', 'Audio', s);
		const [a, b] = await addItems(m, 2, [], null, s);
		const r = await setServiceStatus({ itemId: a, to: 'lost' }, null, s);
		expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/is lost\.$/) });
		const left = await get<{ n: number }>(sql`SELECT count(*) AS n FROM items WHERE status NOT IN ('retired', 'lost')`, s);
		expect(Number(left!.n)).toBe(1);
		expect(await setServiceStatus({ itemId: a, to: 'in_service' }, null, s)).toMatchObject({ ok: true });
		expect((await all<{ status: string }>(sql`SELECT status FROM items WHERE id IN (${a}, ${b}) ORDER BY id`, s)).map((x) => x.status)).toEqual(['in_service', 'in_service']);
	});

	it('is refused for a status that isn’t one', async () => {
		await addItems(await modelId('Lav mic', 'Audio', s), 1, [], null, s);
		await expect(run(sql`UPDATE items SET status = 'stolen'`, s)).rejects.toThrow();
	});

	it('comes in from the Items sheet', async () => {
		const plan = await checkSheet('items', 'model,code,status\nBoom pole,BP-1,lost\n', null, new Date(), s);
		expect(plan.problems).toEqual([]);
		expect(plan.added).toBe(1);
	});
});
