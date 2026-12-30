// A list from an earlier step as rows and columns, for the spreadsheet an email carries. Pure.
import { said } from './steps.ts';
import { at, nameOf } from './values.ts';
import { toWall } from '../kit.ts';

/** The most rows and columns one spreadsheet holds. */
export const ROWS_MOST = 5000, COLS_MOST = 40;
const plain = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const cell = (v: unknown, key: string, zone: string): string | number => {
	if (v === null || v === undefined) return '';
	if (typeof v === 'number') return /_cents$/.test(key) ? v / 100 : v;
	if (typeof v === 'boolean') return v ? 'yes' : 'no';
	if (Array.isArray(v)) return v.map((x) => cell(x, '', zone)).filter((x) => x !== '').join(', ');
	if (typeof v === 'object') return nameOf(v);
	return /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(v as string) ? toWall(new Date(v as string), zone).replace('T', ' ') : String(v);
};
/**
 * The columns and rows of a list.
 * @param list What the step gave: records, or plain words and numbers.
 * @param cols Which columns, with commas, like `name, borrower.name`. Empty: every plain field, in the order they come.
 * @param zone The time zone times are written in.
 * @returns The header in words and a row for each.
 */
export function rowsOf(list: unknown[], cols: string, zone: string): { header: string[]; rows: Array<Array<string | number>> } {
	const some = list.slice(0, ROWS_MOST), records = some.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) as Array<Record<string, unknown>>;
	if (!records.length) return { header: ['Value'], rows: some.map((x) => [cell(x, '', zone)]) };
	const named = cols.split(/[,\n]/).map((c) => c.trim()).filter(Boolean);
	const keys = (named.length ? named : [...new Set(records.slice(0, 200).flatMap((r) => Object.keys(r).filter((k) => plain(r[k]))))]).slice(0, COLS_MOST);
	return {
		header: keys.map((k) => k.split('.').map((p) => said(p.replace(/_cents$/, ''))).join(' ')),
		rows: some.map((x) => keys.map((k) => cell(at(x, k), k, zone)))
	};
}
