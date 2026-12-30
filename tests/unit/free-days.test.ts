// "Is it free next week?" (src/lib/server/free-days.ts): each day's number is the number a booking of that day is checked
// with, on random bookings, and the list says who holds the rest.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, kitModelId, modelId } from '../../src/lib/server/catalog';
import { availableFor, countOut, createBooking, holdersBetween, scanIn, scanOut } from '../../src/lib/server/custody';
import { addOption, convertModel, setStock } from '../../src/lib/server/stock';
import { freeDays, freeView } from '../../src/lib/server/free-days';
import { coreFor } from '../../src/lib/server/plugin-core';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { dayAt, setZone, startOfDay } from '../../src/lib/format';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store, who: number;
const now = new Date(), H = 3600_000;
beforeAll(() => { process.env.SECRET_KEY = 'a-test-key-of-thirty-two-letters'; setZone('America/New_York'); });
beforeEach(async () => {
	s = await openStore(await freshWhere('free'));
	setPluginSource(() => []);
	who = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', '', ${now.toISOString()})`, s)).lastInsertRowid);
});
type T = { modelId: number; optionId?: number } | { kitModelId: number };
const book = async (t: T, qty: number, from: Date, to: Date) => {
	const b = await createBooking({ borrowerId: who, pickupAt: from, returnAt: to, lines: [{ target: t, qty }], staffId: null }, s);
	return b.ok ? b.id : null;
};
const url = (q = '') => new URL(`http://x/admin/models/1${q}`);

describe('the days', () => {
	it('say the fewest free at any time that day, and who holds the rest', async () => {
		const m = await modelId('Camera', '', s);
		await addItems(m, 3, [], null, s);
		// Tomorrow morning 2 are gone, and one more in the afternoon: at no time are all 3.
		const d = (day: number, h: number) => dayAt(now, day, h);
		await book({ modelId: m }, 2, d(1, 9), d(1, 12));
		const b = await book({ modelId: m }, 1, d(1, 14), d(3, 10));
		const v = await freeView({ modelId: m }, url(), [], s, now);
		expect(v.days.map((x) => x.free).slice(0, 5)).toEqual([3, 1, 2, 2, 3]);
		expect(v.days).toHaveLength(14);
		expect(v.of).toBe(3);
		expect(v.holders.map((h) => [h.borrower, h.qty, h.late])).toEqual([['Ada Park', 2, false], ['Ada Park', 1, false]]);
		expect(v.earlier).toBeNull();
		const next = await freeView({ modelId: m }, url(`?free=${v.later}`), [], s, now);
		expect(next.holders).toEqual([]);
		expect(next.earlier).toBe(v.from);
		expect(b).toBeTruthy();
	});

	it('gear that is late holds until it is back, by what really went out', async () => {
		const m = await modelId('Camera', '', s);
		await addItems(m, 3, [], null, s);
		const early = new Date(now.getTime() - 48 * H), id = (await book({ modelId: m }, 2, new Date(now.getTime() + 60_000), new Date(now.getTime() + 2 * H)))!;
		const code = (await get<{ code: string }>(sql`SELECT code FROM items ORDER BY id LIMIT 1`, s))!.code;
		expect(await scanOut(id, code, null, now, s)).toMatchObject({ ok: true });
		await run(sql`UPDATE bookings SET pickup_at = ${early.toISOString()}, return_at = ${new Date(now.getTime() - H).toISOString()} WHERE id = ${id}`, s);
		expect((await freeDays({ modelId: m }, now, 14, s, now)).map((d) => d.free)).toEqual(Array(14).fill(2));
		expect(await holdersBetween({ modelId: m }, now, dayAt(now, 5, 0), s, now)).toMatchObject([{ id, qty: 1, late: true }]);
		await scanIn(code, null, {}, s);
		expect(await holdersBetween({ modelId: m }, now, dayAt(now, 5, 0), s, now)).toEqual([]);
	});

	it('is lowered by a plugin’s rule, day by day', async () => {
		const m = await modelId('Camera', '', s);
		await addItems(m, 5, [], null, s);
		const second = dayAt(now, 1, 0).toISOString();
		const closed: Plugin = { id: 'closed', name: 'Closed', description: '', version: 1, migrations: [], hooks: { availabilityRules: (_c, e) => (e.pickupAt.toISOString() === second ? 0 : 4) } } as Plugin;
		setPluginSource(() => [closed]);
		await setEnabled('closed', true, null, s);
		expect((await coreFor(null, s).freeByDay!({ modelId: m, from: now, days: 3 })).map((d) => d.free)).toEqual([4, 0, 4]);
	});

	it('an address that asks for nonsense shows today, and never further than a year', async () => {
		const k = await kitModelId('Kit', s), today = (await freeView({ kitModelId: k }, url(), [], s, now)).from;
		for (const q of ['?free=2020-01-01', '?free=x', '?free=2026-99-99', '?free=', '?free_option=7']) expect(await freeView({ kitModelId: k }, url(q), [], s, now), q).toMatchObject({ from: today, option: null });
		const far = await freeView({ kitModelId: k }, url('?free=2099-01-01'), [], s, now);
		expect(new Date(far.from).getTime() - now.getTime()).toBeLessThan(372 * 24 * H);
		expect(far.later).toBeNull();
		expect(far.earlier).toBeTruthy();
	});
});

it('on random bookings, each day is what a booking of that whole day would be told', async () => {
	let seed = 42;
	const r = (n: number) => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32 * n) | 0;
	for (let round = 0; round < 8; round++) {
		const bulk = round % 2 === 1, m = await modelId(`Thing ${round}`, '', s), opts: number[] = [];
		if (bulk) {
			await convertModel(m, 'bulk', null, s);
			await setStock(m, null, 4, 1, null, s);
			for (const o of ['S', 'M']) { const id = (await addOption(m, o, null, s)).id!; await setStock(m, id, 3, 0, null, s); opts.push(id); }
		} else await addItems(m, 6, [], null, s);
		for (let i = 0; i < 14; i++) {
			const from = new Date(now.getTime() + 60_000 + r(12 * 24) * H), t: T = opts.length && r(2) ? { modelId: m, optionId: opts[r(2)] } : { modelId: m };
			const id = await book(t, 1 + r(3), from, new Date(from.getTime() + (1 + r(70)) * H));
			if (id && bulk && from.getTime() - now.getTime() < 2 * H) await countOut(id, Number((await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${id}`, s))!.id), 1, opts[0], null, now, s);
		}
		for (const t of [{ modelId: m }, ...opts.map((o) => ({ modelId: m, optionId: o }))]) {
			const days = await freeDays(t, now, 14, s, now);
			for (const [i, d] of days.entries()) {
				const start = i ? dayAt(startOfDay(now), i, 0) : now;
				expect(d.free, `round ${round}, ${d.date}`).toBe(await availableFor(t, start, dayAt(startOfDay(now), i + 1, 0), { now }, s));
			}
		}
	}
});
