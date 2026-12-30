// Pages that took long, for whoever runs the server: a line in the log, and a count on System status. A page is named by its
// route ("/admin/models/[id]"), never by its address, so the log says nothing about who or what was looked at.
import { perPlace } from '../per-place.ts';

/** What is slow when SLOW_MS says nothing, in milliseconds. */
export const SLOW_MS = 3000;
/** How many of the last slow pages are counted. */
const KEEP = 200;
const seen = perPlace<{ at: number; route: string; ms: number }[]>(() => []);

/** From how long a page counts as slow: SLOW_MS, or 3 seconds. `0` or `off` keeps no count. */
export function slowFrom(raw = process.env.SLOW_MS): number {
	const t = (raw ?? '').trim();
	if (t === 'off' || t === '0') return Infinity;
	return /^\d{1,6}$/.test(t) ? Number(t) : SLOW_MS;
}

/**
 * Notes how long a request took. Only a slow one is kept.
 * @param method GET or POST.
 * @param route The route's own name, with `[id]` for a number. An address no route answers has none and isn't kept.
 * @param ms How long the answer took to start.
 */
export function noteTime(method: string, route: string | null, ms: number, now = Date.now()): boolean {
	if (!route || ms < slowFrom()) return false;
	const name = `${method === 'GET' ? '' : `${method} `}${route.replace(/\/\([^)]*\)/g, '')}`;
	seen.push({ at: now, route: name, ms });
	if (seen.length > KEEP) seen.shift();
	console.warn(`[slow] ${name} took ${(ms / 1000).toFixed(1)} s`);
	return true;
}

/** The slow pages of the last day since this server started: how many, and the slowest. */
export function slowPages(now = Date.now()): { count: number; most: boolean; slowest: { route: string; ms: number } | null } {
	const day = seen.filter((x) => now - x.at < 86400_000);
	return { count: day.length, most: day.length >= KEEP, slowest: day.reduce<{ route: string; ms: number } | null>((a, x) => (!a || x.ms > a.ms ? { route: x.route, ms: x.ms } : a), null) };
}
/** Forgets them, for a test. */
export const forgetSlow = (): void => void (seen.length = 0);
