// Home, as each person arranges it (opencinecheck.com/docs/counter/home): the sizes a widget has, one person's layout, and every change to it.
// Pure, so the page, the API and the tests share one set of rules. What a widget shows is in src/lib/server/widgets.ts.
import { MENU_GROUPS, type HomeWidget, type WidgetGroup, type WidgetSize } from './plugin-api.ts';

/** Where a grid of widgets stands: who answers one widget, draws them all, opens the arranging, and takes a change. */
export interface Place { from: string; all: string; edit: string; act: string }
/** Home's own addresses. */
export const HOME_PLACE: Place = { from: '/admin/widget', all: '/admin?charts=all', edit: '/admin?edit=1', act: '?/arrange' };

/** The sizes, small to large: how many of the twelve columns each takes, and what it is called. */
export const SIZES: Record<WidgetSize, { columns: number; label: string }> = {
	sixth: { columns: 2, label: 'Sixth' }, quarter: { columns: 3, label: 'Quarter' }, third: { columns: 4, label: 'Third' }, half: { columns: 6, label: 'Half' }, full: { columns: 12, label: 'Whole' }
};
/** How many rows a list starts with at each size. */
export const ROWS_AT: Record<WidgetSize, number> = { sixth: 3, quarter: 4, third: 5, half: 6, full: 10 };
/** The headings of the "Add a widget" list, in order: the everyday ones, then the menu's own groups. */
export const GROUPS: Record<WidgetGroup, string> = { general: 'General', ...MENU_GROUPS, program: 'The program' };

/** One widget on somebody's Home. `id` tells two of the same kind apart (notes). */
export interface Placed { id: string; key: string; size: WidgetSize; /** Which of its choices ("Tomorrow"). */ choice?: string; /** A note's words, or a heading's. */ text?: string }
/** One person's Home. `shortcuts` is null while they never chose any: the usual ones show. */
export interface HomeLayout { widgets: Placed[]; shortcuts: string[] | null }
/** A widget somebody may add: what a plugin or the core declares, with its full key ("pricing.unpaid"). */
export type Offered = Pick<HomeWidget, 'title' | 'about' | 'choices' | 'slow'> & {
	key: string; group: WidgetGroup; icon: string; sizes: WidgetSize[]; words?: { label: string; max: number; lines?: boolean }
};

/** The most widgets and shortcuts one Home holds. */
export const MOST_WIDGETS = 40, MOST_SHORTCUTS = 24;
/** The longest note. */
export const MOST_WORDS = 1000;

/** What a person sees before they change anything, unless an administrator chose another start. */
export const FIRST_HOME: HomeLayout = {
	widgets: [
		{ id: 'a1', key: 'core.shortcuts', size: 'full' }, { id: 'a3', key: 'core.attention', size: 'full' },
		{ id: 'a4', key: 'core.waiting', size: 'full' }, { id: 'a5', key: 'core.pickups', size: 'half' }, { id: 'a6', key: 'core.due', size: 'half' }
	],
	shortcuts: null
};

const isSize = (v: unknown): v is WidgetSize => typeof v === 'string' && Object.hasOwn(SIZES, v);
const ID = /^[a-z0-9]{1,12}$/, KEY = /^[a-z][a-z0-9-]{0,40}\.[a-z0-9][a-z0-9_-]{0,120}$/;

/**
 * Reads a layout from anywhere (the database, a request): what isn't one is dropped, never passed on.
 * @param v Anything.
 * @returns The layout, or null when there is none in it.
 */
export function readLayout(v: unknown): HomeLayout | null {
	if (!v || typeof v !== 'object' || !Array.isArray((v as HomeLayout).widgets)) return null;
	const seen = new Set<string>(), widgets: Placed[] = [];
	for (const w of (v as { widgets: unknown[] }).widgets.slice(0, MOST_WIDGETS)) {
		const x = (w && typeof w === 'object' ? w : {}) as Record<string, unknown>;
		if (typeof x.id !== 'string' || !ID.test(x.id) || seen.has(x.id) || typeof x.key !== 'string' || !KEY.test(x.key) || !isSize(x.size)) continue;
		seen.add(x.id);
		widgets.push({
			id: x.id, key: x.key, size: x.size,
			...(typeof x.choice === 'string' && /^[a-z0-9_-]{1,40}$/.test(x.choice) ? { choice: x.choice } : {}),
			...(typeof x.text === 'string' ? { text: x.text.slice(0, MOST_WORDS) } : {})
		});
	}
	const s = (v as HomeLayout).shortcuts; // Twice as many as are shown: those of a plugin that is off are kept for when it is back.
	return { widgets, shortcuts: Array.isArray(s) ? [...new Set(s.filter((h): h is string => typeof h === 'string' && /^\/(?![/\\])[^\s\\]{0,200}$/.test(h)))].slice(0, MOST_SHORTCUTS * 2) : null };
}

/** One change to a Home. */
export type Change =
	| { do: 'add'; key: string; size?: string; text?: string }
	| { do: 'remove'; id: string }
	| { do: 'earlier' | 'later'; id: string }
	/** Puts it before another one, or at the end. */
	| { do: 'place'; id: string; before: string | null }
	| { do: 'size'; id: string; size: string }
	| { do: 'choose'; id: string; choice: string }
	| { do: 'words'; id: string; text: string };

const freeId = (l: HomeLayout) => {
	for (let i = 1; ; i++) if (!l.widgets.some((w) => w.id === `w${i}`)) return `w${i}`;
};

/**
 * Makes one change. Widgets of plugins that are switched off stay in the layout, in their place, and are stepped over: they
 * come back where they were.
 * @param l The layout now. It isn't changed.
 * @param offered What this person may have on their Home.
 * @param c The change.
 * @param place What it is called in what a person is told: a dashboard is arranged by the same rules.
 * @returns The new layout and the widget it was about, or what to tell the person.
 */
export function change(
	l: HomeLayout, offered: readonly Offered[], c: Change, place: 'your Home' | 'this dashboard' = 'your Home'
): { ok: true; layout: HomeLayout; id: string } | { ok: false; message: string } {
	const no = (message: string) => ({ ok: false as const, message });
	const kind = (key: string) => offered.find((o) => o.key === key), list = [...l.widgets];
	const done = (id: string) => ({ ok: true as const, layout: { ...l, widgets: list }, id });
	if (c.do === 'add') {
		const o = kind(c.key);
		if (!o) return no('That widget isn’t here any more. Choose another one.');
		if (!o.words && list.some((w) => w.key === c.key)) return no(`${o.title} is on ${place} already.`);
		if (list.length >= MOST_WIDGETS) return no(`${place === 'your Home' ? 'A Home' : 'A dashboard'} holds ${MOST_WIDGETS} widgets at most. Remove one first.`);
		const size = isSize(c.size) && o.sizes.includes(c.size) ? c.size : o.sizes[0], id = freeId(l);
		list.push({ id, key: c.key, size, ...(o.words ? { text: (c.text ?? '').trim().slice(0, o.words.max) } : {}) });
		return done(id);
	}
	const at = list.findIndex((w) => w.id === c.id), w = list[at], o = w && kind(w.key);
	if (!w || !o) return no(`That widget isn’t on ${place} any more.`);
	if (c.do === 'remove') list.splice(at, 1);
	else if (c.do === 'earlier' || c.do === 'later') {
		const step = c.do === 'earlier' ? -1 : 1;
		let to = at + step;
		while (list[to] && !kind(list[to].key)) to += step;
		if (list[to]) { list.splice(at, 1); list.splice(to, 0, w); }
	} else if (c.do === 'place') {
		if (c.before === w.id) return done(w.id);
		if (c.before !== null && !list.some((x) => x.id === c.before)) return no(`That place isn’t on ${place} any more.`);
		list.splice(at, 1);
		list.splice(c.before === null ? list.length : list.findIndex((x) => x.id === c.before), 0, w);
	} else if (c.do === 'size') {
		if (!isSize(c.size) || !o.sizes.includes(c.size)) return no(`${o.title} doesn’t come in that size.`);
		list[at] = { ...w, size: c.size };
	} else if (c.do === 'choose') {
		if (!o.choices?.some((x) => x.key === c.choice)) return no(`${o.title} doesn’t have that choice.`);
		list[at] = { ...w, choice: c.choice };
	} else if (c.do === 'words') {
		if (!o.words) return no(`${o.title} has no words of its own.`);
		list[at] = { ...w, text: c.text.trim().slice(0, o.words.max) };
	} else return no('That isn’t something a widget can do.');
	return done(w.id);
}

/** Which of its choices a widget shows: the one saved while it still has it, else its first. */
export const choiceOf = (o: Pick<Offered, 'choices'>, w: Pick<Placed, 'choice'>): string | null => o.choices?.find((x) => x.key === w.choice)?.key ?? o.choices?.[0]?.key ?? null;

/** "Good morning" by the clock where the program is. */
export function greeting(now: Date, zone: string): string {
	const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: zone }).format(now));
	return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
