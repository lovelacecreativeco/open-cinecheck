// Reserved bookings that can't be filled any more: a lamp went to maintenance, something is late coming back, a piece is
// lost. Booking checks once, when it is made; this looks again every few minutes and says so while there is still time to
// do something about it (opencinecheck.com/docs/developers/lessons). A row in `booking_shortages` for each line that is short.
import { sql } from 'kysely';
import type { Shortage } from '../plugin-api.ts';
import { availableFor, type Target } from './custody.ts';
import { all, audit, get, immediate, run, type Store } from './db.ts';
import { job } from './jobs.ts';
import { whatElse } from './what-else.ts';

/** How often it looks, and how near a pickup is when it presses. */
export const LOOK_EVERY = 10 * 60_000, SOON = 24 * 3_600_000;

type Line = {
	line: number; booking: number; borrower_id: number; borrower: string; pickup_at: string; return_at: string; qty: number;
	model_id: number | null; option_id: number | null; kit_model_id: number | null; what: string; kit_wait: number;
};
const targetOf = (l: Line): Target => (l.model_id ? { modelId: Number(l.model_id), optionId: l.option_id === null ? null : Number(l.option_id) } : { kitModelId: Number(l.kit_model_id) });

/**
 * The lines of reserved bookings that can't be filled with what there is, looked at now.
 * @param now Bookings whose return time has passed are left out: Home names those as not collected.
 * @param bookingId Only this booking.
 * @returns By pickup, each with who it is for and how much is free.
 */
export async function shortagesNow(now: Date, bookingId: number | null, s?: Store): Promise<Shortage[]> {
	// A kit with a piece in maintenance counts as in service and can't go out: as many kits of its kind fewer.
	const lines = await all<Line>(
		sql`SELECT l.id AS line, b.id AS booking, b.borrower_id, br.name AS borrower, b.pickup_at, b.return_at, l.qty, l.model_id, l.option_id, l.kit_model_id,
		           coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name) AS what,
		           CASE WHEN l.kit_model_id IS NULL THEN 0 ELSE (SELECT count(DISTINCT k.id) FROM kits k JOIN items i ON i.kit_id = k.id AND i.status = 'maintenance'
		             WHERE k.kit_model_id = l.kit_model_id AND k.status = 'in_service') END AS kit_wait
		    FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN borrowers br ON br.id = b.borrower_id
		    LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id
		    WHERE l.qty > 0 AND b.status = 'reserved' AND b.return_at > ${now.toISOString()} AND ${bookingId === null ? sql`1 = 1` : sql`b.id = ${bookingId}`}
		    ORDER BY b.pickup_at, b.id, l.id`,
		s
	);
	const out: Shortage[] = [];
	for (const l of lines) {
		const free = Math.max(0, (await availableFor(targetOf(l), new Date(l.pickup_at), new Date(l.return_at), { excludeBookingId: Number(l.booking), now, gap: 0 }, s)) - Number(l.kit_wait));
		if (free < Number(l.qty)) out.push({
			lineId: Number(l.line), bookingId: Number(l.booking), borrowerId: Number(l.borrower_id), borrower: l.borrower, what: l.what, needs: Number(l.qty), free,
			modelId: l.model_id === null ? null : Number(l.model_id), optionId: l.option_id === null ? null : Number(l.option_id),
			kitModelId: l.kit_model_id === null ? null : Number(l.kit_model_id), pickupAt: l.pickup_at, returnAt: l.return_at,
			soon: new Date(l.pickup_at).getTime() - now.getTime() < SOON
		});
	}
	return out;
}

/**
 * Writes down which bookings are short now. One that became short, one that has enough again and one whose pickup is
 * within a day each go on the activity record once, so a workflow can start.
 * @returns How many lines are short.
 */
export async function noteShortages(now = new Date(), s?: Store): Promise<number> {
	const short = await shortagesNow(now, null, s);
	await immediate(async () => {
		const had = new Map((await all<{
			id: number; line_id: number; booking_id: number; needs: number; free: number; soon: number
		}>(sql`SELECT * FROM booking_shortages`, s)).map((r) => [Number(r.line_id), r]));
		for (const x of short) {
			const was = had.get(x.lineId), about = { needs: x.needs, free: x.free, what: x.what };
			had.delete(x.lineId);
			if (!was) {
				// Taken off the booking since it was read a moment ago: nothing to write about.
				if (!(await get(sql`SELECT 1 AS x FROM booking_lines WHERE id = ${x.lineId}`, s))) continue;
				await run(
					sql`INSERT INTO booking_shortages (booking_id, line_id, needs, free, since, soon) VALUES (${x.bookingId}, ${x.lineId}, ${x.needs}, ${x.free}, ${now.toISOString()}, ${x.soon ? 1 : 0})`,
					s
				);
				await audit('booking_short', 'booking', x.bookingId, about, null, s);
			} else if (Number(was.needs) !== x.needs || Number(was.free) !== x.free || (x.soon && !Number(was.soon)))
				await run(sql`UPDATE booking_shortages SET needs = ${x.needs}, free = ${x.free}, soon = ${x.soon || Number(was.soon) ? 1 : 0} WHERE id = ${was.id}`, s);
			if (x.soon && !Number(was?.soon ?? 0)) await audit('booking_short_soon', 'booking', x.bookingId, about, null, s);
		}
		for (const gone of had.values()) {
			await run(sql`DELETE FROM booking_shortages WHERE id = ${gone.id}`, s);
			// Handed over or cancelled is told by its own line; this one is for a booking that still waits.
			if (await get(sql`SELECT 1 AS x FROM bookings WHERE id = ${gone.booking_id} AND status = 'reserved' AND return_at > ${now.toISOString()}`, s))
				await audit('booking_short_over', 'booking', Number(gone.booking_id), {}, null, s);
		}
	}, s);
	return short.length;
}

/** Looks again when it is time to, from the minute timer. */
export async function lookForShortages(now = new Date(), s?: Store): Promise<void> {
	const last = await get<{ ok_at: string | null; failed_at: string | null }>(sql`SELECT ok_at, failed_at FROM job_runs WHERE job = 'shortages'`, s);
	const at = [last?.ok_at, last?.failed_at].filter((x): x is string => !!x).sort().at(-1);
	if (at && now.getTime() - new Date(at).getTime() < LOOK_EVERY) return;
	await job('shortages', () => noteShortages(now, s), now, s);
}

/** What is short on one booking, and what would work instead: gear like it that is free, and when there is enough. */
export type BookingShort = { short: Shortage[]; instead: Array<{ what: string; like: Array<{ name: string; free: number }>; next: string | null }>; links: Array<{ label: string; href: string }> };
/**
 * What a booking is short of and the ways out of it.
 * @param may What the person asking may do: plugins offer their own ways (a subrental) by it.
 * @returns Null when nothing is short.
 */
export async function waysOut(bookingId: number, may: (permission: string) => boolean, now = new Date(), s?: Store): Promise<BookingShort | null> {
	const short = await shortagesNow(now, bookingId, s);
	if (!short.length) return null;
	const target = (x: Shortage): Target => (x.modelId ? { modelId: x.modelId, optionId: x.optionId } : { kitModelId: x.kitModelId! });
	const key = (x: Shortage) => (x.modelId ? (x.optionId ? `o_${x.optionId}` : `m_${x.modelId}`) : `k_${x.kitModelId}`);
	const w = await whatElse({
		borrowerId: short[0].borrowerId, from: new Date(short[0].pickupAt), to: new Date(short[0].returnAt), lines: short.map((x) => ({ target: target(x), qty: x.needs })),
		asked: Object.fromEntries(short.map((x) => [key(x), x.needs])), may, short: short.map((x) => ({ target: target(x), free: x.free })), bookingId
	}, s, now);
	return { short, instead: w.instead.map((i) => ({ what: i.name, like: i.like.map(({ name, free }) => ({ name, free })), next: i.next?.words ?? null })), links: w.links };
}
