// What visitors searched the shop for and didn't find: what to buy next, or what to call the gear you have. Only the words
// and how many looked for them on a day are kept, never who, and nothing that reads like a person's details.
import { createHash } from 'node:crypto';
import type { Block, PluginDb } from '../../lib/plugin-api.ts';
import { when } from '../kit.ts';
import { perPlace } from '../../lib/per-place.ts';

/** The table. */
export const MISSED = 'p_storefront_missed';
/** Days it is kept. */
export const MISSED_DAYS = 90;
/** The most different searches kept for one day: past it, a robot is trying words. */
const DAY_MOST = 100;
/** Its migration, in the plugin's list. */
export const missedMigration = `CREATE TABLE ${MISSED} (id INTEGER PRIMARY KEY, words TEXT NOT NULL, day TEXT NOT NULL, looked INTEGER NOT NULL, last_at TEXT NOT NULL, UNIQUE (words, day));
CREATE INDEX ${MISSED}_day ON ${MISSED}(day);`;

/**
 * What of a search may be kept: small letters, single spaces.
 * @returns Null for less than three letters or digits, more than forty characters or five words, an email or web address, or eight digits or
 *  more (a phone number): those were typed into the wrong box.
 */
export function keepable(q: string): string | null {
	const w = q.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
	if (w.length > 40 || w.split(' ').length > 5 || w.replace(/[^\p{L}\d]/gu, '').length < 3 || !/\p{L}/u.test(w)) return null;
	return /[@<>/\\]|www\.|\.(com|net|org)\b/.test(w) || w.replace(/\D/g, '').length > 7 ? null : w;
}

/** Who looked for what today, so one person going back and forth counts once. Forgotten at midnight and at a restart. */
const today = perPlace(() => ({ day: '', seen: new Set<string>(), last: new Map<string, { words: string; at: number }>() }));
/** The list narrows as somebody types, so a longer search this soon after a shorter one is the same one, further on. */
const STILL_TYPING = 20_000;
/**
 * Counts a search that found nothing.
 * @param network The visitor's network as a key; without one nothing is counted twice or once, but always.
 */
export async function missed(db: PluginDb, q: string, network: string | undefined, now: Date): Promise<void> {
	const words = keepable(q), day = now.toISOString().slice(0, 10);
	if (!words) return;
	if (network) {
		if (today.day !== day || today.seen.size > 5000) { today.day = day; today.seen.clear(); today.last.clear(); }
		const k = createHash('sha256').update(`${network}|${words}`).digest('base64');
		if (today.seen.has(k)) return;
		today.seen.add(k);
		const last = today.last.get(network);
		today.last.set(network, { words, at: now.getTime() });
		if (last && words.startsWith(last.words) && now.getTime() - last.at < STILL_TYPING) {
			await db.run(`UPDATE ${MISSED} SET looked = looked - 1 WHERE words = ? AND day = ?`, last.words, day);
			await db.run(`DELETE FROM ${MISSED} WHERE looked < 1 AND day = ?`, day);
		}
	}
	const had = await db.get<{ id: number }>(`SELECT id FROM ${MISSED} WHERE words = ? AND day = ?`, words, day);
	if (!had && Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${MISSED} WHERE day = ?`, day))?.n ?? 0) >= DAY_MOST) return;
	await db.run(
		`INSERT INTO ${MISSED} (words, day, looked, last_at) VALUES (?, ?, 1, ?) ON CONFLICT (words, day) DO UPDATE SET looked = ${MISSED}.looked + 1, last_at = excluded.last_at`,
		words, day, now.toISOString()
	);
}

/** Forgets what is older than ninety days. */
export const forgetMissed = (db: PluginDb, now: Date) => db.run(`DELETE FROM ${MISSED} WHERE day < ?`, new Date(now.getTime() - MISSED_DAYS * 86_400_000).toISOString().slice(0, 10));

/** The part of the staff page about them; null while there are none. */
export async function missedBlock(db: PluginDb, zone: string): Promise<Block | null> {
	const rows = await db.all<{ words: string; looked: number; last_at: string }>(
		`SELECT words, sum(looked) AS looked, max(last_at) AS last_at FROM ${MISSED} GROUP BY words ORDER BY sum(looked) DESC, max(last_at) DESC LIMIT 50`
	);
	return rows.length ? {
		type: 'section', title: 'Searched for, and not on the shop', id: 'missed', blocks: [
			{ type: 'text', text: `The last ${MISSED_DAYS} days. If you have it under another name, put that word in its description. If not, this is what to buy next.` },
			{ type: 'table', caption: 'Searches that found nothing', columns: ['Words', 'Times', 'Last'], rows: rows.map((r) => ({ cells: [r.words, String(r.looked), when(r.last_at, zone)] })) }
		]
	} : null;
}
