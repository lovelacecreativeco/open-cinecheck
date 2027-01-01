// What a plugin puts on the record it is about (src/lib/plugin-api.md): its part of the page, whose forms are pressed and answered
// there with the rights of the plugin's own page; fields that depend on its settings; and word before one of them changes.
// Turned off, none of it shows and every value is kept.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { recordParts, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { partAction } from '../../src/lib/server/record-part';
import { fieldsOn, fieldViews, saveFields, valuesOf } from '../../src/lib/server/record-fields';
import type { FieldChange, PageContext, PartOf, Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store, item = 0, model = 0;
let told: FieldChange[] = [], pressed: Array<{ record: PageContext['record']; note: string; role: string }> = [], broken = false;
const care: Plugin = {
	id: 'care-test', name: 'Care', description: 'For the tests.', version: 1, settings: [], migrations: [],
	pages: {
		'': { title: 'Care', load: () => ({ blocks: [] }), actions: {
			note: (c: PageContext & { form: FormData }) => {
				const note = String(c.form.get('note') ?? '');
				if (!note) return { ok: false, errors: { note: 'Write something.' } };
				pressed.push({ record: c.record, note, role: c.staffRole });
				return { ok: true, message: 'Noted.' };
			},
			go: () => ({ ok: true, redirect: '/p/care-test' }),
			away: () => ({ ok: true, redirect: 'https://elsewhere.example/' }),
			wipe: () => ({ ok: true, message: 'Wiped.' })
		}, adminActions: ['wipe'] }
	},
	hooks: {
		recordParts: (_c: unknown, e: PartOf) => (e.kind === 'item' ? { title: 'Care', blocks: [{ type: 'text', text: `Looks after item ${e.id}` }], page: 'not-a-page' } : null),
		recordFields: () => {
			if (broken) throw new Error('no');
			return [{ key: 'hours', on: ['model'], label: 'Hours', type: 'number', column: true }];
		},
		fieldChanging: (_c: unknown, e: FieldChange) => { told.push(e); }
	}
} as unknown as Plugin;
/** One with a page and nothing on records. */
const plain = { ...care, id: 'plain-test', name: 'Plain', hooks: {} } as unknown as Plugin;
const who = (perms: string[], allOf = false) => ({ id: 1, name: 'A', role: allOf ? 'admin' : 'staff', all: allOf, perms }) as never;
const press = (o: { of?: string; page?: string; fields?: Record<string, string>; perms?: string[]; admin?: boolean } = {}) => {
	const body = new FormData(); for (const [k, v] of Object.entries(o.fields ?? { _action: 'note', note: 'Loose screw' })) body.set(k, v);
	const url = new URL(`http://x/admin/items/${item}?/part&of=${o.of ?? 'care-test'}${o.page ? `&page=${o.page}` : ''}`);
	return partAction('item')({ locals: { staff: who(o.perms ?? ['care-test.use'], o.admin) }, url, params: { id: String(item) }, request: new Request(url, { method: 'POST', body }) } as never) as Promise<unknown>;
};
beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('on-records')); useStore(s); setPluginSource(() => [care, plain]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', '2026-01-01T00:00:00.000Z')`, s);
	await setEnabled('care-test', true, 1, s); await setEnabled('plain-test', true, 1, s);
	model = await modelId('Camera', 'Cameras', s); [item] = await addItems(model, 1, [], null, s);
	told = []; pressed = []; broken = false;
});

describe('a plugin’s part of a record’s page', () => {
	it('is there for who may use the plugin, on the kinds it speaks of, and gone when it is off', async () => {
		const on = (kind: 'item' | 'model', perms = ['care-test.use']) => recordParts(who(perms), { kind, id: kind === 'item' ? item : model }, s);
		// A page it doesn't have is the first one, never an address that leads nowhere.
		expect(await on('item')).toMatchObject([{ plugin: 'care-test', title: 'Care', page: '', blocks: [{ type: 'text', text: `Looks after item ${item}` }] }]);
		expect(await on('model')).toEqual([]);
		expect(await on('item', [])).toEqual([]);
		await setEnabled('care-test', false, 1, s);
		expect(await on('item')).toEqual([]);
	});
	it('its form is answered on the record, and the action knows which record that is', async () => {
		expect(await press()).toMatchObject({ part: { of: 'care-test', ok: true, message: 'Noted.' } });
		expect(pressed).toEqual([{ record: { kind: 'item', id: item }, note: 'Loose screw', role: 'staff' }]);
		expect(await press({ fields: { _action: 'note', note: '' } })).toMatchObject({ status: 400, data: { part: { of: 'care-test', ok: false, errors: { note: 'Write something.' } } } });
		expect(pressed).toHaveLength(1);
	});
	it('keeps the rights of the plugin’s own page', async () => {
		await expect(press({ perms: [] })).rejects.toMatchObject({ status: 403 });
		expect(await press({ fields: { _action: 'wipe' } })).toMatchObject({ status: 403, data: { part: { ok: false, message: 'Only administrators can do that.' } } });
		expect(await press({ fields: { _action: 'wipe' }, admin: true })).toMatchObject({ part: { ok: true, message: 'Wiped.' } });
		await expect(press({ of: 'nobody' })).rejects.toMatchObject({ status: 404 });
		await expect(press({ page: 'missing' })).rejects.toMatchObject({ status: 404 });
		await expect(press({ of: 'plain-test', perms: ['plain-test.use'] })).rejects.toMatchObject({ status: 404 });
		await expect(press({ fields: { _action: 'constructor' } })).rejects.toMatchObject({ status: 404 });
		await setEnabled('care-test', false, 1, s);
		await expect(press()).rejects.toMatchObject({ status: 404 });
		expect(pressed).toEqual([]);
	});
	it('sends a person on within the program only', async () => {
		await expect(press({ fields: { _action: 'go' } })).rejects.toMatchObject({ status: 303, location: '/admin/p/care-test' });
		expect(await press({ fields: { _action: 'away' } })).toMatchObject({ part: { ok: true } });
	});
});

describe('fields a plugin works out', () => {
	const save = (v: string) => { const f = new FormData(); f.set('f_care-test__hours', v); return saveFields('model', model, f, 'admin', 1, s); };
	const names = async () => (await fieldsOn('model', s, 'admin')).map((f) => f.name);
	it('are saved like any other, and the plugin is told before each change', async () => {
		expect(await names()).toContain('f_care-test__hours');
		expect(await save('12')).toMatchObject({ errors: {}, changed: 1 });
		expect(await save('12')).toMatchObject({ changed: 0 });
		expect(await save('15')).toMatchObject({ changed: 1 });
		expect(await save('')).toMatchObject({ changed: 1 });
		expect(told.map((t) => [t.kind, t.id, t.field, t.from, t.to])).toEqual([['model', model, 'hours', null, '12'], ['model', model, 'hours', '12', '15'], ['model', model, 'hours', '15', null]]);
	});
	it('are hidden while the plugin is off, and back with what was in them', async () => {
		await save('12');
		await setEnabled('care-test', false, 1, s);
		expect(await names()).not.toContain('f_care-test__hours');
		expect(await get(sql`SELECT value FROM record_fields WHERE plugin = 'care-test'`, s)).toEqual({ value: '12' });
		await setEnabled('care-test', true, 1, s);
		expect((await valuesOf('model', [model], s)).get(model)).toMatchObject({ 'f_care-test__hours': '12' });
		expect(JSON.stringify(await fieldViews('model', model, 'admin', s))).toContain('"12"');
	});
	it('one that fails adds none, and the record still opens', async () => {
		await save('12'); broken = true;
		const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await names()).not.toContain('f_care-test__hours');
		expect(quiet).toHaveBeenCalled(); quiet.mockRestore();
		expect(await all(sql`SELECT value FROM record_fields WHERE plugin = 'care-test'`, s)).toHaveLength(1);
	});
});
