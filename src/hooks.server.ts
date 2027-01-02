import { escapeHtml as esc } from './lib/text.ts';
import { error, redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { db } from '$lib/server/db';
import { endSession, hasAdmin, KNOWN_COOKIE, SESSION_COOKIE, staffForSession, withKnown } from '$lib/server/auth';
import { setPluginSource } from '$lib/server/plugins';
import { readSettings } from '$lib/server/settings';
import { setZone } from '$lib/format';
import { PLUGINS } from '$plugins/registry';
import { loadUploaded } from '$lib/server/plugin-uploads';
import { catchUpMigrations, startTicks } from '$lib/server/plugins';
import { kioskLock, kioskPlace } from '$lib/server/kiosk';
import { holderFor } from '$lib/server/roles';
import { actionOf, gate, REFUSED } from '$lib/permissions';
import { noteProxy } from '$lib/server/rate';
import { fromElsewhere } from '$lib/server/cross-site';
import { noteTime } from '$lib/server/slow-pages';
import { ADMIN, inner, movedAddress, readPath } from '$lib/addresses';
import { openDemo } from '$lib/server/demo/door';

setPluginSource(() => PLUGINS);

/** A demo server (DEMO=on, opencinecheck.com/docs/hosting/demo): every visitor has a copy of their own, and there is no database to open here. */
const demo = await openDemo();
if (!demo) {
	await db(); // open the file and run migrations at start
	await loadUploaded(); // plugins an administrator uploaded (only with PLUGIN_UPLOADS=on)
	await catchUpMigrations(); // an installed plugin's new migrations, after an update
	await (await import('$lib/server/server-key')).loadOwnKey(); // SECRET_KEY, or the server's own key, made once
	await (await import('$lib/server/student-ids')).checkStudentKey(); // a changed SECRET_KEY clears the student IDs it can no longer match
}
// Which address the limits count, said once at start: behind a proxy without ADDRESS_HEADER, everyone is the proxy.
if (!process.env.VITEST)
	console.log(
		process.env.ADDRESS_HEADER
			? `Visitors are counted by the ${process.env.ADDRESS_HEADER} header${process.env.ADDRESS_HEADER.toLowerCase() === 'x-forwarded-for' ? ` (XFF_DEPTH ${process.env.XFF_DEPTH ?? '1'})` : ''}.`
			: 'Visitors are counted by the address that connects. Behind a proxy, set ADDRESS_HEADER=x-forwarded-for and XFF_DEPTH=1.'
	);
if (!demo) startTicks(); // plugins' minute jobs (webhook deliveries); JOBS=off turns them off


/** The cross-site check SvelteKit would make, stricter (cross-site.ts), with an answer a person can act on. */
function crossSite(request: Request, url: URL, path: string): Response | null {
	const from = request.headers.get('origin');
	if (!fromElsewhere({ method: request.method, path, type: request.headers.get('content-type'), origin: from, own: url.origin })) return null;
	const message = from
		? `This page was opened at ${from}, but Open CineCheck was started for ${url.origin}, so it refused the form for safety. Open ${url.origin} instead, or restart it with ORIGIN=${from} (the address you type in the browser).`
		: `This form came without the address it was sent from, so Open CineCheck refused it for safety. Open ${url.origin} in the browser and try again.`;
	if (request.headers.get('x-sveltekit-action') === 'true' || request.headers.get('accept') === 'application/json')
		return new Response(JSON.stringify({ type: 'error', status: 403, error: { message } }), { status: 403, headers: { 'content-type': 'application/json' } });
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Wrong address</title></head><body><main class="wrong-address"><h1>This isn’t the address Open CineCheck was started with</h1><p>${esc(message)}</p><p><a href="${esc(url.origin)}/">Open ${esc(url.origin)}</a></p></main></body></html>`;
	return new Response(html, { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'self'" } });
}

/** Counter pages people use standing up, and anything a borrower signs or reads (every public page: 44 px targets), stay comfortable. */
export function densityFor(path: string): 'compact' | 'comfortable' {
	return inner(path) === null || /^\/admin\/(bookings\/(\d+|new)|checkin|setup|signin|p\/[^/]+\/(sign|kiosk)|p\/kiosks\/(open|status))(\/|$)/.test(path) ? 'comfortable' : 'compact';
}

// An address that can't be read (/admin/%zz, //x) opens no page. It is answered here, before anything else: SvelteKit calls
// this hook for it outside the place that turns a thrown redirect() or error() into an answer, so one would end the server.
const unreadable = () =>
	new Response('This address can’t be read. Check it for a stray % sign or a double slash.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' } });

/**
 * Runs before every request: finds who is signed in, sends old addresses on, asks `gate` whether this person may open
 * the page, turns away forms posted from other sites, and puts the safety headers on the answer.
 * @throws redirect(303) to /admin/setup, /admin/signin or a locked screen's own page; redirect(307) from an address from
 * before 0.26; error(403) for a page this person may not open; error(404) for one that doesn't exist.
 */
const program: Handle = async ({ event, resolve }) => {
	const began = performance.now();
	// The address as the router reads it: a letter written as %62 opens the same page, so it needs the same permission.
	const path = readPath(event.url.pathname);
	if (path === null) return unreadable();
	noteProxy(event.request.headers);
	const refused = crossSite(event.request, event.url, path);
	if (refused) return refused;
	// Staff pages were at the root before 0.26. A bookmark or a page still open from then goes on to /admin, a form with
	// what was typed in it (307).
	const moved = movedAddress(path);
	if (moved) {
		const to = movedAddress(event.url.pathname) ?? ADMIN + event.url.pathname;
		if (event.request.method === 'GET' || event.request.method === 'HEAD') redirect(307, to + event.url.search);
		return new Response(null, { status: 307, headers: { location: to + event.url.search } });
	}
	setZone((await readSettings()).timeZone); // one program per server: dates on this request read in its zone
	const session = await staffForSession(event.cookies.get(SESSION_COOKIE));
	// What they may do (opencinecheck.com/docs/settings/roles): a removed custom role leaves them with the built-in Staff role's permissions.
	const held = session ? await holderFor({ role: session.role, role_id: session.role_name ? session.role_id : null, role_perms: session.role_perms }) : null;
	event.locals.staff = session && held
		? {
			id: session.id, name: session.name, email: session.email, role: session.role,
			roleName: session.role === 'admin' ? 'Administrator' : session.role_name ?? 'Staff', all: held.all, perms: [...held.perms]
		}
		: null;
	// A browser signed in since before 0.26 has its "known here" mark kept for the old address: it gets one for the new.
	if (session && event.request.method === 'GET' && path === ADMIN && !event.cookies.get(KNOWN_COOKIE))
		event.cookies.set(KNOWN_COOKIE, withKnown(undefined, session.email), { path: ADMIN, httpOnly: true, sameSite: 'lax', secure: event.url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365 });
	// A session locked as a kiosk opens only its page until a staff member unlocks it at /admin/kiosk. The lock is on the
	// session row, so deleting a cookie doesn't lift it; signing out isn't offered while locked.
	event.locals.kiosk = null;
	event.locals.kioskHome = null;
	const locked = session?.kiosk;
	if (locked) {
		const lock = await kioskLock(locked, session.id);
		if (!lock) {
			// Its page is gone (the plugin uninstalled, the kiosk removed): end the session, so the screen a customer
			// holds goes back to the sign-in instead of opening into a staff session.
			await endSession(event.cookies.get(SESSION_COOKIE));
			event.cookies.delete(SESSION_COOKIE, { path: '/' });
			redirect(303, `${ADMIN}/signin`);
		} else {
			// The page of the lock this request is on (a start screen's choice), else its home: a page reads its place from it.
			const place = kioskPlace(lock, event.url, event.request.method);
			event.locals.kiosk = place ?? lock.home;
			event.locals.kioskHome = lock.home;
			if (!place) {
				if (event.request.method === 'GET' || event.request.method === 'HEAD') redirect(303, lock.home);
				return new Response('This screen is locked as a kiosk. A staff member can unlock it at /admin/kiosk.', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
			}
		}
	}
	// Everything under /admin needs a sign-in and what routePermission names (plugin pages check their own); nothing else
	// does: public pages and incoming posts carry their own proof (a token, a provider's signature, an API key).
	const ready = await hasAdmin();
	const verdict = gate({ pathname: event.url.pathname, routeId: event.route.id, method: event.request.method, action: actionOf(event.url.searchParams), ready, staff: event.locals.staff });
	if (verdict === 'missing') error(404, 'Not found');
	if (verdict === 'setup') redirect(303, `${ADMIN}/setup`);
	if (verdict === 'home') redirect(303, event.locals.staff ? ADMIN : `${ADMIN}/signin`);
	if (verdict === 'signin') redirect(303, `${ADMIN}/signin?next=${encodeURIComponent(event.url.pathname + event.url.search)}`);
	if (verdict === 'refuse') {
		if (event.request.method === 'GET' || event.request.method === 'HEAD') error(403, REFUSED);
		if (event.request.headers.get('x-sveltekit-action') === 'true' || event.request.headers.get('accept')?.includes('application/json'))
			return new Response(JSON.stringify({ type: 'error', status: 403, error: { message: REFUSED } }), { status: 403, headers: { 'content-type': 'application/json' } });
		return new Response(REFUSED, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
	}
	// Appearance chosen under Settings (a cookie on this device): light, dark, or the device's own. Density: the
	// counter (scan pages, signing, setup) is comfortable; lists, catalog and settings are compact on
	// a desktop-sized screen (app.css). Written into <html> by the server, so it holds without JavaScript.
	const res = await resolve(event, {
		transformPageChunk: async ({ html }) => {
			const scheme = event.cookies.get('cc_scheme');
			const attrs = `${scheme === 'light' || scheme === 'dark' ? ` data-scheme="${scheme}"` : ''} data-density="${densityFor(path)}"`;
			return html.replace('<html lang="en">', `<html lang="en"${attrs}>`);
		}
	});
	// A public page's form (an invoice's Pay button) is answered with a redirect to the payment provider; browsers
	// hold a redirect after a form post to form-action, so those pages alone may post on to an https address.
	const csp = res.headers.get('content-security-policy');
	if ((path.startsWith('/pub/') || event.route.id === '/[...short=short]') && csp) res.headers.set('content-security-policy', csp.replace("form-action 'self'", "form-action 'self' https:"));
	if (res.status === 429 && event.request.method === 'GET' && !res.headers.has('retry-after')) res.headers.set('Retry-After', '60');
	noteTime(event.request.method, event.route.id, performance.now() - began);
	res.headers.set('X-Content-Type-Options', 'nosniff');
	res.headers.set('Referrer-Policy', 'same-origin');
	res.headers.set('X-Frame-Options', 'DENY');
	res.headers.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
	return res;
};

/** Every request. On a demo server the visitor's own copy is found first, and all of the above happens in it. */
export const handle: Handle = demo ? (input) => demo.door(input, program) : program;
/** What an error page says. Only a demo server has words of its own: a copy may only grow so big. */
export const handleError = demo?.error;
