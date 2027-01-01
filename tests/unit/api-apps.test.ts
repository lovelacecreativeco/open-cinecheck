// What a phone app needs of the API (opencinecheck.com/docs/developers/api): a person signs in with a code and can do what their role allows, a
// scan is looked up, counted out and in, sent late with when it happened, and a copy kept up to date. And a plugin nobody
// here has heard of adds an address of its own, which is answered, documented and a tool like the rest.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all, type Store } from '../../src/lib/server/db';
import { addItems, deleteRecord, modelId } from '../../src/lib/server/catalog';
import { convertModel, setStock } from '../../src/lib/server/stock';
import { apiRequest, saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { createSession, endOtherSessions, setPassword, staffForSession } from '../../src/lib/server/auth';
import { APP_DAYS, connectApp, connectedApps, endApp, makeAppCode, staffForApp } from '../../src/lib/server/app-sign-in';
import { saveRole } from '../../src/lib/server/roles';
import { api } from '../../src/plugins/api/index';
import { pricing } from '../../src/plugins/pricing/index';
import { makeKey, SCOPES } from '../../src/plugins/api/keys';
import { EARLIER_WHY } from '../../src/lib/operations/routes';
import { EARLIER_REASONS } from '../../src/lib/earlier';
import type { Plugin } from '../../src/lib/plugin-api';
import { fields, notFound, ok, S, textField } from '../../src/lib/api-kit';
import { freshWhere } from '../fresh-db';

let s: Store, boss: number, sam: number, model: number, ids: number[], ada: number;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H).toISOString();
const ORIGIN = 'https://gear.example.org';
type Err = { error: { code: string; message: string; field?: string; url?: string } };
const J = <T = Record<string, unknown>>(r: { json: unknown }) => r.json as T;

/** A plugin made up here: the API plugin and the core have never heard of it. */
const loans: Plugin = {
	id: 'loans', name: 'Long loans', description: 'x', version: 1, migrations: [], settings: [{ key: 'greeting', label: 'Greeting', type: 'text', default: 'Hello' }],
	apiScopes: [{ key: 'loans:write', label: 'Close loans', hint: '', permission: 'loans.admin' }],
	apiSchemas: { Loan: { type: 'object', properties: { id: S.id, said: S.str } }, LoanNote: { type: 'object', required: ['note'], properties: { note: S.str } } },
	apiRoutes: [
		{ op: 'getLoan', method: 'GET', path: '/loans/{id}', scope: 'bookings:read', summary: 'One loan', ok: { status: 200, schema: 'Loan' }, run: (ctx, { id }) => (id === 7 ? ok({ id, said: `${ctx.settings.greeting} ${ctx.staffId ?? 'key'}` }) : notFound('loan')) },
		{ op: 'closeLoan', method: 'POST', path: '/loans/{id}/close', scope: 'loans:write', writes: true, summary: 'Close a loan', body: 'LoanNote', ok: { status: 200, schema: 'Loan' }, run: async (ctx, { id, body, by }) => { const note = textField(fields(body, ['note']), 'note', 20, true)!; await ctx.core.audit('loan_closed', 'loan', id, by); return ok({ id, said: note }); } },
		// Taken already, or not an address: left out.
		{ op: 'getMe', method: 'GET', path: '/loans/me', scope: 'any', summary: 'x', ok: { status: 200, schema: 'Loan' }, run: () => ok({ taken: true }) },
		{ op: 'loansTakeModels', method: 'GET', path: '/models', scope: null, summary: 'x', ok: { status: 200, schema: 'Loan' }, run: () => ok({ taken: true }) },
		{ op: 'loansOdd', method: 'GET', path: '/Loans/../x', scope: null, summary: 'x', ok: { status: 200, schema: 'Loan' }, run: () => ok({ taken: true }) }
	]
};

const form = (v: Record<string, string>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
};
const staff = async (name: string, role: 'admin' | 'staff') =>
	Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name.toLowerCase() + '@example.org'}, 'x', ${role}, ${at(0)})`, s)).lastInsertRowid);
const call = async (method: string, path: string, token: string | null, body?: unknown, q = '', more: Record<string, string> = {}) =>
	(await apiRequest({ method, path, query: new URLSearchParams(q), headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...more }, body: body === undefined ? '' : JSON.stringify(body), network: `n${Math.random()}` }, ORIGIN, s))!;
async function key(...scopes: string[]) {
	const k = makeKey();
	await run(sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_at) VALUES (${k.kid}, ${k.hash}, 'Test', ${JSON.stringify(scopes)}, ${at(0)})`, s);
	return k.key;
}
const signIn = async (who: number, device = 'Phone') => J<{ token: string }>(await call('POST', 'connect', null, { code: (await makeAppCode(who, new Date(), s)).code, device })).token;
const codeOf = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
const book = async (t: string, lines: unknown[], from = -1, to = 24) => J<{ id: number; lines: Array<{ id: number }> }>(await call('POST', 'bookings', t, { borrower_id: ada, pickup_at: at(from), return_at: at(to), lines }));

beforeEach(async () => {
	s = await openStore(await freshWhere('apps'));
	setPluginSource(() => [api, loans, pricing]);
	boss = await staff('Boss', 'admin');
	sam = await staff('Sam', 'staff');
	await setEnabled('api', true, boss, s);
	await saveSettings('api', form({ apps: 'yes' }), boss, s);
	model = await modelId('Tripod', 'Grip', s);
	ids = await addItems(model, 3, ['SN-1', 'SN-2', 'SN-3'], null, s);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada', 'ada@example.org', ${at(0)})`, s)).lastInsertRowid);
});

describe('signing in from an app', () => {
	it('a code works once, within ten minutes, however it is typed; the newest replaces the one before', async () => {
		const now = new Date();
		const first = await makeAppCode(sam, now, s);
		const { code } = await makeAppCode(sam, now, s);
		expect(code).toMatch(/^[2-9A-HJKMNP-TV-Z]{5}-[2-9A-HJKMNP-TV-Z]{5}$/);
		expect(await connectApp(first.code, 'Phone', now, s)).toBeNull();
		expect(await connectApp(code, 'Phone', new Date(now.getTime() + 10 * 60_000), s)).toBeNull();
		const got = await connectApp(` ${code.toLowerCase().replace('-', ' ')}`, 'Phone', now, s);
		expect(got!.staffId).toBe(sam);
		expect(await connectApp(code, 'Phone', now, s)).toBeNull();
		// Two at the same moment: one of them.
		const two = await makeAppCode(sam, now, s);
		expect((await Promise.all([connectApp(two.code, 'A', now, s), connectApp(two.code, 'B', now, s)])).filter(Boolean)).toHaveLength(1);
		// Neither the code nor the token is kept.
		const kept = JSON.stringify([await all(sql`SELECT * FROM sessions`, s), await all(sql`SELECT * FROM app_codes`, s), await all(sql`SELECT * FROM audit_log`, s)]);
		expect(kept).not.toContain(got!.token);
		expect(kept).not.toContain(code.replace('-', ''));
	});

	it('is a session of its own kind: a browser’s never opens the API, an app’s is never a cookie', async () => {
		const t = await signIn(sam);
		expect(await staffForSession(t, s)).toBeNull();
		const cookie = await createSession(sam, s);
		const token = typeof cookie === 'string' ? cookie : (cookie as { token: string }).token;
		expect((await staffForSession(token, s))!.id).toBe(sam);
		expect((await call('GET', 'me', token)).status).toBe(401);
		expect(await staffForApp(`cca_${token}`, new Date(), s)).toBeNull();
	});

	it('ends with a new password, “sign out other devices”, being removed, signing out, and not being used', async () => {
		const works = async (t: string) => (await call('GET', 'me', t)).status;
		const a = await signIn(sam);
		expect(await works(a)).toBe(200);
		await setPassword(sam, 'another-long-password-1', undefined, s);
		expect(await works(a)).toBe(401);
		const b = await signIn(sam);
		await endOtherSessions(sam, undefined, s);
		expect(await works(b)).toBe(401);
		const c = await signIn(sam);
		await run(sql`UPDATE staff SET removed_at = ${at(0)} WHERE id = ${sam}`, s);
		expect(await works(c)).toBe(401);
		await run(sql`UPDATE staff SET removed_at = NULL WHERE id = ${sam}`, s);
		const d = await signIn(sam);
		expect((await call('POST', 'sign-out', d)).status).toBe(200);
		expect(J<Err>(await call('GET', 'me', d)).error.code).toBe('signed_out');
		expect(APP_DAYS).toBe(90); // what opencinecheck.com/docs/developers/api and the page say
		const e = await signIn(sam);
		const later = (days: number) => new Date(Date.now() + days * 86400_000);
		expect(await staffForApp(e, later(APP_DAYS - 1), s)).not.toBeNull();
		expect(await staffForApp(e, later(APP_DAYS + 1), s)).not.toBeNull(); // used the day before: put off
		expect(await staffForApp(e, later(APP_DAYS * 2 + 2), s)).toBeNull();
	});

	it('a person signs out their own apps, not another’s; uninstalling the API ends them all', async () => {
		const mine = await signIn(sam, 'Sam’s phone'), other = await signIn(boss);
		const [app] = await connectedApps(sam, new Date(), s);
		expect(app).toMatchObject({ device: 'Sam’s phone', person: 'Sam' });
		const [theirs] = await connectedApps(boss, new Date(), s);
		expect(await endApp(theirs.ref, sam, sam, s)).toBe(false);
		expect(await endApp(app.ref, sam, sam, s)).toBe(true);
		// Both are on the record, by name, under the person.
		const said = await all<{ action: string; entity: string; entity_id: number; staff_id: number }>(sql`SELECT action, entity, entity_id, staff_id FROM audit_log WHERE action LIKE 'app_%' AND entity_id = ${sam} ORDER BY id`, s);
		expect(said.map((x) => ({ ...x }))).toEqual(['app_connected', 'app_signed_out'].map((action) => ({ action, entity: 'staff', entity_id: sam, staff_id: sam })));
		expect((await staffForApp(other, new Date(), s))!.role).toBe('Administrator');
		expect((await call('GET', 'me', mine)).status).toBe(401);
		expect((await call('GET', 'me', other)).status).toBe(200);
		await makeAppCode(sam, new Date(), s);
		await setEnabled('api', false, boss, s);
		await setEnabled('api', true, boss, s);
		expect((await call('GET', 'me', other)).status).toBe(401);
		expect(await all(sql`SELECT 1 FROM app_codes`, s)).toEqual([]);
	});

	it('only while it is turned on, and guessing codes is slowed', async () => {
		const t = await signIn(sam);
		await saveSettings('api', form({}), boss, s);
		expect(J<Err>(await call('GET', 'me', t)).error.code).toBe('apps_off');
		expect(J<{ sign_in: { app: boolean } }>(await call('GET', '', null)).sign_in.app).toBe(false);
		expect((await call('POST', 'connect', null, { code: (await makeAppCode(sam, new Date(), s)).code, device: 'x' })).status).toBe(403);
		await saveSettings('api', form({ apps: 'yes' }), boss, s);
		const tries = [];
		for (let i = 0; i < 31; i++) tries.push((await apiRequest({ method: 'POST', path: 'connect', query: new URLSearchParams(), headers: {}, body: JSON.stringify({ code: 'AAAAA-AAAAA', device: 'x' }), network: 'guesser' }, ORIGIN, s))!.status);
		expect([tries[0], tries.at(-1)]).toEqual([400, 429]);
	});

	it('can do what the person’s role allows now, and what it does is on the record as theirs', async () => {
		const t = await signIn(sam);
		expect(J(await call('GET', 'me', t))).toMatchObject({ key: null, person: { id: sam, name: 'Sam', role: 'Staff', device: 'Phone', permissions: expect.arrayContaining(['checkout', 'checkin']) }, program: { time_zone: expect.any(String) } });
		const b = await book(t, [{ model_id: model, qty: 1 }]);
		expect(b).toMatchObject({ borrower: 'Ada', note: '' });
		expect((await call('POST', `bookings/${b.id}/check-out`, t, { code: await codeOf(ids[0]) })).status).toBe(200);
		expect((await all<{ staff_id: number }>(sql`SELECT DISTINCT staff_id FROM audit_log WHERE action IN ('booking_created', 'scan_out', 'api_checked_out')`, s)).map((r) => r.staff_id)).toEqual([sam]);
		// Their role changes, and the next request knows.
		const role = await saveRole({ name: 'Desk', permissions: ['checkout'] }, boss, s);
		await run(sql`UPDATE staff SET role_id = ${(role as { id: number }).id} WHERE id = ${sam}`, s);
		expect((await call('POST', 'check-in', t, { code: await codeOf(ids[0]) })).status).toBe(403);
		expect((await call('GET', 'borrowers', t)).status).toBe(403);
		expect((await call('PATCH', `items/${ids[1]}`, t, { status: 'lost' })).status).toBe(403);
		expect((await call('GET', 'models', t)).status).toBe(200);
		expect((await call('GET', 'setup', t)).status).toBe(403);
		const tools = J<{ result: { tools: Array<{ name: string }> } }>(await call('POST', 'mcp', t, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools.map((x) => x.name);
		expect(tools).toContain('check_out');
		for (const no of ['check_in', 'count_in', 'list_borrowers', 'update_item', 'suggest_setup', 'close_loan', 'sign_out']) expect(tools).not.toContain(no);
	});

	it('an Idempotency-Key is each person’s own', async () => {
		const a = await signIn(sam), b = await signIn(boss);
		const body = { name: 'Bo', email: 'bo@example.org' };
		const h = { 'idempotency-key': 'one' };
		const first = await call('POST', 'borrowers', a, body, '', h);
		expect(first.status).toBe(201);
		expect((await call('POST', 'borrowers', a, body, '', h)).json).toEqual(first.json);
		expect((await call('POST', 'borrowers', b, body, '', h)).status).toBe(409); // done for real, so it exists
	});
});

describe('what a phone asks', () => {
	it('looks a scan up without changing anything', async () => {
		const k = await key('catalog:read');
		const code = await codeOf(ids[0]);
		await run(sql`INSERT INTO item_codes (item_id, code, kind, pos) VALUES (${ids[1]}, '5012345678900', 'barcode', 0)`, s).catch(() => run(sql`INSERT INTO item_codes (item_id, code) VALUES (${ids[1]}, '5012345678900')`, s));
		expect(J(await call('GET', 'lookup', k, undefined, `code=${code.toLowerCase()}`))).toMatchObject({ kind: 'item', item: { id: ids[0], code, out: false }, kit: null, model: null });
		expect(J(await call('GET', 'lookup', k, undefined, 'code=5012345678900'))).toMatchObject({ kind: 'item', item: { id: ids[1], other_codes: ['5012345678900'] } });
		expect((await call('GET', 'lookup', k, undefined, 'code=NOPE-1')).status).toBe(404);
		expect((await call('GET', 'lookup', k)).status).toBe(400);
	});

	it('counts stock without labels out and back, and says what is out', async () => {
		const k = await key('bookings:write', 'bookings:read', 'custody:write', 'catalog:read');
		const cable = await modelId('Cable', 'Power', s);
		await convertModel(cable, 'bulk', boss, s);
		await setStock(cable, null, 10, 0, boss, s);
		const b = await book(k, [{ model_id: cable, qty: 4 }]);
		const line = b.lines[0].id;
		expect((await call('POST', `bookings/${b.id}/count-out`, k, { line_id: line, qty: 9 })).status).toBe(409);
		expect((await call('POST', `bookings/${b.id}/count-out`, k, { line_id: line })).status).toBe(400);
		expect((await call('POST', `bookings/${b.id}/count-out`, k, { line_id: line, qty: 4 })).status).toBe(200);
		expect((await call('POST', `bookings/${b.id}/count-in`, k, { line_id: line, back: 2, missing: 1 })).status).toBe(200);
		expect(J(await call('GET', `bookings/${b.id}/gear`, k))).toMatchObject({ items: [], counted: [{ line_id: line, model: 'Cable', out: 1, back: 2, missing: 1, damaged: 0 }], waiting: [] });
		expect((await call('POST', `bookings/${b.id}/count-in`, k, { line_id: line })).status).toBe(400);
		expect((await call('GET', 'bookings/999/gear', k)).status).toBe(404);
	});

	it('takes a return kept while offline with when it came back, from those allowed to say so', async () => {
		const k = await key('bookings:write', 'custody:write'), back = await key('custody:write', 'custody:backdate');
		const b = await book(k, [{ model_id: model, qty: 2 }]);
		for (const i of [0, 1]) await call('POST', `bookings/${b.id}/check-out`, k, { code: await codeOf(ids[i]) });
		await run(sql`UPDATE assignments SET out_at = ${at(-20)}`, s);
		await run(sql`UPDATE bookings SET pickup_at = ${at(-21)} WHERE id = ${b.id}`, s);
		const sent = { code: await codeOf(ids[0]), came_back_at: at(-5), why: 'app_down' };
		expect(J<Err>(await call('POST', 'check-in', k, sent)).error).toMatchObject({ code: 'scope', field: 'came_back_at' });
		const sam1 = await signIn(sam), boss1 = await signIn(boss);
		expect((await call('POST', 'check-in', sam1, sent)).status).toBe(403);
		expect((await call('POST', 'check-in', back, { ...sent, why: 'felt like it' })).status).toBe(400);
		expect((await call('POST', 'check-in', back, { code: sent.code, why: 'busy' })).status).toBe(400);
		expect((await call('POST', 'check-in', back, { ...sent, came_back_at: at(-60) })).status).toBe(409);
		expect(J(await call('POST', 'check-in', back, sent))).toMatchObject({ booking_id: b.id, item_id: ids[0] });
		expect((await get<{ in_at: string }>(sql`SELECT in_at FROM assignments WHERE item_id = ${ids[0]}`, s))!.in_at.slice(0, 16)).toBe(sent.came_back_at.slice(0, 16));
		expect((await call('POST', 'check-in', boss1, { ...sent, code: await codeOf(ids[1]) })).status).toBe(200);
		expect([...EARLIER_WHY]).toEqual(EARLIER_REASONS.map((r) => r.key));
	});

	it('a day at the counter; names and notes only for those who may read them', async () => {
		const k = await key('bookings:read', 'bookings:write'), full = await key('bookings:read', 'borrowers:read');
		const b = await book(k, [{ model_id: model, qty: 1 }], 0.01, 24);
		await run(sql`UPDATE bookings SET note = 'Private' WHERE id = ${b.id}`, s);
		type Day = { date: string; pickups: Array<{ booking_id: number; borrower: string | null; gear: string[] }> };
		const day = J<Day>(await call('GET', 'today', k));
		expect(day.pickups).toMatchObject([{ booking_id: b.id, borrower: null }]);
		expect(day.pickups[0].gear.join()).toContain('Tripod');
		expect(J<Day>(await call('GET', 'today', full)).pickups[0].borrower).toBe('Ada');
		expect(J<Day>(await call('GET', 'today', k, undefined, 'date=2031-02-03'))).toMatchObject({ date: '2031-02-03', pickups: [] });
		expect((await call('GET', 'today', k, undefined, 'date=2031-02-31')).status).toBe(400);
		expect(J(await call('GET', `bookings/${b.id}`, k))).toMatchObject({ borrower: null, note: null });
		expect(J(await call('GET', `bookings/${b.id}`, full))).toMatchObject({ borrower: 'Ada', note: 'Private' });
	});

	it('bookings by when they go and come back, and those overdue', async () => {
		const k = await key('bookings:read', 'bookings:write', 'custody:write');
		const soon = (await book(k, [{ model_id: model, qty: 1 }], 1, 5)).id, late = (await book(k, [{ model_id: model, qty: 1 }], -1, 24)).id;
		await call('POST', `bookings/${late}/check-out`, k, { code: await codeOf(ids[0]) });
		await run(sql`UPDATE bookings SET pickup_at = ${at(-9)}, return_at = ${at(-2)} WHERE id = ${late}`, s);
		const list = async (q: string) => J<{ data: Array<{ id: number }> }>(await call('GET', 'bookings', k, undefined, q)).data.map((b) => b.id);
		expect(await list('overdue=yes')).toEqual([late]);
		expect(await list(`pickup_from=${at(0)}`)).toEqual([soon]);
		expect(await list(`return_to=${at(0)}`)).toEqual([late]);
		expect(await list(`return_from=${at(0)}&return_to=${at(4)}`)).toEqual([]);
		expect((await call('GET', 'bookings', k, undefined, 'return_to=soon')).status).toBe(400);
	});

	it('value and purchase need a scope of their own', async () => {
		const read = await key('catalog:read'), details = await key('details:read');
		expect((await call('GET', `items/${ids[0]}/details`, read)).status).toBe(403);
		const f = J<{ fields: Array<{ key: string; label: string; group: string }> }>(await call('GET', `items/${ids[0]}/details`, details)).fields;
		expect(f.length).toBeGreaterThan(0);
		expect(f[0]).toEqual({ key: expect.any(String), label: expect.any(String), group: expect.any(String), value: expect.any(String), shown: expect.any(String) });
		expect((await call('GET', 'models/999/details', details)).status).toBe(404);
	});

	it('what was deleted, however it was, is listed for a program that keeps a copy', async () => {
		const k = await key();
		const since = at(-0.001);
		expect(await deleteRecord('item', ids[2], boss, s)).toBeNull();
		expect(await deleteRecord('borrower', ada, boss, s)).toBeNull();
		type Gone = { data: Array<{ id: number; kind: string; record_id: number; deleted_at: string }>; next_after: number | null };
		const gone = J<Gone>(await call('GET', 'deleted', k, undefined, `updated_since=${since}`)).data;
		expect(gone).toMatchObject([{ kind: 'item', record_id: ids[2] }, { kind: 'borrower', record_id: ada }]);
		expect(gone[0].deleted_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
		const first = J<Gone>(await call('GET', 'deleted', k, undefined, 'limit=1'));
		expect(J<Gone>(await call('GET', 'deleted', k, undefined, `after=${first.next_after}`)).data).toMatchObject([{ kind: 'borrower' }]);
		expect(J<Gone>(await call('GET', 'deleted', k, undefined, 'kind=borrower')).data).toHaveLength(1);
	});
});

describe('a plugin’s own addresses', () => {
	it('are answered with its settings, documented and tools, only while it is installed', async () => {
		const k = await key('bookings:read');
		expect(J<Err>(await call('GET', 'loans/7', k)).error).toMatchObject({ code: 'not_installed', message: expect.stringContaining('Long loans') });
		expect((await call('GET', 'loans/7', null)).status).toBe(401);
		await setEnabled('loans', true, boss, s);
		await saveSettings('loans', form({ greeting: 'Hi' }), boss, s);
		expect(J(await call('GET', 'loans/7', k))).toEqual({ id: 7, said: 'Hi key' });
		expect(J(await call('GET', 'loans/7', await signIn(sam)))).toEqual({ id: 7, said: `Hi ${sam}` });
		expect((await call('GET', 'loans/8', k)).status).toBe(404);
		const doc = J<{ paths: Record<string, Record<string, Record<string, unknown>>>; components: { schemas: object } }>(await call('GET', 'openapi.json', null));
		expect(doc.paths['/loans/{id}'].get).toMatchObject({ operationId: 'getLoan', 'x-plugin': 'loans', 'x-scope': 'bookings:read' });
		expect(doc.components.schemas).toHaveProperty('LoanNote');
		const rpc = async (method: string, params: object) => J<{ result: { tools: Array<{ name: string }>; content: Array<{ text: string }> } }>(await call('POST', 'mcp', k, { jsonrpc: '2.0', id: 1, method, params })).result;
		expect((await rpc('tools/list', {})).tools.map((t) => t.name)).toContain('get_loan');
		expect(JSON.parse((await rpc('tools/call', { name: 'get_loan', arguments: { id: 7 } })).content[0].text)).toEqual({ id: 7, said: 'Hi key' });
	});

	it('by their own scope, or for a person the permission it names; done once; refused in the API’s one shape', async () => {
		await setEnabled('loans', true, boss, s);
		const every = await key(...SCOPES.map((x) => x.key)), k = await key('loans:write');
		const close = (t: string, body: unknown = { note: 'Done' }) => call('POST', 'loans/7/close', t, body, '', { 'idempotency-key': 'a' });
		expect((await close(every)).status).toBe(403);
		expect((await close(await signIn(sam))).status).toBe(403);
		expect(J<Err>(await close(k, { note: '' })).error).toMatchObject({ code: 'bad_request', field: 'note' });
		expect((await close(k)).status).toBe(200);
		expect((await close(k)).status).toBe(200);
		expect((await close(await signIn(boss))).status).toBe(200);
		expect((await all(sql`SELECT 1 FROM audit_log WHERE action = 'loan_closed'`, s)).length).toBe(2);
	});

	it('never take over an address that is there, and a key keeps a scope while its plugin is away', async () => {
		await setEnabled('loans', true, boss, s);
		const k = await key('catalog:read', 'loans:write');
		expect(J<{ data: unknown[] }>(await call('GET', 'models', k)).data).toHaveLength(1);
		expect((await call('GET', 'models', null)).status).toBe(401);
		expect(J(await call('GET', 'me', k))).toHaveProperty('program');
		expect((await call('GET', 'loans/me', k)).status).toBe(404);
		await setEnabled('loans', false, boss, s);
		expect((await call('POST', 'loans/7/close', k, { note: 'x' })).status).toBe(404);
		await setEnabled('loans', true, boss, s);
		expect((await call('POST', 'loans/7/close', k, { note: 'x' })).status).toBe(200);
	});
});

describe('codes and tags', () => {
	it('are added to an item or a kit and taken off, found by any reader’s writing, and one thing’s only', async () => {
		const k = await key('catalog:read', 'catalog:write');
		const kit = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Light kit', ${at(0)})`, s)).lastInsertRowid);
		const kid = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${kit}, 'CASE01', 'Light kit A', ${at(0)})`, s)).lastInsertRowid);
		const r = await call('POST', `items/${ids[0]}/codes`, k, { code: '04:a2:2b:6a:11:5c:80', kind: 'nfc' });
		expect(J(r)).toMatchObject({ id: ids[0], other_codes: ['04A22B6A115C80'], tags: [{ code: '04A22B6A115C80', kind: 'nfc' }] });
		expect(J(await call('GET', 'lookup', k, undefined, 'code=805C116A2BA204'))).toMatchObject({ kind: 'item', item: { id: ids[0] } });
		const taken = await call('POST', `kits/${kid}/codes`, k, { code: '805C116A2BA204', kind: 'nfc' });
		expect([taken.status, J<Err>(taken).error.message]).toEqual([409, `This tag is on item ${await codeOf(ids[0])} already. Take it off there first, or use another.`]);
		expect(J(await call('POST', `kits/${kid}/codes`, k, { code: 'E28011700000020F1234ABCD', kind: 'rfid' }))).toMatchObject({ id: kid, items: [], tags: [{ kind: 'rfid' }] });
		expect(J<{ data: unknown[] }>(await call('GET', 'kits', k)).data).toMatchObject([{ id: kid, other_codes: ['E28011700000020F1234ABCD'] }]);
		expect(J(await call('DELETE', `kits/${kid}/codes`, k, undefined, 'code=E28011700000020F1234ABCD'))).toMatchObject({ other_codes: [], tags: [] });
		expect((await call('DELETE', `kits/${kid}/codes`, k, undefined, 'code=E28011700000020F1234ABCD')).status).toBe(404);
		for (const [m, p, b, q, status] of [['POST', `items/${ids[0]}/codes`, { code: 'X', kind: 'qr' }, '', 400], ['POST', 'items/999/codes', { code: 'X' }, '', 404], ['DELETE', `items/${ids[0]}/codes`, undefined, '', 400]] as const) expect((await call(m, p, k, b, q)).status, p).toBe(status);
		// A key that only reads can't.
		expect((await call('POST', `items/${ids[1]}/codes`, await key('catalog:read'), { code: 'X-1' })).status).toBe(403);
	});
});
