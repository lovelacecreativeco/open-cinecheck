// A long list as a spreadsheet has it: columns a person turns on and off, on their own device. Pure, so the page, the CSV
// file and the tests agree on which columns there are.

/** One column of a list. `P` is what a cell is read from. */
export interface ListColumn {
	key: string;
	label: string;
	/** Its heading sorts the list. */
	sort?: boolean;
	/** What is in it, for how it is drawn: figures and money stand to the right, tags have their colors, a state is a pill. */
	kind?: 'text' | 'code' | 'number' | 'money' | 'tags' | 'category' | 'status';
	/** The one the list is about: it can't be turned off. */
	always?: boolean;
	/** Not shown until somebody turns it on. */
	off?: boolean;
	/** Where it stands in a phone's two lines: first, at the end of the first, in the second, or not at all. Left out: in the second with its name. */
	phone?: 'lead' | 'end' | 'info' | 'hide';
	/** The plugin it is from, by name. */
	from?: string;
	/** People's names are in it: its heading sorts by first name or by last name (`person.last` in the address). */
	people?: boolean;
}

/** What one row has in one column. */
export interface ListCell {
	text?: string;
	/** Before the words, quieter: "3 ×". */
	pre?: string;
	/** After them, quieter: "estimate". */
	note?: string;
	/** The note needs a look: late. */
	noteTone?: 'danger';
	/** Only for a screen reader, where the row's other cells say it to everybody else: ", #12". */
	aside?: string;
	href?: string;
	tags?: string[];
	/** States, by the name StatusBadge knows. */
	status?: string[];
	tone?: 'ok' | 'warn' | 'danger';
	/** What a spreadsheet gets, when it isn't the words. */
	csv?: string;
	/** What it sorts by, when it isn't the words. */
	sort?: SortValue;
	/** A small picture before it; without one, its category's own mark. */
	thumb?: { picture?: { src: string } | null; category?: string | null; kit?: boolean };
	/** A second, quieter line under it. */
	line?: string;
	/** A short word that needs a look, as a pill after the rest: "Short 2". */
	flag?: { text: string; tone: 'warn' | 'neutral' };
}
/** One row: its cells by column, and what it stands under when the list is in groups. */
export interface ListRow { id: string; /** What its tick box is called, when it can be ticked: "Tick Camera kit 3". */ tick?: string; cells: Record<string, ListCell | undefined>; under?: { label: string; note: string; href?: string } }

/** A column's key as an address or a cookie may hold it. */
export const COLUMN_KEY = /^[a-z][a-z0-9_.-]{0,60}$/;
/** The cookie with what this device shows of a list. */
export const columnsCookie = (list: string) => `cols_${list}`;

/** What was turned on (`+owed`) and off (`-pickup`) on a device. Anything else in it is left out. */
export function readColumns(raw: string | null | undefined): Record<string, boolean> {
	const out: Record<string, boolean> = {};
	for (const part of (raw ?? '').slice(0, 2000).split(',')) if (/^[+-]/.test(part) && COLUMN_KEY.test(part.slice(1))) out[part.slice(1)] = part[0] === '+';
	return out;
}

/**
 * The columns to draw. Only a choice against the usual is kept, so a column a plugin adds later shows without anybody
 * looking for it, and one from a plugin that is off is simply gone.
 * @param all Every column there is now.
 * @param chosen From `readColumns`.
 */
export const columnsOn = <C extends ListColumn>(all: readonly C[], chosen: Record<string, boolean>): C[] => all.filter((c) => c.always || (chosen[c.key] ?? !c.off));

/**
 * What to keep of the boxes somebody ticked.
 * @param offered Every column the form had, with whether it usually shows.
 * @param ticked The ones that were ticked.
 * @param before What the device had. A column that wasn't offered (its plugin is off now) keeps what was chosen.
 * @returns The cookie's text; empty when everything is as usual.
 */
export function keepColumns(offered: ReadonlyMap<string, boolean>, ticked: ReadonlySet<string>, before: string | null | undefined): string {
	const kept = Object.entries(readColumns(before)).filter(([k]) => !offered.has(k));
	const now = [...offered].filter(([k, usual]) => COLUMN_KEY.test(k) && ticked.has(k) !== usual).map(([k]): [string, boolean] => [k, ticked.has(k)]);
	return [...kept, ...now].slice(0, 60).map(([k, on]) => `${on ? '+' : '-'}${k}`).join(',');
}

/** What rows are sorted by: a figure, words, or nothing. */
export type SortValue = string | number | null | undefined;
/**
 * Rows in the order an address asks for (`due`, `-due`). A row with nothing in that column is last either way: the rows
 * with an answer are what somebody sorts for. Rows alike stay as they were.
 */
export function sortRows<T>(rows: readonly T[], sort: string, value: (row: T, key: string) => SortValue): T[] {
	const back = sort.startsWith('-'), key = sort.replace(/^-/, '');
	if (!key) return [...rows];
	const none = (v: SortValue) => v === null || v === undefined || v === '';
	const words = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
	return rows.map((row, at) => ({ row, at, v: value(row, key) })).sort((a, b) => {
		if (none(a.v) || none(b.v)) return Number(none(a.v)) - Number(none(b.v)) || a.at - b.at;
		const d = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : words.compare(String(a.v), String(b.v));
		return (back ? -d : d) || a.at - b.at;
	}).map((x) => x.row);
}

/**
 * The order an address asks for, when it is one of these columns.
 * @param name What the address calls it.
 * @returns `sort` as it stands in the address (`-due`) and `by`, the column; both empty for any other.
 */
export function sortOf(p: URLSearchParams, keys: readonly string[], name = 'sort'): { sort: string; by: string } {
	const sort = p.get(name) ?? '', by = sort.replace(/^-/, '');
	return keys.includes(by) ? { sort, by } : { sort: '', by: '' };
}

/** A cell as a spreadsheet has it. */
const plain = (c: ListCell | undefined, words: (status: string) => string): string => c?.csv ?? c?.tags?.join('; ') ?? c?.status?.map(words).join(', ') ?? [c?.pre, c?.text].filter(Boolean).join(' ');
/**
 * What a list shows, as a spreadsheet: the same columns in the same order. A column of money with words beside its figures
 * ("estimate") gets a second column for them, so the figures stay figures.
 * @param words A state in words.
 */
export function listSheet(columns: readonly ListColumn[], rows: readonly ListRow[], words: (status: string) => string): { header: string[]; rows: string[][] } {
	const cols = columns.flatMap((c) => [
		{ label: c.label, of: (r: ListRow) => plain(r.cells[c.key], words) },
		...(c.kind === 'money' && rows.some((r) => r.cells[c.key]?.note) ? [{ label: `${c.label}: how sure`, of: (r: ListRow) => r.cells[c.key]?.note ?? '' }] : [])
	]);
	return { header: cols.map((c) => c.label), rows: rows.map((r) => cols.map((c) => c.of(r))) };
}

/** A people column in the order of last names, as an address has it. */
export const LAST = '.last';
/** A sort without its direction and without which part of a name: the column it is about. */
export const sortKey = (sort: string): string => sort.replace(/^-/, '').replace(/\.last$/, '');
/** The orders a list can be put in, both ways for each column, as a box to choose from. */
export const ordersOf = (columns: readonly ListColumn[]): Array<{ value: string; label: string }> => columns.filter((c) => c.sort).flatMap((c) => {
	const figures = c.kind === 'number' || c.kind === 'money';
	return [
		{ value: c.key, label: `${c.label}, ${figures ? 'least first' : 'first to last'}` }, { value: `-${c.key}`, label: `${c.label}, ${figures ? 'most first' : 'last to first'}` },
		...(c.people ? [{ value: c.key + LAST, label: `${c.label}, by last name` }, { value: `-${c.key}${LAST}`, label: `${c.label}, by last name, last to first` }] : [])
	];
});
