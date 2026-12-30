// "Damaged or missing?" at check-in: one step takes the piece off the booking, out of service, and notes what happened.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { problemUnit, reportProblem, type ProblemKind } from '../../src/lib/server/problem';
import { problemLink, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { incidents } from '../../src/plugins/incidents/index';
import { freshWhere } from '../fresh-db';

let s: Store, cam: number, ada: number;
const at = '2026-01-01T00:00:00.000Z';
const id = async (code: string) => (await get<{ id: number }>(sql`SELECT id FROM items WHERE code = ${code}`, s))!.id;
const item = (code: string) => get<{ status: string; notes: string }>(sql`SELECT status, notes FROM items WHERE code = ${code}`, s);
const status = async (b: number) => (await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${b}`, s))!.status;
const book = async (qty: number, from = 0, days = 2) => {
	const pickupAt = new Date(Date.now() + from * 86_400_000);
	const r = await createBooking({ borrowerId: ada, pickupAt, returnAt: new Date(pickupAt.getTime() + days * 86_400_000), lines: [{ target: { modelId: cam }, qty }], staffId: 1 }, s);
	if (!r.ok) throw new Error('no booking');
	return r.id;
};
const say = async (code: string, what: ProblemKind, bookingId: number | null, note = '', anyItem = true) => reportProblem({ itemId: await id(code), bookingId, what, note, day: 'Dec 23, 2026', booking: 'booking', anyItem }, 1, s);

beforeEach(async () => {
	s = await openStore(await freshWhere('problem'));
	setPluginSource(() => [incidents]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${at})`, s);
	cam = await modelId('Cinema Camera', 'Cameras', s);
	for (const c of ['CAM1', 'CAM2']) await run(sql`INSERT INTO items (model_id, code, status, notes, created_at) VALUES (${cam}, ${c}, 'in_service', ${c === 'CAM2' ? 'Old note' : ''}, ${at})`, s);
	ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', '', ${at})`, s)).lastInsertRowid);
});

describe('damaged or missing', () => {
	it('damaged after its check-in: in repair, with a note; the answer to the scan names the item', async () => {
		const b = await book(1);
		expect(await scanOut(b, 'CAM1', 1, undefined, s)).toMatchObject({ ok: true });
		expect(await scanIn('CAM1', 1, {}, s)).toMatchObject({ ok: true, itemId: await id('CAM1'), bookingId: b });
		expect(await say('CAM1', 'damaged', b, 'Mount bent')).toMatchObject({ ok: true, short: [] });
		expect(await item('CAM1')).toEqual({ status: 'maintenance', notes: 'Dec 23, 2026: came back damaged from booking #' + b + '. Mount bent' });
		expect(await scanOut(await book(1), 'CAM1', 1, undefined, s)).toMatchObject({ ok: false });
	});

	it('missing: marked lost and off the booking, which closes when the rest is back; old notes stay', async () => {
		const b = await book(2);
		for (const c of ['CAM1', 'CAM2']) await scanOut(b, c, 1, undefined, s);
		await scanIn('CAM1', 1, {}, s);
		expect(await status(b)).toBe('out');
		expect(await say('CAM2', 'missing', b)).toMatchObject({ ok: true });
		expect(await status(b)).toBe('returned');
		expect(await item('CAM2')).toEqual({ status: 'lost', notes: `Dec 23, 2026: didn’t come back from booking #${b}\nOld note` });
		expect(await get(sql`SELECT in_how, in_note FROM assignments WHERE item_id = ${await id('CAM2')}`, s)).toEqual({ in_how: 'by_hand', in_note: 'Didn’t come back' });
	});

	it('with the rest still to hand over: the booking stays open for it', async () => {
		const b = await book(2);
		await scanOut(b, 'CAM1', 1, undefined, s);
		expect((await say('CAM1', 'damaged', b) as { message: string }).message).not.toMatch(/closed/);
		expect(await status(b)).toBe('reserved');
		expect(await scanOut(b, 'CAM2', 1, undefined, s)).toMatchObject({ ok: true });
		expect(await status(b)).toBe('out');
	});

	it('damaged while still out: checked in by hand too; bookings ahead left short are named', async () => {
		const b = await book(1);
		await scanOut(b, 'CAM1', 1, undefined, s);
		const ahead = await book(2, 10);
		const r = await say('CAM1', 'damaged', b);
		expect(r).toMatchObject({ ok: true, short: [{ bookingId: ahead, needs: 2, free: 1 }] });
		expect((await problemUnit(await id('CAM1'), s))!.out_on).toBeNull();
	});

	it('never touches another booking, or a retired item', async () => {
		const b = await book(1);
		await scanOut(b, 'CAM1', 1, undefined, s);
		expect(await say('CAM1', 'missing', b + 1)).toMatchObject({ ok: false, message: `CAM1 is out on #${b} now, not on #${b + 1}.` });
		expect((await item('CAM1'))!.status).toBe('in_service');
		await run(sql`UPDATE items SET status = 'retired' WHERE code = 'CAM2'`, s);
		expect(await say('CAM2', 'damaged', null)).toMatchObject({ ok: false });
	});

	it('someone who only checks in marks what is out or just came back, nothing else', async () => {
		expect(await say('CAM1', 'missing', null, '', false)).toMatchObject({ ok: false, message: expect.stringContaining('isn’t out') });
		expect((await item('CAM1'))!.status).toBe('in_service');
		const b = await book(1);
		await scanOut(b, 'CAM1', 1, undefined, s);
		await scanIn('CAM1', 1, {}, s);
		expect(await say('CAM1', 'damaged', b, '', false)).toMatchObject({ ok: true });
		await run(sql`UPDATE items SET status = 'in_service' WHERE code = 'CAM1'`, s);
		await run(sql`UPDATE assignments SET out_at = ${at}, in_at = ${at}`, s);
		expect(await say('CAM1', 'damaged', b, '', false)).toMatchObject({ ok: false });
	});

	it('a full note keeps what just happened, and a second press says it once', async () => {
		await run(sql`UPDATE items SET notes = ${'x'.repeat(2000)} WHERE code = 'CAM1'`, s);
		for (let i = 0; i < 2; i++) await say('CAM1', 'damaged', null, 'Mount bent');
		const { notes } = (await item('CAM1'))!;
		expect(notes).toHaveLength(2000);
		expect(notes.match(/Mount bent/g)).toHaveLength(1);
		expect(notes.startsWith('Dec 23, 2026: came back damaged. Mount bent\nxxx')).toBe(true);
	});

	it('with Incidents on, damage goes to its form, filled in', async () => {
		expect(await problemLink({ itemId: 1, itemCode: 'CAM1', bookingId: 7 }, 1, s)).toBeNull();
		await setEnabled('incidents', true, 1, s);
		expect(await problemLink({ itemId: 1, itemCode: 'CAM1', bookingId: 7 }, 1, s)).toMatchObject({ href: '/admin/p/incidents?report=1&item=CAM1&kind=damage&booking=7#report-fold' });
	});
});
