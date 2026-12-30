// A long menu (hundreds of people, models or places) gets a box over it that narrows it (LongMenu.svelte), so nobody
// scrolls a phone's picker past 700 names. Pure: the drawing is in the component.

/** One choice in a menu. */
export interface MenuOption { value: string | number; label: string }
/** Choices under one heading, or with no heading. */
export interface MenuGroup { label?: string; options: MenuOption[] }

/** A menu with more choices than this has a box to find one in. The day's half hours (34) stay a plain menu. */
export const LONG_MENU = 40;

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** How many choices there are in all: a long menu gets a box to search in. */
export const countOf = (groups: MenuGroup[]) => groups.reduce((n, g) => n + g.options.length, 0);
/**
 * Is this value one of the choices? A value that isn't has to be added, or the browser would silently pick the first.
 */
export const holds = (groups: MenuGroup[], value: string) => groups.some((g) => g.options.some((o) => String(o.value) === value));

/** The choices that hold every word typed (in the choice or its group's name, any case, accents aside; “#12” is that
 *  number and not #120), in the menu's own order; empty groups left out. Fewer than `min` letters typed with a `min`: none. Nothing typed: all of them. */
export function findIn(groups: MenuGroup[], typed: string, min = 0): MenuGroup[] {
	const q = plain(typed).trim();
	if (q.length < min) return [];
	const words = q.split(/\s+/).filter(Boolean);
	if (!words.length) return groups;
	return groups
		.map((g) =>
			({
				...g,
				options: g.options.filter((o) => { const hay = plain(`${o.label} ${g.label ?? ''}`); return words.every((w) => (/^#\d+$/.test(w) ? new RegExp(`${w}(?!\\d)`).test(hay) : hay.includes(w))); })
			}))
		.filter((g) => g.options.length);
}

/** What the menu holds while something is typed: the matches, and first the one already chosen when it isn't among
 *  them, so typing never drops a choice unseen. */
export function shownIn(groups: MenuGroup[], typed: string, chosen: string, min = 0): MenuGroup[] {
	const found = findIn(groups, typed, min);
	if (!chosen || holds(found, chosen)) return found;
	const kept = groups.flatMap((g) => g.options).find((o) => String(o.value) === chosen);
	return kept ? [{ options: [kept] }, ...found] : found;
}
