// One of the spreadsheets as a file, for the Spreadsheets page, the API and an email a workflow sends.
import { sheetFor, type SheetKey } from '../sheets.ts';
import { audit, type Store } from './db.ts';
import { exportSheet } from './sheets.ts';
import { csvToXlsx, XLSX_TYPE } from './xlsx.ts';

/** A spreadsheet file: its name, type and bytes. */
export interface SheetFile { filename: string; type: 'text/csv' | typeof XLSX_TYPE; body: Uint8Array }

/**
 * Everything on one sheet, and a line in the activity record that it was taken out. Who may is asked before.
 * @param k Which sheet.
 * @param as `csv`, which the import reads back, or an Excel workbook with the same columns.
 * @returns The file.
 */
export async function sheetFile(k: SheetKey, as: 'csv' | 'xlsx', staffId: number | null, s?: Store): Promise<SheetFile> {
	const csv = await exportSheet(k, s, staffId), filename = `${k.replace('_', '-')}-${new Date().toISOString().slice(0, 10)}.${as}`;
	await audit('sheet_exported', 'sheet', null, { sheet: k, rows: Math.max(0, csv.split('\r\n').length - 2) }, staffId, s);
	return as === 'csv'
		? { filename, type: 'text/csv', body: new TextEncoder().encode('\uFEFF' + csv) }
		: { filename, type: XLSX_TYPE, body: csvToXlsx(sheetFor(k).title ?? k, csv) };
}
