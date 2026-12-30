// The Scan page (At the counter → Scan): one box for whatever is put in front of it. An item that is out is checked in
// on the booking that has it, exactly as Check in does (`scanIn`: once, on that booking only, with its custody
// record). Anything else is answered with what it is and where to go: an item on the shelf opens its page, a kit
// says what of it is still out, a booking number (#12) opens that booking. Nothing here checks anything out.
import { sql } from 'kysely';
import { all, get, type Store } from './db.ts';
import { findByCode, ID_CARD, scanIn, setAsideFor, unknown } from './custody.ts';
import { whenText } from '../format.ts';
import type { Earlier } from '../earlier.ts';
import { readScan } from './item-codes.ts';
import { plainlyTag, readKind, splitTap, tagBytes } from '../tag-number.ts';
import type { ScannedEvent } from '../plugin-api.ts';

/** What the one scan box answers: it came back, go to a page, something to know, or a refusal. */
export type ScanAnswer =
	| { kind: 'in'; ok: true; verdict: string; message: string; who?: string; bookingId: number; itemId?: number; again?: boolean }
	| { kind: 'go'; ok: true; href: string }
	/** `about`: what it was, for a plugin to say what can be done next. `calm`: an answer, not a refusal. */
	| { kind: 'info'; ok: false; verdict: string; message: string; link?: { href: string; label: string }; calm?: boolean; about?: About }
	| { kind: 'no'; ok: false; verdict: string; message: string; link?: { href: string; label: string }; about?: About };
type About = Omit<ScannedEvent, 'may'>;

const BOOKING = /^#\s*(\d{1,9})$/;

/**
 * What a label is, with nothing checked in: the page to open. For somebody who only wants to know.
 * @param raw A label, a tag, or a booking's number like #12.
 * @returns Where to go, or that nothing has that label.
 */
export async function lookUp(raw: string, s?: Store): Promise<ScanAnswer> {
	const text = raw.trim();
	if (!text) return { kind: 'no', ok: false, verdict: 'Nothing scanned', message: 'Scan a label, or type a code or a booking number like #12.' };
	const b = BOOKING.exec(text);
	if (!b) {
		const found = await findByCode(text, s);
		if (found) return { kind: 'go', ok: true, href: found.kind === 'item' ? `/admin/items/${found.id}` : found.kind === 'kit' ? `/admin/kits/${found.id}` : `/admin/models/${found.id}` };
	}
	const id = b ? Number(b[1]) : /^\d{1,9}$/.test(text) ? Number(text) : 0;
	if (id && (await get(sql`SELECT 1 AS x FROM bookings WHERE id = ${id}`, s))) return { kind: 'go', ok: true, href: `/admin/bookings/${id}` };
	if (b) return { kind: 'no', ok: false, verdict: 'No such booking', message: `There is no booking #${b[1]}.` };
	return { kind: 'no', ok: false, verdict: 'Not found', message: await unknown(await readScan(text, s), text, s) };
}

/**
 * Works out what a scan at the one box means. Gear that is out comes back; anything else leads to where it can go out.
 * @param raw A label, a tag, or a booking's number like #12.
 * @param earlier Records the return at the time it really happened.
 * @returns What to say, how it should look and sound, and a link to what comes next.
 */
export async function scanStation(raw: string, staffId: number | null, now = new Date(), s?: Store, earlier?: Earlier): Promise<ScanAnswer> {
	const text = raw.trim();
	if (!text) return { kind: 'no', ok: false, verdict: 'Nothing scanned', message: 'Scan a label, or type a code or a booking number like #12.' };
	const asBooking = async (id: number) =>
		(await get<{ id: number }>(sql`SELECT id FROM bookings WHERE id = ${id}`, s)) ? { kind: 'go' as const, ok: true as const, href: `/admin/bookings/${id}` } : null;
	const b = BOOKING.exec(text);
	if (b) return (await asBooking(Number(b[1]))) ?? { kind: 'no', ok: false, verdict: 'No such booking', message: `There is no booking #${b[1]}.` };

	const r = await scanIn(text, staffId, { now, earlier }, s);
	if (r.ok) return {
		kind: 'in', ok: true, verdict: r.what ? `${r.what} is back` : 'Checked in', message: r.rest ?? r.message, who: r.borrower,
		bookingId: r.bookingId!, itemId: r.itemId, again: r.again
	};

	// Not checked in: say what it is instead, with somewhere to go.
	const code = await readScan(text, s);
	const item = await get<{ id: number; code: string; model: string; status: string; out_on: number | null }>(
		sql`SELECT i.id, i.code, m.name AS model, i.status,
		      (SELECT a.booking_id FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out_on
		    FROM items i JOIN models m ON m.id = i.model_id WHERE upper(i.code) = ${code.toUpperCase()}`,
		s
	);
	if (item && item.out_on === null) {
		const aside = await setAsideFor(item.code, 0, s);
		const where = item.status === 'retired'
			? 'It is retired.'
			: item.status === 'lost'
				? 'It is marked lost: found, set it back in service on its page.'
				: item.status === 'maintenance'
					? 'It is in maintenance.'
					: aside ? `It is set aside for booking #${aside.booking_id}, for ${aside.borrower}, ${whenText(aside.pickup_at)}.` : 'It is on the shelf.';
		return {
			kind: 'info', ok: false, verdict: 'Not out',
			message: `${item.model} (${item.code}) isn’t out, so there was nothing to check in. ${where}`,
			link: { href: `/admin/items/${item.id}`, label: `Open ${item.code}` },
			about: { found: 'item', id: item.id, code: item.code, tag: null }
		};
	}
	const kit = await get<{ id: number; code: string; name: string }>(sql`SELECT id, code, name FROM kits WHERE upper(code) = ${code}`, s);
	if (kit) {
		const about: About = { found: 'kit', id: kit.id, code: kit.code, tag: null }, open = { href: `/admin/kits/${kit.id}`, label: 'Open kit' };
		if (r.action) return { kind: 'info', ok: false, calm: true, verdict: kit.name, message: r.message, link: r.action, about };
		const n = (await get<{ here: number; lost: number }>(
			sql`SELECT count(CASE WHEN status <> 'lost' THEN 1 END) AS here, count(CASE WHEN status = 'lost' THEN 1 END) AS lost FROM items WHERE kit_id = ${kit.id} AND status <> 'retired'`,
			s
		))!;
		const here = Number(n.here), lost = Number(n.lost);
		const words = !here && !lost
			? 'It has no pieces yet.'
			: `${!here ? 'No piece of it is in' : here === 1 ? (lost ? '1 piece is in' : 'Its one piece is in') : `${lost ? '' : 'All '}${here} pieces are in`}${lost ? `, and ${lost} ${lost === 1 ? 'is' : 'are'} marked lost` : ''}. Nothing is out.`.replace(
				/^./, (c) => `On record: ${c.toLowerCase()}`
			);
		return { kind: 'info', ok: false, calm: true, verdict: kit.name, message: words, link: open, about };
	}
	if (r.message === ID_CARD) return { kind: 'no', ok: false, verdict: 'Not gear', message: ID_CARD };
	// Digits alone that aren't a code: a booking number typed without its #.
	if (/^\d{1,9}$/.test(text)) {
		const go = await asBooking(Number(text));
		if (go) return go;
	}
	// A tag on nothing yet: a new sticker, most likely. What it reads as goes with it.
	const tap = splitTap(text), number = tap ? tap.number : code;
	const about: About | undefined = !item && tagBytes(number) && (tap || plainlyTag(number)) ? { found: null, id: null, code: number, tag: tap ? 'nfc' : readKind(number) } : undefined;
	return { kind: 'no', ok: false, verdict: item ? 'Not checked in' : 'Not found', message: r.message, about };
}

/** This person's check-ins by scan in the last 12 hours, newest first: the list beside the box. */
/** A scan just undone, for the words on the Scan page: the piece, out again, and with whom. */
export const undoneScan = (assignmentId: number, s?: Store) =>
	get<{ code: string; model: string; booking_id: number; borrower: string }>(
		sql`SELECT i.code, m.name AS model, a.booking_id, br.name AS borrower FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id
		    JOIN bookings b ON b.id = a.booking_id JOIN borrowers br ON br.id = b.borrower_id WHERE a.id = ${assignmentId} AND a.in_at IS NULL`,
		s
	);

/**
 * What this person checked in over the last 12 hours, with whether it can still be undone.
 * @returns The newest first.
 */
export async function recentScans(staffId: number, now = new Date(), s?: Store) {
	const since = new Date(now.getTime() - 12 * 3600_000).toISOString();
	return all<{
		id: number; at: string; came: string | null; code: string; model: string; booking_id: number; borrower: string; still_out: number;
		moved_on: number
	}>(
		sql`SELECT a.id, coalesce(a.in_recorded_at, a.in_at) AS at, CASE WHEN a.in_recorded_at IS NOT NULL THEN a.in_at END AS came, i.code, m.name AS model, a.booking_id, br.name AS borrower,
		      (SELECT count(*) FROM assignments o WHERE o.booking_id = a.booking_id AND o.in_at IS NULL)
		        + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.booking_id = a.booking_id) AS still_out,
		      (SELECT count(*) FROM assignments n WHERE n.item_id = a.item_id AND n.id > a.id) AS moved_on
		    FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id
		    JOIN bookings b ON b.id = a.booking_id JOIN borrowers br ON br.id = b.borrower_id
		    WHERE a.in_by = ${staffId} AND a.in_how = 'scan' AND coalesce(a.in_recorded_at, a.in_at) >= ${since}
		    ORDER BY coalesce(a.in_recorded_at, a.in_at) DESC, a.id DESC LIMIT 25`,
		s
	);
}
