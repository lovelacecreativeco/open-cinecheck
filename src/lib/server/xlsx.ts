// An Excel workbook of one sheet, written here so no package is needed: a few XML parts in a ZIP. Text stays text, so
// nothing in a cell runs as a formula and a label code keeps its leading zeros.
import { crc32, deflateRawSync } from 'node:zlib';
import { parseCsv } from '../csv.ts';
import { uncell } from '../sheets.ts';

/** What a cell can hold. */
export type SheetCell = string | number | null | undefined;
/** The type a browser and a mail program know a workbook by. */
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'http://schemas.openxmlformats.org';
/** The most characters Excel takes in one cell. */
const CELL_MAX = 32_767;
// What XML can't hold at all goes: control characters, and halves of a character.
const safe = (s: string) =>
	s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').toWellFormed().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** 0 is A, 26 is AA. */
const letters = (n: number): string => (n < 26 ? '' : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));

function zip(files: Array<[name: string, text: string]>): Uint8Array {
	const parts: Buffer[] = [], list: Buffer[] = [];
	let at = 0;
	for (const [name, text] of files) {
		const raw = Buffer.from(text, 'utf8'), body = deflateRawSync(raw), n = Buffer.from(name), about = Buffer.alloc(26);
		// The same day in every file: the same rows give the same bytes.
		about.writeUInt16LE(20, 0); about.writeUInt16LE(0x0800, 2); about.writeUInt16LE(8, 4); about.writeUInt16LE(0, 6); about.writeUInt16LE(0x5a21, 8);
		about.writeUInt32LE(crc32(raw), 10); about.writeUInt32LE(body.length, 14); about.writeUInt32LE(raw.length, 18); about.writeUInt16LE(n.length, 22);
		const front = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), about, n, body]), end = Buffer.alloc(14);
		end.writeUInt32LE(at, 10);
		list.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), about, end, n]));
		parts.push(front); at += front.length;
	}
	const dir = Buffer.concat(list), tail = Buffer.alloc(22);
	tail.write('PK\x05\x06', 0, 'latin1'); tail.writeUInt16LE(files.length, 8); tail.writeUInt16LE(files.length, 10); tail.writeUInt32LE(dir.length, 12); tail.writeUInt32LE(at, 16);
	return new Uint8Array(Buffer.concat([...parts, dir, tail]));
}

/**
 * A workbook with one sheet: the header is bold and stays in sight, and can be filtered.
 * @param name What the sheet is called; what Excel refuses in a name is taken out.
 * @param header The columns' names.
 * @param rows The rows. A number is a number, anything else is text.
 * @returns The file's bytes.
 */
export function xlsx(name: string, header: string[], rows: SheetCell[][]): Uint8Array {
	const wide = header.map((h, i) => Math.min(60, Math.max(8, h.length + 2, ...rows.slice(0, 500).map((r) => String(r[i] ?? '').length + 1))));
	const cell = (v: SheetCell, r: number, c: number, bold = false) => {
		if (v === null || v === undefined || v === '') return '';
		const at = `r="${letters(c)}${r}"${bold ? ' s="1"' : ''}`;
		return typeof v === 'number' && Number.isFinite(v) ? `<c ${at}><v>${v}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${safe(String(v).slice(0, CELL_MAX))}</t></is></c>`;
	};
	const line = (r: SheetCell[], n: number, bold = false) => `<row r="${n}">${r.map((v, c) => cell(v, n, c, bold)).join('')}</row>`;
	const title = safe(name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || 'Sheet1');
	const all = `A1:${letters(Math.max(0, header.length - 1))}${rows.length + 1}`;
	return zip([
		[
			'[Content_Types].xml',
			`${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`
		],
		[
			'_rels/.rels',
			`${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
		],
		[
			'xl/workbook.xml',
			`${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets><sheet name="${title}" sheetId="1" r:id="rId1"/></sheets></workbook>`
		],
		[
			'xl/_rels/workbook.xml.rels',
			`${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
		],
		[
			'xl/styles.xml',
			`${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`
		],
		[
			'xl/worksheets/sheet1.xml',
			`${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${header.length ? `<cols>${wide.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${line(header, 1, true)}${rows.map((r, i) => line(r, i + 2)).join('')}</sheetData>${header.length ? `<autoFilter ref="${all}"/>` : ''}</worksheet>`
		]
	]);
}

/** Columns that hold a figure to add up; the rest stay text (a label code or a phone number isn't one). */
const FIGURES = /(^|_)(qty|on_hand|in_repair|days|price|rate|value|cost|amount|total|count)$/;
/**
 * A CSV file's text as a workbook.
 * @param name What the sheet is called.
 * @param csv The file's text, as `exportSheet` writes it. The quote that keeps a formula from running is taken off: here it is text.
 * @returns The file's bytes.
 */
export function csvToXlsx(name: string, csv: string): Uint8Array {
	const [header = [], ...rows] = parseCsv(csv), figure = header.map((h) => FIGURES.test(h));
	return xlsx(name, header, rows.map((r) => r.map((v, i) => (figure[i] && /^-?\d{1,15}(\.\d+)?$/.test(v) ? Number(v) : uncell(v)))));
}
