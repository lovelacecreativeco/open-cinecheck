// What a booking earns: the sum itself, and the same sum asked of every plugin that knows a part of it. What must hold: no
// figure counts twice, and nothing that isn't known passes for a zero.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, type Store } from '../../src/lib/server/db';
import { bookingResults } from '../../src/lib/server/booking-results';
import { addUp, addUpAll } from '../../src/lib/job-result';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import type { BookingSum, Plugin, SumStage } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const row = (label: string, cents: number, stage: SumStage = 'final', missing = false, permission?: string) =>
	({ plugin: 'x', from: 'X', label, cents, stage, missing, ...(permission ? { permission } : {}) });

describe('adding a booking up', () => {
	it('is income less costs, in cents and percent', () => {
		// A half is rounded away from zero, for a loss too.
		expect(addUp(1, 'returned', [row('Invoice', 40_00)], [row('Van', 1014_50)]).marginPct).toBe(-2436.3);
		expect(addUp(1, 'returned', [row('Invoice', 100_00)], [row('Van', 25_50), row('Lens', 10_00)])).toMatchObject({
			incomeCents: 10000, costCents: 3550, marginCents: 6450, marginPct: 64.5, stage: 'final', missing: []
		});
		// More spent than it brought in is said as it is.
		expect(addUp(1, 'returned', [row('Invoice', 100_00)], [row('Van', 150_00)])).toMatchObject({ marginCents: -5000, marginPct: -50 });
		// A cost nobody has said yet: what is known is shown, and no percentage, which would read 100%.
		expect(addUp(1, 'returned', [row('Invoice', 100_00)], [{ ...row('A day of Lens', 0), missing: true }])).toMatchObject({ marginCents: 10000, marginPct: null, missing: ['A day of Lens'] });
	});
	it('never lets something missing pass for a zero', () => {
		const noPrice = addUp(1, 'out', [row('No day rate for Lens', 0, 'planned', true)], [row('Van', 2000)]);
		expect(noPrice).toMatchObject({ marginCents: null, marginPct: null, stage: 'planned', missing: ['No day rate for Lens'] });
		const noCost = addUp(1, 'returned', [row('Invoice', 10000)], [row('No cost for Camera', 0, 'planned', true)]);
		expect(noCost).toMatchObject({ marginCents: 10000, missing: ['No cost for Camera'] });
		// Over and invoiced, but not everything is known: never final.
		expect(noCost.stage).not.toBe('final');
		// Nobody knows what comes in: not the same as nothing.
		expect(addUp(1, 'out', [], [row('Van', 2000)]).marginCents).toBeNull();
		// Called off with nothing invoiced: nothing comes in, and that is known.
		expect(addUp(1, 'cancelled', [], [])).toMatchObject({ marginCents: 0, marginPct: null, stage: 'final' });
	});
	it('is planned until the price is agreed, and final only when it is over', () => {
		expect(addUp(1, 'reserved', [row('Estimate', 100, 'planned')], []).stage).toBe('planned');
		expect(addUp(1, 'reserved', [row('Quote', 100, 'agreed')], [row('Van', 5, 'planned')]).stage).toBe('agreed');
		expect(addUp(1, 'out', [row('Invoice', 100)], []).stage).toBe('agreed');
		expect(addUp(1, 'returned', [row('Invoice', 100)], [row('Van', 5, 'agreed')]).stage).toBe('agreed');
		expect(addUp(1, 'returned', [row('Invoice', 100)], [row('Van', 5)]).stage).toBe('final');
	});
	it('adds several up, and says when one of them isn’t known', () => {
		const a = addUp(1, 'returned', [row('Invoice', 1000)], [row('Van', 250)]), b = addUp(2, 'out', [], [row('Van', 50)]);
		expect(addUpAll([a, a])).toMatchObject({ incomeCents: 2000, costCents: 500, marginCents: 1500, marginPct: 75, unknown: 0, unfinished: 0 });
		expect(addUpAll([a, b])).toMatchObject({ incomeCents: 1000, costCents: 300, marginCents: null, unknown: 1, unfinished: 1 });
		expect(addUpAll([])).toMatchObject({ marginCents: null });
		// A cost nobody said in one of them: the sum stands, a percentage would read too high.
		const gap = addUp(3, 'returned', [row('Invoice', 1000)], [{ ...row('A day of Lens', 0), missing: true }]);
		expect(addUpAll([a, gap])).toMatchObject({ marginCents: 1750, marginPct: null });
	});
	it('names every right it takes', () => {
		expect(addUp(1, 'out', [row('Invoice', 1)], [row('Gear', 1, 'final', false, 'profit.use'), row('More gear', 1, 'final', false, 'profit.use')]).permissions).toEqual(['profit.use']);
	});
});

let s: Store;
const says = (id: string, hook: 'bookingIncome' | 'bookingCosts', answer: (ids: number[]) => BookingSum[]): Plugin =>
	({ id, name: id === 'bad' ? 'Bad plugin' : id, description: 'x', version: 1, migrations: [], hooks: { [hook]: (_: unknown, e: { bookingIds: number[] }) => answer(e.bookingIds) } });
async function using(...plugins: Plugin[]) {
	setPluginSource(() => plugins);
	for (const p of plugins) await setEnabled(p.id, true, null, s);
}
async function booking(status = 'reserved') {
	const at = new Date().toISOString();
	const who = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', ${`a${Math.random()}@example.org`}, ${at})`, s)).lastInsertRowid);
	return Number((await run(
		sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${who}, ${at}, ${new Date(Date.now() + 864e5).toISOString()}, ${status}, ${at})`,
		s
	)).lastInsertRowid);
}
beforeEach(async () => { s = await openStore(await freshWhere('result')); });

describe('asking every plugin', () => {
	it('adds what each says to the booking it says it about', async () => {
		const a = await booking('returned'), b = await booking();
		await using(
			says('in', 'bookingIncome', (ids) => ids.map((id) => ({ bookingId: id, label: 'Invoice', cents: id === a ? 1000 : 500, stage: 'final' }))),
			says('out', 'bookingCosts', () => [{ bookingId: a, label: 'Van', cents: 300, stage: 'final' }])
		);
		const r = await bookingResults([a, b, b], s);
		expect([...r.keys()]).toEqual([a, b]);
		expect(r.get(a)).toMatchObject({ incomeCents: 1000, costCents: 300, marginCents: 700, stage: 'final' });
		expect(r.get(b)).toMatchObject({ incomeCents: 500, costCents: 0, marginCents: 500, stage: 'agreed' });
	});
	it('leaves out a booking nobody asked about, and one that isn’t there', async () => {
		const a = await booking(), b = await booking();
		await using(says('out', 'bookingCosts', () => [{ bookingId: b, label: 'Van', cents: 300 }]));
		const r = await bookingResults([a, 999_999], s);
		expect([...r.keys()]).toEqual([a]);
		expect(r.get(a)!.costCents).toBe(0);
	});
	it('says so when a plugin fails, or answers something that isn’t money', async () => {
		const a = await booking('returned');
		await using(
			says('in', 'bookingIncome', () => [{ bookingId: a, label: 'Invoice', cents: 1000, stage: 'final' }]),
			says('bad', 'bookingCosts', () => { throw new Error('no'); }),
			says('odd', 'bookingCosts', () => [{ bookingId: a, label: 'Half', cents: 0.5 }])
		);
		const r = (await bookingResults([a], s)).get(a)!;
		expect(r.missing.join(' ')).toMatch(/Bad plugin/);
		expect(r.missing.length).toBe(2);
		expect(r.stage).not.toBe('final');
	});
	it('never adds dollars to euros', async () => {
		const a = await booking();
		await using(
			says('in', 'bookingIncome', () => [{ bookingId: a, label: 'Invoice', cents: 1000, currency: 'EUR' }]),
			says('out', 'bookingCosts', () => [{ bookingId: a, label: 'Van', cents: 300, currency: 'USD' }])
		);
		const r = (await bookingResults([a], s)).get(a)!;
		expect(r.incomeCents).toBe(0);
		expect(r.missing.join(' ')).toMatch(/EUR/);
		expect(r.marginCents).toBeNull();
	});
});
