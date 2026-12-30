// Long lists load in chunks (src/lib/more.ts): what is shown, what a press brings, and which plugin lists are cut.
import { describe, expect, it } from 'vitest';
import { actHere, ALL_UP_TO, cut, moreHref, moreId, moreOf, MOST, nextShown, SIZES, sizeOf } from '../../src/lib/more.ts';
import { cutBlocks, type Cut } from '../../src/lib/server/blocks-cut.ts';
import type { Block } from '../../src/lib/plugin-api.ts';

const at = (q = '') => new URL(`http://x/items${q}`);
const rows = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('how much of a list is shown', () => {
	it('starts at the size chosen, and a made-up number or a small one changes nothing', () => {
		expect(moreOf(at(), 912).shown).toBe(25);
		for (const bad of ['-1', 'abc', '1e9', '3', '', '99999999', '2.5']) expect(moreOf(at(`?more=${encodeURIComponent(bad)}`), 912).shown, bad).toBe(25);
		for (const s of SIZES) expect(moreOf(at(), 912, 'more', undefined, s).shown).toBe(s);
		expect(sizeOf('50')).toBe(50);
		for (const bad of ['7', '', null, undefined, '5000']) expect(sizeOf(bad)).toBe(25);
	});
	it('never leaves a last press for a row or two, and never shows more than there is or than one page can hold', () => {
		expect(moreOf(at(), 28).shown).toBe(28);
		expect(moreOf(at(), 30).shown).toBe(30);
		expect(moreOf(at(), 31).shown).toBe(25);
		// A few over the most one page holds: never the whole list by the "nearly all" rule.
		expect(moreOf(at(`?more=${MOST}`), MOST + 3).shown).toBe(MOST);
		expect(moreOf(at('?more=9000'), 912).shown).toBe(912);
		expect(moreOf(at('?more=900000'), 40_000).shown).toBe(MOST);
		expect(moreOf(at(), 0).shown).toBe(0);
	});
	it('press after press reaches every row once, and each press lands on a row that has the id it asks for', () => {
		for (const step of SIZES) for (const total of [1, 25, 26, 31, 99, 100, 101, 137, ALL_UP_TO + 1]) for (const first of [undefined, 10]) {
			let url = at('?q=lens');
			for (let guard = 0; ; guard++) {
				const { rows: got, more } = cut(url, rows(total), 'more', first, step);
				expect(got).toEqual(rows(total).slice(0, more.shown));
				if (more.shown === total) break;
				expect(nextShown(more)).toBeGreaterThan(more.shown);
				const href = moreHref(url, more, nextShown(more));
				expect(href).toContain('q=lens');
				expect(moreId(more.shown, more), `${step}/${total}`).toBe(href.split('#')[1]);
				url = new URL(href, url);
				expect(guard).toBeLessThan(100);
			}
		}
	});
	it('offers the size on a page’s main list only', () => {
		expect(moreOf(at(), 90).pick).toBe(true);
		expect(moreOf(at(), 90, 'more-late').pick).toBeUndefined();
		expect(moreOf(at(), 90, 'more', 10).pick).toBeUndefined();
	});
	it('a form posts with the page’s question kept, so its answer is the same page', () => {
		expect(actHere(at('?from=2027-01-11&q=a%20b&more=50'))).toBe('?/act&from=2027-01-11&q=a+b&more=50');
		// Sent back once already: not twice in the address, nor what was said to be added.
		expect(actHere(at('?/act&q=a&added=m1'), { from: '2027-01-11', to: undefined })).toBe('?/act&q=a&from=2027-01-11');
		expect(actHere(at())).toBe('?/act');
	});
	it('leaves a form’s action out of the address', () => expect(moreHref(at('?/bulk&q=a'), moreOf(at(), 90), 50)).toBe('?q=a&more=50#more-25'));
});

describe('a plugin’s page', () => {
	const table = (n: number, caption = 'Orders', more: object = {}) => ({ type: 'table', caption, columns: ['A'], rows: rows(n).map((i) => ({ cells: [i] })), ...more }) as Block;
	const go = (blocks: Block[], q = '', step?: number) => cutBlocks({ title: 'T', blocks } as never, at(q), step).blocks as Array<Block & Cut & { rows: unknown[]; items: unknown[]; blocks: Array<Block & Cut & { rows: unknown[] }> }>;
	it('sends the first rows of a long table, each table with its own key, the size offered once', () => {
		const [a, b, c] = go([table(160), table(90), table(80, 'Other')], '?more-orders-2=75');
		expect([a.rows.length, b.rows.length, c.rows.length]).toEqual([25, 75, 25]);
		expect([a.more?.key, b.more?.key, c.more?.key]).toEqual(['more-orders', 'more-orders-2', 'more-other']);
		expect([a.more?.pick, b.more?.pick, c.more?.pick]).toEqual([true, false, false]);
		expect(go([table(160)], '', 100)[0].rows.length).toBe(100);
	});
	it('starts a table as short as it asks, and goes on by the usual step', () => {
		expect(go([table(26, 'Monday', { first: 5 })])[0].rows.length).toBe(5);
		expect(go([table(60, 'Monday', { first: 5 })], '?more-monday=30')[0].rows.length).toBe(30);
		// Nearly all of it: no last press for a few.
		expect(go([table(9, 'Monday', { first: 5 })])[0].rows.length).toBe(9);
		expect(go([table(5, 'Monday', { first: 5 })])[0].more).toBeUndefined();
		// A reader who chose fewer at a time still gets fewer.
		expect(go([table(60, 'Monday', { first: 25 })], '', 10)[0].rows.length).toBe(10);
	});
	it('leaves a short table alone, and cuts inside sections and folds', () => {
		expect(go([table(20)])[0].more).toBeUndefined();
		expect(go([{ type: 'fold', title: 'F', blocks: [table(60)] } as Block])[0].blocks[0].rows.length).toBe(25);
		expect(go([{ type: 'pictures', label: 'Photos', items: rows(60).map((i) => ({ src: `/${i}`, alt: '' })) } as never])[0].items.length).toBe(12);
	});
	it('never cuts what must be read whole: a table with sums, a document, cards', () => {
		expect(go([table(60, 'Lines', { foot: [['Total', '9']] })])[0].rows.length).toBe(60);
		expect(go([{ type: 'section', title: 'Invoice', paper: true, blocks: [table(60)] } as Block])[0].blocks[0].rows.length).toBe(60);
		expect(go([{ type: 'cards', label: 'Lab rules', items: rows(60).map((i) => ({ title: String(i) })) } as Block])[0].items.length).toBe(60);
	});
});

describe('choosing how many at a time', () => {
	it('keeps a listed size on the device, and goes back only to a page of this app', async () => {
		const { actions } = await import('../../src/routes/admin/rows/+page.server.ts');
		const post = async (rows: string, back: string) => {
			const kept: string[] = [];
			const body = new FormData();
			body.set('rows', rows);
			body.set('back', back);
			const event = { request: new Request('http://x/rows', { method: 'POST', body }), url: new URL('http://x/rows'), cookies: { set: (_: string, v: string) => kept.push(v) } };
			const to = await (actions.default as unknown as (e: unknown) => Promise<never>)(event).catch((r: { location: string }) => r.location);
			return { kept, to };
		};
		expect(await post('50', '/items?q=lens')).toEqual({ kept: ['50'], to: '/admin/items?q=lens' });
		expect((await post('5000', '/')).kept).toEqual(['25']);
		for (const bad of ['//evil.example', '/\\evil.example', '/\t/evil.example', 'https://evil.example', 'javascript:alert(1)', '']) expect((await post('10', bad)).to, bad).toBe('/admin');
	});
});
