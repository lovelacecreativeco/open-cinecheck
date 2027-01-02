// "Find" (the box above the areas, Ctrl K): one box for a page, a person, gear, a booking's number, a label, a setting or a
// guide. It only reads, and gives only what this person may open.
import { sql } from 'kysely';
import { all, get, type Store } from './db.ts';
import { can } from '../permissions.ts';
import { AREA_OF, areaOf, beneath, MENU_AREAS, type AreaKey } from '../left-bar.ts';
import { findSettings } from '../find-setting.ts';
import { siteWords } from '../terms.ts';
import { dayText } from '../format.ts';
import { lookUp } from './scan.ts';
import { menuLinks } from './left-bar.ts';
import { findSetting } from './find-setting.ts';
import { searchGuides } from './guides.ts';
import { foundIn } from './plugins.ts';
import { readSettings } from './settings.ts';

type Looker = Parameters<typeof can>[0] & { id?: number; role?: 'admin' | 'staff' };
/** One thing found: its name, a line about it, and where it is. */
export interface Found { label: string; note: string; href: string; icon: string; /** The area it belongs to, for its color. */ area?: AreaKey }
/** What was found, under the kind of thing it is. */
export interface FoundGroup { key: string; label: string; rows: Found[] }
/** What somebody can start from anywhere, in the core's words: the page for it, and what else people type. */
const STARTS = [
	{ label: 'New booking', where: '', href: '/admin/bookings/new', perm: 'bookings', icon: 'plus', area: 'operations', words: 'make create add reserve hand check out' },
	{ label: 'Check gear in', where: '', href: '/admin/scan', perm: 'checkin', icon: 'checkin', area: 'operations', words: 'return back' },
	{ label: 'Add a borrower', where: '', href: '/admin/borrowers/new', perm: 'borrowers', icon: 'plus', area: 'operations', words: 'new create person somebody' },
	{ label: 'Add a model', where: '', href: '/admin/models#new-h', perm: 'catalog', icon: 'plus', area: 'resources', words: 'new create gear item equipment' },
	{ label: 'Import a spreadsheet', where: '', href: '/admin/sheets', perm: 'settings', icon: 'import', area: 'resources', words: 'csv upload bring in gear' },
	{ label: 'Print the day', where: '', href: '/admin/paper', perm: '', icon: 'print', area: 'operations', words: 'today list paper' }
] as const;
/** How many of one kind are shown. */
export const FIND_MOST = 6;

/**
 * Looks for what somebody typed.
 * @param typed A few words, a label's code, or a booking's number.
 * @param who Who is asking.
 * @returns The kinds that have something. `exact` is where a whole code or number leads, straight away.
 */
export async function find(typed: string, who: Looker | null, s?: Store): Promise<{ exact: string | null; groups: FoundGroup[] }> {
	const q = typed.trim().slice(0, 100);
	if (!q) return { exact: null, groups: [] };
	const settings = await readSettings(s), t = settings.terms, like = `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	const area = (g: keyof typeof AREA_OF) => MENU_AREAS.find((a) => a.key === AREA_OF[g])!.label;
	const starts = findSettings(STARTS.filter((x) => !x.perm || can(who, x.perm)).map((x) => ({ ...x, label: siteWords(x.label, t), words: `${x.label} ${x.words}` })), q); // the core's own word finds it too
	const pages = findSettings(
		(await menuLinks(who, settings, s)).flatMap((l) => [l, ...beneath(l)].map((x) => ({ label: x.label.replace(/^All settings: /, ''), where: area(l.group), href: x.href, perm: '', icon: l.icon, area: areaOf(l.group), words: x.words }))),
		q
	).filter((p) => !starts.some((x) => x.href === p.href)).slice(0, FIND_MOST) as Array<{ label: string; where: string; href: string; icon?: string; area?: AreaKey }>;
	const code = /^#?\s*[A-Za-z0-9-]{1,40}$/.test(q) ? await lookUp(q, s) : null, exact = code?.kind === 'go' ? code.href : null;
	const people = can(who, 'borrowers')
		? await all<{ id: number; name: string; group_name: string | null }>(
			sql`SELECT id, name, group_name FROM borrowers WHERE forgotten_at IS NULL AND (lower(name) LIKE ${like} ESCAPE '\\' OR lower(email) LIKE ${like} ESCAPE '\\') ORDER BY lower(name) LIMIT ${FIND_MOST}`,
			s
		)
		: [];
	const models = await all<{ id: number; name: string; category: string }>(
		sql`SELECT m.id, m.name, c.name AS category FROM models m JOIN categories c ON c.id = m.category_id WHERE lower(m.name) LIKE ${like} ESCAPE '\\' ORDER BY lower(m.name) LIMIT ${FIND_MOST}`,
		s
	);
	const kits = await all<{ id: number; name: string }>(sql`SELECT id, name FROM kits WHERE status <> 'retired' AND lower(name) LIKE ${like} ESCAPE '\\' ORDER BY lower(name) LIMIT ${FIND_MOST}`, s);
	const number = exact?.match(/^\/admin\/bookings\/(\d+)$/)?.[1];
	const bookings = await all<{ id: number; borrower: string; pickup_at: string }>(
		sql`SELECT b.id, br.name AS borrower, b.pickup_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE ${number ? sql`b.id = ${Number(number)}` : sql`b.status IN ('reserved', 'out') AND lower(br.name) LIKE ${like} ESCAPE '\\'`} ORDER BY b.pickup_at DESC LIMIT ${FIND_MOST}`,
		s
	);
	// What is in the menu too stands under Pages already.
	const places = (await findSetting(q, who, t, s)).found.filter((f) => !f.where.endsWith('in the menu') && !pages.some((p) => p.href === f.href));
	const thing = exact && !number ? await named(exact, s) : null;
	const groups: FoundGroup[] = [
		{ key: 'label', label: 'With that label', rows: thing ? [thing] : [] },
		{ key: 'starts', label: 'Do', rows: starts.map((x) => ({ label: x.label, note: '', href: x.href, icon: x.icon, area: x.area })) },
		{ key: 'pages', label: 'Pages', rows: pages.map((p) => ({ label: p.label, note: p.where, href: p.href, icon: p.icon ?? 'doc', area: p.area })) },
		...(who?.id && who.role ? await foundIn({ ...who, id: who.id, role: who.role }, q, s) : []),
		{ key: 'bookings', label: t.bookings, rows: bookings.map((b) => ({ label: `#${b.id} ${b.borrower}`, note: dayText(b.pickup_at), href: `/admin/bookings/${b.id}`, icon: 'bookings', area: 'operations' as const })) },
		{ key: 'people', label: t.borrowers, rows: people.map((p) => ({ label: p.name, note: p.group_name ?? '', href: `/admin/borrowers/${p.id}`, icon: 'people', area: 'operations' as const })) },
		{
			key: 'gear', label: t.gear,
			rows: [
				...models.map((m) => ({ label: m.name, note: m.category, href: `/admin/models/${m.id}`, icon: 'gear', area: 'resources' as const })),
				...kits.map((k) => ({ label: k.name, note: 'Kit', href: `/admin/kits/${k.id}`, icon: 'box', area: 'resources' as const }))
			].slice(0, FIND_MOST)
		},
		{
			key: 'settings', label: 'Settings',
			rows: [
				...places.slice(0, FIND_MOST).map((f) => ({ label: f.label, note: f.where, href: f.href, icon: 'settings', area: 'settings' as const })),
				...(places.length > FIND_MOST && can(who, 'settings.see') ? [{ label: 'More in Settings', note: `“${q}”`, href: `/admin/settings?find=${encodeURIComponent(q)}`, icon: 'search', area: 'settings' as const }] : [])
			]
		},
		{ key: 'guides', label: 'Guides', rows: searchGuides(q, 4).map((g) => ({ label: g.heading, note: g.guide, href: g.href, icon: 'book', area: 'learn' as const })) }
	];
	// A name that starts with the words comes first, then one with a word that does, then the rest: "cam" is a camera
	// before it is "Nobody came to pick it up", and that before a camera assistant.
	const words = q.toLowerCase(), far = (g: FoundGroup) => (g.key === 'label' || g.key === 'starts' ? 0 : Math.min(...g.rows.map((r) => ` ${r.label.toLowerCase()}`.indexOf(` ${words}`)).map((at) => (at === 0 ? 1 : at > 0 ? 2 : 3))));
	return { exact, groups: groups.filter((g) => g.rows.length).sort((a, b) => far(a) - far(b)) };
}

/** What a label belongs to, in words. */
async function named(href: string, s?: Store): Promise<Found | null> {
	const [, kind, id] = /^\/admin\/(items|kits|models)\/(\d+)$/.exec(href) ?? [];
	if (!kind) return null;
	const r = kind === 'items'
		? await get<{ name: string }>(sql`SELECT m.name FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = ${Number(id)}`, s)
		: kind === 'kits' ? await get<{ name: string }>(sql`SELECT name FROM kits WHERE id = ${Number(id)}`, s) : await get<{ name: string }>(sql`SELECT name FROM models WHERE id = ${Number(id)}`, s);
	return r ? { label: r.name, note: kind === 'items' ? 'Item' : kind === 'kits' ? 'Kit' : 'Counted stock', href, icon: 'labels', area: 'resources' } : null;
}
