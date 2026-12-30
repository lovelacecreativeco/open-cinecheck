// What is sent by itself: a report or a dashboard to staff accounts, every day, week or month. Each run is claimed before
// anything goes out, so a restart or two servers never send one twice, and each person's file is made with their own rights.
import type { Posted as Form } from '../../lib/types/plugin-context.ts';
import type { EmailAttachment, HookContext, PageContext, PluginDb } from '../../lib/plugin-api.ts';
import { spanDays, SPANS, type Span } from '../../lib/figures.ts';
import { toDay } from '../kit.ts';
import { readAsking } from './asking.ts';
import { boardBy, boardList } from './boards.ts';
import { boardPaper, fileName, paperCsv, paperPdf, reportPaper, type Paper } from './files.ts';
import { mine, namedDays } from './reports.ts';
import { dueSlot, idsFrom, readSchedule, reportOk, scheduleWords, type Freq } from './rules.ts';

const ID = 'dashboards';
export const SC = 'p_dashboards_schedules', R = 'p_dashboards_runs';
export interface ScheduleRow {
	id: number; report: string; title: string; days: number; span: string; format: string; freq: Freq; hour: number; weekday: number;
	monthday: number; recipients: string; active: number; created_at: string
}

/** What can be sent, by what it is: the reports, the dashboards, and files plugins make themselves. */
export async function offeredSends(
	ctx: Pick<PageContext, 'core' | 'db' | 'staffId' | 'staffRole' | 'can' | 'now' | 'terms'>
): Promise<Array<{ label: string; options: Array<{ value: string; label: string }> }>> {
	const reports = await mine(ctx), own: Array<{ value: string; label: string }> = [];
	for (const id of await ctx.core.installed()) {
		if (id === ID) continue;
		const list = await ctx.core.use<Array<{ key: string; label: string }>>(id, 'reports', { terms: ctx.terms }).catch(() => null);
		if (Array.isArray(list)) own.push(
			...list.slice(0, 100).flatMap((r) => (r && typeof r.key === 'string' && reportOk(`${id}:${r.key}`) ? [{ value: `${id}:${r.key}`, label: String(r.label ?? r.key).slice(0, 120) }] : []))
		);
	}
	return [
		{ label: 'Dashboards', options: reports ? (await boardList(ctx, reports)).filter((b) => b.shared).map((b) => ({ value: `board/${b.key}`, label: b.name })) : [] },
		...(reports?.sections() ?? []).map((s) => ({ label: `Reports: ${s.label}`, options: s.reports.map((r) => ({ value: `report/${r.key}`, label: r.title })) })),
		{ label: 'Files from plugins', options: own }
	].filter((g) => g.options.length);
}

/** Claim one run of a schedule: true for exactly one caller per (schedule, slot), however many try at once. */
export async function claimRun(db: PluginDb, scheduleId: number, slot: string, at: string): Promise<boolean> {
	const r = await db.run(`INSERT INTO ${R} (schedule_id, slot, at, status, sent) VALUES (?, ?, ?, 'sending', 0) ON CONFLICT DO NOTHING`, scheduleId, slot, at);
	return r.changes === 1;
}

type Sending = Pick<HookContext, 'db' | 'core' | 'now' | 'zone'>;
/** The file one person gets: what they may see themselves, over the schedule's days. Null when there is nothing for them. */
async function paperFor(ctx: Sending, s: ScheduleRow, person: number): Promise<Paper | null> {
	const reports = await ctx.core.reports?.(person);
	if (!reports) return null;
	const [kind, key] = [s.report.slice(0, s.report.indexOf('/')), s.report.slice(s.report.indexOf('/') + 1)],
		{ ask } = readAsking(new URLSearchParams({ span: s.span || String(s.days) }), await namedDays(ctx.core));
	if (kind === 'report') { const r = await reports.report(key, { ...ask, top: s.format === 'pdf' ? 25 : 1000 }); return r && reportPaper(r, reports, ctx.zone); }
	const b = await boardBy({ ...ctx, staffId: person, staffRole: 'staff' }, key);
	return b && boardPaper(ctx, reports, b, ask);
}
type Made = { title: string; attachment: EmailAttachment };
const bytes = (t: string) => new TextEncoder().encode(t);
async function fileFor(ctx: Sending, s: ScheduleRow, person: number): Promise<Made | null> {
	if (s.report.includes(':')) {
		const [plugin, key] = s.report.split(':'), dates = s.span && !/^\d+$/.test(s.span) ? spanDays(s.span as Span, toDay(ctx.now, ctx.zone)) : {};
		const made = await ctx.core.use<{ title: string; filename: string; csv: string }>(plugin, 'report', { key, days: s.days, ...dates });
		return made && typeof made.csv === 'string'
			? { title: String(made.title), attachment: { filename: String(made.filename || 'report.csv').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80), type: 'text/csv', content: bytes(made.csv) } }
			: null;
	}
	const p = await paperFor(ctx, s, person);
	if (!p) return null;
	const title = `${p.title}, ${p.days.charAt(0).toLowerCase()}${p.days.slice(1)}`;
	if (s.format !== 'pdf') return { title, attachment: { filename: fileName(p.title, 'csv'), type: 'text/csv', content: bytes(paperCsv(p)) } };
	const made = await paperPdf(ctx.core, p);
	return made.ok ? { title, attachment: { filename: fileName(p.title, 'pdf'), type: 'application/pdf', content: made.pdf } } : null;
}

/** Make the file and email it to each recipient (active staff only), then record how it went on the run. */
export async function sendRun(ctx: Sending, s: ScheduleRow, slot: string, how: 'schedule' | 'now'): Promise<{ sent: number; message: string }> {
	const ids = idsFrom(s.recipients), finish = (status: string, sent: number) => ctx.db.run(`UPDATE ${R} SET status = ?, sent = ? WHERE schedule_id = ? AND slot = ?`, status, sent, s.id, slot);
	const people = ids.length ? await ctx.db.all<{ id: number; email: string }>(`SELECT id, email FROM staff WHERE removed_at IS NULL AND id IN (${ids.map(() => '?').join(', ')})`, ...ids) : [];
	let sent = 0, none = 0, error = '';
	for (const p of people) {
		const made = await fileFor(ctx, s, Number(p.id)).catch((e) => { console.error(`[dashboards] ${s.report} failed: ${(e as Error).message}`); return null; });
		if (!made) { none++; continue; }
		const attachments = [made.attachment], title = made.title.slice(0, 150), file = made.attachment.filename;
		if (how === 'now') {
			const r = await ctx.core.sendEmail({
				to: p.email, subject: `Report: ${title}`,
				text: `${title}\n\nThe report is attached (${file}).\n\nSent now, by Send now from Reports → Tracking.`, kind: 'scheduled_report',
				attachments
			});
			if (r.ok || r.waiting) sent++;
			else error = r.error;
			continue;
		}
		const r = await ctx.core.autoEmail(`${ID}.report`, {
			to: p.email, once: `${s.id}:${slot}:${p.id}`, kind: 'scheduled_report', about: { entity: 'report_schedule', id: s.id },
			values: { report: title, file, schedule: scheduleWords(s).replace(/^Every/, 'every') }, attachments
		});
		if (r.did === 'queued' || r.did === 'taken') sent++;
		else error = r.did === 'off' ? 'This email is off under Settings → Email → Automatic emails.' : r.message ?? 'Email is off. Choose how to send it under Settings → Email.';
	}
	await finish(sent === people.length && sent > 0 ? 'sent' : sent ? 'partly' : 'failed', sent);
	await ctx.core.audit('report_sent', 'report_schedule', s.id, { sent, people: people.length, how });
	if (!people.length) return { sent, message: 'Nobody it goes to is on staff any more. Choose again who it goes to.' };
	if (none === people.length) return { sent, message: 'It couldn’t be made: its plugin may be uninstalled, or nobody it goes to may see it.' };
	return { sent, message: sent === people.length ? `Sent to ${sent} ${sent === 1 ? 'person' : 'people'}.` : `Sent to ${sent} of ${people.length}. ${error || 'The others may not see it.'}` };
}

/** The minute job: each active schedule's owed run, claimed, then sent. */
export async function runSchedules(ctx: HookContext): Promise<number> {
	const list = await ctx.db.all<ScheduleRow>(`SELECT * FROM ${SC} WHERE active = 1 ORDER BY id`);
	let ran = 0;
	for (const s of list) {
		const slot = dueSlot({ freq: s.freq, hour: Number(s.hour), weekday: Number(s.weekday), monthday: Number(s.monthday), created_at: s.created_at }, ctx.now, ctx.zone);
		if (!slot || !(await claimRun(ctx.db, Number(s.id), slot, ctx.now.toISOString()))) continue;
		await sendRun(ctx, s, slot, 'schedule');
		ran++;
	}
	return ran;
}

export const scheduleOf = (db: PluginDb, id: number | null) => (id ? db.get<ScheduleRow>(`SELECT * FROM ${SC} WHERE id = ?`, id) : Promise.resolve(undefined));
const gone = { ok: false, message: 'That isn’t here any more.' };

/** Keeps a new one, from the page's form. */
export async function addSend(ctx: Form) {
	const groups = await offeredSends(ctx),
		labels = new Map(groups.flatMap((g) => g.options.map((o) => [o.value, o.label] as const))),
		staff = await ctx.core.staff(),
		r = readSchedule(ctx.form, { reports: [...labels.keys()], staffIds: staff.map((s) => s.id) });
	if (!r.ok) return {
		ok: false, message: Object.values(r.errors)[0], errors: r.errors, what: 'send',
		values: Object.fromEntries(['report', 'span', 'freq', 'weekday', 'monthday', 'hour', 'format'].map((k) => [k, String(ctx.form.get(k) ?? '').slice(0, 90)]))
	};
	const v = r.value, id = await saveSend(ctx, v, labels.get(v.report) ?? v.report);
	return { ok: true, message: `Scheduled: ${scheduleWords(v).replace(/^Every/, 'every')}, to ${v.recipients.length} ${v.recipients.length === 1 ? 'person' : 'people'}.`, id };
}
/** Keeps a schedule that was read and found right. */
export async function saveSend(ctx: Pick<PageContext, 'db' | 'core' | 'now' | 'staffId'>, v: Extract<ReturnType<typeof readSchedule>, { ok: true }>['value'], title: string): Promise<number> {
	const id = Number((await ctx.db.run(
		`INSERT INTO ${SC} (report, title, days, span, format, freq, hour, weekday, monthday, recipients, active, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
		v.report, title, v.days, v.span ?? '', v.report.includes(':') ? 'csv' : v.format ?? 'csv', v.freq, v.hour, v.weekday, v.monthday ?? 1,
		v.recipients.join(','), ctx.now.toISOString(), ctx.staffId || null
	)).lastInsertRowid);
	await ctx.core.audit('report_schedule_added', 'report_schedule', id || null, { people: v.recipients.length, days: v.days, freq: v.freq });
	return id;
}
/** Sends one at once, to try it. One Send now per person per minute: a double press sends once. */
export async function sendNow(ctx: PageContext, id: number | null) {
	const s = await scheduleOf(ctx.db, id);
	if (!s) return gone;
	const slot = `now:${ctx.staffId}:${ctx.now.toISOString().slice(0, 16)}`;
	if (!(await claimRun(ctx.db, Number(s.id), slot, ctx.now.toISOString()))) return { ok: false, message: 'It was just sent. Wait a minute to send it again.' };
	const r = await sendRun(ctx, s, slot, 'now');
	return { ok: r.sent > 0, message: r.message };
}
/** Pauses one or turns it on again. */
export async function toggleSend(ctx: PageContext, id: number | null) {
	const s = await scheduleOf(ctx.db, id);
	if (!s) return gone;
	const on = Number(s.active) ? 0 : 1;
	if (on && !idsFrom(s.recipients).length) return { ok: false, message: 'Nobody is left to get it. Delete it and schedule it again.' };
	await ctx.db.run(`UPDATE ${SC} SET active = ? WHERE id = ?`, on, s.id);
	await ctx.core.audit(on ? 'report_schedule_resumed' : 'report_schedule_paused', 'report_schedule', Number(s.id), {});
	return { ok: true, message: on ? 'Turned on.' : 'Paused: nothing is sent until it is turned on.' };
}
/** Deletes one. What was sent stays sent. */
export async function removeSend(ctx: PageContext, id: number | null) {
	const s = await scheduleOf(ctx.db, id);
	if (!s) return gone;
	await ctx.db.run(`DELETE FROM ${SC} WHERE id = ?`, s.id);
	await ctx.core.audit('report_schedule_removed', 'report_schedule', Number(s.id), {});
	return { ok: true, message: 'Deleted.' };
}
export const daysWords = (s: ScheduleRow) => (s.span && Object.hasOwn(SPANS, s.span) ? SPANS[s.span as Span] : `Last ${s.days} days`);
