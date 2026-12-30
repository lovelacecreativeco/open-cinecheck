// The bookings somebody is most likely working on: going out or coming back today or tomorrow, and what just came back.
import type { HookContext } from '../../lib/plugin-api.ts';
import { dayAt, timeOnly, when } from '../kit.ts';

export async function today(ctx: Pick<HookContext, 'db' | 'now' | 'zone'>): Promise<Array<{ id: number; name: string; status: string; why: string }>> {
	const start = dayAt(ctx.now, 0, 0, 0, ctx.zone).toISOString(), end = dayAt(ctx.now, 2, 0, 0, ctx.zone).toISOString(), tomorrow = dayAt(ctx.now, 1, 0, 0, ctx.zone).toISOString();
	const rows = await ctx.db.all<{ id: number; name: string; status: string; pickup_at: string; return_at: string }>(
		`SELECT b.id, p.name, b.status, b.pickup_at, b.return_at FROM bookings b JOIN borrowers p ON p.id = b.borrower_id
		 WHERE (b.status = 'reserved' AND b.pickup_at < ?) OR (b.status = 'out' AND b.return_at < ?)
		   OR (b.status = 'returned' AND EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id AND coalesce(a.in_recorded_at, a.in_at) >= ?))
		 ORDER BY CASE WHEN b.status = 'reserved' THEN b.pickup_at ELSE b.return_at END LIMIT 100`, end, end, start
	);
	const at = (iso: string) => (iso >= start && iso < tomorrow ? timeOnly(iso, ctx.zone) : when(iso, ctx.zone));
	return rows.map((r) => ({
		id: Number(r.id), name: r.name, status: r.status,
		why: r.status === 'returned' ? 'Came back today' : r.status === 'out' ? `Due back ${at(r.return_at)}` : `Goes out ${at(r.pickup_at)}`
	}));
}
