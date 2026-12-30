// A day on paper (/paper): who picks up, what comes back and what is late, each with its gear, so the counter can run
// from a printout while the app is down. Read only, and nothing about a person beyond their name unless asked for.
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import { dayAt, fromWall, startOfDay } from '../format.ts';
import { TO_GO, WENT } from './custody.ts';

/** One booking on the printed day. */
export interface SheetRow {
	id: number; borrower: string; phone: string; pickup_at: string; return_at: string; partly?: boolean; gear: string[]
}
/** The most bookings in each part of the sheet. */
export const SHEET_MAX = 200;

/**
 * The day an address asks for.
 * @param v What `?day=` says, like 2026-12-26.
 * @param now The moment it is asked.
 * @returns Noon of that day, so it is that day whatever the clocks do; `now` when it isn't a day.
 */
export function sheetDay(v: string | null, now: Date): Date {
	const m = v ? /^(20\d{2})-(\d{2})-(\d{2})$/.exec(v) : null;
	if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[3]) < 1 || Number(m[3]) > 31) return now;
	return fromWall(Number(m[1]), Number(m[2]), Number(m[3]), 12, 0);
}

type Pickup = { id: number; borrower: string; phone: string; pickup_at: string; return_at: string; partly: boolean };
/** Who still has gear to pick up on a day. Home and the day on paper both read it here, so they can't disagree. A
 *  booking partly picked up is still one while a booked piece has never gone out. Home also has the ones from earlier
 *  days that wait for their gear, until their return time. */
export async function pickupsOn(day: Date, o: { phones: boolean; now?: Date; max?: number }, s?: Store): Promise<Pickup[]> {
	const now = o.now ?? new Date();
	const start = startOfDay(day).toISOString();
	const end = dayAt(day, 1, 0).toISOString();
	const today = start <= now.toISOString() && now.toISOString() < end;
	const rows = await all<Omit<Pickup, 'partly'> & { partly: number }>(
		sql`SELECT b.id, br.name AS borrower, ${o.phones ? sql`br.phone` : sql`''`} AS phone, b.pickup_at, b.return_at, CASE WHEN ${WENT} THEN 1 ELSE 0 END AS partly
		    FROM bookings b JOIN borrowers br ON br.id = b.borrower_id
		    WHERE (b.pickup_at >= ${start}${today ? sql` OR b.status = 'reserved'` : sql``}) AND b.pickup_at < ${end} AND b.return_at > ${now.toISOString()} AND b.status IN ('reserved', 'out')
		      AND EXISTS (SELECT 1 FROM booking_lines l WHERE l.booking_id = b.id AND ${TO_GO} > 0) ORDER BY b.pickup_at, b.id LIMIT ${o.max ?? SHEET_MAX}`,
		s
	);
	return rows.map((r) => ({ ...r, partly: !!Number(r.partly) }));
}

/**
 * What a counter needs to run a day from paper.
 * @param day Any moment of the day.
 * @param o `phones` puts phone numbers on it: only for somebody who may see people.
 * @returns Who picks up, what is late, what comes back and what was dropped off and not scanned yet, each booking with its gear.
 */
export async function daySheet(day: Date, o: { phones: boolean; now?: Date }, s?: Store) {
	const start = startOfDay(day).toISOString();
	const end = dayAt(day, 1, 0).toISOString();
	const now = (o.now ?? new Date()).toISOString();
	type B = { id: number; borrower: string; phone: string; pickup_at: string; return_at: string };
	const cols = sql`b.id, br.name AS borrower, ${o.phones ? sql`br.phone` : sql`''`} AS phone, b.pickup_at, b.return_at FROM bookings b JOIN borrowers br ON br.id = b.borrower_id`;
	const pickups = await pickupsOn(day, o, s);
	const late = await all<B>(sql`SELECT ${cols} WHERE b.status = 'out' AND b.dropped_at IS NULL AND b.return_at < ${now} ORDER BY b.return_at, b.id LIMIT ${SHEET_MAX}`, s);
	const back = await all<B>(
		sql`SELECT ${cols} WHERE b.status = 'out' AND b.dropped_at IS NULL AND b.return_at >= ${now} AND b.return_at >= ${start} AND b.return_at < ${end} ORDER BY b.return_at, b.id LIMIT ${SHEET_MAX}`,
		s
	);
	// Left here and not scanned yet: neither late nor still to come.
	const dropped = await all<B & { dropped_at: string }>(sql`SELECT b.dropped_at, ${cols} WHERE b.status = 'out' AND b.dropped_at IS NOT NULL ORDER BY b.dropped_at, b.id LIMIT ${SHEET_MAX}`, s);

	const booked = new Map<number, string[]>();
	if (pickups.length)
		for (const l of await all<{ booking_id: number; qty: number; name: string }>(
			sql`SELECT l.booking_id, ${TO_GO} AS qty, coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name) AS name
			    FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN model_options o ON o.id = l.option_id LEFT JOIN kit_models km ON km.id = l.kit_model_id
			    WHERE l.booking_id IN (${sql.join(pickups.map((b) => b.id))}) AND ${TO_GO} > 0 ORDER BY l.id`,
			s
		))
			booked.set(l.booking_id, [...(booked.get(l.booking_id) ?? []), `${Number(l.qty)} × ${l.name}`]);

	const out = new Map<number, string[]>();
	const ids = [...late, ...back, ...dropped].map((b) => b.id);
	if (ids.length) {
		// A kit is one line with its label; a loose item is its own; counted pieces are a number.
		const items = await all<{ booking_id: number; kit: string | null; kit_code: string | null; model: string; code: string }>(
			sql`SELECT a.booking_id, k.name AS kit, k.code AS kit_code, m.name AS model, i.code FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = a.kit_id
			    WHERE a.in_at IS NULL AND a.booking_id IN (${sql.join(ids)}) ORDER BY a.id`,
			s
		);
		const kits = new Map<string, number>();
		for (const i of items) if (i.kit_code) kits.set(`${i.booking_id}|${i.kit_code}`, (kits.get(`${i.booking_id}|${i.kit_code}`) ?? 0) + 1);
		const said = new Set<string>();
		for (const i of items) {
			const key = `${i.booking_id}|${i.kit_code}`;
			if (i.kit_code && said.has(key)) continue;
			said.add(key);
			out.set(i.booking_id, [...(out.get(i.booking_id) ?? []), i.kit_code ? `${i.kit} (${i.kit_code}), ${kits.get(key)} in it` : `${i.model} (${i.code})`]);
		}
		for (const c of await all<{ booking_id: number; name: string; n: number }>(
			sql`SELECT bm.booking_id, m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END AS name, sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END) AS n
			    FROM bulk_moves bm JOIN models m ON m.id = bm.model_id LEFT JOIN model_options o ON o.id = bm.option_id WHERE bm.booking_id IN (${sql.join(ids)}) GROUP BY bm.booking_id, m.name, o.name ORDER BY m.name`,
			s
		))
			if (Number(c.n) > 0) out.set(c.booking_id, [...(out.get(c.booking_id) ?? []), `${Number(c.n)} × ${c.name}`]);
	}
	const with_ = (rows: B[], g: Map<number, string[]>): SheetRow[] => rows.map((b) => ({ ...b, gear: g.get(b.id) ?? [] }));
	return { pickups: with_(pickups, booked), late: with_(late, out), back: with_(back, out), dropped: with_(dropped, out).map((r, i) => ({ ...r, dropped_at: dropped[i].dropped_at })) };
}
