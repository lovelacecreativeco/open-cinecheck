// Pictures from the web: a picture is fetched only from the public internet, and only when a search here found it (its
// seal), within the hour; what comes back is checked like an upload and kept with where it is from. Then the Picture
// search plugin: what it asks each search, what it says when one is wrong, and a month's limit that holds.
import { createServer, type RequestListener, type Server } from 'node:http';
import { createServer as createTcp, type AddressInfo, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { Gather, readCapped } from '../../src/lib/server/body';
import { addPicture, cameFrom, makeMain, picturesOf, removePicture } from '../../src/lib/server/pictures';
import { pluginDb, pluginList, saveSettings, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { fetchPublic, pictureUrl, publicAddress } from '../../src/lib/server/public-fetch';
import { seal } from '../../src/lib/server/secrets';
import { addWebPicture, searchFrom, searchWeb, webPreview } from '../../src/lib/server/web-pictures';
import { copiedFrom, FITS, goesAsIs, within } from '../../src/lib/fit-picture';
import { isHeic } from '../../src/lib/images';
import { pictureProblem } from '../../src/lib/server/pictures';
import { readPhotos } from '../../src/plugins/incidents/rules';
import { look, pictureSearch } from '../../src/plugins/picture-search/index';
import { searxngBase, sourceOf, SOURCES, type Fetcher } from '../../src/plugins/picture-search/sources';
import type { FoundPicture, Plugin } from '../../src/lib/plugin-api';
import { GET } from '../../src/routes/admin/models/web-pictures/[seal]/+server';
import { freshWhere } from '../fresh-db';

function png(w = 640, h = 480, size = 200): Uint8Array {
	const b = new Uint8Array(size);
	b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	const v = new DataView(b.buffer);
	v.setUint32(16, w);
	v.setUint32(20, h);
	return b;
}
const servers: Server[] = [];
async function serve(answer: RequestListener): Promise<string> {
	const srv = createServer(answer);
	await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
	servers.push(srv);
	return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}
afterEach(() => {
	vi.unstubAllEnvs();
	for (const x of servers.splice(0)) x.close();
});

describe('only the public internet', () => {
	it('no address of this machine, its network, a carrier’s inside or the cloud’s plumbing, however it is written', () => {
		for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '100.100.100.200', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '::1', '::', '::ffff:10.0.0.1', '::ffff:7f00:1', 'fe80::1', 'fd00::1', 'fc00::1', 'ff02::1', '64:ff9b::a00:1', '2002:a00:1::', '2001:0:a00:1::', '2001:db8::1', 'not an address', ''])
			expect(publicAddress(a), a).toBe(false);
		for (const a of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001::200e']) expect(publicAddress(a), a).toBe(true);
	});
	it('https on its usual port, no name and password in it; plain http is asked for over https', () => {
		expect(pictureUrl('http://example.com/a.jpg#x')?.href).toBe('https://example.com/a.jpg');
		expect(pictureUrl('/b.jpg', new URL('https://example.com/a/'))?.href).toBe('https://example.com/b.jpg');
		for (const u of ['https://example.com:8443/a.jpg', 'http://example.com:81/a.jpg', 'https://me:pw@example.com/a.jpg', 'file:///etc/passwd', 'data:image/png;base64,AA', 'https://127.0.0.1/a.jpg', 'https://[::1]/a.jpg', 'https://[::ffff:10.0.0.1]/a.jpg', 'https://2130706433/a.jpg', 'https://0x7f.1/a.jpg', 'nonsense', `https://example.com/${'a'.repeat(2000)}`]) expect(pictureUrl(u), u).toBeNull();
	});
	it('a name that leads inside is refused at the connection, so nothing on this machine is reached', async () => {
		let reached = 0;
		await serve((_q, a) => (reached++, a.end(png())));
		expect(await fetchPublic('https://localhost/a.png', 1000)).toEqual({ ok: false, why: 'refused' });
		expect(reached).toBe(0);
	});
	it('a redirect is checked like the first address, and followed three times at most', async () => {
		let reached = 0;
		const inside = await serve((_q, a) => (reached++, a.end(png())));
		const at = await serve((q, a) => {
			const n = Number(/^\/hop(\d)/.exec(q.url!)?.[1] ?? NaN);
			if (q.url === '/in') a.writeHead(302, { location: `${inside}/secret` }).end();
			else if (n > 0) a.writeHead(301, { location: `/hop${n - 1}` }).end();
			else a.end(png());
		});
		vi.stubEnv('PICTURES_TEST_ORIGIN', at);
		expect(await fetchPublic(`${at}/in`, 1000)).toEqual({ ok: false, why: 'refused' });
		expect(reached).toBe(0);
		expect((await fetchPublic(`${at}/hop3`, 1000)).ok).toBe(true);
		expect(await fetchPublic(`${at}/hop4`, 1000)).toEqual({ ok: false, why: 'refused' });
	});
	it('the size is counted while it is read, whatever its length says; the tests’ door opens to this machine only', async () => {
		const at = await serve((q, a) => {
			if (q.url === '/says') return void a.writeHead(200, { 'content-length': '5000' }).end(png(1, 1, 5000));
			if (q.url === '/hides') { a.write(png(1, 1, 3000)); return void a.end(png(1, 1, 3000)); }
			a.writeHead(404).end();
		});
		vi.stubEnv('PICTURES_TEST_ORIGIN', at);
		expect(await fetchPublic(`${at}/says`, 4000)).toEqual({ ok: false, why: 'large' });
		expect(await fetchPublic(`${at}/hides`, 4000)).toEqual({ ok: false, why: 'large' });
		expect(await fetchPublic(`${at}/none`, 4000)).toEqual({ ok: false, why: 'gone' });
		vi.stubEnv('PICTURES_TEST_ORIGIN', 'http://10.0.0.5:80');
		expect(pictureUrl('http://10.0.0.5:80/a.png')).toBeNull();
	});
});

let s: Store, staffId: number;
async function fresh(plugins: Plugin[]) {
	vi.stubEnv('SECRET_KEY', 'unit-test-secret-key-0123456789');
	s = await openStore(await freshWhere('web-pictures'));
	useStore(s);
	setPluginSource(() => plugins);
	staffId = Number((await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Desk', 'desk@example.org', 'x', 'admin', ${new Date().toISOString()})`, s)).lastInsertRowid);
	for (const p of plugins) expect(await setEnabled(p.id, true, null, s)).toBe(true);
}
/** A plugin that finds what it is told to: the core knows it only by the question it answers. */
const finder = (id: string, found: () => FoundPicture[] | null): Plugin => ({
	id, name: id, description: '', version: 1, migrations: [],
	hooks: { pictureSearch: (_c, e) => { const r = found(); return r && { from: `The ${id}`, results: e.words ? r : [] }; } }
});

describe('an answer made to hurt', () => {
	/** A bare connection that says exactly these bytes. */
	async function raw(say: (s: Socket) => void): Promise<string> {
		const srv = createTcp((s) => { s.on('error', () => {}); s.once('data', () => say(s)); });
		await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
		servers.push(srv as unknown as Server);
		return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
	}
	it('one cut into single bytes is given up early, and one that changes the protocol ends', async () => {
		const crumbs = Buffer.from('1\r\nA\r\n'.repeat(10_000));
		const at = await raw((s) => { s.write('HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n'); for (let i = 0; i < 8; i++) s.write(crumbs); });
		vi.stubEnv('PICTURES_TEST_ORIGIN', at);
		expect(await fetchPublic(`${at}/crumbs`, 3_000_000)).toEqual({ ok: false, why: 'large' });
		const other = await raw((s) => s.write('HTTP/1.1 101 Switching Protocols\r\nconnection: upgrade\r\nupgrade: x\r\n\r\n'));
		vi.stubEnv('PICTURES_TEST_ORIGIN', other);
		expect(await fetchPublic(`${other}/101`, 1000)).toEqual({ ok: false, why: 'gone' });
	});
	it('bytes are gathered in one place, up to the most and in no more pieces than an honest body has', async () => {
		const g = new Gather(10);
		expect(['abc', 'defg', 'hij'].map((x) => g.add(Buffer.from(x)))).toEqual([true, true, true]);
		expect(Buffer.from(g.bytes()).toString()).toBe('abcdefghij');
		expect([g.add(Buffer.from('k')), g.add(new Uint8Array(0)), g.bytes().length]).toEqual([false, false, 0]);
		const body = (n: number) => new Request('http://x', { method: 'POST', duplex: 'half', body: new ReadableStream({ pull(c) { if (n-- > 0) c.enqueue(new Uint8Array([65])); else c.close(); } }) } as RequestInit);
		expect(await readCapped(body(3000), 4_500_000)).toBe('A'.repeat(3000));
		expect(await readCapped(body(60_000), 4_500_000)).toBeNull();
	});
	it('a title of nothing but “<” is cut before it is read', async () => {
		const t = Date.now(), f: Fetcher = async () => new Response(JSON.stringify({ results: [{ title: '<'.repeat(200_000), url: 'https://a.example/', img_src: 'https://a.example/a.jpg' }] }));
		expect(await sourceOf('searxng').ask({ address: 'http://10.0.0.9:8080' }, 'tripod', f)).toMatchObject({ ok: true });
		expect(Date.now() - t).toBeLessThan(2000);
		expect(sourceOf('searxng').missing({ address: 'https://me:pw@s.example/' })).toMatch(/Take the user name and password out/);
	});
	it('a picture’s size is read again from what is kept, and never more than 8 are, sent all at once', async () => {
		await fresh([]);
		const t = { kind: 'model' as const, id: await modelId('Tripod', 'Grip', s) };
		// Words before its header say 100 × 100; the header itself says 60000 × 60000.
		const chunk = (name: string, data: Buffer) => Buffer.concat([Buffer.from([0, 0, 0, data.length]), Buffer.from(name), data, Buffer.alloc(4)]);
		const size = (w: number, h: number) => { const b = Buffer.alloc(13); b.writeUInt32BE(w, 0); b.writeUInt32BE(h, 4); return b; };
		const liar = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('tEXt', size(100, 100)), chunk('IHDR', size(60_000, 60_000)), chunk('IDAT', Buffer.alloc(8)), chunk('IEND', Buffer.alloc(0))]);
		expect(await addPicture(t, liar, 'Huge', staffId, s)).toMatchObject({ ok: false, field: 'photo' });
		const all = await Promise.all(Array.from({ length: 20 }, (_, i) => addPicture(t, png(100 + i), `Number ${i}`, staffId, s)));
		expect(all.filter((r) => r.ok)).toHaveLength(8);
		const mine = await picturesOf(t, s);
		expect(new Set(mine.map((p) => p.sort)).size).toBe(8);
		// One of a model's is nobody's else, and not “kit model 0’s” either.
		for (const other of [{ kind: 'kit' as const, id: 0 }, { kind: 'model' as const, id: t.id + 1 }]) expect([await makeMain(other, mine[1].id, s), await removePicture(other, mine[1].id, staffId, s)]).toEqual([false, false]);
		expect(await picturesOf(t, s)).toHaveLength(8);
	});
});

describe('what a search finds, on the page and kept', () => {
	it('nobody to ask, one not set up, one that is: the first that answers', async () => {
		await fresh([finder('quiet', () => null), finder('loud', () => [])]);
		expect(await searchFrom(s)).toBe('The loud');
		expect(await searchWeb('x', s)).toMatchObject({ ok: false, message: expect.stringMatching(/two letters/) });
		await setEnabled('loud', false, null, s);
		expect(await searchFrom(s)).toBeNull();
		expect(await searchWeb('tripod', s)).toMatchObject({ ok: false, message: expect.stringMatching(/new tab/) });
	});
	it('no address reaches the page but its own site’s page; a picture is had only by the seal, within the hour', async () => {
		const asked: string[] = [];
		const at = await serve((q, a) => {
			asked.push(q.url!);
			if (q.url === '/huge.png') return void a.end(png(9, 9, 3 * 1024 * 1024 + 1));
			if (q.url === '/page.html') return void a.end('<html>');
			a.end(png(q.url === '/small.png' ? 200 : 1600, 1200));
		});
		vi.stubEnv('PICTURES_TEST_ORIGIN', at);
		const one = (image: string, page = 'https://www.shop.example/tripod'): FoundPicture => ({ title: 'A <b>tripod</b>\n for sale', page, image: at + image, thumb: `${at}/small.png`, w: 1600, h: 1200 });
		await fresh([finder('loud', () => [one('/full.png'), one('/huge.png'), one('/page.html'), one('/x.png', 'javascript:alert(1)'), { ...one('/y.png'), image: 'file:///etc/passwd' }])]);
		const now = new Date(), r = await searchWeb(' tri\u0000pod ', s, now);
		if (!r.ok) throw new Error(r.message);
		expect(r).toMatchObject({ from: 'The loud', words: 'tri pod' });
		expect(r.results.map((x) => [x.site, x.page, x.size])).toEqual(Array(3).fill(['shop.example', 'https://www.shop.example/tripod', '1600 × 1200']));
		expect(JSON.stringify(r)).not.toContain('127.0.0.1');
		expect(asked).toEqual([]);

		expect((await webPreview(r.results[0].preview, now))!.type).toBe('image/png');
		expect(asked).toEqual(['/small.png']);
		// Made up, the seal of something else, one kind used as the other, an hour old: nothing is fetched.
		const later = new Date(now.getTime() + 61 * 60_000), t = { kind: 'model' as const, id: await modelId('Tripod', 'Grip', s) };
		for (const bad of ['', 'nope', `${at}/full.png`, seal('a password').slice(5), r.results[0].use]) expect(await webPreview(bad, now)).toBeNull();
		expect(await webPreview(r.results[0].preview, later)).toBeNull();
		for (const bad of ['', 'nope', r.results[0].preview]) expect(await addWebPicture(t, bad, '', staffId, s, now)).toMatchObject({ ok: false, error: expect.stringMatching(/isn’t one of the results/) });
		expect(await addWebPicture(t, r.results[0].use, '', staffId, s, later)).toMatchObject({ ok: false, error: expect.stringMatching(/over an hour old/) });
		expect(asked).toEqual(['/small.png']);

		expect(await addWebPicture(t, r.results[0].use, 'Tripod, legs spread', staffId, s, now)).toMatchObject({ ok: true });
		expect(await picturesOf(t, s)).toMatchObject([{ alt: 'Tripod, legs spread', w: 1600, credit: 'A <b>tripod</b> for sale', credit_url: 'https://www.shop.example/tripod' }]);
		// Too large, or not a picture: said in words, with its page to copy it from.
		expect(await addWebPicture(t, r.results[1].use, '', staffId, s, now)).toEqual({ ok: false, page: 'https://www.shop.example/tripod', error: expect.stringMatching(/over 3 MB.*paste it below/) });
		expect(await addWebPicture(t, r.results[2].use, '', staffId, s, now)).toMatchObject({ ok: false, error: expect.stringMatching(/isn’t a JPEG, PNG or WebP/) });
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM model_pictures`, s))!.n)).toBe(1);
	});
	it('where a pasted one came from: a web address or nothing', () => {
		expect(cameFrom('  ')).toEqual({ text: '', url: '' });
		expect(cameFrom('https://www.maker.example/fx6?a=1')).toEqual({ text: 'maker.example', url: 'https://www.maker.example/fx6?a=1' });
		for (const x of ['maker.example', 'javascript:alert(1)', 'https://localhost/x', 'https://a:b@maker.example/']) expect(cameFrom(x), x).toBeNull();
	});
});

describe('Picture search, the plugin', () => {
	const answers = (status: number, body: unknown, headers: Record<string, string> = {}) => {
		const asked: Array<{ url: URL; headers: Record<string, string> }> = [];
		const f: Fetcher = async (url, init) => {
			asked.push({ url: new URL(url), headers: init!.headers as Record<string, string> });
			expect(init!.redirect).toBe('manual');
			return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
		};
		return { f, asked };
	};
	const brave = { source: 'brave', brave_key: ' BSA-made-up ' }, sx = { source: 'searxng', address: 'http://10.0.0.9:8080/search?q=x' };

	it('Brave: the key goes in its header only; where each picture is comes back', async () => {
		const { f, asked } = answers(200, { results: [{ title: 'Tripod &amp; <strong>head</strong>', url: 'https://shop.example/t', thumbnail: { src: 'https://imgs.search.brave.com/a' }, properties: { url: 'https://cdn.shop.example/t.jpg', width: 1200, height: 900 } }, null, 7] });
		expect(await sourceOf('brave').ask(brave, 'big tripod', f)).toEqual({ ok: true, results: [{ title: 'Tripod & head', page: 'https://shop.example/t', image: 'https://cdn.shop.example/t.jpg', thumb: 'https://imgs.search.brave.com/a', w: 1200, h: 900 }] });
		expect(asked[0].url.origin + asked[0].url.pathname).toBe('https://api.search.brave.com/res/v1/images/search');
		expect(Object.fromEntries(asked[0].url.searchParams)).toEqual({ q: 'big tripod', count: '24', safesearch: 'strict' });
		expect(asked[0].headers['x-subscription-token']).toBe('BSA-made-up');
	});
	it('SearXNG: asked for JSON at the address typed, however much of it was typed; a sign-in goes along', async () => {
		for (const [typed, to] of [['https://s.example', 'https://s.example/'], ['https://s.example/searx/search?q=a#b', 'https://s.example/searx/'], ['s.example', null], ['ftp://s.example', null]] as const) expect(searxngBase(typed)?.href ?? null).toBe(to);
		const { f, asked } = answers(200, { results: [{ title: 'Tripod', url: 'https://shop.example/t', img_src: '//cdn.shop.example/t.jpg', thumbnail_src: 'data:image/png;base64,AA', resolution: '1200 x 900' }, { title: 'A page', url: 'https://shop.example/' }] });
		expect(await sourceOf('searxng').ask({ ...sx, user: 'desk', password: 'pw' }, 'tripod', f)).toEqual({ ok: true, results: [{ title: 'Tripod', page: 'https://shop.example/t', image: 'https://cdn.shop.example/t.jpg', thumb: '', w: 1200, h: 900 }] });
		expect(asked[0].url.href).toBe('http://10.0.0.9:8080/search?q=tripod&categories=images&format=json&safesearch=2');
		expect(asked[0].headers.authorization).toBe(`Basic ${Buffer.from('desk:pw').toString('base64')}`);
	});
	it('a password never goes in the clear across the internet, and no search asks the cloud’s own plumbing', async () => {
		const { f, asked } = answers(200, { results: [] });
		expect(await sourceOf('searxng').ask({ ...sx, address: 'http://search.example.com', password: 'pw' }, 'tripod', f)).toMatchObject({ ok: false, message: expect.stringMatching(/only over https/) });
		expect(await sourceOf('searxng').ask({ ...sx, address: 'http://169.254.169.254' }, 'tripod', f)).toMatchObject({ ok: false, message: expect.stringMatching(/plumbing/) });
		expect(asked).toEqual([]);
		// Over https it goes along, across the internet too (nothing is asked for real: the answer is made up here).
		expect(await sourceOf('searxng').ask({ ...sx, address: 'https://8.8.8.8', password: 'pw' }, 'tripod', f)).toMatchObject({ ok: true });
		expect(asked[0].headers.authorization).toBe(`Basic ${Buffer.from(':pw').toString('base64')}`);
	});
	it('“Test it” says what went wrong, and a preview’s address answers staff who may edit gear, for a seal made here only', async () => {
		vi.stubGlobal('fetch', answers(401, 'x').f);
		await fresh([pictureSearch]);
		const form = new FormData();
		form.set('words', 'tripod');
		const test = pictureSearch.pages![''].actions!.test as (c: unknown) => Promise<{ ok: boolean; message: string }>;
		expect(await test({ form, settings: { ...brave, monthly_limit: 0 }, db: pluginDb(s), now: new Date() })).toMatchObject({ ok: false, message: expect.stringMatching(/didn’t accept the key/) });
		vi.unstubAllGlobals();
		const ask = (staff: unknown) => Promise.resolve().then(() => GET({ params: { seal: 'made-up' }, locals: { staff } } as never)).then(() => 200, (e: { status: number }) => e.status);
		expect([await ask({ id: staffId, perms: ['catalog'] }), await ask({ id: staffId, perms: [] })]).toEqual([404, 403]);
	});
	it('what is wrong, in words that say what to do', async () => {
		const says = async (id: string, status: number, body: unknown = 'x', headers = {}) => {
			const r = await sourceOf(id).ask(id === 'brave' ? brave : sx, 'tripod', answers(status, body, headers).f);
			return r.ok ? 'fine' : r.message;
		};
		expect(await says('brave', 401)).toMatch(/didn’t accept the key/);
		expect(await says('brave', 422, { error: { code: 'SUBSCRIPTION_TOKEN_INVALID' } })).toMatch(/didn’t accept the key/);
		expect(await says('brave', 429)).toMatch(/too many searches/);
		expect(await says('brave', 500)).toMatch(/error \(500\)/);
		expect(await says('searxng', 403)).toMatch(/“json” to the list “formats”/);
		expect(await says('searxng', 401)).toMatch(/user name and password/);
		expect(await says('searxng', 429)).toMatch(/pass_ip/);
		expect(await says('searxng', 301, '', { location: 'https://new.example/search?q=tripod' })).toMatch(/somewhere else \(https:\/\/new\.example\)/);
		expect(await says('searxng', 200, '<html>')).toMatch(/not a SearXNG/);
		expect(await says('searxng', 200, { results: [], unresponsive_engines: [['bing images', 'timeout']] })).toMatch(/None of the search engines/);
		for (const x of SOURCES) {
			const set = x.id === 'brave' ? brave : sx;
			expect(await x.ask(set, 'tripod', async () => { throw new Error('down'); })).toMatchObject({ ok: false, message: expect.stringMatching(/couldn’t be reached/) });
			expect(await x.ask(set, 'tripod', async () => { throw Object.assign(new Error('late'), { name: 'TimeoutError' }); })).toMatchObject({ ok: false, message: expect.stringMatching(/took too long/) });
		}
	});
	it('off until it is set up; only the chosen search’s settings are asked for; the key is kept sealed', async () => {
		await fresh([pictureSearch]);
		const needs = async () => (await pluginList(s)).find((p) => p.id === 'picture-search')!.needs;
		const set = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ source: 'brave', monthly_limit: '1000', address: '', user: '', ...o })) f.set(k, v); return saveSettings('picture-search', f, staffId, s); };
		expect(await needs()).toEqual(['API key for Brave']);
		expect(await searchFrom(s)).toBeNull();
		expect(await set({ source: 'searxng' })).toMatchObject({ ok: true });
		expect(await needs()).toEqual(['Address of your SearXNG']);
		expect(await set({ source: 'searxng', address: 'http://10.0.0.9:8080' })).toMatchObject({ ok: true });
		expect(await searchFrom(s)).toBe('SearXNG');
		expect(await set({ brave_key: 'BSA-made-up' })).toMatchObject({ ok: true });
		expect(await searchFrom(s)).toBe('Brave');
		expect((await get<{ settings: string }>(sql`SELECT settings FROM plugin_state WHERE id = 'picture-search'`, s))!.settings).not.toContain('BSA-made-up');
	});
	it('a month’s limit holds when people search at once, starts again next month, and doesn’t hold a free search', async () => {
		await fresh([pictureSearch]);
		const { f, asked } = answers(200, { results: [] });
		const on = (now: string, settings: Record<string, unknown>) => ({ db: pluginDb(s), settings, now: new Date(now), zone: 'America/Los_Angeles' });
		const dec = { ...brave, monthly_limit: 3 };
		const all = await Promise.all(Array.from({ length: 8 }, () => look(on('2027-01-01T04:00:00Z', dec), 'tripod', f)));
		expect(all.filter((r) => r.ok)).toHaveLength(3);
		expect(all.find((r) => !r.ok)).toMatchObject({ message: expect.stringMatching(/3 searches are used up/) });
		expect(asked).toHaveLength(3);
		expect((await look(on('2027-01-01T09:00:00Z', dec), 'tripod', f)).ok).toBe(true);
		expect((await look(on('2027-01-01T04:00:00Z', { ...sx, monthly_limit: 3 }), 'tripod', f)).ok).toBe(true);
		expect((await look(on('2027-01-01T04:00:00Z', { ...dec, monthly_limit: 0 }), 'tripod', f)).ok).toBe(true);
	});
});

describe('made to fit in the browser (the parts that are only sums)', () => {
	it('a small one goes as it is; a large one keeps its shape', () => {
		expect(goesAsIs('image/jpeg', FITS, 4000, 3000)).toBe(true);
		expect(goesAsIs('image/jpeg', FITS + 1, 4000, 3000)).toBe(false);
		expect(goesAsIs('image/png', 900_000, 800, 600)).toBe(false);
		expect(goesAsIs('image/avif', 1000, 800, 600)).toBe(false);
		expect(within(4000, 3000)).toEqual({ w: 2000, h: 1500 });
		expect(within(300, 9000)).toEqual({ w: 67, h: 2000 });
		expect(within(640, 480)).toEqual({ w: 640, h: 480 });
	});
	it('a JPEG is sent as it is only where one is taken, and under that place’s limit', () => {
		expect(goesAsIs('image/webp', 1000, 80, 60, FITS, ['image/jpeg', 'image/png'])).toBe(false);
		expect(goesAsIs('image/jpeg', 3000, 80, 60, 2000)).toBe(false);
	});
	it('an iPhone’s HEIC is known by its first bytes, and nothing else is', () => {
		const box = (brand: string, kind = 'ftyp') => new TextEncoder().encode(`\0\0\0\x18${kind}${brand}\0\0\0\0`);
		for (const b of ['heic', 'heix', 'mif1', 'hevc']) expect(isHeic(box(b)), b).toBe(true);
		for (const b of ['avif', 'mp42', 'isom']) expect(isHeic(box(b)), b).toBe(false);
		expect(isHeic(box('heic', 'free'))).toBe(false);
		expect(isHeic(new Uint8Array(4))).toBe(false);
		expect(pictureProblem(box('heic'))).toMatch(/iPhone photo/);
		expect(readPhotos([{ bytes: box('heic') }], 0, () => null)).toMatchObject({ ok: false, error: expect.stringMatching(/iPhone photo/) });
	});
	it('where a copied picture is from, unless that is only the search engine’s small copy', () => {
		expect(copiedFrom('<meta charset="utf-8"><img src="https://cdn.maker.example/a.jpg?x=1&amp;y=2" alt="">')).toBe('https://cdn.maker.example/a.jpg?x=1&y=2');
		for (const h of ['', '<b>words</b>', '<img src="data:image/png;base64,AA">', '<img src="https://encrypted-tbn0.gstatic.com/images?q=tbn:x">', '<img src="http://plain.example/a.jpg">']) expect(copiedFrom(h)).toBe('');
	});
});
