// The print list: which labels still have to be printed. One list, fed from everywhere: new gear whose code the program
// made, a new item in place of an old one, a worn label from an item's page, an audit, another program. Printing a label from
// anywhere takes it off, and what was just printed can be put back when the sheet jammed.
import { sql } from 'kysely';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';

/** Why a label is on the list: the gear is new, or its label is worn or gone. */
export type LabelWhy = 'new' | 'worn';
/** One label on the list. */
export interface WaitingLabel { kind: 'item' | 'kit'; id: number; code: string; name: string; why: LabelWhy; added_at: string; by: string | null }
/** How long what was printed can be put back. */
export const BACK_DAYS = 7;

const whole = (v: readonly number[] | undefined) => [...new Set((v ?? []).filter((x) => Number.isSafeInteger(x) && x > 0))];

/**
 * Puts labels on the list. One that is waiting already stays as it is; one printed before waits again. Retired and lost gear
 * is left out.
 * @param what The items and kits, and why.
 * @param staffId Who asks, or null for the program itself.
 * @returns How many are on the list now that weren't.
 */
export async function queueLabels(what: { items?: readonly number[]; kits?: readonly number[]; why?: LabelWhy }, staffId: number | null, s?: Store): Promise<number> {
	const at = nowIso(), why = what.why === 'new' ? 'new' : 'worn';
	let n = 0;
	for (const [col, table, ids] of [['item_id', 'items', whole(what.items)], ['kit_id', 'kits', whole(what.kits)]] as const) {
		const c = sql.ref(col), t = sql.ref(table);
		for (let i = 0; i < ids.length; i += 500)
			n += (await run(
				sql`INSERT INTO label_queue (${c}, why, added_at, staff_id) SELECT x.id, ${why}, ${at}, ${sql.raw(staffId ? String(Math.trunc(staffId)) : 'NULL')} FROM ${t} x WHERE x.status NOT IN ('retired', 'lost') AND x.id IN (${sql.join(ids.slice(i, i + 500))})
				    ON CONFLICT (${c}) DO UPDATE SET why = excluded.why, added_at = excluded.added_at, staff_id = excluded.staff_id, printed_at = NULL WHERE label_queue.printed_at IS NOT NULL`, s
			)).changes;
	}
	return n;
}

/** The labels waiting now, kits first and then items, each by name. */
export function labelsWaiting(limit = 1000, s?: Store): Promise<WaitingLabel[]> {
	return all<WaitingLabel>(sql`SELECT * FROM (
		SELECT 'kit' AS kind, k.id AS id, k.code AS code, k.name AS name, q.why AS why, q.added_at AS added_at, st.name AS "by" FROM label_queue q JOIN kits k ON k.id = q.kit_id LEFT JOIN staff st ON st.id = q.staff_id WHERE q.printed_at IS NULL AND k.status NOT IN ('retired', 'lost')
		UNION ALL SELECT 'item', i.id, i.code, m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, q.why, q.added_at, st.name FROM label_queue q JOIN items i ON i.id = q.item_id JOIN models m ON m.id = i.model_id
			LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN staff st ON st.id = q.staff_id WHERE q.printed_at IS NULL AND i.status NOT IN ('retired', 'lost')
	) AS x ORDER BY CASE kind WHEN 'kit' THEN 0 ELSE 1 END, lower(name), code LIMIT ${limit}`, s);
}

/** How many labels wait, and how many of them are for new gear. */
export async function labelCount(s?: Store): Promise<{ waiting: number; fresh: number }> {
	const r = await get<{ n: number; f: number | null }>(
		sql`SELECT count(*) AS n, sum(CASE WHEN q.why = 'new' THEN 1 ELSE 0 END) AS f FROM label_queue q LEFT JOIN items i ON i.id = q.item_id LEFT JOIN kits k ON k.id = q.kit_id WHERE q.printed_at IS NULL AND coalesce(i.status, k.status) NOT IN ('retired', 'lost')`, s
	);
	return { waiting: Number(r?.n ?? 0), fresh: Number(r?.f ?? 0) };
}

/**
 * Notes that labels were printed, from wherever: those on the list come off it.
 * @param codes The codes on the labels.
 */
export async function labelsPrinted(codes: readonly string[], now = new Date(), s?: Store): Promise<number> {
	const at = now.toISOString();
	let n = 0;
	for (let i = 0; i < codes.length; i += 500) {
		const some = sql.join(codes.slice(i, i + 500));
		n += (await run(
			sql`UPDATE label_queue SET printed_at = ${at} WHERE printed_at IS NULL AND (item_id IN (SELECT id FROM items WHERE code IN (${some})) OR kit_id IN (SELECT id FROM kits WHERE code IN (${some})))`,
			s
		)).changes;
	}
	await run(sql`DELETE FROM label_queue WHERE printed_at IS NOT NULL AND printed_at < ${new Date(now.getTime() - 30 * 86400_000).toISOString()}`, s);
	return n;
}

/** What came off the list by being printed in the last days, newest first: each time, and how many. */
export async function printedLately(now = new Date(), s?: Store): Promise<{ at: string; n: number }[]> {
	return (await all<{ at: string; n: number }>(
		sql`SELECT printed_at AS at, count(*) AS n FROM label_queue WHERE printed_at >= ${new Date(now.getTime() - BACK_DAYS * 86400_000).toISOString()} GROUP BY printed_at ORDER BY printed_at DESC LIMIT 5`,
		s
	)).map((r) => ({ at: r.at, n: Number(r.n) }));
}
/**
 * Puts back what was printed at one time: the printer jammed, or the sheet was wrong.
 * @param at When, exactly as `printedLately` says it.
 */
export const putBack = async (at: string, s?: Store): Promise<number> => (await run(sql`UPDATE label_queue SET printed_at = NULL WHERE printed_at = ${at}`, s)).changes;

/**
 * Takes labels off the list without printing them.
 * @param what The items and kits, or `all`.
 * @returns How many were waiting and aren't now.
 */
export async function dropLabels(what: { items?: readonly number[]; kits?: readonly number[] } | 'all', staffId: number | null, s?: Store): Promise<number> {
	return immediate(async () => {
		let n = 0;
		if (what === 'all') n = (await run(sql`DELETE FROM label_queue WHERE printed_at IS NULL`, s)).changes;
		else
			for (const [col, ids] of [['item_id', whole(what.items)], ['kit_id', whole(what.kits)]] as const)
				for (let i = 0; i < ids.length; i += 500) n += (await run(sql`DELETE FROM label_queue WHERE printed_at IS NULL AND ${sql.ref(col)} IN (${sql.join(ids.slice(i, i + 500))})`, s)).changes;
		if (n) await audit('labels_dropped', 'labels', null, { labels: n }, staffId, s);
		return n;
	}, s);
}
