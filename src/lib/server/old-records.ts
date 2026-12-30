// What is kept, and for how long: old emails, old activity, and people who have had nothing here for a long time. All of it
// stays until an administrator says otherwise (Settings → What is kept). Nothing goes in the first week after a change, and
// the page shows who and how much before anything is saved. What is still open for somebody keeps them, and the reason is said.
import { sql } from 'kysely';
import { fromWall } from '../format.ts';
import { NO_END } from '../no-end.ts';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { readSettings, setSetting } from './settings.ts';
import { job } from './jobs.ts';
import { personLinks } from './merge-people.ts';
import { forgetPerson as askForget, keepsPerson } from './plugins.ts';
import { perPlace } from '../per-place.ts';

/** How long each kind is kept: days for emails, months for the others. 0 keeps it for good. */
export interface KeepRules { emails: number; activity: number; people: number }
/** What each may be set to besides "for good". Short enough times would take away what is still needed. */
export const KEEP_CHOICES = { emails: [30, 90, 180, 365], activity: [12, 24, 36, 60], people: [12, 24, 36, 60] } as const;
/** The days between saying it and the first removal. */
export const WAIT_DAYS = 7;
/** The name a person has once their details are gone. */
export const GONE = 'Removed person';
const DAY = 86400_000, A_RUN = 100;
const STATE = 'keep_rules', LAST = 'old_records_ran', NONE: KeepRules = { emails: 0, activity: 0, people: 0 };

interface Kept extends KeepRules { from: string | null }
const read = async (key: string, s?: Store) => (await get<{ value: string }>(sql`SELECT value FROM settings WHERE key = ${key}`, s))?.value ?? '';

/**
 * The rules now, and from when they hold.
 * @returns `from` is null while everything is kept.
 */
export async function keepRules(s?: Store): Promise<Kept> {
	try {
		const v = JSON.parse((await read(STATE, s)) || '{}') as Partial<Kept>;
		const one = (k: keyof KeepRules) => ((KEEP_CHOICES[k] as readonly number[]).includes(Number(v[k])) ? Number(v[k]) : 0);
		const r = { emails: one('emails'), activity: one('activity'), people: one('people') };
		return { ...r, from: r.emails || r.activity || r.people ? (v.from ?? null) : null };
	} catch {
		return { ...NONE, from: null };
	}
}

/** The moment that many months before now, on the calendar: 24 months before March 5 is March 5. */
export function monthsBefore(now: Date, months: number): Date {
	const d = new Date(now), day = d.getUTCDate();
	d.setUTCDate(1);
	d.setUTCMonth(d.getUTCMonth() - months);
	d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
	return d;
}

/** Whose last time here is before then, with nothing booked and nothing out. Plugins are asked after. */
const idle = (before: string, after: number, limit: number, s?: Store) => all<{ id: number; name: string; group_name: string; last: string }>(
	sql`SELECT * FROM (SELECT br.id, br.name, br.group_name, (SELECT max(t) FROM (SELECT br.created_at AS t UNION ALL SELECT b.return_at FROM bookings b WHERE b.borrower_id = br.id AND b.return_at <> ${NO_END} UNION ALL SELECT b.created_at FROM bookings b WHERE b.borrower_id = br.id
			UNION ALL SELECT a.in_at FROM assignments a JOIN bookings b ON b.id = a.booking_id WHERE b.borrower_id = br.id) AS times) AS last
		FROM borrowers br WHERE br.forgotten_at IS NULL AND br.id > ${after} AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.borrower_id = br.id AND b.status IN ('draft', 'reserved', 'out'))) AS x
	    WHERE last < ${before} ORDER BY id LIMIT ${limit}`, s
);

/** Somebody the rule would take the details of, or who stays, and why. */
export interface OldPerson { id: number; name: string; group_name: string; last: string; why: string | null }

/**
 * People with nothing here since then. Read-only.
 * @param before Their last time here is before this.
 * @param after Only those with a higher number: where the last look stopped.
 * @returns Each with `why` when something still keeps them: a plugin's own reason.
 */
export async function oldPeople(before: Date, after = 0, limit = 2000, s?: Store): Promise<OldPerson[]> {
	const rows = (await idle(before.toISOString(), after, limit, s)).map((r) => ({ ...r, id: Number(r.id) })), why = new Map<number, string>();
	for (let i = 0; i < rows.length; i += 500) for (const k of await keepsPerson(s, { borrowerIds: rows.slice(i, i + 500).map((r) => r.id), before: before.toISOString() })) why.set(k.borrowerId, k.why);
	return rows.map((r) => ({ ...r, why: why.get(r.id) ?? null }));
}

/** What the rules would remove if they held now. Read-only: what the page shows before anything is saved. */
export async function wouldGo(r: KeepRules, now = new Date(), s?: Store) {
	const n = async (q: ReturnType<typeof sql>) => Number((await get<{ n: number }>(q as never, s))?.n ?? 0);
	const people = r.people ? await oldPeople(monthsBefore(now, r.people), 0, 2000, s) : [];
	return {
		emails: r.emails ? await n(sql`SELECT count(*) AS n FROM email_log WHERE at < ${new Date(now.getTime() - r.emails * DAY).toISOString()} AND status <> 'waiting'`) : 0,
		activity: r.activity ? await n(sql`SELECT count(*) AS n FROM audit_log WHERE at < ${monthsBefore(now, r.activity).toISOString()}`) : 0,
		people: people.filter((p) => !p.why), kept: people.filter((p) => p.why)
	};
}

/** Whether these rules take anything sooner than those: a time where there was none, or a shorter one. */
export const shorter = (r: KeepRules, was: KeepRules) => (['emails', 'activity', 'people'] as const).some((k) => r[k] > 0 && (!was[k] || r[k] < was[k]));

/**
 * Saves the rules. What becomes shorter, or starts, waits a week before the first removal.
 * @returns What is wrong, or null when it is saved.
 */
export async function saveKeepRules(r: KeepRules, staffId: number | null, now = new Date(), s?: Store): Promise<string | null> {
	for (const k of ['emails', 'activity', 'people'] as const) if (r[k] !== 0 && !(KEEP_CHOICES[k] as readonly number[]).includes(r[k])) return 'Choose one of the times in the list.';
	return immediate(async () => {
		const was = await keepRules(s);
		const from = shorter(r, was) ? new Date(now.getTime() + WAIT_DAYS * DAY).toISOString() : was.from;
		await setSetting(STATE, JSON.stringify({ emails: r.emails, activity: r.activity, people: r.people, from }), s);
		await audit('keep_rules', 'settings', null, { emails_days: r.emails, activity_months: r.activity, people_months: r.people }, staffId, s);
		return null;
	}, s);
}

/**
 * Why somebody's details can't be taken off now.
 * @param before For the nightly run: a sign-in or a visit since then keeps them. Left out when a person asks for it.
 * @returns The reasons in words; none means it can be done.
 */
export async function whyKept(id: number, before?: Date, s?: Store): Promise<string[]> {
	const open = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM bookings WHERE borrower_id = ${id} AND status IN ('draft', 'reserved', 'out')`, s))?.n ?? 0);
	return [...(open ? [`${open} open ${open === 1 ? 'booking' : 'bookings'}`] : []), ...(await keepsPerson(s, { borrowerIds: [id], before: before?.toISOString() })).map((k) => k.why)];
}

/**
 * Takes somebody's details off: name, email, phone, notes, student ID and your own fields, the notes on their bookings, the
 * emails sent to them and what plugins keep about them. Their bookings stay under "Removed person", so counts and what each
 * item went through stay true. Signed papers and issued invoices stay as they were signed. It can't be undone.
 * @param id Whose.
 * @param staffId Who asked, or null for the nightly run.
 * @param before For the nightly run: a visit since then keeps them.
 * @returns Why not, when something is still open.
 */
export async function forgetPerson(id: number, staffId: number | null, before?: Date, s?: Store): Promise<{ ok: true } | { ok: false; why: string[] }> {
	return immediate(async () => {
		const p = await get<{ id: number; email: string }>(sql`SELECT id, email FROM borrowers WHERE id = ${id} AND forgotten_at IS NULL`, s);
		if (!p) return { ok: false as const, why: ['they are gone already'] };
		const why = await whyKept(id, before, s);
		if (why.length) return { ok: false as const, why };
		// First the plugins, while the person can still be read; one that fails undoes all of it.
		await askForget(s, { borrowerId: id }, staffId);
		// Rows that go with a person by their own table's rule go now: sign-ins, sign-in links, an order that waits.
		for (const l of (await personLinks(s)).filter((l) => l.gone)) await run(sql`DELETE FROM ${sql.ref(l.tbl)} WHERE ${sql.ref(l.col)} = ${id}`, s);
		await run(sql`DELETE FROM record_fields WHERE entity = 'borrower' AND entity_id = ${id}`, s);
		await run(sql`DELETE FROM email_log WHERE booking_id IN (SELECT id FROM bookings WHERE borrower_id = ${id})`, s);
		// An address two records share is still the other one's.
		if (p.email
			&& !(await get(sql`SELECT 1 AS x FROM borrowers WHERE lower(email) = lower(${p.email}) AND id <> ${id}`, s))) await run(sql`DELETE FROM email_log WHERE lower(to_email) = lower(${p.email})`, s);
		await run(sql`UPDATE bookings SET note = '' WHERE borrower_id = ${id} AND note <> ''`, s);
		const at = nowIso();
		await run(
			sql`UPDATE borrowers SET name = ${`${GONE} ${id}`}, email = '', phone = '', notes = '', student_key = NULL, student_hint = '', forgotten_at = ${at}, updated_at = ${at} WHERE id = ${id}`,
			s
		);
		await audit('person_forgotten', 'borrower', id, {}, staffId, s);
		return { ok: true as const };
	}, s);
}

/** Why somebody's details stay, as one sentence. */
export const keptWords = (why: string[]) => `Their details can’t be taken off yet: ${why.map((w) => w.charAt(0).toLowerCase() + w.slice(1)).join('; ')}. Nothing was changed.`;

/** What one night's run did, for the page. */
export interface LastRun { at: string; emails: number; activity: number; people: number }
/** The last night something was looked at, or null. */
export async function lastRun(s?: Store): Promise<LastRun | null> {
	try {
		return JSON.parse((await read(LAST, s)) || 'null') as LastRun | null;
	} catch {
		return null;
	}
}

/** The next time it may run: three in the morning, once a night, never before the week is over. */
export function dueNow(from: string | null, last: string | null, now: Date, zone: string): boolean {
	if (!from || now.toISOString() < from) return false;
	const [y, m, d] = now.toLocaleDateString('en-CA', { timeZone: zone }).split('-').map(Number), three = fromWall(y, m, d, 3, 0, zone);
	return now >= three && (!last || new Date(last) < three);
}

/** The minute's turn: written down as a job only when it had something to do, so a failing night shows on System status. */
export async function oldRecords(now = new Date(), s?: Store): Promise<void> {
	const r = await keepRules(s);
	if (dueNow(r.from, (await lastRun(s))?.at ?? null, now, (await readSettings(s)).timeZone)) await job('old-records', () => removeOld(now, s), now, s);
}

const night = perPlace(() => ({ spot: 0, wrong: 0, sum: { emails: 0, activity: 0, people: 0 } }));
/**
 * The nightly removal, a little each minute so nobody at the counter waits for it.
 * @returns Whether this night is done, or null when nothing is due.
 * @throws Error at the end of a night when somebody's details couldn't be taken off, so System status says so.
 */
export async function removeOld(now = new Date(), s?: Store): Promise<boolean | null> {
	const r = await keepRules(s);
	if (!dueNow(r.from, (await lastRun(s))?.at ?? null, now, (await readSettings(s)).timeZone)) return null;
	const DB = 2000;
	// The newest line of Activity always stays: other programs read on from its number.
	const some = async (table: 'email_log' | 'audit_log', before: string) =>
		(await run(
			sql`DELETE FROM ${sql.ref(table)} WHERE id IN (SELECT id FROM ${sql.ref(table)} WHERE at < ${before} ${table === 'email_log' ? sql`AND status <> 'waiting'` : sql`AND id < (SELECT max(id) FROM audit_log)`} ORDER BY id LIMIT ${DB})`,
			s
		)).changes;
	const emails = r.emails ? await some('email_log', new Date(now.getTime() - r.emails * DAY).toISOString()) : 0;
	const activity = r.activity ? await some('audit_log', monthsBefore(now, r.activity).toISOString()) : 0;
	night.sum.emails += emails; night.sum.activity += activity;
	let people: OldPerson[] = [];
	if (r.people) {
		const before = monthsBefore(now, r.people);
		people = await oldPeople(before, night.spot, A_RUN, s);
		for (const p of people) {
			// One that goes wrong stays whole and holds up nobody else; the night then counts as failed, and says how many.
			if (!p.why) await forgetPerson(p.id, null, before, s).then((d) => { if (d.ok) night.sum.people++; }, (e) => { night.wrong++; console.error(`[jobs] old-records: person ${p.id}:`, (e as Error).message); });
			night.spot = p.id;
		}
	}
	if (emails === DB || activity === DB || people.length === A_RUN) return false;
	const { sum, wrong: failed } = night;
	await setSetting(LAST, JSON.stringify({ at: now.toISOString(), ...sum }), s);
	if (sum.emails || sum.activity || sum.people) await audit('old_records_removed', 'program', null, sum, null, s);
	night.spot = night.wrong = 0;
	night.sum = { emails: 0, activity: 0, people: 0 };
	if (failed) throw new Error(`The details of ${failed} ${failed === 1 ? 'person' : 'people'} couldn’t be taken off. They are whole, and tried again tomorrow night.`);
	return true;
}
