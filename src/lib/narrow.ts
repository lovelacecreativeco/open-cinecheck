// What a long list can be narrowed to and sorted by, in its address: a plain form and plain links, so it works without
// JavaScript, and an address can be kept or sent to somebody.

/** The part of an address a list reads: a `URL`, or the page's own (`page.url`), which can only be read. */
export type Address = Pick<URL, 'pathname' | 'search'>;

/** One filter: its name in the address, what it is called, what is chosen now ('' for any) and what can be. */
export interface NarrowChoice {
	name: string; label: string; value: string; options: Array<{ value: string; label: string }>;
	/** A day to pick instead of a list, as YYYY-MM-DD. */
	date?: true;
	/** The first choice's words, when they aren't "Any". */
	none?: string;
}

/** What is chosen, in words: the choice's own, or the day ("Dec 3, 2026"). */
export const chosenWords = (c: NarrowChoice): string =>
	c.date && c.value ? new Date(`${c.value}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : (c.options.find((o) => o.value === c.value)?.label ?? '');
/** A day as an address may hold it, or ''. */
export const dayIn = (v: string | null): string => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().startsWith(v) ? v : '');

/** The address without what a form left in it, and without how many rows are shown: what the list itself is. */
export function listOf(url: Address): URLSearchParams {
	const p = new URLSearchParams(url.search);
	for (const k of [...p.keys()]) if (k.startsWith('/') || k === 'more' || !p.get(k)) p.delete(k);
	return p;
}

/**
 * Where a column's heading leads: sorted by it, then the other way round, then as it was.
 * @param key The column's name in `sort`.
 * @param name What the address calls this list's order, where a page has more than one list.
 */
export function sortHref(url: Address, key: string, name = 'sort'): string {
	const p = listOf(url), now = p.get(name);
	if (now === `-${key}`) p.delete(name);
	else p.set(name, now === key ? `-${key}` : key);
	return p.size ? `?${p}` : url.pathname;
}

/** How a column is sorted now, for its heading (`aria-sort`). */
export const sortedAs = (sort: string, key: string): 'ascending' | 'descending' | undefined => (sort === key ? 'ascending' : sort === `-${key}` ? 'descending' : undefined);
