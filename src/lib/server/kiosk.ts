// Kiosk lock (src/lib/plugin-api.md, "Kiosk pages"). A plugin page marked `kiosk: true` (the lab check-in screen) can be
// locked on the staff device it runs on: from then on that session opens only that page (and posts to it) until a
// staff member types the signed-in account's password at /admin/kiosk. The menu and Sign out are hidden while locked.
// The lock is kept on the session row on the server (sessions.kiosk), so deleting a cookie can't lift it: clearing
// the session cookie signs the browser out instead.
//
// A locked page may name other kiosk pages its lock also opens (`kioskPaths`: a start screen and the choices it leads
// to, the Kiosks plugin). Each must itself be a kiosk page of an installed plugin; nothing else becomes reachable.
import { sql } from 'kysely';
import { ADMIN, inner } from '../addresses.ts';
import { get } from './db.ts';
import { enabledPlugins, pluginDb } from './plugins.ts';
import { coreFor } from './plugin-core.ts';
import { line, verifyPassword } from './auth.ts';
import { perPlace } from '../per-place.ts';

/**
 * The address to lock to, if it is a kiosk page of an installed plugin: `/admin/p/<id>/<page>` plus its query. A lock
 * or a plugin that names it without /admin (`/p/<id>/<page>`, how locks were kept before 0.26) means the same page.
 * @param raw The address asked for.
 * @returns The address with `/admin` in front, or null when it is anything else.
 */
export async function kioskTarget(raw: string | null | undefined): Promise<string | null> {
	const path = raw && raw.length <= 300 ? (inner(raw) ?? raw) : '';
	if (!path.startsWith('/p/')) return null;
	let u: URL;
	try {
		u = new URL(path, 'http://x');
	} catch {
		return null;
	}
	const m = /^\/p\/([a-z][a-z0-9-]{0,39})\/([a-z0-9-]{1,40})$/.exec(u.pathname);
	if (!m) return null;
	const on = (await enabledPlugins()).find((p) => p.plugin.id === m[1]);
	if (!on?.plugin.pages?.[m[2]]?.kiosk) return null;
	const q = new URLSearchParams(u.search);
	for (const k of [...q.keys()]) if (k.startsWith('/')) q.delete(k);
	const s = q.toString();
	return ADMIN + u.pathname + (s ? `?${s}` : '');
}

/** A lock: the page it was locked to (`home`) and the other kiosk pages that page's `kioskPaths` opens too. */
export interface KioskLock { home: string; also: string[] }

/**
 * The lock a session holds, its other pages checked, or null when its page is gone (the plugin was uninstalled).
 * @param raw What the session has stored.
 * @returns The page it is locked to and the others it may open.
 */
export async function kioskLock(raw: string | null | undefined, staffId: number): Promise<KioskLock | null> {
	const home = await kioskTarget(raw);
	if (!home) return null;
	const u = new URL(inner(home)!, 'http://x'); // as the plugin writes it
	const [, id, sub] = /^\/p\/([^/]+)\/([^/]+)$/.exec(u.pathname)!;
	const on = (await enabledPlugins()).find((p) => p.plugin.id === id)!;
	const page = on.plugin.pages![sub];
	if (typeof page.kioskPaths !== 'function') return { home, also: [] };
	let listed: unknown = [];
	try {
		listed = await page.kioskPaths({ db: pluginDb(), url: u, settings: on.settings, core: coreFor(staffId), now: new Date() });
	} catch (e) {
		console.error(`[plugin ${id}] kioskPaths failed: ${(e as Error).message}`);
	}
	const also: string[] = [];
	for (const raw of (Array.isArray(listed) ? listed : []).slice(0, 20)) {
		const t = typeof raw === 'string' ? await kioskTarget(raw) : null;
		if (t && t !== home && !also.includes(t)) also.push(t);
	}
	return { home, also };
}

/** May a locked browser make this request? Its own page (any post to it), the unlock page and the app's files. */
export function kioskAllows(locked: string, url: URL, method: string): boolean {
	const lockedUrl = new URL(locked, 'http://x');
	if (url.pathname === `${ADMIN}/kiosk` || url.pathname.startsWith('/_app/') || ((method === 'GET' || method === 'HEAD') && url.pathname.startsWith('/pictures/'))) return true;
	if (['/theme.css', '/logo', '/favicon.svg', '/healthz', '/manifest.webmanifest', '/app-icon', '/admin/signin/ask'].includes(url.pathname)) return true;
	if (url.pathname !== lockedUrl.pathname) return false;
	if (method !== 'GET' && method !== 'HEAD') return true; // its own forms post to its own address
	// A GET must keep the lock's own query (the same lab), whatever else it carries (an answer, a form's place).
	for (const [k, v] of lockedUrl.searchParams) if (url.searchParams.get(k) !== v) return false;
	return true;
}

/** Which of a lock's pages this request is on (its place: a lab check-in reads its lab from it), or null when the lock
 *  refuses it. The home page wins when several match. */
export function kioskPlace(lock: KioskLock, url: URL, method: string): string | null {
	for (const t of [lock.home, ...lock.also]) if (kioskAllows(t, url, method)) return t;
	return null;
}

/** Is this the signed-in account's password? */
export async function staffPasswordOk(staffId: number, pw: string): Promise<boolean> {
	if (!pw) return false;
	const row = await get<{ password_hash: string }>(sql`SELECT password_hash FROM staff WHERE id = ${staffId}`);
	return !!row && verifyPassword(pw, row.password_hash);
}

/** Unlock tries per locked session, counted as each starts (a right password clears them). */
export const unlockTries = perPlace(() => new Map<string, { n: number; at: number }>());
/** Take a try: how long it waits for its answer. The first three don't; each one after waits twice as long, at most
 *  10 s, and after the one before it, so tries sent side by side wait in line. Null when the line is over 10 s: refuse. */
export function unlockWaitMs(key: string, now = Date.now()): number | null {
	const m = unlockTries.get(key);
	const n = m && now - m.at <= 15 * 60_000 ? m.n + 1 : 1;
	unlockTries.set(key, { n, at: now });
	if (unlockTries.size > 5000) unlockTries.delete(unlockTries.keys().next().value!);
	return n <= 3 ? 0 : line(`kiosk|${key}`, Math.min(10_000, 500 * 2 ** Math.min(n - 4, 10)), now);
}
