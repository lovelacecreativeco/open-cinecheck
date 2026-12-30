// Putting right what was just done at the counter: a label scanned back by mistake, a pickup that moves, and a booking
// that closed with gear on it that never went out.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, kitModelId, modelId } from '../../src/lib/server/catalog';
import { cancelBooking, changeReturn, closeRest, createBooking, markBackByHand, movePickup, notBack, pickupNow, scanIn, scanOut, verifyLedger } from '../../src/lib/server/custody';
import { setRule } from '../../src/lib/server/rules';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { quickCheckout } from '../../src/plugins/quick-checkout/index';
import { hours } from '../../src/plugins/hours/index';
import { recentScans } from '../../src/lib/server/scan';
import { freshWhere } from '../fresh-db';

let s: Store, desk: number, m: number, codes: string[];
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);
const person = async (name: string) => Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${at(0).toISOString()})`, s)).lastInsertRowid);
async function book(name: string, qty: number, from: number, to: number) {
	const r = await createBooking({ borrowerId: await person(name), pickupAt: at(from), returnAt: at(to), lines: [{ target: { modelId: m }, qty }], staffId: null }, s);
	if (!r.ok) throw new Error('booking');
	return r.id;
}
const status = async (id: number) => (await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${id}`, s))!.status;
const back = async (code: string) => { expect((await scanIn(code, desk, {}, s)).ok).toBe(true); return (await recentScans(desk, new Date(), s))[0].id; };

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-second'));
	desk = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'admin', ${at(0).toISOString()})`, s)).lastInsertRowid);
	m = await modelId('Tripod', 'Support', s);
	const items = await addItems(m, 3, [], null, s);
	codes = await Promise.all(items.map(async (i) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${i}`, s))!.code));
});

describe('a label scanned back by mistake', () => {
	it('is out again on the same booking, which opens again, with nothing else changed', async () => {
		const b = await book('Ada', 1, -1, 24);
		await scanOut(b, codes[0], desk, new Date(), s);
		const was = await get<{ out_at: string }>(sql`SELECT out_at FROM assignments`, s);
		const id = await back(codes[0]);
		expect(await status(b)).toBe('returned');
		expect(await notBack(id, desk, new Date(), s)).toMatchObject({ ok: true, message: `Tripod (${codes[0]}) is still out with Ada. The booking is open again.`, bookingId: b });
		expect(await status(b)).toBe('out');
		expect(await all(sql`SELECT out_at, in_at, in_by, in_how FROM assignments`, s)).toEqual([{ ...was, in_at: null, in_by: null, in_how: null }]);
		expect(await verifyLedger(s)).toEqual([]);
		expect((await notBack(id, desk, new Date(), s)).message).toMatch(/it is out already/);
		expect((await scanIn(codes[0], desk, {}, s)).ok).toBe(true);
	});
	it('refused because of another line on the booking it opens again: names that one', async () => {
		const cam = await modelId('Camera', 'Cameras', s);
		await addItems(cam, 1, [], null, s);
		const r = await createBooking({ borrowerId: await person('Ada'), pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }, { target: { modelId: cam }, qty: 1 }], staffId: null }, s);
		if (!r.ok) throw new Error('not booked');
		await scanOut(r.id, codes[0], desk, new Date(), s);
		const id = await back(codes[0]);
		// Closed without its camera, which is then free for somebody else.
		expect(await closeRest(r.id, desk, s)).toMatchObject({ ok: true });
		const ben = await createBooking({ borrowerId: await person('Ben'), pickupAt: at(2), returnAt: at(10), lines: [{ target: { modelId: cam }, qty: 1 }], staffId: null }, s);
		expect(ben.ok).toBe(true);
		const no = await notBack(id, desk, new Date(), s);
		expect(no.ok).toBe(false);
		expect(no.message).toMatch(/its Camera is promised to someone else since/);
		expect(await status(r.id)).toBe('returned');
	});
	it('scanned in after it was due: says so', async () => {
		const b = await book('Ada', 1, -30, 1);
		await scanOut(b, codes[0], desk, new Date(), s);
		expect((await scanIn(codes[0], desk, { now: at(2) }, s)).message).toMatch(/Late: it was due back /);
	});
	it('is refused when it went out again, its place was promised, it left service, or it is not theirs or too old', async () => {
		const b = await book('Ada', 3, -1, 24);
		for (const c of codes) await scanOut(b, c, desk, new Date(), s);
		const id = await back(codes[0]);
		expect((await notBack(id, desk + 1, new Date(), s)).ok).toBe(false);
		expect((await notBack(id, desk, at(13), s)).message).toMatch(/within 12 hours/);
		await run(sql`UPDATE items SET status = 'maintenance' WHERE code = ${codes[0]}`, s);
		expect((await notBack(id, desk, new Date(), s)).message).toMatch(/out of service/);
		await run(sql`UPDATE items SET status = 'in_service' WHERE code = ${codes[0]}`, s);
		const ben = await book('Ben', 1, 2, 10);
		const no = await notBack(id, desk, new Date(), s);
		expect(no).toMatchObject({ ok: false });
		expect(no.message).toMatch(/promised to someone else since/);
		// The refusal left everything as it was.
		expect((await get<{ in_how: string }>(sql`SELECT in_how FROM assignments WHERE id = ${id}`, s))!.in_how).toBe('scan');
		expect(await verifyLedger(s)).toEqual([]);
		await pickupNow(ben, desk, new Date(), s);
		expect((await scanOut(ben, codes[0], desk, new Date(), s)).ok).toBe(true);
		expect((await notBack(id, desk, new Date(), s)).message).toMatch(/gone out again/);
	});
	it('a piece of a kit goes back out with its kit, unless the kit changed or left service', async () => {
		const kit = await kitByName('Sound kit A', s);
		const [mic] = await addItems(await modelId('Shotgun mic', 'Sound', s), 1, [], kit, s);
		await addItems(await modelId('Recorder', 'Sound', s), 1, [], kit, s);
		const one = async (q: ReturnType<typeof sql<{ v: string }>>) => (await get<{ v: string }>(q, s))!.v;
		const micCode = await one(sql`SELECT code AS v FROM items WHERE id = ${mic}`);
		const r = await createBooking({ borrowerId: await person('Cy'), pickupAt: at(-1), returnAt: at(24), lines: [{ target: { kitModelId: await kitModelId('Sound kit', s) }, qty: 1 }], staffId: null }, s);
		if (!r.ok) throw new Error('kit');
		expect((await scanOut(r.id, await one(sql`SELECT code AS v FROM kits WHERE id = ${kit}`), desk, new Date(), s)).ok).toBe(true);
		const id = await back(micCode);
		await run(sql`UPDATE kits SET status = 'maintenance' WHERE id = ${kit}`, s);
		expect((await notBack(id, desk, new Date(), s)).message).toMatch(/out of service/);
		await run(sql`UPDATE kits SET status = 'in_service' WHERE id = ${kit}`, s);
		await run(sql`UPDATE items SET kit_id = NULL WHERE id = ${mic}`, s);
		expect((await notBack(id, desk, new Date(), s)).message).toMatch(/its kit has changed since/);
		await run(sql`UPDATE items SET kit_id = ${kit} WHERE id = ${mic}`, s);
		// The rest of the kit never came back, so the booking wasn't closed.
		expect((await notBack(id, desk, new Date(), s)).message).toBe(`Shotgun mic (${micCode}) is still out with Cy.`);
		expect(await all(sql`SELECT staff_id, entity, entity_id FROM audit_log WHERE action = 'scan_in_undone'`, s)).toEqual([{ staff_id: desk, entity: 'booking', entity_id: r.id }]);
		expect(await verifyLedger(s)).toEqual([]);
		expect((await notBack(9999, desk, new Date(), s)).ok).toBe(false);
	});
	it('is refused past a limit once other gear took its place, and only then', async () => {
		setPluginSource(() => [quickCheckout]);
		try {
			await setEnabled('quick-checkout', true, null, s);
			const b = await book('Ada', 3, -1, 24);
			await run(sql`INSERT INTO p_quick_checkout_bookings (booking_id, max_items, created_at) VALUES (${b}, 1, ${at(0).toISOString()})`, s);
			expect((await scanOut(b, codes[0], desk, new Date(), s)).ok).toBe(true);
			const id = await back(codes[0]);
			// The limit lowered since: nothing took its place, so the truth can be said.
			await run(sql`UPDATE p_quick_checkout_bookings SET max_items = 0`, s);
			expect((await notBack(id, desk, new Date(), s)).ok).toBe(true);
			await run(sql`UPDATE p_quick_checkout_bookings SET max_items = 2`, s);
			expect((await scanOut(b, codes[1], desk, new Date(), s)).ok).toBe(true);
			const again = await back(codes[0]);
			await new Promise((r) => setTimeout(r, 5));
			expect((await scanOut(b, codes[2], desk, new Date(), s)).ok).toBe(true);
			const no = await notBack(again, desk, new Date(), s);
			expect(no).toMatchObject({ ok: false, message: expect.stringMatching(/other gear has gone out on this booking since\. A quick checkout holds at most 2 items/) });
			expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM assignments WHERE in_at IS NULL`, s))!.n).toBe(2);
			// Two undone in a row: the second counts the first.
			const second = await back(codes[1]);
			expect((await notBack(again, desk, new Date(), s)).ok).toBe(true);
			expect((await notBack(second, desk, new Date(), s)).message).toMatch(/at most 2 items/);
		} finally { setPluginSource(() => []); }
	});
	it('a hand check-in, which has a reason, is not undone this way', async () => {
		const b = await book('Ada', 1, -1, 24);
		await scanOut(b, codes[0], desk, new Date(), s);
		const a = (await get<{ id: number }>(sql`SELECT id FROM assignments`, s))!.id;
		await markBackByHand(a, 'label torn', desk, s);
		expect((await notBack(a, desk, new Date(), s)).ok).toBe(false);
	});
});

describe('the pickup moves', () => {
	const pickup = async (id: number) => (await get<{ p: string }>(sql`SELECT pickup_at AS p FROM bookings WHERE id = ${id}`, s))!.p;
	it('later or earlier while reserved, and frees or takes the days between', async () => {
		const b = await book('Ada', 3, 48, 96);
		const to = at(72);
		expect(await movePickup(b, to, desk, new Date(), s)).toMatchObject({ ok: true, message: 'Pickup time changed.' });
		expect(await pickup(b)).toBe(to.toISOString());
		const ben = await book('Ben', 1, 49, 60);
		expect((await movePickup(b, at(50), desk, new Date(), s)).message).toMatch(/Tripod isn’t free from then: 2 of 3 are/);
		expect(await pickup(b)).toBe(to.toISOString());
		expect((await movePickup(b, at(61), desk, new Date(), s)).ok).toBe(true);
		expect(await verifyLedger(s)).toEqual([]);
		expect(ben).toBeGreaterThan(0);
	});
	it('never past its return, into the past, against a rule, or once gear is out', async () => {
		const b = await book('Ada', 1, 24, 48);
		expect((await movePickup(b, at(48), desk, new Date(), s)).message).toMatch(/before the return time/);
		expect((await movePickup(b, at(-2), desk, new Date(), s)).message).toMatch(/already passed/);
		// Eleven days, so an hour from now is over nine whether or not midnight comes first.
		await changeReturn(b, at(264), desk, new Date(), s);
		await setRule('longest', 'all', null, 9, desk, s);
		expect((await movePickup(b, at(1), desk, new Date(), s)).ok).toBe(false);
		await setRule('longest', 'all', null, null, desk, s);
		await setRule('ahead', 'all', null, 3, desk, s);
		expect((await movePickup(b, at(150), desk, new Date(), s)).message).toMatch(/ahead/);
		expect((await movePickup(b, at(30), desk, new Date(), s)).ok).toBe(true);
		await pickupNow(b, desk, new Date(), s);
		await scanOut(b, codes[0], desk, new Date(), s);
		expect((await movePickup(b, at(30), desk, new Date(), s)).message).toMatch(/is out, so its pickup time can’t change/);
	});
});

describe('what a moved pickup asks', () => {
	const row = async (id: number) => (await get<{ pickup_at: string; return_at: string }>(sql`SELECT pickup_at, return_at FROM bookings WHERE id = ${id}`, s))!;
	const log = async (action: string) => all<{ staff_id: number; entity: string; entity_id: number; data: string }>(sql`SELECT staff_id, entity, entity_id, data FROM audit_log WHERE action = ${action} ORDER BY id`, s);
	it('no such booking, a return already past, a pickup already past, and a moment ago', async () => {
		const now = new Date();
		expect(await movePickup(999, at(1), desk, now, s)).toEqual({ ok: false, message: 'That booking doesn’t exist.' });
		const b = await book('Ada', 1, 1, 24), r = await row(b);
		for (const when of [new Date(r.return_at), at(30)]) expect(await movePickup(b, at(40), desk, when, s)).toEqual({ ok: false, message: 'This booking’s return time has passed. Make a new booking instead.' });
		expect(await movePickup(b, null, desk, new Date(r.pickup_at), s)).toEqual({ ok: true, message: 'It can be handed over now.' });
		expect(await row(b)).toEqual(r);
		expect(await log('booking_pickup_changed')).toEqual([]);
		// A minute's grace: the time on the form was now when it was opened.
		expect(await movePickup(b, new Date(now.getTime() - 61_000), desk, now, s)).toMatchObject({ ok: false, message: expect.stringMatching(/already passed/) });
		expect(await movePickup(b, new Date(now.getTime() - 59_000), desk, now, s)).toMatchObject({ ok: true });
		expect(await log('booking_pickup_changed')).toEqual([{ staff_id: desk, entity: 'booking', entity_id: b, data: '{}' }]);
	});
	it('Longest checkout when it is earlier, How far ahead when it is later, each on record; a rule about something else says nothing', async () => {
		const b = await book('Ada', 1, 100, 200), r = await row(b);
		await setRule('longest', 'all', null, 5, desk, s);
		const no = await movePickup(b, at(10), desk, new Date(), s);
		expect(no).toMatchObject({ ok: false, message: expect.stringMatching(/Move the return earlier first, or keep the pickup time\.$/) });
		expect(await log('booking_refused')).toEqual([{ staff_id: desk, entity: 'booking', entity_id: b, data: expect.stringContaining('"change":"pickup"') }]);
		expect(await row(b)).toEqual(r);
		// 90 hours is inside five days; notice (a rule on new bookings) is not asked again.
		await setRule('notice', 'all', null, 150, desk, s);
		expect(await movePickup(b, at(110), desk, new Date(), s)).toMatchObject({ ok: true });
		expect(await movePickup(b, at(105), desk, new Date(), s)).toMatchObject({ ok: true });
	});
	it('opening hours, and a plugin that breaks refuses rather than lets it through', async () => {
		setPluginSource(() => [hours]);
		try {
			await run(sql`INSERT INTO settings (key, value) VALUES ('time_zone', 'UTC')`, s);
			const n = new Date(), mon = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + ((8 - n.getUTCDay()) % 7 || 7), 10));
			const b = await book('Ada', 1, (mon.getTime() - Date.now()) / H, (mon.getTime() - Date.now()) / H + 48), r = await row(b);
			await setEnabled('hours', true, null, s);
			expect(await movePickup(b, new Date(mon.getTime() + 10 * H), desk, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/outside opening hours/) });
			expect(await row(b)).toEqual(r);
			const broken = { ...hours, hooks: { ...hours.hooks, beforeBooking: async () => { throw new Error('x'); } } };
			setPluginSource(() => [broken as typeof hours]);
			expect(await movePickup(b, new Date(mon.getTime() + 2 * H), desk, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/couldn’t check/) });
			const locked = { ...hours, hooks: { ...hours.hooks, beforeBooking: undefined, beforeBookingChange: async (_: unknown, e: { what: string }) => (e.what === 'pickup' ? { ok: false as const, reason: 'Locked.' } : { ok: true as const }) } };
			setPluginSource(() => [locked as unknown as typeof hours]);
			expect(await movePickup(b, new Date(mon.getTime() + 2 * H), desk, new Date(), s)).toEqual({ ok: false, message: 'Locked.' });
			setPluginSource(() => [hours]);
			expect(await movePickup(b, new Date(mon.getTime() + 2 * H), desk, new Date(), s)).toMatchObject({ ok: true });
		} finally { setPluginSource(() => []); }
	});
	it('each option on its own, against the other bookings only', async () => {
		const cable = await modelId('Cable', 'Power', s);
		const opt = async (name: string) => Number((await run(sql`INSERT INTO model_options (model_id, name, created_at) VALUES (${cable}, ${name}, ${at(0).toISOString()})`, s)).lastInsertRowid);
		const long = await opt('50 ft'), short = await opt('10 ft');
		const ids = await addItems(cable, 3, [], null, s);
		await run(sql`UPDATE items SET option_id = ${long} WHERE id IN (${ids[0]}, ${ids[1]})`, s);
		await run(sql`UPDATE items SET option_id = ${short} WHERE id = ${ids[2]}`, s);
		const mk = async (name: string, lines: Array<[number, number]>, from: number, to: number) => {
			const r = await createBooking({ borrowerId: await person(name), pickupAt: at(from), returnAt: at(to), lines: lines.map(([optionId, qty]) => ({ target: { modelId: cable, optionId }, qty })), staffId: null }, s);
			if (!r.ok) throw new Error(JSON.stringify(r));
			return r.id;
		};
		const b = await mk('Ada', [[long, 1], [short, 1]], 48, 96);
		await mk('Ben', [[long, 1]], 1, 20);
		expect(await movePickup(b, at(10), desk, new Date(), s)).toMatchObject({ ok: true });
		expect(await movePickup(b, at(48), desk, new Date(), s)).toMatchObject({ ok: true });
		await mk('Cy', [[short, 1]], 24, 30);
		expect(await movePickup(b, at(22), desk, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/^Cable isn’t free from then/) });
		expect(await movePickup(b, at(31), desk, new Date(), s)).toMatchObject({ ok: true });
		expect(await verifyLedger(s)).toEqual([]);
	});
});

it('a booking stays open for gear still to go out, and says so when it closes without it', async () => {
	const b = await book('Ada', 3, -1, 24);
	await scanOut(b, codes[0], desk, new Date(), s);
	const r = await scanIn(codes[0], desk, {}, s);
	expect(r.message).toContain(`Nothing is out on booking #${b} now. It stays open: 2 booked pieces are still to go out, until it is due back.`);
	const status = async (id: number) => (await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${id}`, s))!.status;
	expect(await status(b)).toBe('reserved');
	// Gear went out on it: it is closed, never cancelled, and its pickup is past.
	expect(await cancelBooking(b, desk, s)).toMatchObject({ ok: false, message: expect.stringMatching(/Close it on its page/) });
	expect(await movePickup(b, at(5), desk, new Date(), s)).toMatchObject({ ok: false, message: expect.stringMatching(/gone out already/) });
	// Not back after all: out again, as it was. Back for good, it is closed by a press.
	const last = (await get<{ id: number }>(sql`SELECT max(id) AS id FROM assignments WHERE booking_id = ${b}`, s))!.id;
	expect(await notBack(last, desk, new Date(), s)).toMatchObject({ ok: true });
	expect(await status(b)).toBe('out');
	expect(await closeRest(b, desk, s)).toMatchObject({ ok: false, message: expect.stringMatching(/still out/) });
	await scanIn(codes[0], desk, {}, s);
	expect(await closeRest(b, desk, s)).toMatchObject({ ok: true });
	expect(await status(b)).toBe('returned');
	expect(await closeRest(b, desk, s)).toMatchObject({ ok: false });
	// Back after its return time, there is no more to come: it closes at once and says what never went out.
	const d = await book('Dee', 2, -1, 24);
	await scanOut(d, codes[2], desk, new Date(), s);
	expect((await scanIn(codes[2], desk, { now: at(25) }, s)).message).toContain(`Everything on booking #${d} is back. 1 booked piece never went out, and the booking is closed: book it again from its page if still to come.`);
	expect(await status(d)).toBe('returned');
	const c = await book('Ben', 1, -1, 24);
	await scanOut(c, codes[1], desk, new Date(), s);
	expect((await scanIn(codes[1], desk, {}, s)).message).toMatch(/is back\.$/);
});
