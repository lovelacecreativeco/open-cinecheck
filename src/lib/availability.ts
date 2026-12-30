// Availability: the peak overlapping demand against capacity (pure, unit-tested).
// Bookable count for a model over a window = capacity − peak concurrent demand from overlapping bookings
// (a sweep over starts and ends, not a plain sum: two bookings that don't overlap each other don't add up).
// Gear that is out and overdue keeps holding stock until it comes back: nobody knows when that will be, so an
// overdue booking still out holds its units with no end, and nothing new can be booked onto them.

/** Something that needs some of a model for a while: a booking's line, or gear that is out. */
export interface Demand {
	qty: number;
	start: Date;
	end: Date;
	/** The gear is out and not back yet. */
	out?: boolean;
	bookingId?: number;
	/** Minutes kept free after it comes back (Settings → Rules, Time between bookings). */
	gap?: number;
}

const MINUTE = 60_000;

/**
 * The time a demand really takes from the shelf. Gear that is out and overdue is taken until it comes back, whatever
 * its return time said.
 * @param bufferMinutes Time kept free after a return, to check the gear in.
 * @returns Milliseconds; `end` is Infinity while it is overdue.
 */
export function occupiedInterval(d: Demand, bufferMinutes: number, now: Date): { start: number; end: number } {
	const start = d.start.getTime();
	const end = d.end.getTime();
	if (d.out && end < now.getTime()) return { start, end: Number.POSITIVE_INFINITY };
	return { start, end: end + (bufferMinutes + (d.gap ?? 0)) * MINUTE };
}

/**
 * Most held at any instant inside [window.start, window.end). Intervals are half-open.
 * @param demands What is held, how many and from when to when.
 * @param window The times asked about.
 * @param opts `bufferMinutes` keeps gear back after each return, `now` counts late gear as still out, `excludeBookingId`
 *   leaves one booking out: the one being changed.
 * @returns The most held at once, and when that is first reached. `at` is null when nothing is held.
 * @throws RangeError when the window ends before it starts.
 */
export function peakConcurrentDemand(
	demands: Demand[],
	window: { start: Date; end: Date },
	opts: { bufferMinutes?: number; now?: Date; excludeBookingId?: number } = {}
): { peak: number; at: Date | null } {
	const buffer = opts.bufferMinutes ?? 0;
	const now = opts.now ?? new Date();
	const ws = window.start.getTime();
	const we = window.end.getTime();
	if (!(we > ws)) throw new RangeError('window end must be after window start');
	const events: Array<[number, number]> = [];
	for (const d of demands) {
		if (d.qty <= 0) continue;
		if (opts.excludeBookingId !== undefined && d.bookingId === opts.excludeBookingId) continue;
		const { start, end } = occupiedInterval(d, buffer, now);
		const s = Math.max(start, ws);
		const e = Math.min(end, we);
		if (e <= s) continue;
		events.push([s, d.qty], [e, -d.qty]);
	}
	events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	let current = 0;
	let peak = 0;
	let at: number | null = null;
	for (const [t, delta] of events) {
		current += delta;
		if (current > peak) {
			peak = current;
			at = t;
		}
	}
	return { peak, at: at === null ? null : new Date(at) };
}

/**
 * How many are left for a time, at the worst moment in it. Never below 0, even when gear was taken out of service
 * under a booking.
 * @param capacity How many there are in service.
 * @param opts `excludeBookingId` leaves a booking out, so it can be changed without standing in its own way.
 */
export function available(capacity: number, demands: Demand[], window: { start: Date; end: Date }, opts: { bufferMinutes?: number; now?: Date; excludeBookingId?: number } = {}): number {
	const { peak } = peakConcurrentDemand(demands, window, opts);
	return Math.max(0, capacity - peak);
}
