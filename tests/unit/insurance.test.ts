import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, all } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { pluginDb, recordParts, saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { insurance, certProblem, readMoney } from '../../src/plugins/insurance/index';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const today = '2026-12-08';
describe('insurance certificates', () => {
	it('the check: none, expired, too low, fine', () => {
		expect(certProblem(null, today, null)).toMatch(/no certificate/);
		expect(certProblem({ expires_on: '2026-12-07', coverage_cents: 1e8 }, today, null)).toMatch(/expired on 2026-12-07/);
		expect(certProblem({ expires_on: today, coverage_cents: 50_000 }, today, 80_000)).toMatch(/covers \$500\.00, less than the \$800\.00/);
		expect(certProblem({ expires_on: today, coverage_cents: 80_000 }, today, 80_000)).toBeNull();
		expect(certProblem({ expires_on: '2027-01-01', coverage_cents: 1 }, today, null)).toBeNull();
		expect(readMoney('250,000.00')).toBe(25_000_000);
		expect(readMoney('12.5')).toBe(1250);
		expect(readMoney('abc')).toBeNull();
	});
	it('at checkout: refused with none, expired or too little coverage (values from a plugin), fine otherwise', async () => {
		const s = await openStore(await freshWhere('insurance'));
		const valuer: Plugin = { id: 'valuer', name: 'Valuer', description: '', version: 1, migrations: [], hooks: { itemValues: (_c, e) => Object.fromEntries(e.itemIds.map((id) => [id, 60_000])) } };
		setPluginSource(() => [insurance, valuer]);
		await setEnabled('insurance', true, null, s);
		await setEnabled('valuer', true, null, s);
		const f = new FormData(); f.set('require', 'yes'); f.set('remind_days', '30');
		await saveSettings('insurance', f, null, s);
		const m = await modelId('Cam', 'Cameras', s);
		await addItems(m, 2, [], null, s);
		const codes = (await all<{ code: string }>(sql`SELECT code FROM items ORDER BY id`, s)).map((r) => r.code);
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const now = Date.now();
		const b = (await createBooking({ borrowerId: ada, pickupAt: new Date(now - 60_000), returnAt: new Date(now + 86400_000), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s)) as { id: number };
		const out = (c: string) => scanOut(b.id, c, null, new Date(), s);
		expect((await out(codes[0])) ).toMatchObject({ ok: false, message: expect.stringMatching(/Ada Park has no certificate of insurance on file/) });
		const db = pluginDb(s);
		const add = (exp: string, cents: number) => db.run(`INSERT INTO p_insurance_certs (holder, holder_id, insurer, policy, coverage_cents, expires_on, added_at) VALUES ('borrower', ?, 'Acme', 'P1', ?, ?, ?)`, ada, cents, exp, new Date().toISOString());
		await add('2001-01-01', 1e9);
		expect(await out(codes[0])).toMatchObject({ ok: false, message: expect.stringMatching(/expired/) });
		await add('2999-01-01', 100_000); // covers one camera ($600), not two ($1,200)
		expect((await out(codes[0])).ok).toBe(true);
		expect(await out(codes[1])).toMatchObject({ ok: false, message: expect.stringMatching(/covers \$1,000\.00, less than the \$1,200\.00/) });
		// Valuer off: only expiry counts.
		await setEnabled('valuer', false, null, s);
		expect((await out(codes[1])).ok).toBe(true);
		// The core keeps values now (each model's Value), so they are always known; none is set here.
		expect(await coreFor(null, s).itemValues([])).toEqual({ values: {}, known: true });
	});
});

describe('a company’s certificate comes through the CRM only while it is installed', () => {
	async function setup(withCrm: boolean) {
		const { crm } = await import('../../src/plugins/crm/index');
		const s = await openStore(await freshWhere(withCrm ? 'ins-crm' : 'ins-nocrm'));
		setPluginSource(() => [insurance, crm]);
		await setEnabled('insurance', true, null, s);
		if (withCrm) await setEnabled('crm', true, null, s);
		const f = new FormData(); f.set('require', 'yes'); f.set('remind_days', '30');
		await saveSettings('insurance', f, null, s);
		const m = await modelId('Cam', 'Cameras', s);
		await addItems(m, 1, [], null, s);
		const code = (await all<{ code: string }>(sql`SELECT code FROM items ORDER BY id`, s))[0].code;
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${new Date().toISOString()})`, s)).lastInsertRowid as number;
		const now = Date.now();
		const b = (await createBooking({ borrowerId: ada, pickupAt: new Date(now - 60_000), returnAt: new Date(now + 86400_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)) as { id: number };
		const db = pluginDb(s);
		const at = new Date().toISOString();
		// The company's certificate (company 1) is the only one; Ada has none of her own.
		await db.run(`INSERT INTO p_insurance_certs (holder, holder_id, insurer, policy, coverage_cents, expires_on, added_at) VALUES ('company', 1, 'Acme', 'P1', 1000000000, '2999-01-01', ?)`, at);
		if (withCrm) {
			await db.run(`INSERT INTO p_crm_companies (id, name, created_at, updated_at) VALUES (1, 'Harbor Films', ?, ?)`, at, at);
			await db.run(`INSERT INTO p_crm_contacts (name, company_id, borrower_id, created_at, updated_at) VALUES ('Ada Park', 1, ?, ?, ?)`, ada, at, at);
		}
		const notices = () => insurance.hooks!.borrowerNotices!({ db, core: coreFor(null, s), settings: { require: true }, now: new Date(), zone: 'UTC' } as never, { borrowerId: ada });
		const part = async () => JSON.stringify((await recordParts({ id: 1, role: 'admin', perms: [], all: true } as never, { kind: 'borrower', id: ada }, s)).find((x) => x.plugin === 'insurance')!.blocks);
		return { s, b, code, notices, part, ada };
	}
	it('CRM on: the company’s certificate counts; CRM off: it no longer does, at checkout or on the borrower’s page', async () => {
		const { s, b, code, notices, part } = await setup(true);
		// Nothing wrong, so nothing at the top of their page: its own part says what covers them, and through whom.
		expect(await notices()).toEqual([]);
		expect(await part()).toContain('$10,000,000.00');
		expect(await part()).toContain('Through Harbor Films');
		await setEnabled('crm', false, null, s);
		expect(await part()).not.toContain('Harbor Films');
		expect(await notices()).toEqual([expect.objectContaining({ title: 'No certificate of insurance' })]);
		expect(await scanOut(b.id, code, null, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/Ada Park has no certificate of insurance on file/) });
		await setEnabled('crm', true, null, s);
		expect((await scanOut(b.id, code, null, new Date(), s)).ok).toBe(true);
	});
	it('CRM never installed: no error, the checkout is refused in words (on Postgres too when TEST_PG is set)', async () => {
		const { s, b, code, notices } = await setup(false);
		expect(await notices()).toEqual([expect.objectContaining({ title: 'No certificate of insurance' })]);
		expect(await scanOut(b.id, code, null, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/Ada Park has no certificate of insurance on file/) });
		// The transaction wasn't aborted: the same store keeps working.
		expect((await all<{ n: number }>(sql`SELECT count(*) AS n FROM items`, s))[0].n).toBeTruthy();
	});
});

describe('a person’s certificates are on their page', () => {
	it('added and removed there; the page of everybody’s links to it, and takes a company’s only', async () => {
		const { crm } = await import('../../src/plugins/crm/index');
		const s = await openStore(await freshWhere('ins-part')), at = new Date().toISOString(), db = pluginDb(s);
		setPluginSource(() => [insurance, crm]);
		await setEnabled('insurance', true, null, s);
		const ada = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.com', ${at})`, s)).lastInsertRowid as number;
		const ctx = (q = '', can = true) => ({ db, core: coreFor(null, s), settings: {}, staffId: null, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), can: () => can, url: new URL(`http://x/p/insurance${q}`) });
		const part = async () => (await recordParts({ id: 1, role: 'admin', perms: [], all: true } as never, { kind: 'borrower', id: ada }, s)).find((x) => x.plugin === 'insurance')!;
		const load = async (q = '', can = true) => JSON.stringify(await insurance.pages![''].load!(ctx(q, can) as never));
		const press = async (action: string, v: Record<string, string>) => { const form = new FormData(); for (const [k, x] of Object.entries(v)) form.set(k, x); return await insurance.pages![''].actions![action]({ ...ctx(), record: { kind: 'borrower', id: ada }, form } as never); };
		expect((await part()).blocks[0]).toMatchObject({ type: 'table', rows: [] });
		const typed = { holder: `b:${ada}`, insurer: 'Acme', policy: 'P1', coverage: '250,000', expires: '2001-01-01' };
		// What was typed comes back with what was wrong.
		expect(await press('add', typed)).toMatchObject({ ok: false, errors: { expires: expect.any(String) }, values: typed });
		expect(await press('add', { ...typed, expires: '2999-01-01' })).toMatchObject({ ok: true });
		expect((await part()).blocks[0]).toMatchObject({ rows: [{ cells: ['Acme • P1', '$250,000.00', expect.any(String), 'None'], actions: [{ label: 'Remove' }] }] });
		expect(await load(`?borrower=${ada}`)).toBe(JSON.stringify({ redirect: `/borrowers/${ada}#part-insurance-h` }));
		expect(await load()).toContain(`/borrowers/${ada}#part-insurance-h`);
		expect(await load()).not.toContain('"action":"add"');
		// Somebody who may not see people adds everybody's there, as before.
		expect(await load('', false)).toContain(`b:${ada}`);
		await setEnabled('crm', true, null, s);
		await db.run(`INSERT INTO p_crm_companies (id, name, created_at, updated_at) VALUES (1, 'Harbor Films', ?, ?)`, at, at);
		expect(await load()).toContain('"value":"c:1"');
		expect(await press('remove', { id: '1' })).toMatchObject({ ok: true });
		expect((await part()).blocks[0]).toMatchObject({ rows: [] });
	});
});

describe('the core answers itemValues', () => {
	it('an item is worth its own value, else its model’s, with Pricing on or not', async () => {
		const { pricing } = await import('../../src/plugins/pricing/index');
		const s = await openStore(await freshWhere('ins-pricing'));
		setPluginSource(() => [pricing]);
		await setEnabled('pricing', true, null, s);
		const m = await modelId('Lens', 'Lenses', s);
		await addItems(m, 1, [], null, s);
		const id = (await all<{ id: number }>(sql`SELECT id FROM items`, s))[0].id;
		const made = (await all<{ created_at: string }>(sql`SELECT created_at FROM models WHERE id = ${m}`, s))[0].created_at;
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('core', 'value', 'model', ${m}, ${made}, '250000')`, s);
		expect(await coreFor(null, s).itemValues([id])).toEqual({ values: { [id]: 250000 }, known: true });
		// Its own value wins over its model's.
		const itemMade = (await all<{ created_at: string }>(sql`SELECT created_at FROM items WHERE id = ${id}`, s))[0].created_at;
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('core', 'value', 'item', ${id}, ${itemMade}, '199900')`, s);
		expect(await coreFor(null, s).itemValues([id])).toEqual({ values: { [id]: 199900 }, known: true });
	});
});
