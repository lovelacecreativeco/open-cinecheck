// What a kit should hold: the list, what most kits hold, how each compares, and the word at the counter. Compared on
// random kits with a plain count done here.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { modelId } from '../../src/lib/server/catalog';
import { scanOut } from '../../src/lib/server/custody';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { checkKits, contentsOf, pieceWords, setContents, shortNote, usualContents } from '../../src/lib/server/kit-contents';
import { scanNotes, setPluginSource } from '../../src/lib/server/plugins';
import { freshWhere } from '../fresh-db';

let s: Store, kind = 0;
const now = () => new Date().toISOString();
const model = async (name: string) => (await modelId(name, '', s));
const newKit = async (name: string) => Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${kind}, ${`K${name}`}, ${name}, ${now()})`, s)).lastInsertRowid);
let made = 0;
const put = async (kit: number | null, m: number, n = 1, status = 'in_service') => {
	const ids: number[] = [];
	for (let i = 0; i < n; i++) ids.push(Number((await run(sql`INSERT INTO items (model_id, code, status, kit_id, created_at) VALUES (${m}, ${`T${made++}`}, ${status}, ${kit}, ${now()})`, s)).lastInsertRowid));
	return ids;
};

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-kitc'));
	useStore(s);
	setPluginSource(() => []);
	kind = Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Mic kit', ${now()})`, s)).lastInsertRowid);
});

describe('what a kit should hold', () => {
	it('says what is short and what is extra, and nothing while there is no list', async () => {
		const lav = await model('Lav mic'), boom = await model('Boom pole'), cable = await model('XLR cable'), a = await newKit('A');
		await put(a, lav, 1);
		await put(a, cable, 2);
		expect(await checkKits([a], s)).toEqual({});
		expect(await shortNote(a, s)).toBeNull();
		expect(await setContents(kind, [{ modelId: lav, qty: 2 }, { modelId: boom, qty: 1 }], null, s)).toEqual({ ok: true, changed: true });
		expect(await checkKits([a], s)).toEqual({ [a]: { matches: false, short: [{ modelId: boom, model: 'Boom pole', qty: 1 }, { modelId: lav, model: 'Lav mic', qty: 1 }], extra: [{ modelId: cable, model: 'XLR cable', qty: 2 }] } });
		expect(await shortNote(a, s)).toBe('A is short of what it should hold: 1 × Boom pole, 1 × Lav mic.');
		// In maintenance it still belongs to the kit (the page says that by itself); lost or retired, it is gone.
		await put(a, lav, 1, 'maintenance');
		const [pole] = await put(a, boom, 1, 'lost');
		expect((await checkKits([a], s))[a].short.map((x) => x.model)).toEqual(['Boom pole']);
		await run(sql`UPDATE items SET status = 'in_service' WHERE id = ${pole}`, s);
		await run(sql`UPDATE items SET kit_id = NULL WHERE model_id = ${cable}`, s);
		expect(await checkKits([a], s)).toEqual({ [a]: { matches: true, short: [], extra: [] } });
		// An empty kit lacks everything; an emptied list compares nothing.
		const b = await newKit('B');
		expect((await checkKits([a, b], s))[b].short).toHaveLength(2);
		await setContents(kind, [], null, s);
		expect(await checkKits([a, b], s)).toEqual({});
	});
	it('refuses what can’t be on it, and then changes nothing', async () => {
		const lav = await model('Lav mic'), tape = await model('Tape');
		await run(sql`UPDATE models SET tracking = 'bulk' WHERE id = ${tape}`, s);
		await setContents(kind, [{ modelId: lav, qty: 2 }], null, s);
		for (const bad of [[{ modelId: lav, qty: 0 }], [{ modelId: lav, qty: 1.5 }], [{ modelId: lav, qty: 1000 }], [{ modelId: 999, qty: 1 }], [{ modelId: lav, qty: 1 }, { modelId: lav, qty: 1 }], [{ modelId: lav, qty: 5 }, { modelId: tape, qty: 1 }]])
			expect(await setContents(kind, bad, null, s)).toMatchObject({ ok: false });
		expect(await setContents(999, [], null, s)).toMatchObject({ ok: false });
		expect((await contentsOf(kind, s)).map((c) => c.qty)).toEqual([2]);
		expect(await setContents(kind, [{ modelId: lav, qty: 2 }], null, s)).toEqual({ ok: true, changed: false });
		expect(await all(sql`SELECT id FROM audit_log WHERE action = 'kit_contents'`, s)).toHaveLength(1);
	});
	it('on random kits: agrees with a plain count, moves nothing, and what most hold is what more than half hold', async () => {
		let seed = 11;
		const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
		const models: number[] = [];
		for (let i = 0; i < 6; i++) models.push(await model(`Thing ${i}`));
		const kits: number[] = [], truth = new Map<number, number[]>();
		for (let k = 0; k < 9; k++) {
			const id = await newKit(`Kit ${k}`), has: number[] = [];
			for (const m of models) { const n = rnd(4); has.push(n); await put(id, m, n); }
			kits.push(id);
			truth.set(id, has);
		}
		const before = JSON.stringify(await all(sql`SELECT id, kit_id, status FROM items ORDER BY id`, s));
		for (let round = 0; round < 12; round++) {
			const want = models.map(() => rnd(4));
			await setContents(kind, models.flatMap((m, i) => (want[i] ? [{ modelId: m, qty: want[i] }] : [])), null, s);
			const got = await checkKits(kits, s);
			if (want.every((n) => !n)) { expect(got).toEqual({}); continue; }
			for (const k of kits) {
				const has = truth.get(k)!, diff = models.map((m, i) => [m, has[i] - want[i]] as const);
				expect(Object.fromEntries(got[k].short.map((x) => [x.modelId, x.qty]))).toEqual(Object.fromEntries(diff.filter(([, d]) => d < 0).map(([m, d]) => [m, -d])));
				expect(Object.fromEntries(got[k].extra.map((x) => [x.modelId, x.qty]))).toEqual(Object.fromEntries(diff.filter(([, d]) => d > 0)));
				expect(got[k].matches).toBe(diff.every(([, d]) => d === 0));
			}
		}
		const usual = await usualContents(kind, s);
		expect(usual.kits).toBe(kits.length);
		const by = new Map(usual.contents.map((c) => [c.modelId, c.qty]));
		models.forEach((m, i) => {
			const n = by.get(m) ?? 0, atLeast = (q: number) => [...truth.values()].filter((h) => h[i] >= q).length;
			if (n) expect(atLeast(n) * 2).toBeGreaterThan(kits.length);
			expect(atLeast(n + 1) * 2).toBeLessThanOrEqual(kits.length);
		});
		expect(JSON.stringify(await all(sql`SELECT id, kit_id, status FROM items ORDER BY id`, s))).toBe(before);
	});
	it('a short kit still goes out, with a word about it; coming back says nothing', async () => {
		const lav = await model('Lav mic'), a = await newKit('Mic kit 1'), items = await put(a, lav, 1);
		await setContents(kind, [{ modelId: lav, qty: 2 }], null, s);
		const who = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', ${now()})`, s)).lastInsertRowid);
		const t = Date.now(), at = (h: number) => new Date(t + h * 3600_000).toISOString();
		const b = Number((await run(sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, status, created_at) VALUES (${who}, ${at(-1)}, ${at(5)}, 'reserved', ${now()})`, s)).lastInsertRowid);
		await run(sql`INSERT INTO booking_lines (booking_id, kit_model_id, qty) VALUES (${b}, ${kind}, 1)`, s);
		const code = (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${a}`, s))!.code;
		const r = await scanOut(b, code, null, new Date(), s);
		expect(r).toMatchObject({ ok: true, gear: { kitId: a, itemIds: items } });
		expect(await scanNotes({ way: 'out', bookingId: b, itemIds: items, kitId: a }, s)).toEqual(['Mic kit 1 is short of what it should hold: 1 × Lav mic.']);
		expect(await scanNotes({ way: 'in', bookingId: b, itemIds: items, kitId: a }, s)).toEqual([]);
	});
	it('a long list is cut in words, never silently', () => {
		const l = [1, 2, 3, 4, 5, 6].map((n) => ({ modelId: n, model: `M${n}`, qty: n }));
		expect(pieceWords(l)).toBe('1 × M1, 2 × M2, 3 × M3, 4 × M4 and 2 more things');
		expect(pieceWords(l.slice(0, 5))).toBe('1 × M1, 2 × M2, 3 × M3, 4 × M4 and 1 more thing');
		expect(pieceWords(l.slice(0, 1))).toBe('1 × M1');
	});
});
