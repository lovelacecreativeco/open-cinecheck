// Tags on items and kits (opencinecheck.com/docs/plugins/tags): one tag is one thing's, however its number is written, and an exact code always
// wins, so what is printed today scans as it did.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, kitByName, modelId } from '../../src/lib/server/catalog';
import { addCode, codesOf, codesProblem, otherCodesProblem, parseCodes, readScan, removeCode, resolveCode, setCodes, setOtherCodes } from '../../src/lib/server/item-codes';
import { findByCode, scanIn } from '../../src/lib/server/custody';
import { tagForms, tapText } from '../../src/lib/tag-number';
import { applySheet, checkSheet, exportSheet, undoSheet } from '../../src/lib/server/sheets';
import { freshWhere } from '../fresh-db';

let s: Store;
let a: number, b: number, kit: number, codeA: string, codeB: string, codeK: string;
const NFC = '04A22B6A115C80';
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-gear-codes'));
	useStore(s);
	[a, b] = await addItems(await modelId('Lens', 'Lenses', s), 2, [], null, s);
	kit = await kitByName('Light kit 1', s);
	codeA = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${a}`, s))!.code;
	codeB = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${b}`, s))!.code;
	codeK = (await get<{ code: string }>(sql`SELECT code FROM kits WHERE id = ${kit}`, s))!.code;
});

describe('a tag on an item or a kit', () => {
	it('is found however it is written, on an item and on a whole case', async () => {
		expect(await addCode({ itemId: a }, '04:a2:2b:6a:11:5c:80', 'nfc', null, s)).toEqual({ ok: true, code: NFC, already: false });
		for (const w of tagForms(NFC)) expect(await findByCode(w.toLowerCase(), s), w).toMatchObject({ kind: 'item', id: a });
		expect(await addCode({ kitId: kit }, 'E28011700000020F1234ABCD', 'rfid', null, s)).toMatchObject({ ok: true });
		expect(await findByCode('e2 80 11 70 00 00 02 0f 12 34 ab cd', s)).toMatchObject({ kind: 'kit', id: kit });
		expect(await codesOf({ kitId: kit }, s)).toMatchObject([{ code: 'E28011700000020F1234ABCD', kind: 'rfid' }]);
	});
	it('is one thing’s only, in every way of writing it, and says whose', async () => {
		await addCode({ itemId: a }, NFC, 'nfc', null, s);
		for (const w of ['80:5C:11:6A:2B:A2:04', '04-A2-2B-6A-11-5C-80']) {
			expect(await addCode({ itemId: b }, w, 'nfc', null, s)).toMatchObject({ ok: false, holder: `item ${codeA}` });
			expect(await addCode({ kitId: kit }, w, 'nfc', null, s)).toMatchObject({ ok: false });
			expect(await otherCodesProblem([w], b, s)).toContain(codeA);
			expect(await codesProblem([w], { kitId: kit }, s)).toContain(codeA);
		}
		// The same tag again on the same item is no mistake.
		expect(await addCode({ itemId: a }, '805C116A2BA204', 'nfc', null, s)).toEqual({ ok: true, code: NFC, already: true });
		expect(await removeCode({ itemId: b }, NFC, null, s)).toBe(false);
		expect(await removeCode({ itemId: a }, NFC, null, s)).toBe(true);
		expect(await addCode({ itemId: b }, NFC, 'nfc', null, s)).toMatchObject({ ok: true });
	});
	it('says no in words to what can’t be a tag', async () => {
		const said = async (raw: string) => {
			const r = await addCode({ itemId: a }, raw, 'nfc', null, s);
			return r.ok ? 'ok' : r.message;
		};
		expect(await said('08:11:22:33')).toContain('new number every time');
		expect(await said('tag:|https://x.example/g/ABC')).toContain('gives no number');
		expect(await said('K7QM4X')).toContain('isn’t a tag’s number');
		expect(await said('')).toContain('Nothing was read');
		expect(await said(codeB)).toContain('isn’t a tag’s number');
		expect(await codesOf({ itemId: a }, s)).toEqual([]);
	});
	it('a tag someone else’s label could be read as is refused', async () => {
		await run(sql`UPDATE items SET code = '805C116A2BA204' WHERE id = ${b}`, s);
		expect(await addCode({ itemId: a }, NFC, 'nfc', null, s)).toMatchObject({ ok: false, holder: 'item 805C116A2BA204' });
	});
});

describe('what is printed scans as before', () => {
	it('two shop barcodes that are each other backwards stay two', async () => {
		await setOtherCodes(a, ['12345678'], s);
		expect(await otherCodesProblem(['78563412'], b, s)).toBeNull();
		await setOtherCodes(b, ['78563412'], s);
		expect(await resolveCode('12345678', s)).toBe(codeA);
		expect(await resolveCode('78563412', s)).toBe(codeB);
		// Neither is taken for a tag, so another way of writing them is nobody's.
		expect(await resolveCode('12:34:56:78', s)).toBe('12:34:56:78');
	});
	it('an own label is never taken over by a tag that reads like it', async () => {
		await run(sql`UPDATE items SET code = 'ABCDEF01' WHERE id = ${b}`, s);
		// Written past the check, as an old database might hold it.
		await run(sql`INSERT INTO item_codes (code, item_id, pos, kind) VALUES ('01EFCDAB', ${a}, 0, 'nfc')`, s);
		expect(await findByCode('ABCDEF01', s)).toMatchObject({ kind: 'item', id: b });
	});
	it('a tag in the Other codes box keeps being a tag when the box is saved', async () => {
		await addCode({ itemId: a }, NFC, 'nfc', null, s);
		await setCodes({ itemId: a }, ['5012345678900', NFC], s);
		expect((await codesOf({ itemId: a }, s)).map((c) => [c.code, c.kind])).toEqual([['5012345678900', ''], [NFC, 'nfc']]);
		expect(parseCodes('04 a2 2b 6a 11 5c 80, OLD-1')).toEqual([NFC, 'OLD-1']);
		expect(parseCodes('10 20 30 40')).toEqual(['10', '20', '30', '40']);
	});
	it('a change of codes marks the record as changed, for an app that keeps a copy', async () => {
		await run(sql`UPDATE kits SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ${kit}`, s);
		await addCode({ kitId: kit }, NFC, 'nfc', null, s);
		expect((await get<{ u: string }>(sql`SELECT updated_at AS u FROM kits WHERE id = ${kit}`, s))!.u > '2025').toBe(true);
	});
});

describe('a tap', () => {
	it('goes by the tag’s number, then by the link on it, then says the number', async () => {
		await addCode({ itemId: a }, NFC, 'nfc', null, s);
		expect(await readScan(tapText('04:a2:2b:6a:11:5c:80', `https://gear.example/g/${codeB}`), s)).toBe(codeA);
		expect(await readScan(tapText('04:99:99:99', `https://gear.example/g/${codeK}`), s)).toBe(codeK);
		expect(await readScan(tapText('', `https://gear.example/g/${codeK}`), s)).toBe(codeK);
		expect(await readScan(tapText('04:99:99:99', 'https://elsewhere.example/menu'), s)).toBe('04999999');
		const no = await scanIn(tapText('04:99:99:99'), null, {}, s);
		expect(no).toMatchObject({ ok: false });
		expect(no.message).toBe('No item or kit has the tag 04999999. Add it on the page of the gear it is on.');
	});
	it('a link holds an old label’s code as it is', async () => {
		await run(sql`UPDATE items SET code = 'LIB/000 123' WHERE id = ${b}`, s);
		expect(await readScan('https://gear.example/g/LIB%2F000%20123', s)).toBe('LIB/000 123');
	});
});

describe('on the Kits spreadsheet', () => {
	const ofKit = async () => (await codesOf({ kitId: kit }, s)).map((c) => c.code);
	it('goes out, comes back unchanged, is set from a file and undone', async () => {
		await addCode({ kitId: kit }, NFC, 'nfc', null, s);
		const out = await exportSheet('kits', s);
		expect(out).toContain(`${codeK},Light kit 1,Light kit,in_service,${NFC}`);
		expect(await checkSheet('kits', out, null, new Date(), s)).toMatchObject({ added: 0, changed: 0 });
		const file = `code,rfid tag\n${codeK},"E28011700000020F1234ABCD, ${NFC}"\n`;
		const p = await checkSheet('kits', file, null, new Date(), s);
		expect(p.problems).toEqual([]);
		const done = await applySheet('kits', file, p.print, null, new Date(), s);
		// A column of tags adds what is new after what the kit has.
		expect(await ofKit()).toEqual([NFC, 'E28011700000020F1234ABCD']);
		expect((await codesOf({ kitId: kit }, s)).map((c) => c.kind)).toEqual(['nfc', 'rfid']);
		expect(await undoSheet((done as { id: number }).id, null, new Date(), s)).toMatchObject({ restored: 1 });
		expect(await ofKit()).toEqual([NFC]);
	});
	it('refuses in words what is something else’s, on the Kits and the Items sheet', async () => {
		await addCode({ itemId: a }, NFC, 'nfc', null, s);
		const own = await checkSheet('kits', `code,other_codes\n${codeK},80:5C:11:6A:2B:A2:04\n`, null, new Date(), s);
		expect(own.problems[0].message).toContain(`item ${codeA}`);
		const row = await checkSheet('kits', `code,name,kit_model\n${NFC},New case,Light kit\n`, null, new Date(), s);
		expect(row.problems[0].message).toBe(`Code ${NFC} is the code of item ${codeA} already. Give the kit another code, or leave it empty for a new one.`);
		await setCodes({ kitId: kit }, ['CASE-9'], s);
		const item = await checkSheet('items', 'code,model\nCASE-9,Lens\n', null, new Date(), s);
		expect(item.problems[0].message).toBe(`CASE-9 is one of kit ${codeK}’s other codes. Give the item another code, or leave it empty for a new one.`);
	});
	it('a new kit comes with its codes, and undoing the import takes both away', async () => {
		const file = 'name,kit_model,other_codes\nLight kit 2,Light kit,CASE-2\n';
		const p = await checkSheet('kits', file, null, new Date(), s);
		const done = await applySheet('kits', file, p.print, null, new Date(), s);
		expect(done.ok).toBe(true);
		expect(await findByCode('case-2', s)).toMatchObject({ kind: 'kit' });
		await undoSheet((done as { id: number }).id, null, new Date(), s);
		expect(await findByCode('case-2', s)).toBeNull();
		expect(await all(sql`SELECT code FROM kit_codes`, s)).toEqual([]);
	});
});
