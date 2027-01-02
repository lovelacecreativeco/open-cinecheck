// Counted stock and options against the database (opencinecheck.com/docs/catalog/counted-stock): counting out in parts, counting back with missing
// and damaged pieces, availability with counted stock and options, a scanned item of the wrong option, and the
// refusals that keep a booking from being left short. Runs on SQLite, and on Postgres when TEST_PG is set.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { newCode } from '../../src/lib/server/codes';
import { availableFor, countBack, countOut, createBooking, scanIn, scanOut, setNote, verifyLedger, whoHasWhat } from '../../src/lib/server/custody';
import { addOption, convertModel, removeOption, setItemsOption, setOptionLabel, setStock } from '../../src/lib/server/stock';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-stock'));
});

async function borrower(name: string) {
	return (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid;
}
async function counted(name: string, onHand: number) {
	const id = await modelId(name, 'Grip', s);
	await run(sql`UPDATE models SET tracking = 'bulk', on_hand = ${onHand}, code = ${await newCode(s)} WHERE id = ${id}`, s);
	return id;
}
const lineOf = async (bookingId: number) => (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${bookingId} ORDER BY id`, s))!.id;
const statusOf = async (bookingId: number) => (await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${bookingId}`, s))!.status;
const code = async (itemId: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${itemId}`, s))!.code;

describe('counted stock', () => {
	it('books by quantity and never double-books: 25 of 40, then 20 more is refused in words', async () => {
		const bags = await counted('Sandbag', 40);
		const ada = await borrower('Ada Park');
		const ben = await borrower('Ben Ortiz');
		const a = await createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(30), lines: [{ target: { modelId: bags }, qty: 25 }], staffId: null }, s);
		expect(a.ok).toBe(true);
		expect(await availableFor({ modelId: bags }, at(2), at(5), {}, s)).toBe(15);
		const b = await createBooking({ borrowerId: ben, pickupAt: at(2), returnAt: at(5), lines: [{ target: { modelId: bags }, qty: 20 }], staffId: null }, s);
		expect(b.ok).toBe(false);
		if (!b.ok) expect(b.problems[0].message).toMatch(/15/);
		// Before and after it, all 40 are free.
		expect(await availableFor({ modelId: bags }, at(31), at(40), {}, s)).toBe(40);
		expect((await createBooking({ borrowerId: ben, pickupAt: at(2), returnAt: at(5), lines: [{ target: { modelId: bags }, qty: 15 }], staffId: null }, s)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('counts out in parts and back with missing and damaged pieces; the booking is out until all is accounted for', async () => {
		const bags = await counted('Sandbag', 40);
		const ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(30), lines: [{ target: { modelId: bags }, qty: 25 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		const line = await lineOf(r.id);
		expect((await countOut(r.id, line, 10, null, null, new Date(), s)).ok).toBe(true);
		expect(await statusOf(r.id)).toBe('out');
		// More than the line still has to go is refused.
		expect((await countOut(r.id, line, 16, null, null, new Date(), s)).ok).toBe(false);
		// Scanning the model's label counts out the rest.
		const label = (await get<{ code: string }>(sql`SELECT code FROM models WHERE id = ${bags}`, s))!.code;
		expect((await scanOut(r.id, label, null, new Date(), s)).ok).toBe(true);
		const who = await whoHasWhat(s);
		expect(who.some((w) => w.counted && w.qty === 25)).toBe(true);
		// Back: 20 fine, then 3 fine and 2 missing.
		expect((await countBack(r.id, line, null, { back: 20, missing: 0, damaged: 0 }, null, new Date(), s)).ok).toBe(true);
		expect(await statusOf(r.id)).toBe('out');
		// More than is out can't come back.
		expect((await countBack(r.id, line, null, { back: 6, missing: 0, damaged: 0 }, null, new Date(), s)).ok).toBe(false);
		expect((await countBack(r.id, line, null, { back: 3, missing: 2, damaged: 0, note: 'Left on set' }, null, new Date(), s)).ok).toBe(true);
		expect(await statusOf(r.id)).toBe('returned');
		const m = (await get<{ on_hand: number; in_repair: number }>(sql`SELECT on_hand, in_repair FROM models WHERE id = ${bags}`, s))!;
		expect([m.on_hand, m.in_repair]).toEqual([38, 0]);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('its label asks how many came back when more than one is out, and one alone is just counted', async () => {
		const cables = await counted('XLR cable', 10), ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(5), lines: [{ target: { modelId: cables }, qty: 4 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		const line = await lineOf(r.id), label = (await get<{ code: string }>(sql`SELECT code FROM models WHERE id = ${cables}`, s))!.code;
		await countOut(r.id, line, 4, null, null, new Date(), s);
		const asked = await scanIn(label, null, { bookingId: r.id, askCount: true }, s);
		expect(asked).toMatchObject({ ok: false, count: { line, option: null, out: 4, name: 'XLR cable' } });
		expect(await get(sql`SELECT count(*) AS n FROM bulk_moves WHERE kind <> 'out'`, s)).toEqual({ n: 0 });
		// Not on a booking: which one, and a way there.
		expect(await scanIn(label, null, {}, s)).toMatchObject({ ok: false, action: { href: `/admin/bookings/${r.id}#counted-h` } });
		expect((await countBack(r.id, line, null, { back: 3, missing: 0, damaged: 0 }, null, new Date(), s)).ok).toBe(true);
		expect(await scanIn(label, null, { bookingId: r.id, askCount: true }, s)).toMatchObject({ ok: true });
		expect(await statusOf(r.id)).toBe('returned');
	});

	it('a program that sends the label alone still counts all of them back, as before', async () => {
		const cables = await counted('XLR cable', 10), ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(5), lines: [{ target: { modelId: cables }, qty: 4 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		await countOut(r.id, await lineOf(r.id), 4, null, null, new Date(), s);
		expect((await scanIn((await get<{ code: string }>(sql`SELECT code FROM models WHERE id = ${cables}`, s))!.code, null, { bookingId: r.id }, s)).ok).toBe(true);
		expect(await statusOf(r.id)).toBe('returned');
	});

	it('a booking’s note is changed whole, kept short, and its words never go into the record of who did what', async () => {
		const cables = await counted('XLR cable', 10), ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(5), lines: [{ target: { modelId: cables }, qty: 1 }], note: 'Call first', staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		const note = async () => (await get<{ note: string }>(sql`SELECT note FROM bookings WHERE id = ${r.id}`, s))!.note;
		expect(await note()).toBe('Call first');
		expect(await setNote(r.id, '  Two   bags,\r\n\n\n\nask Sam ', null, s)).toEqual({ ok: true, message: 'Note saved.' });
		expect(await note()).toBe('Two bags,\n\nask Sam');
		expect((await setNote(r.id, 'x'.repeat(501), null, s)).ok).toBe(false);
		expect(await note()).toBe('Two bags,\n\nask Sam');
		expect((await setNote(r.id, ' ', null, s)).message).toBe('Note removed.');
		expect(await setNote(999, 'x', null, s)).toMatchObject({ ok: false });
		const log = await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'booking_note' ORDER BY id`, s);
		expect(log.map((l) => l.data)).toEqual(['{"note":1}', '{"note":0}']);
	});

	it('damaged pieces go to repair and stop being bookable until the count says otherwise', async () => {
		const cables = await counted('XLR cable', 10);
		const ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(5), lines: [{ target: { modelId: cables }, qty: 4 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		const line = await lineOf(r.id);
		expect((await countOut(r.id, line, 4, null, null, new Date(), s)).ok).toBe(true);
		expect((await countBack(r.id, line, null, { back: 1, missing: 0, damaged: 3 }, null, new Date(), s)).ok).toBe(true);
		expect(await availableFor({ modelId: cables }, at(10), at(12), {}, s)).toBe(7);
		expect((await setStock(cables, null, 10, 0, null, s)).ok).toBe(true);
		expect(await availableFor({ modelId: cables }, at(10), at(12), {}, s)).toBe(10);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('overdue counted pieces hold their stock until they are counted back', async () => {
		const bags = await counted('Sandbag', 5);
		const ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(-3), returnAt: at(1), lines: [{ target: { modelId: bags }, qty: 5 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		expect((await countOut(r.id, await lineOf(r.id), 5, null, null, new Date(), s)).ok).toBe(true);
		await run(sql`UPDATE bookings SET return_at = ${at(-1).toISOString()} WHERE id = ${r.id}`, s);
		expect(await availableFor({ modelId: bags }, at(24 * 30), at(24 * 31), {}, s)).toBe(0);
	});

	it('a count can’t go below what is booked ahead or out', async () => {
		const bags = await counted('Sandbag', 40);
		const ada = await borrower('Ada Park');
		expect((await createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(30), lines: [{ target: { modelId: bags }, qty: 25 }], staffId: null }, s)).ok).toBe(true);
		const r = await setStock(bags, null, 20, 0, null, s);
		expect(r.ok).toBe(false);
		expect(r.message).toMatch(/short/);
		expect((await setStock(bags, null, 30, 5, null, s)).ok).toBe(true);
		expect((await setStock(bags, null, 30, 6, null, s)).ok).toBe(false);
	});

	it('a counted label checked in without a booking says which bookings have it', async () => {
		const bags = await counted('Sandbag', 4);
		const ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(5), lines: [{ target: { modelId: bags }, qty: 2 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		expect((await countOut(r.id, await lineOf(r.id), 2, null, null, new Date(), s)).ok).toBe(true);
		const label = (await get<{ code: string }>(sql`SELECT code FROM models WHERE id = ${bags}`, s))!.code;
		const back = await scanIn(label, null, {}, s);
		expect(back.ok).toBe(false);
		expect(back.message).toMatch(new RegExp(`#?${r.id}|Ada Park`));
		// From the booking, the label counts everything out back in.
		expect((await scanIn(label, null, { bookingId: r.id }, s)).ok).toBe(true);
		expect(await statusOf(r.id)).toBe('returned');
	});
});

describe('options', () => {
	async function lens() {
		const m = await modelId('Prime lens', 'Cameras', s);
		await setOptionLabel(m, 'Mount', null, s);
		const pl = (await addOption(m, 'PL', null, s)).id!;
		const ef = (await addOption(m, 'EF', null, s)).id!;
		const [a] = await addItems(m, 1, [], null, s, pl);
		const [b] = await addItems(m, 1, [], null, s, ef);
		return { m, pl, ef, plItem: a, efItem: b };
	}

	it('an option line and an any line share the stock exactly', async () => {
		const { m, pl, ef } = await lens();
		const ada = await borrower('Ada Park');
		expect((await createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(5), lines: [{ target: { modelId: m, optionId: pl }, qty: 1 }], staffId: null }, s)).ok).toBe(true);
		expect(await availableFor({ modelId: m }, at(2), at(4), {}, s)).toBe(1);
		expect((await createBooking({ borrowerId: ada, pickupAt: at(2), returnAt: at(4), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s)).ok).toBe(true);
		// The any line can only be the EF now, so neither another any nor an EF fits.
		expect(await availableFor({ modelId: m, optionId: ef }, at(2), at(4), {}, s)).toBe(0);
		expect((await createBooking({ borrowerId: ada, pickupAt: at(3), returnAt: at(4), lines: [{ target: { modelId: m, optionId: ef }, qty: 1 }], staffId: null }, s)).ok).toBe(false);
		// One booking asking for both options at once is checked as a whole.
		expect((await createBooking({ borrowerId: ada, pickupAt: at(10), returnAt: at(12), lines: [{ target: { modelId: m, optionId: pl }, qty: 1 }, { target: { modelId: m }, qty: 2 }], staffId: null }, s)).ok).toBe(false);
		expect((await createBooking({ borrowerId: ada, pickupAt: at(10), returnAt: at(12), lines: [{ target: { modelId: m, optionId: pl }, qty: 1 }, { target: { modelId: m }, qty: 1 }], staffId: null }, s)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('an option that isn’t its model’s is refused', async () => {
		const { pl } = await lens();
		const other = await modelId('Tripod', 'Support', s);
		const ada = await borrower('Ada Park');
		await expect(createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(5), lines: [{ target: { modelId: other, optionId: pl }, qty: 1 }], staffId: null }, s)).rejects.toThrow(/option/);
	});

	it('a PL booking refuses an EF item at the scan, in words; an any line takes either', async () => {
		const { m, pl, plItem, efItem } = await lens();
		const ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(5), lines: [{ target: { modelId: m, optionId: pl }, qty: 1 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		const wrong = await scanOut(r.id, await code(efItem), null, new Date(), s);
		expect(wrong.ok).toBe(false);
		expect(wrong.message).toMatch(/Mount: EF/);
		expect(wrong.message).toMatch(/Mount: PL/);
		expect((await scanOut(r.id, await code(plItem), null, new Date(), s)).ok).toBe(true);
		const any = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(5), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!any.ok) throw new Error('not booked');
		expect((await scanOut(any.id, await code(efItem), null, new Date(), s)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('moving an item to another option or removing an option never leaves a booking short', async () => {
		const { m, pl, ef, plItem } = await lens();
		const ada = await borrower('Ada Park');
		expect((await createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(5), lines: [{ target: { modelId: m, optionId: pl }, qty: 1 }], staffId: null }, s)).ok).toBe(true);
		const r = await setItemsOption([plItem], ef, null, s);
		expect(r.ok).toBe(false);
		expect((await removeOption(pl, null, s)).ok).toBe(false);
	});
});

describe('changing how a model is kept', () => {
	it('is refused while booked; labeled to counted retires items (never deletes them) and counts them', async () => {
		const m = await modelId('Apple box', 'Grip', s);
		const items = await addItems(m, 6, [], null, s);
		await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${items[0]}`, s);
		const ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(1), returnAt: at(5), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		expect((await convertModel(m, 'bulk', null, s)).ok).toBe(false);
		await run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${r.id}`, s);
		expect((await convertModel(m, 'bulk', null, s)).ok).toBe(true);
		const after = (await get<{ on_hand: number; in_repair: number; n: number; retired: number }>(
			sql`SELECT m.on_hand, m.in_repair, (SELECT count(*) FROM items WHERE model_id = m.id) AS n, (SELECT count(*) FROM items WHERE model_id = m.id AND status = 'retired') AS retired FROM models m WHERE m.id = ${m}`,
			s
		))!;
		expect([after.on_hand, after.in_repair, Number(after.n), Number(after.retired)]).toEqual([6, 1, 6, 6]);
		expect(await availableFor({ modelId: m }, at(1), at(2), {}, s)).toBe(5);
		// And back: an item per piece.
		expect((await convertModel(m, 'serial', null, s)).ok).toBe(true);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM items WHERE model_id = ${m} AND status <> 'retired'`, s))!.n)).toBe(6);
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('is refused while pieces are out', async () => {
		const bags = await counted('Sandbag', 3);
		const ada = await borrower('Ada Park');
		const r = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(5), lines: [{ target: { modelId: bags }, qty: 1 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		expect((await countOut(r.id, await lineOf(r.id), 1, null, null, new Date(), s)).ok).toBe(true);
		expect((await convertModel(bags, 'serial', null, s)).ok).toBe(false);
	});
});
