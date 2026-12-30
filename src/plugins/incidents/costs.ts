// What damage does to a booking's result: what its repairs cost, and what somebody owes or paid for it here. What went on an
// invoice is that invoice's, so it isn't said again.
import type { BookingSum, HookContext } from '../../lib/plugin-api.ts';
import { idsOf, marks } from '../kit.ts';
import { currencyOf } from './record.ts';

type E = { bookingIds: number[] };
const at = (incident: number) => `/p/incidents/incident?id=${incident}`;

/** The `bookingsBehind` hook: which booking an incident happened on. */
export async function behindIncidents(ctx: Pick<HookContext, 'db'>, records: Array<{ kind: string; id: number }>): Promise<number[]> {
	const ids = idsOf(records, 'incident');
	return ids.length
		? (await ctx.db.all<{ id: number }>(`SELECT DISTINCT booking_id AS id FROM p_incidents_incidents WHERE booking_id IS NOT NULL AND id IN (${marks(ids.length)})`, ...ids)).map((r) => Number(r.id))
		: [];
}

/** The `bookingCosts` hook. */
export async function repairCosts(ctx: HookContext, e: E): Promise<BookingSum[]> {
	if (!e.bookingIds.length) return [];
	const rows = await ctx.db.all<{ id: number; incident_id: number; booking_id: number; status: string; estimate_cents: number | null; actual_cents: number | null }>(
		`SELECT k.id, k.incident_id, k.status, k.estimate_cents, k.actual_cents, t.booking_id FROM p_incidents_tickets k JOIN p_incidents_incidents t ON t.id = k.incident_id
		 WHERE k.status <> 'cancelled' AND t.booking_id IN (${marks(e.bookingIds.length)}) ORDER BY k.id`, ...e.bookingIds
	);
	if (!rows.length) return [];
	const currency = await currencyOf(ctx);
	return rows.map((r) => {
		const it = { bookingId: Number(r.booking_id), href: at(Number(r.incident_id)), currency }, done = r.status === 'done', name = `Repair #${r.id}`;
		if (r.actual_cents !== null) return { ...it, label: name, cents: Number(r.actual_cents), stage: done ? 'final' as const : 'agreed' as const };
		// An estimate stands in until the repair is done; then only what it did cost will do.
		if (r.estimate_cents !== null && !done) return { ...it, label: `${name}, estimated`, cents: Number(r.estimate_cents), stage: 'planned' as const };
		return { ...it, label: `${name}: ${done ? 'nobody wrote down what it cost' : 'nobody said what it will cost'}`, cents: 0, missing: true };
	});
}

/** The `bookingIncome` hook: what is owed for lost or damaged gear and is on no invoice. */
export async function owedIncome(ctx: HookContext, e: E): Promise<BookingSum[]> {
	if (!e.bookingIds.length) return [];
	const rows = await ctx.db.all<{ incident_id: number; booking_id: number; amount_cents: number; settled: string | null; paid: number }>(
		`SELECT o.incident_id, o.amount_cents, o.settled, t.booking_id, coalesce((SELECT sum(cents) FROM p_incidents_owed_moves p WHERE p.owed_id = o.id), 0) AS paid
		 FROM p_incidents_owed o JOIN p_incidents_incidents t ON t.id = o.incident_id WHERE t.booking_id IN (${marks(e.bookingIds.length)}) ORDER BY o.id`, ...e.bookingIds
	);
	const currency = rows.length ? await currencyOf(ctx) : 'USD';
	// Settled some other way than paying (replaced, let go, turned up): only what came in counts.
	return rows.map((r) => ({
		bookingId: Number(r.booking_id), currency, href: at(Number(r.incident_id)), label: r.settled ? 'Paid for lost or damaged gear' : 'Owed for lost or damaged gear',
		cents: Number(r.settled ? r.paid : r.amount_cents), stage: r.settled ? 'final' as const : 'agreed' as const
	})).filter((r) => r.cents > 0);
}
