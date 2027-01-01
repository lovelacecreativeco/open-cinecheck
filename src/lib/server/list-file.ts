// A list as it is on screen, as a CSV file: the same columns, filters and order, and every row of it.
import type { Cookies } from '@sveltejs/kit';
import { columnsCookie, listSheet, readColumns } from '../list.ts';
import { STATUS_WORDS } from '../format.ts';
import { toCsv } from '../sheets.ts';
import { fileResponse } from './file-response.ts';
import { LIST_MOST, type ListAnswer } from './booking-lists.ts';

/** What this device shows of a list. */
export const columnsOf = (cookies: Cookies, list: string) => readColumns(cookies.get(columnsCookie(list)));

/**
 * The file. A list too long to put in one, or that couldn't be put in the order asked for, is refused in words: a file
 * with rows missing looks like the whole of it.
 * @param l The list with every row it has.
 * @param name The file's name, without `.csv`.
 */
export function listFile(l: ListAnswer, name: string): Response {
	const no = l.problem ?? (l.rows.length < l.total ? `This list has more than ${LIST_MOST.toLocaleString('en-US')} rows. Narrow it first, for example to a view or some dates, and download it then.` : '');
	if (no) return new Response(no, { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
	const f = listSheet(l.on, l.rows, (s) => STATUS_WORDS[s] ?? s);
	// The mark at its start tells Excel that names with accents are UTF-8.
	return fileResponse({ filename: `${name}.csv`, type: 'text/csv', body: new TextEncoder().encode(`\uFEFF${toCsv(f.header, f.rows)}`) }, `${name}.csv`);
}
