// Whatever an uploaded plugin's page returns, the cleaned blocks are drawable (every list a list,
// no nulls) and a wrong block is named for administrators. Random junk, seeded.
import { describe, expect, it } from 'vitest';
import { cleanAnswer, cleanBlocks, cleanPage, plain } from '../../src/lib/server/blocks-clean';

function rng(seed: number) {
	return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}
const TYPES = ['heading', 'text', 'notice', 'facts', 'stats', 'cards', 'bars', 'table', 'form', 'copy', 'links', 'section', 'fold', 'nope', 7, null];
const JUNK = [null, undefined, 0, -1, 'x', '', true, [], [null], {}, { text: null }, [1, 'a', null, {}], { label: 'L', value: 2, href: '/x' }];

function drawable(b: Record<string, unknown>) {
	for (const k of ['items', 'rows', 'columns', 'fields', 'blocks']) if (k in b && b[k] !== undefined) expect(Array.isArray(b[k])).toBe(true);
	for (const k of ['items', 'rows', 'fields']) if (Array.isArray(b[k])) for (const x of b[k] as unknown[]) expect(x).not.toBeNull();
	if (b.type === 'table') for (const r of b.rows as Array<{ cells: unknown[] }>) expect(Array.isArray(r.cells)).toBe(true);
	if (b.type === 'section' || b.type === 'fold') for (const x of b.blocks as Record<string, unknown>[]) drawable(x);
}

describe('cleaning a plugin page', () => {
	it('random blocks never throw and always come out drawable', () => {
		for (let seed = 1; seed <= 30; seed++) {
			const r = rng(seed);
			const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
			const block = (depth = 0): unknown => {
				if (r() < 0.1) return pick(JUNK);
				const b: Record<string, unknown> = { type: pick(TYPES) };
				for (const k of ['text', 'title', 'caption', 'action', 'submit', 'items', 'rows', 'columns', 'fields', 'tone', 'unit', 'label', 'value', 'hint', 'layout', 'submitTop'])
					if (r() < 0.6) b[k] = r() < 0.5 ? pick(JUNK) : k === 'rows' ? [{ cells: [pick(JUNK), 'a'], actions: [pick(JUNK)] }, null] : k === 'fields' ? [null, { name: 'n', type: pick(['select', 'weird', 7]), options: pick(JUNK) }] : 'ok';
				if (depth < 2 && r() < 0.3) b.blocks = [block(depth + 1), block(depth + 1)];
				return b;
			};
			for (const admin of [true, false]) {
				const out = cleanBlocks(Array.from({ length: 12 }, () => block()), admin);
				for (const b of out) drawable(b as unknown as Record<string, unknown>);
			}
		}
	});
	it('a table keeps which of its columns are tags, and only ones it has', () => {
		const [b] = cleanBlocks([{ type: 'table', caption: 'C', columns: ['A', 'Class'], rows: [{ cells: ['x', 'Film 1'] }], tags: [1, 2, -1, 0.5, 'x'] }], true) as unknown as [{ tags: number[] }];
		expect(b.tags).toEqual([1]);
	});

	it('a wrong block is named for administrators and left out for staff', () => {
		const bad = [{ type: 'table', caption: 'Shifts', columns: ['A'] }, { type: 'text', text: 'fine' }];
		const a = cleanBlocks(bad, true);
		expect(a[0]).toMatchObject({ type: 'notice', tone: 'error', title: 'Block 1 (table) can’t be shown' });
		expect((a[0] as { text: string }).text).toMatch(/rows is missing/);
		expect(cleanBlocks(bad, false)).toEqual([{ type: 'text', text: 'fine', muted: false }]);
		expect(cleanPage('hello', 'X', true)).toBeNull();
		expect(cleanPage({ blocks: [] }, 'X', true)).toMatchObject({ title: 'X', blocks: [] });
	});
	it('a cell keeps a state the program knows, and drops any other', () => {
		const cells = [{ text: 'Out', status: 'out' }, { text: 'Lost?', status: 'constructor' }, { text: 'Odd', status: 7 }];
		const [b] = cleanBlocks([{ type: 'table', caption: 'C', columns: ['A', 'B', 'C'], rows: [{ cells }] }], true) as unknown as [{ rows: Array<{ cells: unknown[] }> }];
		expect(b.rows[0].cells).toEqual([{ text: 'Out', status: 'out' }, { text: 'Lost?' }, { text: 'Odd' }]);
	});
	it('only plain data leaves, text options and Date cells draw, an answer is plain', () => {
		const page = cleanPage({ title: 'T', helper: () => 1, blocks: [{ type: 'form', action: 'a', fields: [{ name: 'k', label: 'K', type: 'select', options: ['one', 'two'], fn: () => 2 }] }, { type: 'table', caption: 'C', columns: ['When'], rows: [{ cells: [new Date('2026-12-05T10:00:00.000Z')] }] }] }, 'X', true)!;
		expect(() => structuredClone(page)).not.toThrow();
		expect(JSON.stringify(page)).not.toContain('helper');
		const f = (page.blocks[0] as { fields: Array<{ options: unknown }> }).fields[0];
		expect(f.options).toEqual([{ value: 'one', label: 'one' }, { value: 'two', label: 'two' }]);
		expect((page.blocks[1] as { rows: Array<{ cells: unknown[] }> }).rows[0].cells[0]).toBe('2026-12-05T10:00:00.000Z');
		const a = cleanAnswer({ ok: true, message: 'Saved.', fn: () => 1 });
		expect(() => structuredClone(a)).not.toThrow();
		expect(a).toMatchObject({ ok: true, message: 'Saved.' });
		expect(cleanAnswer('Done.')).toMatchObject({ ok: true, message: 'Done.' });
		expect(cleanAnswer({ ok: false, message: { x: 1 }, errors: { a: 3 } })).toMatchObject({ ok: false, message: undefined, errors: { a: '3' } });
		const loop: Record<string, unknown> = {};
		loop.self = loop;
		expect(plain(loop)).toBeUndefined();
	});

	// The cleaner dropped a table's foot rows and a print-only line, so a printed invoice had no total.
	it('keeps a flagged fact, and only a true one', () => {
		const out = cleanBlocks([{ type: 'facts', items: [{ label: 'Fire?', value: 'Yes', flagged: true }, { label: 'Stunts?', value: 'No', flagged: 'yes' }] } as never], true);
		expect(out[0]).toEqual({ type: 'facts', items: [{ label: 'Fire?', value: 'Yes', flagged: true }, { label: 'Stunts?', value: 'No' }] });
	});

	it('keeps a table’s foot rows and a print-only line', () => {
		const [t, p] = cleanBlocks([{ type: 'table', caption: 'Charges', columns: ['What', 'Amount'], rows: [{ cells: ['Rental', '$50.00'] }], foot: [['Total', '$50.00'], 'not a row'] }, { type: 'text', text: 'Pay online at …', printOnly: true }], false);
		expect(t).toMatchObject({ type: 'table', foot: [['Total', '$50.00']] });
		expect(p).toMatchObject({ type: 'text', printOnly: true });
		expect(cleanBlocks([{ type: 'text', text: 'Plain' }], false)[0]).not.toHaveProperty('printOnly');
	});
});
