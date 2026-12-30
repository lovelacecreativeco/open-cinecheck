// Gear that came back damaged or never came back, said at the counter in one step (/checkin/problem): the piece comes
// off the booking if it is still on it, leaves service so nobody is handed it, and its notes say what happened.
import { sql } from 'kysely';
import { get, immediate, run, type Store } from './db.ts';
import { markBackByHand } from './custody.ts';
import { setServiceStatus } from './service-status.ts';
import { NOTE_MAX } from '../sheets.ts';
import type { ShortBooking } from '../plugin-api.ts';

/** Came back damaged, or didn't come back. */
export type ProblemKind = 'damaged' | 'missing';
/** The piece, where it is and who has it. */
export interface ProblemUnit {
	id: number; code: string; model: string; status: string; notes: string; kit_id: number | null; kit: string | null;
	assignment: number | null; out_on: number | null; borrower: string | null
}

/** Reads that, or undefined for an item that is gone. */
export async function problemUnit(itemId: number, s?: Store): Promise<ProblemUnit | undefined> {
	return get<ProblemUnit>(
		sql`SELECT i.id, i.code, m.name AS model, i.status, i.notes, i.kit_id, k.name AS kit, a.id AS assignment, a.booking_id AS out_on, br.name AS borrower
		    FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id
		    LEFT JOIN assignments a ON a.item_id = i.id AND a.in_at IS NULL LEFT JOIN bookings b ON b.id = a.booking_id LEFT JOIN borrowers br ON br.id = b.borrower_id
		    WHERE i.id = ${itemId}`,
		s
	);
}

/** What was said at the counter. */
export interface ProblemInput {
	itemId: number; bookingId: number | null; what: ProblemKind; note: string; day: string; booking: string; anyItem: boolean
}

/**
 * Takes the piece off its booking and out of service, and writes down why, all at once: gear that is broken can't be
 * handed to the next person by mistake.
 * @param p The piece, what is wrong, and the booking it was on.
 * @returns Also the bookings that are now short of gear, so somebody can act before the pickup.
 */
export async function reportProblem(p: ProblemInput, staffId: number | null, s?: Store): Promise<{ ok: true; message: string; short: ShortBooking[] } | { ok: false; message: string }> {
	return immediate(async () => {
		const u = await problemUnit(p.itemId, s);
		if (!u) return { ok: false as const, message: 'That item isn’t here any more.' };
		if (u.status === 'retired') return { ok: false as const, message: `${u.code} is retired: change it on its own page.` };
		if (!p.anyItem
			&& !u.assignment
			&& !(await get(sql`SELECT 1 AS x FROM assignments WHERE item_id = ${u.id} AND coalesce(in_recorded_at, in_at) >= ${new Date(Date.now() - 86_400_000).toISOString()}`, s)))
			return { ok: false as const, message: `${u.code} isn’t out and didn’t come back today. Someone who may change the catalog can mark it on its own page.` };
		// Opened from one booking, it never closes another's.
		if (u.out_on && p.bookingId && u.out_on !== p.bookingId) return { ok: false as const, message: `${u.code} is out on #${u.out_on} now, not on #${p.bookingId}.` };
		const said = p.what === 'damaged' ? 'Came back damaged' : 'Didn’t come back';
		if (u.assignment) {
			const r = await markBackByHand(u.assignment, `${said}${p.note ? `: ${p.note}` : ''}`.slice(0, 300), staffId, s);
			if (!r.ok) return { ok: false as const, message: r.message };
		}
		const r = await setServiceStatus({ itemId: u.id, to: p.what === 'damaged' ? 'maintenance' : 'lost', force: true }, staffId, s);
		if (!r.ok) return { ok: false as const, message: r.message };
		const on = p.bookingId ?? u.out_on;
		const line = `${p.day}: ${said.toLowerCase()}${on ? ` from ${p.booking} #${on}` : ''}${p.note ? `. ${p.note}` : ''}`;
		// The newest line first; a full note loses its oldest words, never this one. Pressed twice, it is said once.
		const notes = (u.notes ? `${line}\n${u.notes}` : line).slice(0, NOTE_MAX);
		if (!u.notes.startsWith(line)) await run(sql`UPDATE items SET notes = ${notes} WHERE id = ${u.id}`, s);
		// A kit with a piece gone or broken isn't whole: it stays in too, once all of it is back.
		let kit = '';
		let short = r.short;
		if (u.kit_id) {
			const k = await setServiceStatus({ kitId: u.kit_id, to: 'maintenance', force: true }, staffId, s);
			if (k.ok) short = [...short, ...k.short];
			kit = k.ok ? ` Its kit, ${u.kit}, is out of service too until it is whole.` : ` Its kit, ${u.kit}, still has pieces out: take it out of service when they are back.`;
		}
		return { ok: true as const, message: `${u.model} (${u.code}) is marked ${p.what === 'damaged' ? 'in maintenance' : 'lost'}: it can’t be booked or go out.${kit}`, short };
	}, s);
}
