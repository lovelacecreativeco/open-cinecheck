// Projects: the rules (statuses, windows, drivers, quantities, results) and the plugin against a database: two jobs,
// services on Pricing's invoice, a delivery inside its booking, another plugin's cost counted, and Close and lock
// refusing a job's gear and return time until an administrator reopens it.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { changeReturn, setLine } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource, settingsFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { pricing, createInvoice } from '../../src/plugins/pricing/index';
import { addDelivery, addServiceLine, attachJob, closeProject, createProject, liveResults, makeJob, projects, reopenProject } from '../../src/plugins/projects/index';
import { asCharge, deliveryProblem, driverClash, lifecycle, parseCents, parseList, parseQty, results, statusMoveProblem, DEFAULT_STATUSES } from '../../src/plugins/projects/rules';
import type { Plugin, SumStage } from '../../src/lib/plugin-api';
import { addUp } from '../../src/lib/job-result';
import { DEFAULT_TERMS } from '../../src/lib/terms';
import { freshWhere } from '../fresh-db';
import { pdfText } from '../helpers/pdf-text';

const H = 3600_000;
const row = (label: string, cents: number, stage: SumStage = 'planned', missing = false) => ({ plugin: 'x', from: 'X', label, cents, stage, missing });

describe('project rules', () => {
	it('reads a status list, and moves only along it, never into the closed status, never while locked', () => {
		expect(parseList('Enquiry\n enquiry \n\nOn  hire\nClosed', [])).toEqual(['Enquiry', 'On hire', 'Closed']);
		expect(parseList('Only one', DEFAULT_STATUSES)).toEqual(DEFAULT_STATUSES);
		const l = lifecycle(DEFAULT_STATUSES);
		expect(l.closed).toBe('closed');
		expect(statusMoveProblem('enquiry', 'confirmed', DEFAULT_STATUSES, false)).toBeNull();
		expect(statusMoveProblem('enquiry', 'closed', DEFAULT_STATUSES, false)).toMatch(/Close and lock/);
		expect(statusMoveProblem('enquiry', 'nope', DEFAULT_STATUSES, false)).toMatch(/from the list/);
		expect(statusMoveProblem('closed', 'confirmed', DEFAULT_STATUSES, true)).toMatch(/administrator reopens/);
	});

	it('takes money and quantities as typed, and refuses the rest', () => {
		expect(['350', '350.5', '$1,250.00', '0', 'abc', '-5', '1.234', ''].map(parseCents)).toEqual([35000, 35050, 125000, 0, null, null, null, null]);
		expect(parseQty('2', 'day')).toBe(200);
		expect(parseQty('1.5', 'hour')).toBe(150);
		expect(parseQty('1.5', 'each')).toBeNull();
		expect(parseQty('0', 'day')).toBeNull();
		expect(parseQty('1000', 'each')).toBeNull();
		// A part quantity becomes one line of the right cents, so Pricing's whole quantities add up the same.
		expect(asCharge({ name: 'Technician', unit: 'hour', qty: 150, rateCents: 4000 }, 'USD')).toEqual({ label: 'Technician: 1.5 hours at $40.00', qty: 1, unitCents: 6000 });
		expect(asCharge({ name: 'Delivery', unit: 'each', qty: 200, rateCents: 7500 }, 'USD')).toEqual({ label: 'Delivery', qty: 2, unitCents: 7500 });
	});

	it('keeps a delivery window inside its booking, and a driver in one place at a time', () => {
		const pickupAt = new Date('2026-12-10T15:00:00Z'), returnAt = new Date('2026-12-12T15:00:00Z');
		const at = (a: string, b: string) => ({ start: new Date(a), end: new Date(b), pickupAt, returnAt, bookingStatus: 'reserved' });
		expect(deliveryProblem(at('2026-12-10T15:00:00Z', '2026-12-10T17:00:00Z'))).toBeNull();
		expect(deliveryProblem(at('2026-12-10T13:00:00Z', '2026-12-10T16:00:00Z'))?.message).toMatch(/inside the booking’s times/);
		expect(deliveryProblem(at('2026-12-12T14:00:00Z', '2026-12-12T16:00:00Z'))?.message).toMatch(/inside the booking’s times/);
		expect(deliveryProblem(at('2026-12-11T15:00:00Z', '2026-12-11T14:00:00Z'))?.field).toBe('end');
		expect(deliveryProblem({ ...at('2026-12-11T10:00:00Z', '2026-12-11T11:00:00Z'), bookingStatus: 'returned' })).not.toBeNull();
		const busy = [{ start: new Date('2026-12-11T10:00:00Z'), end: new Date('2026-12-11T12:00:00Z'), id: 1 }];
		expect(driverClash({ start: new Date('2026-12-11T11:00:00Z'), end: new Date('2026-12-11T13:00:00Z') }, busy)?.id).toBe(1);
		expect(driverClash({ start: new Date('2026-12-11T12:00:00Z'), end: new Date('2026-12-11T13:00:00Z') }, busy)).toBeNull();
	});

	it('adds results up: invoiced or estimated per job, project services, every cost once', () => {
		const r = results({
			currency: 'USD',
			jobs: [
				{ name: 'Prep', result: addUp(1, 'returned', [row('Invoice', 50000, 'final')], [row('Delivery', 4000, 'final')]) },
				{ name: 'Shoot', result: addUp(2, 'reserved', [row('Estimate', 50000)], [row('Tech', 12000), row('Subrental', 10000), row('No cost for Lens', 0, 'planned', true)]) },
				{ name: 'Gone', result: addUp(3, 'cancelled', [], []) }
			],
			services: [{ name: 'Setup', qty: 100, rateCents: 20000, costCents: 5000 }],
			costs: [{ label: 'Parking', cents: 1500 }]
		});
		expect(r.incomeCents).toBe(50000 + 50000 + 20000);
		expect(r.costCents).toBe(12000 + 5000 + 4000 + 1500 + 10000);
		expect(r.marginCents).toBe(120000 - 32500);
		// One of its costs isn’t known: no percentage until it is.
		expect([r.marginPct, r.missing]).toEqual([null, ['Shoot: No cost for Lens']]);
		expect(r.missing).toEqual(['Shoot: No cost for Lens']);
		expect(r.estimated).toBe(true);
		expect(results({ currency: 'USD', jobs: [], services: [], costs: [] }).marginPct).toBeNull();
	});
});

let s: Store;
// Stands in for the subrentals plugin: a cost on any booking asked about.
const sub: Plugin = {
	id: 'subrent', name: 'Sub', description: 'x', version: 1, migrations: [],
	hooks: { bookingCosts: (_c, e) => e.bookingIds.map((b) => ({ bookingId: b, label: 'Subrented lens', cents: 2500 })) }
};

beforeEach(async () => {
	s = await openStore(await freshWhere('proj'));
	setPluginSource(() => [pricing, projects, sub]);
	for (const id of ['pricing', 'projects', 'subrent']) await setEnabled(id, true, null, s);
});

async function ctxOf(staffRole: 'admin' | 'staff' = 'staff') {
	return { db: pluginDb(s), core: coreFor(1, s), settings: await settingsFor('projects', s), now: new Date(), zone: 'UTC', staffId: 1, staffRole };
}

describe('projects in the database', () => {
	it('two jobs, a service on the invoice, a delivery, results, then Close and lock refuses changes until reopened', async () => {
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Dee Driver', 'dee@example.org', 'x', 'staff', ${new Date().toISOString()})`, s);
		const driver = (await get<{ id: number }>(sql`SELECT id FROM staff WHERE email = 'dee@example.org'`, s))!.id;
		const m = await modelId('Cine Camera', 'Cameras', s);
		await addItems(m, 3, [], null, s);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'pricing', 'day_rate', 'model', id, created_at, '10000' FROM models WHERE id = ${m}`, s);
		const ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${new Date().toISOString()})`, s)).lastInsertRowid);
		const ctx = await ctxOf();
		const p = await createProject(ctx, { name: 'Harbor Lights', type: 'Feature film', borrowerId: ada, companyId: null, location: 'Pier 9', notes: '' });
		expect(p.ok).toBe(true);
		if (!p.ok) return;
		expect((await createProject(ctx, { name: 'X', type: 'Not a type', borrowerId: null, companyId: null, location: '', notes: '' })).ok).toBe(false);

		const t0 = Date.now() + 48 * H;
		const prep = await makeJob(ctx, p.id, { name: 'Prep', borrowerId: ada, pickupAt: new Date(t0), returnAt: new Date(t0 + 24 * H), lines: [{ modelId: m, qty: 1 }] });
		const shoot = await makeJob(ctx, p.id, { name: 'Shoot', borrowerId: ada, pickupAt: new Date(t0 + 48 * H), returnAt: new Date(t0 + 72 * H), lines: [{ modelId: m, qty: 2 }] });
		if (!prep.ok || !shoot.ok) throw new Error('jobs not made');
		// One project per booking.
		const other = await createProject(ctx, { name: 'Other', type: 'Event', borrowerId: null, companyId: null, location: '', notes: '' });
		if (!other.ok) throw new Error('no project');
		expect((await attachJob(ctx, other.id, shoot.bookingId, 'Shoot')).ok).toBe(false);

		// A service on the shoot job: on the core's extra charges, so on Pricing's invoice.
		await pluginDb(s).run(`INSERT INTO p_projects_services (name, unit, rate_cents, cost_cents, active, created_at) VALUES ('Technician day', 'day', 35000, 20000, 1, ?)`, new Date().toISOString());
		const svc = (await get<{ id: number }>(sql`SELECT id FROM p_projects_services`, s))!.id;
		expect((await addServiceLine(ctx, p.id, { serviceId: svc, bookingId: shoot.bookingId, qty: '2' })).ok).toBe(true);
		expect((await addServiceLine(ctx, p.id, { serviceId: svc, bookingId: shoot.bookingId, qty: 'two' })).ok).toBe(false);
		expect(await coreFor(null, s).extraCharges(shoot.bookingId)).toEqual([{ label: 'Technician day', qty: 2, unitCents: 35000, plugin: 'projects' }]);

		// A delivery inside the shoot's times with a driver; one outside is refused; the same driver at once is refused.
		const sh = (await get<{ pickup_at: string; return_at: string }>(sql`SELECT pickup_at, return_at FROM bookings WHERE id = ${shoot.bookingId}`, s))!;
		const start = new Date(sh.pickup_at);
		const outside = await addDelivery(ctx, {
			bookingId: shoot.bookingId, kind: 'delivery', address: '1 Pier Rd', start: new Date(start.getTime() - H),
			end: new Date(start.getTime() + H), driverId: driver, costCents: 4000
		});
		expect(outside).toMatchObject({ ok: false, field: 'start' });
		expect((await addDelivery(ctx, {
			bookingId: shoot.bookingId, kind: 'delivery', address: '1 Pier Rd', start, end: new Date(start.getTime() + 2 * H), driverId: driver,
			costCents: 4000
		})).ok).toBe(true);
		// The day's run sheet, a PDF to take along: everybody's, or one driver's.
		const sheet = async (q: string) => {
			const f = await projects.files!['runs.pdf'].make({ ...ctx, terms: DEFAULT_TERMS, url: new URL(`http://x/p/projects/runs.pdf?day=${start.toISOString().slice(0, 10)}${q}`) } as never);
			return { type: f.type, words: (await pdfText(f.body as Uint8Array)).flat().join(' ').replace(/\s+/g, ' ') };
		};
		const all1 = await sheet(''), hers = await sheet(`&driver=${driver}`);
		expect(all1.type).toBe('application/pdf');
		for (const w of ['Run sheet', 'Ada Park', '1 Pier Rd', 'Harbor Lights', 'Dee Driver']) for (const x of [all1, hers]) expect(x.words, w).toContain(w);
		expect((await sheet(`&driver=${driver + 1}`)).words).toContain('Nothing to deliver or collect this day.');
		const clash = await addDelivery(ctx, {
			bookingId: shoot.bookingId, kind: 'collection', address: '1 Pier Rd', start: new Date(start.getTime() + H),
			end: new Date(start.getTime() + 3 * H), driverId: driver, costCents: 0
		});
		expect(clash).toMatchObject({ ok: false, field: 'driver' });

		// The prep job invoiced through Pricing; the shoot estimated (rental + the service).
		const inv = await createInvoice({ db: pluginDb(s), core: coreFor(1, s), settings: await settingsFor('pricing', s), now: new Date(), zone: 'UTC', staffId: 1 }, shoot.bookingId);
		expect(inv.ok).toBe(true);
		if (!inv.ok) return;
		const lines = await all<{ kind: string; label: string; amount_cents: number }>(sql`SELECT kind, label, amount_cents FROM p_pricing_lines WHERE invoice_id = ${inv.id} ORDER BY sort`, s);
		expect(lines.find((l) => l.kind === 'service')).toMatchObject({ label: 'Technician day', amount_cents: 70000 });
		const r = await liveResults(ctx, p.id);
		// Prep: 1 camera × 1 day × $100 = $100. Shoot: not issued yet, so estimated: 2 × 1 day × $100 + 2 × $350.
		expect(r.income.map((x) => x.cents)).toEqual([10000, 20000 + 70000]);
		expect(r.costCents).toBe(40000 + 4000 + 2500 * 2);

		// Close and lock: the shoot's gear and return time are refused in words; the project's own writes too.
		const admin = await ctxOf('admin');
		expect((await closeProject(ctx, p.id)).ok).toBe(true);
		const frozen = JSON.parse((await get<{ frozen: string }>(sql`SELECT frozen FROM p_projects_projects WHERE id = ${p.id}`, s))!.frozen);
		expect(frozen.incomeCents).toBe(r.incomeCents);
		const more = await setLine(shoot.bookingId, { modelId: m }, 3, 1, s);
		expect(more).toMatchObject({ ok: false });
		expect(!more.ok && more.message).toMatch(/closed and locked/);
		const later = await changeReturn(shoot.bookingId, new Date(t0 + 80 * H), 1, new Date(), s);
		expect(later.ok).toBe(false);
		expect(later.message).toMatch(/return time can’t change/);
		expect((await addServiceLine(ctx, p.id, { serviceId: svc, bookingId: null, qty: '1' })).ok).toBe(false);
		expect((await reopenProject(ctx, p.id)).ok).toBe(false);

		// Reopened by an administrator: the change goes through.
		expect((await reopenProject(admin, p.id)).ok).toBe(true);
		expect((await setLine(shoot.bookingId, { modelId: m }, 3, 1, s)).ok).toBe(true);
		const st = (await get<{ status: string; frozen: string | null }>(sql`SELECT status, frozen FROM p_projects_projects WHERE id = ${p.id}`, s))!;
		expect(st).toEqual({ status: 'enquiry', frozen: null });
		// The audit log has ids and counts only.
		const audit = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action LIKE 'project_%'`, s);
		for (const a of audit) expect(a.data).not.toMatch(/Pier|Ada|Harbor/);
	});
});
