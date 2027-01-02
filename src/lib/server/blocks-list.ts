// Every table a plugin sends is a list like the program's own (DESIGN.md, Lists): its headings sort it, and a long one is
// searched, narrowed and shows the columns this device chose. It is done here, to the rows the plugin returned and before
// they are cut to the first few, so no plugin has to think of it and it works without JavaScript.
import type { Block, BlocksPage, Cell } from '../plugin-api.ts';
import { cellWords, sortValues, type ColumnKind } from '../cell-sort.ts';
import { columnsOn, LAST, sortRows, type ListColumn } from '../list.ts';
import { lastFirst } from '../names.ts';
import type { NarrowChoice } from '../narrow.ts';
import { slugger } from './blocks-cut.ts';

type Table = Extract<Block, { type: 'table' }>;
/** What a table is as a list: what it can be sorted by, narrowed to and made to show, and what is chosen. */
export interface Listed {
	/** The names in the address of this table's order and of its search. */
	sortBy: string; find: string;
	sort: string; q: string;
	/** Its columns, by the place of each in `columns`, and every one there is. */
	on: ListColumn[]; all: ListColumn[];
	narrow: NarrowChoice[];
	/** The name its columns are kept under on this device. */
	name: string;
	/** Long enough for a search, filters and columns; a short one only sorts. */
	tools: boolean;
	/** The page has a search of its own. */
	searched?: boolean;
	/** How many rows there were before it was narrowed. */
	of: number;
}
/** Drawn with a table that is a list. */
export type WithList = { list?: Listed };

/** A table this long gets a search, filters and columns. */
const LONG = 8;
/** The most answers a filter offers, and the most filters. */
const ANSWERS = 30, FEW = 12, FILTERS = 5;
/** Headings that name people. A table that calls them something else says `people`. */
const PEOPLE = new Set(['who', 'person', 'people', 'customer', 'student', 'borrower', 'renter', 'instructor', 'teacher', 'driver', 'in charge', 'owner', 'holder', 'by', 'taken by', 'checked by', 'who had it last']);
const slug = (t: string) => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const note = (c: Cell | undefined) => (typeof c === 'object' && c !== null ? (c.note ?? '') : '');

/** The columns of a table, each with a name that stays its own when others come and go. */
function columnsIn(b: Table, people: ReadonlySet<string>, kinds: ColumnKind[]): ListColumn[] {
	const used = new Set<string>();
	return b.columns.map((label, n) => {
		const base = slug(label), start = !base ? `c${n}` : /^[a-z]/.test(base) ? base : `c-${base}`;
		let key = start;
		for (let i = 2; used.has(key); i++) key = `${start}-${i}`;
		used.add(key);
		const who = b.people ? b.people.includes(n) : kinds[n] === 'words' && (PEOPLE.has(label.trim().toLowerCase()) || people.has(label.trim().toLowerCase()));
		return { key, label: label || 'More', ...(label ? { sort: true } : { always: true }), ...(n === 0 ? { always: true } : {}), ...(who ? { people: true } : {}) };
	});
}

/** What a table can be narrowed to: its groups and states, and words that come back in several rows. */
function choicesIn(b: Table, all: ListColumn[], kinds: ColumnKind[], key: string, url: URL): NarrowChoice[] {
	const out: Array<NarrowChoice & { sure: boolean }> = [];
	all.forEach((c, n) => {
		if (!c.sort || (n === 0 && !b.tags?.includes(0))) return;
		const cells = b.rows.map((r) => r.cells[n]), said = cells.map(cellWords).filter((t) => t && t !== '—');
		const sure = !!b.tags?.includes(n) || cells.some((x) => typeof x === 'object' && x !== null && !!(x.status || x.tone));
		const answers = [...new Set(said)];
		if (answers.length < 2 || answers.length > (sure ? ANSWERS : FEW) || answers.some((t) => t.length > 50)) return;
		if (!sure && (kinds[n] !== 'words' || said.length < answers.length * 2)) return;
		const name = `in-${key}-${c.key}`, value = url.searchParams.get(name) ?? '';
		out.push({ name, label: c.label, value: answers.includes(value) ? value : '', options: answers.sort((a, z) => a.localeCompare(z, 'en', { numeric: true })).map((t) => ({ value: t, label: t })), sure });
	});
	return out.sort((a, z) => Number(z.sure) - Number(a.sure)).slice(0, FILTERS).map(({ sure: _, ...c }) => c);
}

/** One table, sorted, narrowed and with its chosen columns. */
function listed(b: Table, key: string, o: ListOptions, searched: boolean): Table & WithList {
	const columns = b.columns.map((_, n) => sortValues(b.rows.map((r) => r.cells[n]), o.now));
	const all = columnsIn(b, new Set((o.people ?? []).map((w) => w.toLowerCase())), columns.map((c) => c.kind)), tools = b.rows.length >= LONG;
	const q = tools && !searched ? (o.url.searchParams.get(`find-${key}`) ?? '').trim().slice(0, 100) : '';
	const narrow = tools ? choicesIn(b, all, columns.map((c) => c.kind), key, o.url) : [];
	const words = q.toLowerCase().split(/\s+/).filter(Boolean);
	let rows = b.rows.map((row, at) => ({ row, at })).filter(({ row }) =>
		narrow.every((c) => !c.value || cellWords(row.cells[all.findIndex((x) => c.name.endsWith(`-${key}-${x.key}`))]) === c.value) &&
		(!words.length || words.every((w) => row.cells.some((c) => `${cellWords(c)} ${note(c)}`.toLowerCase().includes(w)))));
	const want = o.url.searchParams.get(`sort-${key}`) ?? '', by = want.replace(/^-/, ''), last = by.endsWith(LAST), n = all.findIndex((c) => c.key === (last ? by.slice(0, -LAST.length) : by) && c.sort && (!last || c.people));
	if (n >= 0) rows = sortRows(rows, want, (r) => (last ? lastFirst(cellWords(r.row.cells[n])) : columns[n].values[r.at]));
	// The first column is what a row is about, and what a screen reader calls it by: it stays.
	const on = columnsOn(all, tools ? o.chosen(`${o.page}-${key}`) : {}), places = on.map((c) => all.indexOf(c));
	const whole = places.length === all.length, moved = (list?: number[]) => list?.map((x) => places.indexOf(x)).filter((x) => x >= 0);
	return {
		...b,
		rows: rows.map(({ row }) => (whole ? row : { ...row, cells: places.map((p) => row.cells[p] ?? '') })),
		...(whole ? {} : { columns: places.map((p) => b.columns[p]), ...(b.figures ? { figures: moved(b.figures) } : {}), ...(b.tags ? { tags: moved(b.tags) } : {}) }),
		list: { sortBy: `sort-${key}`, find: `find-${key}`, sort: n >= 0 ? want : '', q, on, all, narrow, name: `${o.page}-${key}`, tools, ...(searched ? { searched } : {}), of: b.rows.length }
	};
}

/** What a page's tables are worked out from. */
export interface ListOptions {
	/** The page's address: it says what is sorted by what, looked for and narrowed to. */
	url: URL;
	/** The page's name, for the columns this device keeps: `crm`, `crew-people`. */
	page: string;
	/** What this device chose to see of a list, by the list's name. */
	chosen: (list: string) => Record<string, boolean>;
	/** What people are called here ("Student"): a column named so sorts by last name too. */
	people?: string[];
	now?: Date;
}
/**
 * A plugin page with each of its tables made a list. Left as they are: a document, a table with sums under it or in
 * groups, one whose rows stand in an order that means something (`ordered`), and one with a single row.
 * @param page The page as the plugin made it, cleaned, before `cutBlocks`.
 * @param o Its address and name, and what this device chose.
 * @returns The same page. A fold with something chosen in it is open.
 */
export function listBlocks(page: BlocksPage, o: ListOptions): BlocksPage {
	const keyFor = slugger();
	const all = (blocks: Block[]): Block[] => blocks.flatMap((b) => (b.type === 'section' || b.type === 'fold' ? [b, ...all(b.blocks)] : [b]));
	const searched = all(page.blocks).some((b) => b.type === 'form' && b.method === 'get' && b.fields.some((f) => f.type === 'text'));
	const chosen = (b: Block): boolean => (b.type === 'table' ? !!(b as Table & WithList).list && (!!(b as WithList).list!.sort || !!(b as WithList).list!.q || (b as WithList).list!.narrow.some((c) => c.value)) : b.type === 'fold' || b.type === 'section' ? b.blocks.some(chosen) : false);
	const walk = (blocks: Block[]): Block[] =>
		blocks.map((b) => {
			if (b.type === 'table') {
				const key = keyFor(b.caption);
				return b.ordered || b.foot?.length || b.rows.length < 2 || b.columns.length < 2 || b.rows.some((r) => r.heading) ? b : (listed(b, key, o, searched) as Block);
			}
			if (b.type === 'pictures') keyFor(b.label);
			if (b.type === 'section') return b.paper ? b : { ...b, blocks: walk(b.blocks) };
			if (b.type === 'fold') {
				const inside = walk(b.blocks);
				return { ...b, blocks: inside, ...(inside.some(chosen) ? { open: true } : {}) };
			}
			return b;
		});
	return { ...page, blocks: walk(page.blocks) };
}
