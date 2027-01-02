// The reports against numbers worked out by hand (opencinecheck.com/docs/plugins/dashboards): what a day in the program's own time zone takes in, late
// by the day and not by the hour, credit notes, profit from whatever is installed, who may see what, and narrowing.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { all, openStore, run, type Store } from '../../src/lib/server/db';
import { staffReports } from '../../src/lib/server/figures';
import { setSetting } from '../../src/lib/server/settings';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import type { Plugin, ReportAsk } from '../../src/lib/plugin-api';
import { NO_END } from '../../src/lib/no-end';
import { freshWhere } from '../fresh-db';

const now = new Date('2026-12-26T21:30:00Z'); // Saturday, 1:30 PM in Los Angeles
let s: Store, admin: number, jo: number, nina: number, ada: number, ben: number, cam: number, tri: number, items: number[], pods: number[];
const id = async (q: ReturnType<typeof sql>) => Number((await run(q, s)).lastInsertRowid);
/** A booking whose one item went out and maybe came back. */
async function lent(who: number, item: number, out: string, due: string, back: string | null, made = out) {
	const b = await id(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${who}, ${out}, ${due}, ${back ? 'returned' : 'out'}, ${made})`);
	const l = await id(sql`INSERT INTO booking_lines (booking_id, model_id, qty) SELECT ${b}, model_id, 1 FROM items WHERE id = ${item}`);
	await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at, out_by, in_at, in_how) VALUES (${b}, ${l}, ${item}, ${out}, ${admin}, ${back}, ${back ? 'scan' : null})`, s);
	return b;
}
const invoice = (b: number, who: number, sub: number, tax: number, at: string | null, status = 'open', more = { paid: 0, due: '2026-12-20' }) =>
	id(sql`INSERT INTO p_pricing_invoices (number, booking_id, borrower_id, status, currency, subtotal_cents, tax_cents, total_cents, paid_cents, token, due_on, created_at, issued_at, tax_rate_mp) VALUES (${at ? `INV-${b}-${sub}` : null}, ${b}, ${who}, ${status}, 'USD', ${sub}, ${tax}, ${sub + tax}, ${more.paid}, ${`t${b}-${sub}`}, ${more.due}, ${at ?? now.toISOString()}, ${at}, 10000)`);
const reports = async (who = admin) => (await staffReports(who, s, now))!;
const dec: ReportAsk = { span: 'this_month' };
const one = async (key: string, ask = dec, who = admin) => { const f = (await (await reports(who)).read([key], ask)).figures[0]; return f && [f.value, f.was]; };
const by = async (key: string, dim: string, ask = dec) => (await (await reports()).part(key, dim, ask))!.part.rows.map((r) => [r.label, r.value]);

beforeEach(async () => {
	setPluginSource(() => PLUGINS);
	s = await openStore(await freshWhere('reports'));
	await setSetting('time_zone', 'America/Los_Angeles', s);
	const role = await id(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Front desk', ${JSON.stringify(['checkout', 'reports', 'pricing.use'])}, ${now.toISOString()})`);
	const none = await id(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Helper', ${JSON.stringify(['checkout'])}, ${now.toISOString()})`);
	const staff = (name: string, r: number | null) => id(sql`INSERT INTO staff (email, password_hash, name, role, role_id, created_at) VALUES (${`${name}@example.org`}, 'x', ${name}, ${r ? 'staff' : 'admin'}, ${r}, ${'2025-01-01T00:00:00.000Z'})`);
	[admin, jo, nina] = [await staff('Sam', null), await staff('Jo', role), await staff('Nina', none)];
	ada = await id(sql`INSERT INTO borrowers (name, group_name, created_at) VALUES ('Ada Park', 'Video 1', '2025-02-01T00:00:00.000Z')`);
	ben = await id(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ben Ortiz', '2026-12-02T18:00:00.000Z')`);
	[cam, tri] = [await modelId('Camera', 'Cameras', s), await modelId('Tripod', 'Grip', s)];
	await addItems(cam, 2, [], null, s); await addItems(tri, 1, [], null, s);
	await run(sql`UPDATE items SET created_at = '2026-01-01T08:00:00.000Z'`, s);
	const ids = async (m: number) => (await all<{ id: number }>(sql`SELECT id FROM items WHERE model_id = ${m} ORDER BY id`, s)).map((r) => Number(r.id));
	[items, pods] = [await ids(cam), await ids(tri)];
});
afterEach(async () => { await s.close(); });

describe('the program’s own figures', () => {
	it('counts a pickup on the day it was there, and each booking once', async () => {
		// 11 PM on November 30 in Los Angeles is already December in London.
		await lent(ada, items[0], '2026-12-01T07:00:00.000Z', '2026-12-03T01:00:00.000Z', '2026-12-02T20:00:00.000Z');
		await lent(ada, items[0], '2026-12-05T18:00:00.000Z', '2026-12-07T01:00:00.000Z', '2026-12-06T20:00:00.000Z');
		await lent(ben, items[1], '2026-12-08T18:00:00.000Z', '2026-12-09T01:00:00.000Z', null);
		expect([await one('core.picked_up'), await one('core.picked_up', { span: 'last_month' })]).toEqual([[2, 0], [1, 0]]);
		expect(await by('core.picked_up', 'group')).toEqual([['Video 1', 1], ['No group', 1]]);
		expect(await by('core.picked_up', 'weekday')).toEqual([['Tuesday', 1], ['Saturday', 1]]);
		expect(await by('core.picked_up', 'hour')).toEqual([['10 AM', 2]]);
		const r = (await (await reports()).report('core.bookings', { ...dec, every: 'week' }))!;
		expect(r.figures.find((f) => f.key === 'core.picked_up')!.series.reduce((a, b) => a! + b!, 0)).toBe(2);
		expect([await one('core.overdue'), await one('core.active_people'), await one('core.came_back')]).toEqual([[1, null], [2, 0], [50, null]]);
	});
	it('late is a later day than due, never a few hours, and a loan with no end isn’t in it', async () => {
		await lent(ada, items[0], '2026-12-05T18:00:00.000Z', '2026-12-07T18:00:00.000Z', '2026-12-08T06:00:00.000Z'); // 10 PM the same day
		await lent(ada, items[0], '2026-12-10T18:00:00.000Z', '2026-12-12T18:00:00.000Z', '2026-12-14T18:00:00.000Z'); // two days
		await lent(ben, items[1], '2026-12-10T18:00:00.000Z', String(NO_END), '2026-12-15T18:00:00.000Z');
		expect(await one('core.late')).toEqual([50, null]);
		const list = (await (await reports()).report('core.returns', dec))!.lists[0];
		expect(list.rows.map((r) => r.map((c) => c.text))).toEqual([['#2', 'Ada Park', 'Sat, Dec 12', 'Mon, Dec 14', '2']]);
	});
	it('the share of the time out is hours out of hours here, up to now', async () => {
		// Two cameras and a tripod over December 1 to 10: 720 hours, of which one camera was out for 72.
		await lent(ada, items[0], '2026-12-02T08:00:00.000Z', '2026-12-05T08:00:00.000Z', '2026-12-05T08:00:00.000Z');
		const ten: ReportAsk = { from: '2026-12-01', to: '2026-12-10', was: 'none' };
		expect(await one('core.time_out', ten)).toEqual([10, null]);
		expect(await by('core.time_out', 'model', ten)).toEqual([['Camera', 15], ['Tripod', 0]]);
		expect(await by('core.time_out', 'category', ten)).toEqual([['Cameras', 15], ['Grip', 0]]);
	});
	it('counts the days a model had none left, once for each, and not when one was handed straight on', async () => {
		// Both cameras together from the 3rd, 2 PM to the 5th, 10 AM; the only tripod for two hours on the 8th, twice.
		await lent(ada, items[0], '2026-12-02T18:00:00.000Z', '2026-12-05T18:00:00.000Z', '2026-12-05T18:00:00.000Z');
		await lent(ben, items[1], '2026-12-03T22:00:00.000Z', '2026-12-06T18:00:00.000Z', '2026-12-06T18:00:00.000Z');
		await lent(ada, pods[0], '2026-12-08T18:00:00.000Z', '2026-12-08T19:00:00.000Z', '2026-12-08T19:00:00.000Z');
		await lent(ben, pods[0], '2026-12-08T20:00:00.000Z', '2026-12-08T21:00:00.000Z', '2026-12-08T21:00:00.000Z');
		// Back and out again at one moment: the first camera is never missed.
		await lent(ada, items[0], '2026-12-06T18:00:00.000Z', '2026-12-07T18:00:00.000Z', '2026-12-07T18:00:00.000Z');
		expect(await one('core.none_left')).toEqual([4, 0]);
		expect(await by('core.none_left', 'model')).toEqual([['Camera', 3], ['Tripod', 1]]);
		// A tripod that is still out has none left up to today, the 26th.
		await lent(ben, pods[0], '2026-12-24T18:00:00.000Z', '2026-12-30T18:00:00.000Z', null);
		expect(await by('core.none_left', 'model')).toEqual([['Tripod', 4], ['Camera', 3]]);
	});
	it('lists what nobody took out, but not what was out all along or came later', async () => {
		await lent(ada, items[0], '2026-11-20T18:00:00.000Z', '2027-01-07T18:00:00.000Z', null);
		await run(sql`UPDATE items SET created_at = '2026-12-10T08:00:00.000Z' WHERE id = ${pods[0]}`, s);
		expect((await (await reports()).report('core.idle', dec))!.lists[0].count).toBe(0);
		await run(sql`UPDATE items SET created_at = '2026-01-10T08:00:00.000Z' WHERE id = ${pods[0]}`, s);
		expect((await (await reports()).report('core.idle', dec))!.lists[0].rows.map((r) => r.map((c) => c.text))).toEqual([['Tripod', 'Grip', '1', 'Never', 'Not set']]);
	});
	it('narrows every figure on the page, and leaves out one that can’t be told apart that way', async () => {
		await lent(ada, items[0], '2026-12-05T18:00:00.000Z', '2026-12-07T18:00:00.000Z', null);
		await lent(ben, pods[0], '2026-12-06T18:00:00.000Z', '2026-12-07T18:00:00.000Z', null);
		const r = (await (await reports()).report('core.use', { ...dec, only: { category: '1' } }))!;
		expect(r.figures.map((f) => [f.key, f.value === null ? null : Math.round(f.value * 10) / 10])).toEqual([['core.pieces_out', 1], ['core.time_out', expect.any(Number)], ['core.out_now', 1]]);
		expect(r.filters.find((f) => f.by === 'category')).toMatchObject({ chosen: '1', options: [{ label: 'Cameras' }, { label: 'Grip' }] });
		expect((await (await reports()).read(['core.time_out', 'core.pieces_out'], { ...dec, only: { borrower: String(ben) } })).figures.map((f) => f.key)).toEqual(['core.pieces_out']);
		expect(await one('core.picked_up', { ...dec, only: { group: '-' } })).toEqual([1, 0]);
	});
});

describe('money', () => {
	beforeEach(async () => { for (const p of ['pricing', 'supply', 'incidents', 'crm', 'projects']) await setEnabled(p, true, null, s); });
	it('invoiced is before tax, less credit notes, on the day of issue, without drafts and voided ones', async () => {
		const a = await lent(ada, items[0], '2026-12-05T18:00:00.000Z', '2026-12-07T18:00:00.000Z', null), b = await lent(ben, pods[0], '2026-11-05T18:00:00.000Z', '2026-11-07T18:00:00.000Z', '2026-11-07T18:00:00.000Z');
		const first = await invoice(a, ada, 100_000, 10_000, '2026-12-06T18:00:00.000Z', 'open', { paid: 60_000, due: '2026-12-20' });
		await invoice(b, ben, 40_000, 4_000, '2026-11-08T18:00:00.000Z', 'paid', { paid: 44_000, due: '2026-11-20' });
		await invoice(b, ben, 7_000, 700, '2026-12-08T18:00:00.000Z', 'void');
		await invoice(b, ben, 5_000, 500, null, 'draft');
		await run(sql`INSERT INTO p_pricing_credits (number, invoice_id, amount_cents, currency, how, reason, token, at) VALUES ('CN-1', ${first}, 11000, 'USD', 'owed', 'Dirty', 'c1', '2026-12-10T18:00:00.000Z')`, s);
		await run(sql`INSERT INTO p_pricing_payments (invoice_id, provider, provider_ref, amount_cents, currency, at) VALUES (${first}, 'cash', 'p1', 65000, 'USD', '2026-12-09T18:00:00.000Z'), (${first}, 'refund', 'p2', 5000, 'USD', '2026-12-10T18:00:00.000Z')`, s);
		expect(await one('pricing.invoiced')).toEqual([90_000, 40_000]);
		expect(await one('pricing.tax')).toEqual([9_000, 4_000]);
		expect(await one('pricing.average')).toEqual([100_000, 40_000]);
		expect(await one('pricing.collected')).toEqual([60_000, 0]);
		expect([await one('pricing.owed'), await one('pricing.past_due'), await one('pricing.drafts')]).toEqual([[50_000, null], [50_000, null], [5_000, null]]);
		const money = await (await reports()).report('pricing.tax', dec);
		expect(money!.lists[0].rows.map((r) => r.map((c) => c.text))).toEqual([['10%', '1', '$1,000.00', '$100.00'], ['Credit notes', '', '-$100.00', '-$10.00']]);
	});
	it('goes to the company an invoice is made out to, or else the one its customer works for', async () => {
		const co = (n: string) => id(sql`INSERT INTO p_crm_companies (name, created_at, updated_at) VALUES (${n}, ${now.toISOString()}, ${now.toISOString()})`), [north, south] = [await co('North'), await co('South')];
		await run(sql`INSERT INTO p_crm_contacts (name, company_id, borrower_id, created_at, updated_at) VALUES ('Ada', ${north}, ${ada}, 'x', 'x')`, s);
		const b = await lent(ada, items[0], '2026-12-05T18:00:00.000Z', '2026-12-07T18:00:00.000Z', null);
		await invoice(b, ada, 1000, 0, '2026-12-06T18:00:00.000Z');
		const other = await invoice(b, ada, 3000, 0, '2026-12-06T18:00:00.000Z');
		await run(sql`INSERT INTO p_crm_bills (invoice_id, company_id, name, set_at) VALUES (${other}, ${south}, 'South', 'x')`, s);
		expect(await by('pricing.invoiced', 'company')).toEqual([['South', 3000], ['North', 1000]]);
		expect((await (await reports()).report('pricing.sales', dec))!.parts.map((p) => p.title)).toContain('Invoiced by company');
	});
	it('profit is every installed income less every installed cost, and isn’t shown to somebody who can’t see a part of it', async () => {
		const b = await lent(ada, items[0], '2026-12-05T18:00:00.000Z', '2026-12-07T18:00:00.000Z', null);
		await invoice(b, ada, 100_000, 0, '2026-12-06T18:00:00.000Z');
		// Nothing written down that the work cost: a margin of 100% would be a guess.
		expect([await one('core.profit'), await one('core.margin')]).toEqual([[100_000, 0], [null, null]]);
		await run(sql`INSERT INTO p_supply_suppliers (name, created_at, updated_at) VALUES ('Lens House', 'x', 'x')`, s);
		await run(sql`INSERT INTO p_supply_subrentals (supplier_id, model_id, qty, start_at, end_at, cost_cents, booking_id, created_at) VALUES (1, ${cam}, 1, '2026-12-05T18:00:00.000Z', '2026-12-07T18:00:00.000Z', 25000, ${b}, 'x')`, s);
		const project = await id(sql`INSERT INTO p_projects_projects (name, type, status, borrower_id, created_at) VALUES ('Feature', 'Film', 'New', ${ada}, '2026-12-01T18:00:00.000Z')`);
		await run(sql`INSERT INTO p_projects_jobs (project_id, booking_id, name, created_at) VALUES (${project}, ${b}, 'Day 1', 'x')`, s);
		await run(sql`INSERT INTO p_projects_costs (project_id, label, cents, created_at) VALUES (${project}, 'Fuel', 5000, '2026-12-06T18:00:00.000Z')`, s);
		expect([await one('core.profit'), await one('core.costs'), await one('core.margin')]).toEqual([[70_000, 0], [30_000, 0], [70, null]]);
		expect(await by('core.profit', 'project')).toEqual([['Feature', 70_000]]);
		expect(await by('core.margin', 'borrower')).toEqual([['Ada Park', 70]]);
		// Jo may see Pricing but none of the plugins that hold the costs: a profit without them would be a wrong number.
		expect(await one('pricing.invoiced', dec, jo)).toEqual([100_000, 0]);
		expect([await one('core.profit', dec, jo), await one('core.margin', dec, jo), await one('supply.subrental_cost', dec, jo)]).toEqual([undefined, undefined, undefined]);
		expect((await reports(jo)).sections().map((x) => x.key)).not.toContain('profit');
		// A plugin that is off takes its costs with it.
		await setEnabled('projects', false, null, s);
		expect(await one('core.profit')).toEqual([75_000, 0]);
		await setEnabled('pricing', false, null, s);
		expect(await one('core.profit')).toBe(undefined);
	});
});

describe('who may see what, and a plugin of one’s own', () => {
	it('nobody without the right to see reports, and no names without the right to see them', async () => {
		await lent(ada, items[0], '2026-12-05T18:00:00.000Z', '2026-12-07T18:00:00.000Z', null);
		expect(await staffReports(nina, s, now)).toBe(null);
		expect(await staffReports(9999, s, now)).toBe(null);
		const r = await reports(jo);
		expect(await r.part('core.picked_up', 'borrower', dec)).toBe(null);
		expect((await r.part('core.picked_up', 'weekday', dec))!.part.rows).toHaveLength(1);
		expect((await r.report('core.quiet', dec))!.lists).toEqual([]);
		expect(await r.part('core.pieces_out', 'staff', dec)).toBe(null);
	});
	it('takes a plugin’s figures, counts its costs in, and drops keys that aren’t names', async () => {
		const own: Plugin = { id: 'coffee', name: 'Coffee', description: 'x', version: 1, category: 'Other', bestFor: 'x', icon: 'food', adds: [], migrations: [], pages: {},
			figures: [
				{ key: 'cups', section: 'people', label: 'Cups', about: 'Cups.', by: ['borrower'], load: async () => [{ at: '2026-12-03', value: 3, in: { borrower: ada } }, { at: '2026-12-04', value: 1, in: { borrower: ben } }] },
				{ key: 'paid', section: 'sales', label: 'Paid', about: 'Paid.', unit: 'money', counts: 'income', load: async () => [{ at: '2026-12-03', value: 900 }] },
				{ key: 'beans', section: 'purchases', label: 'Beans', about: 'Beans.', unit: 'money', counts: 'cost', load: async () => [{ at: '2026-12-03', value: 200 }] },
				{ key: 'Bad Key', section: 'people', label: 'x', about: 'x', load: async () => [] }
			],
			reports: [{ key: 'coffee', section: 'people', title: 'Coffee', about: 'x', figures: ['cups', 'gone.away'], parts: [{ title: 'By {group}', figure: 'cups', by: 'group' }, { title: 'By nothing', figure: 'cups', by: 'moon' }] }]
		} as unknown as Plugin;
		setPluginSource(() => [own]);
		await setEnabled('coffee', true, null, s);
		const r = (await (await reports()).report('coffee.coffee', { ...dec, every: 'day' }))!;
		expect(r.figures.map((f) => [f.key, f.value])).toEqual([['coffee.cups', 4]]);
		expect(r.figures[0].series.slice(0, 5)).toEqual([0, 0, 3, 1, 0]);
		expect(r.parts.map((p) => [p.title, p.rows.map((x) => [x.label, x.value, x.share])])).toEqual([['By group', [['Video 1', 3, 0.75], ['No group', 1, 0.25]]]]);
		expect(await one('core.profit')).toEqual([700, 700]);
		expect((await reports()).figures().map((f) => f.key).filter((k) => k.startsWith('coffee'))).toEqual(['coffee.cups', 'coffee.paid', 'coffee.beans']);
	});
	it('every report of every plugin answers on an empty program', async () => {
		for (const p of PLUGINS) if (p.reports || p.figures) await setEnabled(p.id, true, null, s);
		const r = await reports(), keys = r.sections().flatMap((x) => x.reports.map((y) => y.key)), figures = new Set(r.figures().map((f) => f.key));
		expect(keys.length).toBeGreaterThan(25);
		for (const k of keys) { const d = (await r.report(k, { span: '90' }))!; expect(d.figures.length, k).toBeGreaterThan(0); expect(d.title && d.about, k).toBeTruthy(); }
		// Every figure a report or part names is there, by that name, and can be told apart as it says.
		for (const p of [{ id: 'core', reports: [] }, ...PLUGINS]) for (const x of p.reports ?? []) for (const q of x.parts ?? []) { const f = q.figure.includes('.') ? q.figure : `${p.id}.${q.figure}`; expect(figures.has(f), `${p.id} ${f}`).toBe(true); expect(await r.part(f, q.by, { span: '7' }), `${f} by ${q.by}`).not.toBe(null); }
	});
});
