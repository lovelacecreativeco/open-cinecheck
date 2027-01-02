// The left bar: every group has an area, old group names still land somewhere sensible, a person sees only what they may
// open, a long area folds, and every plugin's page is in it once. Find and the guides read the same lists.
import { beforeEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { AREA_OF, beneath, FOLD_AT, FOLDS_MOST, MENU_AREAS, menuOf, menuPlace, placeUnder, readFolds, sectionOpen, writeFolds, type MenuLink } from '../../src/lib/left-bar';
import { MENU_GROUPS, type MenuEntry, type MenuGroup, type Plugin } from '../../src/lib/plugin-api';
import { GUIDES } from '../../src/lib/guides';
import { bitsOf, readMd, slug } from '../../src/lib/md';
import { guideOf, searchGuides } from '../../src/lib/server/guides';
import { find } from '../../src/lib/server/find';
import { menuLinks } from '../../src/lib/server/left-bar';
import { readSettings } from '../../src/lib/server/settings';
import { openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

const admin = { all: true, perms: [] as string[] };
const link = (group: MenuGroup, href: string, place?: 'first' | 'last'): MenuLink => ({ group, href, label: href, icon: 'plug', place });

describe('the areas', () => {
	it('are the seven, then the foot', () => {
		expect(MENU_AREAS.filter((a) => !('foot' in a)).map((a) => a.label)).toEqual(['Home', 'Operations', 'Resources', 'Finances', 'Communication', 'Reports', 'Workflows']);
		expect(MENU_AREAS.filter((a) => 'foot' in a).map((a) => a.label)).toEqual(['Education', 'Settings', 'Account']);
	});
	it('take every group a plugin may name, the released ones too', () => {
		expect(Object.keys(AREA_OF).sort()).toEqual(Object.keys(MENU_GROUPS).sort());
		for (const old of ['counter', 'catalog', 'people', 'spaces', 'reports', 'program']) expect(MENU_GROUPS, old).toHaveProperty(old);
	});
	it('show only when they hold something, each link once and in its place', () => {
		const m = menuOf([link('catalog', 'b'), link('counter', 'x', 'last'), link('counter', 'y'), link('counter', 'z', 'first'), link('people', 'p')]);
		expect(m.map((a) => a.key)).toEqual(['operations', 'resources']);
		expect(m[0].links.map((l) => l.href)).toEqual(['z', 'y', 'x', 'p']);
		expect(m[0].sections.map((x) => x.label)).toEqual(['At the counter', 'People']);
	});
	it('fold when they are long: the part somebody is in stays open, the first one otherwise', () => {
		const many = Array.from({ length: FOLD_AT }, (_, i) => link('counter', `c${i}`)), a = menuOf([...many, link('people', 'p')])[0];
		const open = (busy: (l: MenuLink) => boolean) => a.sections.map((x) => sectionOpen(a, x, busy));
		expect(open(() => false)).toEqual([true, false]);
		expect(open((l) => l.href === 'p')).toEqual([false, true]);
		const short = menuOf([link('counter', 'c'), link('people', 'p')])[0];
		expect(short.sections.map((x) => sectionOpen(short, x, () => false))).toEqual([true, true]);
	});
});

describe('what stands beneath a link', () => {
	const sub = (...hrefs: string[]) => hrefs.map((href) => ({ href, label: href }));
	const links: MenuLink[] = [
		{ ...link('counter', '/admin/bookings'), sub: sub('/admin/bookings?show=out', '/admin/bookings?show=all', '/admin/paper') },
		{ ...link('catalog', '/admin/models'), sub: sub('/admin/models', '/admin/items', '/admin/kits', '/admin/kits/models', '/admin/items?status=lost') },
		{ ...link('finances', '/admin/p/pay'), sub: sub('/admin/p/pay', '/admin/p/pay?status=open') },
		link('program', '/admin/settings'), link('program', '/admin/settings/plugins'), link('account', '/')
	];
	const at = (path: string, q = '') => { const p = menuPlace(links, path, q); return p && [p.href, p.sub]; };
	it('is lit by the view the page shows, and the link alone when none of them is it', () => {
		expect(at('/admin/bookings')).toEqual(['/admin/bookings', null]);
		expect(at('/admin/bookings', '?show=out&more=2')).toEqual(['/admin/bookings', '/admin/bookings?show=out']);
		expect(at('/admin/bookings', '?show=cancelled')).toEqual(['/admin/bookings', null]);
		expect(at('/admin/bookings/12', '?show=out')).toEqual(['/admin/bookings', null]);
		expect(at('/admin/paper')).toEqual(['/admin/bookings', '/admin/paper']);
		// The page's own first view, only while no other one is chosen.
		expect(at('/admin/p/pay')).toEqual(['/admin/p/pay', '/admin/p/pay']);
		expect(at('/admin/p/pay', '?status=void')).toEqual(['/admin/p/pay', null]);
		expect(at('/admin/p/pay/one')).toEqual(['/admin/p/pay', null]);
	});
	it('takes the longest address, a page of its own with what is under it', () => {
		expect(at('/admin/kits/4')).toEqual(['/admin/models', '/admin/kits']);
		expect(at('/admin/kits/models/4')).toEqual(['/admin/models', '/admin/kits/models']);
		expect(at('/admin/items', '?status=lost')).toEqual(['/admin/models', '/admin/items?status=lost']);
		expect(at('/admin/items', '?q=x')).toEqual(['/admin/models', '/admin/items']);
		expect(at('/admin/settings/plugins/crm')).toEqual(['/admin/settings/plugins', null]);
		expect(at('/admin/settingsx')).toBeNull();
		expect(at('/gear')).toBeNull();
	});
	it('a record’s own page stands under its list, though the list has views beside it', () => {
		expect(at('/admin/items/12')).toEqual(['/admin/models', '/admin/items']);
		expect(at('/admin/items/12', '?status=lost')).toEqual(['/admin/models', '/admin/items']);
		expect(at('/admin/items', '?status=lost')).toEqual(['/admin/models', '/admin/items?status=lost']);
	});
	it('a page that names the one above it lights that one, unless it has a nearer place itself', () => {
		expect(placeUnder(links, '/admin/p/pay/one', '', '/admin/items')).toEqual({ href: '/admin/p/pay', sub: null });
		expect(placeUnder(links, '/admin/p/x', '', '/admin/items?status=lost')).toEqual({ href: '/admin/models', sub: '/admin/items?status=lost' });
		expect(placeUnder(links, '/admin/kits/models', '', '/admin/models')).toEqual({ href: '/admin/models', sub: '/admin/kits/models' });
		expect(placeUnder(links, '/admin/bookings', '?show=out')).toEqual({ href: '/admin/bookings', sub: '/admin/bookings?show=out' });
		// A plugin that stands under Settings, with a page for the counter: its settings page stays, that page moves.
		const sign = [...links, link('program', '/admin/p/sign')];
		expect(placeUnder(sign, '/admin/p/sign/now', '', '/admin/bookings')?.href).toBe('/admin/bookings');
		expect(placeUnder(sign, '/admin/p/sign', '', '/admin/bookings')?.href).toBe('/admin/p/sign');
	});
	it('says enough alone, and the link’s own page isn’t said twice', () => {
		expect(beneath({ ...links[2], label: 'Invoices', sub: [{ href: '/admin/p/pay', label: 'All' }, { href: '/admin/p/pay?status=open', label: 'Open' }] })).toEqual([{ href: '/admin/p/pay?status=open', label: 'Invoices: Open' }]);
	});
	it('folds are kept as they were left, and nothing else is read from the cookie', () => {
		const f = { '/admin/bookings': true, 's:counter': false };
		expect(readFolds(writeFolds(f))).toEqual(f);
		expect(readFolds('+/admin/x,junk,-<b>,+,=,-/admin/y')).toEqual({ '/admin/x': true, '/admin/y': false });
		expect(readFolds(null)).toEqual({});
		const many = Object.fromEntries(Array.from({ length: FOLDS_MOST + 5 }, (_, i) => [`/p/${i}`, true]));
		expect(Object.keys(readFolds(writeFolds(many)))).toHaveLength(FOLDS_MOST);
		expect(readFolds(writeFolds(many))['/p/64']).toBe(true);
	});
});

describe('for a person', () => {
	let s: Store;
	beforeEach(async () => {
		s = await openStore(await freshWhere('left_bar'));
		useStore(s);
		setPluginSource(() => PLUGINS);
		await run(sql`INSERT INTO staff (email, password_hash, name, role, created_at) VALUES ('a@x.org', 'x', 'Sam', 'admin', '2026-01-01')`, s);
	});
	it('every plugin’s page is in one area, and with all of them on no area but Settings and Resources is past thirty links', async () => {
		for (const p of PLUGINS) await setEnabled(p.id, true, null, s).catch(() => undefined);
		const links = await menuLinks(admin, await readSettings(s), s), m = menuOf(links);
		expect(new Set(links.map((l) => l.href)).size).toBe(links.length);
		expect(m.flatMap((a) => a.links).length).toBe(links.length);
		expect(m.map((a) => a.key)).toEqual(['operations', 'resources', 'finances', 'communication', 'reports', 'workflows', 'settings', 'account']);
		for (const a of m) expect(a.links.length, a.key).toBeLessThanOrEqual(30);
		// Beneath them: no address stands in the menu twice, but for a link's own page as its first view.
		const every = links.flatMap((l) => [l.href, ...(l.sub ?? []).filter((x) => x.href !== l.href).map((x) => x.href)]);
		expect(every.filter((h, i) => every.indexOf(h) !== i)).toEqual([]);
		for (const l of links) {
			expect(new Set((l.sub ?? []).map((x) => x.label)).size, l.label).toBe(l.sub?.length ?? 0);
			for (const x of l.sub ?? []) expect(x.label.length, x.label).toBeLessThanOrEqual(28);
		}
	});
	it('what a plugin puts beneath a page comes and goes with the plugin, its setting and the role', async () => {
		const under = async (href: string, who: Parameters<typeof menuLinks>[0] = admin) => (await menuLinks(who, await readSettings(s), s)).find((l) => l.href === href)?.sub?.map((x) => x.label) ?? null;
		expect(await under('/admin/bookings')).toEqual(['Reserved', 'Out', 'Overdue', 'Returned', 'All', 'On paper']);
		await setEnabled('long-loans', true, null, s);
		await setEnabled('handoff', true, null, s);
		expect(await under('/admin/bookings')).toEqual(['Reserved', 'Out', 'Overdue', 'Returned', 'All', 'On paper', 'Long loans', 'Handoffs']);
		await setEnabled('long-loans', false, null, s);
		expect(await under('/admin/bookings')).not.toContain('Long loans');
		// A page only administrators open isn't offered to anyone else, and neither is one whose setting is off.
		await setEnabled('rooms', true, null, s);
		expect(await under('/admin/p/rooms')).toEqual(['Manage rooms']);
		expect(await under('/admin/p/rooms', { all: false, perms: ['rooms.use'] })).toBeNull();
		await setEnabled('portal', true, null, s);
		expect(await under('/admin/p/portal')).toBeNull();
		await run(sql`UPDATE plugin_state SET settings = '{"more_time":true}' WHERE id = 'portal'`, s);
		expect(await under('/admin/p/portal')).toEqual(['Asked for more time']);
		expect(await under('/admin/settings', { all: false, perms: ['settings.see'] })).not.toContain('Roles');
	});
	it('a page that belongs beneath another stands alone without it, and a menu that fails stops nothing', async () => {
		const base = { name: 'X', description: 'x', version: 1, category: 'Other', migrations: [], bestFor: ['everyone'], adds: [] };
		const one = (id: string, menu: MenuEntry[]) => ({ ...base, id, icon: 'box', menu, pages: { '': { load: async () => ({ title: 'X', blocks: [] }) } } }) as unknown as Plugin;
		setPluginSource(() => [
			one('aa', [{ label: 'Racks', href: '/p/aa', group: 'catalog', under: '/labels' }]),
			one('bb', [{ label: 'Bad', href: '/p/bb', sub: () => { throw new Error('no'); } }]),
			one('cc', [{ label: 'Own', href: '/p/cc', sub: async (ctx) => [{ label: `For {borrower} ${ctx.staffId}`, href: '/p/cc?a=1' }] }])
		]);
		for (const id of ['aa', 'bb', 'cc']) await setEnabled(id, true, null, s);
		const all = await menuLinks({ ...admin, id: 1 } as typeof admin, await readSettings(s), s);
		expect(all.some((l) => l.href === '/admin/p/aa')).toBe(false);
		expect(all.find((l) => l.href === '/admin/labels')!.sub!.at(-1)).toEqual({ href: '/admin/p/aa', label: 'Racks' });
		expect(all.find((l) => l.href === '/admin/p/bb')).toMatchObject({ label: 'Bad' });
		expect(all.find((l) => l.href === '/admin/p/cc')!.sub![0].label).toMatch(/^For \w+ 1$/);
		const few = await menuLinks({ all: false, perms: ['aa.use'] }, await readSettings(s), s);
		expect(few.find((l) => l.href === '/admin/p/aa')).toMatchObject({ label: 'Racks', group: 'catalog' });
	});
	it('gives nothing they may not open', async () => {
		await setEnabled('pricing', true, null, s);
		const none = await menuLinks({ all: false, perms: [] }, await readSettings(s), s);
		expect(none.map((l) => l.href).sort()).toEqual(['/admin/bookings', '/admin/me', '/admin/models']);
	});
	it('Find: pages, people, gear, a number and a label, each only for those who may', async () => {
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada 100%_Park', 'ada@x.org', '2026-01-01')`, s);
		const m = await modelId('Ada lens', 'Lenses', s), [item] = await addItems(m, 1, [], null, s);
		void item;
		const keys = async (q: string, who: Parameters<typeof find>[1] = admin) => (await find(q, who, s)).groups.map((g) => g.key);
		expect(await keys('ada')).toEqual(expect.arrayContaining(['people', 'gear']));
		expect(await keys('ada', { all: false, perms: [] })).not.toContain('people');
		expect((await find('labels', admin, s)).groups.find((g) => g.key === 'pages')?.rows[0].href).toBe('/admin/labels');
		// % and _ are letters here, not wild cards.
		expect((await find('100%_', admin, s)).groups.map((g) => g.key)).toEqual(['people']);
		expect((await find('1_0', admin, s)).groups.find((g) => g.key === 'people')).toBeUndefined();
		const code = (await import('../../src/lib/server/db')).get<{ code: string }>(sql`SELECT code FROM items LIMIT 1`, s);
		expect((await find((await code)!.code, admin, s)).exact).toMatch(/^\/admin\/items\/\d+$/);
		expect((await find('overdue', admin, s)).groups.find((g) => g.key === 'pages')?.rows[0]).toMatchObject({ label: expect.stringMatching(/: Overdue$/), href: '/admin/bookings?show=overdue' });
		// Something to start comes first, for who may start it, and in the core's word or the program's own.
		expect((await find('check in', admin, s)).groups[0].rows[0].href).toBe('/admin/scan');
		expect((await find('new booking', admin, s)).groups[0].rows[0].href).toBe('/admin/bookings/new');
		expect(await keys('new booking', { all: false, perms: [] })).not.toContain('starts');
		// Then names that start with it, then those with a word that does, then the rest.
		const order = (await find('reminder', admin, s)).groups.filter((g) => g.key !== 'starts').map((g) => (g.rows.some((r) => /^reminder/i.test(r.label)) ? 1 : g.rows.some((r) => / reminder/i.test(r.label)) ? 2 : 3));
		expect(order.length).toBeGreaterThan(1);
		expect(order).toEqual([...order].sort());
		expect(await find('   ', admin, s)).toEqual({ exact: null, groups: [] });
	});
});

describe('the guides', () => {
	it('are the files of src/lib/guides, all of them', () => {
		expect(GUIDES.map((g) => `${g.id}.md`).sort()).toEqual(readdirSync('src/lib/guides').filter((f) => f.endsWith('.md')).sort());
	});
	it('are read whole: every heading is there, no Markdown is left in the text, and links stay in the app or go to the source', () => {
		for (const g of GUIDES) {
			const file = readFileSync(`src/lib/guides/${g.id}.md`, 'utf8'), r = guideOf(g.id)!;
			const heads = file.replace(/^```[\s\S]*?^```/gm, '').match(/^##+ .+$/gm) ?? [];
			expect(r.blocks.filter((b) => b.type === 'heading').length, g.id).toBe(heads.length);
			const all = r.blocks.flatMap((b) => (b.type === 'code' ? [] : b.type === 'list' ? b.items.flat() : b.type === 'table' ? [...b.head, ...b.rows.flat()].flat() : b.bits));
			expect(all.filter((b) => !b.code && /\*\*|\]\(|<picture|<img|^#/.test(b.text)).map((b) => b.text), g.id).toEqual([]);
			for (const b of all.filter((x) => x.href)) {
				expect(b.href, `${g.id}: ${b.text}`).toMatch(/^(#|https:\/\/|\/admin\/learn\/)/);
				const own = /^(?:\/admin\/learn\/([\w-]+))?#(.+)$/.exec(b.href!);
				if (own) expect(guideOf(own[1] ?? g.id)!.blocks.some((x) => x.type === 'heading' && x.id === own[2]), `${g.id}: ${b.href}`).toBe(true);
			}
		}
	});
	it('never pass HTML on as anything but text', () => {
		const { blocks } = readMd('# T\n\nHello <script>x</script> and [bad](javascript:alert(1)).', (h) => (/^https:/.test(h) ? h : null));
		expect(blocks).toEqual([{ type: 'text', bits: [{ text: 'Hello <script>x</script> and ' }, { text: 'bad' }, { text: ').' }] }]);
	});
	it('read bold, code, links and escapes', () => {
		expect(bitsOf('a **b `c`** [d](e.md) \\*f\\*', (h) => `/${h}`)).toEqual([{ text: 'a ' }, { text: 'b ', bold: true }, { text: 'c', code: true, bold: true }, { text: ' ' }, { text: 'd', href: '/e.md' }, { text: ' *f*' }]);
		expect(slug('Label won’t scan? (again)')).toBe('label-wont-scan-again');
	});
	it('are found by any word, a heading first', () => {
		expect(searchGuides('kiosk')[0].heading.toLowerCase()).toContain('kiosk');
		expect(searchGuides('zzqx')).toEqual([]);
	});
});
