// Gear left at the counter and not scanned yet: the booking isn't late from then on, what is scanned later is recorded
// as back at that time, and saying it wasn't all there starts the clock again.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { countBack, countOut, createBooking, droppedOff, scanIn, scanOut, verifyLedger, whoHasWhat } from '../../src/lib/server/custody';
import { daySheet } from '../../src/lib/server/day-sheet';
import { gearList } from '../../src/lib/server/gear-lists';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { holds, strikePoints, sweep } from '../../src/plugins/holds/index';
import { rentalState } from '../../src/plugins/portal/portal';
import { isLate, shownStatus } from '../../src/lib/item-where';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const now = new Date();
const at = (h: number) => new Date(now.getTime() + h * H);
beforeAll(() => { process.env.SECRET_KEY = 'a-test-key-of-thirty-two-letters'; });
beforeEach(async () => {
	s = await openStore(await freshWhere('dropped'));
	setPluginSource(() => [holds]);
});
const codeOf = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
/** Two cameras out since yesterday, due back `due` hours from now. */
async function out(due: number) {
	const m = await modelId('Field camera', 'Cameras', s);
	const items = await addItems(m, 2, [], null, s);
	const who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${now.toISOString()})`, s)).lastInsertRowid);
	const b = await createBooking({ borrowerId: who, pickupAt: at(1), returnAt: at(30), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
	if (!b.ok) throw new Error('not booked');
	await run(sql`UPDATE bookings SET pickup_at = ${at(-30).toISOString()} WHERE id = ${b.id}`, s);
	const codes = [await codeOf(items[0]), await codeOf(items[1])];
	for (const c of codes) expect((await scanOut(b.id, c, null, at(-30), s)).ok).toBe(true);
	await run(sql`UPDATE bookings SET return_at = ${at(due).toISOString()} WHERE id = ${b.id}`, s);
	return { id: b.id, who, codes };
}
const inAt = async (code: string) => (await get<{ in_at: string | null; in_recorded_at: string | null; in_note: string }>(sql`SELECT a.in_at, a.in_recorded_at, a.in_note FROM assignments a JOIN items i ON i.id = a.item_id WHERE i.code = ${code}`, s))!;
const strikes = async (who: number, when: Date) => {
	await sweep({ db: pluginDb(s), core: coreFor(null, s), settings: { late_minutes: 60, late_weight: 1, strikes_to_hold: 3 }, now: when, zone: 'America/Los_Angeles' });
	return await strikePoints(pluginDb(s), who);
};

describe('dropped off, not scanned yet', () => {
	it('stops the clock, and each piece is recorded as back when it was dropped off', async () => {
		await setEnabled('holds', true, null, s);
		const b = await out(-0.5);
		expect((await droppedOff(b.id, true, null, now, s)).ok).toBe(true);
		// Hours later nothing is late, and nobody gets a strike.
		expect(await strikes(b.who, at(5))).toBe(0);
		const sheet = await daySheet(at(5), { phones: false, now: at(5) }, s);
		expect(sheet.late).toEqual([]);
		expect(sheet.dropped).toMatchObject([{ id: b.id, dropped_at: now.toISOString(), gear: [expect.any(String), expect.any(String)] }]);
		expect((await gearList(b.id, 'due', { now: at(5) }, s))!.late).toBe(false);
		expect((await whoHasWhat(s)).map((r) => r.dropped_at)).toEqual([now.toISOString(), now.toISOString()]);
		const r = await scanIn(b.codes[0], null, { now: at(5) }, s);
		expect(r).toMatchObject({ ok: true, rest: expect.stringContaining('Recorded as back') });
		expect(await inAt(b.codes[0])).toEqual({ in_at: now.toISOString(), in_recorded_at: at(5).toISOString(), in_note: 'Dropped off, not scanned then' });
		await scanIn(b.codes[1], null, { now: at(6) }, s);
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${b.id}`, s))!.status).toBe('returned');
		expect(await strikes(b.who, at(7))).toBe(0);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('is late again once something turns out not to have been there; what was scanned keeps its time', async () => {
		await setEnabled('holds', true, null, s);
		const b = await out(-0.5);
		await droppedOff(b.id, true, null, now, s);
		await scanIn(b.codes[0], null, { now: at(3) }, s);
		expect(await droppedOff(b.id, false, null, at(3), s)).toEqual({ ok: true, message: 'What is still out is late again.' });
		expect((await daySheet(at(3), { phones: false, now: at(3) }, s)).late.map((r) => r.id)).toEqual([b.id]);
		expect((await inAt(b.codes[0])).in_at).toBe(now.toISOString());
		await scanIn(b.codes[1], null, { now: at(4) }, s);
		expect((await inAt(b.codes[1])).in_at).toBe(at(4).toISOString());
		expect(await strikes(b.who, at(5))).toBe(1);
	});

	it('dropped off after the grace period is late as gear scanned then would be', async () => {
		await setEnabled('holds', true, null, s);
		const b = await out(-3);
		await droppedOff(b.id, true, null, now, s);
		expect(await strikes(b.who, at(1))).toBe(1);
	});

	it('a piece handed over after the drop is back when it is scanned', async () => {
		const b = await out(10);
		await droppedOff(b.id, true, null, at(-2), s);
		await run(sql`UPDATE assignments SET out_at = ${at(-1).toISOString()} WHERE item_id = (SELECT id FROM items WHERE code = ${b.codes[1]})`, s);
		await scanIn(b.codes[1], null, { now }, s);
		expect(await inAt(b.codes[1])).toEqual({ in_at: now.toISOString(), in_recorded_at: null, in_note: '' });
	});

	it('counted pieces come back at that time too', async () => {
		const m = Number((await run(sql`INSERT INTO models (name, tracking, on_hand, created_at) VALUES ('Sandbag', 'bulk', 10, ${now.toISOString()})`, s)).lastInsertRowid);
		const who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ben', ${now.toISOString()})`, s)).lastInsertRowid);
		const b = await createBooking({ borrowerId: who, pickupAt: at(1), returnAt: at(30), lines: [{ target: { modelId: m }, qty: 4 }], staffId: null }, s);
		if (!b.ok) throw new Error('not booked');
		await run(sql`UPDATE bookings SET pickup_at = ${at(-9).toISOString()} WHERE id = ${b.id}`, s);
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${b.id}`, s))!.id;
		expect((await countOut(b.id, line, 4, null, null, at(-8), s)).ok).toBe(true);
		await droppedOff(b.id, true, null, now, s);
		expect((await countBack(b.id, line, null, { back: 4, missing: 0, damaged: 0 }, null, at(3), s)).ok).toBe(true);
		expect(await get(sql`SELECT at, recorded_at FROM bulk_moves WHERE kind = 'back'`, s)).toEqual({ at: now.toISOString(), recorded_at: at(3).toISOString() });
	});

	it('refuses what makes no sense, and says why', async () => {
		const b = await out(5);
		expect(await droppedOff(b.id, false, null, now, s)).toEqual({ ok: false, message: 'It isn’t marked as dropped off.' });
		expect((await droppedOff(b.id, true, null, now, s)).ok).toBe(true);
		expect((await droppedOff(b.id, true, null, at(1), s)).message).toMatch(/^It was dropped off already, /);
		for (const c of b.codes) await scanIn(c, null, { now: at(1) }, s);
		expect((await droppedOff(b.id, false, null, at(2), s)).ok).toBe(false);
		expect(await droppedOff(9999, true, null, now, s)).toEqual({ ok: false, message: 'Nothing is out on this booking.' });
	});

	it('the pills and the customer’s page say it instead of overdue', () => {
		const i = { status: 'in_service', out_to: 'Ada', return_at: at(-20).toISOString(), dropped_at: at(-21).toISOString() };
		expect(shownStatus(i, now)).toBe('dropped');
		expect(isLate(i, now)).toBe(false);
		expect(rentalState({ status: 'out', pickup_at: at(-40).toISOString(), return_at: at(-20).toISOString(), dropped_at: at(-21).toISOString() }, now)).toMatchObject({ bucket: 'out', tone: 'info' });
	});
});
