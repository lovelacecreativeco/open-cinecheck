// Settings → System status: what an administrator would ask before the counter opens. Trouble first. Counts and times
// only: never an address, a password or what an email said.
import { sql } from 'kysely';
import { get, here, type Store } from './db.ts';
import { backupPlan, copiesIn, onAnotherDisk } from './backups.ts';
import { CORE_JOBS, jobsHealth } from './jobs.ts';
import { enabledPlugins } from './plugins.ts';
import { emailConfig } from './email.ts';
import { waitingEmail } from './email-queue.ts';
import { keyIsLost, keyIsOwn } from './server-key.ts';
import { countsTheProxy } from './rate.ts';
import { slowPages } from './slow-pages.ts';
import { whenText } from '../format.ts';
import pkg from '../../../package.json';

/** Works, needs a look, is broken, or is switched off. */
export type CheckState = 'ok' | 'warn' | 'error' | 'off';
/** One line of System status. */
export interface Check {
	key: string; name: string; state: CheckState; says: string; action?: { label: string; href: string }; today?: boolean
}
const RANK: Record<CheckState, number> = { error: 0, warn: 1, off: 2, ok: 3 };
/** Trouble first, then as listed. */
export const inOrder = (c: Check[]): Check[] => c.map((x, i) => ({ x, i })).sort((a, b) => RANK[a.x.state] - RANK[b.x.state] || a.i - b.i).map((r) => r.x);
/** How many days old the last backup may be before System status says so. */
export const BACKUP_DAYS = 30;
/** How many days old the last nightly copy may be. */
export const COPY_DAYS = 2;

/**
 * Everything the server can check about itself, for Settings → System status and Home.
 * @returns Each check with its state and a sentence, trouble first.
 */
export async function systemStatus(now = new Date(), s?: Store): Promise<Check[]> {
	const plugins = await enabledPlugins(s);
	const nameOf = new Map(plugins.map((p) => [p.plugin.id, p.plugin.name]));
	const out: Check[] = [];

	const j = await jobsHealth(new Set(nameOf.keys()), now, s);
	const last = j.lastRun ? ` They last ran ${whenText(j.lastRun)}.` : '';
	if (j.off) out.push({ key: 'jobs', name: 'Background jobs', state: 'off', says: 'Turned off on this server (JOBS=off). Reminders, webhooks and overdue notices don’t go out from here.' });
	else if (j.stalled) out.push({ key: 'jobs', name: 'Background jobs', state: 'error', says: `Nothing has run for more than 15 minutes.${last} Restart the app.`, today: true });
	else out.push({ key: 'jobs', name: 'Background jobs', state: 'ok', says: j.lastRun ? `They run every minute, last ${whenText(j.lastRun)}.` : 'Just started. They run every minute.' });
	for (const f of j.failing) {
		const id = f.job.startsWith('plugin:') ? f.job.slice(7) : null;
		out.push({
			key: f.job, name: id ? nameOf.get(id) ?? id : CORE_JOBS[f.job], state: 'error', today: true,
			says: `Its background job has failed since ${whenText(f.failing_since!)}${f.ok_at ? `, and last worked ${whenText(f.ok_at)}` : ''}. The error: ${f.error}`,
			action: id ? { label: 'Open its settings', href: `/admin/settings/plugins/${id}` } : undefined
		});
	}

	const mail = await emailConfig(s);
	const week = new Date(now.getTime() - 7 * 86400_000).toISOString();
	const m = (await get<{ sent: number; failed: number; last: string | null; last_ok: string | null }>(
		sql`SELECT coalesce(sum(CASE WHEN status = 'sent' THEN 1 ELSE 0 END), 0) AS sent, coalesce(sum(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
		           max(CASE WHEN status = 'failed' THEN at END) AS last, max(CASE WHEN status = 'sent' THEN at END) AS last_ok FROM email_log WHERE at >= ${week}`,
		s
	))!;
	const failed = Number(m.failed), sent = Number(m.sent);
	const email = { label: 'Open Email settings', href: '/admin/settings/email' };
	const held = await waitingEmail(s);
	if (mail.via === 'off') out.push({
		key: 'email', name: 'Email', state: 'off',
		says: `Nothing is emailed to anyone.${held.n ? ` ${held.n} ${held.n === 1 ? 'is' : 'are'} waiting.` : ''}`, action: email
	});
	// Tried and still waiting: the way out is down. Nothing is lost yet, and somebody should look.
	else if (held.tried) out.push({
		key: 'email', name: 'Email', state: 'error', today: true,
		says: `${held.tried} ${held.tried === 1 ? 'email is' : 'emails are'} waiting since ${whenText(held.since!)}: they couldn’t be sent, and are tried again by themselves. ${held.why}`.trim(),
		action: email
	});
	else if (failed) {
		// Working again since the last failure is worth knowing, not worth a red line.
		const over = !!m.last_ok && m.last_ok > m.last!;
		out.push({
			key: 'email', name: 'Email', state: over ? 'warn' : 'error', today: !over,
			says: `${failed} ${failed === 1 ? 'email' : 'emails'} didn’t go out in the last 7 days, the last ${whenText(m.last!)}. ${over ? 'Later ones did.' : 'None has gone out since.'}`,
			action: email
		});
	} else out.push({ key: 'email', name: 'Email', state: 'ok', says: sent ? `${sent} sent in the last 7 days, none failed.` : 'On. Nothing was sent in the last 7 days.', action: email });

	const store = await here(s);
	const backup = { label: 'Open Backup', href: '/admin/settings/backups' };
	if (store.dialect === 'postgres') out.push({
		key: 'backup', name: 'Backup', state: 'off',
		says: 'The database is backed up outside the app, so the app can’t see when. Ask whoever runs the server.', action: backup
	});
	else {
		const plan = await backupPlan(store), copy = plan?.on ? copiesIn(plan.dir)[0]?.at ?? null : null, apart = !!plan && onAnotherDisk(plan.dir);
		const b = (await get<{ at: string | null }>(sql`SELECT max(at) AS at FROM audit_log WHERE action = 'backup_downloaded'`, s))?.at ?? null;
		const days = b ? Math.floor((now.getTime() - new Date(b).getTime()) / 86400_000) : null;
		const late = days === null || days > BACKUP_DAYS;
		const old = plan?.on && (!copy || now.getTime() - new Date(copy).getTime() > COPY_DAYS * 86400_000);
		if (plan?.on && old && !j.failing.some((f) => f.job === 'backup')) out.push({
			key: 'backup', name: 'Backup', state: copy ? 'error' : 'warn', today: !!copy,
			says: copy
				? `The last nightly copy is from ${whenText(copy)}. Make one now, and see whether the server was running at night.`
				: 'The first nightly copy hasn’t been made yet. It is made tonight, or make one now.',
			action: backup
		});
		else if (plan?.on && copy) out.push({
			key: 'backup', name: 'Backup', state: late && !apart ? 'warn' : 'ok',
			says: `The last nightly copy was made and checked ${whenText(copy)}.${late && !apart ? ' It is on the same disk as the database, so both would be lost together. Download one too, or ask whoever runs the server to set BACKUP_DIR.' : ''}`,
			action: backup
		});
		else if (!plan?.on) out.push({
			key: 'backup', name: 'Backup', state: late ? 'warn' : 'ok',
			says: b
				? `Last downloaded here ${whenText(b)}${days! > 1 ? `, ${days} days ago` : ''}.${late ? ' If the server isn’t copied some other way, download one now.' : ''}`
				: 'Nobody has downloaded one here. If the server isn’t copied some other way, download one now.',
			action: backup
		});
	}

	if (keyIsLost()) out.push({
		key: 'key', name: 'Server key', state: 'error', today: true,
		says: 'The key that locks saved passwords is missing, so saved passwords and student IDs can’t be read.', action: backup
	});
	else out.push({
		key: 'key', name: 'Server key', state: 'ok',
		says: keyIsOwn() ? 'The server made its own. Keep a copy of it apart from the backup.' : 'Set by whoever runs the server (SECRET_KEY).'
	});

	if (countsTheProxy()) out.push({
		key: 'proxy', name: 'Visitors', state: 'warn',
		says: 'Requests say they came through a proxy. If this server is behind one, all visitors count as one person, and a busy minute can shut people out of your public pages. Ask whoever runs the server to set ADDRESS_HEADER=x-forwarded-for and XFF_DEPTH=1.'
	});

	const mig = (await get<{ n: number }>(sql`SELECT count(*) AS n FROM _migrations`, s))!.n;
	out.push({ key: 'database', name: 'Database', state: 'ok', says: `${store.dialect === 'postgres' ? 'Postgres' : 'SQLite'}, answering, with ${Number(mig)} updates applied.` });
	const slow = slowPages(now.getTime());
	if (slow.slowest) out.push({
		key: 'slow', name: 'Slow pages', state: slow.count > 20 ? 'warn' : 'ok',
		says: `${slow.most ? 'More than ' : ''}${slow.count} ${slow.count === 1 ? 'page' : 'pages'} took long in the last day. The slowest: ${slow.slowest.route}, ${(slow.slowest.ms / 1000).toFixed(1)} seconds.${slow.count > 20 ? ' The server may need more memory, or its disk may be slow.' : ''}`
	});
	out.push({ key: 'app', name: 'This app', state: 'ok', says: `Version ${pkg.version}, running since ${whenText(new Date(now.getTime() - process.uptime() * 1000))}.` });
	return inOrder(out);
}
