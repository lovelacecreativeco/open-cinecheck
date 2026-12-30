// The email that says a part of the program stopped working (automatic, off until chosen: auto-emails.ts has its words).
// System status and Home say the same to whoever looks; this reaches an administrator on the day nobody does. In a file
// of its own because it asks System status, which the emails' own list never loads.
import { sql } from 'kysely';
import { whenText } from '../format.ts';
import { autoEmail } from './auto-emails.ts';
import { all, get, run, type Store } from './db.ts';
import { systemStatus, type Check } from './status.ts';
import { perPlace } from '../per-place.ts';

/** How long a part has to be broken before anybody is told: a server that starts again isn't trouble. */
export const TROUBLE_AFTER = 15 * 60_000;
/** How long it has to work before the same thing breaking is told again: one that comes and goes is one email. */
export const QUIET_AFTER = 60 * 60_000;
/** How often the checks are looked at for this. */
export const LOOK_EVERY = 5 * 60_000;

/** What is broken now or was a moment ago, by check: since when, and since when it works again. */
export type Seen = Record<string, { since: string; well?: string; told?: boolean }>;

/**
 * Pure: what is broken since when, and what is worth telling now.
 * @param was What was known at the last look.
 * @param bad The checks that are broken now.
 * @returns What to remember for the next look, and the checks to tell of.
 */
export function troubleNow(was: Seen, bad: readonly Pick<Check, 'key'>[], now: Date): { seen: Seen; tell: string[] } {
	const at = now.toISOString(), seen: Seen = {}, tell: string[] = [], broken = new Set(bad.map((b) => b.key));
	for (const [key, x] of Object.entries(was)) {
		if (broken.has(key)) continue;
		const well = x.well ?? at;
		if (now.getTime() - Date.parse(well) < QUIET_AFTER) seen[key] = { ...x, well };
	}
	for (const key of broken) {
		const had = Object.hasOwn(was, key) ? was[key] : undefined, back = !!had?.well && now.getTime() - Date.parse(had.well) >= QUIET_AFTER;
		const x = had && !back ? { since: had.since, ...(had.told ? { told: true } : {}) } : { since: at };
		if (!x.told && now.getTime() - Date.parse(x.since) >= TROUBLE_AFTER) {
			tell.push(key);
			x.told = true;
		}
		seen[key] = x;
	}
	return { seen, tell };
}

const KEY = 'trouble_seen';
const last = perPlace(() => ({ looked: 0 }));

/**
 * Tells every administrator of a part that has been broken for a quarter of an hour, once each time it breaks. Run every
 * minute; it looks every five. Email that can't be sent raises its event for whatever listens, and no email about it waits
 * to go out after it is over.
 * @param often How often to look, for a test.
 * @returns What it told of.
 */
export async function tellTrouble(now = new Date(), s?: Store, often = LOOK_EVERY): Promise<string[]> {
	if (now.getTime() - last.looked < often && now.getTime() >= last.looked) return [];
	last.looked = now.getTime();
	const bad = (await systemStatus(now, s)).filter((c) => c.state === 'error');
	const kept = await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = ${KEY}`, s);
	if (!bad.length && !kept) return [];
	let was: Seen = {};
	try {
		was = JSON.parse(kept?.value ?? '{}') as Seen;
	} catch { /* unreadable: start again */ }
	const { seen, tell } = troubleNow(was, bad, now);
	const to = tell.length ? (await all<{ email: string }>(sql`SELECT email FROM staff WHERE role = 'admin' AND removed_at IS NULL`, s)).map((r) => r.email) : [];
	const origin = (process.env.ORIGIN ?? '').replace(/\/+$/, '');
	for (const key of tell) {
		const c = bad.find((x) => x.key === key)!, since = whenText(seen[key].since);
		await autoEmail(
			'core.system_trouble',
			{
				to: key === 'email' ? [] : to, once: `${key} ${seen[key].since}`, kind: 'system_trouble',
				data: { part: key, since: seen[key].since }, values: { what: c.name, says: c.says, since, link: `${origin}/admin/settings/status` }
			},
			null, s
		);
	}
	// Written after telling: a crash in between asks again, and `once` keeps it to one email.
	if (Object.keys(seen).length) await run(sql`INSERT INTO settings (key, value) VALUES (${KEY}, ${JSON.stringify(seen)}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, s);
	else await run(sql`DELETE FROM settings WHERE key = ${KEY}`, s);
	return tell;
}
