// Gear got ready before its pickup (getReady): set aside for one booking, handed over in one press, never taken for
// another booking without a word about whose it is.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, countReady, createBooking, dropHeld, getReady, handOverHeld, heldScans, heldWaits, isAsideFor, moveHere, pickupNow, readyOn, scanIn, scanOut, scanOutAdding, takeAside, verifyLedger } from '../../src/lib/server/custody';
import { tellReady } from '../../src/lib/server/ready-email';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import { scanStation } from '../../src/lib/server/scan';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { checkoutAgreement } from '../../src/plugins/checkout-agreement/index';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3_600_000, NOW = new Date();
const at = (h: number) => new Date(NOW.getTime() + h * H);

beforeEach(async () => {
	process.env.SECRET_KEY = 'test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-aside'));
	useStore(s);
	setPluginSource(() => [checkoutAgreement]);
});

async function person(name: string) {
	return Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES (${name}, ${`${name.split(' ')[0].toLowerCase()}@example.com`}, ${NOW.toISOString()})`, s)).lastInsertRowid);
}
async function gear(name: string, n: number) {
	const m = await modelId(name, 'Cameras', s), ids = await addItems(m, n, [], null, s);
	return { m, ids, codes: await Promise.all(ids.map(async (i) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${i}`, s))!.code)) };
}
async function counted(name: string, onHand: number) {
	const m = await modelId(name, 'Cables', s);
	await run(sql`UPDATE models SET tracking = 'bulk', on_hand = ${onHand} WHERE id = ${m}`, s);
	return m;
}
async function book(who: number, from: number, to: number, lines: Array<[number, number]>) {
	const b = await createBooking({ borrowerId: who, pickupAt: at(from), returnAt: at(to), lines: lines.map(([modelId, qty]) => ({ target: { modelId }, qty })), staffId: null }, s);
	if (!b.ok) throw new Error(JSON.stringify(b));
	return b.id;
}
const emailOn = () => run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'smtp'), ('smtp_host', '127.0.0.1'), ('email_from', 'Desk <desk@example.org>')`, s);
const audits = async (action: string) => (await all<{ entity_id: number }>(sql`SELECT entity_id FROM audit_log WHERE action = ${action}`, s)).map((r) => Number(r.entity_id));

describe('getting gear ready before a pickup', () => {
	it('sets labels aside on a later day, says how far it is, and nothing is out', async () => {
		const cam = await gear('Camera', 3), ada = await person('Ada Park'), id = await book(ada, 72, 96, [[cam.m, 2]]);
		expect((await scanOut(id, cam.codes[0], null, NOW, s)).message).toMatch(/starts on a later day/);
		expect(await getReady(id, cam.codes[0], null, NOW, s)).toMatchObject({ ok: true, rest: '1 of 2 ready.' });
		expect(await getReady(id, cam.codes[0], null, NOW, s)).toMatchObject({ ok: true, tone: 'info', rest: 'Set aside already.' });
		expect(await audits('booking_ready')).toEqual([]);
		expect(await getReady(id, cam.codes[1].toLowerCase(), null, NOW, s)).toMatchObject({ ok: true, rest: 'Everything is ready.' });
		expect(await audits('booking_ready')).toEqual([id]);
		expect((await getReady(id, cam.codes[2], null, NOW, s)).message).toMatch(/waiting to go out/);
		expect(await readyOn([id], s)).toEqual(new Map([[id, { ready: 2, toGo: 2 }]]));
		expect(await all(sql`SELECT * FROM assignments`, s)).toEqual([]);
		expect((await scanStation(cam.codes[0], null, NOW, s)).ok).toBe(false);
		expect((await scanStation(cam.codes[0], null, NOW, s) as { message: string }).message).toContain(`It is set aside for booking #${id}, for Ada Park`);
	});

	it('hands it all over in one press, counted gear by its number, and only from its pickup day', async () => {
		const cam = await gear('Camera', 2), cable = await counted('Cable', 20), ada = await person('Ada Park'), id = await book(ada, 72, 96, [[cam.m, 2], [cable, 10]]);
		for (const c of cam.codes) await getReady(id, c, null, NOW, s);
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE model_id = ${cable}`, s))!.id;
		expect(await countReady(id, line, 4, null, null, NOW, s)).toMatchObject({ ok: true, rest: '6 of 12 ready.' });
		expect(await countReady(id, line, 10, null, null, NOW, s)).toMatchObject({ ok: true, rest: 'Everything is ready.' });
		expect((await countReady(id, line, 11, null, null, NOW, s)).ok).toBe(false);
		expect(await heldScans(id, s)).toMatchObject([{ code: cam.codes[0], ready: true, qty: null }, { code: cam.codes[1] }, { code: '', qty: 10, label: 'Cable' }]);
		const early = await handOverHeld(id, null, NOW, s);
		expect(early).toMatchObject({ out: 0, waiting: 3, refused: [] });
		expect(early.message).toMatch(/later day/);
		expect(await handOverHeld(id, null, at(72), s)).toEqual({ out: 12, waiting: 0, refused: [] });
		expect((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${id}`, s))!.status).toBe('out');
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('hands over early when they come early', async () => {
		const cam = await gear('Camera', 1), id = await book(await person('Ada Park'), 72, 96, [[cam.m, 1]]);
		await getReady(id, cam.codes[0], null, NOW, s);
		expect((await pickupNow(id, null, NOW, s)).ok).toBe(true);
		expect((await heldScans(id, s)).length).toBe(1);
		expect((await handOverHeld(id, null, NOW, s)).out).toBe(1);
	});

	it('says whose it is before the piece goes on another booking, and can take it in one step', async () => {
		const cam = await gear('Camera', 2), ada = await person('Ada Park'), ben = await person('Ben Cole');
		const hers = await book(ada, 72, 96, [[cam.m, 1]]), his = await book(ben, -1, 24, [[cam.m, 1]]);
		await getReady(hers, cam.codes[0], null, NOW, s);
		const no = await scanOut(his, cam.codes[0], null, NOW, s);
		expect(no).toMatchObject({ ok: false, elsewhere: { bookingId: hers, borrower: 'Ada Park', aside: true } });
		expect((await getReady(his, cam.codes[0], null, NOW, s)).ok).toBe(false);
		expect(await isAsideFor(cam.codes[0], hers, s)).toBe(true);
		const yes = await moveHere(his, cam.codes[0], hers, null, true, NOW, s);
		expect(yes).toMatchObject({ ok: true });
		expect(yes.message).toContain(`Booking #${hers} needs another one set aside.`);
		expect(await isAsideFor(cam.codes[0], hers, s)).toBe(false);
		expect(await audits('set_aside_taken')).toEqual([hers]);
		// Hers can still be got ready with the other one.
		expect((await getReady(hers, cam.codes[1], null, NOW, s)).ok).toBe(true);
	});

	it('leaves it where it was when it can’t go on the other booking', async () => {
		const cam = await gear('Camera', 1), light = await gear('Light', 1), ada = await person('Ada Park');
		const hers = await book(ada, 72, 96, [[cam.m, 1]]), other = await book(ada, -1, 24, [[light.m, 1]]);
		await getReady(hers, cam.codes[0], null, NOW, s);
		expect((await takeAside(other, cam.codes[0], hers, null, false, false, NOW, s)).ok).toBe(false);
		expect(await isAsideFor(cam.codes[0], hers, s)).toBe(true);
	});

	it('adds what isn’t on the booking when asked, and takes the line back when it can’t be set aside', async () => {
		const cam = await gear('Camera', 2), light = await gear('Light', 1), id = await book(await person('Ada Park'), 72, 96, [[cam.m, 1]]);
		expect(await getReady(id, light.codes[0], null, NOW, s)).toMatchObject({ ok: false, addable: { name: 'Light', more: false } });
		expect(await scanOutAdding(id, light.codes[0], null, NOW, s, true)).toMatchObject({ ok: true, added: true });
		expect((await readyOn([id], s)).get(id)).toEqual({ ready: 1, toGo: 2 });
		await run(sql`UPDATE items SET status = 'maintenance' WHERE code = ${cam.codes[1]}`, s);
		expect((await scanOutAdding(id, cam.codes[1], null, NOW, s, true)).ok).toBe(false);
		expect((await get<{ n: number }>(sql`SELECT sum(qty) AS n FROM booking_lines WHERE booking_id = ${id}`, s))!.n).toBe(2);
	});

	it('says what happened to a piece that broke or left after it was set aside, and hands over the rest', async () => {
		const cam = await gear('Camera', 3), id = await book(await person('Ada Park'), 1, 24, [[cam.m, 2]]);
		await getReady(id, cam.codes[0], null, NOW, s);
		await getReady(id, cam.codes[1], null, NOW, s);
		await run(sql`UPDATE items SET status = 'maintenance' WHERE code = ${cam.codes[0]}`, s);
		expect((await heldWaits(id, null, s)).map((h) => h.waits)).toEqual(['It is in maintenance now. Set aside another one.', null]);
		const r = await handOverHeld(id, null, at(1), s);
		expect(r).toMatchObject({ out: 1, waiting: 0 });
		expect(r.refused[0].message).toMatch(/in maintenance/);
	});

	it('waits for the signature at the pickup, not before, and stays set aside if the plugin goes', async () => {
		await setEnabled('checkout-agreement', true, null, s);
		const cam = await gear('Camera', 1), id = await book(await person('Ada Park'), 1, 24, [[cam.m, 1]]);
		expect((await getReady(id, cam.codes[0], null, NOW, s)).ok).toBe(true);
		expect((await heldWaits(id, null, s))[0].waits).toMatch(/sign/i);
		expect(await handOverHeld(id, null, at(1), s)).toMatchObject({ out: 0, waiting: 1, refused: [] });
		await setEnabled('checkout-agreement', false, null, s);
		expect((await heldScans(id, s)).map((h) => h.ready)).toEqual([true]);
		expect((await handOverHeld(id, null, at(1), s)).out).toBe(1);
	});

	it('says what to put back when the booking is cancelled, and lets it go', async () => {
		const cam = await gear('Camera', 1), id = await book(await person('Ada Park'), 72, 96, [[cam.m, 1]]);
		await getReady(id, cam.codes[0], null, NOW, s);
		expect((await cancelBooking(id, null, s)).message).toBe(`Cancelled. Put back what was set aside: Camera (${cam.codes[0]}).`);
		expect(await heldScans(id, s)).toEqual([]);
	});

	it('emails once that everything is ready, only when switched on, and not when it no longer is', async () => {
		const cam = await gear('Camera', 2), ada = await person('Ada Park'), id = await book(ada, 72, 96, [[cam.m, 1]]), id2 = await book(ada, 73, 96, [[cam.m, 1]]);
		await getReady(id, cam.codes[0], null, NOW, s);
		await getReady(id2, cam.codes[1], null, NOW, s);
		await dropHeld(id2, (await heldScans(id2, s))[0].id, s);
		const later = new Date(Date.now() + 6 * 60_000);
		expect(await tellReady(later, s)).toBe(0);
		await run(sql`DELETE FROM auto_email_runs`, s);
		await changeAutoEmail('core.booking_ready', { on: true }, null, s);
		await emailOn();
		expect(await tellReady(later, s)).toBe(1);
		expect(await all(sql`SELECT to_email, subject FROM email_log WHERE kind = 'booking_ready'`, s)).toEqual([{ to_email: 'ada@example.com', subject: `Your gear is ready: booking #${id}` }]);
		expect(await tellReady(later, s)).toBe(0);
	});
});

/** A small random source that gives the same days every time. */
const rnd = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
describe('on random days', () => {
	it('a piece is set aside for one booking at most, never while it is out, and never more than a line needs', async () => {
		for (let seed = 1; seed <= 12; seed++) {
			const r = rnd(seed * 7919), pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
			const cams = await gear(`Camera ${seed}`, 4), who = await person(`P${seed} Test`);
			const ids: number[] = [];
			for (let i = 0; i < 3; i++) {
				const from = pick([-1, 1, 72]);
				const b = await createBooking({ borrowerId: who, pickupAt: at(from), returnAt: at(from + pick([24, 48])), lines: [{ target: { modelId: cams.m }, qty: pick([1, 2]) }], staffId: null }, s).catch(() => null);
				if (b?.ok) ids.push(b.id);
			}
			for (let step = 0; step < 25; step++) {
				const id = pick(ids), code = pick(cams.codes), did = pick(['ready', 'ready', 'out', 'in', 'hand', 'take', 'drop', 'cancel']);
				if (did === 'ready') await getReady(id, code, null, NOW, s);
				else if (did === 'out') await scanOut(id, code, null, NOW, s);
				else if (did === 'in') await scanIn(code, null, { now: NOW }, s);
				else if (did === 'hand') await handOverHeld(id, null, NOW, s);
				else if (did === 'take') await takeAside(id, code, pick(ids), null, pick([true, false]), false, NOW, s);
				else if (did === 'drop') { const h = (await heldScans(id, s))[0]; if (h) await dropHeld(id, h.id, s); }
				else if (r() < 0.2) await cancelBooking(id, null, s);
				const label = `seed ${seed}, step ${step}, ${did}`;
				expect(await all(sql`SELECT code FROM held_scans WHERE ready = 1 GROUP BY code HAVING count(*) > 1`, s), label).toEqual([]);
				expect(await all(sql`SELECT h.code FROM held_scans h JOIN items i ON i.code = h.code JOIN assignments a ON a.item_id = i.id AND a.in_at IS NULL`, s), label).toEqual([]);
				for (const [, x] of await readyOn(ids, s)) expect(x.ready, label).toBeLessThanOrEqual(x.toGo);
				expect(await all(sql`SELECT h.id FROM held_scans h JOIN bookings b ON b.id = h.booking_id WHERE b.status NOT IN ('reserved', 'out')`, s), label).toEqual([]);
			}
			expect(await verifyLedger(s)).toEqual([]);
		}
	});
});
