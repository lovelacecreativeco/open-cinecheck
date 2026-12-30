// A chart its page left for later (src/lib/server/plugin-page.ts, /p/<id>/later/<block>/<sub>): only the people who may
// open the page may read it, it sees the page's own address, a wrong name is 404 and a failure says nothing of itself.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { GET } from '../../src/routes/admin/p/[plugin]/later/[block]/[[sub]]/+server';
import { pageFor, withCharts } from '../../src/lib/server/plugin-page';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const later = async (ctx: { url: URL }, id: string) => {
	if (id === 'broken') throw new Error('a secret table name');
	return id === 'chart' ? [{ type: 'bars' as const, over: 'time' as const, title: `${ctx.url.pathname}${ctx.url.search}`, items: [{ label: 'Mon', value: 1 }] }, { type: 'nope' } as never] : null;
};
const load = () => ({ title: 'T', blocks: [{ type: 'text' as const, text: 'first' }, { type: 'later' as const, id: 'chart', title: 'Chart' }] });
const demo: Plugin = { id: 'demo', name: 'Demo', description: 'x', version: 1, migrations: [], pages: { '': { load, later }, boss: { admin: true, load, later }, plain: { load: () => ({ title: 'P', blocks: [] }) } } };

let s: Store;
const who = (role: 'admin' | 'staff') => ({ staff: { id: 1, name: 'S', email: 's@example.org', role, all: role === 'admin', perms: role === 'admin' ? [] : ['demo.use'] } });
const event = (block: string, sub: string | undefined, role: 'admin' | 'staff' | null, q = '') =>
	({ params: { plugin: 'demo', block, sub }, url: new URL(`http://x/p/demo/later/${block}${sub ? `/${sub}` : ''}${q}`), locals: role ? who(role) : { staff: null } }) as never;
const status = async (e: never) => Promise.resolve(GET(e)).then((r) => r.status, (x: { status: number }) => x.status);

describe('a chart asked for after its page', () => {
	beforeEach(async () => {
		s = await openStore(await freshWhere('later'));
		useStore(s);
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('S', 's@example.org', 'x', 'admin', '2026-01-01T00:00:00Z')`, s);
		setPluginSource(() => [demo]);
		await setEnabled('demo', true, 1, s);
	});
	afterEach(async () => {
		setPluginSource(() => PLUGINS);
		useStore(null);
	});

	it('is read by whoever may open its page, and by nobody else', async () => {
		expect(await status(event('chart', undefined, 'staff'))).toBe(200);
		expect(await status(event('chart', 'boss', 'admin'))).toBe(200);
		expect(await status(event('chart', 'boss', 'staff'))).toBe(403);
		expect(await status(event('chart', undefined, null))).toBe(403);
		await setEnabled('demo', false, 1, s);
		expect(await status(event('chart', undefined, 'admin'))).toBe(404);
	});
	it('sees the page’s address, is cleaned like the page, and is never kept by the browser', async () => {
		const r = await GET(event('chart', 'boss', 'admin', '?days=90'));
		expect(r.headers.get('cache-control')).toBe('no-store');
		const { blocks } = await r.json();
		expect(blocks[0]).toMatchObject({ type: 'bars', over: 'time', title: '/p/demo/boss?days=90' });
		expect(blocks[1]).toMatchObject({ type: 'notice', tone: 'error' });
		expect((await (await GET(event('chart', undefined, 'staff'))).json()).blocks).toHaveLength(1);
	});
	it('says 404 for a name or a page without one, and nothing of what went wrong', async () => {
		expect(await status(event('other', undefined, 'admin'))).toBe(404);
		expect(await status(event('chart', 'plain', 'admin'))).toBe(404);
		expect(await status(event('chart', 'constructor', 'admin'))).toBe(404);
		const e = await Promise.resolve(GET(event('broken', undefined, 'admin'))).catch((x) => x);
		expect(e.status).toBe(500);
		expect(JSON.stringify(e.body)).not.toContain('secret');
	});
	it('comes with the page when there is no JavaScript to ask for it', async () => {
		const e = event('chart', undefined, 'staff');
		const { on, page } = await pageFor(e);
		const out = (await withCharts(e, on, page, load())) as { title: string; blocks: Array<{ type: string }> };
		expect(out.title).toBe('T');
		expect(out.blocks.map((b) => b.type)).toEqual(['text', 'bars', 'nope']);
		// A page of its own drawing, or one with nothing left for later, is handed back as it was.
		const own = { title: 'Mine', rows: [1] };
		expect(await withCharts(e, on, page, own)).toBe(own);
		const plain = await pageFor(event('chart', 'plain', 'admin'));
		const blocks = { title: 'P', blocks: [{ type: 'later', id: 'x', title: 'X' }] };
		expect(await withCharts(e, plain.on, plain.page, blocks)).toBe(blocks);
	});
});
