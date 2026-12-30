// The import's matching step: an unknown heading becomes a column, notes, a new custom field or nothing; an unknown
// status word becomes one of ours; kept per sheet so the next file reads the same; a kept check is read again.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, openStore, useStore, type Store } from '../../src/lib/server/db';
import { checkSheet, keepCheck, applyCheck, recheckKept } from '../../src/lib/server/sheets';
import { forgetMatches, matchList, saveMatches, sheetMatches } from '../../src/lib/server/sheet-matches';
import { customFields } from '../../src/lib/server/custom-fields';
import { readSheet } from '../../src/lib/sheets';
import { freshWhere } from '../fresh-db';

let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-match'));
	useStore(s);
});

const FILE = 'Item Name,Asset Tag,Brand,Bay,Status\nTripod,T-1,Sachtler,Cage A,Gone\nTripod,T-2,Sachtler,,Broken\n';

describe('the matching step', () => {
	it('names the headings and status words the sheet doesn’t know', async () => {
		const plan = await checkSheet('items', FILE, null, new Date(), s);
		// Brand is the model's: it goes there.
		expect(plan.columns.ignored).toEqual(['Bay']);
		expect(plan.unknown).toEqual({ status: ['Gone', 'Broken'] });
	});

	it('reads them as matched, and keeps the matches for the next file', async () => {
		const problems = await saveMatches(
			'items',
			[{ said: 'Brand', to: 'field' }, { said: 'Bay', to: 'notes' }],
			[{ col: 'status', said: 'Gone', to: 'retired' }, { col: 'status', said: 'Broken', to: 'in_service' }],
			null,
			s
		);
		expect(problems).toEqual([]);
		expect((await customFields('item', s)).map((f) => f.label)).toEqual(['Brand']);
		const plan = await checkSheet('items', FILE, null, new Date(), s);
		expect(plan.problems).toEqual([]);
		expect(plan.columns.ignored).toEqual([]);
		expect(plan.columns.read).toContain('Bay into notes');
		expect(plan.added).toBe(2);
		expect(await matchList('items', s)).toEqual(
			expect.arrayContaining([
				{ kind: 'column', col: '', said: 'bay', to: 'added to notes' },
				{ kind: 'word', col: 'status', said: 'gone', to: 'read as retired' }
			])
		);
		expect(await forgetMatches('items', null, s)).toBe(4);
		expect(await sheetMatches('items', s)).toEqual({ headings: {}, words: {} });
	});

	it('puts matched columns into notes after the row’s own', () => {
		const r = readSheet('items', 'code,notes,Drawer\nA1,Fragile,B2\nA2,,\n', [], { headings: { drawer: 'notes' }, words: {} });
		expect(r.rows.map((x) => x.cells.notes)).toEqual(['Fragile\nDrawer: B2', '']);
		const quiet = readSheet('items', 'code,Drawer\nA1,B2\n', [], { headings: { drawer: 'skip' }, words: {} });
		expect(quiet.columns.ignored).toEqual([]);
		const asCol = readSheet('items', 'code,Tag number\nA1,S-9\n', [], { headings: { 'tag number': 'col:serial' }, words: {} });
		expect(asCol.rows[0].cells.serial).toBe('S-9');
		expect(asCol.columns.read).toContain('Tag number as serial');
	});

	it('refuses a place a heading or word can’t go, and keeps nothing', async () => {
		expect(await saveMatches('categories', [{ said: 'Brand', to: 'field' }], [], null, s)).toEqual(['“Brand” can’t go there.']);
		expect(await saveMatches('items', [], [{ col: 'status', said: 'gone', to: 'stolen' }], null, s)).toEqual(['“gone” can’t be read as stolen.']);
		expect(await all(sql`SELECT * FROM sheet_matches`, s)).toEqual([]);
	});

	it('reads a kept check again, so Apply takes the matched plan', async () => {
		const kept = await keepCheck('items', FILE, null, new Date(), s);
		expect(kept.problems.length).toBe(2);
		await saveMatches('items', [], [{ col: 'status', said: 'Gone', to: 'retired' }, { col: 'status', said: 'Broken', to: 'in_service' }], null, s);
		const again = await recheckKept(kept.check, null, new Date(), s);
		expect(again?.problems).toEqual([]);
		const r = await applyCheck(kept.check, null, new Date(), s);
		expect(r.ok).toBe(true);
		expect((await all<{ status: string }>(sql`SELECT status FROM items ORDER BY code`, s)).map((x) => x.status)).toEqual(['retired', 'in_service']);
	});
});
