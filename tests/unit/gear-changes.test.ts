// Changing gear in one step: a new piece in an old one's place, a kit taken apart, pieces moved between kits and models.
// The last test makes hundreds of random changes and holds each against a plain count done here: no booking ahead is ever
// left short, nothing that is out changes, no label is lost, and a change that is refused changes nothing at all.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { breakUpKit, moveToModel, putInKit, replaceItem, takeOutOfKit } from '../../src/lib/server/gear-changes';
import { modelId } from '../../src/lib/server/catalog';
import { setPluginSource } from '../../src/lib/server/plugins';
import { freshWhere } from '../fresh-db';

let s: Store, kind = 0, who = 0, made = 0;
const iso = (h = 0) => new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + h * 3_600_000).toISOString();
const newKit = async (name: string) => Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${kind}, ${`K${name}`}, ${`Light kit ${name}`}, ${iso()})`, s)).lastInsertRowid);
const put = async (m: number, kit: number | null = null, status = 'in_service') => Number((await run(sql`INSERT INTO items (model_id, code, status, kit_id, created_at) VALUES (${m}, ${`T${made++}`}, ${status}, ${kit}, ${iso()})`, s)).lastInsertRowid);
const item = async (id: number) => (await get<{ id: number; code: string; status: string; kit_id: number | null; model_id: number; option_id: number | null; location_id: number | null; notes: string; serial: string }>(sql`SELECT * FROM items WHERE id = ${id}`, s))!;
const book = async (line: { modelId?: number; kitModelId?: number; qty: number }, from: number, to: number) => {
	const { qty, ...target } = line;
	const r = await createBooking({ borrowerId: who, pickupAt: new Date(iso(from)), returnAt: new Date(iso(to)), lines: [{ target: target as { modelId: number }, qty }], staffId: null }, s).catch(() => null);
	return r && r.ok ? r.id : 0;
};

beforeEach(async () => {
	made = 0;
	s = await openStore(await freshWhere('cc-gearch'));
	useStore(s);
	setPluginSource(() => []);
	kind = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Light kit', ${iso()})`, s)).lastInsertRowid);
	who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada Park', ${iso()})`, s)).lastInsertRowid);
});

describe('a new piece in an old one’s place', () => {
	it('takes its model, option, location, kit and place as main item, and both say which is which', async () => {
		const lamp = await modelId('Lamp', 'Lighting', s), a = await newKit('A'), old = await put(lamp, a);
		const place = Number((await run(sql`INSERT INTO locations (name) VALUES ('Shelf 2')`, s)).lastInsertRowid);
		const opt = Number((await run(sql`INSERT INTO model_options (model_id, name, created_at) VALUES (${lamp}, 'Daylight', ${iso()})`, s)).lastInsertRowid);
		await run(sql`UPDATE items SET location_id = ${place}, option_id = ${opt}, notes = 'Bent leg' WHERE id = ${old}`, s);
		await run(sql`UPDATE kits SET main_item_id = ${old} WHERE id = ${a}`, s);
		const r = await replaceItem({ itemId: old, why: 'retired', serial: ' SN9 ' }, null, s);
		if (!r.ok) throw new Error(r.message);
		expect(await item(r.id)).toMatchObject({ status: 'in_service', kit_id: a, model_id: lamp, option_id: opt, location_id: place, serial: 'SN9', notes: 'In place of T0.', code: r.code });
		expect(await item(old)).toMatchObject({ status: 'retired', kit_id: null, notes: `Bent leg\n${r.code} took its place.` });
		expect(await get(sql`SELECT main_item_id AS m FROM kits WHERE id = ${a}`, s)).toEqual({ m: r.id });
		// The same serial on a second one is refused, by its box.
		expect(await replaceItem({ itemId: r.id, why: 'lost', serial: 'sn9' }, null, s)).toMatchObject({ ok: false, field: 'serial' });
	});
	it('works on the only one while a booking counts on it: the count never drops', async () => {
		const lamp = await modelId('Lamp', '', s), only = await put(lamp);
		expect(await book({ modelId: lamp, qty: 1 }, 24, 48)).toBeGreaterThan(0);
		expect(await replaceItem({ itemId: only, why: 'lost' }, null, s)).toMatchObject({ ok: true });
	});
	it('leaves one that is out, or set aside for somebody, as it is', async () => {
		const lamp = await modelId('Lamp', '', s), one = await put(lamp), two = await put(lamp), b = await book({ modelId: lamp, qty: 1 }, 0, 24);
		expect(await scanOut(b, (await item(one)).code, null, new Date(iso()), s)).toMatchObject({ ok: true });
		expect(await replaceItem({ itemId: one, why: 'retired' }, null, s)).toMatchObject({ ok: false, message: expect.stringContaining('is out') });
		await run(sql`INSERT INTO held_scans (booking_id, code, label, held_at, plugin, ready) VALUES (${b}, ${(await item(two)).code}, 'Lamp', ${iso()}, '', 1)`, s);
		for (const r of [await replaceItem({ itemId: two, why: 'retired' }, null, s), await moveToModel({ itemIds: [two], modelId: await modelId('Other', '', s) }, null, s), await putInKit({ kitId: await newKit('A'), itemId: two }, null, s)])
			expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/set aside for Ada Park, .*#1/) });
	});
});

describe('kits', () => {
	it('asks before it moves a piece from another kit, then moves it and its place as main item goes', async () => {
		const lamp = await modelId('Lamp', '', s), a = await newKit('A'), b = await newKit('B'), one = await put(lamp, a);
		await put(lamp, a);
		await run(sql`UPDATE kits SET main_item_id = ${one} WHERE id = ${a}`, s);
		expect(await putInKit({ kitId: b, itemId: one }, null, s)).toEqual({ ok: false, message: 'Lamp (T0) is in Light kit A.', inKit: { id: a, name: 'Light kit A' } });
		expect((await item(one)).kit_id).toBe(a);
		expect(await putInKit({ kitId: b, itemId: one, move: true }, null, s)).toEqual({ ok: true, message: 'Moved Lamp (T0) here from Light kit A.' });
		expect((await item(one)).kit_id).toBe(b);
		expect(await get(sql`SELECT main_item_id AS m FROM kits WHERE id = ${a}`, s)).toEqual({ m: null });
	});
	it('leaves the last piece of a kit a booking needs where it is, whichever way it would go', async () => {
		const lamp = await modelId('Lamp', '', s), a = await newKit('A'), one = await put(lamp, a), b = await newKit('B');
		await put(lamp, b);
		expect(await book({ kitModelId: kind, qty: 2 }, 24, 48)).toBeGreaterThan(0);
		expect(await takeOutOfKit({ kitId: a, itemId: one }, null, s)).toMatchObject({ ok: false, message: expect.stringMatching(/^This is the last thing in the kit/) });
		expect(await putInKit({ kitId: b, itemId: one, move: true }, null, s)).toMatchObject({ ok: false, message: expect.stringMatching(/^It is the last thing in Light kit A/) });
		expect((await item(one)).kit_id).toBe(a);
	});
	it('changes nothing in a kit that is out', async () => {
		const lamp = await modelId('Lamp', '', s), a = await newKit('A'), one = await put(lamp, a), spare = await put(lamp), b = await book({ kitModelId: kind, qty: 1 }, 0, 24);
		expect(await scanOut(b, 'KA', null, new Date(iso()), s)).toMatchObject({ ok: true });
		const other = await modelId('Other', '', s);
		for (const r of [await moveToModel({ itemIds: [one], modelId: other }, null, s), await replaceItem({ itemId: one, why: 'lost' }, null, s), await putInKit({ kitId: a, itemId: spare }, null, s), await takeOutOfKit({ kitId: a, itemId: one }, null, s), await breakUpKit(a, null, s)])
			expect(r).toMatchObject({ ok: false, message: expect.stringContaining('out') });
		expect(await item(one)).toMatchObject({ model_id: lamp, kit_id: a, status: 'in_service' });
	});
	it('takes a kit apart, but not while a booking needs it', async () => {
		const lamp = await modelId('Lamp', '', s), a = await newKit('A'), one = await put(lamp, a), b = await book({ kitModelId: kind, qty: 1 }, 24, 48);
		expect(b).toBeGreaterThan(0);
		expect(await breakUpKit(a, null, s)).toMatchObject({ ok: false });
		expect((await item(one)).kit_id).toBe(a);
		await run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${b}`, s);
		expect(await breakUpKit(a, null, s)).toEqual({ ok: true, pieces: 1, message: 'Light kit A is broken up. Its 1 piece is a loose item again, each with its own label.' });
		expect(await item(one)).toMatchObject({ kit_id: null, status: 'in_service' });
		expect(await get(sql`SELECT status FROM kits WHERE id = ${a}`, s)).toEqual({ status: 'retired' });
	});
});

describe('pieces that belong to another model', () => {
	it('bring their option along when the other model has it, and say when one is left to choose', async () => {
		const from = await modelId('Lamp', '', s), to = await modelId('Lamp mark II', '', s), one = await put(from), two = await put(from);
		const add = async (m: number, n: string) => Number((await run(sql`INSERT INTO model_options (model_id, name, created_at) VALUES (${m}, ${n}, ${iso()})`, s)).lastInsertRowid);
		const day = await add(from, 'Daylight'), odd = await add(from, 'Green'), dayTo = await add(to, 'daylight');
		await run(sql`UPDATE items SET option_id = ${day} WHERE id = ${one}`, s);
		await run(sql`UPDATE items SET option_id = ${odd} WHERE id = ${two}`, s);
		expect(await moveToModel({ itemIds: [one, two, one], modelId: to }, null, s)).toEqual({ ok: true, moved: 2, message: 'Moved 2 items to Lamp mark II. One has no option yet: choose it on its page.' });
		expect((await item(one)).option_id).toBe(dayTo);
		expect((await item(two)).option_id).toBeNull();
		expect(await moveToModel({ itemIds: [one], modelId: to }, null, s)).toMatchObject({ ok: false, message: 'It is Lamp mark II already.' });
		await run(sql`UPDATE models SET tracking = 'bulk' WHERE id = ${from}`, s);
		expect(await moveToModel({ itemIds: [one], modelId: from }, null, s)).toMatchObject({ ok: false, field: 'model' });
	});
	it('moves all or none', async () => {
		const from = await modelId('Lamp', '', s), to = await modelId('Lantern', '', s), one = await put(from), two = await put(from), b = await book({ modelId: from, qty: 1 }, 24, 48);
		expect(b).toBeGreaterThan(0);
		expect(await moveToModel({ itemIds: [one, two], modelId: to }, null, s)).toMatchObject({ ok: false });
		expect([(await item(one)).model_id, (await item(two)).model_id]).toEqual([from, from]);
		expect(await moveToModel({ itemIds: [one], modelId: to }, null, s)).toMatchObject({ ok: true });
	});
});

it('hundreds of random changes leave no booking short, nothing that is out moved, and no label lost', async () => {
	let seed = 7;
	const pick = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) >> 8) % n;
	const models = [await modelId('Lamp', '', s), await modelId('Stand', '', s)], kits = [await newKit('A'), await newKit('B'), await newKit('C')];
	for (const m of models) for (let i = 0; i < 4; i++) await put(m);
	for (const k of kits) for (let i = 0; i < 2; i++) await put(models[i], k);
	const spans: Array<{ m: number; kit: boolean; qty: number; from: number; to: number }> = [];
	for (let i = 0; i < 8; i++) {
		const kit = i % 3 === 0, m = models[pick(2)], qty = 1 + pick(2), from = 24 * (1 + pick(5)), to = from + 24 * (1 + pick(2));
		if (await book(kit ? { kitModelId: kind, qty } : { modelId: m, qty }, from, to)) spans.push({ m: kit ? 0 : m, kit, qty, from, to });
	}
	expect(spans.length).toBeGreaterThan(3);
	const now = await book({ modelId: models[0], qty: 1 }, 0, 12), first = (await get<{ id: number; code: string }>(sql`SELECT id, code FROM items WHERE model_id = ${models[0]} AND kit_id IS NULL ORDER BY id LIMIT 1`, s))!;
	expect(await scanOut(now, first.code, null, new Date(iso()), s)).toMatchObject({ ok: true });
	spans.push({ m: models[0], kit: false, qty: 1, from: 0, to: 12 });
	const need = (m: number, kit: boolean) => Math.max(0, ...spans.map((a) => spans.filter((b) => b.kit === kit && b.m === m && b.from <= a.from && a.from < b.to).reduce((n, b) => n + b.qty, 0)));
	const look = async () => JSON.stringify([await all(sql`SELECT id, code, model_id, kit_id, status, notes FROM items ORDER BY id`, s), await all(sql`SELECT id, status, main_item_id FROM kits ORDER BY id`, s)]);
	const codes = new Set((await all<{ code: string }>(sql`SELECT code FROM items`, s)).map((c) => c.code));
	let done = 0, refused = 0;
	for (let n = 0; n < 300; n++) {
		const ids = (await all<{ id: number }>(sql`SELECT id FROM items WHERE status = 'in_service' ORDER BY id`, s)).map((x) => x.id), it = ids[pick(ids.length)], kit = kits[pick(3)], was = await look();
		const does = pick(10);
		const r = does < 2 ? await replaceItem({ itemId: it, why: pick(2) ? 'retired' : 'lost' }, null, s)
			: does < 5 ? await putInKit({ kitId: kit, itemId: it, move: !!pick(2) }, null, s)
			: does < 7 ? await takeOutOfKit({ kitId: kit, itemId: it }, null, s)
			: does < 9 ? await moveToModel({ itemIds: [it, ids[pick(ids.length)]], modelId: models[pick(2)] }, null, s)
			: await breakUpKit(kit, null, s);
		if (r.ok) done++;
		else {
			refused++;
			expect(await look()).toBe(was);
		}
		const now = await all<{ id: number; code: string; model_id: number; kit_id: number | null; status: string }>(sql`SELECT * FROM items`, s);
		for (const m of models) expect(now.filter((x) => x.model_id === m && !x.kit_id && x.status === 'in_service').length).toBeGreaterThanOrEqual(need(m, false));
		const live = (await all<{ id: number; status: string }>(sql`SELECT id, status FROM kits`, s)).filter((k) => k.status === 'in_service' && now.some((x) => x.kit_id === k.id && x.status === 'in_service'));
		expect(live.length).toBeGreaterThanOrEqual(need(0, true));
		expect(now.find((x) => x.id === first.id)).toMatchObject({ code: first.code, model_id: models[0], kit_id: null, status: 'in_service' });
		for (const c of codes) expect(now.some((x) => x.code === c)).toBe(true);
		for (const x of now) codes.add(x.code);
	}
	expect(done).toBeGreaterThan(40);
	expect(refused).toBeGreaterThan(40);
});
