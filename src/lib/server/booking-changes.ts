// Bookings from their making to their end: new, other times, another quantity, cancelled, opened again, closed.
// Every change runs in one transaction (opencinecheck.com/docs/developers/database). One of the parts of custody.ts.
import { sql } from 'kysely';
import { all, audit, get, immediate, nowIso, onCommit, run, type Store } from './db.ts';
import { decideBookLine, decideCancel, decideSetLine, mergeLines, statusAfterBack } from '../custody-rules.ts';
import { whenText } from '../format.ts';
import { addFits, type StockDemand } from '../stock.ts';
import type { BookingStatus } from '../types/booking.ts';
import type { NewBookingEvent } from '../plugin-api.ts';
import { afterBooking, afterCancel, afterReopen, beforeBooking, beforeBookingChange, gearSetsBooked, latestReturn } from './plugins.ts';
import { checkRules, type RuleLine, gapMinutes } from './rules.ts';
import { minutesWords, type Broken } from '../rules.ts';
import { isNoEnd, NO_END } from '../no-end.ts';
import {
	type Target, isModel, optOf, Refusal, type RuleRefusal, lotsOf, capsOf, stockDemands, availableFor, type LineInput, openSets
} from './free-now.ts';
import { BACK_ON_LINE, BULK_OUT_ON_LINE } from './out-sql.ts';

/** Allowed once (Settings → Rules): the reason, and the refusals the person was shown. Only those are allowed: a
 *  refusal they never saw (the gear or times changed, or nothing was shown yet) is shown first. */
export interface AllowOnce { reason: string; seen?: readonly string[] }

/** A refusal as the "seen" list names it. */
export const refusalKey = (r: { source: string; message: string }) => `${r.source}: ${r.message}`.slice(0, 300);

/** Whether a refusal list may be allowed once now: why not, or null. */
function allowProblem(refused: readonly RuleRefusal[], allow: AllowOnce): string | null {
	if (refused.some((r) => r.failed)) return 'A plugin couldn’t check this, so it can’t be allowed once. Ask an administrator to look at that plugin.';
	const seen = new Set(allow.seen ?? []);
	if (refused.some((r) => !seen.has(refusalKey(r)))) return 'Something else refuses it now. Look at the list again, then allow it once if it should still go ahead.';
	return null;
}

/** Something has gone out on a booking (`b`), back since or not. */
export const WENT = sql`(EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id) OR EXISTS (SELECT 1 FROM bulk_moves bm WHERE bm.booking_id = b.id))`;

/** The new booking's id, or each thing that stands in its way. */
export type BookResult = { ok: true; id: number } | { ok: false; problems: Array<{ target: Target; message: string }> };

/** Make a reserved booking with its lines, all or nothing. */
/** The longest a checkout may run. */
export const MAX_BOOKING_DAYS = 366;

/** A checkout whose return time has passed, or that runs past MAX_BOOKING_DAYS, is refused. */
export function bookingTimesProblem(pickupAt: Date, returnAt: Date, now = new Date()): string | null {
	if (isNoEnd(returnAt)) return null;
	if (returnAt.getTime() <= now.getTime()) return 'That return time has already passed. Choose a return time later than now.';
	if (returnAt.getTime() - pickupAt.getTime() > MAX_BOOKING_DAYS * 86_400_000) return `A checkout can run at most ${MAX_BOOKING_DAYS} days.`;
	return null;
}

/** The longest note a booking keeps. */
export const NOTE_MAX = 500;
/**
 * Changes a booking's note, on a closed one too: what staff want the next person at the counter to know.
 * @param note The whole new note. Empty takes it off.
 * @returns What to say, or why it wasn't saved.
 */
export async function setNote(bookingId: number, note: string, staffId: number | null, s?: Store): Promise<{ ok: boolean; message: string }> {
	const said = note.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
	if (said.length > NOTE_MAX) return { ok: false, message: `Keep the note under ${NOTE_MAX} characters.` };
	return await immediate(async () => {
		const b = await get<{ note: string }>(sql`SELECT note FROM bookings WHERE id = ${bookingId}`, s);
		if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
		if (b.note === said) return { ok: true, message: said ? 'The note is as it was.' : 'There’s no note.' };
		await run(sql`UPDATE bookings SET note = ${said} WHERE id = ${bookingId}`, s);
		// That it changed and by whom, never the words: a note can be about a person, and the record outlives them.
		await audit('booking_note', 'booking', bookingId, { note: said ? 1 : 0 }, staffId, s);
		return { ok: true, message: said ? 'Note saved.' : 'Note removed.' };
	}, s);
}

/**
 * Makes a booking. What is free is counted inside the same transaction that writes, so two people can't book the last
 * one.
 * @param asked Who, when, what and how many, and who lets it through although a rule refuses.
 * @returns Every problem, not just the first, so somebody can put them right in one go.
 * @throws Refusal, with words for the page, when the times make no sense, nothing was chosen, something was
 * removed, or a rule says no.
 */
export async function createBooking(
	asked: {
		borrowerId: number; pickupAt: Date; returnAt: Date; lines: LineInput[]; /** Gear sets booked whole, their gear beside the lines (openSets). */ sets?: Array<{ id: number; qty: number }>; note?: string; staffId: number | null; /** Built by scanning: may start with no lines. */ byScan?: boolean;
		/** Made though rules refused it: by staff who hold "Allow a refused checkout once" (the route checks), with a reason. */
		allowOnce?: AllowOnce;
	},
	s?: Store
): Promise<BookResult> {
	const sets = await openSets(asked.sets ?? [], s);
	const input = { ...asked, lines: [...asked.lines, ...sets.flatMap((x) => x.lines)] };
	if (!(input.returnAt > input.pickupAt)) throw new Refusal('The return time must be after the pickup time.');
	const when = bookingTimesProblem(input.pickupAt, input.returnAt);
	if (when) throw new Refusal(when);
	const key = (t: Target) => (isModel(t) ? `m${t.modelId}${optOf(t) !== null ? `o${optOf(t)}` : ''}` : `k${t.kitModelId}`);
	const lines = mergeLines(input.lines.map((l) => ({ ...l, key: key(l.target) })));
	if (lines.length === 0 && !input.byScan) throw new Refusal('Choose at least one thing to book.');
	const reason = (input.allowOnce?.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
	if (input.allowOnce && (!reason || input.staffId === null)) throw new Refusal('Say why it is allowed this once.');
	try {
		return await immediate(async () => {
			if (!await get(sql`SELECT 1 AS x FROM borrowers WHERE id = ${input.borrowerId} AND forgotten_at IS NULL`, s)) throw new Refusal('That borrower isn’t in the list any more.');
			// An option is its model's own (opencinecheck.com/docs/catalog/counted-stock).
			for (const l of lines) {
				const o = optOf(l.target);
				if (o !== null
					&& isModel(l.target)
					&& !(await get(sql`SELECT 1 AS x FROM model_options WHERE id = ${o} AND model_id = ${l.target.modelId}`, s))) throw new Refusal('That option isn’t one of its model’s. Choose again.');
			}
			// Every rule is asked, core's (Settings → Rules) and each plugin's, and every refusal is listed.
			const refused = await refusalsFor(input, s);
			const notAllowed = refused.length && reason ? allowProblem(refused, input.allowOnce!) : null;
			if (refused.length && (!reason || notAllowed)) {
				const f = refused.find((r) => r.field === 'pickup' || r.field === 'return')?.field as 'pickup' | 'return' | undefined;
				throw new Refusal(notAllowed ?? refused.map((r) => r.message).join(' '), !notAllowed && refused.length === 1 ? f : undefined, refused);
			}
			const problems = await tooFew(lines, input.borrowerId, input.pickupAt, input.returnAt, s);
			if (problems.length) return { ok: false as const, problems };
			const b = await run(
				sql`INSERT INTO bookings (borrower_id, pickup_at, return_at, no_end, status, note, created_by, created_at)
				    VALUES (${input.borrowerId}, ${input.pickupAt.toISOString()}, ${input.returnAt.toISOString()}, ${isNoEnd(input.returnAt) ? 1 : 0}, 'reserved', ${input.note ?? ''}, ${input.staffId}, ${nowIso()})`,
				s
			);
			for (const l of lines) {
				await run(
					sql`INSERT INTO booking_lines (booking_id, model_id, kit_model_id, option_id, qty)
					    VALUES (${b.lastInsertRowid}, ${isModel(l.target) ? l.target.modelId : null}, ${isModel(l.target) ? null : l.target.kitModelId}, ${optOf(l.target)}, ${l.qty})`,
					s
				);
			}
			if (sets.length) await gearSetsBooked({ bookingId: Number(b.lastInsertRowid), sets: sets.map((x) => ({ id: x.id, qty: x.qty, parts: x.parts })) }, input.staffId, s);
			await audit('booking_created', 'booking', b.lastInsertRowid, { lines: lines.length, units: lines.reduce((n, l) => n + l.qty, 0) }, input.staffId, s);
			// Allowed once: what was refused and why it went ahead stay on the booking's record.
			if (refused.length) await audit(
				'booking_allowed_once', 'booking', b.lastInsertRowid,
				{ reason, rules: refused.map((r) => r.source).join(', '), said: refused.map((r) => r.message).join(' ').slice(0, 800) },
				input.staffId, s
			);
			const made = Number(b.lastInsertRowid);
			await onCommit(() => afterBooking(s, { bookingId: made, borrowerId: input.borrowerId, status: 'reserved' }, input.staffId));
			return { ok: true as const, id: b.lastInsertRowid };
		}, s);
	} catch (e) {
		// A refusal by rules is kept on record (Settings → Rules lists the latest), after the transaction rolled back.
		if (e instanceof Refusal && e.refused?.length) {
			await audit(
				'booking_refused', 'borrower', input.borrowerId,
				{ rules: e.refused.map((r) => r.source).join(', '), said: e.refused.map((r) => r.message).join(' ').slice(0, 800), by_staff: input.staffId !== null },
				input.staffId, s
			).catch(() => {});
		}
		throw e;
	}
}

/** The lines there isn't enough gear for, each with why. Several lines of one model (two options, or an option and any)
 *  are checked together: each with the lines before it counted, so the booking as a whole fits. */
async function tooFew(lines: readonly LineInput[], borrowerId: number, from: Date, to: Date, s?: Store): Promise<Array<{ target: Target; message: string }>> {
	const problems: Array<{ target: Target; message: string }> = [];
	const earlier = new Map<number, StockDemand[]>();
	for (const l of lines) {
		const mid = isModel(l.target) ? l.target.modelId : null;
		const extra = mid !== null ? (earlier.get(mid) ?? []) : [];
		const d = decideBookLine(await availableFor(l.target, from, to, { borrowerId, extra, gap: 0 }, s), l.qty);
		if (!d.ok) problems.push({ target: l.target, message: d.message });
		if (mid !== null) earlier.set(mid, [...extra, { qty: l.qty, option: optOf(l.target), start: from, end: to }]);
	}
	return problems;
}

/**
 * Every refusal a new booking would get, core's rules and each plugin's, without making it (read only).
 * @param input The booking as it would be asked for. `reopens` is one that is brought back, which doesn't count against itself.
 * @returns Empty when nothing says no.
 */
export async function refusalsFor(
	input: { borrowerId: number; pickupAt: Date; returnAt: Date; lines: LineInput[]; staffId: number | null; byScan?: boolean; reopens?: number },
	s?: Store
): Promise<RuleRefusal[]> {
	const key = (t: Target) => (isModel(t) ? `m${t.modelId}${optOf(t) !== null ? `o${optOf(t)}` : ''}` : `k${t.kitModelId}`);
	const lines = mergeLines(input.lines.map((l) => ({ ...l, key: key(l.target) })));
	const ruleLines: RuleLine[] = lines.map((l) => ({ modelId: isModel(l.target) ? l.target.modelId : null, kitModelId: isModel(l.target) ? null : l.target.kitModelId, qty: l.qty }));
	return [
		...(await checkRules(
			{ borrowerId: input.borrowerId, pickupAt: input.pickupAt, returnAt: input.returnAt, lines: ruleLines, byStaff: input.staffId !== null },
			'all', s
		)).map((b) => ({ source: b.label, message: b.message, field: b.field })),
		...(await gapBroken(lines, input.pickupAt, input.returnAt, { borrowerId: input.borrowerId }, s)).map((b) => ({ source: b.label, message: b.message, field: b.field })),
		...(await beforeBooking(
			s,
			{
				borrowerId: input.borrowerId, pickupAt: input.pickupAt, returnAt: input.returnAt, byScan: !!input.byScan,
				...(input.reopens ? { reopens: input.reopens } : {}),
				lines: lines.map((l) => ({ modelId: isModel(l.target) ? l.target.modelId : null, kitModelId: isModel(l.target) ? null : l.target.kitModelId, optionId: optOf(l.target), qty: l.qty }))
			},
			input.staffId
		)).map((r) => ({ source: r.source, message: r.reason, field: r.field, ...(r.failed ? { failed: true as const } : {}) }))
	];
}

/**
 * Gear that is on the shelf for these times, but not with the time that Settings → Rules keeps free after each return.
 * A rule like the others: refused in words, and somebody with the permission can allow it once.
 * @param lines The gear and how many of each.
 * @param pickupAt When it would go out.
 * @param returnAt When it would come back.
 * @param opts The booking being changed, left out of the count.
 * @returns One refusal for each thing that is too close; none when it keeps the time.
 */
export async function gapBroken(
	lines: readonly LineInput[], pickupAt: Date, returnAt: Date,
	opts: { excludeBookingId?: number; excludeLineId?: number; borrowerId?: number; now?: Date }, s?: Store
): Promise<Broken[]> {
	const out: Broken[] = [];
	// Two lines of one model (two options) are one booking of it: each is asked with the ones before it counted.
	const before = new Map<number, StockDemand[]>();
	for (const l of lines) {
		if (!(l.qty > 0)) continue;
		const extra = isModel(l.target) ? (before.get(l.target.modelId) ?? []) : [];
		if (isModel(l.target)) before.set(l.target.modelId, [...extra, { qty: l.qty, option: optOf(l.target), start: pickupAt, end: returnAt }]);
		const gap = await gapMinutes(l.target, s);
		if (!gap) continue;
		// Short even without it: the count of what is free says so, not this.
		if ((await availableFor(l.target, pickupAt, returnAt, { ...opts, extra, gap }, s)) >= l.qty || (await availableFor(l.target, pickupAt, returnAt, { ...opts, extra, gap: 0 }, s)) < l.qty) continue;
		const name = (isModel(l.target)
			? await get<{ name: string }>(sql`SELECT name FROM models WHERE id = ${l.target.modelId}`, s)
			: await get<{ name: string }>(sql`SELECT name FROM kit_models WHERE id = ${l.target.kitModelId}`, s))?.name
			?? 'This gear';
		out.push({
			rule: 'gap', label: 'Time between bookings',
			message: `${name} is kept free for ${minutesWords(gap)} between bookings, and these times are closer than that to another one.`,
			field: 'gear', from: 'all', scopeId: null
		});
	}
	return out;
}
/** A booking's lines, as what each still holds. */
async function heldLines(bookingId: number, s?: Store): Promise<LineInput[]> {
	const rows = await all<{ model_id: number | null; kit_model_id: number | null; option_id: number | null; qty: number }>(
		sql`SELECT l.model_id, l.kit_model_id, l.option_id, l.qty - ${BACK_ON_LINE} AS qty FROM booking_lines l WHERE l.booking_id = ${bookingId}`,
		s
	);
	return rows.map((r) => ({ target: r.model_id ? { modelId: r.model_id, optionId: r.option_id } : { kitModelId: r.kit_model_id! }, qty: Number(r.qty) }));
}

/** A booking's lines as rules count them (what each line still holds). */
export async function linesForRules(bookingId: number, s?: Store): Promise<RuleLine[]> {
	const rows = await all<{ model_id: number | null; kit_model_id: number | null; qty: number }>(sql`SELECT model_id, kit_model_id, qty FROM booking_lines WHERE booking_id = ${bookingId}`, s);
	return rows.map((r) => ({ modelId: r.model_id, kitModelId: r.kit_model_id, qty: Number(r.qty) }));
}

/** A checkout started by scanning holds nothing until its first label goes in. Left empty for this long, it
 *  is cancelled (nothing was promised and nothing went out, so decideCancel allows it). */
export const EMPTY_DROP_MIN = 120;

/**
 * Takes away bookings that were started for scanning and never got anything. The minute job does this.
 * @returns How many went.
 */
export async function dropEmptyCheckouts(now = new Date(), s?: Store): Promise<number> {
	return await immediate(async () => {
		const old = new Date(now.getTime() - EMPTY_DROP_MIN * 60_000).toISOString();
		const ids = (await all<{ id: number }>(
			sql`SELECT b.id FROM bookings b WHERE b.status = 'reserved' AND b.created_at < ${old}
			      AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id) AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id)`,
			s
		)).map((r) => r.id);
		for (const id of ids) {
			if (!decideCancel('reserved').ok) continue;
			await run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${id} AND status = 'reserved'`, s);
			await audit('booking_dropped_empty', 'booking', id, {}, null, s);
			const who = await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${id}`, s);
			await onCommit(() => afterCancel(s, { bookingId: id, borrowerId: who!.borrower_id, status: 'cancelled' }, null));
		}
		return ids.length;
	}, s);
}

/** An empty checkout this borrower started by scanning a moment ago: pressing Start scanning again goes back to it
 *  instead of leaving another empty one behind. */
export async function emptyCheckoutOf(borrowerId: number, now = new Date(), s?: Store): Promise<number | null> {
	const since = new Date(now.getTime() - EMPTY_DROP_MIN * 60_000).toISOString();
	return (
		(await get<{ id: number }>(
			sql`SELECT b.id FROM bookings b WHERE b.borrower_id = ${borrowerId} AND b.status = 'reserved' AND b.created_at >= ${since} AND b.return_at > ${now.toISOString()}
			      AND NOT EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id) ORDER BY b.id DESC LIMIT 1`,
			s
		))?.id ?? null
	);
}

/** Move a live checkout's return time ("can I keep it till Monday?"). Later is checked against every
 *  booking after it, line by line, in one transaction; earlier always fits. */
/** A change rules refused: kept on the booking's record (Settings → Rules lists the latest). */
export async function refusedChange(bookingId: number, what: string, broken: ReadonlyArray<{ label: string; message: string }>, staffId: number | null, s?: Store) {
	await audit(
		'booking_refused', 'booking', bookingId,
		{ change: what, rules: broken.map((b) => b.label).join(', '), said: broken.map((b) => b.message).join(' ').slice(0, 800), by_staff: staffId !== null },
		staffId, s
	);
}

/** Rules refused a change: refuse it (on record), or allow it once (on record). */
async function ruleGate(
	bookingId: number, what: string, broken: ReadonlyArray<{ label: string; message: string }>, staffId: number | null,
	allowOnce: AllowOnce | undefined, s?: Store
): Promise<{ ok: false; message: string; refused: RuleRefusal[] } | null> {
	if (!broken.length) return null;
	const refused = broken.map((b) => ({ source: b.label, message: b.message }));
	const reason = (allowOnce?.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
	const why = allowOnce ? (!reason || staffId === null ? 'Say why it is allowed this once.' : allowProblem(refused, allowOnce)) : null;
	if (allowOnce && !why) {
		await audit(
			'booking_allowed_once', 'booking', bookingId,
			{ change: what, reason, rules: refused.map((r) => r.source).join(', '), said: refused.map((r) => r.message).join(' ').slice(0, 800) },
			staffId, s
		);
		return null;
	}
	await refusedChange(bookingId, what, broken, staffId, s);
	return { ok: false, message: why ?? refused.map((r) => r.message).join(' '), refused };
}

/**
 * Gives a booking another return time, if the gear is free until then and the rules allow it.
 * @param bookingId The booking.
 * @param returnAt The new time.
 * @param allowOnce Somebody with that permission lets it through although a rule refuses, and says why.
 * @returns What to say. `refused` lists rules that somebody with the permission may let it through in spite of.
 */
export async function changeReturn(
	bookingId: number, returnAt: Date, staffId: number | null, now = new Date(), s?: Store, allowOnce?: AllowOnce
): Promise<{ ok: true; message: string } | { ok: false; message: string; refused?: RuleRefusal[]; why?: 'gear' | 'rule' }> {
	return await immediate(async () => {
		const b = await get<{ status: BookingStatus; pickup_at: string; return_at: string; borrower_id: number }>(
			sql`SELECT status, pickup_at, return_at, borrower_id FROM bookings WHERE id = ${bookingId}`, s
		);
		if (!b) return { ok: false as const, message: 'That booking doesn’t exist.' };
		if (b.status !== 'reserved' && b.status !== 'out') return { ok: false as const, message: `This booking is ${b.status}, so its return time can’t change.` };
		const pickup = new Date(b.pickup_at);
		if (!(returnAt > pickup)) return { ok: false as const, message: 'The return time must be after the pickup time.' };
		const when = bookingTimesProblem(pickup, returnAt, now);
		if (when) return { ok: false as const, message: when };
		const locked = await beforeBookingChange(s, { bookingId, what: 'return', returnAt }, staffId);
		if (locked) return { ok: false as const, message: locked };
		// Settings → Rules: only a longer checkout is asked (one allowed once may still be made shorter).
		if (returnAt > new Date(b.return_at)) {
			const broken = await checkRules({ borrowerId: b.borrower_id, pickupAt: pickup, returnAt, lines: await linesForRules(bookingId, s), byStaff: staffId !== null, now }, 'return', s);
			broken.push(...(await gapBroken(await heldLines(bookingId, s), pickup, returnAt, { excludeBookingId: bookingId, now }, s)));
			const gate = await ruleGate(bookingId, 'return', broken, staffId, allowOnce, s);
			if (gate) return { ...gate, why: 'rule' as const };
		}
		const cap = await latestReturn(s, bookingId);
		if (cap && returnAt > cap.at) return { ok: false as const, message: cap.reason };
		if (returnAt > new Date(b.return_at)) {
			const lines = await all<{ model_id: number | null; kit_model_id: number | null; qty: number; name: string; options: number }>(
				sql`SELECT l.model_id, l.kit_model_id, l.qty - ${BACK_ON_LINE} AS qty, coalesce(m.name, km.name) AS name,
				           (SELECT count(*) FROM model_options o WHERE o.model_id = l.model_id) AS options FROM booking_lines l
				    LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id WHERE l.booking_id = ${bookingId}`,
				s
			);
			const optionModels = new Set<number>();
			for (const l of lines) {
				if (l.model_id && (Number(l.options) > 0 || (await lotsOf(l.model_id, s)).length > 0)) {
					// A model with options: every line of it on this booking moves at once, against all the others.
					if (optionModels.has(l.model_id)) continue;
					optionModels.add(l.model_id);
					const all_ = await stockDemands(l.model_id, s);
					const mine = all_.filter((d) => d.bookingId === bookingId).map((d) => ({ ...d, end: returnAt }));
					if (!addFits(await capsOf(l.model_id, s), all_.filter((d) => d.bookingId !== bookingId), mine, now))
						return {
							ok: false as const, why: 'gear' as const,
							message: `${l.name} isn’t free all the way to then, because of other bookings (${await holdersOf({ modelId: l.model_id }, now, s)}). Choose an earlier return time.`
						};
					continue;
				}
				const t: Target = l.model_id ? { modelId: l.model_id } : { kitModelId: l.kit_model_id! };
				const free = await availableFor(t, pickup, returnAt, { excludeBookingId: bookingId, now, gap: 0 }, s);
				if (free < l.qty) return {
					ok: false as const, why: 'gear' as const,
					message: `${l.name} isn’t free all the way to then: ${free} of ${l.qty} are, because of other bookings. Choose an earlier return time.`
				};
			}
		}
		await run(
			sql`UPDATE bookings SET return_at = ${returnAt.toISOString()}, no_end = ${isNoEnd(returnAt) ? 1 : 0}, booked_pickup_at = CASE WHEN booked_pickup_at < ${returnAt.toISOString()} THEN booked_pickup_at ELSE NULL END WHERE id = ${bookingId}`,
			s
		);
		await audit('booking_return_changed', 'booking', bookingId, {}, staffId, s);
		return { ok: true as const, message: isNoEnd(returnAt) ? 'It has no end date now.' : 'Return time changed.' };
	}, s);
}

/** Hand a reservation for a later day over now ("can I take it this afternoon?"): the pickup moves to now, after
 *  the same free-gear check a new booking makes, from now to its return, in one transaction. Then it scans out. */
export async function pickupNow(bookingId: number, staffId: number | null, now = new Date(), s?: Store): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
	return movePickup(bookingId, null, staffId, now, s);
}

/**
 * Move a reservation's pickup, earlier or later, while nothing on it has gone out: the gear is checked again from the
 * new time to its return, and an earlier pickup is asked the rules (a later one is asked how far ahead it is), as is
 * every plugin that has a say about pickup times (opening hours, terms). `at` null is now.
 * @param bookingId The booking.
 * @param at The new time.
 * @returns What to say, or everything that is in the way.
 */
export async function movePickup(bookingId: number, at: Date | null, staffId: number | null, now = new Date(), s?: Store): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
	const from = at ?? now, then = at ? 'from then' : 'from now';
	return await immediate(async () => {
		const b = await get<{ status: BookingStatus; pickup_at: string; return_at: string; borrower_id: number }>(
			sql`SELECT status, pickup_at, return_at, borrower_id FROM bookings WHERE id = ${bookingId}`, s
		);
		if (!b) return { ok: false as const, message: 'That booking doesn’t exist.' };
		if (b.status !== 'reserved') return { ok: false as const, message: `This booking is ${b.status}, so its pickup time can’t change.` };
		const ret = new Date(b.return_at);
		if (ret <= now) return { ok: false as const, message: 'This booking’s return time has passed. Make a new booking instead.' };
		if (!at && new Date(b.pickup_at) <= now) return { ok: true as const, message: 'It can be handed over now.' };
		if (await everOut(bookingId, s)) return { ok: false as const, message: 'Some of this booking has gone out already, so its pickup time can’t change.' };
		if (at && at.getTime() < now.getTime() - 60_000) return { ok: false as const, message: 'That pickup time has already passed. Choose a later one.' };
		if (!(ret > from)) return { ok: false as const, message: 'The pickup must be before the return time. Change the return time first.' };
		const when = bookingTimesProblem(from, ret, now);
		if (when) return { ok: false as const, message: when };
		const locked = await beforeBookingChange(s, { bookingId, what: 'pickup' }, staffId);
		if (locked) return { ok: false as const, message: locked };
		// Settings → Rules: an earlier pickup makes the checkout longer, so Longest checkout is asked from now.
		const asked = { borrowerId: b.borrower_id, pickupAt: from, returnAt: ret, lines: await linesForRules(bookingId, s), byStaff: staffId !== null, now };
		const broken = from < new Date(b.pickup_at) ? await checkRules(asked, 'return', s) : (await checkRules(asked, 'all', s)).filter((x) => x.rule === 'ahead');
		if (from < new Date(b.pickup_at)) broken.push(...(await gapBroken(await heldLines(bookingId, s), from, ret, { excludeBookingId: bookingId, now }, s)));
		if (at) {
			const lines = await all<{ model_id: number | null; kit_model_id: number | null; option_id: number | null; qty: number }>(
				sql`SELECT model_id, kit_model_id, option_id, qty FROM booking_lines WHERE booking_id = ${bookingId}`, s
			);
			const no = (await beforeBooking(
				s,
				{
					borrowerId: b.borrower_id, pickupAt: from, returnAt: ret,
					lines: lines.map((l) => ({ modelId: l.model_id, kitModelId: l.kit_model_id, optionId: l.option_id, qty: l.qty })), byScan: false
				} satisfies NewBookingEvent,
				staffId
			)).filter((x) => x.field === 'pickup' || x.failed);
			if (no.length) return { ok: false as const, message: no.map((x) => x.reason).join(' ') };
		}
		if (broken.length) {
			await refusedChange(bookingId, 'pickup', broken, staffId, s);
			return {
				ok: false as const,
				message: `${broken.map((x) => x.message.replace(/ Choose an earlier return time\.$/, '')).join(' ')} ${broken.some((x) => x.rule !== 'gap') ? 'Move the return earlier first, or keep the pickup time.' : 'Keep the pickup time.'}`
			};
		}
		const lines = await all<{ model_id: number | null; kit_model_id: number | null; option_id: number | null; qty: number; name: string; options: number }>(
			sql`SELECT l.model_id, l.kit_model_id, l.option_id, l.qty - ${BACK_ON_LINE} AS qty, coalesce(m.name, km.name) AS name,
			           (SELECT count(*) FROM model_options o WHERE o.model_id = l.model_id) AS options FROM booking_lines l
			    LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id WHERE l.booking_id = ${bookingId}`,
			s
		);
		const optionModels = new Set<number>();
		for (const l of lines) {
			if (l.model_id && (Number(l.options) > 0 || (await lotsOf(l.model_id, s)).length > 0)) {
				// A model with options: every line of it on this booking moves at once, against all the others.
				if (optionModels.has(l.model_id)) continue;
				optionModels.add(l.model_id);
				const all_ = await stockDemands(l.model_id, s);
				const mine = all_.filter((d) => d.bookingId === bookingId).map((d) => ({ ...d, start: from }));
				if (!addFits(await capsOf(l.model_id, s), all_.filter((d) => d.bookingId !== bookingId), mine, now))
					return {
						ok: false as const,
						message: `${l.name} isn’t free ${then}, because of other bookings (${await holdersOf({ modelId: l.model_id }, now, s)}). Keep the pickup time, or change the gear first.`
					};
				continue;
			}
			const t: Target = l.model_id ? { modelId: l.model_id } : { kitModelId: l.kit_model_id! };
			const free = await availableFor(t, from, ret, { excludeBookingId: bookingId, now, gap: 0 }, s);
			if (free < l.qty) return { ok: false as const, message: `${l.name} isn’t free ${then}: ${free} of ${l.qty} are, because of other bookings. Keep the pickup time, or change the gear first.` };
		}
		// Handed over early, it is still charged from the pickup that was booked: that is kept. A pickup changed on purpose is the new one.
		await run(sql`UPDATE bookings SET pickup_at = ${from.toISOString()}, booked_pickup_at = ${at ? null : b.pickup_at} WHERE id = ${bookingId}`, s);
		await audit('booking_pickup_changed', 'booking', bookingId, {}, staffId, s);
		return { ok: true as const, message: at ? 'Pickup time changed.' : 'The pickup is now. Scan the labels to hand the gear over.' };
	}, s);
}

/**
 * Set how many of a model or kit model a booking holds (adds the line if it isn't there).
 * @param bookingId The booking.
 * @param t The model, option or kit model.
 * @param qty How many in all. 0 takes the line off.
 * @param allowOnce Somebody with that permission lets it through although a rule refuses, and says why.
 * @returns `refused` lists rules that may be let through; otherwise `message` is all there is to say.
 */
export async function setLine(
	bookingId: number, t: Target, qty: number, staffId: number | null, s?: Store, allowOnce?: AllowOnce
): Promise<{ ok: true } | { ok: false; message: string; refused?: RuleRefusal[] }> {
	return await immediate(async () => {
		const b = await get<{ status: BookingStatus; pickup_at: string; return_at: string }>(sql`SELECT status, pickup_at, return_at FROM bookings WHERE id = ${bookingId}`, s);
		if (!b) return { ok: false as const, message: 'That booking doesn’t exist.' };
		if (isModel(t) && optOf(t) !== null && !(await get(sql`SELECT 1 AS x FROM model_options WHERE id = ${optOf(t)} AND model_id = ${t.modelId}`, s)))
			return { ok: false as const, message: 'That option isn’t one of this model’s.' };
		const col = isModel(t) ? sql`model_id = ${t.modelId} AND coalesce(option_id, 0) = ${optOf(t) ?? 0}` : sql`kit_model_id = ${t.kitModelId}`;
		const line = await get<{ id: number; qty: number }>(sql`SELECT id, qty FROM booking_lines WHERE booking_id = ${bookingId} AND ${col}`, s);
		const locked = await beforeBookingChange(
			s,
			{ bookingId, what: 'lines', line: { modelId: isModel(t) ? t.modelId : null, optionId: optOf(t), kitModelId: isModel(t) ? null : t.kitModelId, from: Number(line?.qty ?? 0), to: qty } },
			staffId
		);
		if (locked) return { ok: false as const, message: locked };
		const outNow = line ? await openOnLine(line.id, isModel(t), s) : 0;
		// Units that went out and came back no longer hold stock, so the decision is made on what the line still
		// holds (qty - back); the line can't go below what has gone out on it (out + back).
		const back = line ? await backOnLine(line.id, s) : 0;
		if (Number.isInteger(qty) && qty < back + outNow && qty >= 0 && back > 0)
			return { ok: false as const, message: `${back + outNow} of these have gone out on this booking${outNow ? ` (${outNow} still out)` : ''}, so it can’t be fewer than that.` };
		// Other lines of this same booking for the same target can't exist (unique index), so excluding the booking is exact.
		// Only asked for when the line grows; read before deciding (it is a query).
		const free = qty - back > (line?.qty ?? 0) - back ? await availableFor(t, new Date(b.pickup_at), new Date(b.return_at), { excludeBookingId: bookingId, excludeLineId: line?.id, gap: 0 }, s) : 0;
		const d = decideSetLine({
			status: b.status,
			lineQty: (line?.qty ?? 0) - back,
			outNow,
			qty: qty - back,
			returnAt: new Date(b.return_at),
			now: new Date(),
			free: () => free
		});
		if (!d.ok) return d;
		// Settings → Rules: only more gear is asked (one allowed once may still lose some).
		if (qty > (line?.qty ?? 0)) {
			const bw = await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${bookingId}`, s);
			const now_ = await linesForRules(bookingId, s);
			const k = isModel(t) ? { modelId: t.modelId, kitModelId: null } : { modelId: null, kitModelId: t.kitModelId };
			const added = { ...k, qty: qty - (line?.qty ?? 0) };
			const broken = await checkRules(
				{ borrowerId: bw!.borrower_id, pickupAt: new Date(b.pickup_at), returnAt: new Date(b.return_at), lines: [...now_, added], added: [added], byStaff: staffId !== null },
				'lines', s
			);
			broken.push(...(await gapBroken([{ target: t, qty: qty - back }], new Date(b.pickup_at), new Date(b.return_at), { excludeBookingId: bookingId, excludeLineId: line?.id }, s)));
			const gate = await ruleGate(bookingId, 'lines', broken, staffId, allowOnce, s);
			if (gate) return gate;
		}
		if (line && qty === 0) await run(sql`DELETE FROM booking_lines WHERE id = ${line.id}`, s);
		else if (line) await run(sql`UPDATE booking_lines SET qty = ${qty} WHERE id = ${line.id}`, s);
		else if (qty > 0)
			await run(
				sql`INSERT INTO booking_lines (booking_id, model_id, kit_model_id, qty, option_id) VALUES (${bookingId}, ${isModel(t) ? t.modelId : null}, ${isModel(t) ? null : t.kitModelId}, ${qty}, ${optOf(t)})`,
				s
			);
		await audit('booking_line_set', 'booking', bookingId, { qty }, staffId, s);
		// A booking kept open only for pieces still to go out closes once they are taken off and all is back.
		await closeIfAllBack(bookingId, new Date(), s);
		return { ok: true as const };
	}, s);
}

/** Handovers on a line that are over (BACK_ON_LINE). */
export async function backOnLine(lineId: number, s?: Store): Promise<number> {
	return (await get<{ n: number }>(sql`SELECT ${BACK_ON_LINE} AS n FROM booking_lines l WHERE l.id = ${lineId}`, s))?.n ?? 0;
}

/** Units out now on a line: items for a model line, kits for a kit line. */
export async function openOnLine(lineId: number, model: boolean, s?: Store): Promise<number> {
	const r = model
		? await get<{ n: number }>(sql`SELECT (SELECT count(*) FROM assignments WHERE line_id = ${lineId} AND in_at IS NULL) + ${BULK_OUT_ON_LINE} AS n FROM booking_lines l WHERE l.id = ${lineId}`, s)
		: await get<{ n: number }>(sql`SELECT count(DISTINCT kit_id) AS n FROM assignments WHERE line_id = ${lineId} AND in_at IS NULL`, s);
	return r?.n ?? 0;
}

/**
 * Cancels a booking. One whose gear ever went out can't be: that would hide who had it.
 * @param bookingId The booking.
 * @param told Its borrower is told by whoever cancelled it, so the core doesn't email them too.
 * @returns What to say.
 */
export async function cancelBooking(bookingId: number, staffId: number | null, s?: Store, told = false): Promise<{ ok: boolean; message: string }> {
	return await immediate(async () => {
		const b = await get<{ status: BookingStatus }>(sql`SELECT status FROM bookings WHERE id = ${bookingId}`, s);
		if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
		const d = decideCancel(b.status, await everOut(bookingId, s));
		if (!d.ok) return d;
		await run(sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${bookingId}`, s);
		const aside = (await heldScans(bookingId, s)).filter((h) => h.ready);
		await run(sql`DELETE FROM held_scans WHERE booking_id = ${bookingId}`, s);
		await audit('booking_cancelled', 'booking', bookingId, told ? { told: true } : {}, staffId, s);
		const who = await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${bookingId}`, s);
		await onCommit(() => afterCancel(s, { bookingId, borrowerId: who!.borrower_id, status: 'cancelled' }, staffId));
		const back = aside.slice(0, 6).map((h) => (h.qty ? `${h.qty} ${h.label}` : h.label)).join(', ');
		return { ok: true, message: aside.length ? `Cancelled. Put back what was set aside: ${back}${aside.length > 6 ? ` and ${aside.length - 6} more` : ''}.` : 'Cancelled.' };
	}, s);
}

/**
 * Puts a cancelled booking back, as it was: cancelled by mistake, or let go because nobody came and they came after all.
 * Every rule and plugin is asked as for a new booking, and the gear must still be free. A pickup time that has passed
 * becomes now.
 * @param bookingId The booking.
 * @returns What to say, or everything that is in the way.
 */
export async function reopenBooking(bookingId: number, staffId: number | null, now = new Date(), s?: Store): Promise<{ ok: boolean; message: string }> {
	return await immediate(async () => {
		const b = await get<{ status: BookingStatus; borrower_id: number; pickup_at: string; return_at: string }>(
			sql`SELECT status, borrower_id, pickup_at, return_at FROM bookings WHERE id = ${bookingId}`, s
		);
		if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
		if (b.status !== 'cancelled') return { ok: false, message: `This booking is ${b.status}, so there is nothing to put back.` };
		const ret = new Date(b.return_at), late = new Date(b.pickup_at) < now, from = late ? now : new Date(b.pickup_at);
		if (ret <= now) return { ok: false, message: 'This booking’s return time has passed. Make a new booking instead.' };
		const lines = (await all<{ model_id: number | null; kit_model_id: number | null; option_id: number | null; qty: number }>(
			sql`SELECT model_id, kit_model_id, option_id, qty FROM booking_lines WHERE booking_id = ${bookingId} AND qty > 0 ORDER BY id`, s
		))
			.map((l) => ({ target: (l.model_id ? { modelId: l.model_id, optionId: l.option_id } : { kitModelId: l.kit_model_id! }) as Target, qty: l.qty }));
		if (!lines.length) return { ok: false, message: 'This booking has no gear on it. Make a new booking instead.' };
		// Picked up now, at the counter: opening hours have no say about that, as with one started by scanning.
		const refused = await refusalsFor({ borrowerId: b.borrower_id, pickupAt: from, returnAt: ret, lines, staffId, byScan: late, reopens: bookingId }, s);
		if (refused.length) return { ok: false, message: refused.map((r) => r.message).join(' ') };
		const short = await tooFew(lines, b.borrower_id, from, ret, s);
		if (short.length) return { ok: false, message: `It can’t be put back: ${short.map((p) => p.message).join(' ')}` };
		await run(sql`UPDATE bookings SET status = 'reserved', pickup_at = ${from.toISOString()}, booked_pickup_at = ${late ? b.pickup_at : null} WHERE id = ${bookingId}`, s);
		await audit('booking_reopened', 'booking', bookingId, {}, staffId, s);
		await onCommit(() => afterReopen(s, { bookingId, borrowerId: b.borrower_id, status: 'reserved' }, staffId));
		return { ok: true, message: late ? 'It is back. Its pickup is now.' : 'It is back, as it was.' };
	}, s);
}

/**
 * Close a booking that is waiting for the rest of its gear to go out, when no more will: everything that went out is
 * back, so it is Returned now and not at its return time.
 * @param bookingId Which one.
 * @returns What happened, in words for the page.
 */
export async function closeRest(bookingId: number, staffId: number | null, s?: Store): Promise<{ ok: boolean; message: string }> {
	return await immediate(async () => {
		const b = await get<{ status: BookingStatus }>(sql`SELECT status FROM bookings WHERE id = ${bookingId}`, s);
		if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
		if (b.status !== 'reserved' || !(await everOut(bookingId, s))) return {
			ok: false,
			message: b.status === 'out' ? 'Something is still out on this booking. Check it in first.' : 'This booking isn’t waiting for the rest of its gear.'
		};
		await run(sql`UPDATE bookings SET status = 'returned' WHERE id = ${bookingId}`, s);
		await settleEnd(bookingId, s);
		await run(sql`DELETE FROM held_scans WHERE booking_id = ${bookingId}`, s);
		await audit('booking_closed', 'booking', bookingId, {}, staffId, s);
		return { ok: true, message: 'Closed. Everything that went out is back.' };
	}, s);
}

/** A label that was scanned for a booking and waits, because a plugin asked for something first (a signature). */
export interface HeldScan {
	id: number; code: string; label: string; held_at: string; ready: boolean; line_id: number | null; option_id: number | null;
	qty: number | null
}
/** What waits on a booking, in the order it was scanned. */
export const heldScans = async (bookingId: number, s?: Store): Promise<HeldScan[]> =>
	(await all<Omit<HeldScan, 'ready'> & { ready: number }>(
		sql`SELECT id, code, label, held_at, ready, line_id, option_id, qty FROM held_scans WHERE booking_id = ${bookingId} ORDER BY id`, s
	)).map((h) => ({ ...h, ready: !!Number(h.ready), code: h.code.startsWith('#') ? '' : h.code }));

/** Items out on a booking plus counted pieces not back yet. */
export async function openOnBooking(bookingId: number, s?: Store): Promise<number> {
	return Number(
		(await get<{ n: number }>(
			sql`SELECT (SELECT count(*) FROM assignments WHERE booking_id = ${bookingId} AND in_at IS NULL)
			         + (SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) FROM bulk_moves WHERE booking_id = ${bookingId}) AS n`,
			s
		))?.n ?? 0
	);
}

/**
 * Its gear was left here and nobody has scanned it yet: the booking isn't late from now on. The gear still counts as
 * out until each piece is scanned, and is then recorded as back at this time.
 * @param bookingId The booking.
 * @param on `false` takes it back: something wasn't there after all, so what is still out is late again.
 * @returns What to say. Refused when nothing is out on it, or when it already is as asked.
 */
export async function droppedOff(bookingId: number, on: boolean, staffId: number | null, now = new Date(), s?: Store): Promise<{ ok: boolean; message: string }> {
	return await immediate(async () => {
		const b = await get<{ dropped_at: string | null; return_at: string }>(sql`SELECT dropped_at, return_at FROM bookings WHERE id = ${bookingId}`, s);
		const open = b ? await openOnBooking(bookingId, s) : 0;
		if (!b || !open) return { ok: false, message: 'Nothing is out on this booking.' };
		if (on === !!b.dropped_at) return { ok: false, message: on ? `It was dropped off already, ${whenText(b.dropped_at!)}.` : 'It isn’t marked as dropped off.' };
		await run(sql`UPDATE bookings SET dropped_at = ${on ? now.toISOString() : null} WHERE id = ${bookingId}`, s);
		await audit(on ? 'booking_dropped_off' : 'booking_not_dropped_off', 'booking', bookingId, { open }, staffId, s);
		if (on) return { ok: true, message: 'Dropped off. Scan it in when you can: each piece is recorded as back now.' };
		return { ok: true, message: new Date(b.return_at) < now ? 'What is still out is late again.' : 'What is still out is due back as before.' };
	}, s);
}

/** Has anything ever gone out on this booking? */
async function everOut(bookingId: number, s?: Store): Promise<boolean> {
	return !!(await get(sql`SELECT 1 AS x FROM bookings b WHERE b.id = ${bookingId} AND ${WENT}`, s));
}

/** Bookings waiting for the rest of their gear to go out, with all that went out back, close as Returned once they are
 *  due back (the minute job). Returns how many closed. */
export async function closeEmptyDue(now = new Date(), s?: Store): Promise<number> {
	return await immediate(async () => {
		const ids = (await all<{ id: number }>(sql`SELECT b.id FROM bookings b WHERE b.status = 'reserved' AND b.return_at <= ${now.toISOString()} AND ${WENT}`, s)).map((r) => r.id);
		for (const id of ids) {
			await run(sql`UPDATE bookings SET status = 'returned' WHERE id = ${id} AND status = 'reserved'`, s);
			await run(sql`DELETE FROM held_scans WHERE booking_id = ${id}`, s);
			await audit('booking_closed', 'booking', id, { due: true }, null, s);
		}
		return ids.length;
	}, s);
}

/** Booked pieces that have never gone out on a booking (a kit counts once each time it went out). */
export async function neverOutOnBooking(bookingId: number, s?: Store): Promise<number> {
	return Number(
		(await get<{ n: number }>(
			sql`SELECT coalesce(sum(CASE WHEN l.qty > w.went THEN l.qty - w.went ELSE 0 END), 0) AS n FROM booking_lines l
			    JOIN (SELECT l2.id, (SELECT count(*) FROM (SELECT 1 FROM assignments a WHERE a.line_id = l2.id GROUP BY coalesce(a.kit_id, -a.id), a.out_at) AS g)
			                       + (SELECT coalesce(sum(bm.qty), 0) FROM bulk_moves bm WHERE bm.line_id = l2.id AND bm.kind = 'out') AS went
			          FROM booking_lines l2 WHERE l2.booking_id = ${bookingId}) w ON w.id = l.id
			    WHERE l.booking_id = ${bookingId}`,
			s
		))?.n ?? 0
	);
}

/** A loan with no end date ends when everything is back: its return time is then the time the last piece came back, so
 *  nothing reads it as running for ever. Opened again (a check-in taken back), it has no end again. */
export async function settleEnd(bookingId: number, s?: Store): Promise<void> {
	const b = await get<{ status: BookingStatus; pickup_at: string; back: string | null }>(
		sql`SELECT b.status, b.pickup_at, (SELECT max(t) FROM (SELECT a.in_at AS t FROM assignments a WHERE a.booking_id = b.id UNION ALL SELECT m.at FROM bulk_moves m WHERE m.booking_id = b.id AND m.kind <> 'out') AS x) AS back
		    FROM bookings b WHERE b.id = ${bookingId} AND b.no_end = 1`, s
	);
	if (!b) return;
	// An end is always after the pickup, also for gear handed over early and brought straight back.
	const end = b.status !== 'returned' ? NO_END : b.back && b.back > b.pickup_at ? b.back : new Date(new Date(b.pickup_at).getTime() + 60_000).toISOString();
	await run(sql`UPDATE bookings SET return_at = ${end} WHERE id = ${bookingId}`, s);
}

/** Once everything that went out is back: Returned, or Reserved again while booked pieces are still to go out before it
 *  is due back. True when it closed (or was closed). */
export async function closeIfAllBack(bookingId: number, now: Date, s?: Store): Promise<boolean> {
	const b = await get<{ status: BookingStatus; return_at: string }>(sql`SELECT status, return_at FROM bookings WHERE id = ${bookingId}`, s);
	if (!b || (await openOnBooking(bookingId, s)) > 0) return false;
	const toGo = new Date(b.return_at) > now ? await neverOutOnBooking(bookingId, s) : 0;
	// Waiting for the rest already, and the rest was taken off it: closed as if the last piece came back now.
	const was = b.status === 'reserved' && toGo === 0 && (await everOut(bookingId, s)) ? 'out' : b.status;
	const next = statusAfterBack(was, 0, toGo);
	if (next !== b.status) {
		await run(sql`UPDATE bookings SET status = ${next} WHERE id = ${bookingId} AND status = ${b.status}`, s);
		await settleEnd(bookingId, s);
	}
	return next === 'returned';
}

/** The live bookings that hold a target, for a refusal that names them. */
export async function holdersOf(t: Target, now = new Date(), s?: Store): Promise<string> {
	const col = isModel(t) ? sql`l.model_id = ${t.modelId}` : sql`l.kit_model_id = ${t.kitModelId}`;
	const rows = await all<{ id: number; borrower: string }>(
		sql`SELECT b.id, br.name AS borrower FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN borrowers br ON br.id = b.borrower_id
		    WHERE ${col} AND l.qty > 0 AND (b.status = 'out' OR (b.status = 'reserved' AND b.return_at > ${now.toISOString()})) ORDER BY b.pickup_at, b.id`,
		s
	);
	return rows.map((r) => `#${r.id} (${r.borrower})`).join(', ');
}
