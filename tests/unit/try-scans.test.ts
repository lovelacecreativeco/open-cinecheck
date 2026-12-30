// Trying a whole case of scans (src/lib/server/try-scans.ts): the answers are the ones scanning would give, and the
// database is byte for byte what it was.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, here, immediate, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut, type ScanResult } from '../../src/lib/server/custody';
import { addCode } from '../../src/lib/server/item-codes';
import type { Plugin } from '../../src/lib/plugin-api';
import { deliverNotice, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { isTrying, tryScans } from '../../src/lib/server/try-scans';
import { freshWhere, onPostgres } from '../fresh-db';

let s: Store;
let person: number;
const now = new Date();
// Bookings here are picked up now: an hour from now is tomorrow after 11 pm, and tomorrow's gear isn't handed out yet.
const at = (h: number) => new Date(now.getTime() + h * 3600_000);

/** Every row of every table, as text. */
async function everything(): Promise<string> {
	const st = await here(s);
	const names = (await st.query<{ n: string }>(onPostgres() ? `SELECT table_name AS n FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1` : `SELECT name AS n FROM sqlite_master WHERE type = 'table' ORDER BY 1`)).map((r) => r.n);
	const out: string[] = [];
	for (const n of names) out.push(n, ...(await st.query(`SELECT * FROM "${n}"`)).map((r) => JSON.stringify(r)).sort());
	return out.join('\n');
}
let seed = 7;
const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-try'));
	useStore(s);
	person = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${now.toISOString()})`, s)).lastInsertRowid;
});

/** A house of loose gear, kits, counted stock and gear out of service, and a booking for some of it. */
async function house(): Promise<{ booking: number; codes: string[] }> {
	const lens = await modelId('Lens', 'Lenses', s), cam = await modelId('Camera', 'Cameras', s), bag = await modelId('Sandbag', 'Grip', s);
	await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 9, code = 'SANDBAG1' WHERE id = ${bag}`, s);
	const kits = [await kitByName('Light kit 1', s), await kitByName('Light kit 2', s)];
	const ids = [...(await addItems(lens, 5, [], null, s)), ...(await addItems(cam, 3, [], null, s)), ...(await addItems(lens, 2, [], kits[0], s)), ...(await addItems(cam, 2, [], kits[1], s))];
	if (rnd(2)) await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${ids[rnd(ids.length)]}`, s);
	await addCode({ itemId: ids[0] }, '04A22B6A115C80', 'nfc', null, s);
	await addCode({ kitId: kits[0] }, 'E28011700000020F1234ABCD', 'rfid', null, s);
	const km = Number((await get<{ k: number }>(sql`SELECT kit_model_id AS k FROM kits WHERE id = ${kits[0]}`, s))!.k);
	const b = await createBooking({ borrowerId: person, pickupAt: at(0), returnAt: at(6), lines: [{ target: { modelId: lens }, qty: 1 + rnd(3) }, { target: { kitModelId: km }, qty: 1 }, ...(rnd(2) ? [{ target: { modelId: bag }, qty: 3 }] : [])], staffId: null }, s);
	if (!b.ok) throw new Error(b.problems[0].message);
	const codes = (await all<{ code: string }>(sql`SELECT code FROM items UNION ALL SELECT code FROM kits`, s)).map((r) => r.code);
	return { booking: b.id, codes: [...codes, 'SANDBAG1', '04:A2:2B:6A:11:5C:80', 'e28011700000020f1234abcd', 'NOBODY', ''] };
}
const said = (r: ScanResult) => ({ ok: r.ok, message: r.message, what: r.ok ? r.what : undefined, held: r.ok ? undefined : r.held });

describe('trying scans', () => {
	it('answers as scanning one by one does, out and back, and changes nothing', async () => {
		let out = 0, no = 0, back = 0;
		for (let round = 0; round < 12; round++) {
			s = await openStore(await freshWhere('cc-try'));
			useStore(s);
			person = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${now.toISOString()})`, s)).lastInsertRowid;
			if (round % 2) await setEnabled('checkout-agreement', true, null, s);
			const h = await house();
			const read = Array.from({ length: 4 + rnd(14) }, () => h.codes[rnd(h.codes.length)]);
			const before = await everything();
			const tried = await tryScans({ way: 'out', bookingId: h.booking }, read, null, now, s);
			expect(await everything()).toBe(before);
			const real: ScanResult[] = [];
			for (const c of read) real.push(await scanOut(h.booking, c, null, now, s));
			expect(tried.map(said)).toEqual(real.map(said));
			for (const r of tried) { if (r.ok) out++; else no++; }

			const mid = await everything();
			const triedIn = await tryScans({ way: 'in', bookingId: h.booking }, read, null, at(2), s);
			expect(await everything()).toBe(mid);
			const realIn: ScanResult[] = [];
			for (const c of read) realIn.push(await scanIn(c, null, { bookingId: h.booking, now: at(2) }, s));
			expect(triedIn.map(said)).toEqual(realIn.map(said));
			back += triedIn.filter((r) => r.ok).length;
		}
		// The rounds did reach both answers.
		expect(out).toBeGreaterThan(10);
		expect(no).toBeGreaterThan(10);
		expect(back).toBeGreaterThan(5);
	});
	it('sends no notice while it is only a try: a message can’t be taken back', async () => {
		const h = await house();
		const sent: string[] = [];
		const bell = { id: 'bell', name: 'Bell', description: 'Tells staff.', version: 1, migrations: [], hooks: { beforeCheckout: async () => { await deliverNotice({ role: 'staff', title: 'Going out', href: '/', kind: 'x' }, null, s); return { ok: true }; } }, deliverNotice: async (_c: unknown, n: { title: string }) => { sent.push(n.title); return { ok: true, delivered: 1 }; } } as unknown as Plugin;
		setPluginSource(() => [bell]);
		expect(await setEnabled('bell', true, null, s)).toBe(true);
		await tryScans({ way: 'out', bookingId: h.booking }, h.codes, null, now, s);
		expect(sent).toEqual([]);
		for (const c of h.codes) await scanOut(h.booking, c, null, now, s);
		expect(sent.length).toBeGreaterThan(0);
	});
	it('refuses to run inside a transaction, where it would undo somebody else’s work', async () => {
		const h = await house();
		await expect(immediate(() => tryScans({ way: 'out', bookingId: h.booking }, h.codes, null, now, s), s)).rejects.toThrow('outside a transaction');
	});
	it('says it is a try only while it is one, and a case of 200 is quick', async () => {
		const lens = await modelId('Lens', 'Lenses', s);
		await addItems(lens, 200, [], null, s);
		const b = await createBooking({ borrowerId: person, pickupAt: at(0), returnAt: at(6), lines: [{ target: { modelId: lens }, qty: 200 }], staffId: null }, s);
		if (!b.ok) throw new Error(b.problems[0].message);
		const codes = (await all<{ code: string }>(sql`SELECT code FROM items`, s)).map((r) => r.code);
		const t = performance.now();
		const r = await tryScans({ way: 'out', bookingId: b.id }, codes, null, now, s);
		const ms = performance.now() - t;
		expect(r.every((x) => x.ok)).toBe(true);
		expect(isTrying()).toBe(false);
		console.log(`200 tried in ${Math.round(ms)} ms`);
		expect(ms).toBeLessThan(onPostgres() ? 20_000 : 5000); // every question to Postgres crosses a network
	});
});
