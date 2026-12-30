// Goals: what a figure should come to in a month, a quarter or a year, or what it should stay under. Everybody who may see the
// figure sees its goal, beside the number itself. How far along it is is worked out from the figure each time, never kept.
import type { PageContext, PluginDb, StaffReports } from '../../lib/plugin-api.ts';
import { addDays, addMonths, dayCount, startOf } from '../../lib/figures.ts';
import { parseMoney } from '../../lib/money.ts';

export const G = 'p_dashboards_goals';
export const MAX_GOALS = 60;
/** What a goal is counted over. */
export const OVER = { month: 'Every month', quarter: 'Every quarter', year: 'Every year' } as const;
export type Over = keyof typeof OVER;
/** A goal as it is kept. `most`: it should stay at or under it. Money is in cents. */
export interface GoalRow { id: number; figure: string; every: Over; target: number; most: number; created_at: string; created_by: number | null }
/** A goal beside how the figure stands in the stretch that runs now. */
export interface GoalNow {
	id: number; figure: string; label: string; every: Over; target: number; most: boolean; target_shown: string;
	/** “December 2026”. */
	period: string;
	value: number | null; shown: string;
	/** The value as a part of the goal, and how much of the stretch has gone: 0.62 is 62%. */
	share: number; elapsed: number;
	state: 'reached' | 'ahead' | 'behind' | 'under' | 'over' | 'none';
	words: string;
	report: string | null;
}
type Ctx = Pick<PageContext, 'db' | 'core' | 'staffId' | 'now'>;

export const goalRows = async (db: PluginDb): Promise<GoalRow[]> =>
	(await db.all<GoalRow>(
		`SELECT id, figure, every, target, most, created_at, created_by FROM ${G} ORDER BY id`
	)).map((g) => ({ ...g, id: Number(g.id), target: Number(g.target), most: Number(g.most) }));

/**
 * How a goal stands.
 * @param v The figure so far, or null when there is nothing to say yet.
 * @param target What it should come to.
 * @param most It should stay at or under it.
 * @param elapsed How much of the stretch has gone, 0 to 1. Null for an average: half a month doesn't halve it.
 */
export function standing(v: number | null, target: number, most: boolean, elapsed: number | null): GoalNow['state'] {
	if (v === null) return 'none';
	if (most) return v > target ? 'over' : 'under';
	if (v >= target) return 'reached';
	return elapsed !== null && v >= target * elapsed ? 'ahead' : 'behind';
}
const WORDS: Record<GoalNow['state'], (left: string) => string> = {
	reached: () => 'Reached', ahead: (l) => `On the way: ${l} to go`, behind: (l) => `Behind: ${l} to go`, under: (l) => `Within it: ${l} left`, over: (l) => `Over it by ${l}`, none: () => 'Nothing to count yet'
};

/**
 * A goal with the figure worked out for the stretch that runs now.
 * @param reports The reports as whoever asks may see them.
 * @returns Null when this person can't see the figure, or its plugin is off.
 */
export async function goalNow(reports: StaffReports, g: GoalRow): Promise<GoalNow | null> {
	const known = reports.figures().find((f) => f.key === g.figure);
	if (!known) return null;
	const { figures: [f], days } = await reports.read([g.figure], { span: `this_${g.every}`, was: 'none' });
	if (!f) return null;
	const start = startOf(days.from, g.every),
		end = addDays(addMonths(start, g.every === 'month' ? 1 : g.every === 'quarter' ? 3 : 12), -1),
		length = dayCount(start, end),
		gone = dayCount(start, days.to < end ? days.to : end) / length;
	const summed = !known.average && known.unit !== 'percent' && !known.now, write = (v: number) => reports.write(g.figure, v), state = standing(f.value, g.target, !!g.most, summed ? gone : null);
	const [y, m] = start.split('-').map(Number),
		period = g.every === 'year'
			? String(y)
			: g.every === 'quarter' ? `Q${Math.floor((m - 1) / 3) + 1} ${y}` : new Date(`${start}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
	return {
		id: g.id, figure: g.figure, label: f.label, every: g.every, target: g.target, most: !!g.most, target_shown: write(g.target), period,
		value: f.value, shown: f.shown, share: f.value === null || g.target === 0 ? 0 : f.value / g.target, elapsed: gone, state,
		words: `${WORDS[state](write(Math.abs(g.target - (f.value ?? 0))))}. ${period}`, report: known.report
	};
}

/** The goals on some figures, for a report's page: the number and what it should come to side by side. */
export async function goalsFor(ctx: Pick<Ctx, 'db'>, reports: StaffReports, figures: string[]): Promise<GoalNow[]> {
	const out: GoalNow[] = [];
	for (const g of await goalRows(ctx.db)) if (figures.includes(g.figure)) { const n = await goalNow(reports, g); if (n) out.push(n); }
	return out;
}

/**
 * A number typed for a figure: an amount for money, a plain number otherwise.
 * @param text What was typed.
 * @param unit What the figure is in.
 * @returns The number as the figure counts it (money in cents), or null when it isn't one.
 */
export function readNumber(text: string, unit: string): number | null {
	if (unit === 'money') return parseMoney(text);
	const t = text.trim().replace(/\s*(%|h|hours?|days?)$/i, '').replace(/^(\d{1,3})((?:,\d{3})+)(\.\d+)?$/, (a) => a.replaceAll(',', '')).replace(/^(\d+),(\d{1,2})$/, '$1.$2');
	return /^\d{1,12}(\.\d{1,4})?$/.test(t) ? Number(t) : null;
}

/** A number from the page's box, or one from a program, which counts as the figure does. */
export const asCounted = (v: string | number, unit: string) => (typeof v === 'string' ? readNumber(v, unit) : v >= 0 && v <= 1e12 && (unit !== 'money' || Number.isInteger(v)) ? v : null);

type Done = { ok: true; id: number; message: string } | { ok: false; message: string; field?: string };
/**
 * Sets a goal. One figure has one goal for each stretch: setting it again changes it.
 * @param o The figure, `every` month, quarter or year, the number as typed, and whether it is one to stay under.
 */
export async function setGoal(ctx: Ctx, reports: StaffReports, o: { figure: string; every: string; target: string | number; most: boolean }): Promise<Done> {
	const f = reports.figures().find((x) => x.key === o.figure);
	if (!f) return { ok: false, message: 'Choose the figure.', field: 'figure' };
	if (f.now) return { ok: false, message: `${f.label} is about how things stand now: an alert can watch it.`, field: 'figure' };
	if (!Object.hasOwn(OVER, o.every)) return { ok: false, message: 'Choose how often it starts again.', field: 'every' };
	const target = asCounted(o.target, f.unit);
	if (target === null || (target === 0 && !o.most)) return { ok: false, message: f.unit === 'money' ? 'Type an amount, such as 12,000.' : 'Type a number.', field: 'target' };
	if (f.unit === 'percent' && target > 100) return { ok: false, message: 'A share is 100 at most.', field: 'target' };
	return ctx.core.transaction(async (): Promise<Done> => {
		const had = await ctx.db.get<{ id: number }>(`SELECT id FROM ${G} WHERE figure = ? AND every = ?`, f.key, o.every);
		if (!had && Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${G}`))?.n ?? 0) >= MAX_GOALS) return { ok: false, message: `${MAX_GOALS} goals at most. Remove one first.` };
		if (had) await ctx.db.run(`UPDATE ${G} SET target = ?, most = ? WHERE id = ?`, target, o.most ? 1 : 0, had.id);
		const id = had
			? Number(had.id)
			: Number((await ctx.db.run(
				`INSERT INTO ${G} (figure, every, target, most, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)`, f.key, o.every, target,
				o.most ? 1 : 0, ctx.now.toISOString(), ctx.staffId || null
			)).lastInsertRowid);
		await ctx.core.audit('goal_set', 'goal', id, { figure: f.label, target: reports.write(f.key, target), every: o.every });
		return { ok: true, id, message: `${f.label}: ${o.most ? 'no more than ' : ''}${reports.write(f.key, target)} ${OVER[o.every as Over].toLowerCase()}.` };
	});
}
/** Takes a goal away. The figure itself stays as it is. */
export async function dropGoal(ctx: Ctx, id: number | null): Promise<Done> {
	const g = id && (await goalRows(ctx.db)).find((x) => x.id === id);
	if (!g) return { ok: false, message: 'That goal isn’t here any more.' };
	await ctx.db.run(`DELETE FROM ${G} WHERE id = ?`, g.id);
	await ctx.core.audit('goal_removed', 'goal', g.id, { figure: g.figure });
	return { ok: true, id: g.id, message: 'The goal is gone. The figure stays as it is.' };
}
