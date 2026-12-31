// Pictures by their links: only sites on the list are asked, and that is asked again for every address one leads to; the
// rest wait and go once their site is allowed. What comes back is checked like an upload. A link is fetched once, however
// often it is brought in and whoever fetches at the same moment. Undoing the import takes its pictures back.
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, type Store } from '../../src/lib/server/db';
import { modelId } from '../../src/lib/server/catalog';
import { picturesOf, removePicture } from '../../src/lib/server/pictures';
import { allowSites, dropSite, fetchLinks, forgetLinks, linksDue, linksStand, pictureLinks, pictureSites, queueLinks, retryLinks, setPictureSites } from '../../src/lib/server/picture-links';
import { applyCheck, applySheet, checkSheet, exportSheet, keepCheck, undoSheet } from '../../src/lib/server/sheets';
import { creditFor, linksIn, readSite, siteAllowed } from '../../src/lib/picture-links';
import { fetchPublic } from '../../src/lib/server/public-fetch';
import { readSheet, toCsv, type Column, type SheetKey } from '../../src/lib/sheets';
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
/** A stand-in for a picture site on this machine. */
async function serve(answer: RequestListener): Promise<string> {
	const srv = createServer(answer);
	await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
	servers.push(srv);
	const at = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
	vi.stubEnv('PICTURES_TEST_ORIGIN', at);
	return at;
}
const HOST = '127.0.0.1';
let s: Store, tripod: number;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-picture-links'));
	tripod = await modelId('Tripod', '', s);
});
afterEach(() => {
	vi.unstubAllEnvs();
	for (const x of servers.splice(0)) x.close();
});
const model = (id = tripod) => ({ kind: 'model' as const, id });
const T0 = new Date('2027-01-04T10:00:00Z');
const after = (min: number) => () => new Date(T0.getTime() + min * 60_000);
const ask = (cell: string, id = tripod) => queueLinks(model(id), cell, { staffId: null, now: T0 }, s);
const go = (min = 0) => fetchLinks(after(min), s);
const links = () => pictureLinks({}, s);
async function bring(k: SheetKey, text: string) {
	const plan = await checkSheet(k, text, null, T0, s);
	const r = await applySheet(k, text, plan.print, null, T0, s);
	if (!r.ok) throw new Error('not applied');
	return { plan, id: r.id };
}

describe('the words of a link and of a site', () => {
	it('reads a site as a name, however it is given, and nothing that isn’t one', () => {
		for (const [said, name] of [
			['example.com', 'example.com'], [' WWW.Example.com ', 'example.com'], ['*.example.com', 'example.com'], ['https://images.example.co.uk/a/b.jpg?x=1', 'images.example.co.uk'], ['example.com:443', 'example.com'], ['bücher.example', 'xn--bcher-kva.example']
		] as const) expect(readSite(said), said).toBe(name);
		for (const said of ['', '*', 'com', 'localhost', 'server.local', 'nas.lan', '10.0.0.1', 'http://127.0.0.1/a.png', '[::1]', '2130706433', 'https://me:secret@example.com', 'two words.com', '*.com', 'ftp://example.com/a'])
			expect(readSite(said), said).toBeNull();
	});
	it('covers the names under a site, never one that only ends alike', () => {
		const list = ['example.com'];
		for (const h of ['example.com', 'www.example.com', 'images.example.com', 'A.B.EXAMPLE.COM', 'example.com.']) expect(siteAllowed(list, h), h).toBe(true);
		for (const h of ['notexample.com', 'example.com.evil.net', 'example.co', 'com']) expect(siteAllowed(list, h), h).toBe(false);
		expect(siteAllowed([], 'example.com')).toBe(false);
	});
	it('takes a cell apart where the next address starts', () => {
		expect(linksIn('https://a.example/1.jpg, https://a.example/2.jpg\nhttps://a.example/3.jpg|https://a.example/4.jpg;')).toEqual([1, 2, 3, 4].map((i) => `https://a.example/${i}.jpg`));
		expect(linksIn('https://a.example/w_300,h_200/side view.jpg')).toEqual(['https://a.example/w_300,h_200/side view.jpg']);
		expect(linksIn('cdn.example.com/a.jpg')).toEqual(['https://cdn.example.com/a.jpg']);
		expect(linksIn('front.jpg')).toEqual(['front.jpg']);
		expect(linksIn('  ')).toEqual([]);
	});
});

describe('the list of sites', () => {
	it('starts empty, holds each site once, and drops one that another covers', async () => {
		expect(await pictureSites(s)).toEqual([]);
		expect(await allowSites('images.example.com, https://b.example/x.png', null, s)).toMatchObject({ ok: true, sites: ['b.example', 'images.example.com'] });
		expect(await allowSites('example.com', null, s)).toMatchObject({ ok: true, sites: ['b.example', 'example.com'] });
		expect(await dropSite('b.example', null, s)).toMatchObject({ ok: true, sites: ['example.com'] });
		expect(await allowSites('good.example localhost', null, s)).toMatchObject({ ok: false, message: expect.stringContaining('localhost') });
		expect(await setPictureSites(Array.from({ length: 201 }, (_, i) => `s${i}.example`), null, s)).toMatchObject({ ok: false });
		expect(await pictureSites(s), 'a refused list changes nothing').toEqual(['example.com']);
	});
});

describe('fetching', () => {
	it('asks nobody until the site is allowed; then the picture is kept with where it is from, without the link’s key', async () => {
		let asked = 0;
		const at = await serve((_q, a) => (asked++, a.end(png())));
		expect(await ask(`${at}/tripod.png?key=secret`)).toMatchObject({ sites: [HOST], left: [] });
		expect(await linksDue(T0, s)).toBe(false);
		expect(await go()).toBe(0);
		expect(asked).toBe(0);
		expect(await linksStand(undefined, s)).toEqual({ going: 0, held: [{ site: HOST, n: 1 }], failed: 0, done: 0 });
		expect(await allowSites(HOST, null, s, T0)).toMatchObject({ ok: true, released: 1 });
		expect(await linksDue(T0, s)).toBe(true);
		expect(await go()).toBe(1);
		const [p] = (await picturesOf(model(), s))!;
		expect(p).toMatchObject({ w: 640, h: 480, alt: 'Tripod', credit: HOST });
		expect(creditFor('https://www.example.com/a/tripod.png?key=secret')).toEqual({ text: 'example.com', url: 'https://www.example.com/a/tripod.png' });
		expect(creditFor(`https://example.com/${'a'.repeat(600)}`).url).toBe('');
		expect(await linksStand(undefined, s)).toEqual({ going: 0, held: [], failed: 0, done: 1 });
	});
	it('a site it leads to has to be on the list too, and is never asked before', async () => {
		const at = await serve((_q, a) => void a.writeHead(302, { location: 'https://elsewhere.example/a.png' }).end());
		expect(await fetchPublic(`${at}/a.png`, 1000, (h) => h === HOST)).toEqual({ ok: false, why: 'site', site: 'elsewhere.example' });
		await allowSites(HOST, null, s, T0);
		await ask(`${at}/a.png`);
		expect(await go()).toBe(0);
		expect(await linksStand(undefined, s)).toMatchObject({ held: [{ site: 'elsewhere.example', n: 1 }] });
		// Its first site is taken off, the second one allowed: it waits for the first again.
		await setPictureSites(['elsewhere.example'], null, s, T0);
		expect(await go()).toBe(0);
		expect((await links())[0]).toMatchObject({ state: 'waiting', site: HOST, site_allowed: false });
	});
	it('an address inside a network is refused, on the list or not', async () => {
		expect((await ask('https://10.0.0.5/a.png https://nas/a.png https://8.8.8.8/a.png https://a.example:8443/a.png')).left.length).toBe(4);
		const at = await serve((_q, a) => void a.writeHead(302, { location: 'https://192.168.1.1/a.png' }).end());
		await allowSites(HOST, null, s, T0);
		await ask(`${at}/a.png`);
		await go();
		expect((await links())[0]).toMatchObject({ state: 'failed', why: expect.stringContaining('isn’t an address') });
	});
	it('what isn’t a picture, or is too large, is said at once; a site that doesn’t answer is asked three times', async () => {
		let down = 0;
		const at = await serve((q, a) => {
			if (q.url === '/page') return void a.end('<html>');
			if (q.url === '/large') return void a.end(png(1, 1, 3_200_000));
			down++;
			a.writeHead(503).end();
		});
		await allowSites(HOST, null, s, T0);
		await ask(`${at}/page ${at}/large ${at}/down`);
		await go();
		expect(Object.fromEntries((await links()).map((l) => [new URL(l.url).pathname, [l.state, l.why]]))).toEqual({
			'/page': ['failed', expect.stringContaining('isn’t a JPEG, PNG or WebP')], '/large': ['failed', 'The picture is over 3 MB.'], '/down': ['waiting', '']
		});
		await go(5);
		expect(down, 'not again before ten minutes').toBe(1);
		await go(11);
		await go(30);
		expect(down).toBe(2);
		await go(75);
		expect(down).toBe(3);
		expect((await links()).filter((l) => l.state === 'failed').length).toBe(3);
		await go(500);
		expect(down, 'and then no more').toBe(3);
		expect(await retryLinks(null, s, after(501)())).toBe(3);
		expect(await go(502)).toBe(0);
		expect(await forgetLinks({ failed: true }, s)).toBe(2);
	});
	it('two at the same moment fetch each link once', async () => {
		const asked: string[] = [];
		const at = await serve((q, a) => (asked.push(q.url!), setTimeout(() => a.end(png(100 + Number(q.url!.slice(1)), 100)), 20)));
		await allowSites(HOST, null, s, T0);
		await ask(Array.from({ length: 8 }, (_, i) => `${at}/${i}`).join(' '));
		const n = await Promise.all([go(), go(), go()]);
		expect(n.reduce((a, b) => a + b, 0)).toBe(8);
		expect([...asked].sort()).toEqual(Array.from({ length: 8 }, (_, i) => `/${i}`));
		expect((await picturesOf(model(), s))!.length).toBe(8);
	});
	it('one given up on while it was on its way is not kept', async () => {
		const at = await serve((_q, a) => void forgetLinks({ site: HOST }, s).then(() => a.end(png())));
		await allowSites(HOST, null, s, T0);
		await ask(`${at}/a.png`);
		expect(await go()).toBe(0);
		expect(await picturesOf(model(), s)).toEqual([]);
	});
	it('a model has at most 8, those on their way counted; one it has already isn’t asked for again', async () => {
		const all8 = Array.from({ length: 10 }, (_, i) => `https://a.example/${i}.jpg`);
		const q = await ask(all8.join(' '));
		expect([q.sites.length, q.left.length]).toEqual([8, 2]);
		expect(q.left[0].why).toContain('8 pictures');
		expect(await ask(all8.slice(0, 8).join(' '))).toEqual({ sites: [], ids: [], left: [] });
	});
});

describe('a spreadsheet’s Picture link column', () => {
	const csv = (rows: string[][], head = ['name', 'Image URL']) => toCsv(head, rows);
	it('brings in the rows, says which sites, and the pictures follow; undoing it takes them back', async () => {
		const at = await serve((_q, a) => void a.end(png()));
		const text = csv([['Tripod', `${at}/tripod.png`], ['Slider', `${at}/slider.png`], ['Dolly', 'dolly.jpg']]);
		const { plan, id } = await bring('models', text);
		expect(plan.problems).toEqual([]);
		expect(plan).toMatchObject({ added: 2, changed: 1, pictures: { asked: 2, sites: [{ site: HOST, n: 2, allowed: false }], leftTotal: 1, left: [{ line: 4, said: 'dolly.jpg', why: 'isn’t a web address' }] } });
		await allowSites(HOST, null, s, T0);
		expect(await go()).toBe(2);
		expect(await linksStand(id, s)).toMatchObject({ done: 2 });
		// The same file again changes nothing and fetches nothing; an export comes back as no changes too.
		const again = await checkSheet('models', text, null, T0, s);
		expect([again.added, again.changed]).toEqual([0, 0]);
		const out = await exportSheet('models', s);
		expect(out).toContain(`${at}/slider.png`);
		const back = await checkSheet('models', out, null, T0, s);
		expect([back.added, back.changed, back.problems]).toEqual([0, 0, []]);
		const u = await undoSheet(id, null, new Date(), s);
		expect(u).toMatchObject({ removed: 3 });
		expect(await picturesOf(model(), s)).toEqual([]);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM picture_links`, s))!.n)).toBe(0);
	});
	it('a check fetches nothing and keeps nothing', async () => {
		await checkSheet('models', csv([['Tripod', 'https://a.example/1.jpg']]), null, T0, s);
		expect(await links()).toEqual([]);
	});
	it('a site allowed between the check and Apply doesn’t refuse it', async () => {
		const text = csv([['Slider', 'https://a.example/1.jpg']]);
		const staff = (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Sam Lee', 'sam@example.org', 'x', 'admin', ${T0.toISOString()})`, s)).lastInsertRowid;
		const { check } = await keepCheck('models', text, Number(staff), new Date(), s);
		await allowSites('a.example', null, s);
		expect((await applyCheck(check, Number(staff), new Date(), s)).ok).toBe(true);
	});
	it('on Items it is for the row’s model, and only for one with no picture', async () => {
		const row = (m: string, n: string) => [m, `https://a.example/${n}.jpg`];
		await bring('items', csv([row('Slider', '1'), row('Slider', '2'), row('Dolly', '3')], ['model', 'Photo']));
		expect((await links()).map((l) => [l.name, l.url]).sort()).toEqual([['Dolly', 'https://a.example/3.jpg'], ['Slider', 'https://a.example/1.jpg']]);
	});
	it('kit models take one too', async () => {
		await bring('kit_models', csv([['Interview kit', 'https://a.example/k.jpg']]));
		expect((await links())[0]).toMatchObject({ name: 'Interview kit', model_id: null, state: 'waiting' });
		expect(await exportSheet('kit_models', s)).toContain('https://a.example/k.jpg');
	});
	it('a picture taken off comes back when its link is brought in again', async () => {
		const at = await serve((_q, a) => void a.end(png()));
		await allowSites(HOST, null, s, T0);
		await ask(`${at}/a.png`);
		await go();
		await removePicture(model(), (await picturesOf(model(), s))![0].id, null, s);
		expect((await ask(`${at}/a.png`)).sites).toEqual([HOST]);
		expect(await go()).toBe(1);
		expect((await links()).length, 'on the same row').toBe(1);
	});
	it('a field of your own called Photo keeps its column', () => {
		const own: Column = { key: 'photo', label: 'Photo', kind: 'text', format: 'Text', about: '' };
		const mine = readSheet('models', csv([['Tripod', 'shelf 3']], ['name', 'Photo']), [own]);
		expect(mine.rows[0].cells).toMatchObject({ photo: 'shelf 3' });
		expect(mine.rows[0].cells.picture_link).toBeUndefined();
		expect(readSheet('models', csv([['Tripod', 'https://a.example/1.jpg']], ['name', 'Photo'])).rows[0].cells.picture_link).toBe('https://a.example/1.jpg');
	});
	it('a model that goes takes its links with it, and one row speaks for one model or kit model only', async () => {
		await ask('https://a.example/1.jpg');
		await expect(run(sql`INSERT INTO picture_links (url, site, next_at, created_at) VALUES ('https://a.example/x', 'a.example', 'x', 'x')`, s)).rejects.toThrow();
		await run(sql`DELETE FROM models WHERE id = ${tripod}`, s);
		expect(await all(sql`SELECT id FROM picture_links`, s)).toEqual([]);
	});
});
