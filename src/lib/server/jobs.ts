// What runs by itself, and when it last worked. Every minute job leaves one row in job_runs: a job that stops, or fails
// night after night, is said on Settings → System status, on Home to whoever can fix it, and by /healthz?jobs to a
// monitor, instead of in a log nobody reads.
import { sql } from 'kysely';
import { all, run, type Store } from './db.ts';
import { placeNow } from './place.ts';

/** The timer itself, and the core's own jobs. A plugin's is `plugin:<id>`. */
export const TIMER = 'timer';
/** The core's own jobs and what System status calls them. */
export const CORE_JOBS: Record<string, string> = {
	[TIMER]: 'The minute timer', uploads: 'Tidying up after imports', empty: 'Closing bookings with nothing left on them',
	'booking-emails': 'Telling people a booking changed', email: 'Sending email that is waiting', backup: 'The nightly backup',
	trouble: 'Telling administrators of trouble', shortages: 'Looking for bookings that are short of gear', pictures: 'Fetching pictures by their links', 'old-records': 'Removing old records'
};
/** A job that works is written down at most this often, so a quiet night isn't a write a job a minute. The timer
 *  itself is written down every time: "last ran" on System status has to be true to the minute. */
export const NOTE_MS = 5 * 60_000;
/** The timer is stopped when nothing ran for this long; a job is worth waking someone for when it failed this long. */
export const STALLED_MS = 15 * 60_000;
/**
 * How long a job may fail before System status and `/healthz?jobs` call it trouble: one bad minute is not an outage.
 */
export const FAILING_MS = 60 * 60_000;

/** An error as it may be shown: one line, no addresses of people and nothing that could be a key. */
export const safeError = (e: unknown): string =>
	String((e as Error)?.message ?? e ?? 'It failed')
		.replace(/\s+/g, ' ')
		.replace(/:\/\/[^\s/@]+@/g, '://')
		.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '(an email address)')
		.replace(/[A-Za-z0-9_+/=-]{24,}/g, '(hidden)')
		.trim()
		.slice(0, 200);

/** Notes that a job worked. Written only now and then, so a job that runs every minute doesn't write every minute. */
export async function jobOk(job: string, now = new Date(), s?: Store): Promise<void> {
	const at = now.toISOString();
	await run(
		sql`INSERT INTO job_runs (job, ok_at, error) VALUES (${job}, ${at}, '') ON CONFLICT (job) DO UPDATE SET ok_at = ${at}, failing_since = NULL, error = ''
		    WHERE job_runs.failing_since IS NOT NULL OR job_runs.ok_at IS NULL OR job_runs.ok_at <= ${new Date(now.getTime() - (job === TIMER ? 0 : NOTE_MS)).toISOString()}`,
		s
	);
}
/**
 * Notes that a job failed, and since when.
 * @param e What was thrown. Its message is kept only after anything secret is taken out.
 */
export async function jobFailed(job: string, e: unknown, now = new Date(), s?: Store): Promise<void> {
	const at = now.toISOString();
	const why = safeError(e);
	await run(
		sql`INSERT INTO job_runs (job, failed_at, failing_since, error) VALUES (${job}, ${at}, ${at}, ${why})
		    ON CONFLICT (job) DO UPDATE SET failed_at = ${at}, failing_since = coalesce(job_runs.failing_since, ${at}), error = ${why}`,
		s
	);
}
/** Run one job and write down how it went. Never throws: one job's failure doesn't stop the next. */
export async function job(name: string, f: () => unknown, now = new Date(), s?: Store): Promise<boolean> {
	try {
		await f();
		await jobOk(name, now, s).catch((e) => console.error(`[jobs] ${name}:`, (e as Error).message));
		return true;
	} catch (e) {
		console.error(`[jobs] ${name} failed:`, (e as Error).message);
		await jobFailed(name, e, now, s).catch(() => {});
		return false;
	}
}

/** What is known of one job. */
export interface JobRow { job: string; ok_at: string | null; failed_at: string | null; failing_since: string | null; error: string }
/** Whether the jobs run, and which don't. */
export interface JobsHealth { off: boolean; stalled: boolean; lastRun: string | null; failing: JobRow[]; ok: boolean }

/** Pure: how the jobs stand. `started` is when this server started: it gets a quarter hour to run its first. A plugin
 *  that isn't installed any more leaves its row behind, which says nothing. */
export function judgeJobs(rows: JobRow[], o: { off: boolean; started: Date; now: Date; plugins: ReadonlySet<string> }): JobsHealth {
	const live = rows.filter((r) => (r.job.startsWith('plugin:') ? o.plugins.has(r.job.slice(7)) : Object.hasOwn(CORE_JOBS, r.job)));
	const lastRun = live.find((r) => r.job === TIMER)?.ok_at ?? null;
	const since = Math.max(o.started.getTime(), lastRun ? new Date(lastRun).getTime() : 0);
	const stalled = !o.off && o.now.getTime() - since > STALLED_MS;
	const failing = o.off ? [] : live.filter((r) => r.failing_since);
	return { off: o.off, stalled, lastRun, failing, ok: !stalled && !failing.some((r) => o.now.getTime() - new Date(r.failing_since!).getTime() > FAILING_MS) };
}
/**
 * Looks at every job. A job that never ran since the server started long ago counts as stopped.
 * @param plugins The plugins that are on: a job of one that is off is no trouble.
 */
export async function jobsHealth(plugins: ReadonlySet<string>, now = new Date(), s?: Store): Promise<JobsHealth> {
	const rows = await all<JobRow>(sql`SELECT job, ok_at, failed_at, failing_since, error FROM job_runs`, s);
	const started = placeNow()?.jobsSince?.() ?? now.getTime() - process.uptime() * 1000;
	return judgeJobs(rows, { off: process.env.JOBS === 'off', started: new Date(started), now, plugins });
}
