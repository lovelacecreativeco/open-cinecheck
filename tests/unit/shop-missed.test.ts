// What visitors searched the shop for and didn't find (src/plugins/storefront/missed.ts): the words and a number, nobody's details.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { pluginDb, runTicks, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { storefront } from '../../src/plugins/storefront/index';
import { keepable, missed } from '../../src/plugins/storefront/missed';
import type { PublicContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const NOW = new Date('2027-03-01T18:00:00Z');
const search = async (query: string, network = 'net-a', now = NOW) => (await storefront.public!.shop.load({
	db: pluginDb(s), core: coreFor(null, s), settings: await settingsFor('storefront', s), url: new URL(`http://shop.test/gear?${query}`), rest: '', now, zone: 'UTC', terms: {},
	program: 'Lumen', network, cookies: { get: () => null, set: () => {}, delete: () => {} }
} as PublicContext)) as { found: number };
const kept = () => all<{ words: string; looked: number }>(sql`SELECT words, looked FROM p_storefront_missed ORDER BY words`, s);

beforeEach(async () => {
	s = await openStore(await freshWhere('missed'));
	setPluginSource(() => [storefront]);
	await setEnabled('storefront', true, null, s);
	const m = await modelId('Cinema Camera', 'Cameras', s);
	await addItems(m, 1, [], null, s);
	await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'storefront', 'online', 'model', id, created_at, '1' FROM models`, s);
});

describe('searches that found nothing', () => {
	it('counts each place once a day, and only what isn’t there', async () => {
		expect((await search('q=camera')).found).toBe(1);
		expect((await search('q=Smoke+machine')).found).toBe(0);
		await search('q=smoke++MACHINE');
		await search('q=smoke+machine', 'net-b');
		expect(await kept()).toEqual([{ words: 'smoke machine', looked: 2 }]);
		// On another shelf than the one chosen: it is on the shop, so it isn't missed.
		await search('q=smoke&kind=Cameras');
		expect((await kept()).length).toBe(1);
		// The next day the same place counts again.
		await search('q=smoke+machine', 'net-a', new Date('2027-03-02T10:00:00Z'));
		expect((await kept()).map((r) => r.looked).sort()).toEqual([1, 2]);
	});
	it('a search typed letter by letter is one search, and a later one is another', async () => {
		for (const [i, q] of ['smok', 'smoke', 'smoke+mach', 'smoke+machine'].entries()) await search(`q=${q}`, 'net-a', new Date(NOW.getTime() + i * 1000));
		expect(await kept()).toEqual([{ words: 'smoke machine', looked: 1 }]);
		await search('q=smoke+machine+oil', 'net-a', new Date(NOW.getTime() + 60_000));
		expect(await kept()).toEqual([{ words: 'smoke machine', looked: 1 }, { words: 'smoke machine oil', looked: 1 }]);
		// Somebody else's shorter search isn't taken back.
		await search('q=smoke', 'net-b', new Date(NOW.getTime() + 61_000));
		await search('q=smoke+ring', 'net-c', new Date(NOW.getTime() + 62_000));
		expect((await kept()).map((r) => r.words)).toEqual(['smoke', 'smoke machine', 'smoke machine oil', 'smoke ring']);
	});
	it('keeps nothing that reads like a person’s details', () => {
		for (const no of ['ada@example.org', '604 555 0142', '+1 (604) 555-0142 ada', 'www.example.com', 'http://x.test/a', 'ab', '12', 'a very long search with far too many words in it', 'x'.repeat(41)]) expect(keepable(no), no).toBeNull();
		for (const yes of ['Fog Machine', 'fx3', '4x4 floppy', 'c-stand 40"', 'écran', 'arm 1000 mm', '70-200 f2.8']) expect(keepable(yes)).toBe(yes.toLowerCase());
	});
	it('stops at a hundred different searches a day, and forgets after ninety days', async () => {
		const db = pluginDb(s);
		for (let i = 0; i < 130; i++) await missed(db, `word ${'abcdefghij'[i % 10]}${'klmnopqrst'[Math.floor(i / 10) % 10]}${i > 99 ? 'zz' : ''}`, `n${i}`, NOW);
		expect((await kept()).length).toBe(100);
		await missed(db, 'word ak', 'another place', NOW);
		expect((await kept()).find((r) => r.words === 'word ak')?.looked).toBe(2);
		await runTicks(s, new Date(NOW.getTime() + 89 * 86_400_000));
		expect((await kept()).length).toBe(100);
		await runTicks(s, new Date(NOW.getTime() + 91 * 86_400_000));
		expect((await kept()).length).toBe(0);
	});
});
