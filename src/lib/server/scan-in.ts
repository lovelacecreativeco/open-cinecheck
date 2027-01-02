// Gear coming back: a scan at check-in, counted stock by number, a piece marked back by hand, and the check of the whole record.
// One of the parts of custody.ts.
import { sql } from 'kysely';
import { all, audit, get, immediate, nowIso, onCommit, run, type Store } from './db.ts';
import { available } from '../availability.ts';
import { earlierThanOut, earlierWords, kitReason, type Earlier } from '../earlier.ts';
import { backAt, cleanReason, decideHandBack, decideScanIn } from '../custody-rules.ts';
import { dayAt, whenText } from '../format.ts';
import { readScan } from './item-codes.ts';
import { stockFits, decideCountBack, NO_OPTION, stockAfterBack } from '../stock.ts';
import type { BookingStatus } from '../types/booking.ts';
import { afterCheckin, beforeCheckout, lateGrace } from './plugins.ts';
import { type Target, isModel, modelStock, lotsOf, capsOf, stockDemands, capacityOf, pastDue } from './free-now.ts';
import { BACK_ON_LINE, BULK_OUT_ON_LINE, OUT_ON_LINE } from './out-sql.ts';
import { openOnBooking, neverOutOnBooking, settleEnd, closeIfAllBack } from './booking-changes.ts';
import {
	type ScanResult, lookup, unitName, unknown, scanOut, bulkOutOnLine, setAsideFor, codeOn, takeAside, scanOutAdding
} from './scan-out.ts';

/**
 * Count pieces back in on a line, in one option (null: no option): how many came back fine, how many are missing
 * (they leave what is on hand) and how many are damaged (they go to repair). Part of what is out is fine: the
 * booking stays out until everything is back or accounted for.
 * @param bookingId The booking.
 * @param lineId The booking's line.
 * @param optionId The model's option, null when it has none.
 * @param c How many came back fine, missing and damaged; a note; and the earlier time, when it was then.
 * @returns What to say. Refused when more would come back than is out.
 */
export async function countBack(
	bookingId: number,
	lineId: number,
	optionId: number | null,
	c: { back: number; missing: number; damaged: number; note?: string; earlier?: Earlier },
	staffId: number | null,
	now = new Date(),
	s?: Store
): Promise<ScanResult> {
	const r = await immediate(async (): Promise<ScanResult & { ev?: Parameters<typeof afterCheckin>[1] }> => {
		const l = await get<{ booking_id: number; model_id: number | null; model: string; label: string; tracking: string; option: string | null }>(
			sql`SELECT l.booking_id, l.model_id, m.name AS model, m.option_label AS label, m.tracking, o.name AS option FROM booking_lines l JOIN models m ON m.id = l.model_id
			    LEFT JOIN model_options o ON o.id = ${optionId} AND o.model_id = m.id WHERE l.id = ${lineId}`,
			s
		);
		if (!l || l.booking_id !== bookingId || l.tracking !== 'bulk') return { ok: false, message: 'That isn’t counted stock on this booking.' };
		if (optionId !== null && l.option === null) return { ok: false, message: 'That option isn’t one of this model’s.' };
		const bucket = optionId ?? NO_OPTION;
		const name = unitName(l.model, l.label, l.option);
		const out = (await bulkOutOnLine(lineId, s))[bucket] ?? 0;
		const d = decideCountBack({ out, back: c.back, missing: c.missing, damaged: c.damaged, name });
		if (!d.ok) return d;
		const last = await get<{ at: string | null }>(sql`SELECT max(at) AS at FROM bulk_moves WHERE line_id = ${lineId} AND coalesce(option_id, 0) = ${optionId ?? 0} AND kind = 'out'`, s);
		const early = c.earlier && last?.at ? earlierThanOut(c.earlier, new Date(last.at)) : null;
		if (early) return { ok: false, message: `${name}: ${early}` };
		const then = c.earlier ?? (last?.at ? await whenDropped(bookingId, last.at, s) : undefined);
		const at = (then?.at ?? now).toISOString();
		const recorded = then ? now.toISOString() : null;
		const note = cleanReason([c.note ?? '', then ? earlierWords(then.why) : ''].map((x) => x.trim()).filter(Boolean).join('. '));
		for (const [kind, n] of [['back', c.back], ['missing', c.missing], ['damaged', c.damaged]] as const)
			if (n > 0)
				await run(
					sql`INSERT INTO bulk_moves (booking_id, line_id, model_id, option_id, kind, qty, at, staff_id, note, recorded_at) VALUES (${bookingId}, ${lineId}, ${l.model_id}, ${optionId}, ${kind}, ${n}, ${at}, ${staffId}, ${kind === 'back' && !then ? '' : note}, ${recorded})`,
					s
				);
		if (c.missing || c.damaged) {
			const row = optionId !== null
				? await get<{ on_hand: number; in_repair: number }>(sql`SELECT on_hand, in_repair FROM model_options WHERE id = ${optionId}`, s)
				: await get<{ on_hand: number; in_repair: number }>(sql`SELECT on_hand, in_repair FROM models WHERE id = ${l.model_id}`, s);
			const next = stockAfterBack({ onHand: row!.on_hand, inRepair: row!.in_repair }, c);
			if (optionId !== null) await run(sql`UPDATE model_options SET on_hand = ${next.onHand}, in_repair = ${next.inRepair} WHERE id = ${optionId}`, s);
			else await run(sql`UPDATE models SET on_hand = ${next.onHand}, in_repair = ${next.inRepair} WHERE id = ${l.model_id}`, s);
		}
		const done = await closeIfAllBack(bookingId, now, s);
		await audit('count_back', 'booking', bookingId, { model: l.model_id!, back: c.back, missing: c.missing, damaged: c.damaged, ...earlierAudit(then) }, staffId, s);
		const parts = [c.back ? `${c.back} back` : '', c.missing ? `${c.missing} missing` : '', c.damaged ? `${c.damaged} damaged (to repair)` : ''].filter(Boolean).join(', ');
		const left = out - c.back - c.missing - c.damaged;
		return {
			ok: true,
			message: `Counted in: ${name}, ${parts}. ${done ? `Everything on this booking is back.${neverWords(await neverOutOnBooking(bookingId, s))}` : left ? `${left} ${name} still out.` : `No ${name} still out.`}${!done && !(await openOnBooking(bookingId, s)) ? ` ${toComeWords(await neverOutOnBooking(bookingId, s))}` : ''}`,
			what: name,
			rest: `${parts}.`,
			ev: { bookingId, itemId: 0, assignmentId: 0, qty: c.back + c.missing + c.damaged, modelId: l.model_id!, optionId, missing: c.missing, damaged: c.damaged }
		};
	}, s);
	const ev = r.ok && 'ev' in r ? r.ev : undefined;
	if (ev) await onCommit(() => afterCheckin(s, ev, staffId));
	return r.ok ? { ok: true, message: r.message, what: r.what, rest: r.rest } : r;
}

/** When its gear was dropped off, for a piece that was out by then: it came back at that time, whenever it is scanned. */
async function whenDropped(bookingId: number, outAt: string, s?: Store): Promise<Earlier | undefined> {
	const at = (await get<{ at: string | null }>(sql`SELECT dropped_at AS at FROM bookings WHERE id = ${bookingId}`, s))?.at;
	return at && at >= outAt ? { at: new Date(at), why: 'drop_off' } : undefined;
}

/** Said as a booking closes with gear on it that was never handed over. */
const neverWords = (n: number) =>
	(n ? ` ${n} booked ${n === 1 ? 'piece' : 'pieces'} never went out, and the booking is closed: book ${n === 1 ? 'it' : 'them'} again from its page if still to come.` : '');

/** Said when all that went out is back and some of the booking is still to come. */
const toComeWords = (n: number) => `It stays open: ${n} booked ${n === 1 ? 'piece is' : 'pieces are'} still to go out, until it is due back.`;

/** What a check-in says about the rest of the booking. */
const backWords = (done: boolean, left: number, bookingId: number, never: number) =>
	done
		? `Everything on booking #${bookingId} is back.${neverWords(never)}`
		: left ? `${left} still out on booking #${bookingId}.` : `Nothing is out on booking #${bookingId} now. ${toComeWords(never)}`;

/** "Late", or inside the grace period the shop gives (Pricing), so the counter and the late fee agree. */
async function lateWords(due: string, at: string, s?: Store): Promise<string> {
	const min = await lateGrace(s);
	if (new Date(at).getTime() - new Date(due).getTime() > min * 60_000) return `Late: it was due back ${whenText(due)}.`;
	const long = min % 60 === 0 ? `${min / 60}-hour` : `${Math.round(min)}-minute`;
	return `It was due back ${whenText(due)}, so it is inside the ${long} grace period.`;
}

/**
 * Gear in hand that is still out on another booking: checked in there, then handed over here, adding a line when the
 * booking has no room. The check-in stays even when it can't go out here: the piece is back either way.
 * @param bookingId The booking it goes out on.
 * @param raw The label.
 * @param from The booking it was out on when the person was asked. Out on another by now, nothing happens.
 * @param mayAdd Whether this person may add gear to a booking.
 * @returns As a scan at check-out; refused after the check-in, the words say it is back.
 */
export async function moveHere(bookingId: number, raw: string, from: number, staffId: number | null, mayAdd: boolean, now = new Date(), s?: Store): Promise<ScanResult> {
	const aside = await setAsideFor(await codeOn(raw, s), bookingId, s);
	if (aside && aside.booking_id === from) return await takeAside(bookingId, raw, from, staffId, false, mayAdd, now, s);
	const back = await scanIn(raw, staffId, { bookingId: from, now }, s);
	if (!back.ok) return back;
	const r = await (mayAdd ? scanOutAdding : scanOut)(bookingId, raw, staffId, now, s);
	const first = `Checked in from #${from}.`;
	return r.ok ? { ...r, rest: `${first} ${r.rest ?? ''}`.trim(), message: `${first} ${r.message}` } : { ...r, message: `${first} ${r.message}` };
}

/**
 * Checks gear in by its label. The booking is found from the item, so it works from any page; when the last piece is
 * back the booking closes.
 * @param raw What the scanner typed, or what a tag gave.
 * @param opts `bookingId` takes only that booking's gear. `earlier` records the return at the time it really happened.
 *   `askCount` for someone at a screen: counted stock's label answers with `count` and waits for a number.
 * @returns `ok: false` with the reason in words when nothing was checked in.
 */
export async function scanIn(
	raw: string, staffId: number | null,
	opts: {
		bookingId?: number; now?: Date; earlier?: Earlier; askCount?: boolean
	} = {},
	s?: Store
): Promise<ScanResult & { bookingId?: number }> {
	const code = await readScan(raw, s);
	const now = opts.now ?? new Date();
	const r = await immediate(async (): Promise<ScanResult & {
		bookingId?: number; itemId?: number; assignmentId?: number;
		bulkBack?: { lines: Array<{ lineId: number; n: number }>; optionId: number | null }; piece?: string
	}> => {
		const found = await lookup(code, s);
		if (!found) return { ok: false, message: await unknown(code, raw, s) };
		if (found.kind === 'bulk') {
			const name = unitName(found.model, found.label, found.option);
			const where = await all<{ booking_id: number; line_id: number; n: number; borrower: string }>(
				sql`SELECT bm.booking_id, bm.line_id, sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END) AS n, br.name AS borrower
				    FROM bulk_moves bm JOIN bookings b ON b.id = bm.booking_id JOIN borrowers br ON br.id = b.borrower_id
				    WHERE bm.model_id = ${found.model_id} AND coalesce(bm.option_id, 0) = ${found.option_id ?? 0}
				    GROUP BY bm.booking_id, bm.line_id, br.name ORDER BY bm.booking_id`,
				s
			);
			const live = where.filter((w) => Number(w.n) > 0);
			if (!live.length) return { ok: false, message: `No ${name} is out, so there’s nothing to check in.` };
			if (opts.bookingId === undefined)
				return {
					ok: false,
					message: `${name} is counted stock: count it back on its booking, with what is missing or damaged. Out on ${live.map((w) => `#${w.booking_id} (${w.borrower}, ${w.n})`).join(', ')}.`,
					...(live.length === 1 ? { action: { label: `Count it back on #${live[0].booking_id}`, href: `/admin/bookings/${live[0].booking_id}#counted-h` } } : {})
				};
			const mine = live.filter((w) => w.booking_id === opts.bookingId);
			if (!mine.length) return { ok: false, message: `No ${name} is out on this booking.` };
			// Four cables back out of six is the usual thing: the person holding them says how many.
			if (opts.askCount && (mine.length > 1 || Number(mine[0].n) > 1)) {
				const w = mine[0], n = Number(w.n);
				return {
					ok: false, message: `${n} ${name} ${n === 1 ? 'is' : 'are'} out here. Say how many came back: nothing is counted yet.`,
					count: { line: w.line_id, option: found.option_id, out: n, name }
				};
			}
			// Scanning the label counts every piece back, fine. Missing or damaged ones are counted on the form.
			return { ok: false, message: '', bulkBack: { lines: mine.map((w) => ({ lineId: w.line_id, n: Number(w.n) })), optionId: found.option_id } };
		}
		if (found.kind === 'kit') {
			// decideScanIn refuses a kit's label: each item is scanned on its own.
			const open = await all<{ code: string; model: string; booking_id: number }>(
				sql`SELECT i.code, m.name AS model, a.booking_id FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id
				    WHERE a.kit_id = ${found.id} AND a.in_at IS NULL ORDER BY m.name`,
				s
			);
			if (open.length === 0) return { ok: false, message: `Nothing from the kit ${found.name} (${found.code}) is out.` };
			// A kit of one piece (a van with nothing in it yet): its label can only mean that piece.
			if (open.length === 1
				&& Number((await get<{ n: number }>(
					sql`SELECT count(*) AS n FROM assignments WHERE kit_id = ${found.id} AND booking_id = ${open[0].booking_id}`, s
				))!.n) === 1) return { ok: false, message: '', piece: open[0].code };
			return {
				ok: false,
				message: `The kit ${found.name}: scan each item in it to check it in. Still out: ${open.map((o) => `${o.model} (${o.code})`).join(', ')}.`,
				action: { label: 'Check the whole kit in', href: `/admin/bookings/${open[0].booking_id}#whole-kit` }
			};
		}
		const a = await get<{ id: number; booking_id: number; out_at: string; borrower: string; return_at: string }>(
			sql`SELECT a.id, a.booking_id, a.out_at, b.return_at, br.name AS borrower FROM assignments a JOIN bookings b ON b.id = a.booking_id
			    JOIN borrowers br ON br.id = b.borrower_id WHERE a.item_id = ${found.id} AND a.in_at IS NULL`,
			s
		);
		const d = decideScanIn({ kind: 'item', openOn: a?.booking_id ?? null, onlyBooking: opts.bookingId });
		if (!d.ok || !a)
			return {
				ok: false,
				message: !a
					? `${found.model} (${found.code}) isn’t out, so there’s nothing to check in.`
					: `${found.model} (${found.code}) isn’t on this booking: it is out on booking #${a.booking_id} with ${a.borrower}.`
			};
		const early = opts.earlier ? earlierThanOut(opts.earlier, new Date(a.out_at)) : null;
		if (early) return { ok: false, message: `${found.model} (${found.code}): ${early}` };
		const back = opts.earlier ?? (await whenDropped(a.booking_id, a.out_at, s));
		const at = (back ? back.at : backAt(now, new Date(a.out_at))).toISOString();
		const r = await run(
			sql`UPDATE assignments SET in_at = ${at}, in_by = ${staffId}, in_how = 'scan', in_note = ${back ? earlierWords(back.why) : ''}, in_recorded_at = ${back ? now.toISOString() : null} WHERE id = ${a.id} AND in_at IS NULL`,
			s
		);
		if (r.changes !== 1) return { ok: false, message: 'That was checked in a moment ago.' };
		const done = await closeIfAllBack(a.booking_id, now, s);
		await audit('scan_in', 'booking', a.booking_id, { item: found.id, ...earlierAudit(back) }, staffId, s);
		const left = await openOnBooking(a.booking_id, s);
		const never = left ? 0 : await neverOutOnBooking(a.booking_id, s);
		const late = at > a.return_at ? `${await lateWords(a.return_at, at, s)} ` : '';
		const again = found.kit_id ? '' : await againToday(found, now, s);
		const kitWord = found.kit_name ? ` from the kit ${found.kit_name}` : '';
		return {
			ok: true,
			bookingId: a.booking_id,
			itemId: found.id,
			assignmentId: a.id,
			message: `Checked in: ${found.model} (${found.code})${kitWord} from ${a.borrower}. ${again}${late}${backWords(done, left, a.booking_id, never)}`,
			what: `${found.model} (${found.code})`,
			borrower: a.borrower,
			...(again ? { again: true } : {}),
			rest: `${again}${back ? `Recorded as back ${whenText(at)}. ` : ''}${late}${kitWord ? `Part of the kit ${found.kit_name}. ` : ''}${backWords(done, left, a.booking_id, never)}`
		};
	}, s);
	if (r.piece) return await scanIn(r.piece, staffId, opts, s);
	if (!r.ok && r.bulkBack && opts.bookingId !== undefined) {
		// The label of counted stock on its booking: every piece of that option still out comes back, fine.
		let last: ScanResult = { ok: false, message: 'Nothing to count back.' };
		for (const l of r.bulkBack.lines) last = await countBack(opts.bookingId, l.lineId, r.bulkBack.optionId, { back: l.n, missing: 0, damaged: 0, earlier: opts.earlier }, staffId, now, s);
		return last.ok ? { ...last, bookingId: opts.bookingId } : last;
	}
	// Plugins' afterCheckin hooks run once the check-in is committed.
	if (r.ok && r.assignmentId && r.itemId && r.bookingId) {
		const ev = { bookingId: r.bookingId, itemId: r.itemId, assignmentId: r.assignmentId };
		await onCommit(() => afterCheckin(s, ev, staffId));
	}
	return r.ok
		? { ok: true, message: r.message, bookingId: r.bookingId, itemId: r.itemId, what: r.what, rest: r.rest, borrower: r.borrower, again: r.again }
		: { ok: false, message: r.message, ...(r.action ? { action: r.action } : {}), ...(r.count ? { count: r.count } : {}) };
}

/** Thrown inside a transaction to undo it all; its words are the answer. */
class No extends Error {}

/**
 * A label scanned back by mistake (looking an item up on the Scan page): the person who scanned it says it isn't back,
 * within 12 hours. The hand-over it closed is open again as it was, on the same booking, which is out again if that scan
 * closed it. Refused once anything has happened since that the gear being out would contradict: it went out again, left
 * service, changed kits, its place was promised to someone else (the ledger's own rules decide that), or other gear
 * went out on this booking in its place and a plugin's limit says no more may.
 * @param assignmentId The hand-over the scan closed.
 * @returns What to say, and the booking it is out on again.
 */
export async function notBack(assignmentId: number, staffId: number | null, now = new Date(), s?: Store): Promise<{ ok: boolean; message: string; bookingId?: number }> {
	try {
		return await immediate(async () => {
			const a = await get<{
				item_id: number; booking_id: number; model_id: number; option_id: number | null; kit_id: number | null; in_kit: number | null;
				in_at: string | null; in_by: number | null; in_how: string | null; recorded: string | null; code: string; model: string;
				item_status: string; kit_status: string | null; status: BookingStatus; borrower: string
			}>(
				sql`SELECT a.item_id, a.booking_id, i.model_id, i.option_id, a.kit_id, i.kit_id AS in_kit, a.in_at, a.in_by, a.in_how, a.in_recorded_at AS recorded, i.code, m.name AS model, i.status AS item_status, k.status AS kit_status, b.status, br.name AS borrower
				    FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id JOIN bookings b ON b.id = a.booking_id JOIN borrowers br ON br.id = b.borrower_id
				    LEFT JOIN kits k ON k.id = i.kit_id WHERE a.id = ${assignmentId}`,
				s
			);
			if (!a) return { ok: false, message: 'That check-in isn’t here any more.' };
			const no = (why: string) => ({ ok: false, message: `${a.model} (${a.code}): ${why}`, bookingId: a.booking_id });
			if (!a.in_at) return no('it is out already.');
			if (a.in_how !== 'scan'
				|| a.in_by !== staffId
				|| now.getTime() - new Date(a.recorded ?? a.in_at).getTime() > 12 * 3600_000) return no('only the person who scanned it back can say it isn’t, within 12 hours. Check it out again instead.');
			if (await get(sql`SELECT 1 AS x FROM assignments WHERE item_id = ${a.item_id} AND (in_at IS NULL OR id > ${assignmentId})`, s)) return no('it has gone out again since.');
			if (a.item_status !== 'in_service' || (a.in_kit && a.kit_status !== 'in_service')) return no('it is out of service now. Set it back in service on its page first.');
			if ((a.kit_id ?? null) !== (a.in_kit ?? null)) return no('its kit has changed since.');
			if (a.status !== 'out' && a.status !== 'returned' && a.status !== 'reserved') return no(`its booking is ${a.status}.`);
			// Asked only when something took its place (gear handed over, or another scan undone): a person put on hold since doesn't make gear they have be back.
			const since = await get(
				sql`SELECT 1 AS x FROM (SELECT booking_id, out_at AS at FROM assignments UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind = 'out' UNION ALL SELECT booking_id, held_at FROM held_scans UNION ALL SELECT entity_id, at FROM audit_log WHERE action = 'scan_in_undone' AND entity = 'booking') AS x WHERE booking_id = ${a.booking_id} AND at >= ${a.in_at}`,
				s
			);
			const why = since ? await beforeCheckout(s, { bookingId: a.booking_id, itemId: a.item_id, itemCode: a.code, modelId: a.model_id, kitId: a.kit_id, optionId: a.option_id }, staffId) : null;
			if (why && !why.hold) return no(`other gear has gone out on this booking since. ${why.reason}`);
			const before = new Set(await verifyLedger(s));
			await run(sql`UPDATE assignments SET in_at = NULL, in_by = NULL, in_how = NULL, in_note = '', in_recorded_at = NULL WHERE id = ${assignmentId}`, s);
			if (a.status !== 'out') {
				await run(sql`UPDATE bookings SET status = 'out' WHERE id = ${a.booking_id} AND status = ${a.status}`, s);
				await settleEnd(a.booking_id, s);
			}
			const clash = (await verifyLedger(s)).filter((p) => !before.has(p));
			if (clash.length) {
				// Opening a closed booking again also takes back its other lines: one of those may be what is promised now.
				const others: string[] = [];
				let own = false;
				for (const p of clash) {
					const m = /^(kit )?model (\d+)/.exec(p);
					const name = m && !(m[1] ? false : +m[2] === a.model_id)
						? (await get<{ name: string }>(m[1] ? sql`SELECT name FROM kit_models WHERE id = ${+m[2]}` : sql`SELECT name FROM models WHERE id = ${+m[2]}`, s))?.name
						: undefined;
					if (name) others.push(name);
					else own = true;
				}
				throw new No(
					own || !others.length || a.status !== 'returned'
						? no('it has been promised to someone else since, so it can’t be put back out here.').message
						: `${a.model} (${a.code}) can’t be put back out: that opens booking #${a.booking_id} again, and its ${[...new Set(others)].join(' and ')} ${others.length === 1 ? 'is' : 'are'} promised to someone else since. Book ${a.code} out on a new booking instead.`
				);
			}
			await audit('scan_in_undone', 'booking', a.booking_id, { item: a.item_id }, staffId, s);
			return { ok: true, message: `${a.model} (${a.code}) is still out with ${a.borrower}.${a.status === 'returned' ? ' The booking is open again.' : ''}`, bookingId: a.booking_id };
		}, s);
	} catch (e) {
		if (e instanceof No) return { ok: false, message: e.message };
		throw e;
	}
}

/**
 * Staff record an item back without scanning it (a damaged label), with a reason.
 * @param assignmentId The hand-over to close.
 * @param reason Why it wasn't scanned. Three letters at least.
 * @param bookingId When given, it has to be out on this booking.
 * @param earlier It came back before now.
 * @returns What to say. Refused when it isn't out.
 */
export async function markBackByHand(assignmentId: number, reason: string, staffId: number | null, s?: Store, bookingId?: number, earlier?: Earlier): Promise<ScanResult> {
	const why = cleanReason(reason);
	const early = decideHandBack({ reason, open: true });
	if (!early.ok) return early;
	return await immediate(async () => {
		const a = await get<{ booking_id: number; out_at: string }>(sql`SELECT booking_id, out_at FROM assignments WHERE id = ${assignmentId} AND in_at IS NULL`, s);
		// Posted from one booking's page, it only ever closes that booking's items.
		if (a && bookingId !== undefined && a.booking_id !== bookingId) return { ok: false, message: 'That item isn’t out on this booking.' };
		const d = decideHandBack({ reason, open: !!a });
		if (!d.ok || !a) return { ok: false, message: d.ok ? 'That item isn’t out.' : d.message };
		const early = earlier ? earlierThanOut(earlier, new Date(a.out_at)) : null;
		if (early) return { ok: false, message: early };
		const back = earlier ?? (await whenDropped(a.booking_id, a.out_at, s));
		const at = (back ? back.at : backAt(new Date(), new Date(a.out_at))).toISOString();
		await run(
			sql`UPDATE assignments SET in_at = ${at}, in_by = ${staffId}, in_how = 'by_hand', in_note = ${why}, in_recorded_at = ${back ? nowIso() : null} WHERE id = ${assignmentId} AND in_at IS NULL`,
			s
		);
		await closeIfAllBack(a.booking_id, new Date(), s);
		await audit('marked_back_by_hand', 'booking', a.booking_id, { assignment: assignmentId, ...earlierAudit(back) }, staffId, s);
		return { ok: true, message: 'Marked back by hand.' };
	}, s);
}

/**
 * Several pieces marked back by hand for one reason (labels that won't scan, all in one case): all of them, or none.
 * @param assignmentIds The hand-overs to close.
 * @param reason Why they weren't scanned. Three letters at least.
 * @param bookingId They have to be out on this booking.
 * @param earlier They came back before now.
 * @returns What to say. Refused when one isn't out, and then none is marked.
 */
export async function markAllBackByHand(assignmentIds: number[], reason: string, staffId: number | null, bookingId: number, earlier?: Earlier, s?: Store): Promise<ScanResult> {
	const ids = [...new Set(assignmentIds)];
	if (!ids.length) return { ok: false, message: 'Tick what came back first.' };
	try {
		return await immediate(async () => {
			let last: ScanResult = { ok: false, message: 'That item isn’t out.' };
			for (const id of ids) {
				last = await markBackByHand(id, reason, staffId, s, bookingId, earlier);
				if (!last.ok) throw new No(last.message);
			}
			return ids.length === 1 ? last : { ok: true, message: `${ids.length} pieces marked back by hand.` };
		}, s);
	} catch (e) {
		if (e instanceof No) return { ok: false, message: e.message };
		throw e;
	}
}

/** What the activity log keeps of a return dated earlier: when it came back and why it wasn't recorded then. */
const earlierAudit = (e?: Earlier): Record<string, string> => (e ? { came_back: e.at.toISOString(), why: e.why } : {});

/**
 * A whole kit checked in without scanning what is in it, with a reason from the list (KIT_REASONS): every piece of it
 * still out on this booking comes back together, or none does. Kept as marked back by hand, with the reason on each.
 * @param bookingId The booking the kit is out on.
 * @param kitId The kit.
 * @param reason A key of KIT_REASONS.
 * @param opts The time, and `earlier` when it came back before now.
 * @returns What to say: the kit by name in `what`, and what is still out in `rest`.
 */
export async function kitBack(bookingId: number, kitId: number, reason: string, staffId: number | null, opts: { now?: Date; earlier?: Earlier } = {}, s?: Store): Promise<ScanResult> {
	const why = kitReason(reason);
	if (!why) return { ok: false, message: 'Choose why it wasn’t scanned.' };
	const now = opts.now ?? new Date();
	const r = await immediate(async (): Promise<ScanResult & { back?: Array<{ id: number; item_id: number }> }> => {
		const rows = await all<{ id: number; item_id: number; out_at: string; kit: string; code: string }>(
			sql`SELECT a.id, a.item_id, a.out_at, k.name AS kit, k.code FROM assignments a JOIN kits k ON k.id = a.kit_id
			    WHERE a.booking_id = ${bookingId} AND a.kit_id = ${kitId} AND a.in_at IS NULL ORDER BY a.id`,
			s
		);
		if (!rows.length) return { ok: false, message: 'Nothing from that kit is out on this booking.' };
		const early = opts.earlier ? rows.map((x) => earlierThanOut(opts.earlier!, new Date(x.out_at))).find(Boolean) : null;
		if (early) return { ok: false, message: early };
		let then: Earlier | undefined;
		for (const x of rows) {
			const back = opts.earlier ?? (await whenDropped(bookingId, x.out_at, s));
			then ??= back;
			const note = back ? `${why.label}. ${earlierWords(back.why)}` : why.label;
			const at = (back ? back.at : backAt(now, new Date(x.out_at))).toISOString();
			await run(
				sql`UPDATE assignments SET in_at = ${at}, in_by = ${staffId}, in_how = 'by_hand', in_note = ${note}, in_recorded_at = ${back ? now.toISOString() : null} WHERE id = ${x.id} AND in_at IS NULL`,
				s
			);
		}
		const done = await closeIfAllBack(bookingId, now, s);
		await audit('kit_back_unscanned', 'booking', bookingId, { kit: kitId, items: rows.length, reason: why.key, ...earlierAudit(then) }, staffId, s);
		const left = await openOnBooking(bookingId, s);
		const name = `The kit ${rows[0].kit} (${rows[0].code})`;
		const rest = `${rows.length} ${rows.length === 1 ? 'item' : 'items'}, not scanned. ${backWords(done, left, bookingId, left ? 0 : await neverOutOnBooking(bookingId, s))}`;
		return { ok: true, message: `${name} is back: ${rest}`, what: name, rest, back: rows.map((x) => ({ id: x.id, item_id: x.item_id })) };
	}, s);
	if (!r.ok) return r;
	for (const x of r.back ?? []) await onCommit(() => afterCheckin(s, { bookingId, itemId: x.item_id, assignmentId: x.id }, staffId));
	return { ok: true, message: r.message, what: r.what, rest: r.rest };
}

/** Said as a loose item comes back when a booking picking up later today can't be filled without it: set it aside instead
 *  of shelving it. Only said, never added to that booking. */
async function againToday(it: { id: number; model_id: number; option_id: number | null }, now: Date, s?: Store): Promise<string> {
	const end = dayAt(now, 1, 0);
	const next = await all<{ id: number; pickup_at: string; borrower: string; need: number }>(
		sql`SELECT b.id, b.pickup_at, br.name AS borrower, l.qty - (SELECT count(*) FROM assignments a WHERE a.line_id = l.id) AS need
		    FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN borrowers br ON br.id = b.borrower_id
		    WHERE l.model_id = ${it.model_id} AND (l.option_id IS NULL OR l.option_id = ${it.option_id ?? 0}) AND b.status IN ('reserved', 'out')
		      AND b.pickup_at < ${end.toISOString()} AND b.return_at > ${now.toISOString()} ORDER BY b.pickup_at, b.id`,
		s
	);
	const wanted = next.filter((n) => Number(n.need) > 0);
	if (!wanted.length) return '';
	const shelf = Number(
		(await get<{ n: number }>(
			sql`SELECT count(*) AS n FROM items i WHERE i.model_id = ${it.model_id} AND i.status = 'in_service' AND i.kit_id IS NULL AND i.id <> ${it.id}
			      AND coalesce(i.option_id, 0) = ${it.option_id ?? 0} AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL)`,
			s
		))?.n ?? 0
	);
	let left = shelf;
	for (const n of wanted) {
		left -= Number(n.need);
		if (left < 0) return `Keep it out: it goes out again today on booking #${n.id} for ${n.borrower}, ${whenText(n.pickup_at)}. `;
	}
	return '';
}

/**
 * The custody ledger checks (opencinecheck.com/docs/developers/database): returns the problems found, empty when all is well.
 * @returns A sentence for each problem, with the rows it is about.
 */
export async function verifyLedger(s?: Store): Promise<string[]> {
	const problems: string[] = [];
	const twice = await all<{ item_id: number }>(sql`SELECT item_id FROM assignments WHERE in_at IS NULL GROUP BY item_id HAVING count(*) > 1`, s);
	for (const t of twice) problems.push(`item ${t.item_id} is out twice`);
	const badOpen = await all<{ id: number }>(sql`SELECT a.id FROM assignments a JOIN bookings b ON b.id = a.booking_id WHERE a.in_at IS NULL AND b.status <> 'out'`, s);
	for (const r of badOpen) problems.push(`assignment ${r.id} is open on a booking that isn't out`);
	const outNone = await all<{ id: number }>(
		sql`SELECT b.id FROM bookings b WHERE b.status = 'out' AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id AND a.in_at IS NULL)
		      AND (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.booking_id = b.id) = 0`,
		s
	);
	for (const r of outNone) problems.push(`booking ${r.id} is out with nothing out`);
	// Counted stock: never more counted back than went out, per line and option; nothing still out on a booking that
	// isn't out; never more out at once than is on hand and not in repair.
	const negative = await all<{ line_id: number }>(
		sql`SELECT line_id FROM bulk_moves GROUP BY line_id, coalesce(option_id, 0) HAVING sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END) < 0`,
		s
	);
	for (const r of negative) problems.push(`line ${r.line_id} counted back more than went out`);
	const bulkOpen = await all<{ booking_id: number }>(
		sql`SELECT bm.booking_id FROM bulk_moves bm JOIN bookings b ON b.id = bm.booking_id WHERE b.status <> 'out' GROUP BY bm.booking_id HAVING sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END) <> 0`,
		s
	);
	for (const r of bulkOpen) problems.push(`booking ${r.booking_id} has counted stock out but isn't out`);
	for (const m of await all<{ id: number }>(sql`SELECT id FROM models WHERE tracking = 'bulk'`, s)) {
		const caps = await capsOf(m.id, s);
		for (const r of await all<{ b: number; n: number }>(
			sql`SELECT coalesce(option_id, 0) AS b, sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END) AS n FROM bulk_moves WHERE model_id = ${m.id} GROUP BY coalesce(option_id, 0)`,
			s
		))
			if (Number(r.n) > (caps[Number(r.b)] ?? 0) + 0 && Number(r.n) > 0) {
				// Pieces in repair after they came back are fine; more out than on hand is not.
				const onHand = Number(r.b) === NO_OPTION
					? (await get<{ n: number }>(sql`SELECT on_hand AS n FROM models WHERE id = ${m.id}`, s))?.n
					: (await get<{ n: number }>(sql`SELECT on_hand AS n FROM model_options WHERE id = ${r.b}`, s))?.n;
				if (Number(r.n) > Number(onHand ?? 0)) problems.push(`model ${m.id} has ${r.n} out with ${onHand} on hand`);
			}
	}
	const backNoWay = await all<{ id: number }>(sql`SELECT id FROM assignments WHERE in_at IS NOT NULL AND (in_how IS NULL OR (in_how = 'by_hand' AND in_note = ''))`, s);
	for (const r of backNoWay) problems.push(`assignment ${r.id} is back without a scan or a reason`);
	// A line of a live booking never hands over more than it booked (out now plus handovers that are over),
	// since what came back early stops holding stock.
	const overHanded = await all<{ id: number; booking_id: number }>(
		sql`SELECT l.id, l.booking_id FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE b.status IN ('reserved','out')
		      AND ${BACK_ON_LINE} + ${BULK_OUT_ON_LINE} + (SELECT count(DISTINCT coalesce(a.kit_id, -a.id)) FROM assignments a WHERE a.line_id = l.id AND a.in_at IS NULL) > l.qty`,
		s
	);
	for (const r of overHanded) problems.push(`line ${r.id} of booking ${r.booking_id} handed over more than it booked`);
	// Overbooking, two ways, for every model and kit model:
	// (a) over the booked windows of live bookings, the peak is never more than what is in service;
	// (b) no booking was made, or raised, onto stock held by gear already overdue: for each live reserved booking,
	//     the bookings that were out past their return time when it was made hold with no end, and with them its
	//     window is still within what is in service. (Gear that goes overdue after a booking was made can't be
	//     prevented; Home and the booking page warn about it.)
	for (const t of [
		...(await all<{ id: number }>(sql`SELECT id FROM models`, s)).map((r) => ({ modelId: r.id }) as Target),
		...(await all<{ id: number }>(sql`SELECT id FROM kit_models`, s)).map((r) => ({ kitModelId: r.id }) as Target)
	]) {
		const col = isModel(t) ? sql`l.model_id = ${t.modelId}` : sql`l.kit_model_id = ${t.kitModelId}`;
		const rows = await all<{ booking_id: number; qty: number; gone: number; pickup_at: string; return_at: string; status: BookingStatus; created_at: string }>(
			sql`SELECT l.booking_id, l.qty - ${BACK_ON_LINE} AS qty, ${OUT_ON_LINE} AS gone, b.pickup_at, b.return_at, b.status, b.created_at FROM booking_lines l JOIN bookings b ON b.id = l.booking_id
			    WHERE ${col} AND b.status IN ('reserved', 'out')`,
			s
		);
		if (!rows.length) continue;
		if (isModel(t) && ((await modelStock(t.modelId, s))!.options > 0 || (await lotsOf(t.modelId, s)).length > 0)) {
			// Options: an exact search over every live line (stock.ts).
			if (stockFits(await capsOf(t.modelId, s), await stockDemands(t.modelId, s), new Date()) === 'no') problems.push(`model ${t.modelId} has more booked than its options can give`);
			continue;
		}
		const cap = await capacityOf(t, s);
		const name = isModel(t) ? 'model ' + t.modelId : 'kit model ' + t.kitModelId;
		const booked = rows.map((r) => ({ qty: r.qty, start: new Date(r.pickup_at), end: new Date(r.return_at), bookingId: r.booking_id }));
		const start = new Date(Math.min(...booked.map((d) => d.start.getTime())));
		const end = new Date(Math.max(...booked.map((d) => d.end.getTime())) + 1000);
		const big = Number.MAX_SAFE_INTEGER / 2;
		const peak = big - available(big, booked, { start, end });
		if (peak > cap) problems.push(`${name} is booked ${peak} with ${cap} in service`);
		for (const r of rows) {
			if (r.status !== 'reserved') continue;
			const made = new Date(r.created_at);
			const late = rows.filter((o) => o.status === 'out' && o.booking_id !== r.booking_id && new Date(o.return_at) < made);
			if (!late.length) continue;
			const lateIds = new Set(late.map((o) => o.booking_id));
			const demand = [
				...late.flatMap((o) => pastDue({ qty: Number(o.qty), start: new Date(o.pickup_at), end: new Date(o.return_at), out: true }, Number(o.gone), made)),
				...booked.filter((d) => !lateIds.has(d.bookingId))
			];
			const w = { start: new Date(r.pickup_at), end: new Date(r.return_at) };
			const p = big - available(big, demand, w, { now: made });
			if (p > cap) problems.push(`${name}: booking ${r.booking_id} was made while gear for it was overdue and still out (${p} held with ${cap} in service)`);
		}
	}
	return problems;
}
