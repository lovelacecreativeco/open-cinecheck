// What a long list is made of, without a database: which columns show, how rows sort, what a spreadsheet gets, and tag colors.
import { describe, expect, it } from 'vitest';
import { columnsOn, keepColumns, listSheet, readColumns, sortRows, type ListColumn } from '../../src/lib/list';
import { chosenWords, dayIn, listOf, sortHref } from '../../src/lib/narrow';
import { TINTS, tintOf, tintsFor } from '../../src/lib/tints';

describe('columns a person chooses', () => {
	const all: ListColumn[] = [{ key: 'person', label: 'Who', always: true }, { key: 'due', label: 'Due' }, { key: 'pricing.owed', label: 'Still owed' }, { key: 'email', label: 'Email', off: true }];
	const keys = (raw: string) => columnsOn(all, readColumns(raw)).map((c) => c.key);
	it('starts with the usual ones, and the one the list is about can’t go', () => {
		expect(keys('')).toEqual(['person', 'due', 'pricing.owed']);
		expect(keys('-person,-due,+email')).toEqual(['person', 'pricing.owed', 'email']);
	});
	it('leaves out what isn’t a choice', () => expect(readColumns('+a,b,-,+B,-c d,+x;y,-ok')).toEqual({ a: true, ok: false }));
	it('keeps only what differs from the usual, and what was chosen of a plugin that is off now', () => {
		const offered = new Map([['due', true], ['email', false]]);
		expect(keepColumns(offered, new Set(['due']), '')).toBe('');
		expect(keepColumns(offered, new Set(['email']), '-pricing.owed,+due')).toBe('-pricing.owed,-due,+email');
	});
});

describe('sorting', () => {
	const rows = [{ n: 2, w: 'b10' }, { n: null, w: '' }, { n: 10, w: 'B2' }, { n: 2, w: 'a' }], by = (s: string) => sortRows(rows, s, (r, k) => r[k as 'n' | 'w']).map((r) => rows.indexOf(r));
	it('takes figures as figures and words as people read them; empty is last both ways; alike stay put', () => {
		expect(by('n')).toEqual([0, 3, 2, 1]);
		expect(by('-n')).toEqual([2, 0, 3, 1]);
		expect(by('w')).toEqual([3, 2, 0, 1]);
		expect(by('-w')).toEqual([0, 2, 3, 1]);
		expect(by('')).toEqual([0, 1, 2, 3]);
	});
	it('a heading’s link turns the order around, and starts at the first page', () => {
		const to = (at: string) => new URL(sortHref(new URL(at, 'http://x'), 'due'), 'http://x').searchParams;
		expect(to('/admin/who?group=A&rows=100').toString()).toContain('group=A');
		expect(to('/admin/who').get('sort')).toBe('due');
		expect(to('/admin/who?sort=due').get('sort')).toBe('-due');
	});
	it('reads a day only when it is one', () => {
		expect(dayIn('2026-02-28')).toBe('2026-02-28');
		for (const bad of ['2026-02-30', '2026-2-3', 'today', '', null]) expect(dayIn(bad)).toBe('');
		expect(chosenWords({ name: 'c', label: 'Category', value: '3', options: [{ value: '3', label: 'Lights' }] })).toContain('Lights');
		expect(listOf(new URL('http://x/admin/who?q=a')).get('q')).toBe('a');
	});
});

describe('tag colors', () => {
	it('are the same for a name wherever it is written', () => {
		expect(tintOf(' CINE 101 ')).toBe(tintOf('cine 101'));
		expect(TINTS).toContain(tintOf('constructor', {}));
	});
	it('eight categories have eight, and one more doesn’t change them', () => {
		const names = ['Lights', 'Cameras', 'Audio', 'Grip', 'Lenses', 'Power', 'Monitors', 'Cases'], a = tintsFor(names), b = tintsFor([...names, 'Props']);
		expect(new Set(Object.values(a)).size).toBe(8);
		expect(b).toMatchObject(a);
		expect(tintOf('LIGHTS', a)).toBe(a.lights);
	});
});

describe('a list as a spreadsheet', () => {
	it('joins tags, says a state in words, and leaves an empty cell empty', () => {
		const f = listSheet([{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }], [{ id: '1', cells: { a: { tags: ['x', 'y'] }, b: { status: ['out'] } } }, { id: '2', cells: { a: { pre: '3 ×', text: 'Cable' } } }], (x) => x.toUpperCase());
		expect(f).toEqual({ header: ['A', 'B'], rows: [['x; y', 'OUT'], ['3 × Cable', '']] });
	});
});
