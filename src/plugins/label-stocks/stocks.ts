// A label stock as it is kept, as a form sends it and as the core checks it.
import type { FieldBlock } from '../../lib/plugin-api.ts';
import { LABEL_LINES, type LabelLine, type LabelStock } from '../../lib/label-grid.ts';

/** The table of them. */
export const T = 'p_label_stocks_stocks';
/** One of them as it is kept. The roll's own columns are empty for a sheet, and for a roll from before they were there. */
export interface Row {
	id: number; name: string; kind: string; page_w: number; page_h: number; n_rows: number; n_cols: number; label_w: number; label_h: number;
	top_in: number; left_in: number; gap_x: number; gap_y: number; qr: number; lines: string;
	roll_w?: number | null; right_in?: number | null; bottom_in?: number | null; feed?: string | null; dpi?: number | null;
}
const has = (v: unknown) => v !== null && v !== undefined;

/** A stored row as the stock the core checks (the key is the row's id). */
export function rowToStock(r: Row): Record<string, unknown> {
	return {
		key: String(r.id), name: r.name, kind: r.kind, pageW: Number(r.page_w), pageH: Number(r.page_h), rows: Number(r.n_rows), cols: Number(r.n_cols),
		labelW: Number(r.label_w), labelH: Number(r.label_h), top: Number(r.top_in), left: Number(r.left_in), gapX: Number(r.gap_x), gapY: Number(r.gap_y), qr: Number(r.qr),
		lines: String(r.lines ?? '').split(',').filter(Boolean), ...(has(r.dpi) ? { dpi: Number(r.dpi) } : {}),
		...(has(r.roll_w) ? { rollW: Number(r.roll_w), right: Number(r.right_in ?? 0), bottom: Number(r.bottom_in ?? 0), feed: r.feed ?? 'gap' } : {})
	};
}

/** What a form posted, as a stock to check. */
export function formToStock(f: FormData, key = 'new'): Record<string, unknown> {
	const g = (k: string) => String(f.get(k) ?? '').trim(), kind = g('kind');
	return {
		key, name: g('name'), kind, pageW: g('pageW'), pageH: g('pageH'), rows: g('rows'), cols: g('cols') || (kind === 'roll' ? '1' : ''), labelW: g('labelW'), labelH: g('labelH'),
		top: g('top'), left: g('left'), gapX: g('gapX') || '0', gapY: g('gapY') || '0', dpi: g('dpi'), ...(kind === 'roll' ? { rollW: g('rollW'), right: g('right'), bottom: g('bottom'), feed: g('feed') } : {}),
		qr: g('qr'), lines: LABEL_LINES.filter((l) => f.get(`line_${l}`) === 'yes')
	};
}

/** The columns `valuesOf` fills, in its order. */
export const COLUMNS = ['name', 'kind', 'page_w', 'page_h', 'n_rows', 'n_cols', 'label_w', 'label_h', 'top_in', 'left_in', 'gap_x', 'gap_y', 'qr', 'lines', 'roll_w', 'right_in', 'bottom_in', 'feed', 'dpi'];
/** A checked stock as it is kept. */
export const valuesOf = (s: LabelStock) =>
	[s.name, s.kind, s.pageW, s.pageH, s.rows, s.cols, s.labelW, s.labelH, s.top, s.left, s.gapX, s.gapY, s.qr, s.lines.join(','), s.rollW ?? null, s.right ?? null, s.bottom ?? null, s.feed ?? null, s.dpi ?? null];

/** What to set the printer to, so nothing is stretched. */
export const printerWords = (s: LabelStock) => (s.kind === 'roll' ? `In the printer’s settings, make the label ${s.pageW} in wide and ${s.pageH} in high, and print at 100%.` : 'Print at 100%, not “fit to page”.');

/** Like Avery 5163 (2 × 4 in, ten to a Letter sheet): a starting point for a new sheet. */
export const SHEET = { name: '', kind: 'sheet', pageW: 8.5, pageH: 11, rows: 5, cols: 2, labelW: 4, labelH: 2, top: 0.5, left: 0.156, gapX: 0.188, gapY: 0, qr: '', lines: ['code', 'name', 'serial'] };
/** 2 × 1 in labels on their usual backing, for a common label printer: a starting point for a new roll. */
export const ROLL = { name: '', kind: 'roll', rollW: 2.25, labelW: 2, labelH: 1, cols: 1, gapX: 0, left: 0.125, right: '', top: 0, bottom: 0.125, feed: 'gap', dpi: 203, qr: '', lines: ['code', 'name', 'serial'] };

const LINE_WORDS: Record<LabelLine, string> = { code: 'The code, large', name: 'The name (and the kit it’s in)', serial: 'The serial number' };
const DPI = [203, 300, 600], sold: Record<number, string> = { 203: '203 dpi, the most common', 300: '300 dpi', 600: '600 dpi' };
type Values = Record<string, unknown>;
const text = (v: Values, k: string) => (v[k] === undefined || v[k] === null ? '' : String(v[k]));
/** A box for inches. */
const inch = (v: Values, name: string, label: string, group: string, min: number, max: number, hint = '', required = false): FieldBlock =>
	({ name, label: `${label} (inches)`, type: 'number', value: text(v, name), min, max, group, ...(required ? { required } : { optionalText: false as const }), ...(hint ? { hint } : {}) });
const printed = (v: Values): FieldBlock[] => {
	const group = 'What prints on labels without a design', lines = Array.isArray(v.lines) ? (v.lines as string[]) : [];
	return [
		{ ...inch(v, 'qr', 'QR code size', group, 0.25, 12, 'Empty: as large as fits.') },
		...LABEL_LINES.map((l): FieldBlock => ({ name: `line_${l}`, label: LINE_WORDS[l], type: 'checkbox', value: lines.includes(l) || v[`line_${l}`] === 'yes', group }))
	];
};
const dots = (v: Values, group: string, unknown: boolean): FieldBlock => {
	const at = Number(v.dpi) || 0, options = [...DPI, ...(at && !DPI.includes(at) ? [at] : [])].sort((a, b) => a - b).map((d) => ({ value: d, label: sold[d] ?? `${d} dpi` }));
	return { name: 'dpi', label: 'Printer’s dots per inch', type: 'select', value: at || '', options: unknown || !at ? [{ value: '', label: 'I don’t know' }, ...options] : options, group, hint: 'On the printer’s label or in its manual. Codes and stripes are then drawn in whole dots, so they come out sharp.', optionalText: false };
};
const kindBox = (kind: string): FieldBlock => ({ name: 'kind', label: 'Kind', type: 'hidden', value: kind });

/** The boxes of a sheet's form. */
export function sheetFields(v: Values): FieldBlock[] {
	const label = 'The label', page = 'The sheet';
	return [
		kindBox('sheet'), { name: 'name', label: 'Name', type: 'text', required: true, value: text(v, 'name'), hint: 'What staff choose on the Labels page, like “Avery 5163”.', group: label },
		inch(v, 'labelW', 'Label width', label, 0.5, 12, '', true), inch(v, 'labelH', 'Label height', label, 0.3, 12, '', true),
		inch(v, 'pageW', 'Page width', page, 1, 24, 'US Letter is 8.5 × 11.'), inch(v, 'pageH', 'Page height', page, 1, 24),
		{ name: 'cols', label: 'Labels across (columns)', type: 'number', value: text(v, 'cols'), min: 1, max: 20, optionalText: false, group: page },
		{ name: 'rows', label: 'Labels down (rows)', type: 'number', value: text(v, 'rows'), min: 1, max: 50, optionalText: false, group: page },
		inch(v, 'top', 'Top margin', page, 0, 6, 'From the page’s top edge to the first row.'), inch(v, 'left', 'Left margin', page, 0, 6, 'From the page’s left edge to the first column.'),
		inch(v, 'gapX', 'Gap between columns', page, 0, 3), inch(v, 'gapY', 'Gap between rows', page, 0, 3), ...printed(v)
	];
}

/** The boxes of a roll's form. */
export function rollFields(v: Values): FieldBlock[] {
	const label = 'The label', roll = 'The roll', printer = 'The printer';
	return [
		kindBox('roll'), { name: 'name', label: 'Name', type: 'text', required: true, value: text(v, 'name'), hint: 'What staff choose on the Labels page, like “Zebra 2 × 1, two across”.', group: label },
		inch(v, 'labelW', 'Label width', label, 0.5, 12, '', true), inch(v, 'labelH', 'Label height', label, 0.3, 12, 'The way it comes out of the printer.', true),
		inch(v, 'rollW', 'Roll width', roll, 0.5, 24, 'The whole strip, backing paper included. Empty: worked out from the rest.'),
		{ name: 'cols', label: 'Labels side by side', type: 'number', value: text(v, 'cols'), min: 1, max: 20, hint: '2 for 2-up, 3 for 3-up.', optionalText: false, group: roll },
		inch(v, 'gapX', 'Gap between labels side by side', roll, 0, 3),
		inch(v, 'left', 'Left margin', roll, 0, 6, 'From the roll’s edge to the first label.'), inch(v, 'right', 'Right margin', roll, 0, 24, 'Empty: what is left over.'),
		inch(v, 'top', 'Space above a label', roll, 0, 6), inch(v, 'bottom', 'Space below a label', roll, 0, 6, 'Above and below together are the space from one label to the next.'),
		dots(v, printer, false),
		{
			name: 'feed', label: 'How it finds the next label', type: 'select', value: text(v, 'feed') || 'gap', group: printer, optionalText: false,
			options: [{ value: 'gap', label: 'By itself, at the gap or black mark' }, { value: 'length', label: 'It counts the length (continuous roll)' }],
			hint: 'Most label printers find the gap: the space above and below is then left to the printer. When it counts, that space is printed as white.'
		},
		...printed(v)
	];
}
