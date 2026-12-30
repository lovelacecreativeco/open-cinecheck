// How many rows at a time this person chose (a cookie on their device, set by /rows), for every long list.
import { getRequestEvent } from '$app/server';
import { cut as cutTo, moreOf as moreTo, SIZE, sizeOf } from '../more.ts';

/** The cookie with how many rows this device wants. */
export const ROWS_COOKIE = 'rows';
const chosen = () => {
	try {
		return sizeOf(getRequestEvent().cookies.get(ROWS_COOKIE));
	} catch {
		return SIZE; // not in a request (a loader called by a test)
	}
};

/**
 * How much of a list with `total` rows is shown, from the page's address.
 * @param key The list's own name in the address, when a page has several.
 */
export const moreOf = (url: URL, total: number, key = 'more', first?: number) => moreTo(url, total, key, first, chosen());
/** Cuts rows that are all read already to what is shown. */
export const cut = <T>(url: URL, rows: T[], key = 'more', first?: number) => cutTo(url, rows, key, first, chosen());
export { chosen as rowsAtATime };
