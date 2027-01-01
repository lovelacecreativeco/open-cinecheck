// A plugin's tables as lists (blocks-list.ts): each heading sorts by what the cells mean, names go by last name, a long one is
// searched, narrowed and shows the columns a device chose. And the last name in a name.
import { describe, expect, it } from 'vitest';
import { sortValues } from '../../src/lib/cell-sort';
import { lastFirst } from '../../src/lib/names';
import type { Block, BlocksPage, Cell } from '../../src/lib/plugin-api';
import { listBlocks, type WithList } from '../../src/lib/server/blocks-list';

const now = new Date('2027-01-01T20:00:00Z');
type Table = Extract<Block, { type: 'table' }> & WithList;
const table = (columns: string[], cells: Cell[][], more: Partial<Table> = {}): Table => ({ type: 'table', caption: 'People', columns, rows: cells.map((c) => ({ cells: c })), ...more });
const go = (b: Block, q = '', chosen: Record<string, boolean> = {}, other: Block[] = []) =>
	listBlocks({ title: 'T', blocks: [...other, b] } as BlocksPage, { url: new URL(`http://x/admin/p/x${q}`), page: 'x', chosen: () => chosen, now }).blocks.at(-1) as Table;
const first = (t: Table) => t.rows.map((r) => { const c = r.cells[0]; return typeof c === 'object' ? c.text : c; });

describe('a last name', () => {
	it.each([
		['Ada Park', 'Park, Ada'], ['Ana de la Cruz', 'de la Cruz, Ana'], ['Martin Luther King Jr.', 'King, Martin Luther Jr.'], ['Cher', 'Cher'], ['Park, Ada', 'Park, Ada'],
		['Ludwig van Beethoven', 'van Beethoven, Ludwig'], ['  Sam   Lee ', 'Lee, Sam'], ['Henry Ford, III', 'Ford, Henry III'], ['', ''], ['De Niro', 'Niro, De']
	])('%s', (name, want) => expect(lastFirst(name)).toBe(want));
});

describe('what a column is sorted by', () => {
	const of = (...cells: Cell[]) => sortValues(cells, now);
	it('takes money, counts and shares as figures', () => {
		expect(of('$1,200.00', '$90.50', '—', '-$3.00')).toEqual({ kind: 'figures', values: [1200, 90.5, null, -3] });
		expect(of('3 of 10', '12 of 12').values).toEqual([3, 12]);
		expect(of(4, 11).values).toEqual([4, 11]);
		expect(of('#12', '#7').values).toEqual([12, 7]);
	});
	it('takes days by the nearest year with that weekday', () => {
		const { kind, values } = of('Fri, Jan 1, 6 PM', 'Thu, Dec 31, 9 AM', 'Mon, Jan 4', 'Tue, Jan 1, 2030', 'Never');
		expect(kind).toBe('days');
		expect([...values.slice(0, 4)].sort((a, b) => Number(a) - Number(b))).toEqual([values[1], values[0], values[2], values[3]]);
		expect(values[4]).toBeNull();
	});
	it('takes times of day and lengths of time', () => {
		expect(of('9 AM', '12:30 PM', '12 AM')).toEqual({ kind: 'times', values: [9, 12.5, 0] });
		expect(of('45 min', '2 h 10 min', '3 days')).toEqual({ kind: 'lengths', values: [45, 130, 4320] });
	});
	it('takes days of the week from Monday', () => expect(of('Sunday', 'Monday', 'Wed').values).toEqual([6, 0, 2]));
	it('leaves words as words when one cell isn’t the same kind', () => expect(of('$3.00', 'Ask us').kind).toBe('words'));
	it('takes what the plugin says over the words', () => expect(of({ text: 'Soon', sort: 2 }, { text: 'Now', sort: 1 }).values).toEqual([2, 1]));
});

describe('a table', () => {
	const people = table(['Who', 'Owes', 'Kind'], [['Zoe Adams', '$9.00', 'Crew'], ['Al Zim', '$100.00', 'Crew'], ['Ben Moss', '—', 'Staff']]);
	it('sorts by each column both ways, nothing last, and by last name', () => {
		expect(first(go(people, '?sort-people=who'))).toEqual(['Al Zim', 'Ben Moss', 'Zoe Adams']);
		expect(first(go(people, '?sort-people=who.last'))).toEqual(['Zoe Adams', 'Ben Moss', 'Al Zim']);
		expect(first(go(people, '?sort-people=-owes'))).toEqual(['Al Zim', 'Zoe Adams', 'Ben Moss']);
		expect(first(go(people, '?sort-people=owes'))).toEqual(['Zoe Adams', 'Al Zim', 'Ben Moss']);
		expect(go(people, '?sort-people=nothing').list!.sort).toBe('');
		expect(go(people, '?sort-people=kind.last').list!.sort).toBe('');
	});
	it('stays as it is when its order means something, it has sums or groups, or there is one row', () => {
		expect(go({ ...people, ordered: true }).list).toBeUndefined();
		expect(go({ ...people, foot: [['Total', '$109.00']] }).list).toBeUndefined();
		expect(go({ ...people, rows: [{ cells: [], heading: { text: 'A' } }, ...people.rows] }).list).toBeUndefined();
		expect(go({ ...people, rows: people.rows.slice(0, 1) }).list).toBeUndefined();
	});
	it('doesn’t take a count of people for their names', () => expect(go(table(['Where', 'People'], [['Cage', 1], ['Floor', 3]])).list!.all[1].people).toBeUndefined());
	const long = table(['Name', 'Kind', 'Made', 'Note'], Array.from({ length: 12 }, (_, n) => [`Thing ${n + 1}`, n % 3 ? 'Lens' : 'Body', `$${n}.00`, { text: 'x', note: n === 4 ? 'scratched' : '' }]), { tags: [1], figures: [2], caption: 'All things' });
	it('offers tools only when it is long', () => {
		expect(go(people).list!.tools).toBe(false);
		expect(go(long).list).toMatchObject({ tools: true, of: 12, name: 'x-all-things' });
	});
	it('finds words in the cells and in the line under them, and narrows to a group', () => {
		expect(first(go(long, '?find-all-things=SCRATCHED'))).toEqual(['Thing 5']);
		expect(go(long).list!.narrow.map((c) => [c.label, c.options.map((o) => o.value)])).toEqual([['Kind', ['Body', 'Lens']]]);
		expect(first(go(long, '?in-all-things-kind=Body&sort-all-things=-made'))).toEqual(['Thing 10', 'Thing 7', 'Thing 4', 'Thing 1']);
		const none = go(long, '?in-all-things-kind=Body&find-all-things=scratched');
		expect([none.rows.length, none.list!.of]).toEqual([0, 12]);
	});
	it('leaves its own search out on a page that has one', () => {
		const search: Block = { type: 'form', action: '', method: 'get', submit: 'Search', fields: [{ name: 'q', label: 'Find', type: 'text' }] };
		expect(go(long, '?find-all-things=scratched', {}, [search])).toMatchObject({ list: { searched: true, q: '' }, rows: { length: 12 } });
	});
	it('shows the columns chosen, with figures and groups still on theirs', () => {
		const t = go(long, '', { kind: false, name: false });
		expect(t.columns).toEqual(['Name', 'Made', 'Note']);
		expect([t.figures, t.tags, t.rows[0].cells.length]).toEqual([[1], [], 3]);
		// Hidden, it still narrows and sorts.
		expect(first(go(long, '?in-all-things-kind=Body', { kind: false }))).toHaveLength(4);
	});
	it('opens the fold it is in once something is chosen', () => {
		const fold = { type: 'fold', title: 'More', blocks: [people] } as Block;
		expect(go(fold) as unknown).not.toHaveProperty('open');
		expect(go(fold, '?sort-people=who') as unknown).toMatchObject({ open: true });
	});
});
