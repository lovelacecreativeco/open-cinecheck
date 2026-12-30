import { moreOf } from '$lib/server/more';
import { sql, type RawBuilder } from 'kysely';
import { all, get } from '$lib/server/db';
import { FIND_MAX, findBooking } from '$lib/find-booking';

const VIEWS = ['live', 'reserved', 'out', 'overdue', 'short', 'returned', 'cancelled', 'all'] as const;

/**
 * The bookings in one view (`?show=live`, `reserved`, `out`, `overdue`, `short`, `returned`, `cancelled` or `all`), the first 25
 * or `?more`, and how many each view has. `?q=` finds them by person, number or gear, in every view unless one is chosen.
 */
export const load = async ({ url }) => {
	const v = url.searchParams.get('show'), q = (url.searchParams.get('q') ?? '').trim().slice(0, FIND_MAX), now = new Date().toISOString();
	const show = (VIEWS as readonly string[]).includes(v ?? '') ? (v as (typeof VIEWS)[number]) : q ? 'all' : 'live';
	const f = findBooking(q);
	const found: RawBuilder<unknown> = f ? sql(f.sql.split('?') as unknown as TemplateStringsArray, ...f.params) : sql`1 = 1`;
	const late = sql`b.status = 'out' AND b.dropped_at IS NULL AND b.return_at < ${now}`;
	const lacks = sql`b.status = 'reserved' AND b.return_at >= ${now} AND EXISTS (SELECT 1 FROM booking_shortages x WHERE x.booking_id = b.id)`;
	const inView = show === 'live' ? sql`b.status IN ('reserved', 'out')` : show === 'all' ? sql`1 = 1` : show === 'overdue' ? late : show === 'short' ? lacks : sql`b.status = ${show}`;
	const cond = sql`${inView} AND ${found}`;
	const more = moreOf(url, Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE ${cond}`))!.n));
	const bookings = await all<{ id: number; borrower: string; borrower_id: number; pickup_at: string; return_at: string; status: string; out: number; units: number; overdue: number }>(
		sql`SELECT b.id, br.name AS borrower, br.id AS borrower_id, b.pickup_at, b.return_at, b.status,
		      -- Counted in the units the lines are booked in: a kit is one, however many pieces it holds.
		      (SELECT count(DISTINCT CASE WHEN a.kit_id IS NULL THEN 'i' || a.item_id ELSE 'k' || a.kit_id END) FROM assignments a WHERE a.booking_id = b.id AND a.in_at IS NULL) + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.booking_id = b.id) AS out,
		      (SELECT coalesce(sum(qty), 0) FROM booking_lines l WHERE l.booking_id = b.id) AS units,
		      (${late}) AS overdue
		    FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE ${cond}
		    ORDER BY ${show === 'overdue' ? sql`b.return_at,` : sql``} CASE WHEN b.status IN ('reserved','out') THEN b.pickup_at END, b.pickup_at DESC, b.id LIMIT ${more.shown}`
	);
	// How many in each view, for the chips (saved-view tabs show their counts).
	const c = (await all<{ status: string; n: number; late: number; short: number }>(
		sql`SELECT b.status, count(*) AS n, sum(CASE WHEN ${late} THEN 1 ELSE 0 END) AS late, sum(CASE WHEN ${lacks} THEN 1 ELSE 0 END) AS short FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE ${found} GROUP BY b.status`
	)).map((r) => ({ status: r.status, n: Number(r.n), late: Number(r.late), short: Number(r.short) }));
	const by = (st: string) => c.find((r) => r.status === st)?.n ?? 0;
	const counts = {
		live: by('reserved') + by('out'), reserved: by('reserved'), out: by('out'), overdue: c.reduce((a, r) => a + r.late, 0),
		short: c.reduce((a, r) => a + r.short, 0), returned: by('returned'), cancelled: by('cancelled'), all: c.reduce((a, r) => a + r.n, 0)
	};
	return { bookings, more, show, counts, q };
};
