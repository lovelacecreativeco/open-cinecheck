import { moreOf } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { outList } from '$lib/server/booking-lists';
import { columnsOf } from '$lib/server/list-file';
import type { More } from '$lib/more';

/**
 * Everything that is out, one row for each thing: who has it and when it is due. `?show=` is all, overdue, today, dropped or
 * open; `q`, `group`, `category` and a plugin's own columns narrow it; `by` puts it in groups; `sort` is a column's name.
 * @throws error(403) without `reports`.
 */
export const load = async ({ locals, url, cookies }) => {
	requirePerm(locals, 'reports');
	let more!: More;
	const list = await outList(url.searchParams, locals.staff!, columnsOf(cookies, 'out'), (n) => (more = moreOf(url, n)).shown);
	return { list, more };
};
