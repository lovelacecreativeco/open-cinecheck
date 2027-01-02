// Roles and permissions (opencinecheck.com/docs/settings/roles). Pure: what a permission is, what each role holds, and which permission a
// core address or action needs. The hook (src/hooks.server.ts) and every route ask `can`, never a role's name.
//
// Two roles are built in and can't be edited: Administrator (every permission, always) and Staff (every permission
// that isn't marked `admin`). Administrators add their own roles from the list below, plus what each installed plugin
// declares (`<id>.use` to open its pages, `<id>.admin` for its administrator pages and actions, and any it names in
// its manifest's `permissions`).

import { ADMIN, inner, readPath } from './addresses.ts';

/** Something a role can allow, as the role form shows it. */
export interface Permission {
	key: string;
	label: string;
	hint?: string;
	/** Only Administrator holds it unless a role names it (Staff doesn't). */
	admin?: boolean;
	/** Heading it is listed under on the role form. */
	group: string;
}

/** The heading the core's own permissions stand under. */
export const CORE_GROUP = 'The counter and the catalog';

/** The core's own permissions. A plugin adds its own, as `<plugin>.<name>`. */
export const CORE_PERMISSIONS: readonly Permission[] = [
	{ key: 'bookings', label: 'Make and change bookings', hint: 'New bookings, their gear and return time, cancelling one.', group: CORE_GROUP },
	{
		key: 'allow_once', label: 'Allow a refused checkout once',
		hint: 'When Settings → Rules or a plugin refuses a checkout, make it anyway with a reason, kept on record.', admin: true,
		group: CORE_GROUP
	},
	{ key: 'checkout', label: 'Check gear out', hint: 'Scan or count gear out on a booking and hand over what waits.', group: CORE_GROUP },
	{ key: 'checkin', label: 'Check gear in', hint: 'Scan or count gear back, or mark it back by hand.', group: CORE_GROUP },
	{
		key: 'backdate', label: 'Record a return at its real earlier time',
		hint: 'When the app was down or gear was left without a scan: up to 48 hours back, with a reason, kept on record. It can undo a late return.',
		admin: true, group: CORE_GROUP
	},
	{ key: 'catalog', label: 'Edit the catalog', hint: 'Add and change models, items, kits and kit models.', group: CORE_GROUP },
	{ key: 'labels', label: 'Print labels', group: CORE_GROUP },
	{ key: 'borrowers', label: 'See and edit borrowers', hint: 'The borrowers list and each borrower’s page.', group: CORE_GROUP },
	{ key: 'reports', label: 'See reports and export spreadsheets', hint: 'Who has what, the catalog’s spreadsheets, and lists as CSV files.', group: CORE_GROUP },
	{ key: 'settings.see', label: 'Open Settings', hint: 'Read the program’s settings and change their own password.', group: CORE_GROUP },
	{ key: 'settings', label: 'Change settings', hint: 'The program, plugins, email, documents, imports and backups.', admin: true, group: CORE_GROUP },
	{
		key: 'staff', label: 'Manage staff and roles',
		hint: 'Add and remove staff, reset passwords, choose roles. Only an administrator can make someone an administrator or give a role that can do more than they can.',
		admin: true, group: CORE_GROUP
	}
];

/** What a plugin declares in its manifest (`permissions`). Keys must start with `<id>.`; anything else is dropped. */
export interface DeclaredPermission { key: string; label: string; hint?: string; admin?: boolean }

const KEY = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9_-]*)?$/;

/**
 * Every permission a plugin brings: use and manage, then what it declares (prefixed with its id, at most 20). One that
 * declares its own `<id>.use` says who that is for: with `admin: true`, nobody has it until an administrator gives it.
 * @param p The plugin, or as much of its manifest as says what it declares.
 * @returns The permissions, its own two first.
 */
export function pluginPermissions(p: { id: string; name: string; permissions?: readonly DeclaredPermission[] }): Permission[] {
	const own = (p.permissions ?? []).find((d) => d?.key === `${p.id}.use`);
	const out: Permission[] = [
		{
			key: `${p.id}.use`, label: String(own?.label ?? `Use ${p.name}`).slice(0, 80),
			hint: String(own?.hint ?? 'Open its pages.').slice(0, 200), ...(own?.admin ? { admin: true } : {}), group: p.name
		},
		{ key: `${p.id}.admin`, label: `Manage ${p.name}`, hint: 'Its administrator pages and actions.', admin: true, group: p.name }
	];
	for (const d of (p.permissions ?? []).slice(0, 20)) {
		if (!d || typeof d.key !== 'string' || !d.key.startsWith(`${p.id}.`) || !KEY.test(d.key) || out.some((o) => o.key === d.key)) continue;
		out.push({ key: d.key, label: String(d.label ?? d.key).slice(0, 80), hint: d.hint ? String(d.hint).slice(0, 200) : undefined, admin: !!d.admin, group: p.name });
	}
	return out;
}

/** What a signed-in person holds: every permission (Administrator), or a list. */
export interface Holder { all: boolean; perms: readonly string[] }

/** The one guard: does this person hold this permission. */
export function can(h: Holder | null | undefined, perm: string): boolean {
	if (!h) return false;
	return h.all === true || (Array.isArray(h.perms) && h.perms.includes(perm));
}

/** May this person open this page of the staff's? For links on pages everybody sees: nobody is offered a page that refuses them. */
export function mayOpen(h: Holder | null | undefined, href: string): boolean {
	const path = href.replace(/[?#].*$/, '').replace(/^\/admin/, '') || '/', plugin = /^\/p\/([^/]+)/.exec(path)?.[1];
	const need = plugin ? `${plugin}.use` : routePermission(path, 'GET', '');
	return need === null ? !!h : can(h, need);
}

/** What a role gives, from the permissions known now. `custom` is a role's own list (null for the built-in ones). */
export function grantFor(role: 'admin' | 'staff', custom: readonly string[] | null, known: readonly Permission[]): Holder {
	if (role === 'admin') return { all: true, perms: known.map((p) => p.key) };
	if (custom) {
		const keys = new Set(known.map((p) => p.key));
		return { all: false, perms: [...new Set(custom)].filter((k) => keys.has(k)) };
	}
	return { all: false, perms: known.filter((p) => !p.admin).map((p) => p.key) };
}

/** A role's permissions as posted: known keys only, each once, in the order they are listed. */
export function cleanPermissions(posted: readonly string[], known: readonly Permission[]): string[] {
	const want = new Set(posted);
	return known.filter((p) => want.has(p.key)).map((p) => p.key);
}

/** A role's name: 1 to 40 characters, not one of the built-in names. Answers the problem in words, or null. */
export function roleNameProblem(name: string): string | null {
	const n = name.trim();
	if (!n) return 'Give the role a name, like “Counter only”.';
	if (n.length > 40) return 'Keep the name under 40 characters.';
	if (['administrator', 'admin', 'staff'].includes(n.toLowerCase())) return 'That name is a built-in role’s. Choose another.';
	return null;
}

/** May this change of someone's role go ahead? The last administrator always stays one (nobody can lock everyone
 *  out of Settings). `admins` counts accounts with the Administrator role now, the target included. */
export function roleChangeProblem(target: { role: 'admin' | 'staff' }, to: 'admin' | 'staff' | number, admins: number): string | null {
	if (target.role === 'admin' && to !== 'admin' && admins <= 1) return 'They are the only administrator. Make someone else an administrator first.';
	return null;
}

/** The form action an address names (`?/scan`), or `default`. */
export function actionOf(search: URLSearchParams): string {
	for (const k of search.keys()) if (k.startsWith('/')) return k.slice(1);
	return 'default';
}

const BOOKING_ACTIONS: Record<string, string> = {
	scan: 'checkout', scanAdd: 'checkout', countOut: 'checkout', ready: 'checkout', countReady: 'checkout', handover: 'checkout', dropHeld: 'checkout',
	checkin: 'checkin', countBack: 'checkin', byhand: 'checkin', kitBack: 'checkin', dropped: 'checkin',
	line: 'bookings', numbers: 'bookings', due: 'bookings', pickupAt: 'bookings', cancel: 'bookings'
};
const SETTINGS_ACTIONS: Record<string, string | null> = {
	scheme: null, password: null, plugin: 'settings', pluginSettings: 'settings', program: 'settings', colors: 'settings', terms: 'settings',
	staff: 'staff', passwordLink: 'staff', removeStaff: 'staff', role: 'staff', resetStep: 'staff', signOutOthers: null
};

/** The staff addresses that open without signing in, as app paths: signing in, choosing a password by link, and the first run, which closes once
 *  there is an administrator. Every other page under /admin needs a sign-in (gate, below); nothing outside it does (files,
 *  public pages, incoming posts, the API with its own keys). */
export const OPEN_ADMIN = ['/signin', '/signin/ask', '/signin/second', '/signin/second/codes.pdf', '/signin/password/[token]', '/setup'];

/** Routes any signed-in staff member may open, each placed here on purpose with why. A route routePermission doesn't
 *  name and isn't listed here fails tests/unit/route-permissions.test.ts. For a route with writes, its reads only:
 *  the writes are named by routePermission. */
export const ANY_STAFF: Record<string, string> = {
	'/': 'Home: each person’s own widgets, with what is due, out and waiting',
	'/widget': 'One widget of Home; which ones is decided by each widget’s permission',
	'/me': 'Your own account: name, password, where you are signed in; it touches nobody else’s',
	'/find': 'Find: each kind of thing it gives needs that thing’s own permission (find in src/lib/server/find.ts)',
	'/find/rows': 'What the Find box shows while somebody types, by the same rules',
	'/learn': 'The guides: how the app works, nothing of the program’s own',
	'/learn/[guide]': 'One guide, the same for everybody',
	'/paper': 'Today on paper, for when the app is down: the same bookings as Home; phone numbers only with borrowers',
	'/paper/day.pdf': 'The day on paper as a file to print: what its page shows, and two blank forms',
	'/paper/pull.pdf': 'The day’s pull lists in one file: each is on its booking’s page',
	'/missing/[...at]': 'The page that says a file isn’t there: it shows nothing else',
	'/bookings': 'The bookings list, read only: the counter finds the booking in front of them',
	'/bookings/[id]': 'A booking’s page, read only: every action on it is named by its own permission',
	'/bookings/[id]/list.pdf': 'A booking’s pull, checkout or still-out list to print: what its page shows',
	'/models': 'The catalog, read only: writes need catalog',
	'/models/[id]': 'A model, read only: writes need catalog',
	'/items': 'Items, read only (and the scan lookup): writes need catalog',
	'/items/[id]': 'An item, read only: writes need catalog',
	'/kits': 'Kits, read only: writes need catalog',
	'/kits/[id]': 'A kit, read only: writes need catalog',
	'/kits/models': 'Kit models, read only: writes need catalog',
	'/kits/models/[id]': 'A kit model, read only: writes need catalog',
	'/columns': 'Which columns a list shows on this device: a cookie, nothing on the record',
	'/rows': 'How many rows lists show on this device: a cookie, nothing on the record',
	'/kiosk': 'Lock or unlock this screen as a kiosk: the staff member at it, whatever their role'
};

/** Routes with a guard of their own instead of routePermission: plugin pages check `<id>.use` / `<id>.admin`. */
export const OWN_GUARD: Record<string, string> = {
	'/p/[plugin]/[[sub]]': 'pluginPagePermission: the page’s permission, <id>.admin or <id>.use, in the route',
	'/p/[plugin]/later/[block]/[[sub]]': 'pluginPagePermission: the same as the page it belongs to, in the route',
	'/p/[plugin]/files/[name]': '<id>.use, and <id>.admin for an administrator file, in the route',
	'/setup': 'Only before the first administrator exists; the hook sends everyone else away'
};

/** What a refusal says, from the hook and from each route's own check. */
export const REFUSED = 'Your role doesn’t allow this. Ask an administrator if you need it.';

/**
 * Which permission a core page or action needs, or null when anyone signed in may. The hook refuses the rest. `path` is
 * the app path (addresses.ts, inner()) of the address as the router reads it (readPath()).
 * Plugin pages (/p/<id>) are checked by their own route against `<id>.use` and `<id>.admin`. A route still checks
 * its own finer rules (a password change for someone else needs `staff`).
 * @param path Without `/admin` in front.
 * @param method The request's method.
 * @param action The form's action, or an empty text for the default one.
 * @returns The permission's key.
 */
export function routePermission(path: string, method: string, action: string): string | null {
	const read = method === 'GET' || method === 'HEAD';
	const p = path.replace(/\/+$/, '') || '/';
	// A plugin's own part of a record's page: its route asks for what that plugin's page needs (partAction).
	if (action === 'part' && !read && /^\/(bookings|models|items|kits|kits\/models)\/\d+$/.test(p)) return null;
	if (/^\/settings\/roles(\/|$)/.test(p)) return 'staff';
	if (/^\/settings\/people\/[^/]+\/remove$/.test(p)) return 'staff';
	if (/^\/settings\/plugins(\/|$)/.test(p)) return read ? 'settings.see' : 'settings';
	if (/^\/settings\/(email|documents|backup|sample|status|activity|keep|pictures)(\/|$)/.test(p)) return 'settings';
	if (p === '/settings/backups') return read ? 'settings.see' : 'settings';
	if (p === '/settings/people') return read ? 'settings.see' : Object.hasOwn(SETTINGS_ACTIONS, action) ? SETTINGS_ACTIONS[action] : 'settings';
	if (/^\/settings\/(rules|fields|locations|guide|home)(\/|$)/.test(p)) return read ? 'settings.see' : 'settings';
	if (p === '/settings') return read ? 'settings.see' : 'settings';
	if (p === '/settings/general' || p === '/settings/colors') return read ? 'settings.see' : Object.hasOwn(SETTINGS_ACTIONS, action) ? SETTINGS_ACTIONS[action] : 'settings';
	if (/^\/import(\/|$)/.test(p)) return 'settings';
	if (/^\/sheets\/left-out\//.test(p)) return 'settings';
	if (/^\/sheets(\/|$)/.test(p)) return read ? 'reports' : 'settings';
	if (/^\/who(\.csv)?$/.test(p) || p === '/bookings.csv') return 'reports';
	// Merging two records of one person, or combining two of the same gear, can't be undone: administrators, like other settings.
	if (/^\/borrowers\/[^/]+\/merge$/.test(p) || /^\/(kits\/)?models\/[^/]+\/combine$/.test(p)) return 'settings';
	// Taking somebody's details off can't be undone either.
	if (/^\/borrowers\/[^/]+$/.test(p) && action === 'forget') return 'settings';
	if (/^\/borrowers(\/|$)/.test(p)) return 'borrowers';
	// Saving or resetting the program's label design changes it for everyone: a settings change.
	if (p === '/labels/design' && ['save', 'copy', 'remove'].includes(action)) return 'settings';
	if (/^\/labels(\.pdf)?(\/|$)/.test(p)) return 'labels';
	if (p === '/bookings/new' || p === '/bookings/new/price') return 'bookings';
	if (/^\/bookings\/[^/]+$/.test(p) && !read) return Object.hasOwn(BOOKING_ACTIONS, action) ? BOOKING_ACTIONS[action] : 'bookings';
	if (p === '/checkin' || p === '/checkin/problem' || p === '/scan' || p === '/scan/commands' || p === '/scan/commands/card.pdf') return 'checkin';
	if (/^\/models\/web-pictures\//.test(p)) return 'catalog';
	if (/^\/(models|items|kits)(\/|$)/.test(p) && !read) return 'catalog';
	return null;
}

/** What the hook does with a request, from its address and who is asking. `open`: go on. `setup`: there is no
 *  administrator yet. `signin`: staff only, and nobody is signed in. `home`: the first run is over. `refuse`: their role
 *  doesn't allow it. `missing`: a staff route reached by an address that isn't a staff one. The router's own choice of
 *  route decides with the address, so no spelling of an address opens a staff page as if it were public. */
export type Gate = 'open' | 'setup' | 'signin' | 'home' | 'refuse' | 'missing';
/**
 * What to do with a request before any page runs. The server hook asks this for every address, so a new page under
 * /admin is closed to strangers without anybody remembering to close it.
 * @param r `routeId` is the route SvelteKit found, `ready` whether there is an administrator yet.
 * @returns `open` lets it through; `setup`, `signin` and `home` send the person there; `refuse` is a 403; `missing` a
 * 404.
 */
export function gate(r: { pathname: string; routeId: string | null; method: string; action: string; ready: boolean; staff: Holder | null }): Gate {
	const app = inner(readPath(r.pathname) ?? r.pathname);
	if (app === null) return r.routeId === ADMIN || r.routeId?.startsWith(`${ADMIN}/`) ? 'missing' : 'open';
	if (app === '/setup') return r.ready ? 'home' : 'open';
	if (app === '/signin') return 'open';
	// A link to choose a password, or a sign-in that waits for its second step: its own proof, and its page looks at it.
	if (/^\/signin\/(password\/[\w-]+|second(\/codes\.pdf)?|ask)$/.test(app)) return r.ready ? 'open' : 'setup';
	if (!r.ready) return 'setup';
	if (!r.staff) return 'signin';
	const need = routePermission(app, r.method, r.action);
	return need && !can(r.staff, need) ? 'refuse' : 'open';
}

/** What a plugin page needs: its own `permission`, else `<id>.admin` for an administrator page, else `<id>.use`. */
export function pluginPagePermission(pluginId: string, page: { admin?: boolean; permission?: string }): string {
	if (page.permission && page.permission.startsWith(`${pluginId}.`)) return page.permission;
	return page.admin ? `${pluginId}.admin` : `${pluginId}.use`;
}

/** The role a plugin sees (`ctx.staffRole`): administrator of that plugin when the person holds `<id>.admin`. */
export const pluginRole = (h: Holder | null | undefined, pluginId: string): 'admin' | 'staff' => (can(h, `${pluginId}.admin`) ? 'admin' : 'staff');

// Giving and changing roles. Nobody hands out more than they hold: a role given to anyone, or a
// role's permissions as saved, must be within the giver's own. Only an administrator makes an administrator, or
// changes an administrator's password, role or account. Nobody changes their own role.

/** The permissions in `want` that `actor` doesn't hold (none for an administrator). `want.all` is Administrator. */
export function lacking(actor: Holder, want: Holder): string[] {
	if (actor.all) return [];
	if (want.all) return ['*'];
	return [...new Set(want.perms)].filter((k) => !actor.perms.includes(k));
}

/** Words for what is missing, by label, at most three named. */
function missingWords(keys: readonly string[], known: readonly Permission[]): string {
	const names = keys.map((k) => known.find((p) => p.key === k)?.label ?? k);
	const shown = names.slice(0, 3).map((n) => `“${n}”`).join(', ');
	return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
}

/** Why somebody who may manage staff can't make an administrator: they would give away more than they have. */
export const ONLY_ADMIN_MAKES_ADMIN = 'Only an administrator can make someone an administrator.';
/** Why nobody changes their own role: it could only be to get more, or to lock themselves out. */
export const NOT_OWN_ROLE = 'You can’t change your own role. Ask an administrator.';
/** Why somebody who may manage staff can't change an administrator: with a new password they would be one. */
export const ONLY_ADMIN_TOUCHES_ADMIN = 'Only an administrator can change an administrator’s password, role or account.';

/** May `actor` give this role (to themselves or anyone)? Answers the problem in words, or null. */
export function grantProblem(actor: Holder, grant: Holder, known: readonly Permission[]): string | null {
	const miss = lacking(actor, grant);
	if (!miss.length) return null;
	if (grant.all) return ONLY_ADMIN_MAKES_ADMIN;
	return `That role can do things you can’t: ${missingWords(miss, known)}. Only someone who can do all of it may give it.`;
}

/** May `actor` change this person's password, role or account? Their current grant must be within the actor's. */
export function targetProblem(actor: Holder, target: Holder, known: readonly Permission[]): string | null {
	const miss = lacking(actor, target);
	if (!miss.length) return null;
	if (target.all) return ONLY_ADMIN_TOUCHES_ADMIN;
	return `They can do things you can’t: ${missingWords(miss, known)}. Ask an administrator.`;
}

/** May `actor` save a role holding `perms`, replacing what it held (`was`, for a role being changed)? */
export function roleEditProblem(actor: Holder, perms: readonly string[], was: readonly string[] | null, known: readonly Permission[]): string | null {
	if (actor.all) return null;
	const knownKeys = new Set(known.map((p) => p.key));
	const before = (was ?? []).filter((k) => knownKeys.has(k) && !actor.perms.includes(k));
	if (before.length) return `This role can do things you can’t: ${missingWords(before, known)}. Only an administrator can change it.`;
	const miss = perms.filter((k) => !actor.perms.includes(k));
	if (miss.length) return `You can only give a role what you can do yourself. Untick ${missingWords(miss, known)}.`;
	return null;
}
