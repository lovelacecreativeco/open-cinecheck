// Alerts: somebody is told when a figure crosses a line. Each is looked at about once an hour, with the rights of whoever set it,
// and says so once per crossing: it speaks again only after the figure has been back on the other side. The crossing is an event,
// so a workflow can start from it, whether or not the notice and the email are on.
import type { HookContext, PageContext, PluginDb, StaffReports } from '../../lib/plugin-api.ts';
import { SPANS, WAS, type Span, type Was } from '../../lib/figures.ts';
import { MAX_RECIPIENTS, idsFrom } from './rules.ts';
import { asCounted } from './goals.ts';

export const A = 'p_dashboards_alerts';
export const MAX_ALERTS = 100;
/** When an alert speaks. */
export const HOW = { above: 'is above', below: 'is below', rises: 'rises by at least', falls: 'falls by at least' } as const;
export type How = keyof typeof HOW;
export type AlertState = 'pending' | 'calm' | 'alerting' | 'error';
export interface AlertRow {
	id: number; figure: string; span: Span; how: How; than: number; was: Was; recipients: string; active: number; state: AlertState;
	value: number | null; note: string; checked_at: string | null; since: string | null; created_at: string; created_by: number | null
}
type Ctx = Pick<PageContext, 'db' | 'core' | 'staffId' | 'now'>;

export const alertRows = async (db: PluginDb): Promise<AlertRow[]> =>
	(await db.all<AlertRow>(`SELECT * FROM ${A} ORDER BY id`)).map((a) => ({ ...a, id: Number(a.id), than: Number(a.than), value: a.value === null ? null : Number(a.value), active: Number(a.active) }));

/**
 * Whether a figure is over the line now.
 * @param how When the alert speaks.
 * @param than The line: a number as the figure counts it, or percent for a change.
 * @param value The figure now.
 * @param change How much it changed, as a share, or null when there was nothing to hold it against.
 */
export function crossed(how: How, than: number, value: number | null, change: number | null): boolean {
	if (how === 'above') return value !== null && value > than;
	if (how === 'below') return value !== null && value < than;
	return change !== null && (how === 'rises' ? change * 100 >= than : -change * 100 >= than);
}
/** "Pieces out now is above 40", "Invoiced falls by at least 20% against the days before (last 30 days)". */
export function alertWords(a: Pick<AlertRow, 'figure' | 'span' | 'how' | 'than' | 'was'>, reports: StaffReports): string {
	const f = reports.figures().find((x) => x.key === a.figure), name = f?.label ?? a.figure, over = f?.now ? '' : `, ${SPANS[a.span].toLowerCase()}`;
	return a.how === 'above' || a.how === 'below' ? `${name} ${HOW[a.how]} ${reports.write(a.figure, a.than)}${over}` : `${name} ${HOW[a.how]} ${a.than}% against ${WAS[a.was].toLowerCase()}${over}`;
}

type Done = { ok: true; id: number; message: string } | { ok: false; message: string; field?: string };
/**
 * Sets an alert.
 * @param o The figure, the days it is counted over, when it speaks, the line as typed, what a change is held against, and who is told.
 * @param staff Who is on the staff now.
 */
export async function setAlert(ctx: Ctx, reports: StaffReports, o: { figure: string; span: string; how: string; than: string | number; was?: string; to: number[] }, staff: number[]): Promise<Done> {
	const f = reports.figures().find((x) => x.key === o.figure);
	if (!f) return { ok: false, message: 'Choose the figure.', field: 'figure' };
	if (!Object.hasOwn(HOW, o.how)) return { ok: false, message: 'Choose when it speaks.', field: 'how' };
	const change = o.how === 'rises' || o.how === 'falls', span = f.now ? '30' : o.span, was = o.was || 'before';
	if (change && f.now) return { ok: false, message: `${f.label} is about how things stand now: choose above or below.`, field: 'how' };
	if (!Object.hasOwn(SPANS, span)) return { ok: false, message: 'Choose the days.', field: 'span' };
	if (change && (!Object.hasOwn(WAS, was) || was === 'none')) return { ok: false, message: 'Choose what it is held against.', field: 'was' };
	const than = asCounted(o.than, change ? 'percent' : f.unit);
	if (than === null || (change && than === 0)) return {
		ok: false, message: change ? 'Type how many percent.' : f.unit === 'money' ? 'Type an amount, such as 5,000.' : 'Type a number.',
		field: 'than'
	};
	const to = [...new Set(o.to)].filter((id) => staff.includes(id));
	if (!to.length) return { ok: false, message: 'Choose at least one person to tell.', field: 'to' };
	if (to.length > MAX_RECIPIENTS) return { ok: false, message: `At most ${MAX_RECIPIENTS} people.`, field: 'to' };
	return ctx.core.transaction(async (): Promise<Done> => {
		if (Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${A}`))?.n ?? 0) >= MAX_ALERTS) return { ok: false, message: `${MAX_ALERTS} alerts at most. Remove one first.` };
		const id = Number((await ctx.db.run(
			`INSERT INTO ${A} (figure, span, how, than, was, recipients, active, state, value, note, checked_at, since, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, 1, 'pending', NULL, '', NULL, NULL, ?, ?)`,
			f.key, span, o.how, than, was, to.join(','), ctx.now.toISOString(), ctx.staffId
		)).lastInsertRowid);
		await ctx.core.audit('figure_alert_added', 'figure_alert', id, { figure: f.label, people: to.length });
		return { ok: true, id, message: `The alert is on. It is looked at within the next minute, then about once an hour.` };
	});
}
/** Pauses an alert or turns it on again; on again, it begins afresh. */
export async function toggleAlert(ctx: Ctx, id: number | null, on: boolean): Promise<Done> {
	const a = id && (await alertRows(ctx.db)).find((x) => x.id === id);
	if (!a) return { ok: false, message: 'That alert isn’t here any more.' };
	await ctx.db.run(`UPDATE ${A} SET active = ?, state = 'pending', note = '', checked_at = NULL, since = NULL WHERE id = ?`, on ? 1 : 0, a.id);
	await ctx.core.audit(on ? 'figure_alert_resumed' : 'figure_alert_paused', 'figure_alert', a.id, {});
	return { ok: true, id: a.id, message: on ? 'The alert is on again.' : 'Paused: nobody is told until it is on again.' };
}
/** Takes an alert away. */
export async function dropAlert(ctx: Ctx, id: number | null): Promise<Done> {
	const a = id && (await alertRows(ctx.db)).find((x) => x.id === id);
	if (!a) return { ok: false, message: 'That alert isn’t here any more.' };
	await ctx.db.run(`DELETE FROM ${A} WHERE id = ?`, a.id);
	await ctx.core.audit('figure_alert_removed', 'figure_alert', a.id, {});
	return { ok: true, id: a.id, message: 'The alert is gone.' };
}

/** How long an alert rests between two looks, and how many are looked at in one minute. */
const REST = 55 * 60_000, AT_ONCE = 10;
/**
 * The minute job: looks at the alerts whose hour has come. Each is claimed first, so two servers never tell twice.
 * @returns How many spoke.
 */
export async function checkAlerts(ctx: HookContext): Promise<number> {
	const due = (await alertRows(ctx.db)).filter((a) =>
		a.active && (!a.checked_at || ctx.now.getTime() - Date.parse(a.checked_at) >= REST)).sort((a, b) => String(a.checked_at ?? '').localeCompare(String(b.checked_at ?? ''))).slice(0, AT_ONCE),
		at = ctx.now.toISOString();
	let told = 0;
	for (const a of due) {
		const mine = await ctx.db.run(
			`UPDATE ${A} SET checked_at = ? WHERE id = ? AND active = 1 AND ${a.checked_at === null ? 'checked_at IS NULL' : 'checked_at = ?'}`,
			at, a.id, ...(a.checked_at === null ? [] : [a.checked_at])
		);
		if (mine.changes !== 1) continue;
		const fail = (note: string) => ctx.db.run(`UPDATE ${A} SET state = 'error', note = ? WHERE id = ?`, note, a.id);
		try {
			const reports = a.created_by ? await ctx.core.reports?.(Number(a.created_by)) : null;
			if (!reports) { await fail('Whoever set it can’t see reports any more. Set it again.'); continue; }
			const { figures: [f], days } = await reports.read([a.figure], { span: a.span, was: a.how === 'above' || a.how === 'below' ? 'none' : a.was });
			if (!f) { await fail('Its figure isn’t here: the plugin is off, or whoever set it can’t see it any more.'); continue; }
			const over = crossed(a.how, a.than, f.value, f.change);
			if (over && a.state !== 'alerting') { await tell(ctx, a, reports, f.shown, f.was_shown, days.words); told++; }
			else await ctx.db.run(`UPDATE ${A} SET state = ?, value = ?, note = ''${over || a.state === 'calm' ? '' : ', since = NULL'} WHERE id = ?`, over ? 'alerting' : 'calm', f.value, a.id);
			if (!over && a.state === 'alerting') await ctx.core.audit('figure_settled', 'figure_alert', a.id, { figure: a.figure, value: f.shown });
			if (over) await ctx.db.run(`UPDATE ${A} SET value = ? WHERE id = ?`, f.value, a.id);
		} catch (e) {
			console.error(`[dashboards] alert ${a.id} failed: ${(e as Error).message}`);
			await fail('It couldn’t be worked out. It is tried again within the hour.');
		}
	}
	return told;
}
/** A crossing: the event, then a notice and an email to each person who may see the figure themselves. */
async function tell(ctx: HookContext, a: AlertRow, reports: StaffReports, shown: string, before: string | null, days: string) {
	const words = alertWords(a, reports), known = reports.figures().find((x) => x.key === a.figure)!, at = ctx.now.toISOString();
	await ctx.core.transaction(async () => {
		await ctx.db.run(`UPDATE ${A} SET state = 'alerting', since = ?, note = '' WHERE id = ?`, at, a.id);
		await ctx.core.audit('figure_crossed', 'figure_alert', a.id, {
			figure: a.figure, name: known.label, value: shown, ...(before === null ? {} : { before }), rule: words, days: known.now ? 'now' : days
		});
	});
	const to: number[] = [];
	for (const id of idsFrom(a.recipients)) if ((await ctx.core.reports?.(id))?.figures().some((f) => f.key === a.figure)) to.push(id);
	if (!to.length) { await ctx.db.run(`UPDATE ${A} SET note = 'Nobody it is for can see this figure any more.' WHERE id = ?`, a.id); return; }
	const href = known.report ? `/p/dashboards/report?name=${known.report}${known.now ? '' : `&span=${a.span}`}` : '/p/dashboards/tracking';
	await ctx.core.notify?.({ staffIds: to, title: `${known.label}: ${shown}`, href, kind: 'dashboards.alert' });
	for (const p of await ctx.db.all<{ id: number; email: string }>(`SELECT id, email FROM staff WHERE removed_at IS NULL AND id IN (${to.map(() => '?').join(', ')})`, ...to))
		await ctx.core.autoEmail('dashboards.alert', {
			to: p.email, once: `${a.id}:${at}:${p.id}`, kind: 'figure_alert', about: { entity: 'figure_alert', id: a.id },
			values: { figure: known.label, value: shown, rule: words }
		});
}
