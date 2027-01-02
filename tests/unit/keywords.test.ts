// Keywords: the same word however it is typed, on any record, once; they follow a record that is merged and never land on
// another that got its number.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { mergePeople } from '../../src/lib/server/merge-people';
import { coreFor } from '../../src/lib/server/plugin-core';
import { aboutLinks, hookContext, pluginDb, recordParts, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { keywords } from '../../src/plugins/keywords/index';
import { addTask, taskOf } from '../../src/plugins/tasks/store';
import { wordsIn, wordsOn } from '../../src/plugins/keywords/store';
import { freshWhere, onPostgres } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, sam = 0, jo = 0, item = 0;
const op = async (o: string, a: Json, as = sam) => { const f = coreFor(as, s).operate; if (!f) throw new Error('no operate'); return (await f(o, a, as)) as Json; };
const on = async (kind: string, id: number) => (await wordsOn(pluginDb(s), kind, id)).map((w) => w.name);
const person = async (name: string, at = '2026-01-01T00:00:00.000Z') =>
	Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, ${`${name.replace(/\W/g, '')}@example.org`}, ${at})`, s)).lastInsertRowid);
beforeEach(async () => {
	s = await openStore(await freshWhere('words')); useStore(s); setPluginSource(() => PLUGINS);
	const staff = async (n: string, role: string) =>
		Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${n}, ${`${n}@example.org`}, 'x', ${role}, '2026-01-01T00:00:00.000Z')`, s)).lastInsertRowid);
	sam = await staff('Sam', 'admin'); jo = await staff('Jo', 'staff');
	[item] = await addItems(await modelId('Camera', 'Cameras', s), 1, [], null, s);
	for (const p of ['keywords', 'tasks']) await setEnabled(p, true, sam, s);
});

it('reads several words, each once', () => expect(wordsIn(' Grip,  needs  two people ;grip\n')).toEqual(['grip', 'needs two people']));

describe('a keyword', () => {
	it('is made as it is put on, once, and shows on the record, in its list and to anybody who asks', async () => {
		await op('putKeyword', { keyword: 'Rush, needs two people', about_kind: 'item', about_id: item }, jo);
		await op('putKeyword', { keyword: 'RUSH', about_kind: 'item', about_id: item }, jo);
		expect(await on('item', item)).toEqual(['needs two people', 'Rush']);
		const list = (await op('listKeywords', {})).data as Json[];
		expect(list.map((w) => [w.name, w.uses]).sort()).toEqual([['Rush', 1], ['needs two people', 1]]);
		expect(((await op('listKeywordUses', { about_kind: 'item', about_id: item })).data as Json[]).map((u) => u.keyword).sort()).toEqual(['Rush', 'needs two people']);
		// One line in the record for each that was put on, and none for the second time.
		expect((await all(sql`SELECT id FROM audit_log WHERE action = 'keyword_put'`, s)).length).toBe(2);
		await op('takeKeyword', { keyword: 'rush', about_kind: 'item', about_id: item }, jo);
		await op('takeKeyword', { keyword: 'rush', about_kind: 'item', about_id: item }, jo);
		expect(await on('item', item)).toEqual(['needs two people']);
		expect((await all(sql`SELECT id FROM audit_log WHERE action = 'keyword_taken'`, s)).length).toBe(1);
		await expect(op('putKeyword', { keyword: 'x', about_kind: 'item', about_id: 999 })).rejects.toThrow(/No record/);
		await expect(op('putKeyword', { keyword: 'x', about_kind: 'moon', about_id: 1 })).rejects.toThrow(/No record/);
		await expect(op('putKeyword', { keyword: Array.from({ length: 40 }, (_, i) => `w${i}`).join(), about_kind: 'item', about_id: item })).rejects.toThrow(/up to 30/);
	});

	it('belongs to a set by name, and only an administrator changes or deletes it', async () => {
		const a = await op('addKeyword', { name: 'Winter', set: 'Season' }), b = await op('addKeyword', { name: 'Summer', set: 'season' });
		expect(b.set).toBe('Season');
		await expect(op('addKeyword', { name: 'WINTER' })).rejects.toThrow(/already/);
		expect(((await op('listKeywords', { set: 'SEASON' })).data as Json[]).length).toBe(2);
		await expect(op('updateKeyword', { id: a.id, name: 'Cold' }, jo)).rejects.toThrow();
		expect(await op('updateKeyword', { id: a.id, name: 'Cold' })).toMatchObject({ name: 'Cold', set: 'Season' });
		await op('putKeyword', { keyword: 'cold', about_kind: 'item', about_id: item });
		await op('deleteKeyword', { id: a.id });
		expect(await on('item', item)).toEqual([]);
	});

	it('follows a person who is merged, and isn’t on the next one who gets the number', async () => {
		const ada = await person('Ada Park'), twin = await person('Ada P'), at = async () => hookContext(s, {}, null);
		await op('putKeyword', { keyword: 'VIP, late', about_kind: 'borrower', about_id: twin });
		await op('putKeyword', { keyword: 'VIP', about_kind: 'borrower', about_id: ada });
		const task = await addTask({ ...(await at()), staffId: sam }, { title: 'Call', notes: '', due_on: null, repeats: '', staff_id: null, about_kind: 'borrower', about_id: twin });
		expect(await mergePeople(ada, twin, sam, PLUGINS, s)).toMatchObject({ ok: true });
		// Its number may be given out again before the minute's job.
		await person('Bo Lane', '2099-01-01T00:00:00.000Z');
		await keywords.hooks!.tick!(await at());
		expect(await on('borrower', ada)).toEqual(['late', 'VIP']);
		await PLUGINS.find((p) => p.id === 'tasks')!.hooks!.tick!(await at());
		expect(await taskOf(pluginDb(s), task.ok ? task.id : 0)).toMatchObject({ about_kind: 'borrower', about_id: ada });
		// Gone, and its number given out again before the minute's job: the new person has none of it.
		await op('putKeyword', { keyword: 'late', about_kind: 'borrower', about_id: ada });
		const last = await person('Cy Moss');
		await op('putKeyword', { keyword: 'late', about_kind: 'borrower', about_id: last });
		await run(sql`DELETE FROM borrowers WHERE id = ${last}`, s);
		// SQLite gives the number out again by itself, Postgres only when told to (a copy put back does that).
		if (onPostgres()) await all(sql`SELECT setval(pg_get_serial_sequence('borrowers', 'id'), ${last}, false)`, s);
		expect(await person('Bo Lane', '2026-02-02T00:00:00.000Z')).toBe(last);
		expect(await on('borrower', last)).toEqual([]);
		await keywords.hooks!.tick!(await at());
		expect(((await op('listKeywordUses', { about_id: last })).data as Json[])).toEqual([]);
	});

	it('stands on the record’s own page, kit models too, where it is added and taken off', async () => {
		const ada = await person('Ada Park'), kit = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Sound kit', '2026-01-01T00:00:00.000Z')`, s)).lastInsertRowid);
		const part = async (kind: 'borrower' | 'kit_model', id: number) => (await recordParts({ id: jo, role: 'staff', perms: ['keywords.use'] } as never, { kind, id }, s))[0];
		const press = async (action: string, o: Json) => {
			const form = new FormData(); for (const [k, v] of Object.entries(o)) form.set(k, String(v));
			return (await keywords.pages!.put.actions![action]({ ...(await hookContext(s, {}, jo)), staffRole: 'staff', terms: {}, url: new URL('http://x/p/keywords/put'), form } as never)) as Json;
		};
		for (const [kind, id, name] of [['borrower', ada, 'Ada Park'], ['kit_model', kit, 'Sound kit']] as const) {
			const sends = { kind, id };
			expect(await part(kind, id)).toMatchObject({ plugin: 'keywords', page: 'put', blocks: [{ type: 'fold' }] });
			expect(await press('put', { ...sends, words: 'VIP' })).toMatchObject({ ok: true, message: 'Added VIP.' });
			expect(JSON.stringify((await part(kind, id)).blocks[0])).toContain('VIP');
			const word = JSON.stringify(await keywords.pages!.word.load!({ ...(await hookContext(s, {}, jo)), staffRole: 'staff', terms: {}, url: new URL(`http://x/p/keywords/word?id=${(await wordsOn(pluginDb(s), kind, id))[0].id}`) } as never));
			expect(word).toContain(name);
			expect(await press('take', { ...sends, word: 'VIP' })).toMatchObject({ ok: true });
			expect((await part(kind, id)).blocks).toHaveLength(1);
			// Said once: no link beside it.
			expect(await aboutLinks({ kind, id }, (p) => p === 'keywords', s)).toEqual([]);
		}
	});
	it('stands as a link on what another plugin’s page shows', async () => {
		expect((await aboutLinks({ kind: 'incident', id: 1 }, (p) => p === 'keywords', s)).map((l) => l.label)).toEqual(['Add keywords']);
	});
});
