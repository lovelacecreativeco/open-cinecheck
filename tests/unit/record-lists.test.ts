// Models, items, kits, kinds of kit and people as lists: every column there is sorts, both ways, with plugins' fields among
// them; names go by last name; and what a device chose is what is drawn.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { itemList, kitList, kitModelList, modelList, peopleList } from '../../src/lib/server/record-lists';
import { makeKit } from '../../src/lib/server/gear-records';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { Plugin } from '../../src/lib/plugin-api';
import type { ListAnswer, Looker } from '../../src/lib/server/booking-lists';
import { freshWhere } from '../fresh-db';

const made = '2027-01-01T00:00:00.000Z';
const plug = {
	id: 'test-fields', name: 'Test fields', version: '1', description: 'Fields for a test.', migrations: [],
	fields: [
		{ key: 'rate', label: 'A day', type: 'money', on: ['model', 'kit_model'], column: true }, { key: 'grade', label: 'Grade', type: 'select', on: ['model', 'item', 'borrower'], options: [{ value: 'z', label: 'Best' }, { value: 'a', label: 'Worn' }] },
		{ key: 'secret', label: 'Secret', type: 'text', on: ['model'], permission: 'settings' }
	]
} as unknown as Plugin;
let s: Store;
const boss: Looker = { id: 1, role: 'admin' } as Looker, clerk = { id: 2, role: 'staff', permissions: ['catalog'] } as unknown as Looker;
const all = (n: number) => n, at = (q: string) => new URLSearchParams(q);
const names = (l: ListAnswer, key = 'name') => l.rows.map((r) => r.cells[key]?.text);
const field = (entity: string, id: number, name: string, value: string) => sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'test-fields', ${name}, ${entity}, ${id}, created_at, ${value} FROM ${sql.table(`${entity}s`)} WHERE id = ${id}`;

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-record-lists'));
	useStore(s);
	setPluginSource(() => [plug]);
	await setEnabled('test-fields', true, 1, s);
	const a = await modelId('Camera A', 'Cameras', s), z = await modelId('Zoom 24', 'Lenses', s), n = await modelId('Any cable', '', s);
	await addItems(a, 3, [], null, s);
	await addItems(z, 1, [], null, s);
	await run(field('model', a, 'rate', '9000'), s);
	await run(field('model', z, 'rate', '10000'), s);
	await run(field('model', a, 'grade', 'a'), s);
	await run(field('model', z, 'grade', 'z'), s);
	expect(n).toBeGreaterThan(0);
	for (const [name, group] of [['Zoe Adams', 'B'], ['Al Zim', 'A'], ['Ana de la Cruz', '']]) await run(sql`INSERT INTO borrowers (name, group_name, created_at) VALUES (${name}, ${group}, ${made})`, s);
});

describe('every column sorts', () => {
	const each = async (load: (p: URLSearchParams) => Promise<ListAnswer>) => {
		const l = await load(at(''));
		expect(l.columns.every((c) => c.sort), l.columns.filter((c) => !c.sort).map((c) => c.key).join()).toBe(true);
		for (const c of l.columns) for (const k of [c.key, `-${c.key}`]) {
			const r = await load(at(`sort=${k}`));
			expect(r.sort, k).toBe(k);
			expect(r.rows.length, k).toBe(l.rows.length);
		}
		expect((await load(at('sort=password_hash'))).sort).toBe('');
	};
	it('models', () => each((p) => modelList(p, boss, {}, all, s)));
	it('items', () => each((p) => itemList(p, boss, {}, all, new Date(made), s)));
	it('people', () => each((p) => peopleList(p, boss, { person: 'Name', group: 'Class' }, {}, all, s)));
	it('kits and their kinds', async () => {
		expect(await makeKit({ name: 'Camera kit 1', kind: 'Camera kit' } as never, 1, s).catch((e: Error) => e.message)).toBeTruthy();
		await each((p) => kitList(p, {}, all, s));
		await each((p) => kitModelList(p, boss, {}, all, s));
	});
});

describe('the models list', () => {
	it('sorts a plugin’s money as money, a choice by its words, and nothing last', async () => {
		expect(names(await modelList(at('sort=f_test-fields__rate'), boss, {}, all, s))).toEqual(['Camera A', 'Zoom 24', 'Any cable']);
		expect(names(await modelList(at('sort=-f_test-fields__rate'), boss, {}, all, s))).toEqual(['Zoom 24', 'Camera A', 'Any cable']);
		expect(names(await modelList(at('sort=f_test-fields__grade'), boss, {}, all, s))).toEqual(['Zoom 24', 'Camera A', 'Any cable']);
	});
	it('shows a field that says it is a column, offers the rest, and keeps one for those who may see it', async () => {
		const l = await modelList(at(''), boss, {}, all, s), on = (x: ListAnswer) => x.on.map((c) => c.key);
		expect(on(l)).toContain('f_test-fields__rate');
		expect(on(l)).not.toContain('f_test-fields__grade');
		expect(on(await modelList(at(''), boss, { 'f_test-fields__grade': true, in_kits: false, name: false }, all, s))).toEqual(expect.arrayContaining(['name', 'f_test-fields__grade']));
		expect((await modelList(at('sort=f_test-fields__secret'), clerk, {}, all, s))).toMatchObject({ sort: '', columns: expect.not.arrayContaining([expect.objectContaining({ key: 'f_test-fields__secret' })]) });
	});
	it('reads only as many rows as it is asked for', async () => expect(await modelList(at('sort=name'), boss, {}, () => 2, s)).toMatchObject({ total: 3, rows: { length: 2 } }));
});

describe('people', () => {
	const list = (q: string, size = all) => peopleList(at(q), boss, { person: 'Name', group: 'Class' }, {}, size, s);
	it('go by first name, by last name, and both ways', async () => {
		expect(names(await list(''))).toEqual(['Al Zim', 'Ana de la Cruz', 'Zoe Adams']);
		expect(names(await list('sort=name.last'))).toEqual(['Zoe Adams', 'Ana de la Cruz', 'Al Zim']);
		expect(names(await list('sort=-name.last', () => 2))).toEqual(['Al Zim', 'Ana de la Cruz']);
	});
	it('narrow to a class and to who has gear out', async () => {
		expect(names(await list('group=A'))).toEqual(['Al Zim']);
		expect(names(await list('gear=out'))).toEqual([]);
		expect((await list('gear=none')).total).toBe(3);
	});
});
