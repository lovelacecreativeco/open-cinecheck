// Gear passed straight to somebody else, without coming back to the counter in between. One of the parts of custody.ts.
import { sql } from 'kysely';
import { all, audit, get, immediate, onCommit, run, type Store } from './db.ts';
import { backAt } from '../custody-rules.ts';
import { whenText } from '../format.ts';
import type { BookingStatus } from '../types/booking.ts';
import { afterCheckin, beforeTransfer } from './plugins.ts';
import { checkRules } from './rules.ts';
import { Refusal } from './free-now.ts';
import { type BookResult, createBooking, linesForRules, refusedChange, closeIfAllBack } from './booking-changes.ts';
import { type ScanResult, Undo, scanOutAdding } from './scan-out.ts';

/**
 * Pieces that could be handed over on each line of a booking now without a scan, for when the labels aren't printed
 * yet or one won't scan: per labeled-model line, items of its model (and option, when the line names one) in service,
 * not in a kit, not out and not waiting on this booking; per kit line, its kits in service with nothing out. Up to
 * `limit` codes a line, and how many more. Handing one over goes through scanOut with its code, every check included.
 * @param bookingId The booking being handed over.
 * @param limit How many codes to name on a line.
 * @returns By the line's id. A line with nothing to offer isn't there.
 */
export async function freeToHandOver(bookingId: number, limit = 8, s?: Store): Promise<Record<number, { codes: Array<{ code: string; note: string }>; more: number }>> {
	const lines = await all<{ id: number; model_id: number | null; option_id: number | null; kit_model_id: number | null; tracking: string | null }>(
		sql`SELECT l.id, l.model_id, l.option_id, l.kit_model_id, m.tracking FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id WHERE l.booking_id = ${bookingId}`,
		s
	);
	const out: Record<number, { codes: Array<{ code: string; note: string }>; more: number }> = {};
	for (const l of lines) {
		// Each with what tells the piece apart when it has no label yet: its serial, or the kit's name.
		let codes: Array<{ code: string; note: string }>;
		if (l.model_id !== null && l.tracking !== 'bulk') {
			codes = (await all<{ code: string; note: string }>(
				sql`SELECT i.code, i.serial AS note FROM items i WHERE i.model_id = ${l.model_id} AND i.status = 'in_service' AND i.kit_id IS NULL
				      AND (${l.option_id === null ? sql`1 = 1` : sql`i.option_id = ${l.option_id}`})
				      AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL)
				      AND NOT EXISTS (SELECT 1 FROM held_scans h WHERE (h.booking_id = ${bookingId} OR h.ready = 1) AND h.code = i.code)
				    ORDER BY i.code`,
				s
			)).map((r) => ({ code: r.code, note: r.note ? `serial ${r.note}` : '' }));
		} else if (l.kit_model_id !== null) {
			codes = (await all<{ code: string; note: string }>(
				sql`SELECT k.code, k.name AS note FROM kits k WHERE k.kit_model_id = ${l.kit_model_id} AND k.status = 'in_service'
				      AND EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost'))
				      AND NOT EXISTS (SELECT 1 FROM items i JOIN assignments a ON a.item_id = i.id WHERE i.kit_id = k.id AND a.in_at IS NULL)
				      AND NOT EXISTS (SELECT 1 FROM held_scans h WHERE (h.booking_id = ${bookingId} OR h.ready = 1) AND h.code = k.code)
				    ORDER BY k.code`,
				s
			)).map((r) => ({ code: r.code, note: r.note }));
		} else continue;
		out[l.id] = { codes: codes.slice(0, limit), more: Math.max(0, codes.length - limit) };
	}
	return out;
}

/**
 * Pass a live booking, and whatever is out on it, to another borrower (the handoff plugin, after approval).
 * Nothing about the gear changes, so availability can't change; a checkout agreement signed by the first
 * borrower stops counting (the agreement plugins key their signature to the borrower).
 * @param bookingId The booking.
 * @param toBorrowerId Who has it from now on.
 * @returns What to say. `action` is a plugin's link to what has to happen first.
 */
export async function transferBooking(bookingId: number, toBorrowerId: number, staffId: number | null, s?: Store): Promise<{ ok: boolean; message: string; action?: { label: string; href: string } }> {
	return immediate(async () => {
		const b = await get<{ status: BookingStatus; borrower_id: number }>(sql`SELECT status, borrower_id FROM bookings WHERE id = ${bookingId}`, s);
		if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
		if (b.status !== 'reserved' && b.status !== 'out') return { ok: false, message: `This booking is ${b.status}, so it can’t be passed on.` };
		if (b.borrower_id === toBorrowerId) return { ok: false, message: 'That borrower already has this booking.' };
		if (!(await get(sql`SELECT 1 AS x FROM borrowers WHERE id = ${toBorrowerId} AND forgotten_at IS NULL`, s))) return { ok: false, message: 'That borrower isn’t in the list any more.' };
		// Settings → Rules: the new borrower's group may have other limits (how long, how much, how far ahead).
		const t = await get<{ pickup_at: string; return_at: string }>(sql`SELECT pickup_at, return_at FROM bookings WHERE id = ${bookingId}`, s);
		const broken = await checkRules(
			{ borrowerId: toBorrowerId, pickupAt: new Date(t!.pickup_at), returnAt: new Date(t!.return_at), lines: await linesForRules(bookingId, s), byStaff: staffId !== null },
			'lines', s
		);
		if (broken.length) {
			await refusedChange(bookingId, 'borrower', broken, staffId, s);
			return { ok: false, message: `Not handed over: ${broken.map((x) => x.message).join(' ')}` };
		}
		const r = await run(sql`UPDATE bookings SET borrower_id = ${toBorrowerId} WHERE id = ${bookingId} AND borrower_id = ${b.borrower_id}`, s);
		if (r.changes !== 1) return { ok: false, message: 'The booking changed a moment ago. Try again.' };
		// The new borrower must be someone the gear could go out to: plugins' beforeTransfer hooks
		// (an unsigned user agreement holds it). A refusal puts the booking back, in this same transaction. A rule about
		// the booking itself (the checkout agreement) is asked again afterwards: it goes stale and asks them to sign.
		const gearOut = !!(await get(sql`SELECT 1 AS x FROM assignments WHERE booking_id = ${bookingId} AND in_at IS NULL`, s));
		const why = await beforeTransfer(s, { bookingId, fromBorrowerId: b.borrower_id, toBorrowerId, gearOut }, staffId);
		if (why) {
			await run(sql`UPDATE bookings SET borrower_id = ${b.borrower_id} WHERE id = ${bookingId}`, s);
			return { ok: false, message: `Not handed over: ${why.reason}`, action: why.action };
		}
		await audit('booking_transferred', 'booking', bookingId, { from: b.borrower_id, to: toBorrowerId }, staffId, s);
		return { ok: true, message: 'Passed on.' };
	}, s);
}

/** What a hand-over of some of a booking came to. */
export interface GivenOver { ok: boolean; message: string; /** The new booking. */ bookingId?: number; /** What has to happen first ("Sign now"). */ action?: { label: string; href: string } }
/**
 * Hand some of what is out on a booking straight to another borrower: it is back from the first at this moment, by hand
 * and said so, and goes out on a new booking of the other's, due when the first was. All of it, or none. The new booking is
 * made like any other: the rules, holds and signatures of whoever takes it are asked, and when they still have to sign the
 * gear waits for that on the new booking.
 * @param bookingId The booking it is out on.
 * @param toBorrowerId Who takes it.
 * @param codes The labels of what goes: items, and whole kits by the kit's own label. Counted stock can't be named here.
 * @returns What to say, and the new booking.
 * @throws What the database throws; a refusal is an answer.
 */
export async function handOverSome(
	bookingId: number, toBorrowerId: number, codes: string[], staffId: number | null, now = new Date(), s?: Store
): Promise<GivenOver> {
	const no = (message: string, action?: GivenOver['action']): never => {
		throw new Undo({ ok: false, message, ...(action ? { action } : {}) });
	};
	const want = [...new Set(codes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
	try {
		return await immediate(async () => {
			const b = await get<{ status: BookingStatus; borrower_id: number; return_at: string }>(
				sql`SELECT status, borrower_id, return_at FROM bookings WHERE id = ${bookingId}`, s
			);
			if (!b) return no('That booking doesn’t exist.');
			if (b.status !== 'out') return no('Only what is out can be handed over piece by piece.');
			if (b.borrower_id === toBorrowerId) return no('That borrower already has this booking.');
			const to = (await get<{ name: string }>(sql`SELECT name FROM borrowers WHERE id = ${toBorrowerId} AND forgotten_at IS NULL`, s))?.name;
			if (!to) return no('That borrower isn’t in the list any more.');
			if (new Date(b.return_at) <= now) return no(`It was due back ${whenText(b.return_at)}. Change the return time first.`);
			if (!want.length) return no('Choose what goes.');
			const open = await all<{ id: number; item_id: number; out_at: string; code: string; kit_id: number | null; kit_code: string | null; kit: string | null }>(
				sql`SELECT a.id, a.item_id, a.out_at, i.code, a.kit_id, k.code AS kit_code, k.name AS kit
				    FROM assignments a JOIN items i ON i.id = a.item_id LEFT JOIN kits k ON k.id = a.kit_id WHERE a.booking_id = ${bookingId} AND a.in_at IS NULL ORDER BY a.id`, s
			);
			const going: typeof open = [];
			for (const code of want) {
				const mine = open.filter((x) => (x.kit_id ? x.kit_code : x.code)?.toUpperCase() === code);
				if (!mine.length) return no(`${code} isn’t out on this booking by itself.`);
				// A kit's label hands out everything in it, so one with a piece on the shelf again can't go this way.
				const kit = mine[0].kit_id;
				const inKit = kit ? Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM items WHERE kit_id = ${kit} AND status = 'in_service'`, s))!.n) : 1;
				if (kit && inKit !== mine.length) return no(`Some of the kit ${mine[0].kit} isn’t out with it. Check the rest in first.`);
				going.push(...mine);
			}
			for (const x of going) await run(
				sql`UPDATE assignments SET in_at = ${backAt(now, new Date(x.out_at)).toISOString()}, in_by = ${staffId}, in_how = 'by_hand', in_note = 'Handed straight to the next person.' WHERE id = ${x.id}`, s
			);
			let made: BookResult;
			try {
				made = await createBooking({ borrowerId: toBorrowerId, pickupAt: now, returnAt: new Date(b.return_at), lines: [], byScan: true, staffId }, s);
			} catch (e) {
				if (e instanceof Refusal) return no(`Not handed over: ${e.message}`);
				throw e;
			}
			if (!made.ok) return no('Not handed over: that booking can’t be made now.');
			const next = Number(made.id);
			const waits: ScanResult[] = [];
			for (const code of want) {
				const r = await scanOutAdding(next, code, staffId, now, s);
				if (!r.ok && !r.held) return no(`Not handed over: ${r.message}`);
				if (!r.ok) waits.push(r);
			}
			await closeIfAllBack(bookingId, now, s);
			await audit('booking_part_given', 'booking', bookingId, { to: next, items: going.length }, staffId, s);
			for (const x of going) await onCommit(() => afterCheckin(s, { bookingId, itemId: x.item_id, assignmentId: x.id }, staffId));
			const n = `${going.length} ${going.length === 1 ? 'item' : 'items'}`;
			return waits.length
				? { ok: true, bookingId: next, message: `${n} came off #${bookingId} and wait on #${next}: ${waits[0].message}` }
				: { ok: true, bookingId: next, message: `Handed over: ${n}, on booking #${next} for ${to}.` };
		}, s);
	} catch (e) {
		if (e instanceof Undo) return e.result as GivenOver;
		throw e;
	}
}
