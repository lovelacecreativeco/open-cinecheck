// The Items sheet's quantity and Kept as (opencinecheck.com/docs/reference/spreadsheet-columns): a row of n adds exactly n, or n on hand for a model
// that is only counted; one label or serial number is never guessed into several; Undo takes the same ones away.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, type Store } from '../../src/lib/server/db';
import { applyCheck, checkSheet, exportSheet, keepCheck, recentSheetImports, recount, sheetImport, undoSheet } from '../../src/lib/server/sheets';
import { saveMatches } from '../../src/lib/server/sheet-matches';
import { keepAs } from '../../src/lib/sheets';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-sheet-qty'));
});
const now = () => new Date();
const check = (text: string) => checkSheet('items', text, null, now(), s);
const bring = async (text: string, kept: Record<string, 'items' | 'counted'> = {}) => {
	let plan = await keepCheck('items', text, null, now(), s);
	if (Object.keys(kept).length) plan = (await recount(plan.check, kept, null, now(), s))!;
	const r = await applyCheck(plan.check, null, now(), s);
	if (!r.ok) throw new Error(`not applied: ${r.why} ${JSON.stringify(r.plan?.problems)}`);
	return { plan, id: r.id };
};
const per = async () => Object.fromEntries((await all<{ name: string; n: number }>(sql`SELECT m.name, count(i.id) AS n FROM models m LEFT JOIN items i ON i.model_id = m.id GROUP BY m.name`, s)).map((r) => [r.name, Number(r.n)]));
const model = (name: string) => get<{ tracking: string; on_hand: number; description: string }>(sql`SELECT tracking, on_hand, description FROM models WHERE name = ${name}`, s);

describe('quantity on the Items sheet', () => {
	it('adds exactly as many as the row says, each with its own code, and Undo takes them all away', async () => {
		const { plan, id } = await bring('Name,Category,Quantity\nTripod,Support,8\nLight stand,Grip,\nTripod,Support,3\n');
		expect(plan).toMatchObject({ added: 12, doing: 3, problems: [] });
		expect(await per()).toEqual({ Tripod: 11, 'Light stand': 1 });
		expect(Number((await get<{ n: number }>(sql`SELECT count(DISTINCT code) AS n FROM items`, s))!.n)).toBe(12);
		const gone = await undoSheet(id, null, now(), s);
		expect(gone).toMatchObject({ kept: 0 });
		expect(await per()).toEqual({});
	});

	it('refuses a quantity on a row that names one item, and one that isn’t a whole number', async () => {
		const p = await check('code,model,serial,quantity,other_codes\nT1,Tripod,,2,\n,Tripod,S-1,2,\n,Tripod,,2,X9\n,Tripod,,1.5,\n,Tripod,,0,\n,Tripod,S-2,1,\n');
		expect(p.problems.map((x) => x.line)).toEqual([2, 3, 4, 5, 6]);
		expect(p.problems[0].message).toMatch(/asks for 2, and code T1 can only be one item/);
		expect(p.added).toBe(1);
	});

	it('stops at what rows of several may label in one file; rows of one still go on, and undo and the list say pieces apart', async () => {
		const p = await check(`model,quantity\n${Array.from({ length: 41 }, (_, i) => `M${i},500`).join('\n')}\n`);
		expect(p.added).toBe(5000);
		expect(p.problems).toHaveLength(31);
		expect(p.problems[0]).toMatchObject({ line: 12, message: expect.stringContaining('at most 5,000 labeled items in one file') });
		expect((await check(`model,quantity\n${Array.from({ length: 10 }, (_, i) => `M${i},500`).join('\n')}\nOne more,1\n`)).added).toBe(5001);
	});

	it('an import keeps how many of what it added are only counted', async () => {
		const { id } = await bring('model,quantity\nSandbag,10\nTripod,7\n', { sandbag: 'counted' });
		expect(await sheetImport(id, s)).toMatchObject({ added: 17, pieces: 10 });
		expect((await recentSheetImports(8, s))[0]).toMatchObject({ added: 17, pieces: 10 });
	});

	it('a model already here is never pointed at a question that isn’t asked', async () => {
		await bring('model\nTripod\n');
		const p = await check('model,quantity\nTripod,600\n');
		expect(p.problems[0].message).toContain('split the row, or add a model of its own');
		expect(p.problems[0].message).not.toContain('Tick it');
	});

	it('“x12” and “12 ea” are 12; “12 lb” is asked about by nobody and refused as a quantity', async () => {
		expect(await check('model,quantity\nFlag,x12\nStand,3 ea\nClamp,2 pcs.\n')).toMatchObject({ added: 17, problems: [] });
		expect((await check('model,quantity\nSandbag,12 lb\n')).problems[0].message).toContain('must be a whole number');
		expect((await check('model,count\nSandbag,12 lb\n')).columns.counts ?? []).toEqual([]);
	});

	it('a column an administrator matched is still offered, whatever they chose, and can be forgotten on its own', async () => {
		await saveMatches('items', [{ said: 'Amount', to: 'col:quantity' }, { said: 'Kind', to: 'skip' }, { said: 'Remark', to: 'notes' }], [], null, s);
		const text = 'model,Amount,Kind,Remark\nClamp,4,A,old\n';
		expect((await check(text)).columns.guessed).toEqual([{ said: 'Amount', key: 'quantity', kept: true }, { said: 'Kind', key: 'skip', kept: true }, { said: 'Remark', key: 'notes', kept: true }]);
		await saveMatches('items', [{ said: 'Amount', to: '' }], [], null, s);
		const again = await check(text);
		expect(again).toMatchObject({ added: 1, columns: { counts: ['Amount'] } });
		expect(again.columns.guessed?.map((g) => g.said)).toEqual(['Kind', 'Remark']);
	});

	it('one row labels at most 500, and offers to only count more', async () => {
		const c = await keepCheck('items', 'model,quantity\nBolt,9999\nTripod,2\n', null, now(), s);
		expect(c).toMatchObject({ added: 2, countable: [{ name: 'Bolt', qty: 9999, counted: false }, { name: 'Tripod', qty: 2, counted: false }] });
		expect(c.problems[0]).toMatchObject({ line: 2, message: expect.stringContaining('at most 500') });
		expect(await recount(c.check, { bolt: 'counted', tripod: 'items' }, null, now(), s)).toMatchObject({ added: 10001, pieces: 9999, problems: [] });
	});

	it('a column that looks like a count is never dropped without a word', async () => {
		const counts = async (csv: string) => (await check(csv)).columns.counts;
		for (const h of ['Count', 'Amount', 'Units', 'Qty on hand', 'Quantity (each)', 'quantity_owned', 'Stock', 'On hand', 'Total', 'Total qty', 'Number', 'No.', '#', 'Pcs']) expect(await counts(`Name,${h}\nFlag,12\nStand,3\n`), h).toEqual([h]);
		for (const h of ['Qty.', 'How many?', 'QUANTITY', 'Quantity:']) expect(await check(`Name,${h}\nFlag,12\n`), h).toMatchObject({ added: 12 });
		expect(await counts('Name,Count\nFlag,x12\n')).toEqual(['Count']);
		// Prices, a stocktake's counts of labeled items, a list's own row numbers and an empty column are not that.
		expect(await counts('Name,Amount\nLens,1299.00\n')).toBeUndefined();
		expect(await check('Asset Tag,Name,Serial,Amount\nA-1,Lens,,450\nA-2,Body,,300\n')).toMatchObject({ added: 2, problems: [] });
		expect(await counts('Asset Tag,Name,Amount\nA-1,Lens,450\n')).toBeUndefined();
		expect(await counts('No.,Name\n1,Lens\n2,Body\n3,Stand\n')).toBeUndefined();
		expect(await counts('Name,Count\nLens,\nBody,1\n')).toBeUndefined();
		// Numbers that only happen to run 1, 2, 3 under a heading that means a count still are one; a shelf isn't.
		expect(await counts('Name,Count\nLens,1\nBody,2\nStand,3\n')).toEqual(['Count']);
		expect(await counts('Name,Aisle\nLens,12\n')).toBeUndefined();
		expect(await check('Name,Tracking\nLens,1Z999\n')).toMatchObject({ added: 1, problems: [] });
	});

	it('the same file a second time says when it came in, until it is undone', async () => {
		const text = 'model,quantity\nTripod,4\nSandbag,12\n';
		const a = await keepCheck('items', text, null, now(), s);
		expect(a.again).toBeUndefined();
		await recount(a.check, { sandbag: 'counted', tripod: 'items' }, null, now(), s);
		const r = await applyCheck(a.check, null, now(), s);
		if (!r.ok) throw new Error(r.why);
		expect((await keepCheck('items', 'Model,Qty\r\nTripod,4\r\nSandbag,12', null, now(), s)).again).toBeTruthy();
		expect((await keepCheck('items', 'model,quantity\nTripod,5\n', null, now(), s)).again).toBeUndefined();
		await undoSheet(r.id, null, now(), s);
		expect((await keepCheck('items', text, null, now(), s)).again).toBeUndefined();
	});

	it('a note on several goes on the model once, not on every piece', async () => {
		await bring('model,quantity,notes\nRode mic,3,2 need new windscreens\n');
		expect(await get(sql`SELECT description FROM models WHERE name = 'Rode mic'`, s)).toEqual({ description: '2 need new windscreens' });
		expect(await get(sql`SELECT COUNT(*) AS n FROM items WHERE notes <> ''`, s)).toEqual({ n: 0 });
	});

	it('an export has no quantity or kept column, and comes back as no changes', async () => {
		await bring('model,quantity\nTripod,4\n');
		const out = await exportSheet('items', s);
		expect(out.split('\r\n')[0]).not.toMatch(/quantity|kept/);
		expect(await check(out)).toMatchObject({ added: 0, changed: 0, same: 4, problems: [] });
	});
});

describe('only counted', () => {
	it('asks about new models with several and nothing to tell them apart, the most first', async () => {
		const p = await check('model,quantity,serial\nSandbag,12,\nTripod,3,\nCamera,,C-1\nMonitor,,\n');
		expect(p.countable).toEqual([{ name: 'Sandbag', qty: 12, counted: false }, { name: 'Tripod', qty: 3, counted: false }]);
	});

	it('ticked, the pieces go on hand with no items; unticked again they are items; the rest is untouched', async () => {
		const c = await keepCheck('items', 'model,quantity\nSandbag,12\nTripod,3\n', null, now(), s);
		const on = await recount(c.check, { sandbag: 'counted', tripod: 'items' }, null, now(), s);
		expect(on).toMatchObject({ added: 15, problems: [], countable: [{ name: 'Sandbag', qty: 12, counted: true }, { name: 'Tripod', qty: 3, counted: false }] });
		const off = await recount(c.check, { sandbag: 'items' }, null, now(), s);
		expect(off!.countable.every((m) => !m.counted)).toBe(true);
		const { id } = await bring('model,quantity\nSandbag,12\nTripod,3\n', { sandbag: 'counted' });
		expect(await model('Sandbag')).toMatchObject({ tracking: 'bulk', on_hand: 12 });
		expect(await per()).toEqual({ Sandbag: 0, Tripod: 3 });
		await undoSheet(id, null, now(), s);
		expect(await per()).toEqual({});
	});

	it('rows of one counted model add up, keeping where each lives and its notes', async () => {
		const { id } = await bring('model,quantity,kept,location,notes\nSandbag,12,counted,Cage A,25 lb\nSandbag,5,,Cage B,\n');
		expect(await model('Sandbag')).toEqual({ tracking: 'bulk', on_hand: 17, description: '25 lb\nAlso kept in Cage B.' });
		expect(await get(sql`SELECT l.name FROM models m JOIN locations l ON l.id = m.location_id WHERE m.name = 'Sandbag'`, s)).toEqual({ name: 'Cage A' });
		expect(await undoSheet(id, null, now(), s)).toMatchObject({ kept: 0 });
		expect(await model('Sandbag')).toBeUndefined();
	});

	it('refuses what a counted model can’t have, and never changes how a model here is kept', async () => {
		await bring('model,quantity\nTripod,2\n');
		const p = await check('model,quantity,kept,serial,kit,status\nTripod,5,counted,,,\nSandbag,1,counted,S1,,\nCable,2,counted,,Kit 1,\nGel,2,counted,,,maintenance\nClamp,2,items,,,\nClamp,2,counted,,,\n');
		expect(p.problems.map((x) => x.line)).toEqual([2, 3, 4, 5, 7]);
		expect(p.problems[0].message).toMatch(/kept as items here/);
		expect(p.problems[1].message).toMatch(/serial number S1/);
		expect(p.problems[2].message).toMatch(/a kit/);
		expect(p.problems[4].message).toMatch(/earlier row of this file/);
	});

	it('only the person who checked the file can change its check', async () => {
		const c = await keepCheck('items', 'model,quantity\nSandbag,12\n', null, now(), s);
		expect(await recount(c.check, { sandbag: 'counted' }, 99, now(), s)).toBeNull();
	});

	it('keeps row numbers across blank rows, so a problem still names the person’s row', () => {
		const out = keepAs('model,quantity\nSandbag,12\n\n\n"Cable, 25 ft",3\n', { 'cable, 25 ft': 'counted' });
		expect(out.split('\r\n')).toEqual(['model,quantity,kept', 'Sandbag,12', '', '', '"Cable, 25 ft",3,counted', '']);
	});
});

it('a heading matched before still reads as it was matched', async () => {
	const said = async (to: string) => saveMatches('items', [{ said: 'Qty', to }], [], null, s);
	await said('skip');
	expect((await check('model,Qty\nTripod,8\n')).added).toBe(1);
	await said('notes');
	expect((await check('model,Qty\nTripod,8\n')).added).toBe(1);
	await said('');
	expect((await check('model,Qty\nTripod,8\n')).added).toBe(8);
});
