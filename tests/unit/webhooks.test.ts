// Webhooks: an event saved in the audit log is posted, signed with the endpoint's secret, to a local receiver; a 500
// is retried after the backoff and then sent; after every retry fails it is marked failed and stops; payloads hold
// ids and counts unless the endpoint asks for names; the secret is stored encrypted.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createHmac } from 'node:crypto';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { countBack, countOut, createBooking, notBack, scanIn, scanOut } from '../../src/lib/server/custody';
import { pluginDb, runTicks, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { BACKOFF_MIN, MAX_ATTEMPTS, sign, urlProblem, webhooks } from '../../src/plugins/webhooks/index';
import { callOut, ownAddress } from '../../src/plugins/net';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
let srv: Server;
let url = '';
let answers: number[] = [];
const got: Array<{ body: string; sig: string; at: number }> = [];

beforeAll(async () => {
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			got.push({ body: b, sig: String(req.headers['x-cinecheck-signature'] ?? ''), at: Date.now() });
			res.writeHead(answers.shift() ?? 200);
			res.end('ok');
		});
	});
	// Node closes an idle kept-alive connection after 5 s; under load fetch can reuse one just as it closes ("fetch failed").
	srv.keepAliveTimeout = 120_000;
	await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
	url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/hook`;
});
afterAll(() => srv.close());

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-hooks'));
	useStore(s);
	setPluginSource(() => [webhooks]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	got.length = 0;
	answers = [];
});

const form = (v: Record<string, string>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
};
const ctx = (now = new Date()): PageContext => ({ db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now, core: coreFor(1, s) });
const act = webhooks.pages![''].actions!;

async function booking() {
	const m = await modelId('Tripod', 'Grip', s);
	await addItems(m, 2, [], null, s);
	const b = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Avery Example', 'avery@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
	const r = await createBooking({ borrowerId: b, pickupAt: new Date(Date.now() + 3_600_000), returnAt: new Date(Date.now() + 7_200_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: 1 }, s);
	if (!r.ok) throw new Error('no booking');
	return r.id;
}

describe('webhooks', () => {
	it('posts a signed event once it is saved, ids and counts only, with the secret stored encrypted', async () => {
		await run(sql`INSERT INTO audit_log (at, action, entity, entity_id, data) VALUES (${new Date().toISOString()}, 'booking_created', 'booking', 999, '{}')`, s);
		await setEnabled('webhooks', true, 1, s);
		const added = (await act.add({ ...ctx(), form: form({ url, all: 'yes' }) })) as { ok: boolean; message: string; reveal: { value: string } };
		expect(added.ok).toBe(true);
		// Shown once, in its own box: never inside the sentence (it ran off a phone's screen).
		expect(added.message).not.toMatch(/whsec_/);
		const secret = added.reveal.value;
		expect(secret).toMatch(/^whsec_[0-9a-f]{48}$/);
		expect(JSON.stringify(await all(sql`SELECT * FROM p_webhooks_endpoints`, s))).not.toContain(secret);
		const id = await booking();
		await runTicks(s);
		expect(got).toHaveLength(1);
		const ev = JSON.parse(got[0].body);
		// History from before the plugin was installed (booking 999) isn't replayed.
		expect(ev).toMatchObject({ type: 'booking.created', data: { booking_id: id, lines: 1, units: 1 } });
		expect(got[0].body).not.toContain('Avery');
		const t = Number(/t=(\d+)/.exec(got[0].sig)![1]);
		expect(got[0].sig).toBe(`t=${t},v1=${createHmac('sha256', secret).update(`${t}.${got[0].body}`).digest('hex')}`);
		expect(sign(secret, got[0].body, t)).toBe(got[0].sig);
		// Nothing new: nothing is sent again.
		await runTicks(s);
		expect(got).toHaveLength(1);
	});

	// A second "Send a test" is sent too, and events from while it was uninstalled are
	// never sent after installing it again.
	it('Send a test twice sends twice; a reinstall sends nothing from the gap', async () => {
		await setEnabled('webhooks', true, 1, s);
		await act.add({ ...ctx(), form: form({ url, all: 'yes' }) });
		const ep = (await get<{ id: number }>(sql`SELECT id FROM p_webhooks_endpoints`, s))!.id;
		for (let i = 0; i < 2; i++) expect(((await act.test({ ...ctx(), form: form({ id: String(ep) }) })) as { ok: boolean }).ok).toBe(true);
		expect(got).toHaveLength(2);
		got.length = 0;
		await setEnabled('webhooks', false, 1, s);
		await booking();
		await setEnabled('webhooks', true, 1, s);
		await runTicks(s);
		expect(got).toHaveLength(0);
		const id = await booking();
		await runTicks(s);
		expect(got.map((g) => JSON.parse(g.body).data.booking_id)).toEqual([id]);
	});

	it('counted stock going out and coming back is posted like scanned gear, and so is a scan-in undone', async () => {
		await setEnabled('webhooks', true, 1, s);
		await act.add({ ...ctx(), form: form({ url, all: 'yes' }) });
		const id = await booking();
		const bags = await modelId('Sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 20 WHERE id = ${bags}`, s);
		const line = (await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${id}, ${bags}, 6)`, s)).lastInsertRowid;
		const out = new Date(Date.now() + 3_700_000);
		const code = (await get<{ code: string }>(sql`SELECT i.code FROM items i JOIN models m ON m.id = i.model_id WHERE m.name = 'Tripod' LIMIT 1`, s))!.code;
		expect((await countOut(id, line, 6, null, 1, out, s)).ok).toBe(true);
		expect((await scanOut(id, code, 1, out, s)).ok).toBe(true);
		expect((await countBack(id, line, null, { back: 4, missing: 1, damaged: 0 }, 1, out, s)).ok).toBe(true);
		expect((await scanIn(code, 1, { now: out }, s)).ok).toBe(true);
		const a = (await get<{ id: number; item_id: number }>(sql`SELECT id, item_id FROM assignments WHERE booking_id = ${id}`, s))!;
		expect((await notBack(a.id, 1, out, s)).ok).toBe(true);
		await runTicks(s);
		const gear = got.map((g) => JSON.parse(g.body)).filter((e) => e.type.startsWith('gear.')).map((e) => [e.type, e.data]);
		expect(gear).toEqual([
			['gear.out', { booking_id: id, model: bags, qty: 6 }],
			['gear.out', { booking_id: id, item: a.item_id }],
			['gear.in', { booking_id: id, model: bags, back: 4, missing: 1, damaged: 0 }],
			['gear.in', { booking_id: id, item: a.item_id }],
			['gear.out', { booking_id: id, item: a.item_id }]
		]);
	});

	// The timer and "Send what's waiting now" at the same moment queue each event once.
	it('two runs at once queue each event once', async () => {
		await setEnabled('webhooks', true, 1, s);
		await act.add({ ...ctx(), form: form({ url, all: 'yes' }) });
		await booking();
		await booking();
		const { collect } = await import('../../src/plugins/webhooks/index');
		const hc = { ...ctx(), settings: {} } as never;
		await Promise.all([collect(hc), collect(hc), collect(hc)]);
		const rows = await all<{ event_id: number; n: number }>(sql`SELECT event_id, count(*) AS n FROM p_webhooks_deliveries GROUP BY event_id`, s);
		expect(rows.length).toBeGreaterThan(0);
		expect(rows.every((r) => Number(r.n) === 1)).toBe(true);
	});

	it('a failure is retried after its backoff, then marked failed after the last try; names only when asked', async () => {
		await setEnabled('webhooks', true, 1, s);
		await act.add({ ...ctx(), form: form({ url, 'ev_booking.created': 'yes', details: 'yes' }) });
		await booking();
		answers = [500];
		const t0 = new Date();
		await runTicks(s, t0);
		expect(got).toHaveLength(1);
		expect(JSON.parse(got[0].body).data.booking.borrower).toEqual({ id: expect.any(Number), name: 'Avery Example', email: 'avery@example.org' });
		let d = await get<{ status: string; attempts: number; last_error: string }>(sql`SELECT status, attempts, last_error FROM p_webhooks_deliveries`, s);
		expect(d).toEqual({ status: 'pending', attempts: 1, last_error: 'It answered 500.' });
		// Not before its backoff…
		await runTicks(s, new Date(t0.getTime() + 30_000));
		expect(got).toHaveLength(1);
		// …then sent.
		await runTicks(s, new Date(t0.getTime() + BACKOFF_MIN[0] * 60_000 + 1000));
		expect(got).toHaveLength(2);
		d = await get(sql`SELECT status, attempts, last_error FROM p_webhooks_deliveries`, s);
		expect(d).toEqual({ status: 'sent', attempts: 2, last_error: '' });

		// Every try fails: it stops after MAX_ATTEMPTS and says failed.
		await booking();
		answers = Array(MAX_ATTEMPTS + 2).fill(503);
		let now = new Date();
		for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
			await runTicks(s, now);
			now = new Date(now.getTime() + 7 * 3_600_000);
		}
		const last = await get<{ status: string; attempts: number }>(sql`SELECT status, attempts FROM p_webhooks_deliveries ORDER BY id DESC LIMIT 1`, s);
		expect(last).toEqual({ status: 'failed', attempts: MAX_ATTEMPTS });
		expect(got.length).toBe(2 + MAX_ATTEMPTS);
	});

	it('only https addresses (http to this machine only), never the metadata address, no password in them', () => {
		expect(urlProblem('https://hooks.example.org/x')).toBeNull();
		expect(urlProblem('http://localhost:8080/x')).toBeNull();
		expect(urlProblem('http://127.0.0.1:9/x')).toBeNull();
		expect(urlProblem('http://hooks.example.org/x')).toMatch(/Use an https address/);
		expect(urlProblem('http://169.254.169.254/latest')).toMatch(/server’s own network/);
		expect(urlProblem('https://169.254.169.254/latest')).toMatch(/server’s own network/);
		expect(urlProblem('ftp://x.org')).toMatch(/Only https/);
		expect(urlProblem('http://127.0.0.1.evil.example/x')).toMatch(/Use an https address/);
		expect(urlProblem('https://[::ffff:169.254.169.254]/latest')).toMatch(/server’s own network/);
		expect(urlProblem('https://[fd00:ec2::254]/latest')).toMatch(/server’s own network/);
		expect(urlProblem('https://[fc12::1]/x')).toMatch(/server’s own network/);
		expect(urlProblem('https://[fe80::1]/x')).toMatch(/server’s own network/);
		expect(urlProblem('https://fd.example.org/x')).toBeNull();
		expect(urlProblem('https://metadata.google.internal./')).toMatch(/server’s own network/);
		expect(urlProblem('https://u:p@x.org')).toMatch(/user name/);
		expect(urlProblem('nope')).toMatch(/isn’t a web address/);
		// Off by default, the refusal names the switch…
		expect(urlProblem('http://192.168.1.20/hook')).toMatch(/WEBHOOKS_ALLOW_HTTP=1/);
		// …and with it, http reaches your own network and nothing else.
		process.env.WEBHOOKS_ALLOW_HTTP = '1';
		try {
			for (const ok of ['http://n8n:5678/webhook/x', 'http://192.168.1.20/hook', 'http://10.0.0.5/x', 'http://172.20.0.3/x', 'http://homeassistant:8123/api/webhook/x'])
				expect(urlProblem(ok), ok).toBeNull();
			for (const no of ['http://hooks.example.org/x', 'http://172.32.0.1/x', 'http://8.8.8.8/x', 'http://127.0.0.1.evil.example/x'])
				expect(urlProblem(no), no).toMatch(/your own network/);
			expect(urlProblem('http://169.254.169.254/latest')).toMatch(/server’s own network/);
		} finally {
			delete process.env.WEBHOOKS_ALLOW_HTTP;
		}
	});
	it('a call whose answer is read never reaches this machine or a private network, however the address is written', async () => {
		for (const own of ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.0.9', '100.64.0.1', '::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'not an address'])
			expect(ownAddress(own), own).toBe(true);
		for (const out of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '64:ff9b::808:808']) expect(ownAddress(out), out).toBe(false);
		const got: string[] = [], there = createServer((q, a) => { got.push(q.url ?? ''); a.end('hello'); });
		await new Promise<void>((done) => there.listen(0, '127.0.0.1', done));
		const { port } = there.address() as { port: number };
		try {
			for (const host of ['127.0.0.1', 'localhost'])
				expect(await callOut(`http://${host}:${port}/x`, { method: 'GET', headers: {}, outside: true })).toMatchObject({ ok: false, sent: 'no', message: expect.stringContaining('own network') });
			expect(got).toEqual([]);
			expect(await callOut(`http://127.0.0.1:${port}/y`, { method: 'GET', headers: {} })).toMatchObject({ ok: true, body: 'hello' });
		} finally { there.close(); }
	});

	// A dead receiver doesn't hold up a live one, and the timer and the button never post the same
	// delivery twice.
	it('sends to each endpoint in parallel and never twice when two runs overlap', async () => {
		await setEnabled('webhooks', true, 1, s);
		const { runDeliveries } = await import('../../src/plugins/webhooks/index');
		let slowHits = 0;
		let slowFirstAnswer = 0;
		const slow = createServer((_req, res) => {
			slowHits++;
			setTimeout(() => { slowFirstAnswer ||= Date.now(); res.writeHead(200); res.end(); }, 1000);
		});
		await new Promise<void>((ok) => slow.listen(0, '127.0.0.1', () => ok()));
		try {
			const slowUrl = `http://127.0.0.1:${(slow.address() as { port: number }).port}/slow`;
			await act.add({ ...ctx(), form: form({ url: slowUrl, all: 'yes' }) });
			await act.add({ ...ctx(), form: form({ url, all: 'yes' }) });
			await booking();
			await booking();
			const hc = { ...ctx(), settings: {} } as never;
			const [a, b] = await Promise.all([runDeliveries(hc), runDeliveries(hc)]);
			// The same run answered both callers; each delivery went out once.
			expect(a).toBe(b);
			expect(got).toHaveLength(2);
			expect(slowHits).toBe(2);
			// The fast endpoint had both its posts before the slow one answered even once: it didn't wait in line
			// behind it. (Order, not a stopwatch, so a busy machine can't fail it.)
			expect(Math.max(...got.map((g) => g.at))).toBeLessThan(slowFirstAnswer);
			const rows = await all<{ status: string }>(sql`SELECT status FROM p_webhooks_deliveries`, s);
			expect(rows.map((r) => r.status)).toEqual(['sent', 'sent', 'sent', 'sent']);
			// A run straight after has nothing to send.
			expect(await runDeliveries(hc)).toMatchObject({ sent: 0, failed: 0 });
			expect(got).toHaveLength(2);
		} finally {
			slow.close();
		}
	});

	it('without SECRET_KEY an endpoint can’t be added, and the page says why', async () => {
		delete process.env.SECRET_KEY;
		await setEnabled('webhooks', true, 1, s);
		expect(await act.add({ ...ctx(), form: form({ url, all: 'yes' }) })).toMatchObject({ ok: false, message: expect.stringMatching(/SECRET_KEY/) });
		const page = (await webhooks.pages![''].load!(ctx())) as { blocks: Array<{ type: string; title?: string }> };
		expect(page.blocks[0]).toMatchObject({ type: 'notice', title: 'Endpoints can’t be added yet' });
	});
});
