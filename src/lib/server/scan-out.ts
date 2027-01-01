// Gear going out: a scan at check-out, counted stock by number, what was got ready ahead, and a piece set aside or put back.
// One of the parts of custody.ts.
import { sql } from 'kysely';
import { all, audit, get, immediate, onCommit, run, type Store } from './db.ts';
import { findByStudentId } from './student-ids.ts';
import { isBlank } from './label-blanks.ts';
import { decideScanOutBooking, decideScanOutUnit, statusAfterOut } from '../custody-rules.ts';
import { isItemCode, looksLikeItemCode } from '../item-code.ts';
import { plainlyTag, splitTap, tagBytes } from '../tag-number.ts';
import { whenText } from '../format.ts';
import { readScan } from './item-codes.ts';
import { changeFits, decideCountOut, NO_OPTION, optionWords, pickLine } from '../stock.ts';
import type { BookingStatus } from '../types/booking.ts';
import { afterCheckout, beforeCheckout, type Refused } from './plugins.ts';
import { type Target, isModel, modelStock, lotsOf, capsOf, stockDemands } from './free-now.ts';
import { BACK_ON_LINE, OUT_ON_LINE } from './out-sql.ts';
import { setLine, backOnLine, openOnLine, type HeldScan, heldScans, holdersOf } from './booking-changes.ts';

/** Booked on a line (`l`) and never handed over yet: what a pickup is still owed. */
export const TO_GO = sql`(l.qty - ${BACK_ON_LINE} - ${OUT_ON_LINE})`;

/** `what` names the item or kit the answer is about and `rest` is what follows it, so a page can lead with the item. */
export type ScanResult =
	| {
		ok: true; message: string; gear?: { itemIds: number[]; kitId: number | null }; tone?: 'ok' | 'info'; what?: string; rest?: string;
		borrower?: string; itemId?: number; again?: boolean
	}
	| {
		ok: false; message: string; held?: boolean; action?: { label: string; href: string };
		addable?: { target: Target; name: string; more: boolean };
		elsewhere?: { bookingId: number; borrower: string; /** Not out: set aside for that booking. */ aside?: true };
		count?: { line: number; option: number | null; out: number; name: string }
	};

interface FoundItem {
	kind: 'item'; id: number; code: string; status: string; kit_id: number | null; model_id: number; model: string; kit_code: string | null;
	kit_name: string | null; option_id: number | null; option: string | null; label: string
}
interface FoundKit { kind: 'kit'; id: number; code: string; status: string; kit_model_id: number; name: string }
/** The label of a counted model, or of one of its options. */
interface FoundBulk { kind: 'bulk'; code: string; model_id: number; model: string; option_id: number | null; option: string | null; label: string }

/**
 * What has this code: an item, a kit, or counted stock. Case is ignored.
 * @param code The code on its label.
 * @returns What it is, or null when nothing here has it.
 */
export async function lookup(code: string, s?: Store): Promise<FoundItem | FoundKit | FoundBulk | null> {
	const item = await get<Omit<FoundItem, 'kind'>>(
		sql`SELECT i.id, i.code, i.status, i.kit_id, i.model_id, m.name AS model, k.code AS kit_code, k.name AS kit_name, i.option_id, o.name AS option, m.option_label AS label
		    FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN model_options o ON o.id = i.option_id WHERE upper(i.code) = upper(${code})`,
		s
	);
	if (item) return { kind: 'item', ...item };
	const kit = await get<Omit<FoundKit, 'kind'>>(sql`SELECT id, code, status, kit_model_id, name FROM kits WHERE upper(code) = upper(${code})`, s);
	if (kit) return { kind: 'kit', ...kit };
	const bulk = await get<Omit<FoundBulk, 'kind'>>(
		sql`SELECT m.code, m.id AS model_id, m.name AS model, NULL AS option_id, NULL AS option, m.option_label AS label FROM models m WHERE m.tracking = 'bulk' AND upper(m.code) = upper(${code})
		    UNION ALL
		    SELECT o.code, m.id AS model_id, m.name AS model, o.id AS option_id, o.name AS option, m.option_label AS label FROM model_options o JOIN models m ON m.id = o.model_id
		    WHERE m.tracking = 'bulk' AND upper(o.code) = upper(${code})
		    UNION ALL
		    SELECT c.code, m.id AS model_id, m.name AS model, o.id AS option_id, o.name AS option, m.option_label AS label FROM model_codes c JOIN models m ON m.id = c.model_id LEFT JOIN model_options o ON o.id = c.option_id
		    WHERE m.tracking = 'bulk' AND c.code = upper(${code})`,
		s
	);
	return bulk ? { kind: 'bulk', ...bulk, option_id: bulk.option_id === null ? null : Number(bulk.option_id) } : null;
}

/** What a code is, as a scan reads it (its own label or an item's other codes). Read only: nothing goes out or comes back. */
export async function findByCode(raw: string, s?: Store): Promise<{ kind: 'item' | 'kit' | 'model'; id: number; optionId: number | null } | null> {
	const code = await readScan(raw, s);
	const f = code ? await lookup(code, s) : null;
	if (!f) return null;
	return f.kind === 'bulk' ? { kind: 'model', id: f.model_id, optionId: f.option_id } : { kind: f.kind, id: f.id, optionId: f.kind === 'item' ? f.option_id : null };
}

/** "Prime lens (Mount: PL)", or the model's name alone for stock with no option. */
export const unitName = (model: string, label: string, option: string | null) => (option ? `${model} (${optionWords(label, option)})` : model);

/** The lines of a model on a booking, each with how many more can go out on it. Labels waiting to go out (held by a
 *  plugin) take their places first, as pickLine would place them. */
async function lineRooms(bookingId: number, modelId: number, except: string, s?: Store): Promise<Array<{
	id: number; option: number | null; room: number; qty: number; open: number; back: number; waiting: number
}>> {
	const lines = await all<{ id: number; qty: number; option_id: number | null }>(
		sql`SELECT id, qty, option_id FROM booking_lines WHERE booking_id = ${bookingId} AND model_id = ${modelId} ORDER BY id`, s
	);
	const rooms = [];
	for (const l of lines) {
		const open = await openOnLine(l.id, true, s);
		const back = await backOnLine(l.id, s);
		rooms.push({ id: l.id, option: l.option_id ?? null, qty: l.qty, open, back, waiting: 0, room: l.qty - open - back });
	}
	const held = await all<{ b: number }>(
		sql`SELECT coalesce(i.option_id, 0) AS b FROM held_scans h JOIN items i ON upper(i.code) = upper(h.code)
		    WHERE h.booking_id = ${bookingId} AND i.model_id = ${modelId} AND i.kit_id IS NULL AND h.code <> ${except} ORDER BY h.id`,
		s
	);
	for (const h of held) {
		const p = pickLine(rooms, Number(h.b));
		if (!p.ok) continue;
		const r = rooms.find((x) => x.id === p.line.id)!;
		r.room--;
		r.waiting++;
	}
	return rooms;
}

/** Names of options by id, for a refusal. */
async function optionNames(ids: number[], s?: Store): Promise<string> {
	if (!ids.length) return '';
	const rows = await all<{ name: string; label: string }>(
		sql`SELECT o.name, m.option_label AS label FROM model_options o JOIN models m ON m.id = o.model_id WHERE o.id IN (${sql.join(ids)}) ORDER BY o.name`,
		s
	);
	return rows.map((r) => optionWords(r.label, r.name)).join(' or ');
}

/** An "any option" line taking `n` more of one bucket: would every line of the model still fit? (The pieces of an
 *  any line that went out stay in their bucket; taking the last PL lens can leave a PL booking short.) */
async function anyTakeProblem(modelId: number, lineId: number, bucket: number, n: number, name: string, now: Date, s?: Store, lent?: boolean): Promise<string | null> {
	const demands = await stockDemands(modelId, s);
	const caps = await capsOf(modelId, s);
	const after = demands.map((d) => (d.lineId === lineId ? { ...d, fixed: { ...(d.fixed ?? {}), [bucket]: (d.fixed?.[bucket] ?? 0) + n } } : d));
	if (changeFits({ caps, demands }, { caps, demands: after }, now)) return null;
	// Stock lent for a time (a subrental): a lent piece only goes out on a booking inside its dates, and an own piece
	// can't go where a booking outside those dates needs it.
	if (lent !== undefined)
		return bucket < 0
			? `${name} is lent to you for set dates (a subrental), and this booking runs outside them, or taking it would leave other bookings short (${await holdersOf({ modelId }, now, s)}). Scan one of your own instead.`
			: `Taking ${name} now would leave a booking that runs past the subrental’s dates without one (${await holdersOf({ modelId }, now, s)}). Scan a subrented one instead.`;
	return `Taking ${name} now would leave other bookings short (${await holdersOf({ modelId }, now, s)}). Take one with another ${(await modelStock(modelId, s))?.label.trim().toLowerCase() || 'option'} instead.`;
}

/** Nothing has this label: why, in words. Somebody's ID card held under the scanner by mistake is said as that, and what
 *  was scanned is never repeated (opencinecheck.com/docs/hosting/student-ids). */
export async function unknown(code: string, raw: string, s?: Store): Promise<string> {
	const tap = splitTap(raw);
	const said = tap ? tap.number : raw.trim();
	if (said && (await findByStudentId(said, s))) return ID_CARD;
	if (await isBlank(code, s)) return `${code} is a blank label: it isn’t on any gear yet. Add the gear first, and scan this label there.`;
	return noSuch(code, !!tap);
}
/** What the scan box says to a person's card, so a card is never looked for among the gear. */
export const ID_CARD = 'That is somebody’s ID card, not gear. Scan the label on the gear.';
function noSuch(code: string, tapped = false): string {
	if (!code) return 'Nothing was scanned.';
	if (looksLikeItemCode(code) && !isItemCode(code)) return `${code} doesn’t look like one of our codes. A character may have been misread: scan it again or type it carefully.`;
	if (plainlyTag(code) || (tapped && tagBytes(code))) return `No item or kit has the tag ${code}. Add it on the page of the gear it is on.`;
	return `No item or kit has the code ${code}.`;
}

async function whereOut(itemId: number, s?: Store) {
	return await get<{ booking_id: number; borrower: string; assignment_id: number }>(
		sql`SELECT a.booking_id, br.name AS borrower, a.id AS assignment_id FROM assignments a JOIN bookings b ON b.id = a.booking_id
		    JOIN borrowers br ON br.id = b.borrower_id WHERE a.item_id = ${itemId} AND a.in_at IS NULL`,
		s
	);
}

const STATUS_PHRASE: Record<string, string> = { maintenance: 'in maintenance', retired: 'retired', lost: 'lost' };

/**
 * Scan an item's or kit's label to hand it over on this booking.
 * @param bookingId The booking it goes out on.
 * @param raw What the scanner typed: a label's code, another code of the item, or a link with the code in it.
 * @returns `ok` with what went out and how many are still to go. Refused: why, in words. `held` when a plugin wants
 *   something first (a signature) and the scan waits for it; `addable` when all that is missing is a line for it on the
 *   booking.
 */
export async function scanOut(bookingId: number, raw: string, staffId: number | null, now = new Date(), s?: Store): Promise<ScanResult> {
	return await scanFor(false, bookingId, raw, staffId, now, s);
}

/** A label handed over on a booking (`ready` false), or only set aside for it: the same checks, asked for its pickup. */
async function scanFor(ready: boolean, bookingId: number, raw: string, staffId: number | null, at: Date, s?: Store): Promise<ScanResult> {
	const code = await readScan(raw, s);
	return await immediate(async () => {
		const b = await get<{ status: BookingStatus; pickup_at: string; return_at: string; borrower_id: number }>(
			sql`SELECT status, pickup_at, return_at, borrower_id FROM bookings WHERE id = ${bookingId}`, s
		);
		if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
		const now = ready ? laterOf(at, new Date(b.pickup_at)) : at;
		const okBooking = decideScanOutBooking({ status: b.status, pickupAt: new Date(b.pickup_at), returnAt: new Date(b.return_at), now });
		if (!okBooking.ok) return okBooking;
		const found = await lookup(code, s);
		if (!found) return { ok: false, message: await unknown(code, raw, s) };

		if (found.kind === 'bulk') return await bulkOut(bookingId, b, found, null, null, staffId, now, s, ready);

		// Set aside for somebody else: said before it goes, with whose it is.
		const kept = await setAsideFor(found.code, bookingId, s);
		if (kept) return {
			ok: false,
			message: `${found.kind === 'item' ? found.model : `The kit ${found.name}`} (${found.code}) is set aside for booking #${kept.booking_id}, for ${kept.borrower}, ${whenText(kept.pickup_at)}. Take another one if you can.`,
			elsewhere: { bookingId: kept.booking_id, borrower: kept.borrower, aside: true }
		};

		if (found.kind === 'item') {
			const elsewhere = found.kit_id || found.status !== 'in_service' ? undefined : await whereOut(found.id, s);
			const bucket = found.option_id ?? NO_OPTION;
			const rooms = found.kit_id ? [] : await lineRooms(bookingId, found.model_id, found.code, s);
			const pick = pickLine(rooms, bucket);
			// The line this item goes on, or the one a refusal talks about.
			const shown = pick.ok ? rooms.find((r) => r.id === pick.line.id)! : (rooms.find((r) => r.option === (found.option_id ?? null)) ?? rooms.find((r) => r.option === null) ?? rooms[0]);
			const line = shown ? { id: shown.id, qty: shown.qty } : null;
			const n = shown?.open ?? 0;
			const back = shown?.back ?? 0;
			const waiting = shown?.waiting ?? 0;
			const wrongOption = !pick.ok && pick.why === 'wrong_option';
			const d = decideScanOutUnit({
				bookingId, kind: 'item', inKit: !!found.kit_id, inService: found.status === 'in_service', openOn: elsewhere?.booking_id ?? null,
				line: found.kit_id ? null : wrongOption ? { qty: 1 } : line, outOnLine: wrongOption ? 0 : n + back + waiting
			});
			if (d.ok && wrongOption) {
				const has = found.option ? `is ${optionWords(found.label, found.option)}` : `has no ${(found.label.trim() || 'option').toLowerCase()} set`;
				return { ok: false, message: `${found.model} (${found.code}) ${has}, but this booking asks for ${await optionNames(pick.wanted ?? [], s)}. Scan one of those instead.` };
			}
			const lots = found.kit_id ? [] : await lotsOf(found.model_id, s);
			if (d.ok && pick.ok && (lots.length > 0 || (pick.line.option === null && (await modelStock(found.model_id, s))!.options > 0))) {
				const take = lots.find((l) => l.items.has(found.id))?.bucket ?? bucket;
				const p = await anyTakeProblem(found.model_id, pick.line.id, take, 1, `${unitName(found.model, found.label, found.option)} (${found.code})`, now, s, lots.length ? take < 0 : undefined);
				if (p) return { ok: false, message: p };
			}
			if (!d.ok) {
				const words: Record<string, string> = {
					in_kit: `${found.model} (${found.code}) is part of the kit ${found.kit_name} (${found.kit_code}). Scan the kit’s label instead.`,
					not_in_service: `${found.model} (${found.code}) is ${STATUS_PHRASE[found.status]}, not in service, so it can’t go out.`,
					already_here: `${found.model} (${found.code}) is already out on this booking.`,
					elsewhere: `${found.model} (${found.code}) is out on booking #${elsewhere?.booking_id} with ${elsewhere?.borrower}. It has to be checked in first.`,
					not_on_booking: `${found.model} isn’t on this booking. Add it to the booking first if it should go out.`,
					line_full: waiting && line?.qty === 1
						? `This booking needs 1 ${found.model}, and it is already waiting to go out.`
						: waiting
							? `All ${line?.qty} ${found.model} on this booking are out or waiting to go out (${waiting} waiting).`
							: back
								? `All ${line?.qty} ${found.model} on this booking have gone out (${back} came back).`
								: line?.qty === 1 ? `The 1 ${found.model} on this booking is already out.` : `All ${line?.qty} ${found.model} on this booking are already out.`
				};
				const roomOnly = d.why === 'not_on_booking' || d.why === 'line_full';
				return {
					ok: false, message: words[d.why],
					...(roomOnly ? { addable: { target: { modelId: found.model_id, optionId: found.option_id }, name: unitName(found.model, found.label, found.option), more: d.why === 'line_full' } } : {}),
					...(d.why === 'elsewhere' && elsewhere ? { elsewhere: { bookingId: elsewhere.booking_id, borrower: elsewhere.borrower } } : {})
				};
			}
			if (!line) return { ok: false, message: 'This booking has no line for it.' };
			if (ready) return await setAside(bookingId, found.code, `${unitName(found.model, found.label, found.option)} (${found.code})`, staffId, at, s);
			// Plugins' beforeCheckout hooks (src/lib/plugin-api.md); a refusal returns before the write.
			const why = await beforeCheckout(s, { bookingId, itemId: found.id, itemCode: found.code, modelId: found.model_id, kitId: null, optionId: found.option_id }, staffId);
			if (why) return await refusedBy(why, bookingId, found.code, `${found.model} (${found.code})`, staffId, now, s);
			await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, out_at, out_by) VALUES (${bookingId}, ${line.id}, ${found.id}, ${now.toISOString()}, ${staffId})`, s);
			await run(sql`DELETE FROM held_scans WHERE booking_id = ${bookingId} AND code = ${found.code}`, s);
			if (statusAfterOut(b.status) !== b.status) await run(sql`UPDATE bookings SET status = ${statusAfterOut(b.status)} WHERE id = ${bookingId}`, s);
			await audit('scan_out', 'booking', bookingId, { item: found.id }, staffId, s);
			const ev = { bookingId, borrowerId: b.borrower_id, itemId: found.id, itemCode: found.code, modelId: found.model_id, kitId: null, optionId: found.option_id };
			await onCommit(() => afterCheckout(s, ev, staffId));
			const nm = unitName(found.model, found.label, found.option);
			return {
				ok: true, message: `Checked out: ${nm} (${found.code}). ${n + 1} of ${line.qty} out.`, what: `${nm} (${found.code})`,
				rest: `${n + 1} of ${line.qty} out.`, gear: { itemIds: [found.id], kitId: null }
			};
		}

		// A kit: every item in it goes out together, each with its own assignment.
		const items = await all<{ id: number; code: string; status: string; model: string; model_id: number }>(
			sql`SELECT i.id, i.code, i.status, m.name AS model, i.model_id FROM items i JOIN models m ON m.id = i.model_id WHERE i.kit_id = ${found.id} AND i.status NOT IN ('retired', 'lost') ORDER BY m.name`,
			s
		);
		const where: Array<Awaited<ReturnType<typeof whereOut>>> = [];
		for (const it of items) where.push(await whereOut(it.id, s));
		const line = await get<{ id: number; qty: number }>(sql`SELECT id, qty FROM booking_lines WHERE booking_id = ${bookingId} AND kit_model_id = ${found.kit_model_id}`, s);
		const n = line ? await openOnLine(line.id, false, s) : 0;
		const back = line ? await backOnLine(line.id, s) : 0;
		const waiting = await heldOn(bookingId, { kitModelId: found.kit_model_id }, found.code, s);
		const d = decideScanOutUnit({
			bookingId,
			kind: 'kit',
			inService: found.status === 'in_service',
			openOn: null,
			pieces: items.map((it, i) => ({ inService: it.status === 'in_service', openOn: where[i]?.booking_id ?? null })),
			line: line ?? null,
			outOnLine: n + back + waiting
		});
		if (!d.ok) {
			const it = d.index !== undefined ? items[d.index] : undefined;
			const el = d.index !== undefined ? where[d.index] : undefined;
			const words: Record<string, string> = {
				not_in_service: `The kit ${found.name} (${found.code}) is ${STATUS_PHRASE[found.status]}, not in service, so it can’t go out.`,
				empty_kit: `The kit ${found.name} (${found.code}) has nothing in it.`,
				piece_not_in_service: `${it?.model} (${it?.code}) in the kit ${found.name} is ${STATUS_PHRASE[it?.status ?? '']}. Take it out of the kit or put it back in service first.`,
				piece_elsewhere: `${it?.model} (${it?.code}) from the kit ${found.name} is out on booking #${el?.booking_id} with ${el?.borrower}. It has to be checked in first.`,
				not_on_booking: `The kit ${found.name} isn’t on this booking. Add its kit type to the booking first if it should go out.`,
				line_full: waiting && line?.qty === 1
					? 'This booking needs 1 kit of this kind, and it is already waiting to go out.'
					: waiting
						? `All ${line?.qty} kits of this kind on this booking are out or waiting to go out (${waiting} waiting).`
						: back
							? `All ${line?.qty} kits of this kind on this booking have gone out (${back} came back).`
							: line?.qty === 1 ? `The 1 kit of this kind on this booking is already out.` : `All ${line?.qty} kits of this kind on this booking are already out.`
			};
			const roomOnly = d.why === 'not_on_booking' || d.why === 'line_full';
			return { ok: false, message: words[d.why], ...(roomOnly ? { addable: { target: { kitModelId: found.kit_model_id }, name: `the kit ${found.name}`, more: d.why === 'line_full' } } : {}) };
		}
		if (!line) return { ok: false, message: 'This booking has no line for it.' };
		if (ready) return await setAside(bookingId, found.code, `The kit ${found.name} (${found.code})`, staffId, at, s);
		for (const it of items) {
			const why = await beforeCheckout(s, { bookingId, itemId: it.id, itemCode: it.code, modelId: it.model_id, kitId: found.id }, staffId);
			if (why) return await refusedBy(why, bookingId, found.code, `The kit ${found.name} (${found.code})`, staffId, now, s);
		}
		await run(sql`DELETE FROM held_scans WHERE booking_id = ${bookingId} AND code = ${found.code}`, s);
		for (const it of items)
			await run(sql`INSERT INTO assignments (booking_id, line_id, item_id, kit_id, out_at, out_by) VALUES (${bookingId}, ${line.id}, ${it.id}, ${found.id}, ${now.toISOString()}, ${staffId})`, s);
		if (statusAfterOut(b.status) !== b.status) await run(sql`UPDATE bookings SET status = ${statusAfterOut(b.status)} WHERE id = ${bookingId}`, s);
		await audit('scan_out', 'booking', bookingId, { kit: found.id, items: items.length }, staffId, s);
		for (const it of items) {
			const ev = { bookingId, borrowerId: b.borrower_id, itemId: it.id, itemCode: it.code, modelId: it.model_id, kitId: found.id };
			await onCommit(() => afterCheckout(s, ev, staffId));
		}
		return {
			ok: true, message: `Checked out: kit ${found.name} (${found.code}) with ${items.length} items. ${n + 1} of ${line.qty} kits out.`,
			what: `The kit ${found.name} (${found.code})`, rest: `${items.length} items. ${n + 1} of ${line.qty} kits out.`,
			gear: { itemIds: items.map((i) => i.id), kitId: found.id }
		};
	}, s);
}

/** Counted stock in one bucket out on any booking now (its moves add up to what is still out). */
export async function bulkOutNow(modelId: number, bucket: number, s?: Store): Promise<number> {
	return Number((await get<{ n: number }>(
		sql`SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) AS n FROM bulk_moves WHERE model_id = ${modelId} AND coalesce(option_id, 0) = ${bucket}`,
		s
	))?.n ?? 0);
}

/** Hand over counted pieces on a booking, inside the caller's transaction: the label of the model or of one of its
 *  options was scanned (everything still to go on its line goes), or staff counted `qty` out on a line. */
async function bulkOut(
	bookingId: number,
	b: { status: BookingStatus; borrower_id: number },
	found: FoundBulk,
	lineId: number | null,
	qty: number | null,
	staffId: number | null,
	now: Date,
	s?: Store,
	ready = false
): Promise<ScanResult> {
	const bucket = found.option_id ?? NO_OPTION;
	const name = unitName(found.model, found.label, found.option);
	const rooms = await lineRooms(bookingId, found.model_id, found.code, s);
	let line: (typeof rooms)[number] | undefined;
	if (lineId !== null) {
		line = rooms.find((r) => r.id === lineId);
		if (!line) return { ok: false, message: `${found.model} isn’t on this booking.` };
		if (line.option !== null && line.option !== bucket) return {
			ok: false,
			message: `This line is for ${await optionNames([line.option], s)}, not ${found.option ? optionWords(found.label, found.option) : 'pieces with no option'}.`
		};
	} else {
		const pick = pickLine(rooms, bucket);
		if (!pick.ok) {
			if (pick.why === 'not_on_booking') return { ok: false, message: `${found.model} isn’t on this booking. Add it to the booking first if it should go out.` };
			if (pick.why === 'wrong_option') return { ok: false, message: `This is the label for ${name}, but this booking asks for ${await optionNames(pick.wanted ?? [], s)}. Scan that label instead.` };
			return { ok: false, message: `Every ${found.model} on this booking has gone out.` };
		}
		line = rooms.find((r) => r.id === pick.line.id)!;
	}
	const n = qty ?? line.room;
	const d = decideCountOut({ qty: n, toGo: line.room, name: found.model });
	if (!d.ok) return d;
	const shelf = ((await capsOf(found.model_id, s))[bucket] ?? 0) - (await bulkOutNow(found.model_id, bucket, s));
	if (n > shelf) return { ok: false, message: `Only ${Math.max(0, shelf)} ${name} ${shelf === 1 ? 'is' : 'are'} on the shelf now: the rest are out or in repair.` };
	if (line.option === null && (await modelStock(found.model_id, s))!.options > 0) {
		const p = await anyTakeProblem(found.model_id, line.id, bucket, n, `${n} ${name}`, now, s);
		if (p) return { ok: false, message: p };
	}
	const counted = { line: line.id, option: found.option_id, qty: n };
	if (ready) return await setAside(bookingId, found.code ?? '', name, staffId, new Date(), s, counted);
	const why = await beforeCheckout(s, { bookingId, itemId: 0, itemCode: found.code ?? '', modelId: found.model_id, kitId: null, qty: n, optionId: found.option_id }, staffId);
	if (why) return await refusedBy(why, bookingId, found.code ?? '', name, staffId, now, s, counted);
	await run(
		sql`INSERT INTO bulk_moves (booking_id, line_id, model_id, option_id, kind, qty, at, staff_id) VALUES (${bookingId}, ${line.id}, ${found.model_id}, ${found.option_id}, 'out', ${n}, ${now.toISOString()}, ${staffId})`,
		s
	);
	await run(sql`DELETE FROM held_scans WHERE booking_id = ${bookingId} AND ((line_id = ${line.id} AND coalesce(option_id, 0) = ${bucket}) OR (line_id IS NULL AND code = ${found.code || '-'}))`, s);
	if (statusAfterOut(b.status) !== b.status) await run(sql`UPDATE bookings SET status = ${statusAfterOut(b.status)} WHERE id = ${bookingId}`, s);
	await audit('count_out', 'booking', bookingId, { model: found.model_id, qty: n }, staffId, s);
	const ev = { bookingId, borrowerId: b.borrower_id, itemId: 0, itemCode: found.code ?? '', modelId: found.model_id, kitId: null, qty: n, optionId: found.option_id };
	await onCommit(() => afterCheckout(s, ev, staffId));
	const outNow = line.qty - line.room + n;
	return { ok: true, message: `Checked out: ${n} ${name}. ${outNow} of ${line.qty} out.`, what: `${n} ${name}`, rest: `${outNow} of ${line.qty} out.` };
}

/** What a counted line can be: its model's label and options, for the booking page's forms. */
async function bulkFound(lineId: number, optionId: number | null, s?: Store): Promise<{ found: FoundBulk; lineOption: number | null } | { error: string }> {
	const l = await get<{ model_id: number | null; option_id: number | null; tracking: string; model: string; label: string; code: string | null }>(
		sql`SELECT l.model_id, l.option_id, m.tracking, m.name AS model, m.option_label AS label, m.code FROM booking_lines l JOIN models m ON m.id = l.model_id WHERE l.id = ${lineId}`,
		s
	);
	if (!l || l.tracking !== 'bulk') return { error: 'That line isn’t counted stock.' };
	const opt = l.option_id ?? optionId;
	if (l.option_id !== null && optionId !== null && optionId !== l.option_id) return { error: 'This line is for another option.' };
	if (opt === null) {
		const has = await get<{ n: number }>(sql`SELECT count(*) AS n FROM model_options WHERE model_id = ${l.model_id}`, s);
		const onHand = await get<{ on_hand: number }>(sql`SELECT on_hand FROM models WHERE id = ${l.model_id}`, s);
		if (Number(has?.n) > 0 && !onHand?.on_hand) return { error: `Choose which ${l.label.trim().toLowerCase() || 'option'} went out.` };
		return { found: { kind: 'bulk', code: l.code ?? '', model_id: l.model_id!, model: l.model, option_id: null, option: null, label: l.label }, lineOption: l.option_id };
	}
	const o = await get<{ name: string; code: string | null }>(sql`SELECT name, code FROM model_options WHERE id = ${opt} AND model_id = ${l.model_id}`, s);
	if (!o) return { error: 'That option isn’t one of this model’s.' };
	return { found: { kind: 'bulk', code: o.code ?? '', model_id: l.model_id!, model: l.model, option_id: opt, option: o.name, label: l.label }, lineOption: l.option_id };
}

/** Count pieces of counted stock out on a line (part of what is booked is fine: the rest can go later). For an
 *  "any option" line, `optionId` says which option went (null: pieces with no option). */
export async function countOut(bookingId: number, lineId: number, qty: number, optionId: number | null, staffId: number | null, now = new Date(), s?: Store): Promise<ScanResult> {
	return await countFor(false, bookingId, lineId, qty, optionId, staffId, now, s);
}
async function countFor(ready: boolean, bookingId: number, lineId: number, qty: number, optionId: number | null, staffId: number | null, at: Date, s?: Store): Promise<ScanResult> {
	return await immediate(async () => {
		const b = await get<{ status: BookingStatus; pickup_at: string; return_at: string; borrower_id: number }>(
			sql`SELECT status, pickup_at, return_at, borrower_id FROM bookings WHERE id = ${bookingId}`, s
		);
		if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
		const now = ready ? laterOf(at, new Date(b.pickup_at)) : at;
		const okBooking = decideScanOutBooking({ status: b.status, pickupAt: new Date(b.pickup_at), returnAt: new Date(b.return_at), now });
		if (!okBooking.ok) return okBooking;
		const f = await bulkFound(lineId, optionId, s);
		if ('error' in f) return { ok: false, message: f.error };
		return await bulkOut(bookingId, b, f.found, lineId, qty, staffId, now, s, ready);
	}, s);
}

/** What of a counted line is out now, by bucket. */
export async function bulkOutOnLine(lineId: number, s?: Store): Promise<Record<number, number>> {
	const out: Record<number, number> = {};
	for (const r of await all<{ b: number; n: number }>(
		sql`SELECT coalesce(option_id, 0) AS b, sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END) AS n FROM bulk_moves WHERE line_id = ${lineId} GROUP BY coalesce(option_id, 0)`,
		s
	))
		if (Number(r.n) > 0) out[Number(r.b)] = Number(r.n);
	return out;
}

/** A plugin refused the handover. A wait (hold) keeps the label on the booking, inside the same transaction. */
async function refusedBy(why: Refused, bookingId: number, code: string, label: string, staffId: number | null, now: Date, s?: Store, counted?: Counted): Promise<ScanResult> {
	if (!why.hold) return { ok: false, message: why.reason, action: why.action };
	const kept = await heldCode(bookingId, code, counted, s);
	// What was set aside stays set aside: a plugin that is switched off never takes it off the list.
	const was = await get<{ ready: number }>(sql`SELECT ready FROM held_scans WHERE booking_id = ${bookingId} AND code = ${kept}`, s);
	if (!was || (counted && !Number(was.ready))) await hold(bookingId, kept, label, { plugin: why.plugin ?? null, ready: 0, counted }, staffId, now, s);
	return { ok: false, message: why.reason, held: true, action: why.action };
}

/** Labels of this model (or kit type) waiting to go out on the booking, not counting `except` (the one in hand).
 *  A waiting label takes a place on its line, so a second scan of the same model asks for one more, never doubles up. */
async function heldOn(bookingId: number, t: Target, except: string, s?: Store): Promise<number> {
	const q = isModel(t)
		? sql`SELECT count(*) AS n FROM held_scans h JOIN items i ON i.code = h.code WHERE h.booking_id = ${bookingId} AND i.model_id = ${t.modelId} AND i.kit_id IS NULL AND h.code <> ${except}`
		: sql`SELECT count(*) AS n FROM held_scans h JOIN kits k ON k.code = h.code WHERE h.booking_id = ${bookingId} AND k.kit_model_id = ${t.kitModelId} AND h.code <> ${except}`;
	return (await get<{ n: number }>(q, s))?.n ?? 0;
}

type Counted = { line: number; option: number | null; qty: number };
/** The code a row is kept under: the label's own. Counted stock without one, or whose label another line of this booking
 *  waits under, is kept under its line, which no label reads like. */
async function heldCode(bookingId: number, code: string, counted: Counted | undefined, s?: Store): Promise<string> {
	if (!counted) return code;
	const other = code ? await get(sql`SELECT 1 AS x FROM held_scans WHERE booking_id = ${bookingId} AND code = ${code} AND line_id IS NOT NULL AND line_id <> ${counted.line}`, s) : true;
	return other ? `#${counted.line}/${counted.option ?? 0}` : code;
}
const hold = (bookingId: number, code: string, label: string, o: { plugin: string | null; ready: 0 | 1; counted?: Counted }, staffId: number | null, now: Date, s?: Store) =>
	run(
		sql`INSERT INTO held_scans (booking_id, code, label, held_at, held_by, plugin, ready, line_id, option_id, qty)
		    VALUES (${bookingId}, ${code}, ${label}, ${now.toISOString()}, ${staffId}, ${o.plugin}, ${o.ready}, ${o.counted?.line ?? null}, ${o.counted?.option ?? null}, ${o.counted?.qty ?? null})
		    ON CONFLICT(booking_id, code) DO UPDATE SET ready = ${o.ready}, plugin = ${o.plugin}, line_id = ${o.counted?.line ?? null}, option_id = ${o.counted?.option ?? null}, qty = ${o.counted?.qty ?? null}`,
		s
	);
const laterOf = (a: Date, b: Date) => (a > b ? a : b);

/** The other booking a label is set aside for, while that booking is still to be picked up (0: any booking). */
export async function setAsideFor(code: string, bookingId = 0, s?: Store) {
	return await get<{ booking_id: number; borrower: string; pickup_at: string }>(
		sql`SELECT h.booking_id, w.name AS borrower, b.pickup_at FROM held_scans h JOIN bookings b ON b.id = h.booking_id JOIN borrowers w ON w.id = b.borrower_id
		    WHERE h.code = ${code} AND h.ready = 1 AND h.booking_id <> ${bookingId} AND b.status IN ('reserved', 'out') ORDER BY h.id LIMIT 1`,
		s
	);
}

/** How much of each booking is set aside, and how much is still to go out on it (what is set aside included). A booking
 *  with nothing set aside isn't there. */
export async function readyOn(bookingIds: readonly number[], s?: Store): Promise<Map<number, { ready: number; toGo: number }>> {
	if (!bookingIds.length) return new Map();
	const rows = await all<{ id: number; ready: number; to_go: number }>(
		sql`SELECT h.booking_id AS id, sum(coalesce(h.qty, 1)) AS ready, (SELECT coalesce(sum(CASE WHEN ${TO_GO} > 0 THEN ${TO_GO} ELSE 0 END), 0) FROM booking_lines l WHERE l.booking_id = h.booking_id) AS to_go
		    FROM held_scans h WHERE h.ready = 1 AND h.booking_id IN (${sql.join(bookingIds.map(Number))}) GROUP BY h.booking_id`,
		s
	);
	return new Map(rows.map((r) => [Number(r.id), { ready: Number(r.ready), toGo: Number(r.to_go) }]));
}

/** Puts one label (or a number of counted pieces) on a booking's list of what is ready, inside the caller's transaction. */
async function setAside(bookingId: number, code: string, label: string, staffId: number | null, now: Date, s?: Store, counted?: Counted): Promise<ScanResult> {
	const kept = await heldCode(bookingId, code, counted, s);
	const was = await get<{ ready: number; qty: number | null }>(sql`SELECT ready, qty FROM held_scans WHERE booking_id = ${bookingId} AND code = ${kept}`, s);
	const what = counted ? `${counted.qty} ${label}` : label;
	if (was && Number(was.ready) && (was.qty ?? 0) === (counted?.qty ?? 0)) return {
		ok: true, tone: 'info', message: `${what} ${counted && counted.qty > 1 ? 'are' : 'is'} set aside already.`, what,
		rest: 'Set aside already.'
	};
	const before = (await readyOn([bookingId], s)).get(bookingId);
	await hold(bookingId, kept, label, { plugin: null, ready: 1, counted }, staffId, now, s);
	const { ready, toGo } = (await readyOn([bookingId], s)).get(bookingId)!;
	await audit('gear_set_aside', 'booking', bookingId, { label: what }, staffId, s);
	// Said once for each time it becomes complete, however many pieces it took.
	if (ready >= toGo && (before?.ready ?? 0) < toGo) await audit('booking_ready', 'booking', bookingId, { pieces: ready }, staffId, s);
	const rest = ready >= toGo ? 'Everything is ready.' : `${ready} of ${toGo} ready.`;
	return { ok: true, message: `Set aside: ${what}. ${rest}`, what, rest };
}

/**
 * Gets gear ready before its pickup: scans a label for a booking without handing it over. Every check of a checkout is
 * made for the pickup time, but no plugin is asked yet (a signature comes at the pickup). Until then nobody else can
 * take that piece without being told whose it is.
 * @param bookingId The booking.
 * @param raw What the scanner typed. Counted stock's label sets aside all that is still to go on its line.
 * @returns What was set aside and how much is ready. Refused as `scanOut` is.
 */
export async function getReady(bookingId: number, raw: string, staffId: number | null, now = new Date(), s?: Store): Promise<ScanResult> {
	return await scanFor(true, bookingId, raw, staffId, now, s);
}
/** Sets aside `qty` counted pieces on a booking's line. Said again with another number, that number stands. */
export async function countReady(bookingId: number, lineId: number, qty: number, optionId: number | null, staffId: number | null, now = new Date(), s?: Store): Promise<ScanResult> {
	return await countFor(true, bookingId, lineId, qty, optionId, staffId, now, s);
}

/**
 * Each waiting label with what it still waits for now (the first plugin hold on that piece alone), or null when
 * nothing holds it any more: a hold about other gear on the booking (a certification for the camera) never keeps a
 * tripod waiting. Asks the plugins only; nothing is written.
 * @param bookingId The booking the labels were scanned on.
 * @returns The waiting labels, oldest first, each with its reason.
 */
export async function heldWaits(bookingId: number, staffId: number | null, s?: Store): Promise<Array<HeldScan & { waits: string | null }>> {
	const out: Array<HeldScan & { waits: string | null }> = [];
	for (const h of await heldScans(bookingId, s)) {
		if (h.line_id !== null) {
			const m = await get<{ model_id: number }>(sql`SELECT model_id FROM booking_lines WHERE id = ${h.line_id}`, s);
			const why = m ? await beforeCheckout(s, { bookingId, itemId: 0, itemCode: h.code, modelId: m.model_id, kitId: null, qty: h.qty ?? 1, optionId: h.option_id }, staffId) : null;
			out.push({ ...h, waits: why ? why.reason : null });
			continue;
		}
		const gone = h.ready ? await noLongerReady(h.code, s) : null;
		if (gone) {
			out.push({ ...h, waits: gone });
			continue;
		}
		const item = await get<{ id: number; code: string; model_id: number; option_id: number | null }>(
			sql`SELECT id, code, model_id, option_id FROM items WHERE upper(code) = upper(${h.code}) AND kit_id IS NULL`, s
		);
		let why: Refused | null = null;
		if (item) why = await beforeCheckout(s, { bookingId, itemId: item.id, itemCode: item.code, modelId: item.model_id, kitId: null, optionId: item.option_id }, staffId);
		else {
			const kit = await get<{ id: number }>(sql`SELECT id FROM kits WHERE upper(code) = upper(${h.code})`, s);
			const pieces = kit ? await all<{ id: number; code: string; model_id: number }>(sql`SELECT id, code, model_id FROM items WHERE kit_id = ${kit.id} AND status NOT IN ('retired', 'lost')`, s) : [];
			for (const it of pieces) {
				why = await beforeCheckout(s, { bookingId, itemId: it.id, itemCode: it.code, modelId: it.model_id, kitId: kit!.id }, staffId);
				if (why) break;
			}
		}
		out.push({ ...h, waits: why ? why.reason : null });
	}
	return out;
}

/** What happened to a piece after it was set aside, when it can't go out as it is: in words, or null. */
async function noLongerReady(code: string, s?: Store): Promise<string | null> {
	const rows = await all<{ status: string; kit: string | null; out_on: number | null; own: number }>(
		sql`SELECT i.status, k.code AS kit, (SELECT a.booking_id FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out_on, CASE WHEN i.code = ${code} THEN 1 ELSE 0 END AS own
		    FROM items i LEFT JOIN kits k ON k.id = i.kit_id WHERE i.code = ${code} OR (k.code = ${code} AND i.status NOT IN ('retired', 'lost'))`,
		s
	);
	if (!rows.length) return 'There is nothing with this label any more. Set aside another one.';
	for (const r of rows) {
		if (r.out_on !== null) return `It is out on booking #${r.out_on}. Set aside another one.`;
		if (r.status !== 'in_service') return Number(r.own) ? `It is ${STATUS_PHRASE[r.status]} now. Set aside another one.` : `Something in it is ${STATUS_PHRASE[r.status]} now.`;
		if (Number(r.own) && r.kit) return `It is in the kit ${r.kit} now. Set aside another one.`;
	}
	const kit = await get<{ status: string }>(sql`SELECT status FROM kits WHERE code = ${code}`, s);
	return kit && kit.status !== 'in_service' ? `It is ${STATUS_PHRASE[kit.status]} now. Set aside another one.` : null;
}

/**
 * Hands over everything set aside or waiting on a booking: each label goes through scanOut again, one transaction each,
 * with every rule and every plugin asked again. What still waits stays; what is refused for good comes off the list.
 * @param bookingId The booking it goes out on.
 * @returns How many pieces went out, how many entries still wait, what was refused and why; `message` when the booking
 * itself can't go out yet, and then nothing was tried.
 */
export async function handOverHeld(bookingId: number, staffId: number | null, now = new Date(), s?: Store): Promise<{
	out: number; waiting: number; refused: Array<{ label: string; message: string }>; message?: string
}> {
	let out = 0;
	const refused: Array<{ label: string; message: string }> = [];
	// Too early, or over: that is about the booking, so nothing comes off the list.
	const b = await get<{ status: BookingStatus; pickup_at: string; return_at: string }>(sql`SELECT status, pickup_at, return_at FROM bookings WHERE id = ${bookingId}`, s);
	const may = b ? decideScanOutBooking({ status: b.status, pickupAt: new Date(b.pickup_at), returnAt: new Date(b.return_at), now }) : null;
	if (may && !may.ok) return { out, waiting: (await heldScans(bookingId, s)).length, refused, message: may.message };
	for (const h of await heldScans(bookingId, s)) {
		const r = h.line_id !== null ? await countOut(bookingId, h.line_id, h.qty ?? 1, h.option_id, staffId, now, s) : await scanOut(bookingId, h.code, staffId, now, s);
		if (r.ok) out += h.qty ?? 1;
		else if (!r.held) {
			await run(sql`DELETE FROM held_scans WHERE id = ${h.id}`, s);
			refused.push({ label: h.label, message: r.message });
		}
	}
	return { out, waiting: (await heldScans(bookingId, s)).length, refused };
}

/** Take a label off the waiting list. The booking's lines stay as they are. */
export async function dropHeld(bookingId: number, heldId: number, s?: Store): Promise<boolean> {
	return (await run(sql`DELETE FROM held_scans WHERE id = ${heldId} AND booking_id = ${bookingId}`, s)).changes > 0;
}

/** The label a scan is, written as it is kept: an item can be read by another of its codes. */
export async function codeOn(raw: string, s?: Store): Promise<string> {
	return (await lookup(await readScan(raw, s), s))?.code ?? '';
}
/**
 * Gear set aside for one booking, wanted on another: off that one's list and out on this one, or set aside for this one
 * (`ready`). When it can't go here it stays set aside where it was.
 * @param bookingId The booking it is wanted on.
 * @param raw The code as it was scanned or typed.
 * @param from The booking it was set aside for when the person was asked. Off its list by now, it is only put here.
 * @param ready Set it aside here, rather than check it out.
 * @param mayAdd Whether this person may add gear to a booking.
 * @returns What a scan answers.
 */
export async function takeAside(bookingId: number, raw: string, from: number, staffId: number | null, ready: boolean, mayAdd: boolean, now = new Date(), s?: Store): Promise<ScanResult> {
	try {
		return await immediate(async () => {
			const code = await codeOn(raw, s);
			const gone = (await run(sql`DELETE FROM held_scans WHERE booking_id = ${from} AND code = ${code} AND ready = 1`, s)).changes > 0;
			const r = mayAdd ? await scanOutAdding(bookingId, raw, staffId, now, s, ready) : await scanFor(ready, bookingId, raw, staffId, now, s);
			if (!r.ok && !r.held) throw new Undo(r);
			if (!gone) return r;
			await audit('set_aside_taken', 'booking', from, { by: bookingId, code }, staffId, s);
			const says = `Booking #${from} needs another one set aside.`;
			return r.ok ? { ...r, rest: `${r.rest ?? ''} ${says}`.trim(), message: `${r.message} ${says}` } : { ...r, message: `${r.message} ${says}` };
		}, s);
	} catch (e) {
		if (e instanceof Undo) return e.result;
		throw e;
	}
}

/** Whether a label is set aside for that booking (and so isn't out on it). */
export async function isAsideFor(raw: string, bookingId: number, s?: Store): Promise<boolean> {
	return !!(await get(sql`SELECT 1 AS x FROM held_scans WHERE booking_id = ${bookingId} AND code = ${await codeOn(raw, s)} AND ready = 1`, s));
}

/** Takes back what a scan did so far, and answers with why it was refused. */
export class Undo extends Error {
	result: ScanResult;
	constructor(result: ScanResult) {
		super('undo');
		this.result = result;
	}
}

/**
 * Scan to build: a label whose model or kit type isn't on the booking, or whose line is full, adds one to
 * the booking first (availability checked by setLine, as for any line), then goes out, all in one transaction. If
 * the scan out is refused the added line is rolled back, so a refused label never leaves a booked unit behind.
 * @param bookingId The booking being built.
 * @param raw What the scanner typed.
 * @param ready Only sets it aside for the pickup (getReady).
 * @returns As `scanOut`, with `added` when a line was made or raised for it.
 */
export async function scanOutAdding(bookingId: number, raw: string, staffId: number | null, now = new Date(), s?: Store, ready = false): Promise<ScanResult & { added?: boolean }> {
	try {
		return await immediate(async () => {
			const found = await lookup(await readScan(raw, s), s);
			let added = false;
			if (found && found.kind !== 'bulk' && !(found.kind === 'item' && found.kit_id)) {
				const label = found.kind === 'item' ? `${unitName(found.model, found.label, found.option)} (${found.code})` : `${found.name} (${found.code})`;
				const alreadyOut = found.kind === 'item' && !!await whereOut(found.id, s);
				if (found.kind === 'item') {
					// Room on a line for its option or on an any line; else one more of its own option (a model without
					// options: its one line).
					const rooms = await lineRooms(bookingId, found.model_id, found.code, s);
					const pick = pickLine(rooms, found.option_id ?? NO_OPTION);
					if (!alreadyOut && !pick.ok && pick.why !== 'wrong_option') {
						const t: Target = { modelId: found.model_id, optionId: found.option_id };
						const line = rooms.find((r) => r.option === (found.option_id ?? null));
						const r = await setLine(bookingId, t, (line?.qty ?? 0) + 1, staffId, s);
						if (!r.ok) return {
							ok: false as const,
							message: `${label} can’t be added: ${r.message}${'refused' in r && r.refused?.length ? ' Someone who may allow it once can add it under Add gear on this page.' : ''}`
						};
						added = true;
					}
				} else {
					const t: Target = { kitModelId: found.kit_model_id };
					const line = await get<{ id: number; qty: number }>(sql`SELECT id, qty FROM booking_lines WHERE booking_id = ${bookingId} AND kit_model_id = ${found.kit_model_id}`, s);
					const outNow = line ? await openOnLine(line.id, false, s) + await backOnLine(line.id, s) + await heldOn(bookingId, t, found.code, s) : 0;
					if (!line || outNow >= line.qty) {
						const r = await setLine(bookingId, t, (line?.qty ?? 0) + 1, staffId, s);
						if (!r.ok) return {
							ok: false as const,
							message: `${label} can’t be added: ${r.message}${'refused' in r && r.refused?.length ? ' Someone who may allow it once can add it under Add gear on this page.' : ''}`
						};
						added = true;
					}
				}
			}
			const r = await scanFor(ready, bookingId, raw, staffId, now, s);
			// A plugin's wait (a signature) keeps the added line: the gear is booked and waits to go out (held_scans).
			if (!r.ok && added && !r.held) throw new Undo(r);
			return { ...r, added };
		}, s);
	} catch (e) {
		if (e instanceof Undo) return e.result;
		throw e;
	}
}
