// Time between bookings (Settings → Rules): gear stays free after each return, on both sides of a new booking, in every
// place that says what is free; closer bookings are refused like any rule, and can be allowed once. And a kit that
// can't go out because a piece of it is in maintenance names the bookings that count on it.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { availableFor, changeReturn, closerThan, createBooking, movePickup, Refusal, setLine, type Target } from '../../src/lib/server/custody';
import { kitWaits, setServiceStatus } from '../../src/lib/server/service-status';
import { gapMinutes, setRule } from '../../src/lib/server/rules';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setPluginSource } from '../../src/lib/server/plugins';
import { minutesWords, parseValue, resolve, ruleDef, valueWords } from '../../src/lib/rules';
import { stockFree, type StockDemand } from '../../src/lib/stock';
import { available, type Demand } from '../../src/lib/availability';
import { freshWhere } from '../fresh-db';

let s: Store, lens: number, who: number;
const base = Math.ceil(Date.now() / 86_400_000) * 86_400_000 + 86_400_000;
const at = (h: number) => new Date(base + h * 3600_000);
const book = async (from: number, to: number, t: Target = { modelId: lens }, qty = 1) => {
	try {
		const r = await createBooking({ borrowerId: who, pickupAt: at(from), returnAt: at(to), staffId: null, lines: [{ target: t, qty }] }, s);
		return r.ok ? r.id : r.problems[0].message;
	} catch (e) {
		if (e instanceof Refusal) return e.message;
		throw e;
	}
};
let staff: number;
const CLOSE = 'Lens is kept free for 1 hour between bookings, and these times are closer than that to another one.';
const SEEN = [`Time between bookings: ${CLOSE}`];

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-gap'));
	useStore(s);
	setPluginSource(() => []);
	lens = await modelId('Lens', 'Lenses', s);
	await addItems(lens, 1, [], null, s);
	who = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada', 'ada@example.org', '2026-01-01')`, s)).lastInsertRowid);
	staff = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 'sam@example.org', 'x', 'admin', '2026-01-01')`, s)).lastInsertRowid);
});

describe('time between bookings', () => {
	it('is kept after the booking before and before the booking after, to the minute', async () => {
		await setRule('gap', 'all', null, 60, null, s);
		expect(await book(10, 12)).toBeTypeOf('number');
		expect(await book(12.5, 14)).toBe(CLOSE);
		expect(await book(13, 14)).toBeTypeOf('number');
		expect(await book(7, 9.5)).toBe(CLOSE);
		expect(await book(7, 9)).toBeTypeOf('number');
		expect(await book(11, 12)).not.toBe(CLOSE); // really taken: said as that
		expect(await availableFor({ modelId: lens }, at(14.5), at(15), {}, s)).toBe(0);
		expect(await availableFor({ modelId: lens }, at(14.5), at(15), { gap: 0 }, s)).toBe(1);
		expect(await coreFor(null, s).available({ modelId: lens, from: at(14.5), to: at(15) })).toBe(0);
	});
	it('holds for a later return, an earlier pickup and more gear; staff may allow it once', async () => {
		await setRule('gap', 'all', null, 60, null, s);
		const a = (await book(10, 12)) as number, b = (await book(14, 16)) as number;
		expect(await changeReturn(a, at(13.5), staff, new Date(), s)).toMatchObject({ ok: false, message: CLOSE });
		expect(await changeReturn(a, at(13), staff, new Date(), s)).toMatchObject({ ok: true });
		expect((await movePickup(b, at(13.5), staff, new Date(), s)).message).toBe(`${CLOSE} Keep the pickup time.`);
		expect(await movePickup(b, at(14.5), staff, new Date(), s)).toMatchObject({ ok: true });
		expect(await changeReturn(a, at(14), staff, new Date(), s, { reason: 'She hands it to them herself', seen: SEEN })).toMatchObject({ ok: true });
		const other = await modelId('Filter', 'Lenses', s);
		await addItems(other, 1, [], null, s);
		const c = (await book(17, 19, { modelId: other })) as number;
		expect(await setLine(c, { modelId: lens }, 1, staff, s)).toMatchObject({ ok: true }); // 16:00 + 1 h
		const d = (await book(19.5, 21, { modelId: await (async () => { const m = await modelId('Tape', 'Lenses', s); await addItems(m, 1, [], null, s); return m; })() })) as number;
		expect(await setLine(d, { modelId: lens }, 1, staff, s)).toMatchObject({ ok: false, message: CLOSE });
		expect(await setLine(d, { modelId: lens }, 1, staff, s, { reason: 'Handed over at the door', seen: SEEN })).toMatchObject({ ok: true });
	});
	it('a model or category has its own, a kit the most that anything in it needs, and off is none', async () => {
		const cat = Number((await get<{ c: number }>(sql`SELECT category_id AS c FROM models WHERE id = ${lens}`, s))!.c);
		await setRule('gap', 'all', null, 15, null, s);
		await setRule('gap', 'category', cat, 30, null, s);
		await setRule('gap', 'model', lens, 90, null, s);
		const bag = await modelId('Bag', 'Bags', s), k = await kitByName('Lens kit', s);
		expect(await gapMinutes({ modelId: lens }, s)).toBe(90);
		expect(await gapMinutes({ modelId: bag }, s)).toBe(15);
		const km = Number((await get<{ k: number }>(sql`SELECT kit_model_id AS k FROM kits WHERE id = ${k}`, s))!.k);
		await addItems(bag, 1, [], k, s);
		expect(await gapMinutes({ kitModelId: km }, s)).toBe(15);
		await addItems(lens, 1, [], k, s);
		expect(await gapMinutes({ kitModelId: km }, s)).toBe(90);
		await setRule('gap_off', 'all', null, 1, null, s);
		expect(await gapMinutes({ kitModelId: km }, s)).toBe(0);
	});
	it('says which bookings are closer already, and leaves them alone', async () => {
		const a = (await book(10, 12)) as number, b = (await book(12, 14)) as number, c = (await book(20, 21)) as number;
		expect((await closerThan(async () => 60, new Date(), s)).sort()).toEqual([a, b]);
		expect(await closerThan(async () => 0, new Date(), s)).toEqual([]);
		await setRule('gap', 'all', null, 60, null, s);
		// One made shorter is never refused, and another model's booking isn't touched.
		expect(await changeReturn(a, at(11.5), staff, new Date(), s)).toMatchObject({ ok: true });
		expect(c).toBeTypeOf('number');
	});
	it('counts the same with options as without, for random days', () => {
		let seed = 7;
		const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
		const now = new Date(base - 86_400_000);
		for (let i = 0; i < 400; i++) {
			const cap = 1 + rnd(4), gap = [0, 30, 60, 180][rnd(4)];
			const ds = Array.from({ length: rnd(7) }, () => { const a = rnd(40), len = 1 + rnd(8); return { qty: 1 + rnd(2), start: at(a / 2), end: at((a + len) / 2) }; });
			const from = rnd(40) / 2, to = from + (1 + rnd(8)) / 2;
			const plain = available(cap, ds.map((d): Demand => ({ ...d, gap })), { start: at(from), end: new Date(at(to).getTime() + gap * 60_000) }, { now });
			const held = ds.map((d): StockDemand => ({ ...d, option: 0, gap }));
			// By hand: at each minute that matters, what is held with its time after it.
			let worst = 0;
			for (let t = at(from).getTime(); t < at(to).getTime() + gap * 60_000; t += 30 * 60_000) worst = Math.max(worst, ds.filter((d) => d.start.getTime() <= t && d.end.getTime() + gap * 60_000 > t).reduce((n, d) => n + d.qty, 0));
			expect(plain).toBe(Math.max(0, cap - worst));
			expect(stockFree({ 0: cap }, held, { option: 0, start: at(from), end: at(to), gap }, now)).toBe(plain);
		}
	});
	it('reads and says its minutes', () => {
		const d = ruleDef('gap')!;
		expect([0, 1, 45, 60, 90, 120, 1440, 2880].map(minutesWords)).toEqual(['0 minutes', '1 minute', '45 minutes', '1 hour', '1 hour 30 minutes', '2 hours', '1 day', '2 days']);
		expect([valueWords(d, null), valueWords(d, 0), valueWords(d, 45)]).toEqual(['None', 'None', '45 minutes']);
		expect(parseValue(d, '0')).toEqual({ ok: true, value: 0 });
		expect(resolve([{ rule: 'gap', scope: 'category', scopeId: 1, value: 30 }, { rule: 'gap', scope: 'model', scopeId: 2, value: 90 }], 'gap', { groupId: null, categoryId: 1, modelId: 2 })).toMatchObject({ value: 90, from: 'model' });
	});
});

describe('a kit with a piece in maintenance', () => {
	it('names the piece and the bookings that count on the kit, until the piece is back', async () => {
		const k = await kitByName('Light kit', s), m = await modelId('Lamp', 'Lights', s);
		const [lamp] = await addItems(m, 2, [], k, s);
		const km = Number((await get<{ k: number }>(sql`SELECT kit_model_id AS k FROM kits WHERE id = ${k}`, s))!.k);
		const id = (await book(10, 12, { kitModelId: km })) as number;
		expect(await kitWaits(k, new Date(), s)).toBeNull();
		const r = await setServiceStatus({ itemId: lamp, to: 'maintenance' }, staff, s);
		expect(r).toMatchObject({ ok: true, short: [{ bookingId: id, borrower: 'Ada' }] });
		expect(r.message).toContain('Light kit can’t go out until it is back in service.');
		expect(await kitWaits(k, new Date(), s)).toMatchObject({ kit: 'Light kit', pieces: [{ id: lamp }], short: [{ bookingId: id }] });
		await setServiceStatus({ itemId: lamp, to: 'in_service' }, staff, s);
		expect(await kitWaits(k, new Date(), s)).toBeNull();
	});
});
