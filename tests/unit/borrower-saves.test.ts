// Changing a person: the page and the API check a phone by the same rule, only what changes is checked, and a save that
// changes nothing leaves no trace that a workflow or a webhook would take for a change.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { checkBorrowerInput, phoneOk, readBorrower } from '../../src/lib/server/borrowers';
import { changeModel } from '../../src/lib/server/gear-records';
import { modelId } from '../../src/lib/server/catalog';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { actions } from '../../src/routes/admin/borrowers/[id]/+page.server';
import { freshWhere } from '../fresh-db';

let s: Store, sam: number, ada: number;
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const saves = () => all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'borrower_saved' ORDER BY id`, s);
const ADA = { name: 'Ada Park', email: 'ada@example.org', phone: '555 0100 desk', group_name: 'Video 1', notes: '' };
const save = async (o: Partial<typeof ADA>) => (await (actions.save as (e: unknown) => Promise<unknown>)({ request: { formData: async () => form({ ...ADA, ...o }) }, params: { id: String(ada) }, locals: { staff: { id: sam, role: 'admin', all: true, perms: [] } } })) as { saved?: boolean; status?: number; data?: { errors: Record<string, string> } };

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-borrower-saves'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	const at = new Date().toISOString();
	sam = Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES ('sam@example.org', 'x', 'Sam', 'admin', ${at})`, s)).lastInsertRowid);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, phone, group_name, created_at) VALUES (${ADA.name}, ${ADA.email}, ${ADA.phone}, ${ADA.group_name}, ${at})`, s)).lastInsertRowid);
});

describe('a phone', () => {
	it('is digits as people write them, an extension too, the same for a page and the API', () => {
		for (const [v, ok] of [['555 010 0199', true], ['+1 (555) 010-0199', true], ['555.010.0199 x12', true], ['555 010 0199 ext. 4', true], ['555 0100 desk', false], ['ask Bo', false], ['12345', false], ['5'.repeat(41), false]] as const) {
			expect(phoneOk(v), v).toBe(ok);
			expect(readBorrower(form({ name: 'A', phone: v })).errors.phone === undefined, v).toBe(ok);
			expect(checkBorrowerInput({ name: 'A', email: 'a@example.org', phone: v }).ok, v).toBe(ok);
		}
	});
});

describe('the page', () => {
	it('refuses a phone the API would refuse, and leaves an old one that isn’t touched', async () => {
		expect(await save({ phone: '555 0100 j1' })).toMatchObject({ status: 400, data: { errors: { phone: expect.stringContaining('digits') } } });
		expect(await save({ group_name: 'Video 2' })).toEqual({ saved: true });
		expect(await get(sql`SELECT phone, group_name FROM borrowers WHERE id = ${ada}`, s)).toEqual({ phone: ADA.phone, group_name: 'Video 2' });
		expect((await saves()).map((r) => JSON.parse(r.data))).toEqual([{ fields: 'group' }]);
	});
	it('saved again as it was: said to be saved, and nothing is written down', async () => {
		expect(await save({})).toEqual({ saved: true });
		expect(await save({})).toEqual({ saved: true });
		expect(await saves()).toEqual([]);
		await save({ name: 'Ada Lee', notes: 'Left-handed' });
		expect((await saves()).map((r) => JSON.parse(r.data).fields)).toEqual(['name,notes']);
	});
});

describe('the API and a step', () => {
	it('changing only the group isn’t refused for a phone nobody touched', async () => {
		const core = coreFor(sam, s);
		expect(await core.updateBorrower(ada, { group: 'Video 3' })).toEqual({ ok: true, changed: ['group'] });
		expect(await core.updateBorrower(ada, { phone: 'ring twice' })).toMatchObject({ ok: false, field: 'phone' });
		expect(await core.updateBorrower(ada, { phone: ADA.phone, name: ADA.name })).toEqual({ ok: true, changed: [] });
		expect(await core.updateBorrower(ada, { phone: '555 010 0199 x12', email: 'Ada@Example.org' })).toEqual({ ok: true, changed: ['phone'] });
		expect(await get(sql`SELECT phone, email, group_name FROM borrowers WHERE id = ${ada}`, s)).toEqual({ phone: '555 010 0199 x12', email: 'ada@example.org', group_name: 'Video 3' });
	});
	it('a model saved as it was isn’t a change either', async () => {
		const m = await modelId('Camera A', 'Cameras', s), said = async () => (await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'model_saved' ORDER BY id`, s)).map((r) => JSON.parse(r.data).fields);
		await changeModel(m, { name: 'Camera A', category: 'Cameras', description: '' }, sam, s);
		expect(await said()).toEqual([]);
		await changeModel(m, { name: 'Camera B', category: 'Bodies' }, sam, s);
		expect(await said()).toEqual(['name,category']);
	});
});
