// What a long list can be narrowed to and sorted by, in its address: a plain form and plain links, so it works without
// JavaScript, and an address can be kept or sent to somebody.

/** One filter: its name in the address, what it is called, what is chosen now ('' for any) and what can be. */
export interface NarrowChoice { name: string; label: string; value: string; options: Array<{ value: string; label: string }> }

/** The address without what a form left in it, and without how many rows are shown: what the list itself is. */
export function listOf(url: URL): URLSearchParams {
	const p = new URLSearchParams(url.search);
	for (const k of [...p.keys()]) if (k.startsWith('/') || k === 'more' || !p.get(k)) p.delete(k);
	return p;
}

/**
 * Where a column's heading leads: sorted by it, then the other way round, then as it was.
 * @param key The column's name in `sort`.
 */
export function sortHref(url: URL, key: string): string {
	const p = listOf(url), now = p.get('sort');
	if (now === `-${key}`) p.delete('sort');
	else p.set('sort', now === key ? `-${key}` : key);
	return p.size ? `?${p}` : url.pathname;
}

/** How a column is sorted now, for its heading (`aria-sort`). */
export const sortedAs = (sort: string, key: string): 'ascending' | 'descending' | undefined => (sort === key ? 'ascending' : sort === `-${key}` ? 'descending' : undefined);
