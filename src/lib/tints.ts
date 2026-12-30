// Category tints (tokens.css --tint-*): a group's name picks one of eight hues, the same everywhere it shows, so
// "Lighting" is always the same color on Models, on the model page and on a calendar. Plain data, no server code.
/** The eight hues. Their colors are in tokens.css. */
export const TINTS = ['sky', 'emerald', 'amber', 'violet', 'rose', 'teal', 'orange', 'indigo'] as const;
/** One of them. */
export type Tint = (typeof TINTS)[number];

/** The tint for a name: case and spaces at the ends don't change it. */
export function tintOf(name: string): Tint {
	let h = 0;
	for (const c of name.trim().toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
	return TINTS[h % TINTS.length];
}
