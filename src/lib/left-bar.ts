// The left bar: which areas there are, which groups each holds, and how links from the core and from plugins become the
// menu. Pure, so the layout, "Find" and the shortcuts on Home all read one menu (src/lib/plugin-api.md, "Menu entries").
import { MENU_GROUPS, type MenuGroup } from './plugin-api.ts';

/** One page in the menu, as the layout draws it, with the pages and views beneath it. */
export interface MenuLink {
	href: string; label: string; icon: string; group: MenuGroup; place?: 'first' | 'last' | null; everyday?: boolean; sub?: SubLink[]; words?: string
}
/** One link beneath another. Its address may carry a query: `/admin/bookings?show=out`. */
export interface SubLink { href: string; label: string; words?: string }
/** The areas of the left bar, in order. `foot` ones stand at its foot. */
export const MENU_AREAS = [
	{ key: 'home', label: 'Home', icon: 'home' },
	{ key: 'operations', label: 'Operations', icon: 'bookings' },
	{ key: 'resources', label: 'Resources', icon: 'gear' },
	{ key: 'finances', label: 'Finances', icon: 'receipt' },
	{ key: 'communication', label: 'Communication', icon: 'chat' },
	{ key: 'reports', label: 'Reports', icon: 'chart' },
	{ key: 'workflows', label: 'Workflows', icon: 'flow' },
	{ key: 'learn', label: 'Education', icon: 'book', foot: true },
	{ key: 'settings', label: 'Settings', icon: 'settings', foot: true },
	{ key: 'account', label: 'Account', icon: 'who', foot: true }
] as const;
/** An area's key. */
export type AreaKey = (typeof MENU_AREAS)[number]['key'];

/** The area each group stands in, in the order groups stand there. A new group must be placed here (the type says so). */
export const AREA_OF: Record<MenuGroup, AreaKey> = {
	counter: 'operations', planning: 'operations', people: 'operations',
	catalog: 'resources', care: 'resources', spaces: 'resources', crew: 'resources',
	finances: 'finances', purchases: 'finances', communication: 'communication', reports: 'reports',
	workflows: 'workflows', signals: 'workflows', program: 'settings', account: 'account'
};

/**
 * The area something belongs to, by its group (a menu entry's or a widget's): its icon wears that area's color. What
 * belongs to none, like a note on Home, is Home's.
 */
export const areaOf = (group: string | null | undefined): AreaKey => (group && Object.hasOwn(AREA_OF, group) ? AREA_OF[group as MenuGroup] : 'home');
/** The area a plugin belongs to: where its first page stands in the menu. One with no page is a setting. */
export const areaOfPlugin = (p: { menu?: ReadonlyArray<{ group?: string }> }): AreaKey => areaOf(p.menu?.[0]?.group ?? 'program');

/** Links under one heading. */
export interface MenuSection { key: string; label: string; links: MenuLink[] }
/** One area of the left bar with what it holds. `links` is every link, in order. */
export interface MenuArea { key: AreaKey; label: string; icon: string; foot: boolean; sections: MenuSection[]; links: MenuLink[] }

/** An area with more links than this folds the sections nobody is in. */
export const FOLD_AT = 12;
const rank = (m: MenuLink) => (m.place === 'first' ? 0 : m.place === 'last' ? 2 : 1);

/**
 * Every link in its area, under its group's heading. A group's own `first` and `last` links keep their places; the rest
 * stay in the order they came, the core's before the plugins'.
 * @param links What this person may open.
 * @returns The areas that hold something, in order.
 */
export function menuOf(links: readonly MenuLink[]): MenuArea[] {
	return MENU_AREAS.flatMap((a) => {
		const sections = (Object.keys(AREA_OF) as MenuGroup[]).filter((g) => AREA_OF[g] === a.key)
			.map((g) => ({ key: g as string, label: MENU_GROUPS[g] as string, links: links.filter((l) => l.group === g).sort((x, y) => rank(x) - rank(y)) }))
			.filter((x) => x.links.length);
		return sections.length ? [{ key: a.key, label: a.label, icon: a.icon, foot: 'foot' in a && a.foot, sections, links: sections.flatMap((x) => x.links) }] : [];
	});
}

/**
 * Whether a section shows its links or only its heading: a long area opens the section somebody is in (else its first)
 * and any with something waiting or just added.
 * @param area The area.
 * @param section One of its sections.
 * @param busy Whether a link has to stay in sight: the page somebody is on, something waiting, just added.
 * @returns True for open.
 */
export function sectionOpen(area: MenuArea, section: MenuSection, busy: (l: MenuLink) => boolean): boolean {
	if (area.links.length <= FOLD_AT) return true;
	return section.links.some(busy) || (section === area.sections[0] && !area.links.some(busy));
}

/** What stands beneath a link, named so that it says enough alone ("Bookings: Overdue"). The link's own page isn't repeated. */
export const beneath = (l: MenuLink): SubLink[] => (l.sub ?? []).filter((x) => x.href !== l.href).map((x) => ({ href: x.href, label: `${l.label}: ${x.label}`, ...(x.words ? { words: x.words } : {}) }));

const split = (href: string) => { const [path, query = ''] = href.split('?'); return { path, query: [...new URLSearchParams(query)] }; };
/**
 * Which link of the menu a page belongs to, and which one beneath it: the longest address the page falls under. A view
 * (an address with a query) counts only when the page shows that view; a link without one that has views of the same
 * page beside it counts only when none of them was chosen.
 * @param links Every link in the menu.
 * @param path The page's address, without its query.
 * @param search The page's query.
 * @returns The link's address and the one beneath it, or null for a page in no menu.
 */
export function menuPlace(links: readonly MenuLink[], path: string, search = ''): { href: string; sub: string | null } | null {
	const asked = new URLSearchParams(search), falls = (p: string) => path === p || (p !== '/' && p !== '/admin' && path.startsWith(`${p}/`));
	let best: { href: string; sub: string | null; rank: number } | null = null;
	const offer = (href: string, sub: string | null, rank: number) => { if (!best || rank > best.rank) best = { href, sub, rank }; };
	for (const l of links) {
		const own = split(l.href), subs = (l.sub ?? []).map((x) => ({ href: x.href, ...split(x.href) }));
		if (falls(own.path)) offer(l.href, null, own.path.length * 100);
		for (const x of subs) {
			if (x.query.length) { if (path === x.path && x.query.every(([k, v]) => asked.get(k) === v)) offer(l.href, x.href, x.path.length * 100 + 10 + x.query.length); continue; }
			// A record's own page (/admin/items/12) shows none of the list's views, so it stands under the list itself.
			const views = path === x.path || x.path === own.path ? subs.filter((o) => o.path === x.path && o.query.length) : [];
			if (views.length ? path === x.path && !views.some((o) => o.query.some(([k]) => asked.get(k))) : falls(x.path)) offer(l.href, x.href, x.path.length * 100 + 5);
		}
	}
	return best ? { href: (best as { href: string }).href, sub: (best as { sub: string | null }).sub } : null;
}

/**
 * The same for a page that says which page is above it (a quote says Quotes): that one's place, unless the page has a
 * nearer one of its own in the menu. A plugin that only stands under Settings has counter work too (signing for a
 * booking): that stands with the page it names.
 * @param links Every link in the menu.
 * @param path The page's address, without its query.
 * @param search The page's query.
 * @param above The address of the page above it, if it names one.
 * @returns As menuPlace gives it.
 */
export function placeUnder(links: readonly MenuLink[], path: string, search: string, above?: string): ReturnType<typeof menuPlace> {
	const own = menuPlace(links, path, search);
	if (!above) return own;
	const { path: up, query } = split(above), its = menuPlace(links, up, new URLSearchParams(query).toString()), far = (p: typeof own) => (p ? split(p.sub ?? p.href).path.length : -1);
	const isSetting = (p: typeof own) => AREA_OF[links.find((l) => l.href === p?.href)?.group ?? 'counter'] === 'settings';
	const itself = !!own && split(own.sub ?? own.href).path === path; // the page a menu link opens is always under that link
	const under = isSetting(own) && !isSetting(its);
	return its && !itself && (under || far(its) > far(own)) ? its : own;
}

/** What a person folded open or shut in the menu on this device: a link's address or a heading's key, and whether it is open. */
export type Folds = Record<string, boolean>;
/** How many are remembered: the latest ones. */
export const FOLDS_MOST = 60;
/** Reads them from the cookie `cc_menu` (`+/admin/bookings,-/admin/labels`). Anything else in it is left out. */
export const readFolds = (text: string | null | undefined): Folds =>
	Object.fromEntries((text ?? '').slice(0, 3500).split(',').filter((x) => /^[+-][\w/:.-]{1,80}$/.test(x)).slice(-FOLDS_MOST).map((x) => [x.slice(1), x[0] === '+']));
/** Writes them as the cookie's value. */
export const writeFolds = (f: Folds): string => Object.entries(f).slice(-FOLDS_MOST).map(([k, open]) => `${open ? '+' : '-'}${k}`).join(',');
