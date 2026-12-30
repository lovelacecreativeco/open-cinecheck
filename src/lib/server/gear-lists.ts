// The lists a counter works from, for one booking: the pull list (what to get ready and where it lives), the checkout
// list (every piece that went out, for the person who takes it) and the still-out list (what is not back yet), and all
// of what is booked, which an agreement is signed for. As data,
// so the PDF, the API and an email say the same; `listSpec` turns one into a document for the one PDF drawer.
//
// Nothing about a person beyond their name is on them, and no note, strike or hold: the checkout and still-out lists
// are handed over.
import { sql } from 'kysely';
import { calendarDays, dayText, dayYearText, whenText, whenYearText } from '../format.ts';
import { inGroups, type GearGroup } from '../gear-order.ts';
import { formatMoney } from '../money.ts';
import type { BookingList, BookingListPiece, BookingListRow, DocumentSpec, DocumentTable } from '../plugin-api.ts';
import { lineWords } from '../stock.ts';
import { lower, sayTerms, type Terms } from '../terms.ts';
import { TO_GO } from './custody.ts';
import { pickupsOn } from './day-sheet.ts';
import { joinPdfs } from './document-pdf.ts';
import { all, get, type Store } from './db.ts';
import { gearGroups, groupBy, type GearThing } from './gear-groups.ts';
import { coreFor } from './plugin-core.ts';
import { currencyOf, enabledPlugins, itemValues, modelValues } from './plugins.ts';
import { readSettings, setSetting } from './settings.ts';

/** Which list: what to get ready, what went out, what is still out, or all of what is booked. */
export type ListKind = BookingList['kind'];
/** The kinds, in the order a booking goes through them. */
export const LIST_KINDS: readonly ListKind[] = ['pull', 'out', 'due', 'booked'];
/** What each list is called. */
export const LIST_NAMES: Record<ListKind, string> = { pull: 'Pull list', out: 'Checkout list', due: 'Still out', booked: 'Gear list' };

/** A piece inside a kit. */
export type ListPiece = BookingListPiece;
/** One line of a list. */
export type ListRow = BookingListRow;
/** A list for one booking. */
export type GearList = BookingList;

/** Whether lists show what gear is worth. Yes until somebody says no. */
export const listValues = async (s?: Store): Promise<boolean> => (await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = 'list_values'`, s))?.value !== 'no';
/** Saves that. */
export const setListValues = (yes: boolean, s?: Store) => setSetting('list_values', yes ? 'yes' : 'no', s);

/** Codes said beside a line to pull: a few to look for, not a stock list. */
const CODES_SAID = 5;
/** Places said beside a line to pull. */
const PLACES_SAID = 3;

type Row = ListRow & { group?: GearGroup };
/** A line found, what to group it by, and whether something on it has no value kept. */
interface Found { row: ListRow; thing: GearThing; unvalued?: boolean }

/** What pieces are worth, for more of them than are asked about at a time. */
async function worthOf(itemIds: number[], s?: Store): Promise<Record<number, number>> {
	const out: Record<number, number> = {};
	for (let i = 0; i < itemIds.length; i += 2000) Object.assign(out, (await itemValues(itemIds.slice(i, i + 2000), s)).values);
	return out;
}
const place = sql`coalesce(l.sort, 0) AS place, coalesce(l.name, '') AS loc`;

/** Rows of the same thing become one when nothing tells them apart but their codes: eight stands are one line with
 *  eight codes. A piece with a serial number keeps its own line, since that is what gets written down. */
function together<T extends ListPiece>(rows: T[]): T[] {
	const out: T[] = [], at = new Map<string, T>();
	for (const r of rows) {
		const had = r.serial ? undefined : at.get(r.name);
		if (had) {
			had.qty += r.qty;
			had.codes.push(...r.codes);
			had.value_cents = had.value_cents === null && r.value_cents === null ? null : (had.value_cents ?? 0) + (r.value_cents ?? 0);
		} else {
			out.push(r);
			if (!r.serial) at.set(r.name, r);
		}
	}
	return out;
}

/** What still has to be handed over on a booking, with where to find it. */
async function toPull(bookingId: number, pickupAt: string, now: Date, terms: Terms, s?: Store): Promise<Found[]> {
	const lines = await all<{
		id: number; qty: number; model_id: number | null; kit_model_id: number | null; option_id: number | null; name: string;
		option: string | null; label: string | null; tracking: string | null; code: string | null; options: number; place: string | null
	}>(
		sql`SELECT l.id, ${TO_GO} AS qty, l.model_id, l.kit_model_id, l.option_id, coalesce(m.name, km.name) AS name, o.name AS option, m.option_label AS label, m.tracking, coalesce(o.code, m.code) AS code, (SELECT x.name FROM locations x WHERE x.id = m.location_id) AS place,
		           (SELECT count(*) FROM model_options x WHERE x.model_id = l.model_id) AS options
		    FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id
		    WHERE l.booking_id = ${bookingId} AND ${TO_GO} > 0 ORDER BY l.id`,
		s
	);
	const out: Found[] = [];
	// Two lines of one model (one option and any) are not offered the same pieces.
	const offered = new Set<string>();
	for (const l of lines) {
		const qty = Number(l.qty);
		const row: ListRow = {
			name: l.model_id ? lineWords(l.name, l.label ?? '', l.option, Number(l.options) > 0) : l.name, qty, codes: [], serial: '',
			value_cents: null, kit: !!l.kit_model_id, counted: l.tracking === 'bulk', where: '', inside: [], notes: []
		};
		if (row.counted) {
			if (l.code) row.codes = [l.code];
			row.where = l.place ?? '';
			out.push({ row, thing: { modelId: l.model_id } });
			continue;
		}
		// On the shelf now, in the order to walk to it.
		const shelf = (
			l.model_id
				? await all<{ id: number; code: string; place: number; loc: string }>(
						sql`SELECT i.id, i.code, ${place} FROM items i LEFT JOIN locations l ON l.id = i.location_id WHERE i.model_id = ${l.model_id} AND i.status = 'in_service' AND i.kit_id IS NULL
						      AND (${l.option_id === null ? sql`1 = 1` : sql`i.option_id = ${l.option_id}`}) AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL)
						    ORDER BY CASE WHEN l.id IS NULL THEN 1 ELSE 0 END, l.sort, lower(l.name), i.code`,
						s
					)
				: await all<{ id: number; code: string; place: number; loc: string }>(
						sql`SELECT k.id, k.code, ${place} FROM kits k LEFT JOIN items mi ON mi.id = coalesce(k.main_item_id, (SELECT min(x.id) FROM items x WHERE x.kit_id = k.id)) LEFT JOIN locations l ON l.id = mi.location_id
						    WHERE k.kit_model_id = ${l.kit_model_id} AND k.status = 'in_service' AND EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost'))
						      AND NOT EXISTS (SELECT 1 FROM items i JOIN assignments a ON a.item_id = i.id WHERE i.kit_id = k.id AND a.in_at IS NULL)
						    ORDER BY CASE WHEN l.id IS NULL THEN 1 ELSE 0 END, l.sort, lower(l.name), k.code`,
						s
					)
		).filter((x) => !offered.has(`${row.kit}|${x.id}`));
		const take = shelf.slice(0, qty);
		if (l.option_id !== null || !Number(l.options)) for (const x of take) offered.add(`${row.kit}|${x.id}`);
		const more = shelf.length - Math.min(shelf.length, CODES_SAID);
		row.codes = shelf.slice(0, CODES_SAID).map((x) => x.code);
		if (more > 0) row.notes.push(`${more} more on the shelf`);
		// None there now: where they are kept is still where to look, and where the one coming back will be.
		const places = [...new Set(take.length ? take.map((x) => x.loc).filter(Boolean) : await keptAt(l, s))];
		row.where = places.slice(0, PLACES_SAID).join('; ') + (places.length > PLACES_SAID ? ` and ${places.length - PLACES_SAID} more` : '');
		if (shelf.length < qty) row.notes.push(await comesBack(l, qty - shelf.length, shelf.length, pickupAt, bookingId, now, terms, s));
		if (row.kit && shelf.length) row.inside = await sameInside(shelf.map((x) => Number(x.id)), s);
		out.push({ row, thing: l.model_id ? { modelId: l.model_id, itemId: shelf[0]?.id ?? null } : { kitModelId: l.kit_model_id, kitId: shelf[0]?.id ?? null } });
	}
	return out;
}

/** Where the pieces of a line's gear are kept, in the order to walk, whether they are there now or not. */
async function keptAt(l: { model_id: number | null; kit_model_id: number | null; option_id: number | null }, s?: Store): Promise<string[]> {
	return (
		await all<{ name: string }>(
			sql`SELECT DISTINCT l.name, l.sort FROM items i JOIN locations l ON l.id = i.location_id LEFT JOIN kits k ON k.id = i.kit_id
			    WHERE i.status = 'in_service' AND ${l.model_id ? sql`i.model_id = ${l.model_id} AND i.kit_id IS NULL AND (${l.option_id === null ? sql`1 = 1` : sql`i.option_id = ${l.option_id}`})` : sql`k.kit_model_id = ${l.kit_model_id} AND k.status = 'in_service' AND i.id = coalesce(k.main_item_id, (SELECT min(x.id) FROM items x WHERE x.kit_id = k.id))`}
			    ORDER BY l.sort, l.name`,
			s
		)
	).map((r) => r.name);
}

/** Said when the shelf has too few: how many, and which bookings bring one back first. */
async function comesBack(
	l: { model_id: number | null; kit_model_id: number | null; option_id: number | null }, short: number, here: number, pickupAt: string,
	bookingId: number, now: Date, terms: Terms, s?: Store
): Promise<string> {
	const next = await all<{ id: number; return_at: string }>(
		sql`SELECT DISTINCT b.id, b.return_at FROM assignments a JOIN bookings b ON b.id = a.booking_id JOIN items i ON i.id = a.item_id LEFT JOIN kits k ON k.id = a.kit_id
		    WHERE a.in_at IS NULL AND b.id <> ${bookingId} AND ${l.model_id ? sql`i.model_id = ${l.model_id} AND a.kit_id IS NULL AND (${l.option_id === null ? sql`1 = 1` : sql`i.option_id = ${l.option_id}`})` : sql`k.kit_model_id = ${l.kit_model_id}`}
		    ORDER BY b.return_at, b.id LIMIT 3`,
		s
	);
	const say = `${here ? `Only ${here} on the shelf` : 'None on the shelf'}`;
	const first = next.filter((b) => b.return_at <= pickupAt || new Date(b.return_at) < now).slice(0, Math.min(short, 3));
	if (!first.length) return `${say}.`;
	const word = lower(terms.booking);
	return `${say}. Back first: ${first.map((b) => `${word} #${b.id}, ${new Date(b.return_at) < now ? `was due ${whenText(b.return_at)}` : whenText(b.return_at)}`).join('; ')}.`;
}

/** What is in the kits, when every one of them holds the same; nothing when they differ. */
async function sameInside(kitIds: number[], s?: Store): Promise<ListPiece[]> {
	const rows = await all<{ kit_id: number; name: string; n: number }>(
		sql`SELECT i.kit_id, m.name, count(*) AS n FROM items i JOIN models m ON m.id = i.model_id WHERE i.kit_id IN (${sql.join(kitIds.slice(0, 200))}) AND i.status NOT IN ('retired', 'lost') GROUP BY i.kit_id, m.name ORDER BY lower(m.name)`,
		s
	);
	const of = new Map<number, string>();
	for (const r of rows) of.set(Number(r.kit_id), `${of.get(Number(r.kit_id)) ?? ''}${r.n}×${r.name}\n`);
	if (new Set(of.values()).size !== 1) return [];
	return rows.filter((r) => Number(r.kit_id) === Number(rows[0].kit_id)).map((r) => ({ name: r.name, qty: Number(r.n), codes: [], serial: '', value_cents: null }));
}

/** What one kit of a kind is worth: its pieces added up, when that comes to the same for every kit there is of it. Null
 *  when they differ or no piece has a value; `whole` is false when some piece has none. */
async function kitWorth(kitIds: number[], s?: Store): Promise<{ value: number | null; whole: boolean }> {
	const none = { value: null, whole: false };
	if (!kitIds.length) return none;
	const pieces: Array<{ id: number; kit_id: number }> = [];
	for (let i = 0; i < kitIds.length; i += 500) pieces.push(
		...(await all<{ id: number; kit_id: number }>(sql`SELECT id, kit_id FROM items WHERE kit_id IN (${sql.join(kitIds.slice(i, i + 500))}) AND status NOT IN ('retired', 'lost')`, s))
	);
	const worth = await worthOf(pieces.map((p) => Number(p.id)), s), sum = new Map<number, number>(kitIds.map((id) => [id, 0]));
	for (const p of pieces) sum.set(Number(p.kit_id), (sum.get(Number(p.kit_id)) ?? 0) + (worth[Number(p.id)] ?? 0));
	const sums = new Set(sum.values()), value = [...sums][0];
	if (sums.size !== 1 || !pieces.some((p) => worth[Number(p.id)] !== undefined)) return none;
	return { value, whole: pieces.every((p) => worth[Number(p.id)] !== undefined) };
}

/** All of what is booked, whether it went out or not: kinds of gear and how many, never single pieces. */
async function onBooking(bookingId: number, values: boolean, s?: Store): Promise<Found[]> {
	const lines = await all<{ qty: number; model_id: number | null; kit_model_id: number | null; name: string; option: string | null; label: string | null; tracking: string | null; options: number }>(
		sql`SELECT l.qty, l.model_id, l.kit_model_id, coalesce(m.name, km.name) AS name, o.name AS option, m.option_label AS label, m.tracking, (SELECT count(*) FROM model_options x WHERE x.model_id = l.model_id) AS options
		    FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id WHERE l.booking_id = ${bookingId} ORDER BY l.id`,
		s
	);
	const each = values && lines.length ? (await modelValues(lines.flatMap((l) => (l.model_id ? [Number(l.model_id)] : [])), s)).values : {};
	const out: Found[] = [];
	for (const l of lines) {
		const kits = l.kit_model_id ? await all<{ id: number }>(sql`SELECT id FROM kits WHERE kit_model_id = ${l.kit_model_id} AND status = 'in_service' ORDER BY id`, s) : [];
		const kit = values && l.kit_model_id ? await kitWorth(kits.map((k) => Number(k.id)), s) : { value: null, whole: true };
		const v = l.model_id ? each[Number(l.model_id)] : (kit.value ?? undefined), qty = Number(l.qty);
		out.push({
			row: {
				name: l.model_id ? lineWords(l.name, l.label ?? '', l.option, Number(l.options) > 0) : l.name, qty, codes: [], serial: '',
				value_cents: v === undefined ? null : v * qty, kit: !!l.kit_model_id, counted: l.tracking === 'bulk', where: '',
				inside: kits.length ? await sameInside(kits.map((k) => Number(k.id)), s) : [], notes: []
			},
			thing: { modelId: l.model_id, kitModelId: l.kit_model_id },
			unvalued: v === undefined || !kit.whole
		});
	}
	return out;
}

/** What was handed over on a booking: everything, or only what isn't back. */
async function handedOver(bookingId: number, onlyOut: boolean, values: boolean, s?: Store): Promise<Found[]> {
	// A piece handed over twice is one piece: its last time says whether it is back.
	const pieces = await all<{
		item_id: number; kit_id: number | null; in_at: string | null; code: string; serial: string; model: string; option: string | null;
		label: string; kit: string | null; kit_code: string | null; main: number
	}>(
		sql`SELECT a.item_id, a.kit_id, a.in_at, i.code, i.serial, m.name AS model, o.name AS option, m.option_label AS label, k.name AS kit, k.code AS kit_code, CASE WHEN k.main_item_id = i.id THEN 1 ELSE 0 END AS main
		    FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN kits k ON k.id = a.kit_id
		    WHERE a.booking_id = ${bookingId} AND a.id = (SELECT max(x.id) FROM assignments x WHERE x.booking_id = a.booking_id AND x.item_id = a.item_id) ${onlyOut ? sql`AND a.in_at IS NULL` : sql``}
		    ORDER BY i.code`,
		s
	);
	const worth = values && pieces.length ? await worthOf(pieces.map((p) => Number(p.item_id)), s) : {};
	const out: Found[] = [];
	const kits = new Map<number, typeof pieces>();
	const loose: Array<ListRow & { thing: GearThing; back: number }> = [];
	// What is back is not in this person's hands: no value beside it, so the sum is what they hold.
	const pieceOf = (p: (typeof pieces)[number]): ListPiece =>
		({ name: p.option ? lineWords(p.model, p.label, p.option, true) : p.model, qty: 1, codes: [p.code], serial: p.serial, value_cents: p.in_at ? null : (worth[Number(p.item_id)] ?? null) });
	for (const p of pieces) {
		if (p.kit_id) kits.set(Number(p.kit_id), [...(kits.get(Number(p.kit_id)) ?? []), p]);
		else loose.push({ ...pieceOf(p), kit: false, counted: false, where: '', inside: [], notes: [], thing: { itemId: Number(p.item_id) }, back: p.in_at ? 1 : 0 });
	}
	// Pieces that are back stand apart from the ones that aren't, so a row is one or the other.
	for (const { thing, back, ...row } of [...together(loose.filter((r) => !r.back)), ...together(loose.filter((r) => r.back))]) out.push({
		row: { ...row, notes: back ? ['Back already'] : [] }, thing,
		unvalued: pieces.some((p) => !p.kit_id && !p.in_at && row.codes.includes(p.code) && worth[Number(p.item_id)] === undefined)
	});
	for (const [id, inKit] of kits) {
		const isBack = (p: (typeof pieces)[number]) => !!p.in_at;
		const inside = [...inKit].sort((a, b) => Number(b.main) - Number(a.main) || a.model.localeCompare(b.model) || a.code.localeCompare(b.code));
		const back = inside.filter(isBack).length;
		out.push({
			row: {
				name: inKit[0].kit ?? 'Kit', qty: 1, codes: [inKit[0].kit_code ?? ''].filter(Boolean), serial: '', value_cents: null, kit: true,
				counted: false, where: '', inside: together(inside.map(pieceOf)),
				notes: back ? [back === inside.length ? 'Back already' : `${back} of its ${inside.length} pieces ${back === 1 ? 'is' : 'are'} back`] : []
			},
			thing: { kitId: id },
			unvalued: inside.some((p) => !p.in_at && worth[Number(p.item_id)] === undefined)
		});
	}
	// Counted stock: how many are out now, or how many went out when they are back.
	const counted = await all<{ model_id: number; option_id: number | null; name: string; option: string | null; label: string; code: string | null; went: number; now: number; booked: number }>(
		sql`SELECT bm.model_id, bm.option_id, m.name, o.name AS option, m.option_label AS label, coalesce(o.code, m.code) AS code,
		           sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE 0 END) AS went, sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END) AS now,
		           (SELECT sum(l.qty) FROM booking_lines l WHERE l.booking_id = ${bookingId} AND l.model_id = bm.model_id) AS booked
		    FROM bulk_moves bm JOIN models m ON m.id = bm.model_id LEFT JOIN model_options o ON o.id = bm.option_id
		    WHERE bm.booking_id = ${bookingId} GROUP BY bm.model_id, bm.option_id, m.name, o.name, m.option_label, o.code, m.code`,
		s
	);
	const each = values && counted.length ? (await modelValues(counted.map((c) => Number(c.model_id)), s)).values : {};
	for (const c of counted) {
		const now = Number(c.now), qty = onlyOut ? now : Math.max(now, Math.min(Number(c.went), Number(c.booked ?? c.went)));
		if (qty <= 0) continue;
		const v = each[Number(c.model_id)];
		out.push({
			row: {
				name: c.option ? lineWords(c.name, c.label, c.option, true) : c.name, qty, codes: c.code ? [c.code] : [], serial: '',
				value_cents: v === undefined || !now ? null : v * now, kit: false, counted: true, where: '', inside: [],
				notes: qty > now ? [now ? `${qty - now} back already` : 'Back already'] : []
			},
			thing: { modelId: Number(c.model_id) },
			unvalued: now > 0 && v === undefined
		});
	}
	return out;
}

/**
 * One of a booking's lists.
 * @param bookingId The booking.
 * @param kind Which list.
 * @param o `now` for a test.
 * @returns The list, with no groups when there is nothing on it, or null when there is no such booking.
 */
export async function gearList(bookingId: number, kind: ListKind, o: { now?: Date } = {}, s?: Store): Promise<GearList | null> {
	const now = o.now ?? new Date();
	const b = await get<GearList['booking'] & { dropped_at: string | null }>(
		sql`SELECT b.id, b.status, br.name AS borrower, b.pickup_at, b.return_at, b.note, b.dropped_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ${bookingId}`,
		s
	);
	if (!b) return null;
	const { terms } = await readSettings(s);
	const live = b.status === 'reserved' || b.status === 'out';
	const found = kind === 'booked'
		? await onBooking(b.id, await listValues(s), s)
		: kind === 'pull' ? (live ? await toPull(b.id, b.pickup_at, now, terms, s) : []) : await handedOver(b.id, kind === 'due', await listValues(s), s);
	const groups = await gearGroups(found.map((f) => f.thing), s);
	const rows: Row[] = found.map((f, i) => ({ ...f.row, group: groups[i] }));
	const by = await groupBy(s);
	const left = kind === 'out' && live
		? (await get<{ n: number; kits: number }>(
			sql`SELECT coalesce(sum(${TO_GO}), 0) AS n, coalesce(sum(CASE WHEN l.kit_model_id IS NOT NULL THEN ${TO_GO} ELSE 0 END), 0) AS kits FROM booking_lines l WHERE l.booking_id = ${b.id}`,
			s
		))!
		: { n: 0, kits: 0 };
	const held = kind === 'out' ? await handedOver(b.id, true, false, s) : found;
	const piecesIn = (f: Array<{ row: { kit: boolean; qty: number; inside: ListPiece[] } }>) =>
		f.reduce((n, { row: r }) => n + (r.kit && r.inside.length && byPiece(kind) ? r.inside.reduce((m, p) => m + p.qty, 0) : r.qty), 0);
	const values = rows.flatMap((r) => [r.value_cents, ...r.inside.map((p) => p.value_cents)]).filter((v): v is number => v !== null);
	return {
		kind,
		booking: { ...b, id: Number(b.id) },
		late: b.status === 'out' && !b.dropped_at && new Date(b.return_at) < now,
		grouped_by: by.label,
		by_location: by.value === 'location',
		groups: inGroups(rows).map((g) => ({ name: g.group, rows: g.rows.map(({ group: _, ...r }) => r) })),
		pieces: piecesIn(found),
		pieces_back: kind === 'out' ? piecesIn(found) - piecesIn(held) : 0,
		to_go: Math.max(0, Number(left.n)),
		kits_to_go: Math.max(0, Number(left.kits)),
		value_cents: kind !== 'pull' && values.length ? values.reduce((a, v) => a + v, 0) : null,
		value_complete: kind !== 'pull' && values.length > 0 && !found.some((f) => f.unvalued)
	};
}

/** On these lists a kit stands for the pieces that went with it; on the others it is one thing to find. */
const byPiece = (k: ListKind) => k === 'out' || k === 'due';

/** "3 days late", or "Late" on the day it was due. */
export function lateWords(returnAt: string, now: Date): string {
	const n = calendarDays(new Date(returnAt), now);
	return n < 1 ? 'Late' : `${n} ${n === 1 ? 'day' : 'days'} late`;
}

/** What a list says when there is nothing on it. */
export const nothingOn: Record<ListKind, string> = {
	pull: 'Nothing is left to get ready for this booking.',
	out: 'Nothing has gone out on this booking yet.',
	due: 'Nothing is out on this booking.',
	booked: 'Nothing is on this booking yet.'
};

const piece = (n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'}`;

/**
 * The table of a list, for a document: a box to tick, how many, what it is, then where it lives or its code, serial
 * and value.
 * @param list The list.
 * @param currency What values are written in, like USD.
 * @param o `boxes` false for a table that is read, not worked through (an agreement).
 * @returns The columns this list needs, its rows under their groups, and the sums.
 */
export function listTable(list: GearList, currency: string, o: { boxes?: boolean } = {}): DocumentTable {
	const pull = list.kind === 'pull', pieces = byPiece(list.kind), boxes = o.boxes ?? list.kind !== 'booked';
	const rows = list.groups.flatMap((g) => g.rows);
	const every = rows.flatMap((r) => [r, ...r.inside]);
	const worth = !pull && list.value_cents !== null, serials = pieces && every.some((r) => r.serial);
	// By place, the heading over them says it, even when it is the only one: this list is for walking to the gear.
	const byPlace = pull && list.by_location, where = pull && !byPlace && rows.some((r) => r.where);
	const single = rows.length === 1 && every.length === 1 && !worth && !list.pieces_back && !(list.kind === 'out' && list.to_go);
	const m = (c: number | null) => (c === null ? '' : formatMoney(c, currency));
	// One code has its column; a run of them goes under the name, where there is room for it.
	const code = (r: ListPiece) => (r.codes.length === 1 ? r.codes[0] : r.codes.length ? `${r.codes.length} labels` : '');
	const cells = (r: ListPiece, inside: boolean): string[] => [
		...(boxes ? [''] : []),
		inside && r.qty === 1 ? '' : String(r.qty),
		r.name,
		// Said, not left empty: a blank here reads as a misprint, and nobody knows where to walk.
		...(where ? [(r as ListRow).where || (inside ? '' : (r as ListRow).counted ? 'Counted stock' : 'No location')] : []),
		...(pieces ? [code(r)] : []),
		...(serials ? [r.serial] : []),
		...(worth ? [m(r.value_cents)] : [])
	];
	const under = (r: ListRow): string[] => [
		// On the shelf there may be more than are needed: any of them will do.
		pull ? (r.codes.length > r.qty ? `Any ${r.qty} of ${r.codes.join(', ')}` : r.codes.join(', ')) : r.codes.length > 1 ? r.codes.join(', ') : '',
		// More than one place under one place's heading: all of them, or the rest are never found.
		...(byPlace && r.where.includes('; ') ? [`In ${r.where}`] : []),
		...(byPlace && r.counted ? ['Counted stock'] : []),
		...(!pieces && r.inside.length ? [`In it: ${r.inside.map((p) => (p.qty > 1 ? `${p.qty} × ${p.name}` : p.name)).join('; ')}`] : []),
		...r.notes
	].filter(Boolean);
	return {
		columns: [
			...(boxes ? [{ label: '', width: 0.35, check: true as const }] : []),
			{ label: 'Qty', align: 'right' as const, width: 0.5 },
			{ label: 'Item', width: 4 },
			...(where ? [{ label: 'Where', width: 2.2 }] : []),
			...(pieces ? [{ label: 'Code', width: 1.5 }] : []),
			...(serials ? [{ label: 'Serial', width: 1.7 }] : []),
			...(worth ? [{ label: 'Value', align: 'right' as const, width: 1.3 }] : [])
		],
		rows: list.groups.flatMap((g) => [
			...(g.name && (list.groups.length > 1 || byPlace)
				? [{ group: g.name, value: piece(g.rows.reduce((n, r) => n + (r.kit && pieces && r.inside.length ? r.inside.reduce((x, p) => x + p.qty, 0) : r.qty), 0)) }]
				: []),
			...g.rows.flatMap((r) => [
				{ cells: cells(r, false), sub: under(r) },
				...(!pieces ? [] : r.inside.map((p) => ({ cells: cells(p, true), sub: p.codes.length > 1 ? [p.codes.join(', ')] : [], inside: true })))
			])
		]),
		// Over a single line of gear a sum would only say it again.
		totals: single ? [] : [
			{
				label: pull ? 'To get ready' : list.kind === 'due' ? 'Still out' : list.kind === 'out' ? (list.pieces_back ? 'Handed over' : 'Pieces') : 'In all',
				value: `${list.pieces}${list.pieces_back ? `, ${list.pieces_back} back already` : ''}`, strong: !worth
			},
			// Signed for as it is, this paper is not the whole booking.
			...(list.kind === 'out' && list.to_go
				? [{
					label: 'Still to go out',
					value: list.kits_to_go
						? [...(list.to_go > list.kits_to_go ? [piece(list.to_go - list.kits_to_go)] : []), `${list.kits_to_go} ${list.kits_to_go === 1 ? 'kit' : 'kits'}`].join(', ')
						: String(list.to_go)
				}]
				: []),
			...(worth ? [{ label: list.value_complete ? 'Total value' : 'Value (some not known)', value: m(list.value_cents), strong: true }] : [])
		]
	};
}

/**
 * A list as a document.
 * @param list The list.
 * @param o The program's words and currency, when it is printed, and the booking's address for a code to scan.
 * @returns What the PDF is drawn from. An empty list says so in words.
 */
export function listSpec(list: GearList, o: { terms: Terms; currency: string; now: Date; url?: string }): DocumentSpec {
	const { booking: b, kind } = list;
	const ref = `${o.terms.booking} #${b.id}`;
	// The one that is signed is kept for years, so its dates have theirs.
	const when = kind === 'out' ? whenYearText : whenText;
	return {
		kind: `${kind === 'pull' ? 'pull' : kind === 'out' ? 'checkout' : kind === 'due' ? 'still-out' : 'gear'}-list`,
		ref: b.id,
		title: LIST_NAMES[kind],
		number: ref,
		...(kind === 'due' && list.late ? { stamp: { text: lateWords(b.return_at, o.now), tone: 'danger' as const } } : {}),
		...(b.borrower ? { parties: [{ label: kind === 'pull' || kind === 'booked' ? 'For' : kind === 'out' ? 'Checked out to' : 'Out to', lines: [b.borrower] }] } : {}),
		...(o.url ? { scan: { text: o.url, label: `Scan to open ${lower(ref).replace(' #', '\u00a0#')}` } } : {}),
		facts: [
			{ label: 'Pickup', value: when(b.pickup_at) },
			{ label: kind === 'due' && list.late ? 'Was due' : 'Due back', value: when(b.return_at) },
			{ label: 'Printed', value: kind === 'out' ? dayYearText(o.now) : dayText(o.now) }
		],
		// Late: the counter refuses to hand out more until the return time is changed, so the list says so first. The note
		// is on the pull list only: it stays with staff, and the others may go with the gear.
		...(kind === 'pull' && list.groups.length && (list.late || b.note)
			? { intro: [list.late ? 'The return time has passed. Nothing more goes out until it is changed.' : '', b.note ? `Note: ${b.note}` : ''].filter(Boolean).join('\n') }
			: {}),
		...(list.groups.length ? { table: listTable(list, o.currency) } : { intro: sayTerms(nothingOn[kind], o.terms) }),
		// The checkout list is what a person takes away: room for both to sign it by hand.
		...(kind === 'out' && list.groups.length ? { signatures: [{ label: 'Received by', name: '', blank: true }, { label: 'Handed over by', name: '', blank: true }] } : {})
	};
}

/** The currency values are written in: the one an installed plugin keeps prices in, else dollars, as in the catalog. */
export const currencyNow = async (s?: Store) => currencyOf(await enabledPlugins(s)) || 'USD';

/**
 * A list as a PDF, with the program's letterhead.
 * @param list The list.
 * @param o `now` for a test; `url` is the booking's address, printed as a code to scan.
 * @returns The file and what to call it, or why it couldn't be made.
 */
export async function listPdf(list: GearList, o: { now?: Date; url?: string } = {}, s?: Store): Promise<{ ok: true; pdf: Uint8Array; filename: string } | { ok: false; message: string }> {
	const spec = listSpec(list, { terms: (await readSettings(s)).terms, currency: await currencyNow(s), now: o.now ?? new Date(), url: o.url });
	const r = await coreFor(null, s).document(spec);
	return r.ok ? { ok: true, pdf: r.pdf, filename: `${spec.kind}-${list.booking.id}.pdf` } : r;
}
/** The most pull lists in one file. */
export const PULLS_MAX = 60;
/**
 * The pull list of everybody who still has gear to pick up on a day, as one file, in the order they come.
 * @param day Any moment of the day.
 * @param o `now` for a test; `origin` is the site's address, for the code to scan on each.
 * @returns The file, how many lists are in it and how many didn't fit; no file when nobody comes; or why it couldn't be made.
 */
export async function pullListsPdf(day: Date, o: { now?: Date; origin?: string } = {}, s?: Store): Promise<{ ok: true; pdf: Uint8Array | null; lists: number; left: number }
	| { ok: false; message: string }> {
	const now = o.now ?? new Date();
	const who = await pickupsOn(day, { phones: false, now, max: 2000 }, s);
	const files: Uint8Array[] = [];
	for (const b of who.slice(0, PULLS_MAX)) {
		const list = await gearList(b.id, 'pull', { now }, s);
		if (!list?.groups.length) continue;
		const r = await listPdf(list, { now, url: o.origin ? `${o.origin}/admin/bookings/${b.id}` : undefined }, s);
		if (!r.ok) return r;
		files.push(r.pdf);
	}
	return { ok: true, pdf: files.length ? await joinPdfs(files) : null, lists: files.length, left: Math.max(0, who.length - PULLS_MAX) };
}
