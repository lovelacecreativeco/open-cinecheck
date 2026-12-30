// Reports sent by themselves: the rules, pure (no database), unit-tested in tests/unit/dashboards.test.ts.
import { wall } from '../kit.ts';
import { DAYS } from '../report-days.ts';
import { SPANS } from '../../lib/figures.ts';


// ---- Scheduled reports ----
export const FREQS = { daily: 'Every day', weekly: 'Every week', monthly: 'Every month' } as const;
export type Freq = keyof typeof FREQS;
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** What is sent: `report/<plugin>.<key>`, `board/<its number or name>`, or `<plugin id>:<key>` for a file a plugin makes itself. */
export const reportOk = (v: unknown): v is string =>
	typeof v === 'string' && /^(?:[a-z][a-z0-9-]{0,40}:[a-z][a-z0-9_]{0,40}|report\/[a-z][a-z0-9-]{0,40}\.[a-z][a-z0-9_]{0,40}|board\/[a-z0-9]{1,20})$/.test(v);
export const MAX_RECIPIENTS = 20;

export interface Schedule { freq: Freq; hour: number; weekday: number; /** Monthly: the day, 1 to 28. */ monthday?: number; created_at: string }

/** "8 AM", "12 PM", "6 PM". */
export const hourWords = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
export const scheduleWords = (s: Pick<Schedule, 'freq' | 'hour' | 'weekday' | 'monthday'>) =>
	(s.freq === 'monthly'
		? `Every month on day ${s.monthday ?? 1} at ${hourWords(s.hour)}`
		: s.freq === 'weekly' ? `Every ${WEEKDAYS[s.weekday - 1] ?? 'Monday'} at ${hourWords(s.hour)}` : `Every day at ${hourWords(s.hour)}`);

function local(now: Date, zone: string) {
	const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short' });
	const o: Record<string, string> = {};
	for (const p of f.formatToParts(now)) if (p.type !== 'literal') o[p.type] = p.value;
	const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(o.weekday) + 1;
	return { y: Number(o.year), mo: Number(o.month), d: Number(o.day), hour: Number(o.hour) % 24, weekday, date: `${o.year}-${o.month}-${o.day}` };
}

/** The run a schedule owes now, as a key unique to that run ("daily:2026-12-09"), or null when none is due. A run
 *  is due from its hour on its day (local time) until the day ends; a day missed while the server was down is not
 *  made up, and a run whose time came before the schedule existed is never owed. The key is claimed before
 *  anything is sent (claimRun), so a restart or two servers never send a run twice. */
export function dueSlot(s: Schedule, now: Date, zone: string): string | null {
	if (!Number.isInteger(s.hour) || s.hour < 0 || s.hour > 23) return null;
	const p = local(now, zone);
	if (p.hour < s.hour) return null;
	if (s.freq === 'weekly' && p.weekday !== s.weekday) return null;
	if (s.freq === 'monthly' && p.d !== (s.monthday ?? 1)) return null;
	const at = wall(p.y, p.mo, p.d, s.hour, 0, zone);
	if (new Date(s.created_at).getTime() > at.getTime()) return null;
	return `${s.freq}:${p.date}`;
}

/** A schedule as typed: a report from the list, days counted, how often, the hour and (weekly) the day, and the staff
 *  accounts it goes to (ids from the list only: never a typed address). Errors per field otherwise. */
export interface ScheduleInput {
	report: string; days: number; span?: string; format?: 'csv' | 'pdf'; monthday?: number; freq: Freq; hour: number; weekday: number;
	recipients: number[]
}
export function readSchedule(
	f: { get(k: string): unknown; getAll(k: string): unknown[] }, offered: { reports: string[]; staffIds: number[] }
): { ok: true; value: ScheduleInput } | { ok: false; errors: Record<string, string> } {
	const errors: Record<string, string> = {};
	const report = String(f.get('report') ?? '');
	if (!reportOk(report) || !offered.reports.includes(report)) errors.report = 'Choose a report from the list.';
	// `span` is what the page asks now; `days` is how it was asked before, and still is by whoever kept a form.
	const span = String(f.get('span') ?? ''), named = !!span && Object.hasOwn(SPANS, span), days = Number(named ? (/^\d+$/.test(span) ? span : 30) : f.get('days'));
	if (span ? !named : !DAYS.includes(days)) errors[span ? 'span' : 'days'] = 'Choose how many days it counts.';
	const freq = String(f.get('freq') ?? '');
	if (!Object.hasOwn(FREQS, freq)) errors.freq = 'Choose how often.';
	const hourText = String(f.get('hour') ?? '');
	const hour = /^\d{1,2}$/.test(hourText) ? Number(hourText) : -1;
	if (hour < 0 || hour > 23) errors.hour = 'Choose the hour it is sent.';
	const wdText = String(f.get('weekday') ?? '1');
	const weekday = /^[1-7]$/.test(wdText) ? Number(wdText) : 0;
	if (freq === 'weekly' && !weekday) errors.weekday = 'Choose the day of the week.';
	const mdText = String(f.get('monthday') ?? '1'), monthday = /^\d{1,2}$/.test(mdText) && Number(mdText) >= 1 && Number(mdText) <= 28 ? Number(mdText) : 0;
	if (freq === 'monthly' && !monthday) errors.monthday = 'Choose a day from 1 to 28: every month has those.';
	const recipients = [...new Set(offered.staffIds.filter((id) => f.get(`to_${id}`) === 'yes'))];
	if (!recipients.length) errors.to = 'Tick at least one person to send it to.';
	else if (recipients.length > MAX_RECIPIENTS) errors.to = `At most ${MAX_RECIPIENTS} people.`;
	if (Object.keys(errors).length) return { ok: false, errors };
	return {
		ok: true,
		value: {
			report, days, ...(named ? { span } : {}),
			...(f.get('format') ? { format: f.get('format') === 'pdf' ? 'pdf' as const : 'csv' as const } : {}), freq: freq as Freq, hour,
			weekday: weekday || 1, ...(freq === 'monthly' ? { monthday } : {}), recipients
		}
	};
}

/** Recipients as stored ("3,7"): ids, positive, unique. */
export const idsFrom = (v: string | null | undefined) => [...new Set(String(v ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))];
