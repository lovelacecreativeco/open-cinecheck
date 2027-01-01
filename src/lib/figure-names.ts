// What a figure's dimensions are called and what one leads to, read from a table (opencinecheck.com/docs/plugins/dashboards). For the program's own
// figures and for a plugin's: everything goes through the context it is given.
import type { Dimension, FigureContext } from './plugin-api.ts';

/** The days a figure is asked for, as a table keeps times: from this one, up to (not with) that one. */
export const span = (ctx: FigureContext) => [ctx.from.toISOString(), ctx.to.toISOString()] as const;
/** Asks about many ids, a thousand at a time: a database takes only so many at once. */
export async function inParts<T>(ids: string[], ask: (part: number[], marks: string) => Promise<T[]>): Promise<T[]> {
	const all = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n)))], out: T[] = [];
	for (let i = 0; i < all.length; i += 900) { const part = all.slice(i, i + 900); out.push(...(await ask(part, part.map(() => '?').join(',')))); }
	return out;
}
/**
 * Names and pages from one table, for a dimension of records with an `id`.
 * @param sql Reads `id` and `label` for ids that go in place of `(?)`.
 * @param href The page of one, if it has one.
 * @returns What a dimension is given to look its names up.
 */
export const namesFrom = (sql: string, href?: (id: string) => string): Dimension['names'] => async (ctx, keys) =>
	Object.fromEntries((await inParts(
		keys, (part, marks) => ctx.db.all<{ id: number; label: string }>(sql.replace('(?)', `(${marks})`), ...part)
	)).map((r) => [String(r.id), { label: String(r.label), ...(href ? { href: href(String(r.id)) } : {}) }]));
/**
 * What a record leads to, from one table: an item's model, an invoice's company.
 * @param sql Reads `id` and `v` for ids that go in place of `(?)`.
 * @returns What a dimension is given to follow it to another.
 */
export const leadFrom = (sql: string): NonNullable<Dimension['lead']> => async (ctx, keys) =>
	Object.fromEntries((await inParts(keys, (part, marks) => ctx.db.all<{ id: number; v: number | string | null }>(sql.replace('(?)', `(${marks})`), ...part))).map((r) => [String(r.id), r.v]));
