// The API's writes and its MCP address (opencinecheck.com/docs/developers/api, opencinecheck.com/docs/developers/mcp): each scope opens only its own addresses, writes go
// by the core's rules, a repeated Idempotency-Key does a thing once, and a tool can do exactly what its address can.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { apiRequest, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { api } from '../../src/plugins/api/index';
import { reminders } from '../../src/plugins/reminders/index';
import { makeKey, SCOPES } from '../../src/plugins/api/keys';
import { ROUTES, type Route } from '../../src/lib/operations/routes';
import { MODERN, toolFor } from '../../src/plugins/api/mcp';
import { jsonSchema, toolName } from '../../src/lib/operations/shape';
import { freshWhere } from '../fresh-db';

let s: Store, model: number, ada: number, ids: number[];
// Each test asks from a network and with keys of its own: one of either may only ask so often in a minute.
let network = '', tests = 0, keys = 0;
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const ORIGIN = 'https://gear.example.org';
type Err = { error: { code: string; message: string; field?: string } };

beforeEach(async () => {
	network = `n${++tests}`;
	s = await openStore(await freshWhere('apiw'));
	setPluginSource(() => [api, reminders]);
	await setEnabled('api', true, null, s);
	model = await modelId('Tripod', 'Grip', s);
	ids = await addItems(model, 3, ['SN-1', 'SN-2', 'SN-3'], null, s);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada', 'ada@example.org', ${at(0)})`, s)).lastInsertRowid);
});
async function key(...scopes: string[]) {
	const k = makeKey();
	await run(sql`INSERT INTO p_api_keys (id, kid, secret_hash, name, scopes, created_at) VALUES (${++keys}, ${k.kid}, ${k.hash}, 'Test', ${JSON.stringify(scopes)}, ${at(0)})`, s);
	return k.key;
}
const ALL = SCOPES.map((x) => x.key);
const call = async (method: string, path: string, k: string | null, body?: unknown, more: Record<string, string> = {}, q = '') =>
	(await apiRequest(
		{ method, path, query: new URLSearchParams(q), headers: { ...(k ? { authorization: `Bearer ${k}` } : {}), ...more }, body: body === undefined ? '' : JSON.stringify(body), network },
		ORIGIN, s
	))!;
const book = async (k: string, qty = 1) =>
	((await call('POST', 'bookings', k, { borrower_id: ada, pickup_at: at(-1), return_at: at(24), lines: [{ model_id: model, qty }] })).json as { id: number }).id;
const codeOf = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;

describe('the new addresses', () => {
	it('each needs its own scope: a key with every other one is refused', async () => {
		for (const r of ROUTES as readonly Route[]) {
			if (r.scope === null || r.scope === 'any') continue;
			const res = await call(r.method, r.path.replace('{id}', '1').slice(1), await key(...ALL.filter((x) => x !== r.scope)), r.method === 'GET' ? undefined : {});
			expect(res.status, `${r.method} ${r.path}`).toBe(403);
		}
	});

	it('emails: the log without the words, sent again or stopped, and an automatic one turned off, reworded and put back', async () => {
		await setEnabled('reminders', true, null, s);
		const k = await key(...ALL);
		await run(
			sql`INSERT INTO email_log (at, kind, via, to_email, subject, status, error, tries) VALUES (${at(-1)}, 'k', 'smtp', 'ada@example.org', 'One', 'sent', '', 1), (${at(0)}, 'k', 'smtp', 'ada@example.org', 'Two', 'waiting', 'No answer', 2)`,
			s
		);
		const list = async (q = '') => (await call('GET', 'emails', k, undefined, {}, q)).json as { emails: Array<Record<string, unknown>>; next_before: number | null };
		const first = await list('limit=1');
		expect(first.emails).toMatchObject([{ subject: 'Two', status: 'waiting', tries: 2, can_send_again: false }]);
		expect((await list(`limit=1&before=${first.next_before}`)).emails).toMatchObject([{ subject: 'One' }]);
		expect((await list('status=failed')).emails).toEqual([]);
		expect((await call('GET', 'emails', k, undefined, {}, 'before=x')).status).toBe(400);
		const two = first.emails[0].id, one = Number(two) - 1;
		expect((await call('POST', `emails/${one}/stop`, k)).status).toBe(409);
		expect((await call('POST', `emails/${one}/send-again`, k)).status).toBe(409);
		expect((await call('POST', 'emails/999/stop', k)).status).toBe(404);
		const autos = ((await call('GET', 'auto-emails', k)).json as { auto_emails: Array<{ id: string; on: boolean }> }).auto_emails;
		expect(autos.map((e) => e.id)).toContain('reminders.overdue');
		const change = (b: unknown) => call('PATCH', 'auto-emails', k, b);
		expect((await change({ id: 'reminders.overdue', on: false })).json).toMatchObject({ id: 'reminders.overdue', on: false, own_words: false });
		expect((await change({ id: 'reminders.overdue', subject: 'Late', body: 'Bring it back.' })).json).toMatchObject({ on: false, own_words: true, subject: 'Late' });
		expect((await change({ id: 'reminders.overdue', reset: true })).json).toMatchObject({ on: false, own_words: false });
		expect((await change({ id: 'reminders.overdue', body: '{{nope}}' })).json).toMatchObject({ error: { field: 'body' } });
		expect((await change({ id: 'reminders.nope', on: true })).status).toBe(404);
		for (const bad of [
			{}, { id: 'reminders.overdue' }, { id: 'reminders.overdue', on: 'yes' }, { id: 'reminders.overdue', body: 4 }
		]) expect((await change(bad)).status, JSON.stringify(bad)).toBe(400);
	});

	it('items: search, where they are, and changing only what was sent', async () => {
		const k = await key(...ALL);
		const code = await codeOf(ids[0]);
		const find = async (q: string) => ((await call('GET', 'items', k, undefined, {}, q)).json as { data: Array<{ id: number }> }).data.map((i) => i.id);
		const b = await book(k, 2);
		expect((await call('POST', `bookings/${b}/check-out`, k, { code })).status).toBe(200);
		expect(await find('q=sn-2')).toEqual([ids[1]]);
		expect(await find(`q=${code}`)).toEqual([ids[0]]);
		expect(await find('q=%25')).toEqual([]);
		expect(await find('where=out')).toEqual([ids[0]]);
		expect(await find('where=in')).toEqual([ids[1], ids[2]]);
		expect(await find('where=overdue')).toEqual([]);
		await run(sql`UPDATE bookings SET pickup_at = ${at(-9)}, return_at = ${at(-2)} WHERE id = ${b}`, s);
		expect(await find('where=overdue')).toEqual([ids[0]]);
		expect((await call('GET', 'items', k, undefined, {}, 'where=lost')).status).toBe(400);
		expect((await call('GET', `items/${ids[0]}`, k)).json).toMatchObject({ out: true, booking_id: b, due_at: expect.any(String) });

		expect((await call('PATCH', `items/${ids[1]}`, k, { location: 'Cage A' })).json).toMatchObject({ location: 'Cage A', serial: 'SN-2', status: 'in_service', out: false });
		expect((await call('PATCH', `items/${ids[1]}`, k, { status: 'maintenance' })).json).toMatchObject({ location: 'Cage A', status: 'maintenance' });
		// Out, so it stays in service, and a serial another has is refused.
		expect((await call('PATCH', `items/${ids[0]}`, k, { status: 'lost' })).status).toBe(409);
		expect((await call('PATCH', `items/${ids[1]}`, k, { serial: 'SN-3' })).json as Err).toMatchObject({ error: { field: 'serial' } });
		for (const bad of [{}, { paint: 'red' }, { status: 'gone' }, { serial: 4 }]) expect((await call('PATCH', `items/${ids[1]}`, k, bad)).status, JSON.stringify(bad)).toBe(400);
		expect((await call('PATCH', 'items/99999', k, { serial: 'x' })).status).toBe(404);
	});

	it('pictures: added, put first and taken off by the page’s rules, on a model and a kit model', async () => {
		const k = await key(...ALL);
		const png = (w: number, size = 64) => {
			const b = Buffer.alloc(size);
			b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
			b.writeUInt32BE(w, 16);
			b.writeUInt32BE(90, 20);
			return b.toString('base64');
		};
		type P = { pictures: Array<{ id: number; width: number; from: string }> };
		const since = new Date().toISOString();
		await kitByName('Light kit A', s);
		const kit = Number((await get<{ id: number }>(sql`SELECT id FROM kit_models ORDER BY id LIMIT 1`, s))!.id);
		for (const at of [`models/${model}/pictures`, `kit-models/${kit}/pictures`]) {
			expect((await call('GET', at, k)).json).toEqual({ pictures: [] });
			const one = await call('POST', at, k, { picture: png(100), shows: 'Side view', from: 'https://www.maker.example/tripod' });
			expect(one).toMatchObject({
				status: 201,
				json: { pictures: [{
					alt: 'Side view', width: 100, height: 90, from: 'maker.example', from_url: 'https://www.maker.example/tripod',
					url: expect.stringMatching(/^https:\/\/gear\.example\.org\/pictures\/\d+-/)
				}] }
			});
			const two = ((await call('POST', at, k, { picture: png(200), shows: 'In its bag' })).json as P).pictures;
			expect(two.map((p) => p.width)).toEqual([100, 200]);
			expect(((await call('PATCH', at, k, { main: two[1].id })).json as P).pictures.map((p) => p.width)).toEqual([200, 100]);
			expect(((await call('DELETE', at, k, undefined, {}, `picture=${two[1].id}`)).json as P).pictures.map((p) => p.width)).toEqual([100]);
			// One of something else's, words left out, not a picture, not base64, not an address.
			expect((await call('DELETE', at, k, undefined, {}, `picture=${two[1].id}`)).status).toBe(404);
			expect((await call('PATCH', at, k, { main: 99999 })).status).toBe(404);
			for (const [bad, field, status] of [
				[{ picture: png(5) }, 'shows', 400], [{ picture: 'data:image/png;base64,AA', shows: 'x' }, 'picture', 400],
				[{ picture: Buffer.from('<svg>').toString('base64'), shows: 'x' }, 'picture', 409],
				[{ picture: png(5), shows: 'x', from: 'javascript:1' }, 'from', 409],
				[{ picture: png(5, 3 * 1024 * 1024 + 1), shows: 'x' }, 'picture', 409]
			] as const)
				expect(await call('POST', at, k, bad), field).toMatchObject({ status, json: { error: { field } } });
			expect((await call('GET', at.replace(/\d+/, '99999'), k)).status).toBe(404);
		}
		// Someone who keeps a copy hears that the model changed.
		expect(((await call('GET', 'models', k, undefined, {}, `updated_since=${since}`)).json as { data: Array<{ id: number }> }).data.map((m) => m.id)).toEqual([model]);
	});

	it('bookings: how many, when it is due, out and back in, by the core’s rules', async () => {
		const k = await key(...ALL);
		const b = await book(k);
		expect((await call('POST', `bookings/${b}/lines`, k, { model_id: model, qty: 3 })).json).toMatchObject({ lines: [{ qty: 3 }] });
		expect((await call('POST', `bookings/${b}/lines`, k, { model_id: model, qty: 4 })).status).toBe(409);
		expect((await call('POST', `bookings/${b}/lines`, k, { model_id: 9999, qty: 1 })).status).toBe(404);
		const due = at(48);
		expect((await call('PATCH', `bookings/${b}`, k, { return_at: due })).json).toMatchObject({ return_at: due });
		expect((await call('PATCH', `bookings/${b}`, k, { return_at: 'tomorrow' })).status).toBe(400);
		const code = await codeOf(ids[0]);
		expect((await call('POST', `bookings/${b}/check-out`, k, { code })).json).toMatchObject({ booking_id: b });
		expect((await call('POST', `bookings/${b}/check-out`, k, { code })).status).toBe(409);
		expect((await call('POST', 'check-in', k, { code })).json).toMatchObject({ booking_id: b });
		expect((await call('POST', 'check-in', k, { code })).status).toBe(409);
		expect((await call('POST', 'check-in', k, { code: 'NOPE' })).status).toBe(409);
	});

	it('borrowers: added once per email, changed a field at a time', async () => {
		const k = await key('borrowers:write');
		const made = await call('POST', 'borrowers', k, { name: 'Lin Moss', email: 'Lin@example.org' });
		expect(made).toMatchObject({ status: 201, json: { name: 'Lin Moss', email: 'lin@example.org' } });
		const id = (made.json as { id: number }).id;
		expect((await call('POST', 'borrowers', k, { name: 'Other', email: 'lin@example.org' })).json as Err).toMatchObject({ error: { code: 'exists' } });
		expect((await call('PATCH', `borrowers/${id}`, k, { phone: '555 010 2030' })).json).toMatchObject({ name: 'Lin Moss', phone: '555 010 2030' });
		expect((await call('PATCH', `borrowers/${id}`, k, { email: 'ada@example.org' })).status).toBe(400);
		expect((await call('PATCH', 'borrowers/9999', k, { name: 'X' })).status).toBe(404);
	});

	it('set-up: read, asked about, suggested, and not changed', async () => {
		const k = await key('setup:suggest');
		expect((await call('GET', 'setup', k)).json).toMatchObject({ plugins: expect.arrayContaining([expect.objectContaining({ id: 'reminders', installed: false })]) });
		expect((await call('GET', 'setup', k, undefined, {}, 'plugin=nope')).status).toBe(404);
		const r = await call('POST', 'setup/suggestions', k, {
			summary: 'You said returns run late.', answers: { late: 'email' },
			changes: [{ kind: 'setting', plugin: 'reminders', key: 'due_hours', value: 48 }]
		});
		expect(r).toMatchObject({ status: 201, json: { status: 'open', url: expect.stringContaining('/settings/guide#suggestion-'), changes: [{ what: 'Install Reminders' }, { from: '24', to: '48' }] } });
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM plugin_state WHERE id = 'reminders' AND enabled = 1`, s))!.n).toBe(0);
		for (const bad of [
			{ answers: ['x'] }, { changes: [{ kind: 'uninstall', plugin: 'api' }] },
			{ changes: [{ kind: 'setting', plugin: 'reminders', key: 'due_hours', value: null }] }
		]) expect((await call('POST', 'setup/suggestions', k, bad)).status, JSON.stringify(bad)).toBe(400);
	});
});

describe('Idempotency-Key', () => {
	it('does a thing once, answers the same again, and refuses the name for something else', async () => {
		const k = await key('bookings:write'), other = await key('bookings:write');
		const body = { borrower_id: ada, pickup_at: at(1), return_at: at(24), lines: [{ model_id: model, qty: 1 }] };
		const h = { 'idempotency-key': 'order-7' };
		const n = async () => Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))!.n);
		const a = await call('POST', 'bookings', k, body, h), b = await call('POST', 'bookings', k, body, h);
		expect([a.status, b.status]).toEqual([201, 201]);
		expect(b.json).toEqual(a.json);
		expect(await n()).toBe(1);
		expect((await call('POST', 'bookings', k, { ...body, note: 'x' }, h)).json as Err).toMatchObject({ error: { code: 'key_reused' } });
		// Another key's names are its own.
		expect((await call('POST', 'bookings', other, body, h)).status).toBe(201);
		expect(await n()).toBe(2);
		expect((await call('POST', 'bookings', k, body, { 'idempotency-key': 'has space' })).status).toBe(400);
	});
	it('keeps no refusal, so the same request can be sent once it can be done', async () => {
		const k = await key('bookings:write', 'catalog:write');
		const body = { borrower_id: ada, pickup_at: at(1), return_at: at(24), lines: [{ model_id: model, qty: 3 }] };
		await call('PATCH', `items/${ids[0]}`, k, { status: 'maintenance' });
		expect((await call('POST', 'bookings', k, body, { 'idempotency-key': 'n1' })).status).toBe(409);
		await call('PATCH', `items/${ids[0]}`, k, { status: 'in_service' });
		expect((await call('POST', 'bookings', k, body, { 'idempotency-key': 'n1' })).status).toBe(201);
	});
	it('one that stopped part way isn’t done again', async () => {
		const k = await key('bookings:write');
		const body = { borrower_id: ada, pickup_at: at(1), return_at: at(24), lines: [{ model_id: model, qty: 1 }] };
		await call('POST', 'bookings', k, body, { 'idempotency-key': 'n1' });
		await run(sql`UPDATE p_api_once SET status = NULL, answer = NULL`, s);
		expect((await call('POST', 'bookings', k, body, { 'idempotency-key': 'n1' })).json as Err).toMatchObject({ error: { code: 'under_way' } });
	});
});

describe('MCP', () => {
	type Out = { result?: Record<string, never>; error?: { code: number; data?: unknown } };
	const old = async (k: string | null, method: string, params?: unknown, more: Record<string, string> = {}) => {
		const r = await call('POST', 'mcp', k, { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }, more);
		return { status: r.status, ...(r.json as Out), headers: r.headers };
	};
	const meta = (v = MODERN) => ({ 'io.modelcontextprotocol/protocolVersion': v, 'io.modelcontextprotocol/clientCapabilities': {} });
	const now = async (k: string, method: string, params: Record<string, unknown> = {}, more: Record<string, string> = {}) => {
		const r = await call(
			'POST', 'mcp', k, { jsonrpc: '2.0', id: 'a', method, params: { ...params, _meta: meta() } },
			{ 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(params.name ? { 'mcp-name': String(params.name) } : {}), ...more }
		);
		return { status: r.status, ...(r.json as Out) };
	};
	const tools = async (k: string) => ((await old(k, 'tools/list')).result as unknown as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
	const say = (r: Out) => r.result as unknown as { content: Array<{ text: string }>; isError?: boolean };

	it('every address but the document is a tool, with a name and a schema clients take', () => {
		const names = (ROUTES as readonly Route[]).map((r) => toolName(r.op));
		expect(new Set(names).size).toBe(names.length);
		for (const r of ROUTES as readonly Route[]) {
			if (r.scope === null || r.tool === false) continue;
			const t = toolFor(r);
			expect(t.name).toMatch(/^[a-z_]{1,64}$/);
			const text = JSON.stringify(t.inputSchema);
			expect(text, t.name).not.toMatch(/\$ref|nullable/);
			for (const q of t.inputSchema.required ?? []) expect(Object.keys(t.inputSchema.properties)).toContain(q);
			expect(t.annotations.readOnlyHint).toBe(r.method === 'GET');
		}
		expect(jsonSchema({ type: 'string', nullable: true })).toEqual({ type: ['string', 'null'] });
	});

	it('needs a key, shows only the tools it may use, and refuses the rest by name', async () => {
		expect(await old(null, 'tools/list')).toMatchObject({ status: 401, headers: { 'www-authenticate': 'Bearer' } });
		const read = await key('catalog:read');
		const t = await tools(read);
		expect(t).toContain('list_items');
		expect(t).toContain('get_me');
		expect(t).not.toContain('create_booking');
		expect(await old(read, 'tools/call', { name: 'cancel_booking', arguments: { id: 1 } })).toMatchObject({ error: { code: -32602 } });
		expect((await tools(await key(...ALL))).length).toBe((ROUTES as readonly Route[]).filter((r) => r.scope !== null && r.tool !== false).length);
	});

	it('a tool does what its address does, refusals in words included', async () => {
		const k = await key(...ALL);
		const list = say(await old(k, 'tools/call', { name: 'list_items', arguments: { q: 'SN-2' } }));
		expect(JSON.parse(list.content[0].text)).toEqual((await call('GET', 'items', k, undefined, {}, 'q=SN-2')).json);
		const made = say(await old(k, 'tools/call', { name: 'create_booking', arguments: { borrower_id: ada, pickup_at: at(-1), return_at: at(24), lines: [{ model_id: model, qty: 1 }] } }));
		const b = JSON.parse(made.content[0].text) as { id: number };
		expect(say(await old(k, 'tools/call', { name: 'check_out', arguments: { id: b.id, code: await codeOf(ids[0]) } })).isError).toBeUndefined();
		expect(say(await old(k, 'tools/call', { name: 'cancel_booking', arguments: { id: b.id } }))).toMatchObject({ isError: true });
		expect(say(await old(k, 'tools/call', { name: 'get_item', arguments: { id: 'x' } }))).toMatchObject({ isError: true });
		expect(say(await old(k, 'tools/call', { name: 'get_item', arguments: { id: 1, nope: 2 } })).content[0].text).toContain('`nope`');
		expect(say(await old(k, 'tools/call', { name: 'list_items', arguments: { where: 'moon' } }))).toMatchObject({ isError: true });
	});

	it('a tool sent again with its Idempotency-Key is done once, and one that changes what is there says so', async () => {
		const k = await key('bookings:write');
		const args = { name: 'create_booking', arguments: { borrower_id: ada, pickup_at: at(1), return_at: at(24), lines: [{ model_id: model, qty: 1 }] } };
		const h = { 'idempotency-key': 'retry-1' };
		const a = say(await old(k, 'tools/call', args, h)), b = say(await old(k, 'tools/call', args, h));
		expect(b).toEqual(a);
		expect(a.isError).toBeUndefined();
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))!.n)).toBe(1);
		const adds = (ROUTES as readonly Route[]).filter((r) => r.writes && !toolFor(r).annotations.destructiveHint).map((r) => r.op).sort();
		expect(adds).toEqual([
			'addItemCode', 'addItems', 'addKit', 'addKitCode', 'addKitModelPicture', 'addLabelDesign', 'addModel', 'addModelPicture', 'addPictureLink', 'checkIn', 'checkOut',
			'countIn', 'countOut', 'createBooking', 'createBorrower', 'duplicateItem', 'handOver', 'makeBlankLabels', 'printLabels', 'queueLabels',
			'reopenBooking', 'retryPictureLink', 'sendEmailAgain', 'suggestSetup'
		]);
	});

	it('an id past what a database holds is not found, never a fault', async () => {
		expect((await call('GET', 'items/9999999999', await key('catalog:read'))).status).toBe(404);
	});

	it('older clients start with initialize; the newest say everything on each request', async () => {
		const k = await key('setup:suggest');
		expect((await old(k, 'initialize', { protocolVersion: '2025-06-18' })).result).toMatchObject({
			protocolVersion: '2025-06-18', serverInfo: { name: 'cinecheck' }, capabilities: { tools: {}, prompts: {} }
		});
		expect((await old(k, 'initialize', { protocolVersion: '1999-01-01' })).result).toMatchObject({ protocolVersion: '2025-11-25' });
		expect((await call('POST', 'mcp', k, { jsonrpc: '2.0', method: 'notifications/initialized' }))).toMatchObject({ status: 202, json: undefined });
		const d = await now(k, 'server/discover');
		expect(d.result).toMatchObject({ resultType: 'complete', supportedVersions: expect.arrayContaining([MODERN]), cacheScope: 'private', ttlMs: expect.any(Number) });
		expect(await now(k, 'tools/list')).toMatchObject({ status: 200, result: { resultType: 'complete', ttlMs: expect.any(Number) } });
		expect(await now(k, 'tools/call', { name: 'get_me' })).toMatchObject({ result: { resultType: 'complete' } });
		expect(JSON.stringify((await now(k, 'prompts/get', { name: 'set_up' })).result)).toContain('suggest_setup');
		expect(await now(k, 'initialize')).toMatchObject({ status: 404, error: { code: -32601 } });
		expect((await old(await key('catalog:read'), 'prompts/list')).result).toEqual({ prompts: [] });
	});

	it('refuses what the protocol says to', async () => {
		const k = await key('catalog:read');
		const raw = async (body: string, more = {}) =>
			(await apiRequest({ method: 'POST', path: 'mcp', query: new URLSearchParams(), headers: { authorization: `Bearer ${k}`, ...more }, body, network }, ORIGIN, s))!;
		expect(await raw('{no')).toMatchObject({ status: 400, json: { error: { code: -32700 } } });
		expect(await raw('[]')).toMatchObject({ status: 400, json: { error: { code: -32600 } } });
		// Params that aren't an object, and a modern request that doesn't say what the client can do.
		expect(await raw('{"jsonrpc":"2.0","id":1,"method":"tools/list","params":[1]}')).toMatchObject({ status: 400, json: { id: 1, error: { code: -32602 } } });
		const { ['io.modelcontextprotocol/clientCapabilities']: _c, ...noCaps } = meta();
		for (const _meta of [noCaps, { ...noCaps, 'io.modelcontextprotocol/clientCapabilities': 'all' }])
			expect(
				await raw(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta } }), { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/list' })
			).toMatchObject({ status: 400, json: { error: { code: -32602, message: expect.stringContaining('clientCapabilities') } } });
		expect(await now(k, 'tools/list', {}, { 'mcp-method': 'tools/call' })).toMatchObject({ status: 400, error: { code: -32020 } });
		expect(await now(k, 'tools/call', { name: 'get_me' }, { 'mcp-name': 'list_items' })).toMatchObject({ status: 400, error: { code: -32020 } });
		expect(await now(k, 'tools/call', { name: 'get_me' }, { 'mcp-name': `=?base64?${Buffer.from('get_me').toString('base64')}?=` })).toMatchObject({ status: 200 });
		expect(await old(k, 'tools/list', undefined, { 'mcp-protocol-version': '2099-01-01' })).toMatchObject({ status: 400, error: { code: -32022, data: { requested: '2099-01-01' } } });
		expect(await old(k, 'no/such')).toMatchObject({ status: 200, error: { code: -32601 } });
		expect(await call('GET', 'mcp', k)).toMatchObject({ status: 405, headers: { allow: 'POST' } });
		expect((await call('POST', 'mcp', k, {}, { origin: 'https://evil.example' })).status).toBe(403);
		expect((await call('POST', 'mcp', k, { jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: ORIGIN })).status).toBe(200);
	});
});
