// A whole read at once (src/plugins/tags/reads.ts, readers.ts): what every kind of reader hands over comes to the same
// list, sorting it changes nothing and agrees with scanning one by one, and only what is ticked happens.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, here, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { addCode, setOtherCodes } from '../../src/lib/server/item-codes';
import { apiRequest, bookingLinks, pluginDb, saveSettings, setEnabled, setPluginSource, stoppedScan } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { MAX_TRIES } from '../../src/lib/server/try-scans';
import { heardSoFar } from '../../src/plugins/tags/heard';
import { confirmRead, keepRead, nameless, openReads, putAway, readMore, settle, settleWaiting, TRY_AT_ONCE, readOf, sortRead, sweepReads, type Way } from '../../src/plugins/tags/reads';
import { MOST_TAGS, numbersIn, READERS, readerOf, setWrong } from '../../src/plugins/tags/readers';
import { fillAudit, readPage } from '../../src/plugins/tags/read-page';
import { applySheet, checkSheet } from '../../src/lib/server/sheets';
import { tags as plugin } from '../../src/plugins/tags/index';
import type { Plugin } from '../../src/lib/plugin-api';
import { audits } from '../../src/plugins/audits/index';
import { api } from '../../src/plugins/api/index';
import { makeKey } from '../../src/plugins/api/keys';
import { tagBytes, tapText } from '../../src/lib/tag-number';
import { freshWhere, onPostgres } from '../fresh-db';

let s: Store, person: number, kit: number, inKit: number[], loose: number[], booking: number;
const now = new Date();
const at = (h: number) => new Date(now.getTime() + h * 3600_000);
const ctx = () => ({ db: pluginDb(), core: coreFor(null), now: new Date(), staffId: null });
/** The RFID number put on an item (or, from 9000, a kit). */
const epc = (n: number) => `E28011700000020F${n.toString(16).toUpperCase().padStart(8, '0')}`;
const form = (o: Record<string, string>) => Object.entries(o).reduce((f, [k, v]) => (f.set(k, v), f), new FormData());
const codeOf = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;
async function read(way: Way, numbers: string[], bookingId: number | null = null, auditId: number | null = null) {
	const r = await keepRead(ctx(), { way, bookingId, auditId, numbers, source: 'page' });
	if (!r.ok) throw new Error(r.message);
	return (await readOf(pluginDb(), r.id))!;
}
/** Everything there is, but for the line that says a list was read. */
async function ledger(): Promise<string> {
	const st = await here(s), out: string[] = [];
	const t = (await st.query<{ n: string }>(onPostgres() ? `SELECT table_name AS n FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1` : `SELECT name AS n FROM sqlite_master WHERE type = 'table' ORDER BY 1`)).map((r) => r.n).filter((n) => n !== 'p_tags_reads');
	for (const n of t) out.push(n, ...(await st.query(`SELECT * FROM "${n}"`)).map((r) => JSON.stringify(r)).filter((r) => !r.includes('"action":"tags_read"')).sort());
	return out.join('\n');
}

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-reads'));
	useStore(s);
	setPluginSource(() => [plugin, audits, api]);
	expect(await setEnabled('tags', true, null, s)).toBe(true);
	person = (await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.org', ${now.toISOString()})`, s)).lastInsertRowid;
	const lens = await modelId('Lens', 'Lenses', s), light = await modelId('Light', 'Lighting', s);
	kit = await kitByName('Light kit B', s);
	inKit = await addItems(light, 4, [], kit, s);
	loose = await addItems(lens, 3, [], null, s);
	for (const id of [...inKit, ...loose]) await addCode({ itemId: id }, epc(id), 'rfid', null, s);
	await addCode({ kitId: kit }, epc(9000), 'rfid', null, s);
	const km = Number((await get<{ k: number }>(sql`SELECT kit_model_id AS k FROM kits WHERE id = ${kit}`, s))!.k);
	const b = await createBooking({ borrowerId: person, pickupAt: at(0), returnAt: at(6), staffId: null, lines: [{ target: { kitModelId: km }, qty: 1 }, { target: { modelId: lens }, qty: 2 }] }, s);
	if (!b.ok) throw new Error(b.problems[0].message);
	booking = b.id;
});

describe('what a reader hands over', () => {
	const A = 'E28011700000020F1234ABCD', B = 'E28011700000020F1234ABCE';
	it('is the same list from every way a reader writes it', () => {
		for (const [how, text] of Object.entries({
			'typed, Enter after each': `${A}\r\n${B}\r\n${A}\r\n`,
			'typed, Tab after each': `${A}\t${B}\t`,
			'spaces between': `${A} ${B}`,
			'spaces between the bytes': `${A.match(/../g)!.join(' ')}\n${B.match(/../g)!.join(' ')}`,
			'a word before': `EPC:${A}\nEPC:${B}`,
			'CSV with a heading': `Time,EPC,RSSI,Count\n10:02,"${A}",-41,12\n10:02,"${B}",-60,3`,
			'CSV with none': `${A},-41,12\n${B},-60,3`,
			'semicolons, a mark at the start': `\uFEFFTag ID;Antenna\n${A};1\n${B};2`,
			'JSON list': JSON.stringify([A, B]),
			'JSON objects': JSON.stringify({ reader: 'x', tags: [{ epc: A, rssi: -41 }, { epc: B }] }),
			'JSON with two forms of one tag': JSON.stringify([{ type: 'tag', event: { epc: '4oARcAAAAg8SNKvN', epcHex: A } }, { event: { epcHex: B } }])
		})) expect(numbersIn(text).map(tagBytes), how).toEqual([A, B]);
	});
	it('labels and taps pass through, and nothing makes nothing', () => {
		expect(numbersIn('K7QM4X\nZZ9PLR')).toEqual(['K7QM4X', 'ZZ9PLR']);
		for (const none of ['', '  \n\n', ',,,', '[]', '{}', 'EPC,RSSI\n']) expect(numbersIn(none), JSON.stringify(none)).toEqual([]);
	});
	it('groups of four, control bytes, a heading of its own and a count beside a short number', () => {
		for (const [how, text] of Object.entries({
			'groups of four': `${A.match(/..../g)!.join(' ')}\n${B.match(/..../g)!.join(' ')}`,
			'control bytes': `3000${A}\n3000${B}`,
			'a heading it doesn’t know': `Tag Data,Signal\n${A},-50\n${B},-51`,
			'a heading of two words, one column': `Tag Data\n${A}\n${B}`
		})) expect(numbersIn(text).map((x) => tagBytes(x)), how).toEqual([A, B]);
		expect(numbersIn('04A22B6A115C80,3\n04A22B6A115C81,12')).toEqual(['04A22B6A115C80', '04A22B6A115C81']);
		// Labels in rows are labels, first row or not.
		expect(numbersIn('ABCDEF,GHJKLM\nK7QM4X,BPY788')).toEqual(['ABCDEF', 'GHJKLM', 'K7QM4X', 'BPY788']);
		expect(setWrong([A + B])).not.toBe('');
		expect(setWrong(['0'.repeat(47) + 'A'])).toBe('');
	});
	it('leaves out what stands beside the numbers, and takes the tag’s own number', () => {
		for (const [how, text] of Object.entries({
			'an id of the list’s own': JSON.stringify({ tags: [{ epc: A, count: 3 }, { epc: B }], reader: 'H2', id: 'session-77' }),
			'an id that could be a tag': JSON.stringify({ id: 'AABBCCDD11223344', tags: [A, B] }),
			'the chip’s number first': `TID,EPC\nE2003412AAAA,${A}\nE2003412AAAB,${B}`,
			'JSON with both': JSON.stringify([{ tid: 'E200341201', epc: A }, { tid: 'E200341202', epc: B }]),
			'a strength after a space': `${A} -54\n${B} -61`,
			'words before each': `EPC: ${A} RSSI: -54 ANT: 1\nEPC: ${B} RSSI: -60 ANT: 2`,
			'a count before': `3 ${A}\n12 ${B}`,
			'one JSON entry on each line': `{"epc":"${A}","rssi":-41}\n{"epc":"${B}","rssi":-60}\n`,
			'JSON with names of its own': JSON.stringify([{ EPCData: A, Antenna: 1 }, { data: B }]),
			'JSON with a list of antennas': JSON.stringify({ tags: [A, B], antennas: [1, 2] }),
			'a lone heading': `Data\n${A}\n${B}`,
			'a title and a prompt': `Inventory export 2026-12-25\n> inventory\n${A}\n${B}\nOK 2 tags`
		})) expect(numbersIn(text).map((x) => tagBytes(x)), how).toEqual([A, B]);
		expect(setWrong(numbersIn(A + '300833B2DDD9014000000000'))).toContain('Enter');
		expect(numbersIn('DEADBEEF,3')).toEqual(['DEADBEEF']);
		expect(numbersIn('ZZ9PLR two words')).toEqual(['ZZ9PLR', 'two', 'words']);
	});
	it('says so when the reader runs numbers together', () => {
		expect(setWrong(numbersIn(A + B + A))).toContain('Enter');
		expect(setWrong([A, B])).toBe('');
	});
	it('every kind of reader is a choice in the settings, with words and steps, and none is a choice too', () => {
		const f = plugin.settings!.find((x) => x.key === 'reader')!;
		expect(f.options!.map((o) => o.value)).toEqual(['none', ...READERS.map((r) => r.id)]);
		expect(f.default).toBe('none');
		for (const r of READERS) {
			expect(r.steps.length).toBeGreaterThan(1);
			expect(f.hint).toContain(r.name);
		}
		expect(readerOf('nobody')).toBeNull();
	});
});

describe('checking a case out', () => {
	it('all of it read: one line says so, and sorting it changed nothing', async () => {
		const before = await ledger();
		const r = await read('out', [epc(9000), ...inKit.map(epc)], booking);
		const a = await sortRead(ctx(), r);
		expect(a.head).toBe('Light kit B: all 4 pieces are here.');
		expect(a.ready).toHaveLength(1);
		expect(a.ready[0]).toMatchObject({ tick: true, look: '', pieces: { total: 4, read: 4, notRead: [], noTag: [] } });
		expect(a.wanted).toEqual([{ name: 'Lens', n: 2, by: 'read' }]);
		expect(await ledger()).toBe(before);
	});
	it('a piece with a tag that didn’t answer stops the case being ticked; one with no tag is for the eye', async () => {
		const short = await sortRead(ctx(), await read('out', inKit.slice(1).map(epc), booking));
		expect(short.ready[0]).toMatchObject({ tick: false, pieces: { total: 4, read: 3 } });
		expect(short.ready[0].look).toContain(await codeOf(inKit[0]));
		expect(short.head).toBe('Light kit B: 3 of 4 pieces read. 1 didn’t answer.');
		expect((await confirmRead(ctx(), await read('out', inKit.slice(1).map(epc), booking), null)).ok).toBe(false);
		await run(sql`DELETE FROM item_codes WHERE item_id = ${inKit[0]}`, s);
		const eye = await sortRead(ctx(), await read('out', inKit.slice(1).map(epc), booking));
		expect(eye.ready[0]).toMatchObject({ tick: true, pieces: { noTag: [{ id: inKit[0] }], notRead: [] } });
		expect(eye.ready[0].look).toContain('by eye');
	});
	it('too many, not booked and unknown are told apart, and only what is ticked goes', async () => {
		const r = await read('out', [...inKit.map(epc), ...loose.map(epc), 'E2801170000002FFFFFFFFFF'], booking);
		const a = await sortRead(ctx(), r);
		expect(a.ready).toHaveLength(3);
		expect(a.refused).toEqual([]);
		expect(a.nearby.map((x) => x.code)).toEqual([await codeOf(loose[2])]);
		expect(a.unknown).toHaveLength(1);
		// One lens too many on the shelf doesn't stand in the way of a complete booking.
		expect(a).toMatchObject({ all: true, head: 'Everything on this booking is here: 3 things to hand over.' });
		const one = await codeOf(loose[0]);
		const c = await confirmRead(ctx(), r, [one, 'NOBODY', await codeOf(loose[2])]);
		expect(c).toMatchObject({ ok: true, result: { done: [{ code: one }], refused: [] } });
		expect(await all(sql`SELECT item_id FROM assignments WHERE in_at IS NULL`, s)).toEqual([{ item_id: loose[0] }]);
		// The rest is still on the list, and pressing again does it once.
		const again = await confirmRead(ctx(), (await readOf(pluginDb(), r.id))!, null);
		expect(again.result!.done).toHaveLength(3);
		expect((await confirmRead(ctx(), (await readOf(pluginDb(), r.id))!, [one])).ok).toBe(false);
		expect((await all(sql`SELECT id FROM assignments`, s)).length).toBe(6);
	});
	it('sorted and scanned one by one agree, for random reads', async () => {
		let seed = 11;
		const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
		for (let round = 0; round < 8; round++) {
			const pick = [...inKit, ...loose].filter(() => rnd(3)).map(epc);
			if (!pick.length) continue;
			const r = await read('out', pick, booking), a = await sortRead(ctx(), r);
			for (const x of a.ready) expect((await scanOut(booking, x.code, null, new Date(), s)).ok, `${round} ${x.code}`).toBe(true);
			for (const x of a.refused) expect((await scanOut(booking, x.code, null, new Date(), s)).ok, `${round} ${x.code}`).toBe(false);
			await run(sql`DELETE FROM assignments`, s);
			await run(sql`UPDATE bookings SET status = 'reserved' WHERE id = ${booking}`, s);
		}
	});
});

describe('coming back', () => {
	beforeEach(async () => {
		for (const c of [(await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code, await codeOf(loose[0]), await codeOf(loose[1])]) expect((await scanOut(booking, c, null, new Date(), s)).ok).toBe(true);
	});
	it('the case alone: which piece is missing, with no booking named', async () => {
		const a = await sortRead(ctx(), await read('in', [epc(9000), ...inKit.slice(1).map(epc)]));
		expect(a.head).toBe('Light kit B: 3 of 4 pieces read. 1 didn’t answer.');
		expect(a.missing.map((m) => m.code)).toEqual([await codeOf(inKit[0])]);
		expect(a.ready).toHaveLength(3);
	});
	it('for a booking: all still out is accounted for, and an untagged piece waits for a person', async () => {
		await run(sql`DELETE FROM item_codes WHERE item_id = ${loose[1]}`, s);
		const r = await read('in', [...inKit.map(epc), epc(loose[2])], booking);
		const a = await sortRead(ctx(), r);
		expect(a.missing.map((m) => m.code)).toEqual([await codeOf(loose[0])]);
		expect(a.eye.map((m) => [m.code, m.tick])).toEqual([[await codeOf(loose[1]), false]]);
		expect(a.refused).toEqual([]);
		expect(a.nearby.map((m) => m.code)).toEqual([await codeOf(loose[2])]);
		expect((await confirmRead(ctx(), r, null)).message).toBe('4 checked in.');
		// What just came in isn't refused, or offered again.
		const after = await sortRead(ctx(), (await readOf(pluginDb(), r.id))!);
		expect(after).toMatchObject({ head: '4 pieces checked in. 2 still out.', ready: [], refused: [] });
		expect(after.nearby).toHaveLength(1);
		expect((await confirmRead(ctx(), (await readOf(pluginDb(), r.id))!, [await codeOf(loose[1])])).ok).toBe(true);
		expect(await all(sql`SELECT item_id FROM assignments WHERE in_at IS NULL`, s)).toEqual([{ item_id: loose[0] }]);
		expect((await readMore(ctx(), (await readOf(pluginDb(), r.id))!, epc(loose[0]))).ok).toBe(true);
		expect((await sortRead(ctx(), (await readOf(pluginDb(), r.id))!)).all).toBe(true);
	});
	it('never brings in gear from another booking', async () => {
		const other = await createBooking({ borrowerId: person, pickupAt: at(0), returnAt: at(6), staffId: null, lines: [{ target: { modelId: await modelId('Lens', 'Lenses', s) }, qty: 1 }] }, s);
		if (!other.ok) throw new Error('no');
		await scanOut(other.id, await codeOf(loose[2]), null, new Date(), s);
		const r = await read('in', [epc(loose[2])], booking);
		expect((await sortRead(ctx(), r)).ready).toEqual([]);
		expect((await confirmRead(ctx(), r, [await codeOf(loose[2])])).ok).toBe(false);
		expect((await scanIn(await codeOf(loose[2]), null, {}, s)).ok).toBe(true);
	});
});

describe('a walk around the room, and what is kept', () => {
	it('fills an open audit in one go, and only an open one', async () => {
		await setEnabled('audits', true, null, s);
		const run1 = (await pluginDb().run(`INSERT INTO p_audits_runs (scope, scope_id, scope_name, created_at) VALUES ('kit', ?, 'Kit: Light kit B', ?)`, kit, now.toISOString())).lastInsertRowid;
		const r = await read('audit', [...inKit.slice(1).map(epc), epc(loose[0])], null, Number(run1));
		expect(await fillAudit(ctx(), r)).toEqual({ ok: true, message: '3 more found, 1 still to find, and 1 turned up that isn’t part of it.' });
		// The list stays and says what came of it; more for the same shelf is recorded with another press.
		const done = (await readOf(pluginDb(), r.id))!;
		expect(done.status).toBe('done');
		expect((await sortRead(ctx(), done)).head).toBe('3 more found, 1 still to find, and 1 turned up that isn’t part of it.');
		await readMore(ctx(), done, epc(inKit[0]));
		const again = (await readOf(pluginDb(), r.id))!;
		expect(again.status).toBe('open');
		expect((await sortRead(ctx(), again)).head).toBe('1 more of the 4 pieces in this audit, and 1 that isn’t part of it.');
		await pluginDb().run(`UPDATE p_audits_runs SET status = 'closed'`);
		expect((await fillAudit(ctx(), r)).ok).toBe(false);
		await setEnabled('audits', false, null, s);
		expect((await fillAudit(ctx(), r)).message).toContain('isn’t installed');
	});
	it('a look says where each piece is; empty, too many and a made-up booking are refused; old lists go', async () => {
		const a = await sortRead(ctx(), await read('look', [epc(loose[0]), epc(inKit[0])]));
		expect(a.found.map((f) => f.where)).toEqual(['On the shelf', 'In Light kit B: 1 of its 4 pieces read']);
		// Two loose things on a shelf: nothing here says a case is short.
		expect(a).toMatchObject({ head: '2 pieces of yours read.', missing: [], eye: [], whole: false });
		await run(sql`UPDATE items SET status = 'lost' WHERE id = ${loose[1]}`, s);
		await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${loose[2]}`, s);
		expect((await sortRead(ctx(), await read('look', [epc(loose[1]), epc(loose[2])]))).found.map((f) => f.where)).toEqual(['Marked lost', 'Out of service']);
		const keep = (o: object) => keepRead(ctx(), { way: 'look', numbers: ['A1'], source: 'page', ...o });
		expect((await keep({ numbers: [] })).ok).toBe(false);
		expect((await keep({ numbers: Array.from({ length: MOST_TAGS + 1 }, (_, i) => epc(i)) })).ok).toBe(false);
		expect((await keep({ way: 'out' })).ok).toBe(false);
		expect((await keep({ way: 'out', bookingId: 999 })).ok).toBe(false);
		await sweepReads({ db: pluginDb(), now: at(24 * 31) });
		expect(await pluginDb().all('SELECT id FROM p_tags_reads')).toEqual([]);
	});
});

describe('a tag that came in another way', () => {
	it('typed in Other codes or brought by a sheet, a tag that doesn’t answer is “Not read”, never “no tag”', async () => {
		await run(sql`DELETE FROM item_codes WHERE item_id IN (${inKit[0]}, ${inKit[1]})`, s);
		await setOtherCodes(inKit[0], ['E28011700000020F0000AAAA'], s);
		const code = await codeOf(inKit[1]), sheet = `code,rfid\n${code},E280 1170 0000 020F 0000 BBBB\n`;
		const p = await checkSheet('items', sheet, null, new Date(), s);
		expect(p.problems).toEqual([]);
		expect((await applySheet('items', sheet, p.print, null, new Date(), s)).ok).toBe(true);
		const a = await sortRead(ctx(), await read('look', inKit.slice(2).map(epc)));
		expect(a.missing.map((x) => x.code).sort()).toEqual([await codeOf(inKit[0]), code].sort());
		expect(a).toMatchObject({ eye: [], head: 'Light kit B: 2 of 4 pieces read. 2 didn’t answer.' });
		expect((await sortRead(ctx(), await read('look', [...inKit.slice(2).map(epc), '3000E28011700000020F0000AAAA', 'E28011700000020F0000BBBB']))).head).toBe('Light kit B: all 4 pieces are here.');
	});
	it('numbers with no letter in them are RFID tags where a heading, a word before them or their zeros say so', async () => {
		await run(sql`DELETE FROM item_codes WHERE item_id IN (${inKit[0]}, ${inKit[1]}, ${inKit[2]})`, s);
		await setOtherCodes(inKit[0], ['000000000000000000001234'], s);
		const [one, two] = [await codeOf(inKit[1]), await codeOf(inKit[2])];
		const sheet = `code,rfid\n${one},301400000000000000005678\n${two},AABBCCDD11223344\n`;
		const p = await checkSheet('items', sheet, null, new Date(), s);
		expect((await applySheet('items', sheet, p.print, null, new Date(), s)).ok).toBe(true);
		expect((await all<{ kind: string }>(sql`SELECT kind FROM item_codes WHERE item_id IN (${inKit[0]}, ${inKit[1]}, ${inKit[2]})`, s)).map((x) => x.kind)).toEqual(['rfid', 'rfid', 'rfid']);
		expect(await sortRead(ctx(), await read('look', [epc(inKit[3])]))).toMatchObject({ eye: [], head: 'Light kit B: 1 of 4 pieces read. 3 didn’t answer.' });
		// The same sheet again changes nothing, and neither does one that doesn't say what they are.
		for (const again of [sheet, sheet.replace('rfid', 'other codes')]) expect((await checkSheet('items', again, null, new Date(), s)).rows.map((x) => x.action)).toEqual(['same', 'same']);
	});
	it('an NFC tag is one a reader can’t see from a distance, so its piece is for the eye', async () => {
		await run(sql`DELETE FROM item_codes WHERE item_id = ${inKit[0]}`, s);
		await addCode({ itemId: inKit[0] }, '04A22B6A115C80', 'nfc', null, s);
		expect(await sortRead(ctx(), await read('look', inKit.slice(1).map(epc)))).toMatchObject({ missing: [], head: 'Light kit B: all 3 pieces with an RFID tag are here. Check 1 by eye.' });
	});
	it('says the reader is set wrong when most of a list can’t be tags', async () => {
		expect((await sortRead(ctx(), await read('look', [epc(loose[0]), '-41', '12', 'ANT1']))).odd).toContain('Check how the reader is set');
		// Other people's tags, and labels of yours, are what a reader and a scanner hear.
		expect((await sortRead(ctx(), await read('look', ['E2801170000002FFFFFFFFFF', 'E2801170000002FFFFFFFFFE', await codeOf(loose[0])]))).odd).toBe('');
	});
});

describe('who may, and two at once', () => {
	const page = readPage.actions!;
	const post = (action: string, id: number, can: (p: string) => boolean, tags = '') => page[action]({ ...ctx(), can, form: form({ id: String(id), tags }), url: new URL('http://x/admin/p/tags/read'), settings: {}, terms: {} } as never) as Promise<{ ok?: boolean; redirect?: string }>;
	it('someone who can’t check gear out can’t add to, put away or confirm a check-out list', async () => {
		const r = await read('out', inKit.map(epc), booking);
		for (const action of ['more', 'putAway', 'confirm']) expect(await post(action, r.id, (p) => p !== 'checkout', epc(loose[0])), action).toMatchObject({ ok: false, message: 'Your role can’t check gear out.' });
		expect(await readOf(pluginDb(), r.id)).toMatchObject({ status: 'open', codes: r.codes });
		expect(await post('more', r.id, () => true, epc(loose[0]))).toMatchObject({ ok: true });
		expect(await post('putAway', r.id, () => true)).toMatchObject({ redirect: '/p/tags/read' });
	});
	it('two people confirming one list: what each did is on it', async () => {
		const r = await read('out', loose.slice(0, 2).map(epc), booking), codes = [await codeOf(loose[0]), await codeOf(loose[1])];
		const [a, b] = await Promise.all(codes.map((c) => confirmRead(ctx(), r, [c])));
		expect([a.ok, b.ok]).toEqual([true, true]);
		expect(JSON.parse((await readOf(pluginDb(), r.id))!.result).done.map((x: { code: string }) => x.code).sort()).toEqual(codes.sort());
	});
});

describe('a list that is old, put away, done with or somebody else’s', () => {
	const other = async () => {
		const who = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Zed Quill', 'zed@example.org', ${now.toISOString()})`, s)).lastInsertRowid);
		const b = Number((await run(sql`INSERT INTO bookings (borrower_id, status, pickup_at, return_at, created_at) SELECT ${who}, 'reserved', pickup_at, return_at, created_at FROM bookings WHERE id = ${booking}`, s)).lastInsertRowid);
		await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${b}, ${await modelId('Lens', 'Lenses', s)}, 1)`, s);
		return b;
	};
	it('put away: nothing on it can be done, until more is read into it', async () => {
		const r = await read('out', inKit.map(epc), booking), before = await ledger();
		await putAway(ctx(), r);
		const now1 = (await readOf(pluginDb(), r.id))!;
		expect(await sortRead(ctx(), now1)).toMatchObject({ away: true, whole: false, ready: [{ tick: false }] });
		expect(await confirmRead(ctx(), now1, [(await sortRead(ctx(), now1)).ready[0].code])).toMatchObject({ ok: false, message: expect.stringContaining('put away') });
		expect(await ledger()).toEqual(before);
	});
	it('old or put away, and read again: a list of its own, with only what was read this time', async () => {
		for (const way of ['old', 'away']) {
			const r = await read('out', inKit.map(epc), booking), later = { ...ctx(), now: new Date(ctx().now.getTime() + (way === 'old' ? 26 : 0) * 3600_000) };
			if (way === 'away') await putAway(ctx(), r);
			const was = (await readOf(pluginDb(), r.id))!;
			// The same gear again is what the page asks for, so it counts.
			const same = await readMore(later, was, inKit.map(epc).join('\n'));
			expect((await sortRead(later, (await readOf(pluginDb(), same.fresh!))!)).ready, way).toMatchObject([{ tick: true }]);
			// One other tag makes only itself new, and the old list stays as it was.
			const one = await readMore(later, was, epc(loose[0]));
			expect(JSON.parse((await readOf(pluginDb(), one.fresh!))!.codes)).toEqual([epc(loose[0])]);
			expect((await sortRead(later, (await readOf(pluginDb(), r.id))!)).ready.every((x) => !x.tick)).toBe(true);
		}
		const now1 = await read('out', [epc(9000)], booking);
		expect(await readMore(ctx(), now1, epc(inKit[0]))).toEqual({ ok: true, message: '1 more tag read.' });
	});
	it('a reader left reading says each tag again and again: all of it is read', async () => {
		const tags = Array.from({ length: 900 }, (_, i) => `E28011700000030F${i.toString(16).toUpperCase().padStart(8, '0')}`);
		const text = [...Array.from({ length: 12 }, () => tags.slice(0, 700)).flat(), ...tags.slice(700)].join('\r\n');
		expect(text.length).toBeGreaterThan(200_000);
		const sort = (tagsText: string) => readPage.actions!.sort({ ...ctx(), can: () => true, form: form({ way: 'look', tags: tagsText }), url: new URL('http://x/admin/p/tags/read'), settings: {}, terms: {} } as never) as Promise<{ redirect?: string; message?: string; values?: { tags: string } }>;
		const id = Number(new URL((await sort(text)).redirect!, 'http://x').searchParams.get('id'));
		expect(JSON.parse((await readOf(pluginDb(), id))!.codes)).toEqual(tags);
		expect(await sort('x'.repeat(8_000_001))).toMatchObject({ ok: false, message: expect.stringContaining('none of it was used') });
		const many = Array.from({ length: MOST_TAGS + 100 }, (_, i) => epc(i)).join('\n');
		expect((await sort(many)).values!.tags).toBe(many);
	});
	it('lists from an app wait only while a person can press something, and the trigger pulled twice is one list', async () => {
		const send = async (tags: string[], bookingId = booking) => (await readOf(pluginDb(), ((await keepRead(ctx(), { way: 'out', bookingId, numbers: tags, source: 'api' })) as { id: number }).id))!;
		const open = async () => (await pluginDb().all<{ id: number }>(`SELECT id FROM p_tags_reads WHERE status = 'open' ORDER BY id`)).map((x) => Number(x.id));
		const first = await send([epc(9000), epc(loose[0])]), second = await send([epc(loose[0]), epc(9000)]);
		expect(await open()).toEqual([second.id]);
		// Another reader heard something else: both wait.
		const other = await send([epc(loose[1])]);
		expect(await open()).toEqual([second.id, other.id]);
		expect(first.id).toBeLessThan(second.id);
		await scanOut(booking, await codeOf(loose[1]), null, new Date(), s);
		await settleWaiting(ctx());
		expect(await open()).toEqual([second.id]);
		// Its own gear is out already: said so, and nothing is said to have been done.
		const again = await send([epc(loose[1])]);
		expect(await sortRead(ctx(), again)).toMatchObject({ head: '1 thing is out on this booking already. Nothing changed.' });
		expect(again.status).toBe('done');
		await settleWaiting({ ...ctx(), now: new Date(Date.now() + 25 * 3600_000) });
		expect(await open()).toEqual([]);
	});
	it('a rule that names the borrower doesn’t name them to a program that may not read borrowers', async () => {
		await run(sql`UPDATE borrowers SET name = 'Dee Bergstrom'`, s);
		const plain = await nameless({ db: pluginDb() });
		expect(plain('Dee Bergstrom hasn’t signed the checkout agreement yet.')).toBe('The borrower hasn’t signed the checkout agreement yet.');
		expect(plain('It is out on booking #4 with Dee Bergstrom.')).toBe('It is out on booking #4.');
		expect(plain('Not free. Dee Bergstrom has it, says Dee Bergstrom’s note.')).toBe('Not free. The borrower has it, says the borrower’s note.');
	});
	it('hours old: it says so and ticks nothing, so nothing goes by itself', async () => {
		const r = await read('out', inKit.map(epc), booking), later = { ...ctx(), now: new Date(ctx().now.getTime() + 3 * 3600_000) };
		const a = await sortRead(later, r);
		expect(a.mind).toContain('This was read 3 hours ago');
		expect(a.ready.every((x) => !x.tick)).toBe(true);
		expect((await confirmRead(later, r, null)).ok).toBe(false);
	});
	it('its gear went out another way: it isn’t refused, and the list stops waiting', async () => {
		const kept = await keepRead(ctx(), { way: 'out', bookingId: booking, numbers: [epc(9000)], source: 'api' });
		const id = (kept as { id: number }).id;
		expect((await readOf(pluginDb(), id))!.status).toBe('open');
		await scanOut(booking, (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code, null, new Date(), s);
		expect(await settle(ctx(), (await readOf(pluginDb(), id))!)).toMatchObject({ refused: [], ready: [] });
		expect((await readOf(pluginDb(), id))!.status).toBe('done');
		const none = await keepRead(ctx(), { way: 'in', numbers: ['E2801170000002FFFFFFFFFF'], source: 'api' });
		expect((await readOf(pluginDb(), (none as { id: number }).id))!.status).toBe('done');
		expect((await read('look', [epc(9000)])).status).toBe('done');
	});
	it('gear of several people coming back: only what most of it belongs to is ticked', async () => {
		const b = await other();
		await scanOut(booking, (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code, null, new Date(), s);
		expect((await scanOut(b, await codeOf(loose[0]), null, new Date(), s)).ok).toBe(true);
		const r = await read('in', [...inKit, loose[0]].map(epc)), a = await sortRead(ctx(), r);
		expect(a.ready.map((x) => x.tick)).toEqual([true, true, true, true, false]);
		expect(a.mind).toContain('2 different people');
		// A program that may not read borrowers is told the booking, never the person.
		const plain = JSON.stringify(await sortRead({ ...ctx(), nameless: true }, r));
		expect(plain).toContain(`booking #${b}`);
		expect(plain).not.toContain('Zed Quill');
		expect(JSON.stringify(await sortRead({ ...ctx(), nameless: true }, await read('out', [epc(loose[0])], booking)))).not.toContain('Zed Quill');
		expect(JSON.stringify(await sortRead(ctx(), await read('look', [epc(loose[0])])))).toContain('Zed Quill');
		expect(JSON.stringify(await sortRead({ ...ctx(), nameless: true }, await read('look', [epc(loose[0])])))).not.toContain('Zed Quill');
	});
});

describe('the line on top', () => {
	it('never sounds like a piece is missing when it only has no tag', async () => {
		await run(sql`DELETE FROM item_codes WHERE item_id = ${inKit[0]}`, s);
		const a = await sortRead(ctx(), await read('look', [epc(9000), ...inKit.map(epc)]));
		expect(a.head).toBe('Light kit B: all 3 pieces with an RFID tag are here. Check 1 by eye.');
		expect(a).toMatchObject({ whole: false, eye: [{ code: await codeOf(inKit[0]), words: '' }] });
	});
	it('is good news only when nothing is left to look for', async () => {
		const whole = async (way: Way, tags: string[], b: number | null = null) => (await sortRead(ctx(), await read(way, tags, b))).whole;
		expect(await whole('look', inKit.map(epc))).toBe(true);
		expect(await whole('look', inKit.slice(1).map(epc))).toBe(false);
		expect(await whole('look', [epc(9000)])).toBe(false);
		expect(await whole('look', loose.map(epc))).toBe(false);
		expect(await whole('out', inKit.map(epc), booking)).toBe(true);
		expect(await whole('out', inKit.slice(1).map(epc), booking)).toBe(false);
		expect(await whole('in', inKit.map(epc), booking)).toBe(false);
	});
	it('a tag on a piece inside a case is counted with its case', async () => {
		expect((await sortRead(ctx(), await read('out', [epc(9000), ...inKit.map(epc), epc(loose[0])], booking))).inCases).toBe(4);
	});
});

describe('a room is never quiet', () => {
	let next: number, inNext: number[];
	beforeEach(async () => {
		next = await kitByName('Light kit A', s);
		inNext = await addItems(await modelId('Light', 'Lighting', s), 5, [], next, s);
		for (const id of inNext) await addCode({ itemId: id }, epc(id), 'rfid', null, s);
		await addCode({ kitId: next }, epc(9001), 'rfid', null, s);
	});
	const look = async (...n: number[]) => sortRead(ctx(), await read('look', n.map(epc)));
	it('the case is whole, whatever else of the shop’s is heard', async () => {
		for (const stray of [[loose[0]], [inNext[0]], [inNext[0], inNext[1], loose[1]], [9001]]) {
			const a = await look(...inKit, ...stray);
			expect(a, String(stray)).toMatchObject({ head: 'Light kit B: all 4 pieces are here.', whole: true, missing: [], eye: [] });
			expect(a.found.filter((f) => !f.aside)).toHaveLength(4);
			expect(a.found.filter((f) => f.aside)).toHaveLength(stray.length);
		}
		expect((await look(...inKit, inNext[0])).found.find((f) => f.aside)!.where).toBe('In Light kit A: 1 of its 5 pieces read');
		expect((await look(...inKit, 9001)).found.find((f) => f.aside)).toMatchObject({ name: 'Light kit A', where: 'The tag on the case was read, and none of its pieces' });
	});
	it('a piece missing from the case is still missing with noise around it', async () => {
		const a = await look(...inKit.slice(1), inNext[0], loose[0]);
		expect(a).toMatchObject({ head: 'Light kit B: 3 of 4 pieces read. 1 didn’t answer.', whole: false, missing: [{ code: await codeOf(inKit[0]), where: '' }] });
	});
	it('two cases read together are both looked at', async () => {
		expect(await look(...inKit, ...inNext)).toMatchObject({ head: 'Light kit A: all 5 pieces are here. Light kit B: all 4 pieces are here.', whole: true });
		const a = await look(...inKit, ...inNext.slice(1));
		expect(a).toMatchObject({ head: 'Light kit A: 4 of 5 pieces read. 1 didn’t answer. Light kit B: all 4 pieces are here.', whole: false, missing: [{ code: await codeOf(inNext[0]), where: 'From Light kit A' }] });
		await run(sql`DELETE FROM item_codes WHERE item_id = ${inNext[0]}`, s);
		expect(await look(...inKit, ...inNext.slice(1))).toMatchObject({ head: 'Light kit A: all 4 pieces with an RFID tag are here. Check 1 by eye. Light kit B: all 4 pieces are here.', whole: false });
	});
	it('three cases or more are counted, not read out', async () => {
		const third = await kitByName('Light kit C', s), in3 = await addItems(await modelId('Light', 'Lighting', s), 3, [], third, s);
		for (const id of in3) await addCode({ itemId: id }, epc(id), 'rfid', null, s);
		expect(await look(...inKit, ...inNext, ...in3)).toMatchObject({ head: 'All 3 cases are whole.', whole: true });
		expect(await look(...inKit, ...inNext, ...in3.slice(1))).toMatchObject({ head: '1 of 3 cases has pieces that weren’t read.', whole: false });
		await run(sql`DELETE FROM item_codes WHERE item_id = ${in3[0]}`, s);
		expect(await look(...inKit, ...inNext, ...in3.slice(1))).toMatchObject({ head: '3 cases: every piece with an RFID tag is here. Check 1 by eye.', whole: false });
	});
	it('a stray piece of a case of the same kind doesn’t take the whole one’s place on the booking', async () => {
		const km = (await get<{ k: number }>(sql`SELECT kit_model_id AS k FROM kits WHERE id = ${kit}`, s))!.k;
		await run(sql`UPDATE kits SET kit_model_id = ${km} WHERE id = ${next}`, s);
		const a = await sortRead(ctx(), await read('out', [...inKit, inNext[0]].map(epc), booking));
		expect(a).toMatchObject({ head: 'Light kit B: all 4 pieces are here.', ready: [{ name: 'Light kit B', tick: true }], nearby: [{ name: 'Light kit A' }] });
	});
	it('coming back, a piece on the shelf says nothing about the rest of its case', async () => {
		await scanOut(booking, (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code, null, new Date(), s);
		await scanIn(await codeOf(inKit[0]), null, {}, s);
		expect(await sortRead(ctx(), await read('in', [epc(inKit[0])]))).toMatchObject({ missing: [], eye: [], nearby: [{ code: await codeOf(inKit[0]) }] });
		expect((await sortRead(ctx(), await read('in', [epc(inKit[1])]))).missing).toHaveLength(2);
		expect((await sortRead(ctx(), await read('in', [epc(9000)]))).missing).toHaveLength(3);
	});
	it('an audit is about its own list: what these add to it, never the rest of the cases they came from', async () => {
		await setEnabled('audits', true, null, s);
		const run1 = Number((await pluginDb().run(`INSERT INTO p_audits_runs (scope, scope_id, scope_name, created_at) VALUES ('kit', ?, 'Kit: Light kit B', ?)`, kit, now.toISOString())).lastInsertRowid);
		const first = await read('audit', [...inKit.slice(2), inNext[0]].map(epc), null, run1);
		expect(await sortRead(ctx(), first)).toMatchObject({ head: '2 of the 4 pieces in this audit, and 1 that isn’t part of it.', missing: [], eye: [] });
		await fillAudit(ctx(), first);
		expect((await sortRead(ctx(), await read('audit', inKit.slice(1).map(epc), null, run1))).head).toBe('1 more of the 4 pieces in this audit.');
	});
	it('hears a whole room at check-out, and tries only what the booking asks for', async () => {
		expect(TRY_AT_ONCE).toBe(MAX_TRIES);
		const shelf = await addItems(await modelId('Clamp', 'Grip', s), 900, [], null, s);
		for (const id of shelf) await run(sql`INSERT INTO item_codes (item_id, code, kind, added_at) VALUES (${id}, ${epc(id)}, 'rfid', ${now.toISOString()})`, s);
		const r = await read('out', [...shelf, ...inKit, ...loose].map(epc), booking);
		const t0 = Date.now(), a = await sortRead(ctx(), r);
		expect(Date.now() - t0).toBeLessThan(10_000);
		expect(a.all).toBe(true);
		expect(a.nearby).toHaveLength(901);
	});
	it('more of one kind than can be tried at once: the rest says it waits, and nothing is lost', async () => {
		const lens = await modelId('Lens', 'Lenses', s), shelf = await addItems(lens, TRY_AT_ONCE + 5, [], null, s);
		await run(sql`UPDATE items SET status = 'maintenance' WHERE model_id = ${lens} AND id NOT IN (${loose[0]}, ${loose[1]})`, s);
		for (const id of shelf) await run(sql`INSERT INTO item_codes (item_id, code, kind, added_at) VALUES (${id}, ${epc(id)}, 'rfid', ${now.toISOString()})`, s);
		const a = await sortRead(ctx(), await read('out', [...loose, ...shelf].map(epc), booking));
		expect(a.ready.length + a.refused.length + a.nearby.length).toBe(TRY_AT_ONCE + 8);
		expect(a.refused.filter((x) => x.words.startsWith('Too many for one go'))).toHaveLength(8);
	});
});

describe('beside the scan box', () => {
	it('reading out is offered while something is still to go, reading in while something is out', async () => {
		await setEnabled('tags', true, null, s);
		await saveSettings('tags', form({ reader: 'keyboard', speed: '115200' }), null, s);
		const links = async (status: string) => (await bookingLinks({ bookingId: booking, borrowerId: person, status }, s)).map((l) => [l.label, l.beside]);
		expect(await links('reserved')).toEqual([['Read tags to check out', 'checkout']]);
		for (const x of [(await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code, await codeOf(loose[0])]) expect((await scanOut(booking, x, null, new Date(), s)).ok).toBe(true);
		expect(await links('out')).toEqual([['Read tags to check in', 'checkin'], ['Read tags to check out', 'checkout']]);
		expect((await scanOut(booking, await codeOf(loose[1]), null, new Date(), s)).ok).toBe(true);
		expect(await links('out')).toEqual([['Read tags to check in', 'checkin']]);
		expect(await links('returned')).toEqual([]);
	});
});

describe('what is still to find', () => {
	it('counted stock is asked for by hand, less what was counted out, and what went out already isn’t asked for again', async () => {
		const bag = await modelId('Sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 9, code = 'SANDBAG1' WHERE id = ${bag}`, s);
		await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${booking}, ${bag}, 5)`, s);
		expect((await scanOut(booking, await codeOf(loose[0]), null, new Date(), s)).ok).toBe(true);
		const a = await sortRead(ctx(), await read('out', [epc(9000), ...inKit.map(epc)], booking));
		expect(a.wanted).toEqual([{ name: 'Lens', n: 1, by: 'read' }, { name: 'Sandbag', n: 5, by: 'hand' }]);
		expect(a.all).toBe(false);
	});
	it('a piece that is away stays a refusal, never “not needed”', async () => {
		await run(sql`UPDATE items SET status = 'maintenance' WHERE id = ${loose[2]}`, s);
		const a = await sortRead(ctx(), await read('out', loose.map(epc), booking));
		expect(a.nearby).toEqual([]);
		expect(a.refused.map((x) => x.code)).toEqual([await codeOf(loose[2])]);
	});
});

describe('a booking that can’t go yet', () => {
	it('says why once, and doesn’t ask for what was just read', async () => {
		const later = new Date(now.getTime() + 5 * 86400_000).toISOString(), end = new Date(now.getTime() + 7 * 86400_000).toISOString();
		await run(sql`UPDATE bookings SET pickup_at = ${later}, return_at = ${end} WHERE id = ${booking}`, s);
		const before = await ledger();
		const all4 = [epc(9000), ...inKit.map(epc)];
		const loose = (await all<{ id: number }>(sql`SELECT id FROM items WHERE kit_id IS NULL`, s)).map((x) => epc(Number(x.id)));
		const r = await sortRead(ctx(), { way: 'out', booking_id: booking, audit_id: null, codes: JSON.stringify([...all4, ...loose]) });
		expect(r.ready).toEqual([]);
		expect(r.refused.length).toBeGreaterThan(1);
		expect(r.blocked).toContain('starts on a later day');
		expect(r.wanted).toEqual([]);
		expect(await ledger()).toBe(before);
	});
});

describe('while the trigger is held', () => {
	const hear = (way: Way, codes: string[], o: { bookingId?: number; auditId?: number; kitId?: number } = {}) => heardSoFar(ctx(), { way, codes, ...o });
	it('a case counts up, piece by piece and by name, and nothing changes or is kept', async () => {
		const before = await ledger();
		for (let n = 1; n <= inKit.length; n++) {
			const h = await hear('look', inKit.slice(0, n).map(epc));
			expect(h).toMatchObject({ title: 'Light kit B', have: n, of: 4, whole: n === 4 });
			expect(h.rows.filter((r) => r.have)).toHaveLength(n);
		}
		expect((await hear('look', inKit.map(epc))).words).toBe('All here.');
		expect(await ledger()).toBe(before);
		expect(await pluginDb().all('SELECT id FROM p_tags_reads')).toEqual([]);
	});
	it('says what has not answered, and never calls a piece with no tag missing', async () => {
		await run(sql`DELETE FROM item_codes WHERE item_id = ${inKit[0]}`, s);
		const h = await hear('look', inKit.slice(1, 3).map(epc));
		expect(h).toMatchObject({ have: 2, of: 4, whole: false, words: expect.stringMatching(/^Not yet: .+\. 1 to check by eye\.$/) });
		expect(await hear('look', inKit.slice(1).map(epc))).toMatchObject({ have: 3, of: 4, whole: false, words: 'Everything with an RFID tag is here. Check 1 by eye.' });
	});
	it('a case that was asked for shows its pieces before any tag comes in', async () => {
		const id = await kitByName('Light kit B', s);
		expect(await hear('look', [], { kitId: id })).toMatchObject({ title: 'Light kit B', have: 0, of: 4, whole: false });
		expect(await hear('look', loose.map(epc))).toMatchObject({ title: 'Yours', have: loose.length, of: null });
		expect(await hear('look', ['E2801170000002FFFFFFFFFF'])).toMatchObject({ have: 0, of: null, also: '1 tag not yours, or not known.' });
	});
	it('for a booking: what it asks for, whatever else is heard, and it agrees with the list made at the end', async () => {
		const all = [...inKit, ...loose].map(epc);
		expect(await hear('out', [], { bookingId: booking })).toMatchObject({ have: 0, of: 3 });
		const h = await hear('out', all, { bookingId: booking });
		expect(h).toMatchObject({ have: 3, of: 3, whole: true, words: 'All here.' });
		expect((await sortRead(ctx(), await read('out', all, booking))).ready).toHaveLength(h.have);
		expect((await hear('out', inKit.slice(1).map(epc), { bookingId: booking })).rows.find((r) => r.name === 'Light kit B')).toMatchObject({ have: false, note: '3 of 4 pieces' });
	});
	it('coming back: counts what is out on the booking, and the page asks without keeping', async () => {
		await confirmRead(ctx(), await read('out', inKit.map(epc), booking), null);
		expect(await hear('in', [epc(inKit[0]), epc(loose[0])], { bookingId: booking })).toMatchObject({ have: 1, of: 4, whole: false, also: expect.stringContaining('1 piece of yours') });
		const n = (await pluginDb().all('SELECT id FROM p_tags_reads')).length, form = new FormData();
		for (const [k, v] of Object.entries({ way: 'in', booking: String(booking), tags: inKit.map(epc).join('\n') })) form.set(k, v);
		const page = { ...ctx(), form, url: new URL('http://x/admin/p/tags/read'), settings: { reader: 'keyboard' }, staffRole: 'staff', terms: { booking: 'Rental' }, zone: 'UTC', can: () => true };
		expect(await readPage.actions!.live(page as never)).toMatchObject({ ok: true, heard: { title: 'Back from this rental', have: 4, of: 4, whole: true } });
		expect(await readPage.actions!.live({ ...page, can: () => false } as never)).toMatchObject({ ok: false });
		expect(await pluginDb().all('SELECT id FROM p_tags_reads')).toHaveLength(n);
	});
});

describe('while the trigger is held: every kind of read', () => {
	const hear = (way: Way, codes: string[], o: { bookingId?: number; auditId?: number; kitId?: number; word?: string } = {}) => heardSoFar(ctx(), { way, codes, ...o });
	it('an audit counts what was found before and what this read adds, and gear that is not part of it apart', async () => {
		await setEnabled('audits', true, null, s);
		const run1 = Number((await pluginDb().run(`INSERT INTO p_audits_runs (scope, scope_id, scope_name, created_at) VALUES ('kit', ?, 'Kit: Light kit B', ?)`, kit, now.toISOString())).lastInsertRowid);
		expect(await hear('audit', [], { auditId: run1 })).toMatchObject({ title: 'In this audit', have: 0, of: 4, whole: false, words: '0 new with this read.' });
		expect(await hear('audit', [epc(inKit[0]), epc(inKit[1]), epc(loose[0])], { auditId: run1 })).toMatchObject({ have: 2, of: 4, whole: false, words: '2 new with this read, and 1 that isn’t part of it.', rows: [{ note: '' }, { note: '' }, { note: 'Not part of this audit' }] });
		expect(await hear('audit', inKit.map(epc), { auditId: run1 })).toMatchObject({ have: 4, of: 4, whole: true, words: 'All found.' });
		expect(await pluginDb().all('SELECT id FROM p_tags_reads')).toEqual([]);
	});
	it('two cases: the one that answered more leads, the one that was asked for leads before it, and the other is said', async () => {
		const next = await kitByName('Light kit A', s), inNext = await addItems(await modelId('Light', 'Lighting', s), 5, [], next, s);
		for (const id of inNext) await addCode({ itemId: id }, epc(id), 'rfid', null, s);
		const some = [...inKit.slice(0, 3), ...inNext.slice(0, 2)].map(epc);
		expect(await hear('look', [...some, epc(loose[0])])).toMatchObject({ title: 'Light kit B', have: 3, of: 4, also: `Also: Light kit A, 2 of ${inNext.length}. 1 other piece of yours.` });
		expect(await hear('look', some, { kitId: next })).toMatchObject({ title: 'Light kit A', have: 2, of: inNext.length, also: 'Also: Light kit B, 3 of 4.' });
	});
	it('a booking for one case alone counts its pieces, says what else is near, and what is out already', async () => {
		await run(sql`DELETE FROM booking_lines WHERE booking_id = ${booking} AND model_id IS NOT NULL`, s);
		expect(await hear('out', [...inKit.slice(0, 3), loose[0], loose[1]].map(epc), { bookingId: booking })).toMatchObject({ title: 'Light kit B', have: 3, of: 4, whole: false, also: '2 other things of yours nearby.' });
		await confirmRead(ctx(), await read('out', [epc(9000), ...inKit.map(epc)], booking), null);
		expect(await hear('out', [], { bookingId: booking, word: 'rental' })).toMatchObject({ have: 0, of: 0, whole: false, words: 'Everything on this rental is out already.' });
	});
	it('reading again counts what is near from this read only, and never what just went out on this booking', async () => {
		await confirmRead(ctx(), await read('out', [epc(9000), ...inKit.map(epc), epc(loose[0])], booking), null);
		const first = [...inKit.map(epc), epc(loose[0]), 'E2801170000002FF00000001'];
		const all = [...first, epc(loose[1])];
		const h = await heardSoFar(ctx(), { way: 'out', bookingId: booking, codes: all, fresh: [epc(loose[1])] });
		expect(h.also).not.toContain('nearby');
		expect(h.also).not.toContain('not yours');
		expect((await heardSoFar(ctx(), { way: 'out', bookingId: booking, codes: first })).also).toBe('1 tag not yours, or not known.');
	});
	it('a case with a piece no reader can see is never called whole while it is read', async () => {
		await run(sql`DELETE FROM item_codes WHERE item_id = ${inKit[0]}`, s);
		await run(sql`DELETE FROM booking_lines WHERE booking_id = ${booking} AND model_id IS NOT NULL`, s);
		for (const way of ['look', 'out'] as Way[]) expect(await hear(way, inKit.slice(1).map(epc), way === 'out' ? { bookingId: booking } : {}), way).toMatchObject({ whole: false, words: 'Everything with an RFID tag is here. Check 1 by eye.' });
	});
	it('a list with no booking says whose gear it is and how much, on the page that leads back to it', async () => {
		await confirmRead(ctx(), await read('out', inKit.map(epc), booking), null);
		await read('in', [...inKit, loose[1]].map(epc));
		const page = { ...ctx(), url: new URL('http://x/admin/p/tags/read'), settings: { reader: 'keyboard' }, terms: {}, zone: 'UTC', can: () => true };
		const { waiting } = (await readPage.load!(page as never)) as unknown as { waiting: Array<{ way: string; from: string; n: string }> };
		expect(waiting.find((w) => w.way === 'in')).toMatchObject({ from: expect.stringMatching(/^from \S/), n: '4 pieces to check in' });
	});
	it('several lists for one booking are one thing to do on Today; another way, or no booking, is its own', async () => {
		const send = async (way: Way, numbers: string[], bookingId: number | null) => expect((await keepRead(ctx(), { way, bookingId, auditId: null, numbers, source: 'api' })).ok).toBe(true);
		const count = async () => ((await plugin.hooks!.waiting!({ ...ctx(), settings: {} } as never)) as { count: number } | null)?.count ?? 0;
		await send('out', [epc(loose[0])], booking);
		await send('out', [epc(loose[1])], booking);
		expect((await openReads(ctx(), { bookingId: booking })).length).toBe(2);
		expect(await count()).toBe(1);
		await saveSettings('tags', form({ reader: 'none', speed: '115200' }), null, s);
		expect((await coreFor(null).scanOut!(booking, epc(9000))).ok).toBe(true);
		await send('in', [epc(inKit[0])], booking);
		expect(await count()).toBe(2);
		await send('in', [epc(inKit[1])], null);
		expect(await count()).toBe(3);
	});
	it('at a scan box or as a program’s one scan, an RFID tag checks nothing out or in; a label and a tap do', async () => {
		await saveSettings('tags', form({ reader: 'keyboard', speed: '115200' }), null, s);
		const NFC = '04A22B6A115C80';
		await addCode({ itemId: loose[1] }, NFC, 'nfc', null, s);
		const before = await ledger();
		for (const n of [epc(loose[0]), epc(loose[0]).toLowerCase(), `rfid:${epc(loose[0])}`, epc(9000)]) {
			expect(await stoppedScan('out', booking, n, s)).toMatchObject({ ok: false, calm: true, list: { href: `/admin/p/tags/read?way=out&booking=${booking}` } });
			expect(await coreFor(null).scanOut!(booking, n)).toMatchObject({ ok: false, message: expect.stringContaining('RFID tag') });
		}
		expect(await ledger()).toBe(before);
		// Someone chose these: a label in the hand, a phone held to one tag.
		expect(await stoppedScan('out', booking, await codeOf(loose[0]), s)).toBeNull();
		expect(await stoppedScan('out', booking, tapText(NFC), s)).toBeNull();
		expect((await coreFor(null).scanOut!(booking, await codeOf(loose[0]))).ok).toBe(true);
		expect((await coreFor(null).scanOut!(booking, NFC)).ok).toBe(true);
		const out = await ledger();
		expect(await stoppedScan('in', null, epc(loose[0]), s)).toMatchObject({ list: { href: '/admin/p/tags/read?way=in' } });
		expect(await coreFor(null).scanIn!(epc(loose[0]))).toMatchObject({ ok: false });
		expect(await ledger()).toBe(out);
		// The list itself still does what a person confirms.
		await confirmRead(ctx(), await read('in', [epc(loose[0])], booking), null);
		expect(await ledger()).not.toBe(out);
		// One tag at a time (None): a tag counts as a label. The plugin off: the same.
		await saveSettings('tags', form({ reader: 'none', speed: '115200' }), null, s);
		expect(await stoppedScan('in', null, epc(loose[1]), s)).toBeNull();
	});
	it('the numbers go along to the list: the page that reads opens with them, and only with tags’ numbers', async () => {
		const page = { ...ctx(), url: new URL(`http://x/admin/p/tags/read?way=out&booking=${booking}&heard=${epc(1)},<b>,${epc(2)}`), settings: { reader: 'keyboard' }, terms: {}, zone: 'UTC', can: () => true };
		expect(await readPage.load!(page as never)).toMatchObject({ heard: `${epc(1)}\n${epc(2)}` });
	});
	it('coming back with no booking chosen: the case that is back by its name, and gear that was never out apart', async () => {
		expect(await hear('in', [epc(loose[0])], { bookingId: booking })).toMatchObject({ have: 0, of: 0, words: 'Nothing is out on this booking.' });
		await confirmRead(ctx(), await read('out', inKit.map(epc), booking), null);
		expect(await hear('in', inKit.slice(0, 2).map(epc))).toMatchObject({ title: 'Light kit B', have: 2, of: 4, whole: false });
		expect(await hear('in', [...inKit, loose[0], loose[1]].map(epc))).toMatchObject({ title: 'Light kit B', have: 4, of: 4, whole: true, also: '2 pieces of yours that aren’t out.' });
	});
	it('gear counted by hand is said, and never waited for', async () => {
		const bag = await modelId('Sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', on_hand = 9, code = 'SANDBAG1' WHERE id = ${bag}`, s);
		await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) VALUES (${booking}, ${bag}, 5)`, s);
		expect(await hear('out', [...inKit, ...loose.slice(0, 2)].map(epc), { bookingId: booking })).toMatchObject({ have: 3, of: 3, whole: true, also: 'Counted by hand: 5 × Sandbag.' });
	});
	it('names up to three that have not answered, then counts them', async () => {
		expect((await hear('look', inKit.slice(0, 1).map(epc))).words.split(', ')).toHaveLength(3);
		expect((await hear('look', [], { kitId: kit })).words).toBe('Not yet: 4 of them.');
	});
	it('a very long list shows its first sixty and says how many more', async () => {
		const many = await addItems(await modelId('Cable', 'Cables', s), 63, [], null, s);
		for (const id of many) await addCode({ itemId: id }, epc(id), 'rfid', null, s);
		const h = await hear('look', many.map(epc));
		expect(h).toMatchObject({ title: 'Yours', have: 63, of: null, whole: false, words: '', more: 3 });
		expect(h.rows).toHaveLength(60);
	});
});

describe('a list that was read and left', () => {
	it('waits by its booking until its gear moved or two hours went by, once for the same thing', async () => {
		const first = await keepRead(ctx(), { way: 'out', bookingId: booking, numbers: [epc(loose[0])], source: 'page' }) as { id: number };
		const more = await keepRead(ctx(), { way: 'out', bookingId: booking, numbers: loose.slice(0, 2).map(epc), source: 'page' }) as { id: number };
		// The second says all of the first, so the first is over.
		expect((await readOf(pluginDb(), first.id))!.status).toBe('done');
		const ids = async (at = now) => (await openReads({ ...ctx(), now: at }, { bookingId: booking })).map((r) => Number(r.id));
		expect(await ids()).toEqual([more.id]);
		expect(await ids(new Date(now.getTime() + 3 * 3600_000))).toEqual([]);
		await saveSettings('tags', form({ reader: 'keyboard', speed: '115200' }), null, s);
		const links = await bookingLinks({ bookingId: booking, borrowerId: person, status: 'reserved' }, s);
		expect(links.map((l) => l.label)).toEqual([expect.stringMatching(/^Open the list of 2 tags read at /), 'Read tags to check out']);
		expect(links[0].href).toContain(`id=${more.id}`);
		await confirmRead(ctx(), (await readOf(pluginDb(), more.id))!, null);
		expect(await ids()).toEqual([]);
	});
	it('a step to do first comes back to the list, in the program’s own word', async () => {
		const wait: Plugin = { id: 'waits', name: 'Waits', description: 'Wants a signature.', version: 1, migrations: [], hooks: { beforeCheckout: () => ({ ok: false, hold: true, reason: 'Nothing on this booking goes out unsigned.', action: { label: 'Sign', href: '/p/waits/sign?booking=1&back=%2Fbookings%2F1' } }) } };
		setPluginSource(() => [plugin, audits, wait]);
		await setEnabled('waits', true, null, s);
		const { id } = await keepRead(ctx(), { way: 'out', bookingId: booking, numbers: inKit.map(epc), source: 'page' }) as { id: number };
		const d = await readPage.load!({ ...ctx(), url: new URL(`http://x/admin/p/tags/read?id=${id}`), settings: { reader: 'keyboard' }, staffRole: 'staff', terms: { booking: 'Rental', bookings: 'Rentals' }, zone: 'UTC', can: () => true } as never) as { sorted: { hold: { words: string; action: { href: string } } } };
		expect(d.sorted.hold.words).toBe('Nothing on this rental goes out unsigned.');
		expect(new URL(d.sorted.hold.action.href, 'http://x').searchParams.getAll('back')).toEqual([`/p/tags/read?id=${id}`]);
	});
	it('a piece on record as out with somebody else is said, and by number alone where names may not be read', async () => {
		const b = Number((await run(sql`INSERT INTO bookings (borrower_id, status, pickup_at, return_at, created_at) SELECT borrower_id, 'reserved', pickup_at, return_at, created_at FROM bookings WHERE id = ${booking}`, s)).lastInsertRowid);
		await run(sql`INSERT INTO booking_lines (booking_id, model_id, qty) SELECT ${b}, model_id, 1 FROM items WHERE id = ${loose[0]}`, s);
		expect((await scanOut(b, await codeOf(loose[0]), null, now, s)).ok).toBe(true);
		await run(sql`DELETE FROM booking_lines WHERE booking_id = ${booking} AND model_id IS NOT NULL`, s);
		const r = await read('out', [epc(loose[0]), ...inKit.map(epc)], booking);
		expect((await sortRead(ctx(), r)).nearby).toMatchObject([{ code: await codeOf(loose[0]), out: expect.stringMatching(new RegExp(`^On record as out on #${b} with .+\\.$`)) }]);
		expect((await sortRead({ ...ctx(), nameless: true }, r)).nearby[0].out).toBe(`On record as out on booking #${b}.`);
	});
});

describe('a booking waiting on one step', () => {
	it('says what it waits on once, on a case as on a loose piece, and confirming still goes through the scan', async () => {
		const wait: Plugin = { id: 'waits', name: 'Waits', description: 'Wants a signature.', version: 1, migrations: [], hooks: { beforeCheckout: () => ({ ok: false, hold: true, reason: 'Ada hasn’t signed yet.', action: { label: 'Ada signs now', href: '/bookings/1' } }) } };
		setPluginSource(() => [plugin, audits, wait]);
		expect(await setEnabled('waits', true, null, s)).toBe(true);
		const r = await sortRead(ctx(), { way: 'out', booking_id: booking, audit_id: null, codes: JSON.stringify([epc(9000), ...inKit.map(epc)]) });
		expect(r).toMatchObject({ hold: { words: 'Ada hasn’t signed yet.', action: { label: 'Ada signs now' } }, refused: [], ready: [{ held: 'Ada hasn’t signed yet.' }] });
		const kept = await keepRead(ctx(), { way: 'out', bookingId: booking, numbers: [epc(9000), ...inKit.map(epc)], source: 'page' });
		const done = await confirmRead(ctx(), (await readOf(pluginDb(), (kept as { id: number }).id))!, null);
		expect(done).toMatchObject({ ok: false, result: { done: [], refused: [{ message: 'Ada hasn’t signed yet.' }] } });
		expect(await all(sql`SELECT id FROM assignments WHERE booking_id = ${booking}`, s)).toEqual([]);
		expect((await readOf(pluginDb(), (kept as { id: number }).id))!.status).toBe('open');
	});
});

describe('only one piece of several waits', () => {
	it('the wait is said on that piece, and the rest can go', async () => {
		const one = loose[1];
		const wait: Plugin = { id: 'waits', name: 'Waits', description: 'Wants a look.', version: 1, migrations: [], hooks: { beforeCheckout: (_c: unknown, e: { itemId: number }) => (e.itemId === one ? { ok: false, hold: true, reason: 'Look at this one first.' } : { ok: true }) } } as unknown as Plugin;
		setPluginSource(() => [plugin, audits, wait]);
		expect(await setEnabled('waits', true, null, s)).toBe(true);
		const a = await sortRead(ctx(), await read('out', [epc(loose[0]), epc(one)], booking));
		expect(a.hold).toBeNull();
		expect(a.ready.map((x) => x.held)).toEqual(expect.arrayContaining(['', 'Look at this one first.']));
	});
});

describe('a reader app, through the API', () => {
	const call = async (method: string, path: string, token: string, body?: unknown) =>
		(await apiRequest({ method, path, query: new URLSearchParams(), headers: { authorization: `Bearer ${token}` }, body: body === undefined ? '' : JSON.stringify(body), network: `n${Math.random()}` }, 'https://gear.example.org', s))!;
	async function key(...scopes: string[]) {
		await setEnabled('api', true, null, s);
		const k = makeKey();
		await run(sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_at) VALUES (${k.kid}, ${k.hash}, 'Handheld', ${JSON.stringify(scopes)}, ${now.toISOString()})`, s);
		return k.key;
	}
	type Answer = { id: number; summary: string; status: string; ready: Array<{ code: string }>; done: unknown[]; message: string; url: string; error?: { code: string; field?: string } };
	it('a key can’t confirm its own list unless the setting says so: a person does, on its page or signed in to an app', async () => {
		const k = await key('custody:write');
		const a = (await call('POST', 'tag-reads', k, { way: 'out', booking_id: booking, tags: inKit.map(epc) })).json as Answer;
		const before = await ledger(), no = await call('POST', `tag-reads/${a.id}/check-out`, k);
		expect(no.status).toBe(409);
		expect((no.json as { error: { message: string } }).error.message).toContain(`A person confirms this list, at ${a.url}.`);
		expect((await ledger()).replace(/api_keys[\s\S]*?\n(?=p_)/, '')).toBe(before.replace(/api_keys[\s\S]*?\n(?=p_)/, ''));
		// A signed-in person's own app may, by the same address.
		const route = plugin.apiRoutes!.find((x) => x.op === 'checkOutTagRead')!;
		const mine = await route.run({ ...ctx(), staffId: 1, core: coreFor(null), settings: {}, origin: 'https://gear.example.org' } as never, { id: a.id, query: new URLSearchParams(), body: '', may: () => true, by: {} });
		expect(mine.status).toBe(200);
	});
	it('a look has nothing to confirm, so it never waits for anyone', async () => {
		const k = await key('custody:write');
		const a = (await call('POST', 'tag-reads', k, { way: 'look', tags: inKit.map(epc) })).json as Answer;
		expect(a).toMatchObject({ status: 'done', summary: 'Light kit B: all 4 pieces are here.' });
		expect(((await call('GET', 'tag-reads', k)).json as { data: Answer[] }).data).toEqual([]);
		// More numbers into it, and it still doesn't.
		await readMore(ctx(), (await readOf(pluginDb(), a.id))!, epc(loose[0]));
		expect((await readOf(pluginDb(), a.id))!.status).toBe('done');
	});
	it('sends a list, gets it sorted, confirms it, and the page has the same list', async () => {
		const k = await key('custody:write');
		expect((await saveSettings('tags', form({ reader: 'app', speed: '115200', keys_confirm: 'yes' }), null, s)).ok).toBe(true);
		const before = await ledger();
		const r = await call('POST', 'tag-reads', k, { way: 'out', booking_id: booking, reader: 'Handheld 2', tags: [epc(9000), ...inKit.map(epc), epc(inKit[0]).toLowerCase()] });
		expect(r.status).toBe(201);
		const a = r.json as Answer;
		expect(a).toMatchObject({ summary: 'Light kit B: all 4 pieces are here.', status: 'open', tag_count: 5, reader: 'Handheld 2', url: `https://gear.example.org/admin/p/tags/read?id=${a.id}` });
		expect((await ledger()).replace(/api_keys[\s\S]*?\n(?=p_)/, '')).toBe(before.replace(/api_keys[\s\S]*?\n(?=p_)/, ''));
		expect((await sortRead(ctx(), (await readOf(pluginDb(), a.id))!)).head).toBe(a.summary);
		expect(((await call('GET', 'tag-reads', k)).json as { data: Answer[] }).data).toEqual([expect.objectContaining({ id: a.id, tag_count: 5, url: a.url })]);
		const c = await call('POST', `tag-reads/${a.id}/check-out`, k);
		expect(c).toMatchObject({ status: 200, json: { status: 'done', message: '1 checked out.', done: [{ name: 'Light kit B' }] } });
		expect((await all(sql`SELECT id FROM assignments WHERE in_at IS NULL`, s)).length).toBe(4);
		expect((await call('POST', `tag-reads/${a.id}/check-in`, k)).status).toBe(409);
	});
	it('refuses a wrong way, tag list, booking and key in the API’s one shape', async () => {
		const k = await key('custody:write'), weak = await key('catalog:read');
		const bad = async (body: unknown) => (await call('POST', 'tag-reads', k, body));
		for (const [body, field] of [[{ way: 'up', tags: [] }, 'way'], [{ way: 'look', tags: 'x' }, 'tags'], [{ way: 'look', tags: [1] }, 'tags'], [{ way: 'audit', audit_id: 1, tags: ['A1'] }, 'audit_id']] as const) expect(((await bad(body)).json as Answer).error, JSON.stringify(body)).toMatchObject({ field });
		expect((await bad({ way: 'out', booking_id: 999, tags: ['A1'] })).status).toBe(422);
		expect((await bad({ way: 'look', tags: [] })).status).toBe(422);
		expect((await call('POST', 'tag-reads', weak, { way: 'look', tags: ['A1'] })).status).toBe(403);
		expect((await call('GET', 'tag-reads/77', k)).status).toBe(404);
		await setEnabled('tags', false, null, s);
		expect((await call('GET', 'tag-reads', k)).status).toBe(404);
	});
});
