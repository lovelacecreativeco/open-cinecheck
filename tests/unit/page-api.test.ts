// Page buttons as API addresses (src/lib/page-api.ts): the same rules as the page, and an answer about the right record.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setSetting } from '../../src/lib/server/settings';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { mig } from '../../src/plugins/kit';
import { centsBox, dayBox, idBox, oneBox, textBox, timeBox, wholeBox, withPageApi, yesBox, type PageApi } from '../../src/lib/page-api';
import type { ApiCall, Plugin } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

let s: Store, admin: number, helper: number, last: Record<string, unknown>;
const now = () => new Date().toISOString();
const S = { type: 'string' };
const base: Plugin = {
	id: 'jars', name: 'Jars', description: 'Jars.', version: 1, category: 'Other', migrations: [mig('001_jars', 'CREATE TABLE p_jars_jars (id INTEGER PRIMARY KEY, name TEXT NOT NULL)')],
	pages: {
		'': {
			title: 'Jars', adminActions: ['smash'], load: async () => ({}),
			actions: {
				make: async (ctx) => {
					last = { ...Object.fromEntries(ctx.form), role: ctx.staffRole };
					if (!ctx.form.get('name')) return { ok: false, message: 'Not saved yet.', errors: { name: 'Give the jar a name.' } };
					const old = await ctx.db.get<{ id: number }>('SELECT id FROM p_jars_jars WHERE name = ?', String(ctx.form.get('name')));
					if (old) return { redirect: `/p/jars?id=${old.id}` };
					await ctx.db.run('INSERT INTO p_jars_jars (name) VALUES (?)', String(ctx.form.get('name')));
					return { redirect: '/p/jars' };
				},
				post: async (ctx) => (ctx.form.get('how') === 'later' ? { ok: false, waiting: true, message: 'It goes by itself when the email works.' } : { ok: false, message: 'The jar has no address.' }),
				smash: async (ctx) => { await ctx.db.run('DELETE FROM p_jars_jars WHERE id = ?', Number(ctx.form.get('id'))); return { ok: true, message: 'Smashed.' }; }
			}
		}
	}
} as Plugin;
const api: PageApi = {
	scope: 'jars', scopes: [{ key: 'jars:read', label: 'Read jars', hint: 'All of them.', permission: 'jars.use' }, { key: 'jars:write', label: 'Make jars', hint: 'New ones.', permission: 'jars.use' }, { key: 'jars:manage', label: 'Smash jars', hint: 'For good.', permission: 'jars.admin' }],
	records: [{ schema: 'Jar', word: 'jar', table: 'p_jars_jars', path: '/jars', fields: { name: ['t.name', S] }, list: { op: 'listJars', summary: 'List jars' }, get: { op: 'getJar', summary: 'One jar' } }],
	acts: [
		{ op: 'makeJar', path: '/jars', page: '', action: 'make', summary: 'Make a jar', answers: 'Jar', which: 'made', takes: { name: textBox('name', 10), price: centsBox('price'), from: timeBox('from'), day: dayBox('day'), owner_id: idBox('owner', '', false, 'm'), lid: yesBox('lid'), size: wholeBox('size', 1, 9), kind: oneBox('kind', ['glass', 'tin']) }, fill: () => ({ lid: 'yes', size: 3 }) },
		{ op: 'postJar', path: '/jars/{id}/post', page: '', action: 'post', id: 'id', summary: 'Post a jar', takes: { how: textBox('how', 10) } },
		{ op: 'smashJar', path: '/jars/{id}', method: 'DELETE', page: '', action: 'smash', id: 'id', summary: 'Smash a jar', undoes: true }
	]
};
const jars = withPageApi(base, api);
const op = (name: string, args: Record<string, unknown> = {}, who = admin) => coreFor(1, s).operate!(name, args, who);

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-page-api'));
	useStore(s);
	setPluginSource(() => [...PLUGINS, jars]);
	const staff = async (name: string, role: string, perms: string[]) => Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, role_id, created_at) VALUES (${name + '@example.org'}, 'x', ${name}, ${role}, ${Number((await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES (${name}, ${JSON.stringify(perms)}, ${now()})`, s)).lastInsertRowid)}, ${now()})`, s)).lastInsertRowid);
	admin = await staff('Sam', 'admin', []);
	helper = await staff('Jo', 'staff', ['jars.use']);
	await setEnabled('jars', true, admin, s);
});

describe('page buttons as addresses', () => {
	it('fill in the page’s own form: every kind of box is written as the page would', async () => {
		await setSetting('time_zone', 'America/New_York', s);
		await op('makeJar', { name: 'Jam', price: 1205, from: '2026-01-05T17:30:00Z', day: '2026-01-06', owner_id: 12, lid: false, size: 4, kind: 'tin' });
		expect(last).toEqual({ name: 'Jam', price: '12.05', from: '2026-01-05T12:30', day: '2026-01-06', owner: 'm12', size: '4', kind: 'tin', role: 'admin' });
	});
	it('what was left out is what the form shows, and a tick can be taken off', async () => {
		await op('makeJar', { name: 'Jam' });
		expect(last).toEqual({ name: 'Jam', lid: 'yes', size: '3', role: 'admin' });
	});
	it('refuse what isn’t right before the page is asked, by the name that was sent', async () => {
		last = {};
		for (const [bad, word] of [[{ price: 1.5 }, '`price`'], [{ price: -1 }, '`price`'], [{ from: 'tomorrow' }, '`from`'], [{ day: '6 Jan' }, '`day`'], [{ owner_id: 'x' }, '`owner_id`'], [{ lid: 'yes' }, '`lid`'], [{ size: 10 }, '`size`'], [{ kind: 'wood' }, '`kind`'], [{ name: 'x'.repeat(11) }, '`name`'], [{ color: 'red' }, '`color`']] as const) await expect(op('makeJar', { name: 'Jam', ...bad })).rejects.toThrow(word);
		expect(last).toEqual({});
	});
	it('say no in the page’s words, and about which field', async () => {
		await expect(op('makeJar', { size: 2 })).rejects.toMatchObject({ status: 422, message: 'Give the jar a name.' });
		await expect(op('postJar', { id: 1 })).rejects.toMatchObject({ status: 409, message: 'The jar has no address.' });
	});
	it('an email that waits isn’t a no: nobody should send it again', async () => {
		await expect(op('postJar', { id: 1, how: 'later' })).resolves.toEqual({ message: 'It goes by itself when the email works.' });
	});
	it('answer with the record that was made, or the one that was there already', async () => {
		const a = (await op('makeJar', { name: 'Jam' })) as { id: number };
		const b = (await op('makeJar', { name: 'Tea' })) as { id: number };
		expect(b).toEqual({ id: a.id + 1, name: 'Tea' });
		expect(await op('makeJar', { name: 'Jam' })).toEqual({ id: a.id, name: 'Jam' });
		expect(await op('getJar', { id: b.id })).toEqual(b);
		expect(await op('listJars', { limit: 1 })).toEqual({ data: [{ id: a.id, name: 'Jam' }], next_after: a.id });
		await expect(op('getJar', { id: 99 })).rejects.toMatchObject({ status: 404 });
	});
	it('what only an administrator does on the page, only an administrator does here', async () => {
		const a = (await op('makeJar', { name: 'Jam' }, helper)) as { id: number };
		expect(last.role).toBe('staff');
		await expect(op('smashJar', { id: a.id }, helper)).rejects.toMatchObject({ status: 403 });
		expect(await get(sql`SELECT name FROM p_jars_jars`, s)).toEqual({ name: 'Jam' });
		await op('smashJar', { id: a.id });
		expect(await get(sql`SELECT name FROM p_jars_jars`, s)).toBeUndefined();
	});
	it('a key holds what its scopes say, and is never an administrator by itself', async () => {
		const route = jars.apiRoutes!.find((r) => r.op === 'makeJar')!, { pluginDb } = await import('../../src/lib/server/plugins');
		const call = (scopes: string[]): ApiCall => ({ id: null, query: new URLSearchParams(), body: JSON.stringify({ name: 'Jam' }), may: (x: string) => scopes.includes(x), by: { key: 7 } }) as unknown as ApiCall;
		const ctx = { db: pluginDb(s), core: coreFor(null, s), settings: {}, now: new Date(), staffId: null, zone: 'UTC', origin: 'https://example.org' };
		await route.run(ctx as never, call(['jars:write']));
		expect(last.role).toBe('staff');
		await route.run(ctx as never, call(['jars:write', 'jars:manage']));
		expect(last.role).toBe('admin');
	});
	it('won’t start with a button the page doesn’t have', () => {
		expect(() => withPageApi(base, { ...api, acts: [{ op: 'x', path: '/x', page: '', action: 'melt', summary: 'Melt' }] })).toThrow('no action “melt”');
	});
});

describe('every plugin’s addresses', () => {
	it('take the page’s permission, and the scope that goes with it', () => {
		const wrong: string[] = [];
		for (const p of PLUGINS) for (const r of p.apiRoutes ?? []) {
			const scope = (p.apiScopes ?? []).find((x) => x.key === r.scope), boss = `${p.id}.admin`;
			if (r.scope?.endsWith(':manage') && (scope?.permission ?? r.permission) !== boss) wrong.push(`${r.op}: ${r.scope} is for ${scope?.permission}`);
			// A key's scope for everyday work never opens what the page keeps for administrators.
			if (r.writes && r.permission === boss && scope?.permission !== boss) wrong.push(`${r.op}: only for administrators, but ${r.scope} opens it`);
		}
		expect(wrong).toEqual([]);
	});
	it('an event that says what it is about names a record an address reads', async () => {
		const { readerName } = await import('../../src/plugins/workflows/offers');
		const { ROUTES } = await import('../../src/lib/operations/routes');
		const ops = new Set<string>([...ROUTES.map((r) => r.op as string), ...PLUGINS.flatMap((p) => (p.apiRoutes ?? []).map((r) => r.op))]);
		const lost = PLUGINS.flatMap((p) => (p.events ?? []).filter((e) => e.about && !ops.has(readerName(e.about))).map((e) => `${p.id} ${e.type}: ${e.about}`));
		expect(lost).toEqual([]);
	});
});
