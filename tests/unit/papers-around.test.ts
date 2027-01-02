// Around the papers: the day's pull lists in one file, a file that isn't there, what grouping needs, and the block fields
// that say how a paper's link and a table's figures are drawn.
import { PDFDocument } from 'pdf-lib';
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { cleanPage } from '../../src/lib/server/blocks-clean';
import { createBooking, scanOut } from '../../src/lib/server/custody';
import { sheetDay } from '../../src/lib/server/day-sheet';
import { groupGaps, missingGroup, setGroupBy, ungrouped } from '../../src/lib/server/gear-groups';
import { PULLS_MAX, pullListsPdf } from '../../src/lib/server/gear-lists';
import { missingFile } from '../../src/lib/server/missing';
import { load as missingPage } from '../../src/routes/admin/missing/[...at]/+page.server';
import { GET as pullPdf } from '../../src/routes/admin/paper/pull.pdf/+server';
import { freshWhere } from '../fresh-db';

let s: Store;
const now = new Date('2027-03-10T17:00:00Z');
const at = (h: number) => new Date(+now + h * 3_600_000);
const iso = now.toISOString();
const id = async (table: 'models' | 'borrowers' | 'locations' | 'items') => Number((await get<{ id: number }>(sql`SELECT max(id) AS id FROM ${sql.table(table)}`, s))!.id);
let model = 0, who = 0;

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-papers-around'));
	useStore(s);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam', 's@example.org', 'x', 'admin', ${iso})`, s);
	await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', ${iso})`, s);
	who = await id('borrowers');
	await run(sql`INSERT INTO categories (name) VALUES ('Support')`, s);
	await run(sql`INSERT INTO models (name, category_id, created_at) VALUES ('Tripod', (SELECT max(id) FROM categories), ${iso})`, s);
	model = await id('models');
	for (let i = 1; i <= 5; i++) await run(sql`INSERT INTO items (model_id, code, created_at) VALUES (${model}, ${`TRI-${i}`}, ${iso})`, s);
});
const book = async (from: number, qty = 1) => {
	const r = await createBooking({ borrowerId: who, pickupAt: at(from), returnAt: at(from + 30), lines: [{ target: { modelId: model }, qty }], staffId: 1 }, s);
	if (!r.ok) throw new Error(JSON.stringify(r));
	return r.id;
};
const pages = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPageCount();

describe('the day’s pull lists in one file', () => {
	it('a page for each pickup of the day; none when nobody comes; what went out already is left out', async () => {
		expect(await pullListsPdf(now, { now }, s)).toEqual({ ok: true, pdf: null, lists: 0, left: 0 });
		const a = await book(1), b = await book(2);
		await book(40);
		const two = await pullListsPdf(now, { now, origin: 'https://gear.test' }, s);
		expect(two).toMatchObject({ ok: true, lists: 2, left: 0 });
		expect(await pages((two as { pdf: Uint8Array }).pdf)).toBe(2);
		expect((await scanOut(a, 'TRI-1', 1, at(1), s)).ok).toBe(true);
		expect(await pullListsPdf(now, { now }, s)).toMatchObject({ lists: 1 });
		expect(await pullListsPdf(at(40), { now }, s)).toMatchObject({ lists: 1 });
		expect(b).toBeGreaterThan(a);
		expect(PULLS_MAX).toBe(60);
	});
	it('opened at its address: signed in, for the day asked for, a file to look at that nobody keeps; else a 404 with a way back', async () => {
		await book(1);
		const said: string[] = [];
		const open = (staff: unknown, day: string) => pullPdf({ locals: { staff }, url: new URL(`http://gear.test/admin/paper/pull.pdf?day=${day}`), request: new Request('http://gear.test/', { headers: { accept: 'text/html' } }), fetch: async (_: string, o: { headers: Record<string, string> }) => { said.push(decodeURIComponent(o.headers['x-missing'])); return new Response('page'); } } as never);
		await expect(open(null, '2027-03-10')).rejects.toMatchObject({ status: 401 });
		const r = await open({ id: 1 }, '2027-03-10');
		expect([r.status, r.headers.get('content-type'), r.headers.get('content-disposition'), r.headers.get('cache-control'), r.headers.get('x-content-type-options')]).toEqual([200, 'application/pdf', 'inline; filename="pull-lists.pdf"', 'no-store', 'nosniff']);
		expect(await pages(new Uint8Array(await r.arrayBuffer()))).toBe(1);
		expect(said).toEqual([]);
		expect((await open({ id: 1 }, '2027-05-01')).status).toBe(404);
		expect(JSON.parse(said[0])).toEqual({ message: 'Nothing is left to get ready for that day.', back: { label: 'Home', href: '/admin' } });
	});
	it('the day asked for, or now when it isn’t one', () => {
		expect(sheetDay('2027-03-12', now).toISOString().slice(0, 10)).toBe('2027-03-12');
		for (const v of [null, '', 'soon', '2027-13-01', '2027-00-10', '2027-01-32', '2027-1-1']) expect(sheetDay(v, now)).toBe(now);
	});
});

describe('a file that isn’t there', () => {
	const asked: Array<{ url: string; said: string }> = [];
	const event = (accept: string, path = '/admin/p/pricing/files/invoice.pdf') => ({
		request: new Request('http://gear.test' + path, { headers: { accept } }), url: new URL('http://gear.test' + path),
		fetch: async (u: string, o: { headers: Record<string, string> }) => { asked.push({ url: u, said: o.headers['x-missing'] }); return new Response('<h1>page</h1>', { status: 404, headers: { 'content-type': 'text/html' } }); }
	}) as unknown as Parameters<typeof missingFile>[0];
	const words = async (said: string) => { try { await missingPage({ request: new Request('http://gear.test/', { headers: said ? { 'x-missing': said } : {} }) } as never); } catch (e) { const { status, ...said } = (e as { body: { status: number } }).body; expect(status).toBe(404); return said; } };
	it('a browser gets the app’s page, as deep as the file’s own address; anything else the words', async () => {
		const r = await missingFile(event('text/html,application/xhtml+xml'), 'There is no such invoice.', { label: 'Invoices', href: '/admin/p/pricing' });
		expect(r.status).toBe(404);
		expect(asked[0].url).toBe('/admin/missing/-/-/-');
		expect(asked[0].url.split('/')).toHaveLength('/admin/p/pricing/files/invoice.pdf'.split('/').length);
		expect(await words(asked[0].said)).toEqual({ message: 'There is no such invoice.', back: { label: 'Invoices', href: '/admin/p/pricing' } });
		await missingFile(event('text/html', '/admin/paper/pull.pdf'), 'Nothing’s left.');
		expect(asked[1].url).toBe('/admin/missing/-');
		await expect(missingFile(event('*/*'), 'There is no such invoice.')).rejects.toMatchObject({ status: 404, body: { message: 'There is no such invoice.' } });
	});
	it('opened by its address, or with a way back to another site, it is any page that isn’t there', async () => {
		expect(await words('')).toEqual({ message: 'There is no such page.' });
		expect(await words('%')).toEqual({ message: 'There is no such page.' });
		expect(await words('null')).toEqual({ message: 'There is no such page.' });
		for (const href of ['https://evil.example/', '//evil.example', 'javascript:alert(1)']) expect(await words(encodeURIComponent(JSON.stringify({ message: 'x', back: { label: 'y', href } })))).toEqual({ message: 'x' });
	});
});

describe('what grouping needs', () => {
	it('counts the items that say nothing in it', async () => {
		expect(await groupGaps(s)).toEqual({ label: 'Category', without: 0, of: 5, on: 'models' });
		await setGroupBy('location', s);
		await run(sql`UPDATE items SET location_id = NULL`, s);
		expect(await groupGaps(s)).toEqual({ label: 'Location', without: 5, of: 5, on: 'items' });
		await run(sql`INSERT INTO locations (name) VALUES ('Shelf 9')`, s);
		await run(sql`UPDATE items SET location_id = ${await id('locations')} WHERE code IN ('TRI-1', 'TRI-2')`, s);
		await run(sql`UPDATE items SET status = 'retired' WHERE code = 'TRI-3'`, s);
		// A tripod that says nothing goes with the other tripods; a kind of gear nobody placed has nothing to go by.
		expect(await groupGaps(s)).toEqual({ label: 'Location', without: 0, of: 4, on: 'items' });
		await run(sql`INSERT INTO models (name, created_at) VALUES ('Slate', ${iso})`, s);
		await run(sql`INSERT INTO items (model_id, code, created_at) VALUES (${await id('models')}, 'SLA-1', ${iso})`, s);
		expect(await groupGaps(s)).toEqual({ label: 'Location', without: 1, of: 5, on: 'items' });
		// The lists show just those: the items here, and the models they are of.
		const slate = await id('models'), only = (await ungrouped(s))!;
		expect(only).toMatchObject({ models: [slate], items: [await id('items')] });
		const kept = (await missingGroup(new URL('http://x/?missing=group'), s))!;
		expect((await all<{ code: string }>(sql`SELECT i.code FROM items i WHERE ${kept.items(sql`i.id`)}`, s)).map((r) => r.code)).toEqual(['SLA-1']);
		expect(await missingGroup(new URL('http://x/?missing=nothing'), s)).toBeNull();
		await setGroupBy('none', s);
		expect(await groupGaps(s)).toBeNull();
		expect(await missingGroup(new URL('http://x/?missing=group'), s)).toBeNull();
	});
});

describe('the fields a page may say', () => {
	it('figures are places there is a column at; print and up are kept, and nothing else gets through', () => {
		const p = cleanPage({ title: 'T', up: { label: 'Quotes', href: '/p/pricing/quotes', extra: 1 }, blocks: [
			{ type: 'table', caption: 'c', columns: ['a', 'b', 'c'], rows: [], figures: [1, 2, 3, -1, 1.5, 'x'] },
			{ type: 'table', caption: 'c', columns: ['a'], rows: [] },
			{ type: 'text', text: 'a • b', wide: true }, { type: 'text', text: 'prose', wide: 'yes' },
			{ type: 'links', items: [{ label: 'Note', href: '/p/x/files/n.pdf', print: true }, { label: 'Other', href: '/x', print: 'yes' }] }
		] }, 'x', true) as unknown as { up: unknown; blocks: Array<Record<string, unknown>> };
		expect(p.up).toEqual({ label: 'Quotes', href: '/p/pricing/quotes' });
		expect(p.blocks[0].figures).toEqual([1, 2]);
		expect(p.blocks[1].figures).toBeUndefined();
		expect([p.blocks[2].wide, p.blocks[3].wide]).toEqual([true, undefined]);
		expect((p.blocks[4].items as Array<{ print?: boolean }>).map((l) => l.print)).toEqual([true, undefined]);
	});
});
