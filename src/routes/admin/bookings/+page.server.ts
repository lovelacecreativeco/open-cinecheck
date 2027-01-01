import { moreOf } from '$lib/server/more';
import { can } from '$lib/permissions';
import { bookingList } from '$lib/server/booking-lists';
import { columnsOf } from '$lib/server/list-file';
import type { More } from '$lib/more';

/**
 * The bookings in one view (`?show=live`, `reserved`, `out`, `overdue`, `short`, `returned`, `cancelled` or `all`), the first 25
 * or `?more`, and how many each view has. `?q=` finds them by person, number or gear, in every view unless one is chosen;
 * `group`, `category`, `pickup_from`, `pickup_to`, `return_from`, `return_to` and a plugin's own columns narrow them, and `sort` is
 * a column's name (`-due` for the other way round).
 */
export const load = async ({ url, locals, cookies }) => {
	let more!: More;
	const list = await bookingList(url.searchParams, locals.staff!, columnsOf(cookies, 'bookings'), (n) => (more = moreOf(url, n)).shown);
	return { list, more, file: can(locals.staff, 'reports') };
};
