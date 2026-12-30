// What a record is called where another plugin points at it: by its own name or number, never "Quote #1", and left out
// when it isn't there any more.
import { sql } from 'kysely';
import { beforeAll, expect, it } from 'vitest';
import { openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { freshWhere } from '../fresh-db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { modelId } from '../../src/lib/server/catalog';
import { recordNames, recordPages, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';

type Json = Record<string, unknown>;
let s: Store, sam: number, ada: number;
const op = async (o: string, a: Json) => { const f = coreFor(sam, s).operate; if (!f) throw new Error('no operate'); return (await f(o, a, sam)) as Json; };

beforeAll(async () => {
	s = await openStore(await freshWhere('names'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	sam = (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', '2026-01-01T00:00:00.000Z')`, s)).lastInsertRowid;
	ada = (await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', '2026-01-01T00:00:00.000Z')`, s)).lastInsertRowid;
	for (const p of PLUGINS) await setEnabled(p.id, true, null, s);
});

it('every kind that has a page can say what its records are called', async () => {
	for (const p of await recordPages(s)) {
		const none = await recordNames(p.kind, [999_999], s);
		expect(none, `${p.kind} says nothing about its names`).not.toBeNull();
		expect([...none!], p.kind).toEqual([]);
	}
	expect(await recordNames('nothing_like_it', [1], s)).toBeNull();
	expect([...(await recordNames('model', [], s))!]).toEqual([]);
});

it('names the core’s kinds and a plugin’s, and what isn’t there is left out', async () => {
	const lamp = await modelId('Panel', 'Lights', s);
	expect([...(await recordNames('model', [lamp, 999], s))!]).toEqual([[lamp, 'Panel']]);
	expect((await recordNames('borrower', [ada], s))!.get(ada)).toBe('Ada');
	const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
	const q = await op('createQuote', { borrower_id: ada, pickup_at: at(200), return_at: at(248), valid_until: at(150).slice(0, 10) }), id = Number(q.id);
	expect((await recordNames('quote', [id], s))!.get(id)).toMatch(/^Quote \S+/);
	const deal = Number((await op('addDeal', { name: 'Spring' })).id);
	await op('linkDeal', { id: deal, kind: 'quote', record_id: id });
	await expect(op('linkDeal', { id: deal, kind: 'quote', record_id: 999 })).rejects.toThrow(/isn’t|no quote|There is no/i);
	expect((await recordNames('crm_deal', [deal], s))!.get(deal)).toBe('Spring');
});
