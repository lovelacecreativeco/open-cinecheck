// Microsoft Teams alerts: events saved in the audit log become Adaptive Cards posted to a stand-in for a Teams
// workflow address (TEAMS_API_URL): once per event, scans on one booking as one card, a failure retried after its
// backoff, names only when ticked and escaped, nothing to an address that isn't Microsoft's, nothing while uninstalled.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { sql } from 'kysely';
import { all, audit, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { pluginDb, runTicks, saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { addressProblem, BACKOFF_MIN, card, esc, message, teams } from '../../src/plugins/teams/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const HOOK = 'https://prod-12.westus.logic.azure.com:443/workflows/abc123/triggers/manual/paths/invoke?api-version=2016-06-01&sig=SECRETsig';
const HOOK2 = 'https://prod-12.westus.logic.azure.com/workflows/abc123/triggers/manual/paths/invoke?api-version=2016-06-01&sig=SECRETsig';
let s: Store;
let srv: Server;
let answers: number[] = [];
type Card = ReturnType<typeof card>;
const got: Array<{ path: string; body: Card }> = [];
const textOf = (c: Card) => c.attachments[0].content.body[0].text;
const urlOf = (c: Card) => (c.attachments[0].content as { actions?: Array<{ url: string }> }).actions?.[0]?.url;

beforeAll(async () => {
	srv = createServer((req, res) => {
		let b = '';
		req.on('data', (d) => (b += d));
		req.on('end', () => {
			got.push({ path: req.url ?? '', body: JSON.parse(b) });
			res.writeHead(answers.shift() ?? 202);
			res.end('');
		});
	});
	// Node closes an idle kept-alive connection after 5 s; under load fetch can reuse one just as it closes ("fetch failed").
	srv.keepAliveTimeout = 120_000;
	await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
	process.env.TEAMS_API_URL = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
	process.env.ORIGIN = 'https://gear.example.org';
});
afterAll(() => {
	srv.close();
	delete process.env.TEAMS_API_URL;
	delete process.env.ORIGIN;
});

const form = (v: Record<string, string>) => {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, x);
	return f;
};
const ALL = { onBooking: 'yes', onOut: 'yes', onBack: 'yes', onOverdue: 'yes', onPayment: 'yes', onIncident: 'yes' };
const settle = (v: Record<string, string>) => saveSettings('teams', form(v), 1, s);

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-teams'));
	useStore(s);
	setPluginSource(() => [teams]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	got.length = 0;
	answers = [];
});

async function gear() {
	const m = await modelId('Tripod', 'Grip', s);
	await addItems(m, 3, [], null, s);
	const codes = (await all<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${m} ORDER BY id`, s)).map((r) => r.code);
	return { m, codes };
}
async function booking(m: number, qty = 1) {
	const who = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Avery *Bold* [x](y) Example', 'avery@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid;
	const r = await createBooking({ borrowerId: who, pickupAt: new Date(Date.now() - 3_600_000), returnAt: new Date(Date.now() + 24 * 3_600_000), lines: [{ target: { modelId: m }, qty }], staffId: 1 }, s);
	if (!r.ok) throw new Error('no booking');
	return r.id;
}

describe('teams cards', () => {
	const w = { booking: 'Rental', gear: 'gear', origin: 'https://gear.example.org', zone: 'UTC', names: true };
	it('one sentence per event, and an Open it button to the record', () => {
		const c = card(message('out', w, { id: 12, who: 'Ada Park', items: 3 }));
		expect(c.type).toBe('message');
		expect(c.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
		expect(textOf(c)).toBe('Gear went out on rental #12 for Ada Park (3 items).');
		expect(urlOf(c)).toBe('https://gear.example.org/admin/bookings/12');
		// No ORIGIN: no button.
		expect(urlOf(card(message('incident', { ...w, origin: '' }, { id: 3, booking: 12 })))).toBeUndefined();
		// A name can't make bold text or a link.
		expect(esc('*a* [b](c)')).toBe('\\*a\\* \\[b\\](c)');
	});

	it('takes only Microsoft’s webhook addresses', () => {
		for (const ok of [HOOK, HOOK2, 'https://default1234.ab.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/x/triggers/manual/paths/invoke?sig=y', 'https://contoso.webhook.office.com/webhookb2/abc/IncomingWebhook/def/ghi'])
			expect(addressProblem(ok.replace(':443', '')), ok).toBeNull();
		expect(addressProblem('')).toMatch(/Add the Teams webhook address/);
		for (const bad of ['http://prod-1.westus.logic.azure.com/workflows/x', 'https://logic.azure.com.evil.example/workflows/x', 'https://evil.example/webhookb2/x', 'https://u:p@contoso.webhook.office.com/webhookb2/x', 'https://contoso.webhook.office.com:8443/webhookb2/x', 'nope'])
			expect(addressProblem(bad), bad).toMatch(/Teams webhook address|isn’t a web address/);
	});
});

describe('teams plugin', () => {
	it('posts once per event: a booking made, the scans on one booking as one card; ids only by default', async () => {
		await setEnabled('teams', true, 1, s);
		await settle({ url: HOOK2, ...ALL });
		expect(JSON.stringify(await all(sql`SELECT settings FROM plugin_state WHERE id = 'teams'`, s))).not.toContain('SECRETsig');
		const { m, codes } = await gear();
		const id = await booking(m, 2);
		await runTicks(s);
		expect(got).toHaveLength(1);
		expect(got[0].path).toBe('/workflows/abc123/triggers/manual/paths/invoke?api-version=2016-06-01&sig=SECRETsig');
		expect(textOf(got[0].body)).toMatch(new RegExp(`^New booking #${id}: picks up `));
		expect(textOf(got[0].body)).not.toContain('Avery');
		expect(urlOf(got[0].body)).toBe(`https://gear.example.org/admin/bookings/${id}`);
		expect((await scanOut(id, codes[0], 1, new Date(), s)).ok).toBe(true);
		expect((await scanOut(id, codes[1], 1, new Date(), s)).ok).toBe(true);
		await runTicks(s);
		expect(got.slice(1).map((g) => textOf(g.body))).toEqual([`Gear went out on booking #${id} (2 items).`]);
		await runTicks(s);
		expect(got).toHaveLength(2);
	});

	it('names when ticked, escaped; payments and incidents from their audit rows', async () => {
		await setEnabled('teams', true, 1, s);
		await settle({ url: HOOK2, onBooking: 'yes', onPayment: 'yes', onIncident: 'yes', names: 'yes' });
		const { m } = await gear();
		const id = await booking(m);
		await audit('invoice_payment', 'invoice', 4, { amount_cents: 1250, provider: 'stripe' }, null, s);
		await audit('incident_opened', 'incident', 3, { kind: 'damage', booking: id }, 1, s);
		await runTicks(s);
		expect(got.map((g) => textOf(g.body))).toEqual([
			expect.stringMatching(new RegExp(`^New booking #${id} for Avery \\\\\\*Bold\\\\\\* \\\\\\[x\\\\\\]\\(y\\) Example: picks up `)),
			'A payment of $12.50 was received on invoice #4.',
			`Incident #3 was reported on booking #${id}.`
		]);
	});

	it('a failure is retried after its backoff', async () => {
		await setEnabled('teams', true, 1, s);
		await settle({ url: HOOK2, ...ALL });
		const { m } = await gear();
		await booking(m);
		answers = [429];
		const t0 = new Date();
		await runTicks(s, t0);
		let row = await get<{ status: string; attempts: number; last_error: string }>(sql`SELECT status, attempts, last_error FROM p_teams_messages`, s);
		expect(row).toMatchObject({ status: 'pending', attempts: 1, last_error: expect.stringMatching(/Teams answered 429/) });
		await runTicks(s, new Date(t0.getTime() + BACKOFF_MIN[0] * 60_000 + 1000));
		row = await get(sql`SELECT status, attempts, last_error FROM p_teams_messages`, s);
		expect(row).toEqual({ status: 'sent', attempts: 2, last_error: '' });
	});

	it('the test button refuses an address that isn’t Microsoft’s and sends to one that is', async () => {
		await setEnabled('teams', true, 1, s);
		const pageCtx = (settings: Record<string, unknown>): PageContext & { form: FormData } => ({ db: pluginDb(s), url: new URL('http://x/p/teams'), settings, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s), program: 'Northside Media', form: form({}) });
		const test = teams.pages![''].actions!.test;
		expect(await test(pageCtx({ url: '' }))).toMatchObject({ ok: false });
		expect(await test(pageCtx({ url: 'https://evil.example/webhookb2/x' }))).toMatchObject({ ok: false, message: expect.stringMatching(/isn’t a Teams webhook address/) });
		expect(got).toHaveLength(0);
		expect(await test(pageCtx({ url: HOOK2 }))).toMatchObject({ ok: true });
		expect(got.map((g) => textOf(g.body))).toEqual(['A test message from Northside Media: Teams alerts post to this channel.']);
	});

	it('does nothing while uninstalled', async () => {
		await setEnabled('teams', true, 1, s);
		await settle({ url: HOOK2, ...ALL });
		await setEnabled('teams', false, 1, s);
		const { m } = await gear();
		await booking(m);
		await runTicks(s);
		expect(got).toHaveLength(0);
	});
});
