// Small words the plugins' Home widgets share (opencinecheck.com/docs/counter/home): a count, days ahead or back to choose from, and a list that
// says how many there are in all. A plugin's own widgets are in its folder, in home.ts.
import type { PluginDb, WidgetBody, WidgetContext, WidgetRow } from '../lib/plugin-api.ts';

/** One count from the database. */
export const countOf = async (db: PluginDb, sql: string, ...params: Array<string | number | null>): Promise<number> => Number((await db.get<{ n: number | string | null }>(sql, ...params))?.n ?? 0);
/** "1,204". */
export const figure = (n: number): string => n.toLocaleString('en-US');
/** The choice "the last so many days". */
export const PAST = [{ key: '30', label: 'Last 30 days' }, { key: '7', label: 'Last 7 days' }, { key: '90', label: 'Last 90 days' }, { key: '365', label: 'Last 12 months' }];
/** The choice "the next so many days". */
export const AHEAD = [{ key: '7', label: 'Next 7 days' }, { key: '1', label: 'Today' }, { key: '30', label: 'Next 30 days' }];
/** How many days somebody chose. */
export const daysOf = (ctx: Pick<WidgetContext, 'choice'>, usual = 30): number => Number(ctx.choice) || usual;

/**
 * A list cut to what fits, with how many there are in its title and a way to the rest.
 * @param ctx The widget's.
 * @param title "Open incidents": the count goes behind it.
 * @param rows Every row, or the first ones with `total`.
 * @param o `empty` is what it says with no rows, `all` the page with the rest, `total` how many there are when `rows` was cut.
 */
export function listOf(ctx: Pick<WidgetContext, 'rows'>, title: string, rows: WidgetRow[], o: { empty: string; all?: string; total?: number }): WidgetBody {
	const total = o.total ?? rows.length;
	return { title: total ? `${title} (${figure(total)})` : title, rows: rows.slice(0, ctx.rows), empty: o.empty, links: o.all ? [{ label: 'View all', href: o.all }] : [] };
}
