// Where pages live. Everything staff use is under /admin (src/routes/admin); the rest of the address space is public:
// the program's home page at /, the shop and customer accounts, files, and what other systems call (the API, webhooks,
// sign-in providers). Plugins name the app's pages without /admin ('/bookings/12', '/p/crm'), as they did before the
// move, and the app adds it where their links reach a page, a message or a redirect: at().

/** The first part of every staff address: the folders of src/routes/admin (tests/unit/route-permissions.test.ts checks). */
export const STAFF_PAGES = [
	'bookings', 'bookings.csv', 'borrowers', 'checkin', 'columns', 'find', 'import', 'items', 'kiosk', 'kits', 'labels', 'labels.pdf', 'learn', 'me', 'missing', 'models', 'p', 'paper',
	'rows', 'scan', 'settings', 'setup', 'sheets', 'signin', 'who', 'who.csv', 'widget'
] as const;
/** Where the staff pages are. Everything outside it is public, so the two can never be mixed up. */
export const ADMIN = '/admin';

// Google and Microsoft send people back to /signin/with/<plugin>/back: that address is registered with them, so it stays.
const STAFF = new RegExp(`^/(?!signin/with/)(?:${STAFF_PAGES.map((p) => p.replace('.', '\\.')).join('|')})(?=[/?#]|$)`);

/** A path in this app, never another site's: browsers read "//x" and "/\x" as another site, and drop a tab or a line
 *  break first, so "/<tab>/x" is one too. The last check on every redirect and link a plugin hands back. */
export const sameApp = (v: unknown): v is string => typeof v === 'string' && /^\/(?![/\\])[^\x00-\x1f\x7f]*$/.test(v);

/** An app path without /admin ('/bookings/12?x=1', '/' for Home) as the address it is opened at. Any other address
 *  comes back as it was, so it is safe to call twice. */
export function at(path: string): string {
	if (/^\/(?=[?#]|$)/.test(path)) return ADMIN + path.slice(1);
	return STAFF.test(path) ? ADMIN + path : path;
}

/** The app path of a staff address ('/admin' is '/'), or null when it isn't one. */
export function inner(path: string): string | null {
	const m = /^\/admin(?=[/?#]|$)/.exec(path);
	if (!m) return null;
	const rest = path.slice(m[0].length);
	return rest.startsWith('/') ? rest : `/${rest}`;
}

/** Was this a staff address before they moved under /admin? '/' isn't: it is the home page now. */
export const movedAddress = (path: string): string | null => (STAFF.test(path) ? ADMIN + path : null);

/** A path as the router reads it: percent-encoded letters decoded, so /admin/%62ookings is /admin/bookings (%2F and
 *  the like stay, as they do there). Null when it can't be read, which no route matches either, and when it begins with
 *  two slashes: a browser reads "//x" as another site, so a form sent from such a page could lead there. */
export function readPath(path: string): string | null {
	if (/^\/[/\\]/.test(path)) return null;
	try {
		return path.split('%25').map(decodeURI).join('%25');
	} catch {
		return null;
	}
}

/** A same-app path: starts with one slash, no scheme, no backslash, no line breaks. */
export const hrefOk = (v: unknown): v is string => typeof v === 'string' && v.length <= 300 && /^\/(?![/\\])[^\s\\]*$/.test(v);

/** An address a plugin gave, if it is one of this app's own. On a staff page `/bookings/12` opens at `/admin/bookings/12`. */
export const safeLink = (h: string | undefined, staff: boolean) => (sameApp(h) ? (staff ? at(h) : h) : undefined);
