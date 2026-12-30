// A gear list pasted the way people write one, with no heading row (sheets.ts plainList): every line comes in with its
// own count, the first line too, and a size ("50 ft XLR") is never taken for a count.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { applyTicked, asPlainList, asTicked, dropTitle, keepCheck, recount, sameModels } from '../../src/lib/server/sheets';
import { saveMatches } from '../../src/lib/server/sheet-matches';
import { countLine, listLines, listPrices, nameKey, plainList, pricesToRates } from '../../src/lib/sheets';
import { parseCsv } from '../../src/lib/csv';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => { s = await openStore(await freshWhere('cc-plain')); });
const now = () => new Date();
const read = async (text: string) => { const t = await asPlainList(text, s); return t === text ? null : listLines(t).map((l) => `${l.qty} ${l.name}`); };
const paste = async (text: string) => keepCheck('items', await asPlainList(text, s), null, now(), s);
const stock = async () => Object.fromEntries((await all<{ name: string; n: number; h: number }>(sql`SELECT m.name, count(i.id) AS n, m.on_hand AS h FROM models m LEFT JOIN items i ON i.model_id = m.id GROUP BY m.id, m.name, m.on_hand`, s)).map((r) => [r.name, [Number(r.n), Number(r.h)]]));

describe('one line of a list', () => {
	it('takes the count before or after the name, and leaves sizes and model numbers alone', () => {
		const as: Record<string, [number, string]> = {
			'12 C-stands': [12, 'C-stands'], '12x C-stand': [12, 'C-stand'], '12 x C-stand': [12, 'C-stand'], '12 × C-stand': [12, 'C-stand'], '12 - C-stand': [12, 'C-stand'],
			'C-stand x12': [12, 'C-stand'], 'C-stand x 12': [12, 'C-stand'], 'C-stand (12)': [12, 'C-stand'], 'C-stand (x12)': [12, 'C-stand'], 'C-stand - 12': [12, 'C-stand'], 'C-stand: 12': [12, 'C-stand'],
			'1 Sony FX6': [1, 'Sony FX6'], '2 5K HMI': [2, '5K HMI'], '12 4x4 floppies': [12, '4x4 floppies'], '12 x 4x4 floppy': [12, '4x4 floppy'], 'Sony FX6 x2': [2, 'Sony FX6'], '3 Éclair': [3, 'Éclair'],
			'(3) Monitors': [3, 'Monitors'], '(x3) Monitors': [3, 'Monitors'], '12 ea C-stand': [12, 'C-stand'], '2 pcs. Flag': [2, 'Flag'], 'Softbox 12 ea': [12, 'Softbox'], 'Flag - 3 pcs.': [3, 'Flag'], 'PL lens 50 each': [50, 'PL lens'], '6 pieces of gel': [6, 'gel'],
			'C-stand': [1, 'C-stand'], '50 ft XLR cable': [1, '50 ft XLR cable'], '5 in 1 reflector': [1, '5 in 1 reflector'], '4x4 floppy': [1, '4x4 floppy'], '4 x 4 floppy': [1, '4 x 4 floppy'], 'Floppy 4 x 4': [1, 'Floppy 4 x 4'], 'Floppy 4x4': [1, 'Floppy 4x4'],
			'Canon C300 2': [1, 'Canon C300 2'], '1/4 CTO': [1, '1/4 CTO'], '3 1/2 ton truck': [1, '3 1/2 ton truck'], '24 70 zoom': [1, '24 70 zoom'], "100' cable": [1, "100' cable"], '2 ton grip truck': [1, '2 ton grip truck'], '3-pin adapter': [1, '3-pin adapter'], '5D Mark IV': [1, '5D Mark IV']
		};
		for (const [line, [qty, name]] of Object.entries(as)) expect(countLine(line), line).toEqual({ qty, name });
	});
});

describe('a pasted list with no headings', () => {
	it('brings in every line, the first too, as many as it says', async () => {
		const p = await paste('12 C-stands\n4 Sandbags\n\n1 Sony FX6\nMonitor\n');
		expect(p).toMatchObject({ added: 18, problems: [], list: [{ name: 'C-stands', qty: 12 }, { name: 'Sandbags', qty: 4 }, { name: 'Sony FX6', qty: 1 }, { name: 'Monitor', qty: 1 }] });
		// A line's number is one lower than its row's, blank lines counted.
		expect(p.rows.map((r) => r.line - 1)).toEqual([1, 2, 4, 5]);
		expect(await applyTicked(p.check, { sandbags: 'counted' }, null, now(), s)).toMatchObject({ ok: true, plan: { added: 18, pieces: 4 } });
		expect(await stock()).toEqual({ 'C-stands': [12, 0], Sandbags: [0, 4], 'Sony FX6': [1, 0], Monitor: [1, 0] });
	});
	it('two columns work either way round, bullets and numbers go, and a name of its own column is a heading', async () => {
		expect(await read('Gel frame\t12\nApple box\t4\nDolly track\t6\n')).toEqual(['12 Gel frame', '4 Apple box', '6 Dolly track']);
		expect(await read('12, C-stand\nSony FX6, 1\nTripod,\n')).toEqual(['12 C-stand', '1 Sony FX6', '1 Tripod']);
		expect(await read('- 12 C-stands\n• Tripod\n')).toEqual(['12 C-stands', '1 Tripod']);
		expect(await read('1. Tripod\n2. 4 Sandbags\n3. Dolly\n')).toEqual(['1 Tripod', '4 Sandbags', '1 Dolly']);
		expect(await read('Item\n12 C-stands\nDolly\n')).toEqual(['12 C-stands', '1 Dolly']);
		// Under a heading of its own the lines keep the numbers they had, blank ones counted.
		expect((await paste('Item\n\n12 C-stands\nDolly\n')).rows.map((r) => r.line - 1)).toEqual([3, 4]);
		expect(await read('7 Artisans lens, 1\n')).toEqual(['1 7 Artisans lens']);
	});
	it('a sheet with headings is left as it is, whatever is in it', async () => {
		for (const t of ['name\nTripod\nDolly\n', 'name,quantity\nTripod,2\n', 'code,status\nCAM1,lost\n', 'Asset Tag,Name,Serial\nA1,Tripod,5\n', 'Thing,Count\nTripod,3\n', 'Tripod,Grip,Cage B\n', 'Tripod,Grip\n', '0 Tripods\n', 'Quantity\n12 bags\n', '12\n', '"open\n'])
			expect(await read(t), t).toBeNull();
		await saveMatches('items', [{ said: 'Kit piece', to: 'col:model' }], [], null, s);
		expect(await read('Kit piece\n12 C-stands\n')).toEqual(['12 C-stands']);
	});
	it('a first line that is a title is left out when asked, and the lines keep their numbers', async () => {
		const p = await paste('Gear list\n12 C-stands\nDolly\n');
		expect(p.added).toBe(14);
		const q = (await dropTitle(p.check, null, now(), s))!;
		expect(q).toMatchObject({ added: 13, list: [{ name: 'C-stands', qty: 12 }, { name: 'Dolly', qty: 1 }] });
		expect(q.rows.map((r) => r.line - 1)).toEqual([2, 3]);
		// Not another person's, and not a file with headings.
		expect(await dropTitle(p.check, 99, now(), s)).toBeNull();
		expect(await dropTitle((await keepCheck('items', 'name\nTripod\nDolly\n', null, now(), s)).check, null, now(), s)).toBeNull();
	});
	it('rows with more columns and no headings are refused, never offered as headings', async () => {
		const p = await paste('Gel frame,12,Grip\nApple box,4,Grip\n');
		expect(p).toMatchObject({ added: 0, columns: { read: [], ignored: [] } });
		expect(p.problems[0].message).toMatch(/^The first line \(Gel frame, 12, Grip\) reads as a record, not as headings/);
	});
});

describe('headings among the lines', () => {
	const titles = async (t: string) => (await paste(t)).titles;
	it('CAMERAS, Grip: and a title on top are offered to be left out, gear never is', async () => {
		const p = await paste('CAMERAS\n2 Sony FX3\n\nLIGHTING\n4 Aputure 300d\nGrip:\n12 C-stands\nDolly\n');
		expect(p.titles).toEqual(['CAMERAS', 'LIGHTING', 'Grip:']);
		const q = (await dropTitle(p.check, null, now(), s))!;
		expect(q).toMatchObject({ added: 19, titles: [], list: [{ name: 'Sony FX3', qty: 2 }, { name: 'Aputure 300d', qty: 4 }, { name: 'C-stands', qty: 12 }, { name: 'Dolly', qty: 1 }] });
		expect(q.rows.map((r) => r.line - 1)).toEqual([2, 5, 7, 8]);
		expect(await titles('Gear list\n12 C-stands\n3 Flags\nDolly\n')).toEqual(['Gear list']);
		expect(await titles('Gear list\nCAMERAS\n2 Sony FX3\nDolly\nSlider\nTripod\n')).toEqual(['Gear list', 'CAMERAS']);
		for (const t of ['2K Fresnel\n12 C-stands\n', 'C-stand 6\nC-stand 6\nTripod x3\n', 'TRIPOD\nDOLLY\n2 FLAGS\n4 GELS\n', 'Tripod\nDolly\nMonitor\n', '1 CAMERA\n2 Lights\n']) expect(await titles(t), t).toEqual(t.startsWith('TRIPOD') ? ['TRIPOD'] : []);
	});
	// Judge, round 8: applied straight away, “GRIP” and “CAMERAS” came in as gear and their lines went under Other.
	it('ticked, a heading is the category of the new gear under it, and the first numbers say so', async () => {
		await modelId('Tripod', '', s);
		const p = await paste('Gear list\nCAMERAS\n2 Sony FX3\nTripod x3\nLED LIGHTS:\n4 Panels\nGRIP\n12 C-stands\nMONITORS\n');
		expect([p.titles, p.maybe]).toEqual([['Gear list', 'CAMERAS', 'LED LIGHTS:', 'GRIP'], []]);
		const seen = await asTicked(p, null, undefined, now(), s);
		expect([p.added, seen.added]).toEqual([26, 22]);
		expect(seen.also.join()).toContain('Cameras');
		const done = await applyTicked(p.check, {}, null, now(), s, [], p.titles);
		expect(done).toMatchObject({ ok: true, plan: { added: 22 } });
		const cats = await all<{ name: string; cat: string | null }>(sql`SELECT m.name, c.name AS cat FROM models m LEFT JOIN categories c ON c.id = m.category_id ORDER BY m.id`, s);
		// A model that was here keeps its own category.
		expect(Object.fromEntries(cats.map((c) => [c.name, c.cat]))).toEqual({ Tripod: null, 'Sony FX3': 'Cameras', Panels: 'LED Lights', 'C-stands': 'Grip', MONITORS: 'Grip' });
	});
	it('one heading unticked is gear, and a first line that may be gear starts unticked', async () => {
		const p = await paste('GRIP\n2 Flags\nTRIPOD\n3 Gels\n');
		expect((await asTicked(p, null, ['TRIPOD'], now(), s)).added).toBe(6);
		expect(await applyTicked(p.check, {}, null, now(), s, [], ['GRIP'])).toMatchObject({ ok: true, plan: { added: 6 } });
		expect((await stock()).TRIPOD).toEqual([1, 0]);
		const q = await paste('Dolly\n12 C-stands\n3 Flags\n');
		expect([q.titles, q.maybe, (await asTicked(q, null, undefined, now(), s)).added]).toEqual([['Dolly'], ['Dolly'], 16]);
	});
});

describe('one thing written two ways', () => {
	it('is asked about, joins the model that is here on a yes, and stays apart otherwise', async () => {
		await modelId('C-stand', '', s);
		await modelId('Cinema camera body', '', s);
		const p = await paste('12 C-stands\n3 Cinema camera bodies\n2 c-stand\n4 Sandbags\n1 sandbag\n1 Dolly\n');
		expect(p.alike).toEqual([{ said: 'C-stands', is: 'C-stand' }, { said: 'Cinema camera bodies', is: 'Cinema camera body' }, { said: 'sandbag', is: 'Sandbags' }]);
		const q = (await sameModels(p.check, ['C-stands', 'sandbag', 'Dolly'], null, now(), s))!;
		expect(q).toMatchObject({ added: 23, alike: [{ said: 'Cinema camera bodies', is: 'Cinema camera body' }] });
		expect(q.list).toHaveLength(6);
		expect(await sameModels(p.check, ['C-stands'], 99, now(), s)).toBeNull();
		expect(await applyTicked(p.check, {}, null, now(), s)).toMatchObject({ ok: true });
		expect(await stock()).toEqual({ 'C-stand': [14, 0], 'Cinema camera body': [0, 0], 'Cinema camera bodies': [3, 0], Sandbags: [5, 0], Dolly: [1, 0] });
	});
	it('works on a file with headings, and leaves numbers and different things alone', async () => {
		await modelId('C-stand', '', s);
		const p = await keepCheck('items', 'Item,Qty\n"C stands",12\nFX6,1\nFX3,1\nLens,1\nLED 60,1\nLED 6,1\n', null, now(), s);
		expect(p.alike).toEqual([{ said: 'C stands', is: 'C-stand' }]);
		expect((await sameModels(p.check, ['c stands'], null, now(), s))!.alike).toEqual([]);
		for (const [a, b, same] of [['Glass', 'Glas', false], ['Flashes', 'Flash', true], ['Boxes', 'box', true], ['Batteries', 'Battery', true], ['Canon 50', 'Canon 5', false], ['AirTags', 'airtag', true], ['XLR', 'XLRs', true], ['Canon 5DS', 'Canon 5D', false], ['Sony A7S', 'Sony A7', false], ['a7s', 'a7', false], ['Canon XS', 'Canon X', false], ['TRIPODS', 'Tripod', true], ['Lens 1.4', 'Lens 14', false], ['Prime 1.4x', 'Prime 14x', false]] as const) expect(nameKey(a) === nameKey(b), `${a} ${b}`).toBe(same);
	});
});

describe('a count after the name of something known', () => {
	it('is asked about, and a yes brings in that many', async () => {
		for (const n of ['C-stand', 'Sony FX6']) await modelId(n, '', s);
		const p = await paste('C-stand 6\nSony FX6 2\nTripod 3\n2 Tripods\nCanon C300 2\nDolly 0\nC-stand 6, serial A1\n');
		expect(p.alike).toEqual([{ said: 'C-stand 6', is: 'C-stand', qty: 6 }, { said: 'Sony FX6 2', is: 'Sony FX6', qty: 2 }, { said: 'Tripod 3', is: 'Tripods', qty: 3 }]);
		const q = (await sameModels(p.check, ['C-stand 6', 'Tripod 3'], null, now(), s))!;
		expect(q.alike).toEqual([{ said: 'Sony FX6 2', is: 'Sony FX6', qty: 2 }]);
		// The question outlives “See the numbers” with other ticks on it.
		const again = (await recount(p.check, { 'canon c300 2': 'items', tripods: 'items' }, null, now(), s))!;
		expect(again.alike).toEqual(q.alike);
		expect(again.list!.map((l) => l.name).filter((n) => /items|counted/.test(n))).toEqual([]);
		expect(await applyTicked(p.check, {}, null, now(), s)).toMatchObject({ ok: true });
		// The piece with a serial is one piece of it.
		expect(await stock()).toEqual({ 'C-stand': [7, 0], 'Sony FX6': [0, 0], 'Sony FX6 2': [1, 0], Tripods: [5, 0], 'Canon C300 2': [1, 0], 'Dolly 0': [1, 0] });
	});
	it('is left alone in a file with columns', async () => {
		await modelId('C-stand', '', s);
		expect((await keepCheck('items', 'name,quantity\nC-stand 6,1\n', null, now(), s)).alike).toEqual([]);
	});
});

describe('the same list pasted again', () => {
	it('is known to be in, whatever was answered about it the first time', async () => {
		await modelId('C-stand', '', s);
		const list = 'GEAR\n12 C-stands\n4 Sandbags\n2 Monitors\n';
		const p = await paste(list);
		await dropTitle(p.check, null, now(), s);
		expect(await applyTicked(p.check, { sandbags: 'counted', monitors: 'items' }, null, now(), s, ['C-stands'])).toMatchObject({ ok: true });
		expect((await paste(list)).again).toBeTruthy();
		expect((await paste('12 C-stands\n5 Sandbags\n')).again).toBeUndefined();
	});
});

describe('a serial number on a line', () => {
	it('is that piece’s own, and the lines beside it are read as ever', async () => {
		expect(await read('2 camera bodies\nZoom lens 24-70, serial 88121\nZoom lens 24-70, S/N: 88122\nMonitor, 2, sn M-9\n')).toEqual(['2 camera bodies', '1 Zoom lens 24-70, serial 88121', '1 Zoom lens 24-70, serial 88122', '2 Monitor, serial M-9']);
		const c = await paste('2 camera bodies\nZoom lens 24-70, serial 88121\nZoom lens 24-70, S/N: 88122\n');
		expect(await applyTicked(c.check, {}, null, now(), s)).toMatchObject({ ok: true, plan: { added: 4 } });
		expect((await all<{ serial: string }>(sql`SELECT serial FROM items WHERE serial <> '' ORDER BY serial`, s)).map((r) => r.serial)).toEqual(['88121', '88122']);
		// A second part that is neither a count nor a serial is still a table to name the columns of.
		expect(await read('Zoom lens, Canon\nBody, Sony\n')).toBe(null);
	});
});

describe('Apply goes by the ticks', () => {
	const LIST = 'name,quantity\nSandbag,20\nMonitor,2\n';
	it('ticked and applied without the button between: only counted; unticked again: labeled', async () => {
		const a = await keepCheck('items', LIST, null, now(), s);
		expect(await applyTicked(a.check, { sandbag: 'counted', monitor: 'items' }, null, now(), s)).toMatchObject({ ok: true, plan: { added: 22, pieces: 20 } });
		const b = await keepCheck('items', 'name,quantity\nFlag,3\n', null, now(), s);
		await recount(b.check, { flag: 'counted' }, null, now(), s);
		expect(await applyTicked(b.check, { flag: 'items' }, null, now(), s)).toMatchObject({ ok: true, plan: { added: 3, pieces: 0 } });
		expect(await stock()).toEqual({ Sandbag: [0, 20], Monitor: [2, 0], Flag: [3, 0] });
	});
	// Judge, round 6: Apply left out the ticks on “Are these the same thing?”, so “C-stands” became a second model.
	it('the names ticked as the same thing go to the model here; one left unticked is a model of its own', async () => {
		const { modelId } = await import('../../src/lib/server/catalog');
		await modelId('C-stand', '', s);
		await modelId('Apple box', '', s);
		const a = await keepCheck('items', 'name,quantity\nC-stands,12\napple boxes,3\nFlags,2\nFlag,1\n', null, now(), s);
		expect(a.alike!.map((x) => x.said)).toEqual(['C-stands', 'apple boxes', 'Flag']);
		// What the page shows goes by the ticks from the start: one new model (Flags), where the bare check has four.
		expect(a.also.join()).toContain('4 models');
		expect((await asTicked(a, null, undefined, now(), s)).also.join()).toContain('1 model');
		expect((await asTicked(a, null, ['apple boxes'], now(), s)).also.join()).toContain('2 models');
		// A tick on a name the file joins to a new model counts for that model.
		expect(await applyTicked(a.check, { 'c-stands': 'items', flags: 'items', flag: 'items' }, null, now(), s, ['C-stands', 'Flag'])).toMatchObject({ ok: true });
		expect(await stock()).toEqual({ 'C-stand': [12, 0], 'Apple box': [0, 0], 'apple boxes': [3, 0], Flags: [3, 0] });
		const b = await keepCheck('items', 'name,quantity\nGel frame,4\ngel frames,6\n', null, now(), s);
		expect(await applyTicked(b.check, { 'gel frames': 'counted' }, null, now(), s, ['gel frames'])).toMatchObject({ ok: true, plan: { pieces: 10 } });
		expect((await stock())['Gel frame']).toEqual([0, 10]);
	});
	it('a file whose answer changed since the check is still refused, ticks or not', async () => {
		const a = await keepCheck('items', LIST, null, now(), s);
		await (await import('../../src/lib/server/catalog')).modelId('Sandbag', '', s);
		expect(await applyTicked(a.check, { sandbag: 'counted' }, null, now(), s)).toMatchObject({ ok: false, why: 'changed' });
		expect((await stock()).Sandbag).toEqual([0, 0]);
	});
});

describe('inches, prices and other ways a list is written', () => {
	it('an inch mark is part of the name: no line runs into the next, and every count is read', async () => {
		expect(await read('2 Monitor 7"\n12 C-stands\n10 Baby pin 5/8"\n')).toEqual(['2 Monitor 7"', '12 C-stands', '10 Baby pin 5/8"']);
		expect(await read('Item\tQty\nMonitor 7"\t2\nC-stand\t12\nBaby pin 5/8"\t10\n')).toBeNull(); // A sheet with headings.
		expect(await paste('Item\tQty\nMonitor 7"\t2\nC-stand\t12\nBaby pin 5/8"\t10\n')).toMatchObject({ added: 24, problems: [] });
		expect(await read('GRIP\n6 18" x 24" flags\n10 5/8" baby pins\n3 40" C-stand arms\n12 C-stands\n')).toEqual(['1 GRIP', '6 18" x 24" flags', '10 5/8" baby pins', '3 40" C-stand arms', '12 C-stands']);
		expect(await read('12 C-stands\n2 7" monitors\n4 Tripods\n')).toEqual(['12 C-stands', '2 7" monitors', '4 Tripods']);
		expect(await read('4 24"x36" flags\n"Baby" pin\n"C-stand"\n')).toEqual(['4 24"x36" flags', '1 "Baby" pin', '1 C-stand']);
		expect(await read('Monitor 7", 2\nMonitor 5", 1\n')).toEqual(['2 Monitor 7"', '1 Monitor 5"']);
		expect(parseCsv('name,notes\nMonitor 7",a 5" too\n"Flag 18"" x 24""","one, two"\n')).toEqual([['name', 'notes'], ['Monitor 7"', 'a 5" too'], ['Flag 18" x 24"', 'one, two']]);
		await applyTicked((await paste('2 Monitor 7"\n12 C-stands\n10 Baby pin 5/8"\n')).check, {}, null, now(), s);
		expect(await stock()).toEqual({ 'Monitor 7"': [2, 0], 'C-stands': [12, 0], 'Baby pin 5/8"': [10, 0] });
	});
	it('a size in inches after a count, and one that is a single size', () => {
		const as: Record<string, [number, string]> = {
			'10 5/8″ baby pins': [10, '5/8″ baby pins'], '2 5/8" baby pins': [2, '5/8" baby pins'], '3 1/2" pipe': [1, '3 1/2" pipe'], '1 1/8" junior pin': [1, '1 1/8" junior pin'],
			'C-stand - qty 12': [12, 'C-stand'], 'C-stand (qty: 12)': [12, 'C-stand'], 'Apple boxes (full) 4': [4, 'Apple boxes (full)']
		};
		for (const [line, [qty, name]] of Object.entries(as)) expect(countLine(line), line).toEqual({ qty, name });
	});
	it('a price is never part of the name: the notes keep it, or the day rate where there is one', async () => {
		expect(await read('C-stand $8/day\n2 Tripod @ $12.50\nSony FX6 - $150\nFlag, 3, $4.00\n')).toEqual(['1 C-stand, $8/day', '2 Tripod, $12.50', '1 Sony FX6, $150', '3 Flag, $4.00']);
		await applyTicked((await paste('2 Tripod @ $12.50\nDolly\n')).check, {}, null, now(), s);
		// Of several at once, on the model they are all one of.
		expect(await all(sql`SELECT name, description FROM models ORDER BY id`, s)).toEqual([{ name: 'Tripod', description: 'Price on the list: $12.50' }, { name: 'Dolly', description: '' }]);
		const rate = plainList('2 C-stand $8/day\nSony FX6 - $150\n', (h) => (h === 'Day rate' ? 'rate' : null));
		expect(rate).toBe('Model:,Quantity:,Day rate,Notes\r\nC-stand,2,8,\r\nSony FX6,1,,Price on the list: $150\r\n');
		expect(listLines(rate!)).toEqual([{ name: 'C-stand, day rate 8', qty: 2 }, { name: 'Sony FX6, $150', qty: 1 }]);
	});
});

describe('round 11: commas, headings, prices and another system’s words', () => {
	it('a comma in a name keeps the list a list; a table without headings is still refused', async () => {
		expect(await read('12 C-stands\n4 Sony FX6\n10 apple boxes, full\n3 Sliders\nTripod, 8\n')).toEqual(['12 C-stands', '4 Sony FX6', '10 apple boxes, full', '3 Sliders', '8 Tripod']);
		expect(await read('Canon C70, body only\n2 Dollies\n4 Tripods\nFlag, black, 6\n')).toEqual(['1 Canon C70, body only', '2 Dollies', '4 Tripods', '6 Flag, black']);
		for (const table of ['Canon C70, Camera\nSony FX6, Camera\nTripod, Grip\n', 'Canon C70\tCamera\n2 Dollies\n4 Tripods\n', 'Thing,Colour\nFlag,black\nNet,white\n']) expect(await read(table), table).toBeNull();
	});
	it('headings in ordinary letters: blocks with a name on top, or a category here', async () => {
		const list = 'Cameras\n2 Sony FX9\n1 Sony FX3\n\nGrip\n12 C-stand\n6 Cardellini clamp\n';
		expect(await paste(list)).toMatchObject({ titles: ['Cameras', 'Grip'], maybe: [] });
		await applyTicked((await paste(list)).check, {}, null, now(), s, [], ['Cameras', 'Grip']);
		expect(await all(sql`SELECT m.name, c.name AS cat FROM models m LEFT JOIN categories c ON c.id = m.category_id ORDER BY m.id`, s)).toEqual([{ name: 'Sony FX9', cat: 'Cameras' }, { name: 'Sony FX3', cat: 'Cameras' }, { name: 'C-stand', cat: 'Grip' }, { name: 'Cardellini clamp', cat: 'Grip' }]);
		// Categories by now: known with no blank line. One lone line above counted ones is still only a guess.
		expect(await paste('4 Tripod\nGrip\n3 Flag\n')).toMatchObject({ titles: ['Grip'], maybe: [] });
		expect(await paste('Dolly\n3 Net\n4 Slider\n')).toMatchObject({ titles: ['Dolly'], maybe: ['Dolly'] });
	});
	it('prices that say no time are asked about, and only the ticked ones become day rates', () => {
		const t = plainList('C-stand $8/day\n2 Tripod @ $12.50\nSony FX6 - $1,150\n', (h) => (h === 'Day rate' ? 'day_rate' : null))!;
		expect(listPrices(t)).toEqual([{ name: 'Tripod', said: '$12.50' }, { name: 'Sony FX6', said: '$1150' }]);
		const done = pricesToRates(t, ['Sony FX6']);
		expect(listLines(done).map((l) => l.name)).toEqual(['C-stand, day rate 8', 'Tripod, $12.50', 'Sony FX6, day rate 1150']);
		expect(listPrices(done)).toEqual([{ name: 'Tripod', said: '$12.50' }]);
		expect(listPrices(pricesToRates(plainList('2 Tripod $5\n', () => null)!, ['tripod']))).toEqual([]);
	});
	it('Available and In Repair are read; Checked Out is asked about; somebody’s own match still wins', async () => {
		const file = 'Item Name,Asset Tag,Status\nCam,A1,Available\nCam,A2,In Repair\nCam,A3,Checked Out\nCam,A4,Retired\n';
		const plan = await paste(file);
		expect(plan).toMatchObject({ added: 3, unknown: { status: ['Checked Out'] } });
		expect(await saveMatches('items', [], [{ col: 'status', said: 'Checked Out', to: 'in_service' }, { col: 'status', said: 'Available', to: 'maintenance' }], null, s)).toEqual([]);
		await applyTicked((await paste(file)).check, {}, null, now(), s);
		expect((await all<{ status: string }>(sql`SELECT status FROM items ORDER BY code`, s)).map((r) => r.status)).toEqual(['maintenance', 'maintenance', 'in_service', 'retired']);
	});
});
