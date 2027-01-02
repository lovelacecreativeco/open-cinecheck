// Other codes (opencinecheck.com/docs/developers/core-and-plugins, step 6): an item also scans as a maker's barcode or an old label. Each is one
// item's only and never another record's own code; a scan of one finds the item at checkout and on the scan page; the
// Items sheet brings them in, sends them out and Undo puts them back. And a brand on each model.
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { addCode, allOtherCodes, codesOf, otherCodes, otherCodesOf, otherCodesProblem, parseCodes, readCode, removeCode, resolveCode, setOtherCodes } from '../../src/lib/server/item-codes';
import { newCode } from '../../src/lib/server/codes';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { scanStation } from '../../src/lib/server/scan';
import { fieldViews } from '../../src/lib/server/record-fields';
import { tagKindOf } from '../../src/lib/tag-number';
import { freshWhere, onPostgres } from '../fresh-db';

let s: Store;
let a: number, b: number, codeA: string, codeB: string;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-item-codes'));
	useStore(s);
	[a, b] = await addItems(await modelId('Lens', 'Lenses', s), 2, [], null, s);
	[codeA, codeB] = (await all<{ code: string }>(sql`SELECT code FROM items ORDER BY id`, s)).map((r) => r.code);
});

describe('other codes', () => {
	it('are read as a scanner reads them, and each is one item’s only', async () => {
		expect(parseCodes(' 0123-abc, old-77;0123-ABC  ')).toEqual(['0123-ABC', 'OLD-77']);
		expect(await otherCodesProblem(['UPC-1'], a, s)).toBeNull();
		await setOtherCodes(a, ['UPC-1'], s);
		expect(await otherCodesProblem(['UPC-1'], b, s)).toBe(`UPC-1 is already the code of item ${codeA}.`);
		expect(await otherCodesProblem([codeB], a, s)).toBe(`${codeB} is already the code of item ${codeB}.`);
		expect(await otherCodesProblem([codeA], a, s)).toBe(`${codeA} is this item’s own code already.`);
		expect(await otherCodesProblem(Array.from({ length: 11 }, (_, i) => `X${i}`), a, s)).toMatch(/at most 10/);
		expect(await resolveCode('UPC-1', s)).toBe(codeA.toUpperCase());
		expect(await resolveCode('NOPE', s)).toBe('NOPE');
		// A new label code never takes one.
		expect(await newCode(s)).not.toBe('UPC-1');
		// Gone with the item.
		await run(sql`DELETE FROM items WHERE id = ${a}`, s);
		expect(await get(sql`SELECT 1 AS x FROM item_codes`, s)).toBeUndefined();
	});

	it('are never the code of a kit, a counted model or an option, nor too long', async () => {
		const km = (await run(sql`INSERT INTO kit_models (name, created_at) VALUES ('Lens kit', 'x')`, s)).lastInsertRowid;
		await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${km}, 'KIT-9', 'Lens kit 9', 'x')`, s);
		const bags = await modelId('Sandbag', 'Grip', s);
		await run(sql`UPDATE models SET tracking = 'bulk', code = 'BAG-1' WHERE id = ${bags}`, s);
		await run(sql`INSERT INTO model_options (model_id, name, code, created_at) VALUES (${bags}, '15 lb', 'BAG-15', 'x')`, s);
		expect(await otherCodesProblem(['KIT-9'], a, s)).toBe('KIT-9 is already the code of kit KIT-9.');
		expect(await otherCodesProblem(['BAG-1'], a, s)).toBe('BAG-1 is already the code of Sandbag.');
		expect(await otherCodesProblem(['BAG-15'], null, s)).toBe('BAG-15 is already the code of 15 lb.');
		expect(await otherCodesProblem(['X'.repeat(65)], a, s)).toMatch(/too long/);
		expect(await otherCodesProblem(['X'.repeat(64)], a, s)).toBeNull();
		// Replaced whole, in the order given, for that item only.
		await setOtherCodes(b, ['KEEP'], s);
		await setOtherCodes(a, ['Z-1', 'A-1'], s);
		await setOtherCodes(a, ['Z-2', 'A-2'], s);
		expect(await otherCodes(a, s)).toEqual(['Z-2', 'A-2']);
		expect([...(await otherCodesOf([a, b], s))]).toEqual(expect.arrayContaining([[a, ['Z-2', 'A-2']], [b, ['KEEP']]]));
		expect(await allOtherCodes(s)).toEqual(await otherCodesOf([a, b], s));
	});

	it('a scan of one finds the item on the scan page', async () => {
		await setOtherCodes(a, ['MAKER-555'], s);
		const r = await scanStation('maker-555', null, new Date(), s);
		expect(r).toMatchObject({ kind: 'info', verdict: 'Not out', message: expect.stringContaining(`(${codeA})`) });
	});

	it('a number that can only be a tag’s is kept as a tag, and one kept before that was known becomes one', async () => {
		const codes = ['E28011700000020F00004001', '04A22B6A115C80', '0000A123', '5012345678900', '012345678901234567890123', 'AABBCCDD11223344'];
		await setOtherCodes(a, codes, s);
		const kinds = async () => Object.fromEntries((await codesOf({ itemId: a }, s)).map((c) => [c.code, c.kind]));
		const want = Object.fromEntries(codes.map((c) => [c, tagKindOf(c)]));
		expect(Object.values(want)).toEqual(['rfid', 'nfc', '', '', '', '']);
		expect(await kinds()).toEqual(want);
		await run(sql`UPDATE item_codes SET kind = ''`, s);
		const file = readFileSync(`migrations/${onPostgres() ? 'postgres' : 'sqlite'}/041_tags_in_other_codes.sql`, 'utf8').replace(/^--.*$/gm, '');
		for (const one of file.split(';').filter((x) => x.trim())) await run(sql.raw(one), s);
		expect(await kinds()).toEqual(want);
		// A phone's made-up number is refused here too.
		expect(await otherCodesProblem(['08:3F:91:C2'], a, s)).toContain('new number every time');
	});

	it('one tag is one thing, whichever way its number was written, in the box or on a sheet', async () => {
		const N = '04A22B6A115C81', L = 'E2801170DDDD020F00000001', other = async (c: string) => otherCodesProblem(parseCodes(c), b, s);
		const ways = [N, '0x' + N, '0X' + N.toLowerCase(), N.match(/../g)!.join(':'), N.match(/../g)!.join(' '), N.match(/../g)!.reverse().join('-'), 'nfc:' + N];
		for (const typed of ways) {
			await setOtherCodes(a, parseCodes(typed), s);
			for (const w of ways.filter((x) => !x.includes(' '))) expect(await resolveCode(readCode(w).code, s), `${typed} read as ${w}`).toBe(codeA);
			expect(await resolveCode('0X' + N, s)).toBe(codeA);
			for (const w of ways) expect(await other(w), `${typed} then ${w}`).toContain(codeA);
			// The API's door too, with a kind and without, and a scan with the word still in it.
			for (const w of ways.filter((x) => !x.includes(' '))) for (const kind of ['', 'nfc', 'rfid'] as const) expect(await addCode({ itemId: b }, w, kind, null, s), `${typed} then ${w} by a program`).toMatchObject({ ok: false });
			expect(await resolveCode('nfc:' + N, s)).toBe(codeA);
		}
		for (const typed of [L, '0x' + L, '3000' + L, 'rfid: ' + L.match(/..../g)!.join(' ')]) {
			await setOtherCodes(a, parseCodes(typed), s);
			expect(await codesOf({ itemId: a }, s), typed).toMatchObject([{ code: L, kind: 'rfid' }]);
			expect(await other('0x' + L)).toContain(codeA);
		}
	});
	it('a program’s writing goes through the same door: the word is read, and a kind it can’t be is put right', async () => {
		expect(await addCode({ itemId: a }, 'rfid:000000000000000000008888', '', null, s)).toMatchObject({ ok: true, code: '000000000000000000008888' });
		await addCode({ itemId: a }, 'E2801170DDDD020F00000009', 'nfc', null, s);
		await addCode({ itemId: a }, '04A22B6A115C99', 'rfid', null, s);
		await addCode({ itemId: a }, 'rfid:shelf', '', null, s);
		expect(await codesOf({ itemId: a }, s)).toMatchObject([{ code: '000000000000000000008888', kind: 'rfid' }, { code: 'E2801170DDDD020F00000009', kind: 'rfid' }, { code: '04A22B6A115C99', kind: 'nfc' }, { code: 'RFID:SHELF', kind: '' }]);
		expect(await resolveCode('000000000000000000008888', s)).toBe(codeA);
		expect(await removeCode({ itemId: a }, 'rfid:000000000000000000008888', null, s)).toBe(true);
	});
	it('fours of digits alone are one tag when a group comes back, and codes in a list stay codes', () => {
		expect(parseCodes('0000 0000 0000 0000 0000 1234')).toEqual(['000000000000000000001234']);
		expect(parseCodes('3014 0000 0000 0000 0000 5678')).toEqual(['301400000000000000005678']);
		expect(parseCodes('1001 1002 1003 1004 1005 1006')).toEqual(['1001', '1002', '1003', '1004', '1005', '1006']);
		expect(parseCodes('epc: 100000000000000000008888')).toEqual(['RFID:100000000000000000008888']);
		expect(parseCodes('rfid: 1000 0000 1000 8888')).toEqual(['RFID:1000000010008888']);
	});
	it('a column of tags is read beside Other codes, and adds to what is there', async () => {
		await setOtherCodes(a, ['UPC-1'], s);
		const go = async (sheet: string) => {
			const p = await checkSheet('items', sheet, null, new Date(), s);
			expect(p.problems, sheet).toEqual([]);
			const done = await applySheet('items', sheet, p.print, null, new Date(), s);
			return { p, id: (done as { id: number }).id };
		};
		const { p, id } = await go(`code,other_codes,rfid,nfc\n${codeA},"UPC-1, OLD-2",000000000000000000005678,04A22B6A115C77\n`);
		expect(p.columns?.ignored ?? []).toEqual([]);
		expect(await codesOf({ itemId: a }, s)).toMatchObject([{ code: 'UPC-1', kind: '' }, { code: 'OLD-2', kind: '' }, { code: '000000000000000000005678', kind: 'rfid' }, { code: '04A22B6A115C77', kind: 'nfc' }]);
		await undoSheet(id, null, new Date(), s);
		expect(await otherCodes(a, s)).toEqual(['UPC-1']);
		// On its own it adds too, and an export that has the column loses nothing.
		await go(`code,rfid\n${codeA},000000000000000000005678\n`);
		expect(await otherCodes(a, s)).toEqual(['UPC-1', '000000000000000000005678']);
		const head = (await exportSheet('items', s)).split('\n');
		const wider = [head[0].trim() + ',epc', ...head.slice(1).filter(Boolean).map((l) => `${l.trim()},${l.includes(codeB) ? '000000000000000000005679' : ''}`)].join('\n');
		await go(wider);
		expect([await otherCodes(a, s), await otherCodes(b, s)]).toEqual([['UPC-1', '000000000000000000005678'], ['000000000000000000005679']]);
		expect((await checkSheet('items', `code,rfid\n${codeA},-\n`, null, new Date(), s)).problems[0].message).toContain('other_codes');
	});
	it('a word before a number says which tag it is, and it goes out and comes back with it', async () => {
		expect(parseCodes('rfid:301400000000000000005678, nfc: 12345678, RFID:04A22B6A115C81, rfid:shelf 3')).toEqual(['RFID:301400000000000000005678', 'NFC:12345678', '04A22B6A115C81', 'RFID:SHELF', '3']);
		await setOtherCodes(a, parseCodes('rfid:301400000000000000005678, OLD-1'), s);
		expect(await codesOf({ itemId: a }, s)).toMatchObject([{ code: '301400000000000000005678', kind: 'rfid' }, { code: 'OLD-1', kind: '' }]);
		expect(await otherCodes(a, s)).toEqual(['301400000000000000005678', 'OLD-1']);
		const out = await exportSheet('items', s);
		expect(out).toContain('RFID:301400000000000000005678, OLD-1');
		expect(await checkSheet('items', out, null, new Date(), s)).toMatchObject({ added: 0, changed: 0 });
		// A sheet whose heading says it turns a plain code into a tag, and Undo turns it back.
		await setOtherCodes(b, ['301400000000000000009999'], s);
		const sheet = `code,epc\n${codeB},301400000000000000009999\n`, p = await checkSheet('items', sheet, null, new Date(), s);
		const done = await applySheet('items', sheet, p.print, null, new Date(), s);
		expect(done.ok && (await codesOf({ itemId: b }, s))[0].kind).toBe('rfid');
		await undoSheet((done as { id: number }).id, null, new Date(), s);
		expect((await codesOf({ itemId: b }, s))[0].kind).toBe('');
	});
	it('numbers kept with 0x, and RFID labels numbered in a row, are put in order by the update', async () => {
		const add = (code: string, item: number) => run(sql`INSERT INTO item_codes (code, item_id, pos, kind) VALUES (${code}, ${item}, 0, '')`, s);
		for (const c of ['0XE2801170DDDD020F00000001', '0X04A22B6A115C81', '000000000000000000001234', '0XRAY-9', '0X04A22B6A115C99']) await add(c, a);
		// The same tag on something else already: a person has to say whose it is.
		await add('04A22B6A115C99', b);
		const file = readFileSync(`migrations/${onPostgres() ? 'postgres' : 'sqlite'}/042_one_shape_of_tag.sql`, 'utf8').replace(/^--.*$/gm, '');
		for (const one of file.split(';').filter((x) => x.trim())) await run(sql.raw(one), s);
		expect(Object.fromEntries((await codesOf({ itemId: a }, s)).map((c) => [c.code, c.kind]))).toEqual({ E2801170DDDD020F00000001: 'rfid', '04A22B6A115C81': 'nfc', '000000000000000000001234': 'rfid', '0XRAY-9': '', '0X04A22B6A115C99': '' });
	});

	it('come in on the Items sheet, go out with it, and Undo puts them back', async () => {
		const first = `code,other_codes\n${codeA},"UPC-1, old-9"\n`;
		const p1 = await checkSheet('items', first, null, new Date(), s);
		expect(p1.problems).toEqual([]);
		const done = await applySheet('items', first, p1.print, null, new Date(), s);
		expect(done.ok).toBe(true);
		expect(await otherCodes(a, s)).toEqual(['UPC-1', 'OLD-9']);
		const out = await exportSheet('items', s);
		expect(out).toContain(`${codeA},Lens,Lenses,,in_service,,,,,"UPC-1, OLD-9",`);
		expect(await checkSheet('items', out, null, new Date(), s)).toMatchObject({ added: 0, changed: 0 });
		// Someone else's, or another item's code as a row's code: refused in words.
		const clash = await checkSheet('items', `code,other_codes\n${codeB},UPC-1\n`, null, new Date(), s);
		expect(clash.problems).toEqual([{ line: 2, message: `Lens ${codeB}: UPC-1 is already the code of item ${codeA}.` }]);
		const asRow = await checkSheet('items', `code,serial\nold-9,S1\n`, null, new Date(), s);
		expect(asRow.problems[0].message).toBe(`old-9 is one of item ${codeA}’s other codes. To change that item, put ${codeA} in the code column.`);
		// A new item with its own.
		const add = `model,other_codes\nLens,EAN-42\n`;
		const p2 = await checkSheet('items', add, null, new Date(), s);
		expect((await applySheet('items', add, p2.print, null, new Date(), s)).ok).toBe(true);
		expect(await resolveCode('EAN-42', s)).not.toBe('EAN-42');
		// Undo the first: the codes it set go.
		expect(await undoSheet((done as { id: number }).id, null, new Date(), s)).toMatchObject({ restored: 1 });
		expect(await otherCodes(a, s)).toEqual([]);
	});
});

describe('brand', () => {
	it('is on every model’s page and its sheet, with no plugin', async () => {
		const m = await modelId('Lens', 'Lenses', s);
		expect((await fieldViews('model', m, 'staff', s)).map((v) => v.label)).toEqual(['Brand', 'Value']);
		const sheet = 'name,manufacturer\nLens,Acme Optics\n';
		const p = await checkSheet('models', sheet, null, new Date(), s);
		expect(p.columns.read).toContain('manufacturer as brand');
		expect((await applySheet('models', sheet, p.print, null, new Date(), s)).ok).toBe(true);
		expect((await fieldViews('model', m, 'staff', s))[0].shown).toBe('Acme Optics');
	});
});
