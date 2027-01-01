// The Reports pages: every report there is, by section, with the ones a person starred on top; and one report. What is counted
// is in src/lib/server/figures.ts: these pages only ask and lay out.
import type { Posted as Form } from '../../lib/types/plugin-context.ts';
import type { CoreApi, HookContext, MenuSub, PageContext, PluginDb, ReportAsk, ReportNow, StaffReports } from '../../lib/plugin-api.ts';
import { sortValues } from '../../lib/cell-sort.ts';
import { sortOf, sortRows } from '../../lib/list.ts';
import { cut, moreOf, type More } from '../../lib/more.ts';
import { str } from '../kit.ts';
import { readDates, type Named } from '../report-days.ts';
import { readAsking, spanGroups } from './asking.ts';
import { boardsToChange } from './boards.ts';
import { goalsFor } from './goals.ts';

export const ST = 'p_dashboards_stars';

/** Days with a name, which any installed plugin may offer through its `periods` service (Semesters: its terms), the newest first. */
export async function namedDays(core: CoreApi): Promise<Named[]> {
	const out: Named[] = [];
	for (const id of await core.installed()) {
		const list = id === 'dashboards' ? null : await core.use<Named[]>(id, 'periods', {}).catch(() => null);
		if (Array.isArray(list)) out.push(...list.filter((x) => x && typeof x.name === 'string' && readDates(String(x.from), String(x.to)).ok));
	}
	return out.sort((a, b) => b.from.localeCompare(a.from));
}
/** The reports as the signed-in person may see them, or null when their role can't. */
export const mine = async (ctx: Pick<PageContext, 'core' | 'staffId'>): Promise<StaffReports | null> => (await ctx.core.reports?.(ctx.staffId)) ?? null;
/** What a page says to somebody whose role can't see reports. */
export const BARRED = { barred: true as const };

/** The reports somebody starred. A key is nobody and has none. */
export const starsOf = async (db: PluginDb, staffId: number | null) => new Set((await db.all<{ report: string }>(`SELECT report FROM ${ST} WHERE staff_id = ?`, staffId ?? 0)).map((r) => r.report));

/** The parts reports come in, for the menu: only the ones with a report this person may open. */
export async function menuSections(ctx: HookContext): Promise<MenuSub[]> {
	const reports = ctx.staffId === null ? null : await ctx.core.reports?.(ctx.staffId);
	return (reports?.sections() ?? []).map((s) => ({ label: s.label, href: `/p/dashboards/all?in=${s.key}` as const }));
}
/** Every report this person may open, or one part of them (`?in=`). */
export async function allPage(ctx: PageContext) {
	const reports = await mine(ctx);
	if (!reports) return { title: 'Reports', ...BARRED };
	const stars = await starsOf(ctx.db, ctx.staffId), all = reports.sections(), one = all.find((s) => s.key === ctx.url.searchParams.get('in')), sections = one ? [one] : all;
	return {
		title: one ? `Reports: ${one.label}` : 'Reports', barred: false, only: one?.label ?? null, gone: ctx.url.searchParams.has('gone'),
		q: (ctx.url.searchParams.get('q') ?? '').slice(0, 60),
		sections: sections.map((s) => ({ ...s, reports: s.reports.map((r) => ({ ...r, star: stars.has(r.key) })) }))
	};
}

/** Puts a report's star on or takes it off: starred ones stand on top. */
export const star = (ctx: Form) => setStar(ctx, str(ctx.form, 'report', 90), ctx.form.get('on') === 'yes');
/** The same, for whoever asks from a program. */
export async function setStar(ctx: PageContext, key: string, on: boolean) {
	const known = (await mine(ctx))?.sections().flatMap((s) => s.reports).find((r) => r.key === key);
	if (!known) return { ok: false, message: 'That report isn’t here any more.' };
	if (on) await ctx.db.run(`INSERT INTO ${ST} (staff_id, report) VALUES (?, ?) ON CONFLICT DO NOTHING`, ctx.staffId, key);
	else await ctx.db.run(`DELETE FROM ${ST} WHERE staff_id = ? AND report = ?`, ctx.staffId, key);
	return { ok: true, message: on ? `Starred: ${known.title} stands on top of the reports.` : `${known.title} has no star any more.` };
}

/** Rows each list by something starts with, and how many a press adds. */
const FIRST = 10, STEP = 25;
/** A report with each of its lists cut to what the page shows, and how much that is. */
export function cutLists(url: URL, r: ReportNow): { report: ReportNow; more: More[]; listMore: More[] } {
	const more: More[] = [], listMore: More[] = [];
	const parts = r.parts.map((p, i) => {
		const total = p.rows.length + (p.more?.count ?? 0), m = moreOf(url, total, `more-p${i}`, FIRST, STEP), rows = p.rows.slice(0, m.shown), off = p.rows.slice(rows.length);
		more.push(m);
		return {
			...p, rows,
			more: total > rows.length ? { count: total - rows.length, value: p.more && p.more.value === null ? null : off.reduce((t, x) => t + (x.value ?? 0), p.more?.value ?? 0), shown: null } : null
		};
	});
	const lists = r.lists.map((l, i) => {
		// Only a list that is all here is sorted (`topIn` asks for all of it then): an order over part of it would say something that isn't so.
		const can = l.count > 1 && l.count <= 1000, whole = can && l.rows.length >= l.count, { sort, by } = sortOf(url.searchParams, whole ? l.columns.map((_, n) => `c${n}`) : [], `sort-l${i}`), n = Number(by.slice(1));
		const values = by ? sortValues(l.rows.map((row) => row[n])).values : [], rows = by ? sortRows(l.rows.map((row, at) => ({ row, at })), sort, (x) => values[x.at]).map((x) => x.row) : l.rows;
		const c = cut(url, rows, `more-l${i}`, FIRST, STEP), m = { ...c.more, total: l.count };
		listMore.push(m);
		return { ...l, rows: c.rows, sort, sorts: can };
	});
	return { report: { ...r, parts, lists }, more, listMore };
}
/** How many rows the longest list on the page is asked for. */
const topIn = (url: URL) => Math.min(1000, Math.max(FIRST, ...[...url.searchParams].flatMap(([k, v]) => (/^more-[pl]\d{1,2}$/.test(k) && /^\d{1,4}$/.test(v) ? [Number(v)] : /^sort-l\d{1,2}$/.test(k) ? [1000] : []))));

/** One report over some days. */
export async function reportPage(ctx: PageContext) {
	const reports = await mine(ctx), up = { label: 'Reports', href: '/p/dashboards/all' };
	if (!reports) return { title: 'Report', up, ...BARRED };
	const name = (ctx.url.searchParams.get('name') ?? '').slice(0, 90), named = await namedDays(ctx.core), asking = readAsking(ctx.url.searchParams, named);
	const ask: ReportAsk = { ...asking.ask, top: topIn(ctx.url) }, made = await reports.report(name, ask);
	if (!made) return { redirect: '/p/dashboards/all?gone=1' };
	const section = reports.sections().find((s) => s.key === made.section), { report, more, listMore } = cutLists(ctx.url, made);
	return {
		title: made.title, up, barred: false, name, report, more, listMore, asking, spans: spanGroups(named), currency: reports.currency,
		near: (section?.reports ?? []).map((r) => ({ key: r.key, title: r.title })), star: (await starsOf(ctx.db, ctx.staffId)).has(name), goals: await goalsFor(
			ctx, reports, made.figures.map((f) => f.key)
		),
		boards: await boardsToChange(ctx), admin: ctx.can?.('dashboards.admin') ?? ctx.staffRole === 'admin'
	};
}
