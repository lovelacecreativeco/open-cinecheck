// Slack alerts: events saved in the audit log become short messages posted to a stand-in for hooks.slack.com
// (SLACK_API_URL): once per event, scans on one booking as one message, overdue once per booking, a failure retried
// after its backoff, names only when ticked, nothing to an address that isn't Slack's, nothing while uninstalled.
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { sql } from 'kysely';
import { all, audit, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { pluginDb, runTicks, saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { addressProblem, BACKOFF_MIN, esc, MAX_ATTEMPTS, message, slack } from '../../src/plugins/slack/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const HOOK = 'https://hooks.slack.com/services/T000/B000/abcDEF123';
let s: Store;
let srv: Server;
let answers: number[] = [];
const got: Array<{ path: string; text: string }> = [];

beforeAll(async () => {
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			got.push({ path: req.url ?? '', text: JSON.parse(b).text });
			res.writeHead(answers.shift() ?? 200);
			res.end('ok');
		});
	});
	// Node closes an idle kept-alive connection after 5 s; under load fetch can reuse one just as it closes ("fetch failed").
	srv.keepAliveTimeout = 120_000;
	await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
	process.env.SLACK_API_URL = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
	process.env.ORIGIN = 'https://gear.example.org';
});
afterAll(() => {
	srv.close();
	delete process.env.SLACK_API_URL;
	delete process.env.ORIGIN;
});

const form = (v: Record<string, string>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
};
const ALL = { onBooking: 'yes', onOut: 'yes', onBack: 'yes', onOverdue: 'yes', onPayment: 'yes', onIncident: 'yes' };
const settle = (v: Record<string, string>) => saveSettings('slack', form(v), 1, s);

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-slack'));
	useStore(s);
	setPluginSource(() => [slack]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	got.length = 0;
	answers = [];
});

async function gear() {
	const m = await modelId('Tripod', 'Grip', s);
	const ids = await addItems(m, 3, [], null, s);
	const codes = (await all<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${m} ORDER BY id`, s)).map((r) => r.code);
	return { m, ids, codes };
}
async function booking(m: number, qty = 1) {
	const who = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Avery <!channel> Example', 'avery@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
	const r = await createBooking({ borrowerId: who, pickupAt: new Date(Date.now() - 3_600_000), returnAt: new Date(Date.now() + 24 * 3_600_000), lines: [{ target: { modelId: m }, qty }], staffId: 1 }, s);
	if (!r.ok) throw new Error('no booking');
	return r.id;
}

describe('slack messages', () => {
	const w = { booking: 'Rental', gear: 'gear', origin: 'https://gear.example.org', zone: 'UTC', names: true };
	it('says each event in one plain sentence with a link to the record', () => {
		// A date says its year when that isn't this one.
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T17:00:00Z') });
		onTestFinished(() => void vi.useRealTimers());
		expect(message('booking', w, { id: 12, who: 'Ada Park', at: '2026-12-10T15:00:00.000Z', until: '2026-12-11T17:30:00.000Z' })).toBe('New rental #12 for Ada Park: picks up Thu, Dec 10, 3 PM, due back Fri, Dec 11, 5:30 PM. <https://gear.example.org/admin/bookings/12|Open it>');
		expect(message('out', w, { id: 12, who: 'Ada Park', items: 3 })).toBe('Gear went out on rental #12 for Ada Park (3 items). <https://gear.example.org/admin/bookings/12|Open it>');
		expect(message('back', { ...w, names: false }, { id: 12, who: 'Ada Park', items: 1 })).toBe('Gear came back on rental #12 (1 item). <https://gear.example.org/admin/bookings/12|Open it>');
		expect(message('overdue', w, { id: 7, who: 'Ada Park', until: '2026-12-08T17:00:00.000Z' })).toBe('Rental #7 for Ada Park is overdue: it was due back Tue, Dec 8, 5 PM. <https://gear.example.org/admin/bookings/7|Open it>');
		expect(message('payment', w, { id: 4, cents: 2500 })).toBe('A payment of $25.00 was received on invoice #4. <https://gear.example.org/admin/p/pricing/invoice?id=4|Open it>');
		expect(message('incident', { ...w, origin: '' }, { id: 3, booking: 12 })).toBe('Incident #3 was reported on rental #12.');
		// A name can't mention the channel or make a link.
		expect(esc('<!channel> & <x|y>')).toBe('&lt;!channel&gt; &amp; &lt;x|y&gt;');
		expect(message('out', w, { id: 1, who: '<!here>', items: 1 })).toContain('for &lt;!here&gt; (1 item)');
	});

	it('takes only a Slack incoming-webhook address', () => {
		expect(addressProblem(HOOK)).toBeNull();
		expect(addressProblem('')).toMatch(/Add the Slack webhook address/);
		for (const bad of ['http://hooks.slack.com/services/T/B/x', 'https://hooks.slack.com.evil.example/services/T/B/x', 'https://evil.example/services/T/B/x', 'https://hooks.slack.com:8443/services/T/B/x', 'https://u:p@hooks.slack.com/services/T/B/x', 'https://hooks.slack.com/api/x', 'https://hooks.slack.com/services/T/B/x?to=y', 'nope'])
			expect(addressProblem(bad), bad).toMatch(/Slack webhook address|isn’t a web address/);
	});
});

describe('slack plugin', () => {
	it('posts once per event: a booking made, the scans on one booking as one message, gear back; ids only by default', async () => {
		await setEnabled('slack', true, 1, s);
		await settle({ url: HOOK, ...ALL });
		// The address is kept encrypted.
		expect(JSON.stringify(await all(sql`SELECT settings FROM plugin_state WHERE id = 'slack'`, s))).not.toContain('abcDEF123');
		const { m, codes } = await gear();
		const id = await booking(m, 2);
		await runTicks(s);
		expect(got).toHaveLength(1);
		expect(got[0].path).toBe('/services/T000/B000/abcDEF123');
		expect(got[0].text).toMatch(new RegExp(`^New booking #${id}: picks up .+ <https://gear\\.example\\.org/admin/bookings/${id}\\|Open it>$`));
		expect(got[0].text).not.toContain('Avery');
		await runTicks(s);
		expect(got).toHaveLength(1);
		expect((await scanOut(id, codes[0], 1, new Date(), s)).ok).toBe(true);
		expect((await scanOut(id, codes[1], 1, new Date(), s)).ok).toBe(true);
		await runTicks(s);
		expect(got.slice(1).map((g) => g.text)).toEqual([`Gear went out on booking #${id} (2 items). <https://gear.example.org/admin/bookings/${id}|Open it>`]);
		expect((await scanIn(codes[0], 1, { bookingId: id }, s)).ok).toBe(true);
		await runTicks(s);
		expect(got.slice(2).map((g) => g.text)).toEqual([`Gear came back on booking #${id} (1 item). <https://gear.example.org/admin/bookings/${id}|Open it>`]);
		await runTicks(s);
		expect(got).toHaveLength(3);
	});

	it('only the ticked events, names when asked, payments and incidents from their audit rows, overdue once per booking', async () => {
		await setEnabled('slack', true, 1, s);
		await settle({ url: HOOK, onBooking: 'yes', onOverdue: 'yes', onPayment: 'yes', onIncident: 'yes', names: 'yes' });
		const { m, codes } = await gear();
		const id = await booking(m);
		await scanOut(id, codes[0], 1, new Date(), s); // gear out isn't ticked
		await audit('invoice_payment', 'invoice', 4, { amount_cents: 1250, provider: 'stripe' }, null, s);
		await audit('incident_opened', 'incident', 3, { kind: 'damage', booking: id }, 1, s);
		await runTicks(s);
		expect(got.map((g) => g.text.replace(/ <.*$/, ''))).toEqual([
			expect.stringMatching(new RegExp(`^New booking #${id} for Avery &lt;!channel&gt; Example: picks up `)),
			'A payment of $12.50 was received on invoice #4.',
			`Incident #3 was reported on booking #${id}.`
		]);
		got.length = 0;
		// Overdue (it went out, its return passed): posted once, however often the minute job runs.
		await run(sql`UPDATE bookings SET return_at = ${new Date(Date.now() + 1000).toISOString()} WHERE id = ${id}`, s);
		await runTicks(s, new Date(Date.now() + 60_000));
		await runTicks(s, new Date(Date.now() + 120_000));
		expect(got.map((g) => g.text)).toEqual([expect.stringMatching(new RegExp(`^Booking #${id} for Avery &lt;!channel&gt; Example is overdue: it was due back `))]);
	});

	it('a failure is retried after its backoff, then marked failed after the last try', async () => {
		await setEnabled('slack', true, 1, s);
		await settle({ url: HOOK, ...ALL });
		const { m } = await gear();
		await booking(m);
		answers = [500];
		const t0 = new Date();
		await runTicks(s, t0);
		expect(got).toHaveLength(1);
		let row = await get<{ status: string; attempts: number; last_error: string }>(sql`SELECT status, attempts, last_error FROM p_slack_messages`, s);
		expect(row).toEqual({ status: 'pending', attempts: 1, last_error: 'Slack answered 500.' });
		await runTicks(s, new Date(t0.getTime() + 30_000));
		expect(got).toHaveLength(1);
		await runTicks(s, new Date(t0.getTime() + BACKOFF_MIN[0] * 60_000 + 1000));
		expect(got).toHaveLength(2);
		row = await get(sql`SELECT status, attempts, last_error FROM p_slack_messages`, s);
		expect(row).toEqual({ status: 'sent', attempts: 2, last_error: '' });

		await booking(m);
		answers = Array(MAX_ATTEMPTS + 2).fill(404);
		let now = new Date();
		for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
			await runTicks(s, now);
			now = new Date(now.getTime() + 7 * 3_600_000);
		}
		const last = await get<{ status: string; attempts: number; last_error: string }>(sql`SELECT status, attempts, last_error FROM p_slack_messages ORDER BY id DESC LIMIT 1`, s);
		expect(last).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS, last_error: expect.stringMatching(/Slack answered 404/) });
		expect(got).toHaveLength(2 + MAX_ATTEMPTS);
	});

	it('refuses an address that isn’t Slack’s: the test button says so and nothing is posted', async () => {
		await setEnabled('slack', true, 1, s);
		const pageCtx = (settings: Record<string, unknown>): PageContext & { form: FormData } => ({ db: pluginDb(s), url: new URL('http://x/p/slack'), settings, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s), program: 'Northside Media', form: form({}) });
		const test = slack.pages![''].actions!.test;
		expect(await test(pageCtx({ url: '' }))).toMatchObject({ ok: false, message: expect.stringMatching(/Add the Slack webhook address/) });
		expect(await test(pageCtx({ url: 'https://evil.example/services/T/B/x' }))).toMatchObject({ ok: false, message: expect.stringMatching(/isn’t a Slack webhook address/) });
		expect(got).toHaveLength(0);
		expect(await test(pageCtx({ url: HOOK }))).toMatchObject({ ok: true });
		expect(got.map((g) => g.text)).toEqual(['A test message from Northside Media: Slack alerts post to this channel.']);
		// With a wrong address saved, events wait for nothing: none are queued, none posted.
		await settle({ url: 'https://evil.example/services/T/B/x', ...ALL });
		const { m } = await gear();
		await booking(m);
		await runTicks(s);
		expect(got).toHaveLength(1);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_slack_messages WHERE kind <> 'test'`, s))?.n)).toBe(0);
	});

	it('does nothing while uninstalled, and nothing from the gap after installing again', async () => {
		await setEnabled('slack', true, 1, s);
		await settle({ url: HOOK, ...ALL });
		await setEnabled('slack', false, 1, s);
		const { m } = await gear();
		await booking(m);
		await runTicks(s);
		expect(got).toHaveLength(0);
		await setEnabled('slack', true, 1, s);
		await runTicks(s);
		expect(got).toHaveLength(0);
		const id = await booking(m);
		await runTicks(s);
		expect(got.map((g) => g.text)).toEqual([expect.stringContaining(`New booking #${id}:`)]);
	});
});
