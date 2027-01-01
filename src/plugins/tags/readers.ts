// The kinds of RFID reader this works with (opencinecheck.com/docs/plugins/tags). One is picked in the plugin's settings, and any device can
// use another. Each entry is one kind: what to call it, how it hands over what it read (`by`), and what to set on it.
// Whatever the kind, everything ends up as the same text, and `numbersIn` finds the numbers in it. To support another
// kind, add an entry here; one that hands its numbers over in a new way needs a new `by`, drawn in Capture.svelte.
import { plainlyTag, tagBytes, tagKey } from '../../lib/tag-number.ts';
import { isItemCode, normalizeScan } from '../../lib/item-code.ts';

export type HandsOver = 'keys' | 'serial' | 'file' | 'send';
export interface ReaderKind { id: string; by: HandsOver; name: string; line: string; steps: string[] }
export const READERS: ReaderKind[] = [
	{
		id: 'keyboard', by: 'keys', name: 'It types like a keyboard',
		line: 'A USB or Bluetooth reader that types each number wherever the cursor is, as a barcode scanner does.',
		steps: [
			'Set the reader to type the whole number (often called “EPC”) and press Enter after each one.',
			'Turn off anything else it adds, like the signal strength.', 'Then hold the trigger and walk around the gear.'
		]
	},
	{
		id: 'serial', by: 'serial', name: 'It sends text over USB (a serial port)',
		line: 'A reader that sends each number as a line of plain text over a USB or paired Bluetooth serial port.',
		steps: [
			'Use Chrome or Edge on a computer.', 'Set the speed in this plugin’s settings to the one in the reader’s manual.',
			'Press Connect, pick the reader, then read. A reader that speaks only its maker’s own language needs its maker’s app instead: choose “Its app makes a list”.'
		]
	},
	{
		id: 'file', by: 'file', name: 'Its app makes a list',
		line: 'A handheld whose app saves or copies a list of what it read.',
		steps: ['Read the case with the reader’s app.', 'Save the list as a CSV, text or JSON file, or copy it.', 'Choose the file here, or paste the list.']
	},
	{
		id: 'app', by: 'send', name: 'Its app sends the list here by itself',
		line: 'An app or a small program that posts the whole list to this program’s API. The list then waits here to be checked.',
		steps: [
			'Install the API plugin and make a key that may check gear out and in.',
			'Point the app at POST /api/v1/tag-reads with the numbers in “tags”.',
			'Each list it sends shows here, sorted, until someone confirms it.'
		]
	}
];
export const NO_READER = 'none';
export const SPEEDS = ['9600', '19200', '38400', '57600', '115200', '230400', '921600'];
export const readerOf = (id: unknown): ReaderKind | null => READERS.find((r) => r.id === id) ?? null;

/** The most different tags taken in one read (what the core tries at once). */
export const MOST_TAGS = 2000;

const HEAD = /^(epc|epc ?hex|epc ?id|epc ?data|tag ?data|data|id ?hex|tag|tag ?id|tag ?number|uid|tid|code|label|barcode|serial ?number|number|value|id)$/i;
const PREFIX = /^(?:epc|tag|tid|uid|id)\s*[:=]\s*/i;
/** The tag's own number before a name or an id, and the chip's (TID) only when there is no other. */
const rank = (h: string) => (/^epc/i.test(h) ? (/hex$/i.test(h) ? 0 : 1) : /^tid$/i.test(h) ? 4 : /^(tag|uid|id ?hex)/i.test(h) ? 2 : 3);
const tidy = (x: string) => x.trim().replace(/^["'“”]+|["'“”]+$/g, '').trim();
/** Same tag, however it was written; a label by its code. */
export const sameKey = (x: string) => tagKey(x) ?? normalizeScan(x);

/** Every number or code in what a reader handed over: one a line, separated by tabs, commas or semicolons, a CSV with a
 *  heading and other columns, or JSON. Each once, in the order first read. */
export function numbersIn(text: string): string[] {
	const out = new Map<string, string>();
	const add = (x: unknown) => {
		const t = tidy(String(x ?? '')).replace(PREFIX, '');
		if (t && t.length <= 200 && !out.has(sameKey(t))) out.set(sameKey(t), t);
	};
	const lines = (t: string) => t.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
	const s = text.replace(/^\uFEFF/, '').replace(/[\u0000\u0002\u0003]/g, '').trim();
	if (/^[[{]/.test(s)) {
		try {
			walk(JSON.parse(s), add);
			return [...out.values()];
		} catch {
			// One entry on each line, or not JSON after all: then it is read as lines.
			try {
				for (const l of lines(s)) walk(JSON.parse(l), add, true);
				return [...out.values()];
			} catch {
				out.clear();
			}
		}
	}
	let column = -1, wide = 0;
	const table = lines(s).map((l) => l.split(/[\t,;|]/).map(tidy));
	const number = (c: string) => tagBytes(c.replace(PREFIX, ''));
	const isLong = (c: string) => (number(c) ?? '').length >= 14;
	/** Tags' numbers are what this list is: a line of other words is a title, or the reader's own. */
	const tags = table.some((cells) => cells.some((c) => isLong(c) || c.split(/\s+/).some(isLong)));
	for (const [at, cells] of table.entries()) {
		const heads = cells.flatMap((c, i) => (HEAD.test(c) ? [i] : []));
		const head = heads.length ? heads.reduce((a, i) => (rank(cells[i]) < rank(cells[a]) ? i : a)) : -1;
		// A heading in words of its own ("Tag Data,Signal"): the column is the one with a tag's number under it.
		const under = at === 0 && !cells.some((c) => /\d/.test(c)) && cells.some((c) => c.includes(' ') || cells.length > 1) && table[1]?.length === cells.length
			? table[1].findIndex((c) => (number(c) ?? '').length >= 14)
			: -1;
		if (head < 0 && under >= 0) {
			column = under;
			wide = cells.length;
			continue;
		}
		if (head >= 0 && !cells.some((c) => tagBytes(c))) {
			column = head;
			wide = cells.length;
			continue;
		}
		if (column >= 0 && cells.length === wide) {
			add(cells[column]);
			continue;
		}
		// A row with one tag's number and other things (a time, a strength): the number. Otherwise every cell is one.
		const plain = cells.filter((c) => plainlyTag(c.replace(PREFIX, '')) && number(c)!.length >= 14);
		const long = plain.length ? plain : cells.filter((c) => (number(c) ?? '').length >= 16);
		const rest = cells.filter((c) => c && !long.includes(c));
		if (long.length && rest.length) long.forEach(add);
		// A small number beside a tag's is a count or a strength.
		else for (const c of cells) for (const one of apart(c, tags)) if (!(rest.length && cells.some(number) && /^-?\d{1,3}(\.\d+)?$/.test(one))) add(one);
	}
	return [...out.values()];
}
/** One cell: a number written with spaces between its bytes is one; anything else splits at spaces. In a list of tags,
 *  what stands beside a number (a strength, a count) and a line of plain words are left out; a label of ours never is. */
function apart(c: string, tags: boolean): string[] {
	if (/^(tag:|https?:)/i.test(c) || tagBytes(c.replace(PREFIX, ''))) return [c];
	const all = c.split(/\s+/);
	return tags && all.length > 1 ? all.filter((x) => (tagBytes(x.replace(PREFIX, '')) ?? '').length >= 14 || isItemCode(x)) : all;
}
function walk(x: unknown, add: (v: unknown) => void, named = false): void {
	if (Array.isArray(x)) return x.forEach((y) => walk(y, add, true));
	if (x && typeof x === 'object') {
		const all = Object.entries(x);
		// One number for one tag: the hex when an entry has the same tag in more than one form, and its own number before the chip's.
		const mine = all.filter(([k, v]) => HEAD.test(k) && typeof v === 'string').sort(([a, v], [b, w]) => Number(!tagBytes(v as string)) - Number(!tagBytes(w as string)) || rank(a) - rank(b));
		if (mine.length && rank(mine[0][0]) >= 3) {
			// A name or an id beside a list of tags is the list's own (a session's), not a tag.
			const lists = all.filter(([, v]) => Array.isArray(v)), inside: unknown[] = [];
			for (const [, v] of lists) walk(v, (y) => inside.push(y), false);
			if (inside.some((y) => (tagBytes(String(y)) ?? '').length >= 14)) return inside.forEach(add);
		}
		if (mine.length) return add(mine[0][1]);
		return all.forEach(([, v]) => walk(v, add, false));
	}
	if (named && (typeof x === 'string' || (typeof x === 'number' && tagBytes(String(x))))) add(x);
}
/** Two or more numbers with nothing between them: twice or three times the usual length, or equal parts that begin alike. */
const twice = (n: string) =>
	/^[0-9A-F]{48,}$/i.test(n)
		&& ((n.length % 24 === 0 && !n.startsWith('0000'))
			|| [2, 3, 4, 5].some((k) => n.length % k === 0 && n.length / k >= 24 && Array.from({ length: k }, (_, i) => n.substr((i * n.length) / k, 4)).every((p) => p === n.slice(0, 4) && p !== '0000')));
/** What went wrong with how the reader is set, in words, or '' when it looks right. */
export function setWrong(numbers: string[]): string {
	return numbers.some((n) => /^[0-9A-F]{66,}$/i.test(n) || twice(n)) ? 'The reader is running several numbers together. Set it to press Enter after each one, then read again.' : '';
}
