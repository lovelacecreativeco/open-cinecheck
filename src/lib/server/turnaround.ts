// Gear that comes back and goes out again on the same day: when the shelf has too few for today's pickups, the pieces
// due back today are the ones to keep at the counter. Read only; the day's list, Home and a check-in all ask here.
import { sql } from 'kysely';
import { all, type Store } from './db.ts';
import { dayAt, startOfDay } from '../format.ts';
import { TO_GO } from './custody.ts';
import { pickupsOn } from './day-sheet.ts';

/** Something to keep at the counter when it comes back. */
export interface Keep {
	/** The booking it comes back from. */
	from: number;
	name: string;
	/** Its label, or a counted thing's. Empty when it has none. */
	code: string;
	qty: number;
	/** The booking it goes out on, and when that is picked up. */
	to: number;
	at: string;
}

type Unit = { what: string; option: number | null; n: number };

/**
 * What to keep at the counter on a day.
 * @param day Any moment of the day.
 * @param o `now` for a test.
 * @returns What comes back that day and is needed again before it ends, first pickup first. Empty when the shelf has enough.
 */
export async function keepAtCounter(day: Date, o: { now?: Date } = {}, s?: Store): Promise<Keep[]> {
	const pickups = await pickupsOn(day, { phones: false, now: o.now }, s);
	if (!pickups.length) return [];
	const at = new Map(pickups.map((p, i) => [Number(p.id), { at: p.pickup_at, order: i }]));
	const need = (
		await all<{ booking_id: number; model_id: number | null; kit_model_id: number | null; option_id: number | null; n: number }>(
			sql`SELECT l.booking_id, l.model_id, l.kit_model_id, l.option_id, ${TO_GO} AS n FROM booking_lines l WHERE l.booking_id IN (${sql.join([...at.keys()])}) AND ${TO_GO} > 0`,
			s
		)
	)
		// The first pickup takes from the shelf first; a line that names an option before one that takes any.
		.sort((a, b) => at.get(Number(a.booking_id))!.order - at.get(Number(b.booking_id))!.order || Number(a.option_id === null) - Number(b.option_id === null))
		.map((l) => ({ to: Number(l.booking_id), what: l.model_id ? `m${l.model_id}` : `k${l.kit_model_id}`, option: l.option_id === null ? null : Number(l.option_id), n: Number(l.n) }));
	const models = [...new Set(need.flatMap((n) => (n.what[0] === 'm' ? [Number(n.what.slice(1))] : [])))],
		kinds = [...new Set(need.flatMap((n) => (n.what[0] === 'k' ? [Number(n.what.slice(1))] : [])))];
	const some = (list: number[]) => (list.length ? sql.join(list) : sql`0`);

	// On the shelf now.
	const shelf: Unit[] = [
		...(await all<{ model_id: number; option_id: number | null; n: number }>(
			sql`SELECT i.model_id, i.option_id, count(*) AS n FROM items i JOIN models m ON m.id = i.model_id WHERE m.tracking = 'serial' AND i.model_id IN (${some(models)}) AND i.status = 'in_service' AND i.kit_id IS NULL
			      AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) GROUP BY i.model_id, i.option_id`,
			s
		)).map((r) => ({ what: `m${r.model_id}`, option: r.option_id === null ? null : Number(r.option_id), n: Number(r.n) })),
		...(await all<{ model_id: number; option_id: number | null; n: number }>(
			sql`SELECT m.id AS model_id, NULL AS option_id, m.on_hand - m.in_repair - (SELECT coalesce(sum(CASE WHEN x.kind = 'out' THEN x.qty ELSE -x.qty END), 0) FROM bulk_moves x WHERE x.model_id = m.id AND x.option_id IS NULL) AS n FROM models m WHERE m.tracking = 'bulk' AND m.id IN (${some(models)})
			    UNION ALL SELECT o.model_id, o.id, o.on_hand - o.in_repair - (SELECT coalesce(sum(CASE WHEN x.kind = 'out' THEN x.qty ELSE -x.qty END), 0) FROM bulk_moves x WHERE x.option_id = o.id) FROM model_options o JOIN models m ON m.id = o.model_id WHERE m.tracking = 'bulk' AND o.model_id IN (${some(models)})`,
			s
		)).map((r) => ({ what: `m${r.model_id}`, option: r.option_id === null ? null : Number(r.option_id), n: Number(r.n) })),
		...(await all<{ kit_model_id: number; n: number }>(
			sql`SELECT k.kit_model_id, count(*) AS n FROM kits k WHERE k.kit_model_id IN (${some(kinds)}) AND k.status = 'in_service' AND EXISTS (SELECT 1 FROM items i WHERE i.kit_id = k.id AND i.status NOT IN ('retired', 'lost'))
			      AND NOT EXISTS (SELECT 1 FROM items i JOIN assignments a ON a.item_id = i.id WHERE i.kit_id = k.id AND a.in_at IS NULL) GROUP BY k.kit_model_id`,
			s
		)).map((r) => ({ what: `k${r.kit_model_id}`, option: null, n: Number(r.n) }))
	];
	const take = (from: Unit[], want: { what: string; option: number | null; n: number }) => {
		for (const u of from) {
			if (!want.n) return;
			if (u.what !== want.what || (want.option !== null && u.option !== want.option) || u.n <= 0) continue;
			const n = Math.min(u.n, want.n);
			u.n -= n;
			want.n -= n;
		}
	};
	for (const n of need) take(shelf, n);
	const short = need.filter((n) => n.n > 0);
	if (!short.length) return [];

	// Coming back by the end of the day, the late ones first.
	const end = dayAt(startOfDay(day), 1, 0).toISOString();
	const back = [
		...(await all<{ id: number; model_id: number; option_id: number | null; name: string; code: string; return_at: string }>(
			sql`SELECT a.booking_id AS id, i.model_id, i.option_id, m.name, i.code, b.return_at FROM assignments a JOIN bookings b ON b.id = a.booking_id JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id
			    WHERE a.in_at IS NULL AND a.kit_id IS NULL AND b.status = 'out' AND b.return_at < ${end} AND i.model_id IN (${some(models)}) ORDER BY b.return_at, i.code`,
			s
		)).map((r) => ({ from: Number(r.id), what: `m${r.model_id}`, option: r.option_id === null ? null : Number(r.option_id), n: 1, name: r.name, code: r.code, due: r.return_at })),
		...(await all<{ id: number; kit_model_id: number; name: string; code: string; return_at: string }>(
			sql`SELECT DISTINCT a.booking_id AS id, k.kit_model_id, k.name, k.code, b.return_at FROM assignments a JOIN bookings b ON b.id = a.booking_id JOIN kits k ON k.id = a.kit_id
			    WHERE a.in_at IS NULL AND b.status = 'out' AND b.return_at < ${end} AND k.kit_model_id IN (${some(kinds)}) ORDER BY b.return_at, k.code`,
			s
		)).map((r) => ({ from: Number(r.id), what: `k${r.kit_model_id}`, option: null, n: 1, name: r.name, code: r.code, due: r.return_at })),
		...(await all<{ id: number; model_id: number; option_id: number | null; name: string; code: string | null; return_at: string; n: number }>(
			sql`SELECT x.booking_id AS id, x.model_id, x.option_id, m.name, coalesce(o.code, m.code) AS code, b.return_at, sum(CASE WHEN x.kind = 'out' THEN x.qty ELSE -x.qty END) AS n FROM bulk_moves x JOIN bookings b ON b.id = x.booking_id JOIN models m ON m.id = x.model_id LEFT JOIN model_options o ON o.id = x.option_id
			    WHERE b.status = 'out' AND b.return_at < ${end} AND x.model_id IN (${some(models)}) GROUP BY x.booking_id, x.model_id, x.option_id, m.name, o.code, m.code, b.return_at ORDER BY b.return_at`,
			s
		)).map((r) => ({ from: Number(r.id), what: `m${r.model_id}`, option: r.option_id === null ? null : Number(r.option_id), n: Number(r.n), name: r.name, code: r.code ?? '', due: r.return_at }))
	].sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
	const out: Keep[] = [];
	for (const want of short)
		for (const u of back) {
			if (!want.n) break;
			// Its own booking isn't a hand-over to somebody else.
			if (u.what !== want.what || (want.option !== null && u.option !== want.option) || u.n <= 0 || u.from === want.to) continue;
			const n = Math.min(u.n, want.n);
			u.n -= n;
			want.n -= n;
			out.push({ from: u.from, name: u.name, code: u.code, qty: n, to: want.to, at: at.get(want.to)!.at });
		}
	return out;
}
