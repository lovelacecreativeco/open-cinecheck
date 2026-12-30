// Custody rules as pure decisions: each function takes the facts a custody step read (inside its BEGIN IMMEDIATE
// transaction) and says whether the step may go ahead, and what the booking's status becomes. No database, no
// clock: server/custody.ts reads the facts, asks here, and writes. verify/custody.mjs model-checks these same
// functions exhaustively, and verify/db-invariants.test.ts runs the real database steps at random.
import type { BookingStatus } from './types/booking.ts';
import type { Decision } from './types/answers.ts';
import { available, type Demand } from './availability.ts';
import { startOfDay } from './format.ts';
export type { BookingStatus, Decision };

/** Yes, or no with the reason in words for the person at the counter. */
const no = (message: string): Decision => ({ ok: false, message });
const yes: Decision = { ok: true };

const freeWords = (free: number) => (free === 0 ? 'None free for these dates.' : `Only ${free} free for these dates.`);
/** Adding to a line that already holds some: what more can be added, the same number the add list shows. */
const moreWords = (more: number, has: number) => `${more <= 0 ? 'No more' : `Only ${more} more`} free for these dates (this booking already has ${has}).`;

/** Units free for a window: in-service capacity less the peak of overlapping live demand. */
export function freeUnits(
	capacity: number, demands: Demand[], window: { start: Date; end: Date },
	opts: { now: Date; excludeBookingId?: number; /** Minutes kept free after a booking, this one too. */ gap?: number }
): number {
	return available(capacity, demands, opts.gap ? { start: window.start, end: new Date(window.end.getTime() + opts.gap * 60_000) } : window, { now: opts.now, excludeBookingId: opts.excludeBookingId });
}

/** One line of a new booking. `free` is what is free for its dates (after any plugin limit). */
export function decideBookLine(free: number, qty: number): Decision {
	return free < qty ? no(freeWords(free)) : yes;
}

/** Lines of a new booking with the same model or kit model are one line (the database holds one per target). */
export function mergeLines<T extends { key: string; qty: number }>(lines: T[]): T[] {
	const by = new Map<string, T>();
	for (const l of lines) {
		if (!(l.qty > 0)) continue;
		const had = by.get(l.key);
		by.set(l.key, had ? { ...had, qty: had.qty + l.qty } : { ...l });
	}
	return [...by.values()];
}

/** Change how many of a target a booking holds. `free` is only read when the number goes up. */
export function decideSetLine(f: { status: BookingStatus; lineQty: number; outNow: number; qty: number; free: () => number; returnAt?: Date; now?: Date }): Decision {
	if (f.status !== 'reserved' && f.status !== 'out') return no(`This booking is ${f.status}, so its gear can’t change.`);
	if (!Number.isInteger(f.qty) || f.qty < 0) return no('The number must be a whole number, 0 or more.');
	if (f.qty < f.outNow) return no(`${f.outNow} of these are out on this booking. Check them in before lowering the number.`);
	if (f.qty > f.lineQty) {
		// Past its return time nothing more can go out on it (decideScanOutBooking), and an overdue booking still out
		// holds its gear with no end, so raising it would take stock from bookings made since.
		if (f.returnAt && f.now && f.returnAt <= f.now) return no('This booking’s return time has passed, so nothing can be added to it.');
		const free = f.free();
		if (free < f.qty) return no(f.lineQty > 0 ? moreWords(free - f.lineQty, f.lineQty) : freeWords(free));
	}
	return yes;
}

/** Only a booking nothing has gone out on can be cancelled; one whose gear went out and came back is closed instead. */
export function decideCancel(status: BookingStatus, went = false): Decision {
	if (status === 'reserved' && went) return no('Some of this booking went out and came back, so it can’t be cancelled. Close it on its page instead.');
	return status === 'reserved' || status === 'draft' ? yes : no(`This booking is ${status}, so it can’t be cancelled.`);
}

/** The booking checks every scan out makes before it looks at the label. */
export function decideScanOutBooking(f: { status: BookingStatus; pickupAt: Date; returnAt: Date; now: Date }): Decision {
	if (f.status !== 'reserved' && f.status !== 'out') return no(`This booking is ${f.status}. Nothing more can go out on it.`);
	if (f.returnAt <= f.now) return no('This booking’s return time has passed, so nothing more can go out on it.');
	const pickupDay = startOfDay(f.pickupAt); // in the program's time zone
	if (pickupDay > f.now) return no('This booking starts on a later day. Nothing goes out before its pickup day.');
	return yes;
}

/** What has to be known of one piece inside a kit before the kit can go out. */
export interface UnitFacts {
	/** Loose item: false. A kit's own label: true. */
	inService: boolean;
	/** The booking this unit (or a piece of it) is open on now, if any. */
	openOn: number | null;
}

/**
 * Hand over one unit (a loose item, or a kit with every piece in it) on a booking.
 * `line` is the booking's line for its model or kit model; `outOnLine` the units already out on that line.
 * The caller supplies its own words for each refusal kind.
 */
export type ScanOutRefusal = 'in_kit' | 'not_in_service' | 'already_here' | 'elsewhere' | 'not_on_booking' | 'line_full' | 'empty_kit' | 'piece_not_in_service' | 'piece_elsewhere';
/**
 * May this label go out on this booking? Facts in, answer out, so the rule can be tested without a database;
 * custody.ts reads the facts inside the same transaction that writes.
 * @param f `openOn` is the booking the unit is out on now, `inKit` says a loose label belongs to a kit, `pieces` are a
 * kit's own.
 * @returns Yes, or the reason as a key the caller has words for. `index` is the piece of the kit that stands in the way.
 */
export function decideScanOutUnit(f: {
	bookingId: number;
	kind: 'item' | 'kit';
	inKit?: boolean;
	inService: boolean;
	openOn: number | null;
	pieces?: UnitFacts[];
	line: { qty: number } | null;
	outOnLine: number;
}): { ok: true } | { ok: false; why: ScanOutRefusal; index?: number } {
	if (f.kind === 'item') {
		if (f.inKit) return { ok: false, why: 'in_kit' };
		if (!f.inService) return { ok: false, why: 'not_in_service' };
		if (f.openOn !== null) return { ok: false, why: f.openOn === f.bookingId ? 'already_here' : 'elsewhere' };
	} else {
		if (!f.inService) return { ok: false, why: 'not_in_service' };
		const pieces = f.pieces ?? [];
		if (pieces.length === 0) return { ok: false, why: 'empty_kit' };
		for (let i = 0; i < pieces.length; i++) {
			if (!pieces[i].inService) return { ok: false, why: 'piece_not_in_service', index: i };
			if (pieces[i].openOn !== null) return { ok: false, why: 'piece_elsewhere', index: i };
		}
	}
	if (!f.line) return { ok: false, why: 'not_on_booking' };
	if (f.outOnLine >= f.line.qty) return { ok: false, why: 'line_full' };
	return { ok: true };
}

/** A booking's status after something went out on it. */
export const statusAfterOut = (s: BookingStatus): BookingStatus => (s === 'reserved' ? 'out' : s);

/** A booking's status after something came back. With nothing open on it: reserved again while booked pieces are still to
 *  go out (`toGo`, counted only until its return time), else returned. So "out" always means something is out. */
export const statusAfterBack = (s: BookingStatus, stillOpen: number, toGo = 0): BookingStatus => (s === 'out' && stillOpen === 0 ? (toGo > 0 ? 'reserved' : 'returned') : s);

/** Scan an item's own label in. `openOn` is the booking it is open on; `onlyBooking` limits it to one booking. */
export type ScanInRefusal = 'kit_label' | 'not_out' | 'other_booking';
/**
 * May this label come back? A kit comes back piece by piece, so its own label is refused.
 * @param f `onlyBooking` is the booking whose page the scan was made on.
 */
export function decideScanIn(f: { kind: 'item' | 'kit'; openOn: number | null; onlyBooking?: number }): { ok: true } | { ok: false; why: ScanInRefusal } {
	if (f.kind === 'kit') return { ok: false, why: 'kit_label' };
	if (f.openOn === null) return { ok: false, why: 'not_out' };
	if (f.onlyBooking !== undefined && f.openOn !== f.onlyBooking) return { ok: false, why: 'other_booking' };
	return { ok: true };
}

/** Staff record an open assignment back without a scan: only with a reason of 3 characters or more. */
export function cleanReason(reason: string): string {
	return reason.trim().slice(0, 300);
}
/** May this be marked back by hand? Only with a reason, because nobody saw the label. */
export function decideHandBack(f: { reason: string; open: boolean }): Decision {
	if (reason3(f.reason)) return no('Say why it is being marked back without a scan.');
	if (!f.open) return no('That item isn’t out.');
	return yes;
}
const reason3 = (r: string) => r.trim().length < 3;

/** When something comes back: never before it went out. */
export const backAt = (now: Date, outAt: Date) => new Date(Math.max(now.getTime(), outAt.getTime()));

/**
 * Take a unit out of service (an item to maintenance or retired, a kit the same, an item into a kit):
 * refused while it is out, and refused when live bookings would then hold more than is left in service.
 * `free` is what is free over every live booking of its model from now on, before the change.
 */
export function decideOutOfService(f: { out: boolean; retiring: boolean; free: number; countsNow: boolean; noun?: string }): Decision {
	const noun = f.noun ?? 'item';
	if (f.out && f.retiring) return no(`This ${noun} is out. Check it in before retiring it.`);
	if (f.out) return no(`This ${noun} is out. Check it in before taking it out of service.`);
	if (f.countsNow && f.free < 1) return no('Bookings ahead need every one in service, so this one can’t be taken out of service now. Change those bookings first.');
	return yes;
}

/**
 * Delete units for good (delete an item, undo an import) or take the last item out of a kit: refused
 * while any of them is out, and refused when live bookings would then hold more than is left in service.
 * `free` is what is free over every live booking of the target from now on, before the change; `lost` how many
 * in-service units of that target go.
 */
export function decideRemove(f: { out: boolean; free: number; lost: number }): Decision {
	if (f.out) return no('It is out. Check it in first.');
	if (f.lost > 0 && f.free < f.lost) return no('Bookings ahead need it.');
	return yes;
}

