// A booking's lists (src/lib/server/gear-lists.ts): what to pull, what went out, what is still out. And what to keep at
// the counter because it goes out again the same day (turnaround.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { countBack, countOut, createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { gearList, listPdf, listSpec, listTable, nothingOn, setListValues, type GearList } from '../../src/lib/server/gear-lists';
import { setGroupBy } from '../../src/lib/server/gear-groups';
import { keepAtCounter } from '../../src/lib/server/turnaround';
import { locationId, moveLocation } from '../../src/lib/server/locations';
import { DEFAULT_TERMS } from '../../src/lib/terms';
import { setZone } from '../../src/lib/format';
import { freshWhere } from '../fresh-db';

let s: Store, who: number;
const NOW = new Date('2026-12-10T17:00:00Z');
const at = (h: number) => new Date(NOW.getTime() + h * 3600_000);
afterEach(() => vi.useRealTimers());
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: NOW });
	setZone('UTC');
	s = await openStore(await freshWhere('cc-lists'));
	useStore(s);
	who = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Avery Example', 'a@example.org', ${NOW.toISOString()})`, s)).lastInsertRowid);
});
type Line = Parameters<typeof createBooking>[0]['lines'][number];
async function book(lines: Line[], from = 0, to = 48): Promise<number> {
	const r = await createBooking({ borrowerId: who, pickupAt: at(from), returnAt: at(to), lines, staffId: null }, s);
	if (!r.ok) throw new Error(r.problems.map((p) => p.message).join(' '));
	return r.id;
}
const code = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
const worth = (entity: 'item' | 'model', id: number, cents: number) =>
	run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) SELECT 'core', 'value', ${entity}, id, created_at, ${String(cents)} FROM ${sql.table(entity === 'item' ? 'items' : 'models')} WHERE id = ${id}`, s);
/** A kit of these items: its main one first. */
async function kitOf(name: string, label: string, items: number[], kind?: number): Promise<{ id: number; kind: number }> {
	const k = kind ?? Number((await run(sql`INSERT INTO kit_models (name, created_at) VALUES (${name}, ${NOW.toISOString()})`, s)).lastInsertRowid);
	const id = Number((await run(sql`INSERT INTO kits (kit_model_id, code, name, main_item_id, created_at) VALUES (${k}, ${label}, ${name}, ${items[0]}, ${NOW.toISOString()})`, s)).lastInsertRowid);
	for (const i of items) await run(sql`UPDATE items SET kit_id = ${id} WHERE id = ${i}`, s);
	return { id, kind: k };
}
const bulk = async (name: string, cat: string, n: number) => {
	const id = await modelId(name, cat, s);
	await run(sql`UPDATE models SET tracking = 'bulk', on_hand = ${n}, code = ${name.slice(0, 3).toUpperCase() + '-ALL'} WHERE id = ${id}`, s);
	return id;
};
const flat = (l: GearList | null) => l!.groups.flatMap((g) => g.rows.map((r) => `${g.name}: ${r.qty} ${r.name}`));
const out = async (b: number, c: string, now = NOW) => { const r = await scanOut(b, c, null, now, s); if (!r.ok) throw new Error(r.message); };

describe('the pull list', () => {
	it('says what is still to go, grouped, with where it lives and codes on the shelf, in walking order', async () => {
		const cam = await modelId('Camera', 'Camera', s), stand = await modelId('C-stand', 'Grip', s);
		const cams = await addItems(cam, 2, [], null, s), stands = await addItems(stand, 8, [], null, s);
		const vault = (await locationId('Vault', null, s))!, cage = (await locationId('Cage', null, s))!;
		await run(sql`UPDATE items SET location_id = ${vault} WHERE id IN (${sql.join([...cams, ...stands.slice(0, 2)])})`, s);
		await run(sql`UPDATE items SET location_id = ${cage} WHERE id IN (${sql.join(stands.slice(2))})`, s);
		await moveLocation(vault, true, null, s); // walked before the cage, whatever the alphabet says
		const b = await book([{ target: { modelId: stand }, qty: 7 }, { target: { modelId: cam }, qty: 1 }]);
		const l = (await gearList(b, 'pull', { now: NOW }, s))!;
		expect(flat(l)).toEqual(['Camera: 1 Camera', 'Grip: 7 C-stand']);
		const row = l.groups[1].rows[0];
		const codes = [];
		for (const i of stands) codes.push(await code(i));
		expect(row.codes).toEqual([...codes.slice(0, 2).sort(), ...codes.slice(2).sort()].slice(0, 5));
		expect(row.where).toBe('Vault; Cage');
		expect(row.notes).toEqual(['3 more on the shelf']);
		expect(l.pieces).toBe(8);
		expect(l.value_cents).toBeNull();
		await out(b, await code(cams[0]));
		expect(flat(await gearList(b, 'pull', { now: NOW }, s))).toEqual(['Grip: 7 C-stand']);
	});
	it('says when the shelf has too few and which booking brings one back first', async () => {
		const cam = await modelId('Camera', 'Camera', s), [a, c] = await addItems(cam, 2, [], null, s);
		const first = await book([{ target: { modelId: cam }, qty: 1 }], 0, 4);
		await out(first, await code(a));
		const b = await book([{ target: { modelId: cam }, qty: 2 }], 5, 30);
		const [r] = (await gearList(b, 'pull', { now: NOW }, s))!.groups[0].rows;
		expect(r.codes).toEqual([await code(c)]);
		expect(r.notes).toEqual([`Only 1 on the shelf. Back first: booking #${first}, Thu, Dec 10, 9 PM.`]);
	});
	it('a kit says what is in it when they all hold the same, and nothing when they differ', async () => {
		const cam = await modelId('Camera', 'Camera', s), bat = await modelId('Battery', 'Camera', s);
		const [c1, c2] = await addItems(cam, 2, [], null, s), bats = await addItems(bat, 4, [], null, s);
		const k = await kitOf('Camera kit', 'KIT-1', [c1, bats[0], bats[1]]);
		await kitOf('Camera kit', 'KIT-2', [c2, bats[2], bats[3]], k.kind);
		const b = await book([{ target: { kitModelId: k.kind }, qty: 1 }]);
		const row = (await gearList(b, 'pull', { now: NOW }, s))!.groups[0].rows[0];
		expect(row).toMatchObject({ kit: true, codes: ['KIT-1', 'KIT-2'], inside: [{ name: 'Battery', qty: 2 }, { name: 'Camera', qty: 1 }] });
		await run(sql`UPDATE items SET kit_id = NULL WHERE id = ${bats[3]}`, s);
		expect((await gearList(b, 'pull', { now: NOW }, s))!.groups[0].rows[0].inside).toEqual([]);
	});
	it('a returned booking has nothing to pull, and says so', async () => {
		const cam = await modelId('Camera', 'Camera', s), [a] = await addItems(cam, 1, [], null, s);
		const b = await book([{ target: { modelId: cam }, qty: 1 }]);
		await out(b, await code(a));
		await scanIn(await code(a), null, { now: at(1) }, s);
		const l = (await gearList(b, 'pull', { now: at(2) }, s))!;
		expect(l.groups).toEqual([]);
		expect(listSpec(l, { terms: { ...DEFAULT_TERMS, booking: 'Rental' }, currency: 'USD', now: NOW }).intro).toBe('Nothing is left to get ready for this rental.');
		expect(nothingOn.pull).toContain('booking');
		expect(await gearList(9999, 'pull', {}, s)).toBeNull();
	});
});

describe('the checkout and still-out lists', () => {
	it('kits with what is in them, serials on lines of their own, the rest together, counted stock, values', async () => {
		const cam = await modelId('Camera', 'Camera', s), bat = await modelId('Battery', 'Camera', s), stand = await modelId('C-stand', 'Grip', s), bag = await bulk('Sandbag', 'Grip', 30);
		const [c] = await addItems(cam, 1, ['SN-77'], null, s), bats = await addItems(bat, 2, [], null, s), stands = await addItems(stand, 3, [], null, s);
		await worth('model', stand, 15000); await worth('item', c, 500000); await worth('model', bag, 2000);
		const k = await kitOf('Camera kit', 'KIT-1', [c, ...bats]);
		const b = await book([{ target: { kitModelId: k.kind }, qty: 1 }, { target: { modelId: stand }, qty: 3 }, { target: { modelId: bag }, qty: 10 }]);
		await out(b, 'KIT-1');
		for (const x of stands) await out(b, await code(x));
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${b} AND model_id = ${bag}`, s))!.id;
		expect((await countOut(b, line, 10, null, null, NOW, s)).ok).toBe(true);
		const l = (await gearList(b, 'out', { now: NOW }, s))!;
		expect(flat(l)).toEqual(['Camera: 1 Camera kit', 'Grip: 3 C-stand', 'Grip: 10 Sandbag']);
		expect(l.groups[0].rows[0].inside.map((p) => [p.name, p.qty, p.serial, p.value_cents])).toEqual([['Camera', 1, 'SN-77', 500000], ['Battery', 2, '', null]]);
		expect(l.pieces).toBe(3 + 3 + 10);
		expect(l.value_cents).toBe(500000 + 3 * 15000 + 10 * 2000);
		const t = listTable(l, 'USD');
		expect(t.columns.map((x) => x.label)).toEqual(['', 'Qty', 'Item', 'Code', 'Serial', 'Value']);
		expect(t.rows[0]).toEqual({ group: 'Camera', value: '3 pieces' });
		expect(t.totals?.at(-1)).toEqual({ label: 'Value (some not known)', value: '$5,650.00', strong: true });
		await setListValues(false, s);
		expect((await gearList(b, 'out', { now: NOW }, s))!.value_cents).toBeNull();
		expect(listTable((await gearList(b, 'out', { now: NOW }, s))!, 'USD').columns.map((x) => x.label)).not.toContain('Value');
		const pdf = await listPdf(l, { now: NOW }, s);
		expect(pdf.ok && pdf.filename).toBe(`checkout-list-${b}.pdf`);
	});
	it('the checkout list says what came back, and its value is what this person still holds', async () => {
		const cam = await modelId('Camera', 'Camera', s);
		await worth('model', cam, 100000);
		const two = await addItems(cam, 2, [], null, s), b = await book([{ target: { modelId: cam }, qty: 2 }]);
		for (const id of two) await out(b, await code(id));
		await scanIn(await code(two[0]), null, { now: at(1) }, s);
		const l = (await gearList(b, 'out', { now: at(2) }, s))!, t = listTable(l, 'USD');
		expect([l.pieces, l.pieces_back, l.value_cents, l.value_complete]).toEqual([2, 1, 100000, true]);
		expect(t.totals).toEqual([{ label: 'Handed over', value: '2, 1 back already', strong: false }, { label: 'Total value', value: '$1,000.00', strong: true }]);
		expect((await gearList(b, 'due', { now: at(2) }, s))!.pieces_back).toBe(0);
	});
	it('what came back is off the still-out list and marked on the checkout list; late says how late', async () => {
		const cam = await modelId('Camera', 'Camera', s), items = await addItems(cam, 2, [], null, s);
		const b = await book([{ target: { modelId: cam }, qty: 2 }], 0, 5);
		for (const i of items) await out(b, await code(i));
		await scanIn(await code(items[0]), null, { now: at(1) }, s);
		const due = (await gearList(b, 'due', { now: at(5 + 72) }, s))!;
		expect(due.groups[0].rows.map((r) => r.codes)).toEqual([[await code(items[1])]]);
		expect(listSpec(due, { terms: DEFAULT_TERMS, currency: 'USD', now: at(5 + 72) }).stamp).toEqual({ text: '3 days late', tone: 'danger' });
		const went = (await gearList(b, 'out', { now: at(2) }, s))!;
		expect(went.groups[0].rows.map((r) => [r.codes[0], r.notes])).toEqual([[await code(items[1]), []], [await code(items[0]), ['Back already']]]);
		expect(listSpec(went, { terms: DEFAULT_TERMS, currency: 'USD', now: at(2) }).stamp).toBeUndefined();
		// Late: the pull list says that nothing more goes out; on time, it says nothing about it.
		await run(sql`UPDATE booking_lines SET qty = 3 WHERE booking_id = ${b}`, s);
		const pull = async (h: number) => listSpec((await gearList(b, 'pull', { now: at(h) }, s))!, { terms: DEFAULT_TERMS, currency: 'USD', now: at(h) });
		expect((await pull(2)).intro).toBeUndefined();
		expect((await pull(6)).intro).toBe('The return time has passed. Nothing more goes out until it is changed.');
		expect((await pull(6)).table).toBeDefined();
	});
	it('a checkout list signed for before everything went out says how many are still to go', async () => {
		const cam = await modelId('Camera', 'Camera', s), [a, c] = await addItems(cam, 3, [], null, s);
		const b = await book([{ target: { modelId: cam }, qty: 3 }]);
		await out(b, await code(a));
		const l = (await gearList(b, 'out', { now: NOW }, s))!;
		expect([l.pieces, l.to_go]).toEqual([1, 2]);
		expect(listTable(l, 'USD').totals).toContainEqual({ label: 'Still to go out', value: '2' });
		for (const k of ['pull', 'due', 'booked'] as const) expect((await gearList(b, k, { now: NOW }, s))!.to_go).toBe(0);
		await out(b, await code(c));
		await out(b, (await all<{ code: string }>(sql`SELECT code FROM items WHERE model_id = ${cam} ORDER BY id DESC LIMIT 1`, s))[0].code);
		const whole = (await gearList(b, 'out', { now: NOW }, s))!;
		expect(whole.to_go).toBe(0);
		expect(JSON.stringify(listTable(whole, 'USD').totals)).not.toContain('Still to go');
	});
	it('a pull list says which things have no location, once any has one; what is in a kit is said apart', async () => {
		const cam = await modelId('Camera', 'Camera', s), stand = await modelId('Stand', 'Camera', s), bat = await modelId('Battery, 98 Wh', 'Camera', s), body = await modelId('Body', 'Camera', s);
		const [x] = await addItems(cam, 1, [], null, s);
		await addItems(stand, 1, [], null, s);
		const k = await kitOf('Camera kit', 'KIT-1', [...await addItems(body, 1, [], null, s), ...await addItems(bat, 2, [], null, s)]);
		const b = await book([{ target: { modelId: cam }, qty: 1 }, { target: { modelId: stand }, qty: 1 }, { target: { kitModelId: k.kind }, qty: 1 }]);
		const where = async () => { const t = listTable((await gearList(b, 'pull', { now: NOW }, s))!, 'USD'), n = t.columns.findIndex((c) => c.label === 'Where'); return n < 0 ? null : t.rows.flatMap((r) => ('cells' in r ? [r.cells[n]] : [])); };
		expect(await where()).toBeNull();
		await run(sql`UPDATE items SET location_id = ${(await locationId('Cage', null, s))!} WHERE id = ${x}`, s);
		expect(await where()).toEqual(['Cage', 'No location', 'No location']);
		const kit = listTable((await gearList(b, 'pull', { now: NOW }, s))!, 'USD').rows.find((r) => 'cells' in r && r.cells.includes('Camera kit')) as { sub: string[] };
		expect(kit.sub).toContain('In it: 2 × Battery, 98 Wh; Body');
	});
	it('grouped by place: the place stands over the gear even when it is the only one, and every place of a line is said', async () => {
		await setGroupBy('location', s);
		const cam = await modelId('Camera', 'Camera', s), stand = await modelId('Stand', 'Grip', s), bag = await bulk('Sandbag', 'Grip', 30);
		const cams = await addItems(cam, 2, [], null, s), [post] = await addItems(stand, 1, [], null, s);
		const vault = (await locationId('Vault, back room', null, s))!, cage = (await locationId('Cage', null, s))!;
		await run(sql`UPDATE items SET location_id = ${cage} WHERE id = ${cams[0]}`, s);
		await run(sql`UPDATE items SET location_id = ${vault} WHERE id = ${cams[1]}`, s);
		const table = async (id: number) => listTable((await gearList(id, 'pull', { now: NOW }, s))!, 'USD');
		const one = await table(await book([{ target: { modelId: cam }, qty: 1 }]));
		expect(one.rows[0]).toEqual({ group: 'Cage', value: '1 piece' });
		const two = await table(await book([{ target: { modelId: cam }, qty: 2 }, { target: { modelId: bag }, qty: 4 }, { target: { modelId: stand }, qty: 1 }], 72, 96));
		expect(two.columns.map((c) => c.label)).not.toContain('Where');
		const at0 = two.rows.find((r) => 'cells' in r && r.cells.includes('Camera')) as { sub: string[] };
		expect(at0.sub.some((x) => /^In (Cage; Vault, back room|Vault, back room; Cage)$/.test(x))).toBe(true);
		expect(two.rows.filter((r) => 'group' in r).map((r) => (r as { group: string }).group)).toEqual(['Cage', 'No location']);
		expect((two.rows.find((r) => 'cells' in r && r.cells.includes('Sandbag')) as { sub: string[] }).sub).toContain('Counted stock');
		expect(post).toBeGreaterThan(0);
	});
	it('a field of the program’s own that is called Location does not hide where gear is kept', async () => {
		const cam = await modelId('Camera', 'Camera', s), [a] = await addItems(cam, 1, [], null, s);
		await run(sql`UPDATE items SET location_id = ${(await locationId('Cage', null, s))!} WHERE id = ${a}`, s);
		const l = (await gearList(await book([{ target: { modelId: cam }, qty: 1 }]), 'pull', { now: NOW }, s))!;
		expect(listTable({ ...l, grouped_by: 'Location' }, 'USD').columns.map((c) => c.label)).toContain('Where');
		expect(listTable({ ...l, by_location: true }, 'USD').columns.map((c) => c.label)).not.toContain('Where');
	});
	it('gear that is out now still says where it is kept, and counted stock is not said to have no place', async () => {
		const cam = await modelId('Camera', 'Camera', s), bag = await bulk('Sandbag', 'Grip', 30), [a] = await addItems(cam, 1, [], null, s);
		const k = await kitOf('Sound kit', 'KIT-9', await addItems(await modelId('Mixer', 'Sound', s), 1, [], null, s));
		await run(sql`UPDATE items SET location_id = ${(await locationId('Cage', null, s))!}`, s);
		const first = await book([{ target: { modelId: cam }, qty: 1 }, { target: { kitModelId: k.kind }, qty: 1 }], 0, 4);
		await out(first, await code(a)); await out(first, 'KIT-9');
		const t = listTable((await gearList(await book([{ target: { modelId: cam }, qty: 1 }, { target: { modelId: bag }, qty: 2 }, { target: { kitModelId: k.kind }, qty: 1 }], 5, 30), 'pull', { now: NOW }, s))!, 'USD');
		const n = t.columns.findIndex((c) => c.label === 'Where');
		expect(t.rows.flatMap((r) => ('cells' in r ? [[r.cells[2], r.cells[n]]] : []))).toEqual(expect.arrayContaining([['Camera', 'Cage'], ['Sandbag', 'Counted stock'], ['Sound kit', 'Cage']]));
	});
	it('booked gear: a kit is worth its pieces when every kit of the kind is, and a sum that leaves something out says so', async () => {
		const cam = await modelId('Camera', 'Camera', s), bat = await modelId('Battery', 'Camera', s), stand = await modelId('Stand', 'Grip', s);
		const cams = await addItems(cam, 2, [], null, s), bats = await addItems(bat, 2, [], null, s);
		await addItems(stand, 1, [], null, s);
		await worth('model', cam, 100000); await worth('model', bat, 5000);
		const k = await kitOf('Camera kit', 'KIT-1', [cams[0], bats[0]]);
		await kitOf('Camera kit', 'KIT-2', [cams[1], bats[1]], k.kind);
		const b = await book([{ target: { kitModelId: k.kind }, qty: 2 }]);
		const sum = async (id = b) => { const l = (await gearList(id, 'booked', { now: NOW }, s))!; return [l.value_cents, l.value_complete, listTable(l, 'USD').totals?.at(-1)]; };
		expect(await sum()).toEqual([210000, true, { label: 'Total value', value: '$2,100.00', strong: true }]);
		const more = await book([{ target: { kitModelId: k.kind }, qty: 1 }, { target: { modelId: stand }, qty: 1 }], 72, 96);
		expect(await sum(more)).toEqual([105000, false, { label: 'Value (some not known)', value: '$1,050.00', strong: true }]);
		// The kits differ now: nobody can say which goes, so the line has no value and the sum doesn't pretend.
		await worth('item', cams[1], 300000);
		expect(await sum()).toEqual([null, false, { label: 'In all', value: '2', strong: true }]);
	});
	it('what is still to go is said in kits and pieces, as what went is', async () => {
		const cam = await modelId('Camera', 'Camera', s), [a] = await addItems(cam, 2, [], null, s);
		const k = await kitOf('Sound kit', 'KIT-9', await addItems(await modelId('Mixer', 'Sound', s), 3, [], null, s));
		const b = await book([{ target: { modelId: cam }, qty: 2 }, { target: { kitModelId: k.kind }, qty: 1 }]);
		await out(b, await code(a));
		const l = (await gearList(b, 'out', { now: NOW }, s))!;
		expect([l.to_go, l.kits_to_go]).toEqual([2, 1]);
		expect(listTable(l, 'USD').totals).toContainEqual({ label: 'Still to go out', value: '1 piece, 1 kit' });
	});
	it('a kit with no main item and as many of two things goes by the one put in first', async () => {
		const [body] = await addItems(await modelId('Body', 'Camera', s), 1, [], null, s), [bag] = await addItems(await modelId('Bag', 'Accessories', s), 1, [], null, s);
		const k = await kitOf('Camera kit', 'KIT-1', [body, bag]);
		await run(sql`UPDATE kits SET main_item_id = NULL`, s);
		expect(flat(await gearList(await book([{ target: { kitModelId: k.kind }, qty: 1 }]), 'pull', { now: NOW }, s))).toEqual(['Camera: 1 Camera kit']);
	});
	it('no note, email or phone of the borrower is on any of them', async () => {
		await run(sql`UPDATE borrowers SET phone = '555-0100' WHERE id = ${who}`, s);
		const cam = await modelId('Camera', 'Camera', s), [a] = await addItems(cam, 1, [], null, s);
		const b = await book([{ target: { modelId: cam }, qty: 1 }]);
		await run(sql`UPDATE bookings SET note = 'owes a lens' WHERE id = ${b}`, s);
		await run(sql`UPDATE items SET notes = 'scratched, do not lend to Avery' WHERE id = ${a}`, s);
		await out(b, await code(a));
		for (const k of ['pull', 'out', 'due'] as const) {
			const said = JSON.stringify(listSpec((await gearList(b, k, { now: NOW }, s))!, { terms: DEFAULT_TERMS, currency: 'USD', now: NOW }));
			for (const secret of ['owes', 'scratched', '555', 'a@example.org']) expect(said).not.toContain(secret);
		}
	});

	/** What custody itself says about a booking: the pieces that went, the ones that are out, and the counted ones. */
	const truth = async (b: number, open: boolean) => {
		const items = (await all<{ code: string }>(sql`SELECT DISTINCT i.code FROM assignments a JOIN items i ON i.id = a.item_id WHERE a.booking_id = ${b} ${open ? sql`AND a.in_at IS NULL` : sql``}`, s)).map((r) => r.code).sort();
		const counted = Number((await get<{ n: number }>(sql`SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) AS n FROM bulk_moves WHERE booking_id = ${b}`, s))!.n);
		return { items, counted };
	};
	it('random hand-overs: every piece that went out is on the checkout list once, and what is out is on the still-out list once', async () => {
		let seed = 7;
		const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor(seed / 256) % n);
		const cam = await modelId('Camera', 'Camera', s), stand = await modelId('Stand', 'Grip', s), bat = await modelId('Battery', 'Camera', s), bag = await bulk('Sandbag', 'Grip', 50);
		const cams = await addItems(cam, 6, ['A1', 'A2', 'A3'], null, s), stands = await addItems(stand, 6, [], null, s), bats = await addItems(bat, 4, [], null, s);
		const k = await kitOf('Kit', 'KIT-1', [cams[4], bats[0], bats[1]]);
		await kitOf('Kit', 'KIT-2', [cams[5], bats[2], bats[3]], k.kind);
		const b = await book([{ target: { modelId: cam }, qty: 4 }, { target: { modelId: stand }, qty: 6 }, { target: { kitModelId: k.kind }, qty: 2 }, { target: { modelId: bag }, qty: 20 }]);
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${b} AND model_id = ${bag}`, s))!.id;
		const codes = ['KIT-1', 'KIT-2'];
		for (const i of [...cams.slice(0, 4), ...stands]) codes.push(await code(i));
		for (const i of [...bats, ...cams.slice(4)]) codes.push(await code(i));
		const shown = (l: GearList) => {
			const rows = l.groups.flatMap((g) => g.rows);
			return { items: rows.flatMap((r) => (r.kit ? r.inside : r.counted ? [] : [r])).flatMap((r) => r.codes).sort(), counted: rows.filter((r) => r.counted).reduce((n, r) => n + r.qty, 0), said: rows.flatMap((r) => (r.kit ? r.inside : [r])).reduce((n, r) => n + r.qty, 0) };
		};
		for (let i = 0; i < 60; i++) {
			const now = at(i / 100), c = codes[rnd(codes.length)];
			if (rnd(5) === 0) await countOut(b, line, 1 + rnd(5), null, null, now, s);
			else if (rnd(6) === 0) await countBack(b, line, null, { back: 1 + rnd(3), missing: 0, damaged: 0 }, null, now, s);
			else if (rnd(2)) await scanOut(b, c, null, now, s);
			else await scanIn(c, null, { now }, s);
			if ((await get<{ status: string }>(sql`SELECT status FROM bookings WHERE id = ${b}`, s))!.status === 'returned') break;
			const due = (await gearList(b, 'due', { now }, s))!, went = (await gearList(b, 'out', { now }, s))!;
			const open = await truth(b, true), ever = await truth(b, false);
			expect(shown(due), `step ${i}, still out`).toMatchObject(open);
			expect(shown(went).items, `step ${i}, went out`).toEqual(ever.items);
			expect(due.pieces).toBe(shown(due).said);
			expect(went.pieces).toBe(shown(went).said);
		}
		expect((await truth(b, false)).items.length).toBeGreaterThan(8);
	});
	it('hundreds of pieces, long names and other alphabets make a file', async () => {
		const m = await modelId('Кинокамера с очень длинным названием, которое не помещается в одну строку списка', 'Камеры', s);
		const items = await addItems(m, 600, Array.from({ length: 600 }, (_, i) => `SN-${i}`), null, s);
		const b = await book([{ target: { modelId: m }, qty: 600 }]);
		const l = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${b}`, s))!.id;
		for (let i = 0; i < items.length; i += 100) await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at) VALUES ${sql.join(items.slice(i, i + 100).map((x) => sql`(${b}, ${l}, ${x}, ${NOW.toISOString()})`))}`, s);
		const list = (await gearList(b, 'out', { now: NOW }, s))!;
		expect(list.pieces).toBe(600);
		expect((await listPdf(list, { now: NOW }, s)).ok).toBe(true);
	});
});

describe('keep at the counter', () => {
	it('only what the shelf is short of for a pickup the same day, from the booking that brings it back first', async () => {
		const cam = await modelId('Camera', 'Camera', s), items = await addItems(cam, 3, [], null, s);
		const early = await book([{ target: { modelId: cam }, qty: 1 }], 0, 2), late = await book([{ target: { modelId: cam }, qty: 1 }], 0, 3);
		await out(early, await code(items[0]));
		await out(late, await code(items[1]));
		const next = await book([{ target: { modelId: cam }, qty: 2 }], 5, 40);
		expect(await keepAtCounter(NOW, { now: NOW }, s)).toEqual([{ from: early, name: 'Camera', code: await code(items[0]), qty: 1, to: next, at: at(5).toISOString() }]);
		await scanIn(await code(items[0]), null, { now: at(1) }, s);
		expect(await keepAtCounter(NOW, { now: at(1) }, s)).toEqual([]);
	});
	it('kits and counted stock too; nothing when nobody picks up', async () => {
		const cam = await modelId('Camera', 'Camera', s), [c] = await addItems(cam, 1, [], null, s), bag = await bulk('Sandbag', 'Grip', 10);
		const k = await kitOf('Kit', 'KIT-1', [c]);
		const a = await book([{ target: { kitModelId: k.kind }, qty: 1 }, { target: { modelId: bag }, qty: 8 }], 0, 2);
		await out(a, 'KIT-1');
		const line = (await get<{ id: number }>(sql`SELECT id FROM booking_lines WHERE booking_id = ${a} AND model_id = ${bag}`, s))!.id;
		await countOut(a, line, 8, null, null, NOW, s);
		expect(await keepAtCounter(NOW, { now: NOW }, s)).toEqual([]);
		const b = await book([{ target: { kitModelId: k.kind }, qty: 1 }, { target: { modelId: bag }, qty: 5 }], 4, 40);
		expect((await keepAtCounter(NOW, { now: NOW }, s)).map((x) => [x.from, x.name, x.qty, x.to]).sort()).toEqual([[a, 'Kit', 1, b], [a, 'Sandbag', 3, b]]);
	});
	it('random days: the same as handing each piece over one at a time, first pickup first, first back first, a named option before any', async () => {
		let seed = 11;
		const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * n));
		let kept = 0, none = 0;
		for (let day = 0; day < 30; day++) {
			for (const t of ['assignments', 'booking_lines', 'bookings', 'items', 'model_options', 'models']) await run(sql`DELETE FROM ${sql.table(t)}`, s);
			type Piece = { id: number; code: string; model: number; option: number | null; from: number; due: number };
			const models = [await modelId('Lamp', 'x', s), await modelId('Stand', 'x', s)];
			const [red, blue] = [Number((await run(sql`INSERT INTO model_options (model_id, name, created_at) VALUES (${models[0]}, 'Red', '2026')`, s)).lastInsertRowid), Number((await run(sql`INSERT INTO model_options (model_id, name, created_at) VALUES (${models[0]}, 'Blue', '2026')`, s)).lastInsertRowid)];
			const add = async (status: string, pickup: number, back: number) => Number((await run(sql`INSERT INTO bookings (borrower_id, status, pickup_at, return_at, created_at) VALUES (${who}, ${status}, ${at(pickup).toISOString()}, ${at(back).toISOString()}, ${NOW.toISOString()})`, s)).lastInsertRowid);
			const outs = [] as Array<{ id: number; due: number }>;
			// Back late, today, in the last hour of today, at midnight and tomorrow: each at a time of its own.
			for (const due of [-30, 1, 3, 6.9, 7, 20].filter(() => rnd(3))) outs.push({ id: await add('out', -48, due), due });
			const shelf: Piece[] = [], away: Piece[] = [], lines = new Map<string, number>();
			for (let i = 0; i < 3 + rnd(8); i++) {
				const model = models[rnd(2)], option = model === models[0] ? [red, blue, null][rnd(3)] : null, code = `P${String(i).padStart(2, '0')}`;
				const id = Number((await run(sql`INSERT INTO items (model_id, option_id, code, status, created_at) VALUES (${model}, ${option}, ${code}, 'in_service', ${NOW.toISOString()})`, s)).lastInsertRowid);
				const b = outs.length && rnd(3) ? outs[rnd(outs.length)] : null, piece = { id, code, model, option, from: b?.id ?? 0, due: b?.due ?? 0 };
				if (!b) { shelf.push(piece); continue; }
				const had = lines.get(`${b.id} ${model} ${option}`);
				if (had) await run(sql`UPDATE booking_lines SET qty = qty + 1 WHERE id = ${had}`, s);
				const line = had ?? Number((await run(sql`INSERT INTO booking_lines (booking_id, model_id, option_id, qty) VALUES (${b.id}, ${model}, ${option}, 1)`, s)).lastInsertRowid);
				lines.set(`${b.id} ${model} ${option}`, line);
				await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at) VALUES (${b.id}, ${line}, ${id}, ${at(-48).toISOString()})`, s);
				away.push(piece);
			}
			const wants: Array<{ to: number; at: number; model: number; option: number | null }> = [];
			for (const when of [2, 4, 6.5, 8].filter(() => rnd(4))) {
				const to = await add('reserved', when, 90);
				// One line for each thing, as a booking has.
				for (const [model, option] of [[models[0], null], [models[0], red], [models[1], null]] as const) {
					const qty = rnd(3);
					if (!qty) continue;
					await run(sql`INSERT INTO booking_lines (booking_id, model_id, option_id, qty) VALUES (${to}, ${model}, ${option}, ${qty})`, s);
					for (let i = 0; i < qty; i++) wants.push({ to, at: when, model, option });
				}
			}
			const fits = (p: Piece, w: (typeof wants)[number]) => p.model === w.model && (w.option === null || p.option === w.option);
			// Today ends seven hours from now; what is picked up after that is another day's.
			const today = wants.filter((w) => w.at < 7).sort((a, b) => a.at - b.at || Number(a.option === null) - Number(b.option === null));
			// The shelf answers by option, those with none first (as the database lists them), so only how many are left matters here.
			const first = (o: number | null) => (o === null ? 0 : o);
			shelf.sort((a, b) => a.model - b.model || first(a.option) - first(b.option));
			const short = today.filter((w) => { const i = shelf.findIndex((p) => fits(p, w)); if (i < 0) return true; shelf.splice(i, 1); return false; });
			const coming = away.filter((p) => p.due < 7).sort((a, b) => a.due - b.due || a.code.localeCompare(b.code));
			const hand = short.flatMap((w) => { const i = coming.findIndex((p) => fits(p, w)); return i < 0 ? [] : coming.splice(i, 1).map((p) => `${p.code} from ${p.from} to ${w.to} at ${w.at}`); });
			const got = (await keepAtCounter(NOW, { now: NOW }, s)).flatMap((k) => Array.from({ length: k.qty }, () => `${k.code} from ${k.from} to ${k.to} at ${(Date.parse(k.at) - NOW.getTime()) / 3600_000}`));
			expect(got.sort(), `day ${day}`).toEqual(hand.sort());
			if (hand.length) kept++; else none++;
		}
		expect(kept).toBeGreaterThan(8);
		expect(none).toBeGreaterThan(3);
	});
	it('a booking that waits for its own piece keeps nothing for itself', async () => {
		const cam = await modelId('Camera', 'Camera', s), [c] = await addItems(cam, 1, [], null, s), other = await modelId('Lens', 'Lens', s);
		await addItems(other, 1, [], null, s);
		const mine = await book([{ target: { modelId: cam }, qty: 1 }, { target: { modelId: other }, qty: 1 }], 0, 3);
		await out(mine, await code(c));
		await run(sql`UPDATE booking_lines SET qty = 2 WHERE booking_id = ${mine} AND model_id = ${cam}`, s);
		expect(await keepAtCounter(NOW, { now: NOW }, s)).toEqual([]);
	});
});

it('grouped by location the places are the headings, so there is no column for them', async () => {
	const cam = await modelId('Camera', 'Camera', s), [a] = await addItems(cam, 1, [], null, s);
	await run(sql`UPDATE items SET location_id = ${(await locationId('Vault', null, s))!} WHERE id = ${a}`, s);
	const b = await book([{ target: { modelId: cam }, qty: 1 }]);
	expect(listTable((await gearList(b, 'pull', { now: NOW }, s))!, 'USD').columns.map((c) => c.label)).toEqual(['', 'Qty', 'Item', 'Where']);
	await setGroupBy('location', s);
	const l = (await gearList(b, 'pull', { now: NOW }, s))!;
	expect(l.groups[0].name).toBe('Vault');
	expect(listTable(l, 'USD').columns.map((c) => c.label)).toEqual(['', 'Qty', 'Item']);
});
