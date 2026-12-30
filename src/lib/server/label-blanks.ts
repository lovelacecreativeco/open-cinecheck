// Blank labels: printed ahead, stuck on gear as it is unpacked, and scanned when the gear is added. Their codes are the
// program's own, kept aside so nothing else gets them, and only a code from here can be given to new gear by hand.
import { sql } from 'kysely';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { newCode } from './codes.ts';
import { normalizeScan } from '../item-code.ts';

/** The most made at one time. */
export const BLANKS_MAX = 300;
/** The codes in what was scanned or typed: one a line, or with spaces or commas between. */
export const codesIn = (text: string) => text.split(/[\s,;]+/).map((x) => normalizeScan(x)).filter(Boolean);

/**
 * Makes codes for blank labels.
 * @param n How many, 1 to 300.
 * @returns When they were made, which is how they are printed together, and the codes.
 */
export async function makeBlanks(n: number, staffId: number | null, s?: Store): Promise<{ at: string; codes: string[] }> {
	return await immediate(async () => {
		let at = nowIso();
		// Two sheets made in the same moment would print as one.
		while (await get(sql`SELECT 1 AS x FROM label_blanks WHERE made_at = ${at}`, s)) at = new Date(Date.parse(at) + 1).toISOString();
		const codes: string[] = [];
		for (let i = 0; i < Math.min(BLANKS_MAX, Math.max(1, Math.trunc(n))); i++) {
			const code = await newCode(s);
			await run(sql`INSERT INTO label_blanks (code, made_at, staff_id) VALUES (${code}, ${at}, ${sql.raw(staffId ? String(Math.trunc(staffId)) : 'NULL')})`, s);
			codes.push(code);
		}
		await audit('labels_blank', 'labels', null, { labels: codes.length }, staffId, s);
		return { at, codes };
	}, s);
}

/** The sheets of blank labels with some not on anything yet, newest first. */
export async function blankSheets(s?: Store): Promise<Array<{ at: string; left: number }>> {
	return (await all<{ at: string; left: number }>(sql`SELECT made_at AS at, count(*) AS "left" FROM label_blanks GROUP BY made_at ORDER BY made_at DESC LIMIT 20`, s))
		.map((r) => ({ at: r.at, left: Number(r.left) }));
}

/** Whether a code stands on a blank label that is on nothing yet. */
export const isBlank = async (code: string, s?: Store) => !!(await get(sql`SELECT 1 AS x FROM label_blanks WHERE code = ${code}`, s));

/**
 * Takes codes off the blank labels, because they go on new gear now. Call it in the same transaction that makes the gear.
 * @returns What is wrong with the first that can't be used, in words; null when all were taken.
 */
export async function takeBlanks(codes: readonly string[], s?: Store): Promise<string | null> {
	const seen = new Set<string>();
	for (const code of codes) {
		if (seen.has(code)) return `${code} is there twice. Each piece has a label of its own.`;
		seen.add(code);
		if (!(await isBlank(code, s))) return `${code} isn’t one of your blank labels, or it is on something already. Scan it on the counter page to see what it is on.`;
	}
	for (const code of codes) await run(sql`DELETE FROM label_blanks WHERE code = ${code}`, s);
	return null;
}

/**
 * Throws away the blank labels of one sheet that are on nothing: it was never printed, or it got lost.
 * @returns How many.
 */
export async function dropBlanks(at: string, staffId: number | null, s?: Store): Promise<number> {
	const n = (await run(sql`DELETE FROM label_blanks WHERE made_at = ${at}`, s)).changes;
	if (n) await audit('labels_blank_dropped', 'labels', null, { labels: n }, staffId, s);
	return n;
}
