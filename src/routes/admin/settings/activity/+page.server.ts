import { sql } from 'kysely';
import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { all } from '$lib/server/db';
import { activity } from '$lib/server/activity';
import { KINDS } from '$lib/activity';

const num = (v: string | null) => (v && /^\d{1,12}$/.test(v) ? Number(v) : null);

/**
 * The audit log, newest first, narrowed by `?kind`, `?who` and `?booking`, and continued with `?before`.
 * @throws error(403) without `settings`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings');
	const q = url.searchParams;
	const ask = { kind: q.get('kind') ?? '', staff: num(q.get('who')), booking: num(q.get('booking')), before: num(q.get('before')) };
	const seesPeople = can(locals.staff, 'borrowers');
	const page = await activity({ ...ask, people: seesPeople, may: (p) => can(locals.staff, p) });
	const keep = new URLSearchParams();
	if (page.kind) keep.set('kind', page.kind);
	if (ask.staff) keep.set('who', String(ask.staff));
	if (ask.booking) keep.set('booking', String(ask.booking));
	const on = keep.toString();
	if (page.more) keep.set('before', String(page.more));
	return {
		...page,
		rows: page.rows.map((r) => (r.entity === 'borrower' && !seesPeople ? { ...r, href: null } : r)),
		older: page.more ? `?${keep}` : null,
		newest: ask.before ? `?${on}` : null,
		ask: { who: ask.staff, booking: ask.booking },
		kinds: KINDS.map((k) => ({ key: k.key as string, label: k.label as string })),
		// People removed from the counter stay in the list: what they did keeps their name.
		staffList: await all<{ id: number; name: string }>(sql`SELECT id, name FROM staff ORDER BY lower(name)`)
	};
};
