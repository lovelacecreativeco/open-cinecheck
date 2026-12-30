// The order gear is listed in on every list, invoice and agreement: by group, then A to Z. One place, so the pull list,
// the invoice and the pages never disagree. Pure: the groups themselves come from src/lib/server/gear-groups.ts.

/** A group a piece of gear belongs to (a category, a location, a department): its name and its place in the order.
 *  An empty name means no grouping. */
export interface GearGroup { name: string; sort: number }

/** A group somebody called Other: listed after the ones with a name. */
export const OTHER = 'Other';
/** The place of `OTHER`, and of gear with nothing in the chosen field: after every group there can be. */
export const LAST = 1_000_000;

const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
/** A to Z, without case, numbers read as numbers ("Lens 9" before "Lens 10"). */
export const byName = (a: string, b: string) => compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** Rows that stand together under one heading. */
export interface InGroup<T> { group: string; rows: T[] }

/**
 * Rows by group, each group A to Z inside.
 * @param rows The rows, each with its name and group. A row with no group is under an empty heading.
 * @returns The groups in order. Rows of one name keep the order they came in.
 */
export function inGroups<T extends { name: string; group?: GearGroup | null }>(rows: readonly T[]): Array<InGroup<T>> {
	const by = new Map<string, { sort: number; rows: T[] }>();
	for (const r of rows) {
		const name = r.group?.name ?? '';
		const g = by.get(name);
		if (g) g.rows.push(r);
		else by.set(name, { sort: r.group?.sort ?? 0, rows: [r] });
	}
	return [...by]
		.sort(([a, x], [b, y]) => x.sort - y.sort || byName(a, b))
		.map(([group, g]) => ({ group, rows: g.rows.map((r, i) => ({ r, i })).sort((a, b) => byName(a.r.name, b.r.name) || a.i - b.i).map((x) => x.r) }));
}
