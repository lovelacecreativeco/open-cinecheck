// What the left bar holds for one person: the core's pages and every installed plugin's, each only when they may open it.
// The layout, "Find" and the shortcuts on Home read this one list.
import { can, pluginPagePermission, routePermission } from '../permissions.ts';
import { fillTerms, lower } from '../terms.ts';
import { at, inner } from '../addresses.ts';
import { GUIDES } from '../guides.ts';
import { MENU_GROUPS, type MenuEntry, type MenuSub, type Plugin } from '../plugin-api.ts';
import type { MenuLink, SubLink } from '../left-bar.ts';
import { enabledPlugins, hookContext } from './plugins.ts';
import type { ProgramSettings } from './settings.ts';
import type { Store } from './db.ts';

type Who = Parameters<typeof can>[0];

/** The permission a menu link's page needs (docs/roles.md). */
function menuPermission(plugin: Plugin, m: MenuEntry | MenuSub): string {
	const key = m.href.split('?')[0].split('/').slice(3).join('/');
	const page = plugin.pages && Object.hasOwn(plugin.pages, key) ? plugin.pages[key] : undefined;
	return pluginPagePermission(plugin.id, { admin: !!(m.admin || page?.admin), permission: page?.permission });
}

/** The core's own pages. No permission: anyone on the staff. */
const core = (t: ProgramSettings['terms']): Array<MenuLink & { perm?: string }> => [
	{ href: '/admin/bookings', label: t.bookings, icon: 'bookings', group: 'counter', place: 'first', everyday: true, sub: [
		{ href: '/admin/bookings?show=reserved', label: 'Reserved' }, { href: '/admin/bookings?show=out', label: 'Out' }, { href: '/admin/bookings?show=overdue', label: 'Overdue' },
		{ href: '/admin/bookings?show=returned', label: 'Returned' }, { href: '/admin/bookings?show=all', label: 'All' }, { href: '/admin/paper', label: 'On paper' }
	] },
	{
		href: '/admin/scan', label: 'Scan', icon: 'scan', group: 'counter', place: 'first', everyday: true, perm: 'checkin',
		sub: [{ href: '/admin/scan?look=1', label: 'Just look it up' }, { href: '/admin/scan/commands', label: 'Command card' }]
	},
	{ href: '/admin/who', label: 'Who has what', icon: 'who', group: 'counter', place: 'first', everyday: true, perm: 'reports' },
	{ href: '/admin/borrowers', label: t.borrowers, icon: 'people', group: 'people', place: 'first', everyday: true, perm: 'borrowers' },
	{ href: '/admin/models', label: t.gear, icon: 'gear', group: 'catalog', place: 'first', everyday: true, sub: [
		{ href: '/admin/models', label: 'Models' }, { href: '/admin/items', label: 'Items' }, { href: '/admin/kits', label: 'Kits' }, { href: '/admin/kits/models', label: 'Kit models' },
		{ href: '/admin/items?status=maintenance', label: 'In maintenance' }, { href: '/admin/items?status=lost', label: 'Lost' }
	] },
	{
		href: '/admin/labels', label: 'Labels', icon: 'labels', group: 'catalog', place: 'first', everyday: true, perm: 'labels',
		sub: [{ href: '/admin/labels?what=waiting', label: 'Print list' }, { href: '/admin/labels/design', label: 'Label design' }]
	},
	{ href: '/admin/sheets', label: 'Spreadsheets', icon: 'import', group: 'catalog', place: 'last', perm: 'reports', sub: [{ href: '/admin/import', label: `Short ${lower(t.gear)} list` }] },
	{ href: '/admin/settings', label: 'All settings', icon: 'settings', group: 'program', place: 'first', perm: 'settings.see', sub: [
		['general', 'General'], ['home', 'Home page'], ['colors', 'Colors'], ['people', 'People'], ['roles', 'Roles'], ['rules', 'Rules'], ['email', 'Email'], ['email/automatic', 'Automatic emails'], ['documents', 'Documents'],
		['fields', 'Custom fields'], ['locations', 'Locations'], ['pictures', 'Pictures from links'], ['activity', 'Activity'], ['status', 'System status'], ['backups', 'Backup'], ['keep', 'What is kept']
	].map(([k, label]) => ({ href: `/admin/settings/${k}`, label })) },
	{ href: '/admin/settings/plugins', label: 'Plugins', icon: 'plug', group: 'program', place: 'first', everyday: true, perm: 'settings' },
	{ href: '/admin/me', label: 'Your account', icon: 'who', group: 'account', place: 'first' }
];

/**
 * Every page in the menu for this person, in the order it is drawn.
 * @param who Who is asking: they get only what they may open.
 * @param settings The program's settings, for its words.
 * @returns The links, the core's first, each with what stands beneath it.
 */
export async function menuLinks(who: Who, settings: ProgramSettings, s?: Store): Promise<MenuLink[]> {
	const t = settings.terms, may = (href: string) => { const need = routePermission(inner(href.split('?')[0]) ?? '/', 'GET', ''); return !need || can(who, need); };
	const links: MenuLink[] = core(t).filter((l) => !l.perm || can(who, l.perm)).map(({ perm: _perm, sub, ...l }) => ({ ...l, ...(sub ? { sub: sub.filter((x) => may(x.href)) } : {}) }));
	const beneath: Array<{ host: string; link: MenuLink }> = [];
	for (const { plugin, settings: set } of await enabledPlugins(s)) {
		const shown = <T extends MenuEntry | MenuSub>(m: T) => (!m.whileSetting || set[m.whileSetting] === true) && can(who, menuPermission(plugin, m));
		for (const m of (plugin.menu ?? []).filter(shown)) {
			const sub = (await subOf(plugin, m, set, (who as { id?: number } | null)?.id ?? null, s)).filter(shown).map((x): SubLink => ({ href: at(x.href), label: fillTerms(x.label, t), ...(x.words ? { words: x.words } : {}) }));
			const link: MenuLink = {
				href: at(m.href), label: fillTerms(m.label, t), icon: m.icon ?? plugin.icon ?? 'plug',
				group: m.group && m.group in MENU_GROUPS ? m.group : 'program', place: m.place ?? null, ...(m.everyday ? { everyday: true } : {}),
				...(sub.length ? { sub } : {}), ...(m.words ? { words: m.words } : {})
			};
			if (m.under) beneath.push({ host: at(m.under), link });
			else links.push(link);
		}
	}
	// A page that belongs beneath another stands there when this person has that one, else by itself in its own group.
	for (const { host, link } of beneath) {
		const h = links.find((l) => l.href === host);
		if (h) h.sub = [...(h.sub ?? []), { href: link.href, label: link.label, ...(link.words ? { words: link.words } : {}) }, ...(link.sub ?? []).filter((x) => x.href !== link.href)];
		else links.push(link);
	}
	return links;
}
/** What an entry has beneath it. A plugin whose answer fails has nothing there: a menu never stops a page. */
async function subOf(plugin: Plugin, m: MenuEntry, set: Record<string, unknown>, staffId: number | null, s?: Store): Promise<MenuSub[]> {
	if (typeof m.sub !== 'function') return m.sub ?? [];
	try {
		return await m.sub(await hookContext(s, set as never, staffId));
	} catch (e) {
		console.error(`The menu of plugin ${plugin.id} failed:`, e);
		return [];
	}
}

/** The guides as links, for the Education area. */
export const guideLinks = (): Array<{ href: string; label: string; icon: string }> =>
	[{ href: '/admin/learn', label: 'All guides', icon: 'book' }, ...GUIDES.map((g) => ({ href: `/admin/learn/${g.id}`, label: g.label, icon: g.icon }))];
