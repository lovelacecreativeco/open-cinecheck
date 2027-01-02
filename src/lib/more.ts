// Long lists load in chunks (DESIGN.md, Lists): the first rows, then "Show 25 more". How many at a time is each
// person's choice, kept on their device (src/lib/server/more.ts). The rows wanted are in the
// address (`?more=75`), so it is a plain link: it works without JavaScript, and Back or a reload brings the same rows.
// The server sends only the rows shown.

import type { Address } from './narrow.ts';

/** Rows at a time, to choose from, and what everyone starts with. */
export const SIZES = [10, 25, 50, 100] as const;
/** How many rows a long list starts with. */
export const SIZE = 25;
/** The size asked for, or the usual one when it isn't one of the choices. */
export const sizeOf = (v: string | null | undefined): number => SIZES.find((s) => String(s) === v) ?? SIZE;
/** A total up to this also gets "Show all". */
export const ALL_UP_TO = 500;
/** The most rows one page ever draws; past it, a search finds the rest. */
export const MOST = 5000;
/** A list this close to its end shows the end: "Show 2 more" is not worth a press. */
const NEARLY = 5;

/** A long list's state: how much of it is shown and what a press adds. */
export interface More {
	/** The address parameter that holds how many are shown (`more`, or `more-waiting` for one of several lists). */
	key: string;
	first: number;
	/** How many a press adds. */
	step: number;
	shown: number;
	total: number;
	/** This list also offers how many at a time: the page's main one, so the choice stands once on a page. */
	pick?: boolean;
	/** Someone pressed for more, so the end of the list says it is the end. */
	asked?: boolean;
}

const fit = (n: number, total: number) => (total - n <= NEARLY && total <= MOST ? total : Math.min(n, total, MOST));

/** How much of a list to draw, from the address. A made-up number shows the first rows. */
export function moreOf(url: URL, total: number, key = 'more', first?: number, step: number = SIZE): More {
	const start = first ?? step;
	const raw = url.searchParams.get(key) ?? '';
	const asked = /^\d{1,6}$/.test(raw) ? Number(raw) : start;
	return { key, first: start, step, shown: fit(Math.max(start, asked), total), total, ...(raw ? { asked: true } : {}), ...(key === 'more' && first === undefined ? { pick: true } : {}) };
}

/** The first rows of a list already in memory, and how much of it that is. */
export function cut<T>(url: URL, rows: T[], key = 'more', first?: number, step: number = SIZE): { rows: T[]; more: More } {
	const more = moreOf(url, rows.length, key, first, step);
	return { rows: rows.slice(0, more.shown), more };
}

/** How many are shown after the next press. */
export const nextShown = (m: More) => fit(m.shown + m.step, m.total);

/** The id of row `i` where a press can have added it as the first new one, so the press can land there. */
export function moreId(i: number, m: More | undefined): string | undefined {
	return m && i >= m.first && (i - m.first) % m.step === 0 ? `${m.key}-${i}` : undefined;
}

/** Where a form on a page with a question in its address (dates, a search) posts to: the action, with the question kept,
 *  so what comes back is the same page. `now`: what holds whatever the address says. */
export function actHere(url: Address, now: Record<string, string | undefined> = {}, action = 'act'): string {
	const q = new URLSearchParams(url.search);
	for (const k of [...q.keys()]) if (k.startsWith('/') || k === 'added') q.delete(k);
	for (const [k, v] of Object.entries(now)) if (v) q.set(k, v);
	return `?/${action}${q.size ? `&${q}` : ''}`;
}

/** The address with this many shown, landing on the first new row. */
export function moreHref(url: Address, m: More, shown: number): string {
	const q = new URLSearchParams(url.search);
	// A form's answer leaves its action in the address (`?/bulk`): that is not part of the list.
	for (const k of [...q.keys()]) if (k.startsWith('/')) q.delete(k);
	q.set(m.key, String(shown));
	return `?${q}#${m.key}-${m.shown}`;
}
