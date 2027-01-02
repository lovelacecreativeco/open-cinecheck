// The program's public front (opencinecheck.com/docs/settings/home-page): short addresses, what a plugin may add to the home page and its menu
// (shown with a made-up plugin, so the core names none), the settings that hold it, and Opening hours' own part.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { STAFF_PAGES } from '../../src/lib/addresses';
import { askOf, cleanMenu, cleanPart, cleanSteps, defaultSteps, defaultWords, frontHref, heroPicture, joinParts, mailOf, pageAt, shortAddresses, shortFor, shortProblem, TAKEN, rowsOf, telOf } from '../../src/lib/home';
import { openStore, useStore } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { readSettings } from '../../src/lib/server/settings';
import { dropDraft, frontOf, hasDraft, homeParts, homePhotoFile, homeUnseen, keepHome, publishDraft, readHome, saveHome, siteMenu, type HomeInput } from '../../src/lib/server/site';
import { DEFAULT_TERMS } from '../../src/lib/terms';
import { hours, homeHours } from '../../src/plugins/hours/index';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

describe('short addresses', () => {
	it('one or two lower-case words, never one of the app’s or a staff page’s', () => {
		for (const good of ['/gear', '/account/signin', '/my-shop']) expect(shortProblem(good), good).toBeNull();
		for (const bad of ['/', 'gear', '/Gear', '/g', '/a/b/c', '/gear/', '/gear?x', '//evil', '/gear.txt', ...TAKEN.map((t) => `/${t}`), '/admin', '/api', '/healthz', '/in', '/logo', '/pictures', '/pub', '/scheme', '/signin', '/pub/x', ...STAFF_PAGES.map((p) => `/${p}`)]) expect(shortProblem(bad), bad).toBeTruthy();
	});
	const all = shortAddresses([
		{ id: 'shop', addresses: { '/gear': 'shop', '/about': 'shop/about', '/cart': 'cart', '/admin': 'shop', '/items': 'shop' } },
		{ id: 'other', addresses: { '/gear': 'mine', '/account': 'me', '/account/signin': 'signin' } },
		{ id: 'none' }
	]);
	it('the first plugin to name one has it', () => {
		expect(all.map((a) => `${a.address} ${a.plugin}`)).toEqual(['/gear shop', '/about shop', '/cart shop', '/account other', '/account/signin other']);
	});
	it('open the page they stand for, the longest that fits, with what follows; and back again', () => {
		expect(pageAt('/gear', all)).toEqual({ plugin: 'shop', key: 'shop', rest: '' });
		expect(pageAt('/gear/m12-camera', all)).toEqual({ plugin: 'shop', key: 'shop', rest: 'm12-camera' });
		expect(pageAt('/about', all)).toEqual({ plugin: 'shop', key: 'shop', rest: 'about' });
		expect(pageAt('/account/signin', all)).toEqual({ plugin: 'other', key: 'signin', rest: '' });
		expect(pageAt('/account/invoices', all)).toEqual({ plugin: 'other', key: 'me', rest: 'invoices' });
		for (const no of ['/gearbox', '/', '/elsewhere']) expect(pageAt(no, all), no).toBeNull();
		expect(shortFor('shop', 'shop', 'm12-camera', all)).toBe('/gear/m12-camera');
		expect(shortFor('shop', 'shop', 'about', all)).toBe('/about');
		expect(shortFor('shop', 'order', 'abc', all)).toBeNull();
		expect(shortFor('other', 'cart', '', all)).toBeNull();
		for (const p of ['/gear', '/gear/m1', '/about', '/cart/checkout', '/account', '/account/signin', '/account/details']) {
			const at = pageAt(p, all)!;
			expect(shortFor(at.plugin, at.key, at.rest, all), p).toBe(p);
		}
	});
});

describe('what a plugin may add, cleaned', () => {
	it('links stay on this site and off the staff side', () => {
		for (const good of ['/gear', '/gear?kind=Lights', '/pub/x/y']) expect(frontHref(good)).toBe(good);
		for (const bad of ['https://evil.example', '//evil.example', '/\\evil', '/admin', '/admin/items', '/items', '/scan?x', 'javascript:alert(1)', '/a b', '/x"y', '/../admin', 7, null]) expect(frontHref(bad), String(bad)).toBeNull();
		expect(cleanMenu([{ label: 'Gear', href: '/gear' }, { label: 'Staff', href: '/admin' }, { label: '', href: '/x' }, null, { label: 'Cart', href: '/cart', end: true, count: 2, drawer: true }, { label: 'Zero', href: '/z', count: 0 }])).toEqual([{ label: 'Gear', href: '/gear' }, { label: 'Cart', href: '/cart', end: true, count: 2, drawer: true }, { label: 'Zero', href: '/z' }]);
		expect(cleanMenu('x')).toEqual([]);
	});
	it('sections: a title and a card at least; six cards or twelve tiles; pictures only from this site', () => {
		const card = (n: number) => ({ title: `Card ${n}` });
		const many = Array.from({ length: 20 }, (_, i) => card(i));
		const p = cleanPart({ sections: [{ title: 'A', items: many }, { title: 'B', look: 'tiles', items: many }, { title: '', items: many }, { title: 'Empty', items: [] }] })!;
		expect(p.sections!.map((s) => [s.title, s.look, s.items.length])).toEqual([['A', 'cards', 6], ['B', 'tiles', 12]]);
		const pic = (src: string) => cleanPart({ sections: [{ title: 'A', items: [{ title: 'x', pictures: [{ src, alt: '', w: 4, h: 3 }] }] }] })!.sections![0].items[0].pictures!.length;
		expect(pic('/pictures/3-abc.jpg')).toBe(1);
		expect(pic('/pub/shop/files/photo/1-aa.jpg')).toBe(1);
		for (const bad of ['https://evil.example/a.jpg', '/admin/x.jpg', '/pictures/../admin', '/pictures/a b.jpg']) expect(pic(bad), bad).toBe(0);
		expect(cleanPart({ sections: [{ title: 'A', items: [{ title: 'x', href: '/admin/items' }], more: { label: 'All', href: 'https://evil.example' } }] })!.sections![0]).toMatchObject({ items: [{ title: 'x', href: undefined }], more: undefined });
	});
	it('nothing usable is nothing; steps come three at a time', () => {
		for (const raw of [null, 7, 'x', {}, { sections: 'x', places: 3, hours: {}, dates: { href: '/admin' } }, { steps: [{ title: 'One', text: '' }] }]) expect(cleanPart(raw), JSON.stringify(raw)).toBeNull();
		expect(cleanPart({ steps: [1, 2, 3].map((n) => ({ title: `S${n}`, text: 't' })) })!.steps).toHaveLength(3);
		expect(cleanSteps([{ title: 'a' }, { title: '' }, null])).toEqual([{ title: 'a', text: '' }]);
	});
	it('a whole part comes back as given, each text cut to its length; a damaged piece costs only itself', () => {
		const whole = {
			intro: { headline: 'H', words: 'W', name: 'N' },
			dates: { href: '/gear', title: 'When?', hint: 'From 10', button: 'Look', today: '2027-01-02', from: '2027-01-03', to: 'soon' },
			sections: [{ title: 'S', text: 'T', look: 'cards', items: [{ title: 'x', href: '/gear/x', text: 'about', note: '$5', pictures: [{ src: '/pictures/1-a.jpg', alt: 'x', w: 4.4, h: -1 }] }], more: { label: 'All', href: '/gear' } }],
			places: [{ name: 'Main', lines: ['1 Pine', ''], phone: '555' }, { name: 'Nowhere', lines: [] }, null],
			hours: { now: 'Open', rows: [{ label: 'Monday', value: '9 to 5' }, { label: 'Tuesday' }, null], notes: ['Closed Friday', 7] }
		};
		expect(cleanPart(whole)).toEqual({
			...whole, dates: { ...whole.dates, to: '' }, places: [{ name: 'Main', lines: ['1 Pine'], phone: '555' }],
			sections: [{ ...whole.sections[0], items: [{ ...whole.sections[0].items[0], pictures: [{ src: '/pictures/1-a.jpg', alt: 'x', w: 4, h: 1 }] }] }],
			hours: { now: 'Open', rows: [{ label: 'Monday', value: '9 to 5' }], notes: ['Closed Friday'] }
		});
		const long = 'x'.repeat(500);
		const cut = cleanPart({ intro: { headline: long }, sections: [{ title: long, items: [{ title: long, text: long, note: long }] }], places: [{ name: long, lines: [long], phone: long }], hours: { rows: [{ label: long, value: long }] } })!;
		expect([cut.intro!.headline, cut.sections![0].title, cut.sections![0].items[0].title, cut.sections![0].items[0].text, cut.sections![0].items[0].note, cut.places![0].lines[0], cut.places![0].phone, cut.hours!.rows[0].label, cut.hours!.rows[0].value].map((x) => x!.length)).toEqual([80, 80, 80, 200, 60, 80, 40, 40, 80]);
		for (const intro of [{ headline: 'H' }, { words: 'W' }, { name: 'N' }]) expect(cleanPart({ intro })!.intro).toMatchObject(intro);
		expect(cleanPart({ intro: {}, dates: 'x', hours: 'x' })).toBeNull();
	});
	it('several plugins together: the first dates, steps and hours, every section in order', () => {
		const h = (v: string) => ({ rows: [{ label: 'Monday', value: v }] });
		const j = joinParts([{ sections: [{ title: 'A', items: [] }] }, { hours: h('1'), sections: [{ title: 'B', items: [] }] }, { hours: h('2') }]);
		expect(j.sections.map((s) => s.title)).toEqual(['A', 'B']);
		expect(j.hours!.rows[0].value).toBe('1');
		expect(j).toMatchObject({ dates: null, steps: null, intro: null, places: [] });
	});
	it('phone and email links, and the usual words in the program’s own terms', () => {
		expect(telOf('(562) 555-0142')).toBe('tel:5625550142');
		expect(telOf('+1 562 555 0142 ext. 9')).toBe('tel:+15625550142');
		for (const bad of ['', 'call us', '12']) expect(telOf(bad), bad).toBeNull();
		expect(mailOf('a@b.co')).toBe('mailto:a@b.co');
		expect(mailOf('a@b.co', 'Gear & kit request')).toBe('mailto:a@b.co?subject=Gear%20%26%20kit%20request');
		for (const bad of ['', 'a@b', 'a b@c.co', 'a@b.co?bcc=x@y.z']) expect(mailOf(bad), bad).toBeNull();
		const t = { ...DEFAULT_TERMS, room: 'Equipment cage', booking: 'Order' };
		expect(defaultWords(t, 'Northside', false)).toMatchObject({ headline: 'Northside', words: expect.stringContaining('equipment cage') });
		expect(defaultSteps(t)[0].text).toContain('set up an order');
	});
	it('the way to ask: an email first, else a call, else nothing to press', () => {
		const t = { ...DEFAULT_TERMS, gear: 'Gear' };
		expect(askOf({ email: 'cage@example.org', phone: '555 010 0140' }, t)).toEqual({ label: 'Ask for gear', href: '/#find-us' });
		expect(askOf({ email: 'not an address', phone: '' }, t)).toBeNull();
		expect(askOf({ email: '', phone: '555 010 0140' }, t)).toEqual({ label: 'Call 555 010 0140', href: 'tel:5550100140' });
		expect(askOf({ email: '', phone: '' }, t)).toBeNull();
	});
	it('only a large picture lying on its side stands in for a photo', () => {
		const p = (w: number, h: number) => ({ src: `/${w}x${h}`, w, h });
		expect(heroPicture([p(400, 300), p(900, 1200), p(3000, 500), p(960, 720), p(1600, 900)])).toEqual(p(960, 720));
		// Not the one right under it on the page, while there is another.
		expect(heroPicture([p(960, 720), p(1600, 900)], ['/960x720'])).toEqual(p(1600, 900));
		expect(heroPicture([p(960, 720)], ['/960x720'])).toEqual(p(960, 720));
		// Shops' own photos of gear are mostly square: one of those will do when nothing is wider.
		expect(heroPicture([p(900, 1200), p(1000, 1000)])).toEqual(p(1000, 1000));
		expect(heroPicture([p(1000, 1000), p(960, 720)])).toEqual(p(960, 720));
		expect(heroPicture([p(799, 500)])).toBeNull();
		expect(heroPicture([])).toBeNull();
	});
});

describe('Opening hours on the home page', () => {
	const week = { 1: { opens: '09:00', closes: '17:00' }, 5: { opens: '09:00', closes: '12:30' } };
	// Monday 2026-12-28.
	const at = (iso: string, closures: Parameters<typeof homeHours>[3] = []) => homeHours(new Date(iso), 'UTC', week, closures)!;
	it('says whether it is open now, and when next', () => {
		expect(at('2026-12-28T10:00:00Z').now).toBe('Open now, until 5 PM');
		expect(at('2026-12-28T17:00:00Z').now).toBe('Closed now. Opens Friday at 9 AM');
		expect(at('2026-12-28T06:00:00Z').now).toBe('Closed now. Opens at 9 AM');
		expect(at('2026-12-28T10:00:00Z').rows.map((r) => r.value)).toEqual(['9 AM to 5 PM', 'Closed', 'Closed', 'Closed', '9 AM to 12:30 PM', 'Closed', 'Closed']);
		// Today's row alone stands out, open or closed.
		expect(at('2026-12-28T10:00:00Z').rows.flatMap((r) => (r.today ? [r.label] : []))).toEqual(['Monday']);
		expect(at('2026-12-30T10:00:00Z').rows.flatMap((r) => (r.today ? [r.label] : []))).toEqual(['Wednesday']);
		expect(homeHours(new Date(), 'UTC', {}, [])).toBeNull();
	});
	it('a closed day soon shows once, without the staff’s name for it', () => {
		const c = { date: '2027-01-01', from: null, to: null, name: 'Inventory: theft check' };
		const h = at('2026-12-28T10:00:00Z', [c, c]);
		expect(h.notes).toHaveLength(1);
		expect(h.notes![0]).toMatch(/^Closed all day Fri, Jan 1/);
		expect(JSON.stringify(h)).not.toContain('theft');
		// A day it is closed anyway isn't news, nor is one far off.
		expect(at('2026-12-28T10:00:00Z', [{ ...c, date: '2026-12-30' }, { ...c, date: '2027-03-01' }]).notes).toEqual([]);
	});
});

describe('the home page’s settings and plugins', async () => {
	const s = await openStore(await freshWhere('home'));
	useStore(s);
	const visit = { url: new URL('http://x.test/') };
	const made: Plugin = {
		id: 'bakery', name: 'Bakery', description: '', version: 1, migrations: [], addresses: { '/bread': 'list' },
		public: { list: { load: () => ({ title: 'Bread', blocks: [] }) } },
		siteMenu: () => [{ label: 'Basket', href: '/bread/basket', end: true, count: 1 }, { label: 'Bread', href: '/bread' }],
		home: () => ({ sections: [{ title: 'Fresh today', items: [{ title: 'Rye', href: '/bread/rye', note: '$6' }] }] })
	};
	const broken: Plugin = { id: 'broken', name: 'Broken', description: '', version: 1, migrations: [], home: () => { throw new Error('no'); }, siteMenu: () => { throw new Error('no'); } };
	setPluginSource(() => [broken, made, hours]);
	afterAll(() => useStore(null as never));
	const blank: HomeInput = { on: true, headline: '', words: '', notice: '', address: '', phone: '', email: '', steps: [], showSteps: true, showGear: false, showList: false, keep: 'middle', photoAlt: '' };

	it('a made-up plugin adds its section and its links; one that fails costs only its own part; off, it adds nothing', async () => {
		expect(await siteMenu(visit)).toEqual([]);
		for (const id of ['broken', 'bakery']) await setEnabled(id, true, null, s);
		const said = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect((await siteMenu(visit)).map((l) => l.label)).toEqual(['Bread', 'Basket']);
		expect((await homeParts(visit)).sections.map((x) => x.title)).toEqual(['Fresh today']);
		expect(said).toHaveBeenCalled();
		said.mockRestore();
		await setEnabled('bakery', false, null, s);
		await setEnabled('broken', false, null, s);
		expect((await homeParts(visit)).sections).toEqual([]);
	});
	it('starts on, with nothing written; what is saved comes back; off, the name on top leads nowhere', async () => {
		expect(await readHome(s)).toMatchObject({ on: true, headline: '', address: [], steps: [], showSteps: true, showGear: false, photo: null });
		expect((await frontOf(visit)).home).toBe('/');
		await saveHome({ ...blank, on: false, headline: 'Borrow a camera', address: '12 Pier Road\n\nBayview', phone: '555 0100' }, null, s);
		expect(await readHome(s)).toMatchObject({ on: false, headline: 'Borrow a camera', address: ['12 Pier Road', 'Bayview'], phone: '555 0100' });
		expect((await frontOf(visit)).home).toBeNull();
	});
	it('Today’s card shows until somebody saves or keeps the page, and keeping never writes over what was saved', async () => {
		expect(await homeUnseen(s)).toBe(false);
		const was = await readHome(s);
		await keepHome(s);
		expect(await readHome(s)).toEqual(was);
		await pluginDb(s).run(`DELETE FROM settings WHERE key = 'home'`);
		expect(await homeUnseen(s)).toBe(true);
		await keepHome(s);
		expect(await homeUnseen(s)).toBe(false);
		expect(await readHome(s)).toMatchObject({ on: true, headline: '' });
	});
	it('a settings row that isn’t what it should be reads as the usual page', async () => {
		await pluginDb(s).run(`UPDATE settings SET value = '[1' WHERE key = 'home'`);
		expect(await readHome(s)).toMatchObject({ on: true, headline: '' });
	});
	it('the photo: at an address with its hash, only while it is the one in use, never in the settings every page reads', async () => {
		const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
		await saveHome({ ...blank, photoAlt: 'Our counter' }, png, s);
		const now = (await readHome(s)).photo!;
		expect(now).toMatchObject({ src: expect.stringMatching(/^\/pictures\/home-[a-f0-9]{16}\.png$/), alt: 'Our counter', w: 1, h: 1 });
		const file = now.src.split('/').pop()!;
		expect(Buffer.from((await homePhotoFile(file, false, s))!.body).equals(Buffer.from(png))).toBe(true);
		expect(await homePhotoFile('home-0000000000000000.png', true, s)).toBeNull();
		expect(JSON.stringify(await readSettings(s))).not.toContain('iVBOR');
		// Saving words again keeps it; removing it closes its address.
		await saveHome({ ...blank, headline: 'Hello' }, null, s);
		expect((await readHome(s)).photo?.src).toBe(now.src);
		await saveHome(blank, 'remove', s);
		expect((await readHome(s)).photo).toBeNull();
		expect(await homePhotoFile(file, true, s)).toBeNull();
		expect(await pluginDb(s).all(`SELECT key FROM settings WHERE key LIKE 'home_photo%'`)).toEqual([]);
	});
	it('a draft: only it changes, its photo has an address of its own, and it becomes the page or goes without a trace', async () => {
		const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
		const row = async (k: string) => (await pluginDb(s).get<{ value: string }>(`SELECT value FROM settings WHERE key = ?`, k))?.value;
		await saveHome({ ...blank, headline: 'Before' }, null, s);
		await saveHome({ ...blank, headline: 'After', keep: 'top' }, png, s, 'home_draft');
		expect(await hasDraft(s)).toBe(true);
		expect(await readHome(s)).toMatchObject({ headline: 'Before', keep: 'middle', photo: null });
		const draft = await readHome(s, 'home_draft'), file = draft.photo!.src.split('/').pop()!;
		expect(draft).toMatchObject({ headline: 'After', keep: 'top' });
		// Its photo opens for whoever may change the page, not for a visitor who has the address.
		expect([await homePhotoFile(file, false, s), (await homePhotoFile(file, true, s))?.which]).toEqual([null, 'home_draft']);
		expect(JSON.stringify(await readSettings(s))).not.toContain('iVBOR');
		// Thrown away: nothing of it is left, and its photo's address closes.
		await dropDraft(s);
		expect([await hasDraft(s), await homePhotoFile(file, true, s), (await readHome(s)).headline]).toEqual([false, null, 'Before']);
		expect(await publishDraft(s)).toBe(false);
		expect((await readHome(s)).headline).toBe('Before');
		// Saved: the page is what was looked at, photo and all.
		await saveHome({ ...blank, headline: 'After' }, png, s, 'home_draft');
		expect(await publishDraft(s)).toBe(true);
		expect(await readHome(s)).toMatchObject({ headline: 'After', photo: { src: `/pictures/${file}` } });
		expect([await hasDraft(s), await row('home_draft_photo')]).toEqual([false, undefined]);
		// A draft begun from a page with a photo has it; a draft without one takes it off.
		await saveHome(blank, null, s, 'home_draft', 'home');
		expect((await readHome(s, 'home_draft')).photo?.src).toBe(`/pictures/${file}`);
		await saveHome(blank, 'remove', s, 'home_draft', 'home_draft');
		// Saving from the settings page while a draft is open keeps the draft's photo (here, none) and ends the draft.
		await saveHome({ ...blank, headline: 'Last' }, null, s, 'home', 'home_draft');
		expect(await readHome(s)).toMatchObject({ headline: 'Last', photo: null });
		expect(await hasDraft(s)).toBe(false);
	});
});

describe('rows without a hole', () => {
	it('the last row is full, with the way to all of them closing it when that fills it', () => {
		for (let n = 1; n <= 12; n++) {
			const r = rowsOf(n, true), shown = n + (r.closed ? 1 : 0);
			if (n > 2) expect(shown % r.across, String(n)).toBe(0);
		}
		expect(rowsOf(7, true)).toEqual({ across: 4, closed: true });
		expect(rowsOf(7, false)).toEqual({ across: 4, closed: false });
		expect(rowsOf(6, true)).toEqual({ across: 3, closed: false });
	});
});
