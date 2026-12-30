import { cut } from '$lib/server/more';
import { requirePerm } from '$lib/server/roles';
import { whoHasWhat } from '$lib/server/custody';

/**
 * Everyone who has something out, what it is and when it is due.
 * @throws error(403) without `reports`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'reports');
	const rows = await whoHasWhat();
	const now = Date.now(), late = (r: (typeof rows)[number]) => !r.dropped_at && new Date(r.return_at).getTime() < now;
	const people = new Map<number, { id: number; name: string; items: Array<(typeof rows)[number] & { overdue: boolean }> }>();
	for (const r of rows) {
		const p = people.get(r.borrower_id) ?? { id: r.borrower_id, name: r.borrower, items: [] };
		p.items.push({ ...r, overdue: late(r) });
		people.set(r.borrower_id, p);
	}
	const { rows: shown, more } = cut(url, [...people.values()]);
	return { people: shown, more, overdue: rows.reduce((n, r) => n + (late(r) ? r.qty : 0), 0), total: rows.reduce((n, r) => n + r.qty, 0) };
};
