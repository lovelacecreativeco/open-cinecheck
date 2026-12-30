// Emails to the borrower when staff change, cancel or pass on a booking (automatic emails, off until chosen). A minute
// job reads what the audit log says was done, whoever did it and wherever (a page, the API, a plugin), and waits until
// a booking has been left alone for a few minutes: three changes in a row make one email that says how it is now, and a
// booking cancelled by mistake and put back makes none.
import { sql } from 'kysely';
import { autoEmail } from './auto-emails.ts';
import { all, get, type Store } from './db.ts';
import { isNoEnd, NO_END_MAIL } from '../no-end.ts';
import { readSettings } from './settings.ts';


const MIN = 60_000;
/** How long a booking is left alone before its borrower is told, and how far back a change is still news. */
export const SETTLE = 5 * MIN, NEWS = 3 * 60 * MIN;

const TIMES = ['booking_return_changed', 'booking_pickup_changed', 'booking_reopened'] as const, GEAR = 'booking_line_set', GONE = 'booking_cancelled', PASSED = 'booking_transferred';

/**
 * A booking's borrower and what an email about it says; `items` is asked only when it is needed.
 * @param bookingId Which one.
 * @returns Null when it is gone or nobody can be written to about it.
 */
export async function bookingValues(bookingId: number, s?: Store) {
	const b = await get<{ status: string; email: string; name: string; pickup_at: string; return_at: string }>(
		sql`SELECT b.status, w.email, w.name, b.pickup_at, b.return_at FROM bookings b JOIN borrowers w ON w.id = b.borrower_id WHERE b.id = ${bookingId}`,
		s
	);
	if (!b) return null;
	const { timeZone } = await readSettings(s);
	const when = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone });
	return {
		status: b.status, email: b.email,
		values: async (): Promise<Record<string, string>> => {
			const lines = await all<{ name: string; qty: number }>(
				sql`SELECT coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name) AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id WHERE l.booking_id = ${bookingId} AND l.qty > 0 ORDER BY l.id`,
				s
			);
			return {
				borrower: b.name, booking: String(bookingId), pickup: when(b.pickup_at),
				return: isNoEnd(b.return_at) ? NO_END_MAIL : when(b.return_at), items: lines.map((l) => `- ${l.qty} × ${l.name}`).join('\n')
			};
		}
	};
}

/**
 * Tells borrowers about bookings that changed and have been left alone since. Run every minute.
 * @returns How many were told.
 */
export async function tellChanges(now = new Date(), s?: Store): Promise<number> {
	const since = new Date(now.getTime() - NEWS).toISOString(), still = new Date(now.getTime() - SETTLE).toISOString();
	// Only the end of the log is read: a busy counter writes far fewer lines than this in three hours.
	const rows = await all<{ id: number; at: string; action: string; booking: number; data: string }>(
		sql`SELECT id, at, action, entity_id AS booking, data FROM audit_log WHERE id > (SELECT coalesce(max(id), 0) - 20000 FROM audit_log) AND at > ${since} AND entity = 'booking' AND action IN (${sql.join([...TIMES, GEAR, GONE, PASSED])}) ORDER BY id`, s
	);
	const by = new Map<number, typeof rows>();
	for (const r of rows) by.set(r.booking, [...(by.get(r.booking) ?? []), r]);
	let told = 0;
	for (const [booking, did] of by) {
		const last = did[did.length - 1];
		if (last.at > still) continue;
		const b = await bookingValues(booking, s);
		if (!b) continue;
		const has = (...a: string[]) => did.some((r) => a.includes(r.action));
		const went = !!(await get(sql`SELECT 1 AS x FROM assignments WHERE booking_id = ${booking} UNION SELECT 1 AS x FROM bulk_moves WHERE booking_id = ${booking}`, s));
		// Put back before anybody was told it was cancelled: nothing happened, as far as they know.
		const gone = did.filter((r) => r.action === GONE),
			back = has('booking_reopened')
				&& (!gone.length
					|| !!(await get(
						sql`SELECT 1 AS x FROM auto_email_runs WHERE id = 'core.booking_cancelled' AND queued_at IS NOT NULL AND once_key IN (${sql.join(gone.map((r) => `${booking}/${r.id}`))})`,
						s
					)));
		const which = b.status === 'cancelled'
			// Whoever cancelled it tells them in their own words (`told`): a shop that declines an order, say.
			? (gone.length && !gone[gone.length - 1].data.includes('"told"') ? 'booking_cancelled' : null)
			: b.status !== 'reserved' && b.status !== 'out' ? null
				: has(PASSED) ? 'booking_passed_on'
					// Gear added at the counter while it is handed over is seen by whoever takes it: no email for each scan.
					: back || has('booking_return_changed') || (!went && has('booking_pickup_changed', GEAR)) ? 'booking_changed' : null;
		if (!which) continue;
		const r = await autoEmail(`core.${which}`, { to: b.email, once: `${booking}/${last.id}`, bookingId: booking, kind: which, values: b.values }, null, s);
		if (r.did === 'queued') told++;
	}
	return told;
}
