// The Scan page (src/lib/server/scan.ts): the one thing that must not break. Over random runs of scans across several
// bookings, an item that is out comes back on exactly the booking that has it, once, with its custody record; no other
// booking changes; scanning it again checks nothing in; and every scan gets an answer.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { recentScans, scanStation } from '../../src/lib/server/scan';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const now = new Date();
const at = (h: number) => new Date(now.getTime() + h * H);
const code = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
async function borrower(name: string) {
	return Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${now.toISOString()})`, s)).lastInsertRowid);
}
async function staff() {
	return Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'admin', ${now.toISOString()})`, s)).lastInsertRowid);
}
// A small seeded random, so a failing run can be repeated.
function rng(seed: number) {
	return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

beforeEach(async () => {
	s = await openStore(await freshWhere('scan'));
});

describe('Scan checks in off any booking', () => {
	it('random scans: each item back once, on its own booking only, every scan answered', async () => {
		const desk = await staff();
		const m = await modelId('Field recorder', 'Audio', s);
		const items = await addItems(m, 9, [], null, s);
		const out = new Map<number, number>(); // item → booking
		for (let b = 0; b < 3; b++) {
			const who = await borrower(`Borrower ${b}`);
			const r = await createBooking({ borrowerId: who, pickupAt: at(-2), returnAt: at(4), lines: [{ target: { modelId: m }, qty: 3 }], staffId: null }, s);
			expect(r.ok).toBe(true);
			if (!r.ok) return;
			for (const it of items.slice(b * 3, b * 3 + 3)) {
				expect((await scanOut(r.id, await code(it), null, at(-1), s)).ok).toBe(true);
				out.set(it, r.id);
			}
		}
		const rand = rng(7);
		const back = new Set<number>();
		const pool = [...items.map(String), 'NOPE99', '#999', ''];
		for (let n = 0; n < 60; n++) {
			const pickIdx = Math.floor(rand() * pool.length);
			const raw = pool[pickIdx];
			const itemId = /^\d+$/.test(raw) ? Number(raw) : null;
			const text = itemId ? (rand() < 0.5 ? (await code(itemId)).toLowerCase() : ` ${await code(itemId)} `) : raw;
			const before = await all<{ booking_id: number; open: number }>(sql`SELECT booking_id, count(*) AS open FROM assignments WHERE in_at IS NULL GROUP BY booking_id ORDER BY booking_id`, s);
			const a = await scanStation(text, desk, now, s);
			// Liveness: every scan gets a verdict.
			expect(a.kind === 'go' || ('verdict' in a && a.verdict.length > 0)).toBe(true);
			const after = await all<{ booking_id: number; open: number }>(sql`SELECT booking_id, count(*) AS open FROM assignments WHERE in_at IS NULL GROUP BY booking_id ORDER BY booking_id`, s);
			if (itemId && !back.has(itemId)) {
				expect(a.kind, text).toBe('in');
				if (a.kind === 'in') expect(a.bookingId).toBe(out.get(itemId));
				back.add(itemId);
				// Only that booking lost one open item.
				const was = new Map(before.map((r) => [r.booking_id, Number(r.open)]));
				const now2 = new Map(after.map((r) => [r.booking_id, Number(r.open)]));
				for (const [bid, k] of was) expect(now2.get(bid) ?? 0, `booking ${bid}`).toBe(bid === out.get(itemId) ? k - 1 : k);
			} else {
				// Already back, unknown or empty: nothing changes.
				expect(a.kind).not.toBe('in');
				expect(after).toEqual(before);
			}
		}
		// One custody record per item that came back, and the ledger still balances.
		const ins = await all<{ item_id: number; n: number }>(sql`SELECT item_id, count(*) AS n FROM assignments WHERE in_at IS NOT NULL GROUP BY item_id`, s);
		expect(ins.every((r) => Number(r.n) === 1)).toBe(true);
		expect(ins.length).toBe(back.size);
		expect(await verifyLedger(s)).toEqual([]);
		expect((await recentScans(desk, now, s)).length).toBe(back.size);

		// An item out a second time comes back on the second booking only: its first return stays as it was written.
		const again = [...back][0];
		const row = () => all<{ id: number; booking_id: number; in_at: string | null; in_by: number | null }>(sql`SELECT id, booking_id, in_at, in_by FROM assignments WHERE item_id = ${again} ORDER BY id`, s);
		const [first] = await row();
		const later = new Date(now.getTime() + 3600_000);
		const r2 = await createBooking({ borrowerId: await borrower('Borrower again'), pickupAt: later, returnAt: new Date(later.getTime() + 7200_000), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!r2.ok) throw new Error(JSON.stringify(r2));
		expect((await scanOut(r2.id, await code(again), null, later, s)).ok).toBe(true);
		expect((await scanStation(await code(again), desk, new Date(later.getTime() + 60_000), s)).kind).toBe('in');
		const [old, second] = await row();
		expect(old).toEqual(first);
		expect(second).toMatchObject({ booking_id: r2.id });
		expect(second.in_at).not.toBeNull();
	});

	it('a booking number opens the booking; an item on the shelf and a kit say what they are', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		const [it] = await addItems(m, 1, [], null, s);
		const who = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: who, pickupAt: at(1), returnAt: at(4), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!r.ok) throw new Error('booking');
		expect(await scanStation(`#${r.id}`, null, now, s)).toEqual({ kind: 'go', ok: true, href: `/admin/bookings/${r.id}` });
		expect(await scanStation(String(r.id), null, now, s)).toEqual({ kind: 'go', ok: true, href: `/admin/bookings/${r.id}` });
		expect((await scanStation('#99999', null, now, s)).kind).toBe('no');
		const shelf = await scanStation(await code(it), null, now, s);
		expect(shelf).toMatchObject({ kind: 'info', verdict: 'Not out', link: { href: `/admin/items/${it}` } });
		expect(shelf).toMatchObject({ message: expect.stringMatching(/It is on the shelf\.$/) });
	});
});

describe('a case with nothing out', () => {
	it('is good news, not a refusal: how many pieces are in, and what is lost', async () => {
		const id = await kitByName('Field kit', s), m = await modelId('Camera', 'Cameras', s);
		const kit = (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${id}`, s))!.code;
		expect(await scanStation(kit, null, now, s)).toMatchObject({ kind: 'info', calm: true, verdict: 'Field kit', message: 'It has no pieces yet.' });
		const items = await addItems(m, 3, [], id, s);
		expect(await scanStation(kit, null, now, s)).toMatchObject({ kind: 'info', calm: true, message: 'On record: all 3 pieces are in. Nothing is out.', about: { found: 'kit', id }, link: { label: 'Open kit' } });
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${items[0]}`, s);
		expect(await scanStation(kit, null, now, s)).toMatchObject({ message: 'On record: 2 pieces are in, and 1 is marked lost. Nothing is out.' });
	});
	it('a tag on nothing is handed on as what it is; a code that is nobody’s is not', async () => {
		expect(await scanStation('tag:04:de:ad:be:ef:00:01|', null, now, s)).toMatchObject({ kind: 'no', about: { found: null, tag: 'nfc' } });
		expect(await scanStation('E28011700000020F0000BEEF', null, now, s)).toMatchObject({ kind: 'no', about: { tag: 'rfid' } });
		expect((await scanStation('NOPE99', null, now, s) as { about?: unknown }).about).toBeUndefined();
	});
});
