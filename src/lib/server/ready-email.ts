// The email that says a booking's gear is ready to pick up (automatic, off until chosen: src/lib/server/booking-emails.ts
// has its words). In a file of its own because it asks the custody rules, which the emails' own list never loads.
import { sql } from 'kysely';
import { autoEmail } from './auto-emails.ts';
import { bookingValues, NEWS, SETTLE } from './booking-emails.ts';
import { readyOn } from './custody.ts';
import { all, type Store } from './db.ts';

/**
 * Tells borrowers their gear is ready, once a booking has had everything set aside for a few minutes: a piece taken off
 * the shelf by mistake and put back makes no email. Once a booking. Run every minute.
 * @returns How many were told.
 */
export async function tellReady(now = new Date(), s?: Store): Promise<number> {
	const since = new Date(now.getTime() - NEWS).toISOString(), still = new Date(now.getTime() - SETTLE).toISOString();
	const rows = await all<{ booking: number }>(
		sql`SELECT DISTINCT a.entity_id AS booking FROM audit_log a JOIN bookings b ON b.id = a.entity_id WHERE a.id > (SELECT coalesce(max(id), 0) - 20000 FROM audit_log) AND a.at > ${since} AND a.at <= ${still}
		    AND a.entity = 'booking' AND a.action = 'booking_ready' AND b.status = 'reserved' AND b.return_at > ${now.toISOString()}`, s
	);
	const state = await readyOn(rows.map((r) => Number(r.booking)), s);
	let told = 0;
	for (const [booking, r] of state) {
		if (r.ready < r.toGo) continue;
		const b = await bookingValues(booking, s);
		if (b && (await autoEmail('core.booking_ready', { to: b.email, once: String(booking), bookingId: booking, kind: 'booking_ready', values: b.values }, null, s)).did === 'queued') told++;
	}
	return told;
}
