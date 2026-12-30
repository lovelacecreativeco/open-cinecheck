// Inventory audits: gear that is out isn't missing, a finished audit never changes, one place at a time, and only a
// second look that still finds nothing offers to call gear lost.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { addLocation } from '../../src/lib/server/locations';
import { coreFor } from '../../src/lib/server/plugin-core';
import { catchUpMigrations, hookContext, pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { nextAfter, plans } from '../../src/plugins/audits/regular';
import { audits } from '../../src/plugins/audits/index';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store, ids: number[], cage: number, booking: number;
const now = new Date(), h = (n: number) => new Date(now.getTime() + n * 3600_000);
const ctx = (q = '', more = {}) => ({ db: pluginDb(s), url: new URL('http://x/' + q), settings: {}, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...more }) as unknown as PageContext & { core: ReturnType<typeof coreFor> };
const form = (o: Record<string, string | number>) => Object.entries(o).reduce((f, [k, v]) => (f.set(k, String(v)), f), new FormData());
const act = (page: string, name: string, o: Record<string, string | number>, more = {}) => audits.pages![page].actions![name]({ ...ctx('', more), form: form(o) });
const code = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
const start = async (scope = 'all:0', location = '') => Number(String(((await act('', 'start', { scope, location })) as { redirect: string }).redirect).split('=')[1]);
/** What a page shows: its counts, in order. */
const counts = async (id: number) => ((await audits.pages!.run.load!(ctx(`?id=${id}`))) as { blocks: Array<{ type: string; items: Array<{ label: string; value: number }> }> }).blocks.find((b) => b.type === 'stats')!.items.map((i) => `${i.label} ${i.value}`);
const csv = async (id: number) => String((await audits.files!['audit.csv'].make(ctx(`?id=${id}`))).body);

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-audits'));
	useStore(s);
	setPluginSource(() => [audits]);
	expect(await setEnabled('audits', true, null, s)).toBe(true);
	ids = await addItems(await modelId('Lens', 'Lenses', s), 5, [], null, s);
	const c = await addLocation('Cage', null, s);
	if (!c.ok) throw new Error(c.message);
	cage = c.id;
	await run(sql`UPDATE items SET location_id = ${cage} WHERE id IN (${sql.join(ids.slice(0, 3))})`, s);
	const who = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${now.toISOString()})`, s)).lastInsertRowid);
	const b = await createBooking({ borrowerId: who, pickupAt: now, returnAt: h(6), staffId: null, lines: [{ target: { modelId: (await get<{ m: number }>(sql`SELECT model_id AS m FROM items WHERE id = ${ids[0]}`, s))!.m }, qty: 1 }] }, s);
	if (!b.ok) throw new Error('no');
	booking = b.id;
	expect((await scanOut(booking, await code(ids[0]), null, new Date(), s)).ok).toBe(true);
});

describe('inventory audits', () => {
	it('gear out with somebody is listed as out, not as missing, and a finished audit stays as it was', async () => {
		const a = await start();
		await act('run', 'scan', { id: a, code: await code(ids[1]) });
		expect(await counts(a)).toEqual(['Found 1', 'Not scanned yet 3', 'Out with somebody 1', 'Turned up, not part of it 0']);
		expect((await act('run', 'close', { id: a })).message).toBe('Closed. What wasn’t scanned is listed as missing, except the 1 out with somebody.');
		const before = await csv(a), said = await counts(a);
		expect(before).toContain(`Out,Lens,${await code(ids[0])},,Cage,#${booking}`);
		// Everything that used to change it: it comes back, one is retired, one is added, one is renamed.
		expect((await scanIn(await code(ids[0]), null, { now: new Date() }, s)).ok).toBe(true);
		await run(sql`UPDATE items SET status = 'retired' WHERE id = ${ids[2]}`, s);
		await addItems(await modelId('Lens', 'Lenses', s), 2, [], null, s);
		await run(sql`UPDATE models SET name = 'Prime'`, s);
		expect(await csv(a)).toBe(before);
		expect(await counts(a)).toEqual(said);
		expect((await act('run', 'close', { id: a })).ok).toBe(false);
		expect((await act('run', 'scan', { id: a, code: await code(ids[3]) })).ok).toBe(false);
	});

	it('something on the shelf that was never checked in is said', async () => {
		const a = await start();
		expect((await act('run', 'scan', { id: a, code: await code(ids[0]) })).message).toMatch(new RegExp(`^Found: Lens .* still checked out on #${booking}: check it in\\.$`));
		expect(await counts(a)).toEqual(['Found 1', 'Not scanned yet 4', 'Out with somebody 0', 'Turned up, not part of it 0']);
	});

	it('one place at a time: only what lives there is expected, and a stranger says where it lives', async () => {
		const a = await start('all:0', String(cage));
		expect(await counts(a)).toEqual(['Found 0', 'Not scanned yet 2', 'Out with somebody 1', 'Turned up, not part of it 0']);
		expect((await act('run', 'scan', { id: a, code: await code(ids[4]) })).message).toContain('isn’t part of this audit');
		const b = await start('all:0');
		expect(await counts(b)).toContain('Not scanned yet 4');
		expect((await act('', 'start', { scope: 'all:0', location: 999 })).ok).toBe(false);
	});

	it('lost only after a second look for just the missing ones, and only for those still missing', async () => {
		const a = await start();
		await act('run', 'scan', { id: a, code: await code(ids[1]) });
		expect((await act('run', 'again', { id: a })).ok).toBe(false); // still open
		await act('run', 'close', { id: a });
		expect((await act('run', 'lost', { id: a, sure: 'yes' })).message).toBe('Look for them a second time first.');
		const b = Number(String(((await act('run', 'again', { id: a })) as { redirect: string }).redirect).split('=')[1]);
		expect((await act('run', 'again', { id: a })) as unknown).toEqual({ redirect: `/p/audits/run?id=${b}` }); // one second look
		expect(await counts(b)).toEqual(['Found 0', 'Not scanned yet 3', 'Out with somebody 0', 'Turned up, not part of it 0']);
		await act('run', 'scan', { id: b, code: await code(ids[2]) });
		await act('run', 'close', { id: b });
		expect((await act('run', 'lost', { id: b })).ok).toBe(false); // not ticked
		expect((await act('run', 'lost', { id: b, sure: 'yes' }, { staffRole: 'staff', can: () => false })).ok).toBe(false);
		expect((await act('run', 'lost', { id: b, sure: 'yes' })).message).toBe('2 marked lost.');
		expect((await all<{ id: number }>(sql`SELECT id FROM items WHERE status = 'lost' ORDER BY id`, s)).map((r) => Number(r.id))).toEqual([ids[3], ids[4]]);
		expect(await counts(b)).toContain('Missing 2'); // its list still says so
		expect((await act('run', 'lost', { id: b, sure: 'yes' })).message).toBe('0 marked lost.');
	});
});

describe('counted regularly', () => {
	const day = (n: number) => h(n * 24).toISOString().slice(0, 10);
	it('works out each next day: weeks, months that are shorter, a plan nobody touched for years', () => {
		expect(nextAfter('2027-01-05', 'week', '2027-01-05')).toBe('2027-01-12');
		expect(nextAfter('2027-01-05', 'two_weeks', '2027-01-20')).toBe('2027-02-02');
		expect(nextAfter('2027-01-05', 'month', '2026-12-01')).toBe('2027-01-05');
		// The 31st: the last day of February, and the 31st again in March.
		expect(nextAfter('2027-01-31', 'month', '2027-01-31')).toBe('2027-02-28');
		expect(nextAfter('2027-01-31', 'month', '2027-02-28')).toBe('2027-03-31');
		expect(nextAfter('2028-02-29', 'year', '2028-02-29')).toBe('2029-02-28');
		expect(nextAfter('2020-03-01', 'half', '2031-10-02')).toBe('2032-03-01');
		// Always ahead, never skipping one: held against counting up day by day.
		for (const every of ['week', 'month', 'quarter', 'year'] as const) {
			let at = '2027-08-31';
			for (let i = 0; i < 30; i++) {
				const next = nextAfter('2027-08-31', every, at);
				expect(next > at).toBe(true);
				expect(nextAfter('2027-08-31', every, new Date(Date.parse(next) - 86_400_000).toISOString().slice(0, 10))).toBe(next);
				at = next;
			}
		}
	});

	it('is due on its day, is one audit however often it is started, and closing it sets the next day', async () => {
		const early = new Date(`${day(0)}T09:00:00Z`), tick = async (at: Date) => audits.hooks!.tick!({ ...(await hookContext(s, {}, null)), now: at, zone: 'UTC' });
		expect(await act('regular', 'plan', { scope: 'all:0', location: String(cage), every: 'week', first: day(-1) })).toMatchObject({ ok: false, errors: { first: expect.any(String) } });
		expect(await act('regular', 'plan', { scope: 'all:0', location: String(cage), every: 'soon', first: day(0) })).toMatchObject({ ok: false, errors: { every: expect.any(String) } });
		expect(await act('regular', 'plan', { scope: 'all:0', location: String(cage), every: 'week', first: day(0) })).toMatchObject({ ok: true });
		expect(await act('regular', 'plan', { scope: 'all:0', every: 'year', first: day(9) })).toMatchObject({ ok: true });
		const waiting = async () => (await audits.hooks!.waiting!(ctx() as never) as { count: number } | null)?.count ?? 0;
		expect(await waiting()).toBe(1);
		await tick(new Date(`${day(0)}T03:00:00Z`)); // the middle of the night
		const said = () => all(sql`SELECT id FROM audit_log WHERE action = 'due_audits_due'`, s);
		expect(await said()).toHaveLength(0);
		await tick(early);
		await tick(new Date(early.getTime() + 60_000));
		expect(await said()).toHaveLength(1);
		const [plan] = await plans(pluginDb(s)), a = await act('', 'startPlan', { id: plan.id }), again = await act('regular', 'startPlan', { id: plan.id });
		expect(again).toEqual(a);
		expect(await waiting()).toBe(0);
		const run = Number(String((a as { redirect: string }).redirect).split('=')[1]);
		expect(await act('run', 'close', { id: run })).toMatchObject({ ok: true });
		expect((await plans(pluginDb(s))).find((p) => p.id === plan.id)).toMatchObject({ next_on: day(7), open_id: null });
		expect(await act('regular', 'stopPlan', { id: plan.id })).toMatchObject({ ok: true });
		expect(await act('regular', 'stopPlan', { id: plan.id })).toMatchObject({ ok: false });
		expect(await act('', 'startPlan', { id: plan.id })).toMatchObject({ ok: false });
		// What was counted stays.
		expect(await counts(run)).toBeTruthy();
	});

	it('keeps what older audits found when their lines get numbers', async () => {
		const s2 = await openStore(await freshWhere('audits-old')), old = { ...audits, migrations: audits.migrations.slice(0, 3) };
		setPluginSource(() => [old]);
		await setEnabled('audits', true, null, s2);
		await run(sql`INSERT INTO p_audits_runs (id, scope, scope_name, status, created_at, closed_at) VALUES (7, 'all', 'Everything', 'closed', '2026-01-01', '2026-01-02')`, s2);
		await run(sql`INSERT INTO p_audits_results (audit_id, code, model, state) VALUES (7, 'AB1', 'Lens', 'missing'), (7, 'AB2', 'Lens', 'found')`, s2);
		setPluginSource(() => [audits]);
		await catchUpMigrations(s2);
		expect(await all(sql`SELECT id, audit_id, code, state FROM p_audits_results ORDER BY id`, s2)).toEqual([{ id: 1, audit_id: 7, code: 'AB1', state: 'missing' }, { id: 2, audit_id: 7, code: 'AB2', state: 'found' }]);
	});
});
