// The API plugin (opencinecheck.com/docs/developers/api): the route table and its OpenAPI document can't drift, keys are checked in constant
// time and by scope, a write goes through the core's own rules and is audited with the key's id only.
import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { apiRequest, pluginDb, setEnabled, setPluginSource, saveSettings, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pricing, addLine, createInvoice, issueInvoice, recordPayment, rulesOf, total } from '../../src/plugins/pricing/index';
import { api } from '../../src/plugins/api/index';
import { borrowingLimits } from '../../src/plugins/borrowing-limits/index';
import { bearer, cleanScopes, Limiter, makeKey, secretMatches } from '../../src/plugins/api/keys';
import { match, openApi, ROUTES } from '../../src/lib/operations/routes';
import { HANDLERS, readNewBooking } from '../../src/lib/operations/handlers';
import { freshWhere } from '../fresh-db';

describe('the route table and the OpenAPI document', () => {
	it('every route is in the document with its method and operation id, and nothing else is', () => {
		const doc = openApi('https://gear.example.org', '1');
		const ops: string[] = [];
		for (const [path, methods] of Object.entries(doc.paths)) for (const [m, op] of Object.entries(methods)) ops.push(`${m.toUpperCase()} ${path} ${(op as { operationId: string }).operationId}`);
		expect(ops.sort()).toEqual(ROUTES.map((r) => `${r.method} ${r.path} ${r.op}`).sort());
		// Every operation has a handler (a compile error otherwise), and every handler a route.
		expect(Object.keys(HANDLERS).sort()).toEqual(ROUTES.map((r) => r.op).sort());
		// Every $ref names a schema the document has.
		const refs = JSON.stringify(doc).match(/#\/components\/schemas\/(\w+)/g) ?? [];
		for (const r of refs) expect(doc.components.schemas).toHaveProperty(r.split('/').pop()!);
		expect(doc.openapi).toBe('3.0.3');
		expect(doc.servers[0].url).toBe('https://gear.example.org/api/v1');
	});

	it('matches addresses, and says when only the method is wrong', () => {
		const a = match('GET', 'models/12');
		expect('route' in a && a.route.op === 'getModel' && a.id === 12).toBe(true);
		const b = match('post', '/bookings/4/cancel/');
		expect('route' in b && b.route.op === 'cancelBooking' && b.id === 4).toBe(true);
		expect(match('DELETE', 'bookings/4')).toEqual({ miss: 'method' });
		expect(match('GET', 'models/0')).toEqual({ miss: 'path' });
		expect(match('GET', 'models/1x')).toEqual({ miss: 'path' });
		expect(match('GET', '../settings')).toEqual({ miss: 'path' });
	});
});

describe('keys', () => {
	it('are shown once and kept as a hash, compared in constant time', () => {
		const k = makeKey();
		expect(k.key).toMatch(/^cck_[0-9a-f]{12}_[0-9a-f]{48}$/);
		expect(k.hash).not.toContain(k.secret);
		const b = bearer(`Bearer ${k.key}`)!;
		expect(b.kid).toBe(k.kid);
		expect(secretMatches(b.secret, k.hash)).toBe(true);
		expect(secretMatches(b.secret.replace(/.$/, (c) => (c === '0' ? '1' : '0')), k.hash)).toBe(false);
		expect(secretMatches(b.secret, 'nothex')).toBe(false);
		expect(bearer(`Basic ${k.key}`)).toBeNull();
		expect(bearer('Bearer cck_short_x')).toBeNull();
		expect(bearer(undefined)).toBeNull();
		expect(cleanScopes(['bookings:write', 'nope', 'catalog:read', 'catalog:read'])).toEqual(['catalog:read', 'bookings:write']);
	});

	it('a limiter lets N through a window, then says how long to wait', () => {
		const l = new Limiter(3, 60_000);
		expect([1, 2, 3].map(() => l.take('k', 0).ok)).toEqual([true, true, true]);
		const no = l.take('k', 1000);
		expect(no.ok).toBe(false);
		expect(no.retryAfter).toBe(59);
		expect(l.take('other', 1000).ok).toBe(true);
		expect(l.take('k', 60_001).ok).toBe(true);
	});

	it('reads a new booking, refusing each mistake in words', () => {
		const good = { borrower_id: 1, pickup_at: '2026-12-10T09:00:00Z', return_at: '2026-12-11T09:00:00Z', lines: [{ model_id: 2, qty: 1 }] };
		expect(readNewBooking(JSON.stringify(good)).lines).toEqual([{ modelId: 2, optionId: null, qty: 1 }]);
		const bad = (v: unknown) => () => readNewBooking(typeof v === 'string' ? v : JSON.stringify(v));
		expect(bad('{nope')).toThrow(/JSON/);
		expect(bad({ ...good, borrower_id: 'x' })).toThrow(/borrower_id/);
		expect(bad({ ...good, pickup_at: '2026-12-10 09:00' })).toThrow(/time zone/);
		expect(bad({ ...good, return_at: good.pickup_at })).toThrow(/after/);
		expect(bad({ ...good, lines: [] })).toThrow(/1 to 50/);
		expect(bad({ ...good, lines: [{ model_id: 2, kit_model_id: 3, qty: 1 }] })).toThrow(/either/);
		expect(bad({ ...good, lines: [{ model_id: 2, qty: 0 }] })).toThrow(/1 to 999/);
		expect(bad({ ...good, lines: [{ kit_model_id: 2, option_id: 4, qty: 1 }] })).toThrow(/option_id/);
	});
});

describe('requests', () => {
	let s: Store;
	const H = 3600_000;
	const at = (h: number) => new Date(Date.now() + h * H).toISOString();
	beforeEach(async () => {
		s = await openStore(await freshWhere('api'));
		setPluginSource(() => [api, borrowingLimits, pricing]);
	});
	async function key(scopes: string[]) {
		const k = makeKey();
		await run(sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_at) VALUES (${k.kid}, ${k.hash}, 'Test', ${JSON.stringify(scopes)}, ${new Date().toISOString()})`, s);
		return k.key;
	}
	const call = (method: string, path: string, k: string | null, body?: unknown, q = '') =>
		apiRequest({ method, path, query: new URLSearchParams(q), headers: k ? { authorization: `Bearer ${k}` } : {}, body: body === undefined ? '' : JSON.stringify(body), network: 'n1' }, 'https://gear.example.org', s);

	it('is off until installed; reads need a key with the scope; writes go through the core and are audited with the key’s id', async () => {
		expect(await call('GET', 'models', null)).toBeNull();
		await setEnabled('api', true, null, s);
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 2, [], null, s);
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada', 'ada@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;

		expect((await call('GET', 'openapi.json', null))!.status).toBe(200);
		expect((await call('GET', 'models', null))!.status).toBe(401);
		expect((await call('GET', 'models', 'cck_000000000000_' + '0'.repeat(48)))!.status).toBe(401);
		const read = await key(['catalog:read']);
		const list = await call('GET', 'models', read);
		expect(list!.status).toBe(200);
		expect((list!.json as { data: Array<{ name: string; in_service: number }> }).data).toEqual([expect.objectContaining({ name: 'Tripod', in_service: 2 })]);
		expect((await call('GET', `models/${m}`, read))!.status).toBe(200);
		expect((await call('GET', 'models/999', read))!.status).toBe(404);
		expect((await call('GET', 'models', read, undefined, 'limit=0'))!.status).toBe(400);
		const free = await call('GET', 'availability', read, undefined, `model_id=${m}&from=${at(1)}&to=${at(5)}`);
		expect(free!.json).toMatchObject({ free: 2 });
		expect((await call('GET', 'borrowers', read))!.status).toBe(403);
		const refused = await call('POST', 'bookings', read, { borrower_id: ada, pickup_at: at(1), return_at: at(24), lines: [{ model_id: m, qty: 1 }] });
		expect(refused!.status).toBe(403);
		expect((refused!.json as { error: { message: string } }).error.message).toMatch(/bookings:write/);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings`, s))!.n)).toBe(0);

		const write = await key(['bookings:write', 'bookings:read', 'borrowers:read']);
		const made = await call('POST', 'bookings', write, { borrower_id: ada, pickup_at: at(1), return_at: at(24), lines: [{ model_id: m, qty: 2 }] });
		expect(made!.status).toBe(201);
		const b = made!.json as { id: number; status: string; lines: unknown[] };
		expect(b.status).toBe('reserved');
		expect(b.lines).toEqual([{ id: expect.any(Number), name: 'Tripod', model_id: m, kit_model_id: null, option_id: null, qty: 2 }]);
		// Not free any more: refused by the core's own count, in words.
		const over = await call('POST', 'bookings', write, { borrower_id: ada, pickup_at: at(2), return_at: at(20), lines: [{ model_id: m, qty: 1 }] });
		expect(over!.status).toBe(409);
		// A plugin's rule applies too.
		await setEnabled('borrowing-limits', true, null, s);
		const f = new FormData();
		f.set('max_bookings', '1');
		f.set('max_each', '0');
		await saveSettings('borrowing-limits', f, null, s);
		const limit = await call('POST', 'bookings', write, { borrower_id: ada, pickup_at: at(48), return_at: at(60), lines: [{ model_id: m, qty: 1 }] });
		expect(limit!.status).toBe(409);
		expect((limit!.json as { error: { message: string } }).error.message).toMatch(/already hold 1/);

		const who = await call('GET', `borrowers/${ada}`, write);
		expect(who!.json).toEqual({ id: ada, name: 'Ada', email: 'ada@example.org', phone: '', group: '', updated_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), details_removed_at: null });
		const cancelled = await call('POST', `bookings/${b.id}/cancel`, write);
		expect((cancelled!.json as { status: string }).status).toBe('cancelled');
		expect((await call('POST', `bookings/${b.id}/cancel`, write))!.status).toBe(409);

		const log = await all<{ action: string; data: string; staff_id: number | null }>(sql`SELECT action, data, staff_id FROM audit_log WHERE action LIKE 'api_%' ORDER BY id`, s);
		expect(log.map((l) => l.action)).toEqual(['api_booking_created', 'api_booking_cancelled']);
		for (const l of log) {
			expect(JSON.parse(l.data).key).toBeGreaterThan(0);
			expect(l.data).not.toContain('cck_');
		}
		// Last used is recorded.
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_api_keys WHERE last_used_at IS NOT NULL`, s))!.n).toBeGreaterThan(0);
	});

	const tick = () => new Promise((r) => setTimeout(r, 15));
	type List<T> = { data: T[]; next_after: number | null };

	it('updated_since lists only what changed at or after that time, on every list; a bad time is a 400 in words', async () => {
		await setEnabled('api', true, null, s);
		const m = await modelId('Tripod', 'Grip', s);
		const other = await modelId('Light', 'Lighting', s);
		await addItems(m, 2, [], null, s);
		await addItems(other, 1, [], null, s);
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada', 'ada@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
		const bo = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Bo', 'bo@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
		const k = await key(['catalog:read', 'bookings:read', 'bookings:write', 'borrowers:read']);
		const made = (await call('POST', 'bookings', k, { borrower_id: ada, pickup_at: at(1), return_at: at(24), lines: [{ model_id: m, qty: 1 }] }))!.json as { id: number };
		const older = (await call('POST', 'bookings', k, { borrower_id: bo, pickup_at: at(30), return_at: at(40), lines: [{ model_id: other, qty: 1 }] }))!.json as { id: number };
		await tick();
		const since = new Date().toISOString();
		await tick();
		// Nothing changed yet: every list is empty since then.
		for (const path of ['models', 'items', 'kits', 'kit-models', 'bookings', 'borrowers']) {
			const r = await call('GET', path, k, undefined, `updated_since=${encodeURIComponent(since)}`);
			expect(r!.status, path).toBe(200);
			expect((r!.json as List<unknown>).data, path).toEqual([]);
		}
		// A borrower's phone, a booking's lines (through the core) and an item's status change.
		await run(sql`UPDATE borrowers SET phone = '555 0100' WHERE id = ${bo}`, s);
		await run(sql`UPDATE booking_lines SET qty = 2 WHERE booking_id = ${made.id}`, s);
		const item = (await get<{ id: number }>(sql`SELECT id FROM items WHERE model_id = ${other}`, s))!.id;
		await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${item}`, s);
		const ids = async (path: string) => ((await call('GET', path, k, undefined, `updated_since=${encodeURIComponent(since)}`))!.json as List<{ id: number }>).data.map((x) => x.id);
		expect(await ids('borrowers')).toEqual([bo]);
		expect(await ids('bookings')).toEqual([made.id]);
		expect(await ids('items')).toEqual([item]);
		// The item's model counts one fewer in service, so it changed too; the other model didn't.
		expect(await ids('models')).toEqual([other]);
		// The answers carry the time to compare with, and the whole list still reads without the filter.
		const b = (await call('GET', `bookings/${made.id}`, k))!.json as { updated_at: string };
		expect(b.updated_at >= since).toBe(true);
		expect(((await call('GET', 'bookings', k))!.json as List<{ id: number }>).data.map((x) => x.id)).toEqual([made.id, older.id]);
		const bad = await call('GET', 'bookings', k, undefined, 'updated_since=yesterday');
		expect(bad!.status).toBe(400);
		expect((bad!.json as { error: { field: string; message: string } }).error).toMatchObject({ field: 'updated_since', message: expect.stringMatching(/time zone/) });
	});

	it('invoices: read through Pricing with totals in cents and lines; 404 in words while Pricing is not installed', async () => {
		await setEnabled('api', true, null, s);
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 1, [], null, s);
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada', 'ada@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
		const k = await key(['bookings:write', 'invoices:read']);
		const noInvoices = await key(['bookings:read']);
		const off = await call('GET', 'invoices', k);
		expect(off!.status).toBe(404);
		expect((off!.json as { error: { code: string; message: string } }).error).toMatchObject({ code: 'not_installed', message: expect.stringMatching(/Pricing and invoices plugin/) });
		expect((await call('GET', 'invoices/1', k))!.status).toBe(404);

		await setEnabled('pricing', true, null, s);
		expect((await call('GET', 'invoices', noInvoices))!.status).toBe(403);
		const bk = (await call('POST', 'bookings', k, { borrower_id: ada, pickup_at: at(1), return_at: at(24), lines: [{ model_id: m, qty: 1 }] }))!.json as { id: number };
		const made = (await get<{ created_at: string }>(sql`SELECT created_at FROM models WHERE id = ${m}`, s))!.created_at;
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('pricing', 'day_rate', 'model', ${m}, ${made}, '3000')`, s);
		const pctx = { db: pluginDb(s), core: coreFor(null, s), now: new Date(), staffId: null as unknown as number, zone: 'UTC', settings: await settingsFor('pricing', s) };
		const inv = await createInvoice(pctx, bk.id);
		if (!inv.ok) throw new Error(inv.message);
		await addLine(pluginDb(s), inv.id, { kind: 'other', label: 'Cleaning', qty: 2, unit: 1250 });
		await total(pluginDb(s), inv.id, rulesOf(pctx.settings));
		const issued = await issueInvoice(pctx, inv.id);
		if (!issued.ok) throw new Error(issued.message);

		const list = (await call('GET', 'invoices', k))!.json as List<{ id: number; number: string; status: string; booking_id: number; borrower_id: number; total_cents: number; subtotal_cents: number; owed_cents: number; lines: Array<{ label: string; qty: number; unit_cents: number; amount_cents: number }> }>;
		expect(list.data).toHaveLength(1);
		const one = list.data[0];
		expect(one).toMatchObject({ id: inv.id, number: issued.number, status: 'open', booking_id: bk.id, borrower_id: ada });
		expect(one.lines).toContainEqual(expect.objectContaining({ label: 'Cleaning', qty: 2, unit_cents: 1250, amount_cents: 2500 }));
		expect(one.subtotal_cents).toBe(one.lines.filter((l) => !(l as { suggested?: boolean }).suggested).reduce((n, l) => n + l.amount_cents, 0));
		expect(one.owed_cents).toBe(one.total_cents);
		expect(JSON.stringify(one)).not.toMatch(/token|[0-9a-f]{48}/);
		expect((await call('GET', `invoices/${inv.id}`, k))!.json).toEqual(one);
		expect((await call('GET', 'invoices/999', k))!.status).toBe(404);
		expect(((await call('GET', 'invoices', k, undefined, 'status=paid'))!.json as List<unknown>).data).toEqual([]);
		expect((await call('GET', 'invoices', k, undefined, 'status=late'))!.status).toBe(400);
		expect(((await call('GET', 'invoices', k, undefined, `booking_id=${bk.id}`))!.json as List<unknown>).data).toHaveLength(1);

		// A payment changes the invoice: it shows up since a time after it was issued.
		await tick();
		const since = new Date().toISOString();
		await tick();
		const q = `updated_since=${encodeURIComponent(since)}`;
		expect(((await call('GET', 'invoices', k, undefined, q))!.json as List<unknown>).data).toEqual([]);
		const staff = (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'staff', ${new Date().toISOString()})`, s)).lastInsertRowid;
		expect(await recordPayment(pluginDb(s), coreFor(staff, s), new Date(), { invoiceId: inv.id, amountCents: 1000, currency: (one as unknown as { currency: string }).currency, provider: 'cash', providerRef: 'r1' }, staff)).toBe('recorded');
		const after = ((await call('GET', 'invoices', k, undefined, q))!.json as List<{ id: number; paid_cents: number; updated_at: string }>).data;
		expect(after.map((x) => [x.id, x.paid_cents])).toEqual([[inv.id, 1000]]);
		expect(after[0].updated_at >= since).toBe(true);
	});

	it('a turned-off key is refused at once, and a key past its limit waits', async () => {
		await setEnabled('api', true, null, s);
		const k = await key(['catalog:read']);
		await run(sql`UPDATE p_api_keys SET revoked_at = ${new Date().toISOString()}`, s);
		expect((await call('GET', 'models', k))!.status).toBe(401);
		const k2 = await key(['catalog:read']);
		let last = 0;
		for (let i = 0; i < 125; i++) last = (await call('GET', 'kit-models', k2))!.status;
		expect(last).toBe(429);
	});
});
