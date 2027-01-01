// Category tints (tokens.css --tint-*): a group's name picks one of eight hues, the same everywhere it shows, so
// "Lighting" is always the same color on Models, on the model page and on a calendar. Plain data, no server code.
/** The eight hues. Their colors are in tokens.css. */
export const TINTS = ['sky', 'emerald', 'amber', 'violet', 'rose', 'teal', 'orange', 'indigo'] as const;
/** One of them. */
export type Tint = (typeof TINTS)[number];

const key = (name: string) => name.trim().toLowerCase();
/**
 * Tints for names that stand side by side (the categories), so no two share one while there are enough: each keeps its own
 * unless an earlier one has it, then takes the next that is free.
 * @param names In an order that doesn't change as more are added: the oldest first.
 */
export function tintsFor(names: readonly string[]): Record<string, Tint> {
	const out: Record<string, Tint> = {}, used = new Set<Tint>();
	for (const name of names) {
		const from = TINTS.indexOf(tintOf(name));
		if (used.size === TINTS.length) used.clear();
		const t = TINTS.map((_, n) => TINTS[(from + n) % TINTS.length]).find((x) => !used.has(x))!;
		used.add(t);
		out[key(name)] = t;
	}
	return out;
}
/** The tint for a name: case and spaces at the ends don't change it. `known`: the ones `tintsFor` gave. */
export function tintOf(name: string, known?: Record<string, Tint>): Tint {
	const own = known && Object.hasOwn(known, key(name)) ? known[key(name)] : null;
	if (own) return own;
	let h = 0;
	for (const c of key(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
	return TINTS[h % TINTS.length];
}
