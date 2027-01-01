import { bookingList, LIST_MOST } from '$lib/server/booking-lists';
import { columnsOf, listFile } from '$lib/server/list-file';
import { requirePerm } from '$lib/server/roles';

/**
 * The Bookings list as it is on screen, as a CSV file: the same address without its page, and this device's columns.
 * @throws error(403) without `reports`.
 */
export const GET = async ({ url, locals, cookies }) => {
	requirePerm(locals, 'reports');
	return listFile(await bookingList(url.searchParams, locals.staff!, columnsOf(cookies, 'bookings'), (n) => Math.min(n, LIST_MOST)), 'bookings');
};
