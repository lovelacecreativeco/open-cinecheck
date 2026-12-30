// An event a plugin keeps to a permission: that it happened already says something (this booking loses money). Whoever may
// not know it isn't shown it in the activity record, in a workflow's try-out, choices or runs, and nothing runs as them on it.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { activity } from '../../src/lib/server/activity';
import { coreFor } from '../../src/lib/server/plugin-core';
import { apiRequest, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { PageContext, PluginPage } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { makeKey } from '../../src/plugins/api/keys';
import { advance, startRun, tick, type RunRow } from '../../src/plugins/workflows/engine';
import { editPage } from '../../src/plugins/workflows/editor';
import type { Flow } from '../../src/plugins/workflows/flow';
import { runPage, runsPage, templatesPage } from '../../src/plugins/workflows/pages';
import { findHere } from '../../src/plugins/workflows/links';
import { NOT_YOURS } from '../../src/plugins/workflows/reach';
import { create, flowRow, problemsOf, publish } from '../../src/plugins/workflows/store';
import { freshWhere } from '../fresh-db';

type Json = Record<string, any>;
let s: Store, admin: number, helper: number, now: Date;
const can = (who: number) => (p: string) => who === admin || p === 'reports' || p === 'settings' || p.startsWith('workflows.') || p === 'shift-notes.use';
const ctx = (staffId: number | null = admin) => ({ db: pluginDb(s), core: coreFor(staffId, s), now, zone: 'America/New_York', staffId, settings: {} });
const page = (who: number, q = '') => ({ ...ctx(who), staffRole: who === admin ? 'admin' : 'staff', terms: {}, can: can(who), url: new URL(`http://x/p/workflows${q}`) }) as unknown as PageContext;
const see = async (p: PluginPage, who: number, q = '') => (await p.load!(page(who, q))) as Json;
const flow: Flow = { trigger: { kind: 'event', set: { events: 'profit.low' } }, steps: [{ id: 's1', kind: 'op:addShiftNote', set: { text: 'Look at {{trigger.id}}' } }], next: 2 };
/** Booking 4711 is found to keep too little, a moment after the workflow came on. */
const low = () =>
	run(sql`INSERT INTO audit_log (at, staff_id, action, entity, entity_id, data) VALUES (${new Date(now.getTime() + 1000).toISOString()}, NULL, 'profit_low', 'booking', 4711, '{"margin":-12}')`, s);
const made = async (who: number) => {
	const c = await create(ctx(), { name: 'Test', flow });
	if (!c.ok) throw new Error(c.message);
	return { id: c.id, on: await publish(ctx(who), c.id, can(who), Number((await flowRow(pluginDb(s), c.id))!.stamp)) };
};
const later = () => { now = new Date(now.getTime() + 60_000); };
const runs = () => all<RunRow>(sql`SELECT * FROM p_workflows_runs WHERE starts = 'event' ORDER BY id`, s);

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-private'));
	useStore(s); setPluginSource(() => PLUGINS);
	now = new Date();
	const at = now.toISOString();
	const role = Number((await run(
		sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Desk', '["reports","settings","workflows.use","workflows.admin","shift-notes.use"]', ${at})`,
		s
	)).lastInsertRowid);
	const staff = async (name: string, r: string, id: number | null) =>
		Number((await run(sql`INSERT INTO staff (email, password_hash, name, role, role_id, created_at) VALUES (${`${name}@example.org`}, 'x', ${name}, ${r}, ${id}, ${at})`, s)).lastInsertRowid);
	admin = await staff('Sam', 'admin', null); helper = await staff('Jo', 'staff', role);
	for (const id of ['shift-notes', 'pricing', 'profit', 'workflows', 'api']) await setEnabled(id, true, admin, s);
});

describe('an event kept to a permission', () => {
	it('stands in the activity record only for whoever has it, a key included', async () => {
		await low();
		const said = async (may?: (p: string) => boolean) => (await activity({ may }, s)).rows.some((r) => r.entityId === 4711);
		expect(await said(can(admin))).toBe(true);
		expect(await said(can(helper))).toBe(false);
		expect(await said()).toBe(false);
		const asked = async (scopes: string[]) => {
			const k = makeKey();
			await run(sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_at) VALUES (${k.kid}, ${k.hash}, 'K', ${JSON.stringify(scopes)}, ${now.toISOString()})`, s);
			const r = await apiRequest(
				{ method: 'GET', path: '/activity', query: new URLSearchParams(), headers: { authorization: `Bearer ${k.key}` }, body: '', network: '1.2.3.4' } as never,
				'http://x', s
			);
			expect((r as Json).status).toBe(200);
			return JSON.stringify(r).includes('4711');
		};
		expect([await asked(['activity:read']), await asked(['activity:read', 'profit:read'])]).toEqual([false, true]);
	});
	it('isn’t tried, offered or listed to whoever doesn’t have it', async () => {
		await low();
		const q = '/templates?see=low-margin&try=1', their = await see(templatesPage, helper, q), ours = await see(templatesPage, admin, q);
		expect(JSON.stringify(ours.see.tried)).toContain('4711');
		expect(JSON.stringify(their)).not.toContain('4711');
		expect(their.see).toBe(null);
		const used = new FormData(); used.set('template', 'low-margin');
		expect(await templatesPage.actions!.use({ ...ctx(helper), can: can(helper), form: used } as never)).toMatchObject({ ok: false, message: 'That one isn’t here.' });
		const found = async (who: typeof helper) => (await findHere({ ...ctx(who), can: can(who) } as never, { words: 'keeps too little' })).rows.map((r) => r.label);
		expect([await found(admin), await found(helper)]).toEqual([['A booking keeps too little'], []]);
		expect([ours, their].map((x) => x.list.some((t: Json) => t.id === 'low-margin'))).toEqual([true, false]);
		const c = await create(ctx(), { name: 'Mine', flow: { ...flow, trigger: { kind: 'event', set: { events: '' } } } }) as Json;
		const choices = async (who: number) => JSON.stringify(await see(editPage, who, `/edit?id=${c.id}&step=trigger`)).includes('profit.low');
		expect([await choices(admin), await choices(helper)]).toEqual([true, false]);
		const d = await create(ctx(), { name: 'Theirs', flow }) as Json;
		const tried = JSON.stringify(await see(editPage, helper, `/edit?id=${d.id}&panel=try&go=1`));
		expect(tried).not.toContain('4711');
		expect(JSON.stringify(await see(editPage, helper, `/edit?id=${d.id}&panel=try&go=1&about=4711`))).not.toContain('"tried":true');
	});
	it('can’t start a workflow of somebody who doesn’t have it, not even one published while they did', async () => {
		expect((await problemsOf(ctx(helper), flow, can(helper))).map((p) => p.why[0])).toEqual([NOT_YOURS]);
		expect((await made(helper)).on).toMatchObject({ ok: false });
		const w = await made(admin);
		expect(w.on).toMatchObject({ ok: true });
		await tick({ ...ctx(null) } as never, { clock: () => now });
		await low(); later();
		await tick({ ...ctx(null) } as never, { clock: () => now });
		expect(await runs()).toHaveLength(1);
		// Now as if somebody had published it whose role was made less since.
		await run(sql`UPDATE p_workflows_flows SET published_by = ${helper} WHERE id = ${w.id}`, s);
		await low(); later();
		await tick({ ...ctx(null) } as never, { clock: () => now });
		expect(await runs()).toHaveLength(1);
	});
	it('isn’t told by the runs either: which record it was is left out', async () => {
		const w = await made(admin), f = (await flowRow(pluginDb(s), w.id))!;
		const r = (await startRun(ctx(null), f as never, { once: 'e1', kind: 'booking', id: 4711, trigger: { event: 'profit.low', id: 4711, kind: 'booking', data: {} } }))!;
		await advance(ctx(null), r.id, { clock: () => now });
		// One it started in turn, about the same record.
		const child = (await startRun(ctx(null), f as never, { once: 'r1', kind: 'booking', id: 4711, trigger: { given: {}, from: { workflow: 'Test', run: r.id, event: 'profit.low' } } }))!;
		expect(JSON.stringify(await see(runsPage, admin, '/runs'))).toContain('4711');
		expect(JSON.stringify(await see(runsPage, helper, '/runs'))).not.toContain('4711');
		for (const id of [r.id, child.id]) {
			expect(JSON.stringify(await see(runPage, admin, `/run?id=${id}`))).toContain('4711');
			expect(JSON.stringify(await see(runPage, helper, `/run?id=${id}`))).not.toContain('4711');
		}
	});
});
