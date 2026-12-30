// Gear spreadsheet import, the pure half: read a CSV and work out what it would create. Nothing is written here.
import { sheetLimits } from './sheet-limits.ts';

/**
 * The separator of the first line that has one, outside quotes: a tab (rows pasted from Excel or Sheets), a
 * semicolon (CSV saved where the decimal mark is a comma) or a comma.
 * @param text The whole file, or what was pasted.
 * @returns A comma when no line has any of them.
 */
export function detectDelimiter(text: string): ',' | ';' | '\t' {
	const s = text.replace(/^\uFEFF/, '');
	const counts = { ',': 0, ';': 0, '\t': 0 } as Record<string, number>;
	let quoted = false;
	let blank = true; // nothing in the cell yet: only there does a quote mark open a quoted cell
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quoted) {
			if (c === '"' && s[i + 1] === '"') i++;
			else if (c === '"') quoted = false;
			continue;
		}
		if (c === '"' && blank) quoted = true;
		else if (c === '\n' || c === '\r') {
			if (counts['\t'] + counts[';'] + counts[','] > 0) break;
		} else if (c in counts) counts[c]++;
		blank = !quoted && (c in counts || c === '\n' || c === '\r' || (blank && c === ' '));
	}
	if (counts['\t'] > 0 && counts['\t'] >= counts[',']) return '\t';
	if (counts[';'] > counts[',']) return ';';
	return ',';
}

/**
 * Rows of cells. `unclosed` is the line a quote opened on and never closed (the rest of the file ran into it).
 * `numbers[i]` is the spreadsheet row number of `rows[i]`: empty rows are left out of `rows` but still counted, so a
 * blank row in the middle doesn't shift the numbers a problem is reported on.
 * @param text The whole file, or what was pasted.
 * @param delimiter Left out, it is worked out from the first line that has one.
 * @returns The rows, the line of an open quote (null when every one was closed), and the row numbers.
 */
export function parseCsvFull(text: string, delimiter = detectDelimiter(text)): { rows: string[][]; unclosed: number | null; numbers: number[] } {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let quoted = false;
	let line = 1;
	let openedOn = 0;
	const s = text.replace(/^\uFEFF/, '');
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '\n') line++;
		if (quoted) {
			if (c === '"') {
				if (s[i + 1] === '"') {
					cell += '"';
					i++;
				} else quoted = false;
			} else cell += c;
		} else if (c === '"' && !cell.trim()) {
			// Only a cell's first mark opens quotes: the one in “Monitor 7"” is inches.
			quoted = true;
			cell = '';
			openedOn = line;
		} else if (c === delimiter) {
			row.push(cell);
			cell = '';
		} else if (c === '\n' || c === '\r') {
			if (c === '\r' && s[i + 1] === '\n') {
				i++;
				line++;
			}
			row.push(cell);
			rows.push(row);
			row = [];
			cell = '';
		} else cell += c;
	}
	if (cell !== '' || row.length) {
		row.push(cell);
		rows.push(row);
	}
	const numbers: number[] = [];
	const kept = rows.filter((r, i) => r.some((c) => c.trim() !== '') && numbers.push(i + 1) > 0);
	return { rows: kept, unclosed: quoted ? openedOn : null, numbers };
}

/** The cells of a CSV text. For the lines they stood on, and a quote that never closes, use `parseCsvFull`. */
export function parseCsv(text: string): string[][] {
	return parseCsvFull(text).rows;
}

/** The headings of the simple gear list, in the order the sample has them. */
export const COLUMNS = ['name', 'category', 'serial', 'quantity', 'kit'] as const;
const ALIASES: Record<string, (typeof COLUMNS)[number]> = {
	name: 'name', item: 'name', model: 'name', 'item name': 'name', title: 'name', equipment: 'name', 'equipment name': 'name',
	description: 'name', 'item description': 'name', gear: 'name', product: 'name', asset: 'name', 'asset name': 'name',
	category: 'category', type: 'category', 'item type': 'category', 'equipment type': 'category', group: 'category',
	serial: 'serial', 'serial number': 'serial', 'serial no': 'serial', 'serial #': 'serial', 'serial no.': 'serial', sn: 'serial', 's/n': 'serial',
	'asset tag': 'serial', 'tag': 'serial', 'asset number': 'serial', 'inventory number': 'serial',
	quantity: 'quantity', qty: 'quantity', count: 'quantity', how_many: 'quantity', 'how many': 'quantity', amount: 'quantity', number: 'quantity', units: 'quantity',
	kit: 'kit', 'kit name': 'kit', case: 'kit', bag: 'kit'
};
const headerKey = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[:*]$/, '');

/** One line of the simple gear list, read and checked. */
export interface GearRow {
	line: number; // spreadsheet row number, header is 1
	name: string;
	category: string;
	serial: string;
	quantity: number;
	kit: string;
}

/** Why a line was left out, with its number so it can be found in the spreadsheet. */
export interface RowProblem {
	line: number;
	message: string;
}

/** The most lines one gear list may have. Bigger lists go through Spreadsheets (sheets.ts). */
export const MAX_ROWS = 2000;
/** The most items one line may make: a typing slip shouldn't make thousands of labels. */
export const MAX_QTY = 200;

/**
 * Reads a simple gear list. A line that can't be read is left out and said; the others still count.
 * @param text The whole file, or what was pasted.
 * @returns The good rows, a problem for each line left out, and which headings were read or not known.
 */
export function readGearCsv(text: string): { rows: GearRow[]; problems: RowProblem[]; columns?: { read: string[]; ignored: string[] } } {
	if (text.startsWith('PK') || text.startsWith('\uFFFD') || /\u0000/.test(text.slice(0, 200)))
		return { rows: [], problems: [{ line: 1, message: 'This file isn’t saved as CSV (UTF-8). In Excel choose File → Save As → CSV; in Google Sheets File → Download → CSV. Then choose that file.' }] };
	const { rows: grid, unclosed, numbers } = parseCsvFull(text);
	// The row holding a quote that never closes swallowed the rest of the file: it is skipped, not imported.
	if (unclosed !== null && grid.length > 1) grid.pop();
	const problems: RowProblem[] = [];
	if (grid.length === 0) return { rows: [], problems: [{ line: 1, message: 'The file is empty.' }] };
	if (unclosed !== null)
		problems.push({ line: unclosed, message: 'A quote mark (") opened here is never closed, so everything after it was read as one cell. Check this row in the spreadsheet.' });
	// The first column for each field is read; a second column that means the same thing is left out, and said so.
	const header = grid[0].map((h) => ALIASES[headerKey(h)] ?? null).map((f, i, all) => (f && all.indexOf(f) === i ? f : null));
	if (!header.includes('name')) {
		const seen = grid[0].map((h) => h.trim()).filter(Boolean).slice(0, 6).join(', ');
		return {
			rows: [],
			problems: [
				...problems,
				{ line: 1, message: `The first row must name the columns, and one must be the gear's name (called name, item, equipment or description). This file's first row reads: ${seen || '(empty)'}.` }
			]
		};
	}
	// Which columns were read as what, and which were left out, said in the preview.
	const columns = {
		read: grid[0].flatMap((h, i) => (header[i] ? [`${h.trim()} as ${header[i]}`] : [])),
		ignored: grid[0].flatMap((h, i) => (!header[i] && h.trim() ? [h.trim()] : []))
	};
	const most = Math.min(MAX_ROWS, sheetLimits.rows);
	if (grid.length - 1 > most) return { rows: [], problems: [{ line: 1, message: `The file has more than ${most} rows. Split it into smaller files.` }] };
	const rows: GearRow[] = [];
	const seenSerials = new Map<string, number>();
	for (let r = 1; r < grid.length; r++) {
		const cells: Record<string, string> = {};
		header.forEach((h, i) => {
			if (h) cells[h] = (grid[r][i] ?? '').trim();
		});
		const line = numbers[r];
		const name = (cells.name ?? '').slice(0, 120);
		if (!name) {
			problems.push({ line, message: 'No name.' });
			continue;
		}
		const qtyText = cells.quantity ?? '';
		const quantity = qtyText === '' ? 1 : Number(qtyText);
		if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) {
			problems.push({ line, message: `${name}: the quantity “${qtyText}” must be a whole number from 1 to ${MAX_QTY}.` });
			continue;
		}
		const serial = (cells.serial ?? '').slice(0, 80);
		if (serial && quantity > 1) {
			problems.push({ line, message: `${name}: a serial number belongs to one item, but this row asks for ${quantity}. Give each item its own row with its serial, or leave the serial empty.` });
			continue;
		}
		if (serial) {
			const k = `${name.toLowerCase()}\u0000${serial.toLowerCase()}`;
			if (seenSerials.has(k)) {
				problems.push({ line, message: `${name} with serial ${serial} is already on row ${seenSerials.get(k)} of this file.` });
				continue;
			}
			seenSerials.set(k, line);
		}
		rows.push({ line, name, category: (cells.category ?? '').slice(0, 60), serial, quantity, kit: (cells.kit ?? '').slice(0, 80) });
	}
	const pieces = rows.reduce((n, r) => n + r.quantity, 0);
	if (pieces > sheetLimits.labeled) return { rows: [], problems: [{ line: 1, message: `The file adds ${pieces.toLocaleString('en-US')} items, and one file adds at most ${sheetLimits.labeled.toLocaleString('en-US')}. Split it into smaller files.` }] };
	return { rows, problems, columns };
}

/** "Camera kit 2" and "Camera kit B" are kits of the kit model "Camera kit". */
export function kitModelName(kit: string): string {
	const m = /^(.*\S)\s+(#?\d{1,3}|[A-Z])$/.exec(kit.trim());
	return m ? m[1] : kit.trim();
}

/** What an import would make, for the page that asks before it does. */
export interface ImportPlan {
	categories: string[]; // new ones
	models: Array<{ name: string; category: string; items: number; isNew: boolean }>;
	kits: Array<{ name: string; kitModel: string; items: number; isNew: boolean }>;
	items: number;
}

const key = (s: string) => s.trim().toLowerCase();

/**
 * Counts what these rows would add, without writing. Names are compared without case, as the write does.
 * @param rows The good rows of `readGearCsv`.
 * @param existing The names there are already, so the page can say which are new.
 * @returns The categories, models and kits that are new, and how many items.
 */
export function planImport(rows: GearRow[], existing: { categories: string[]; models: string[]; kits: string[] }): ImportPlan {
	const cats = new Set(existing.categories.map(key));
	const mods = new Set(existing.models.map(key));
	const kitsHad = new Set(existing.kits.map(key));
	const newCats = new Map<string, string>();
	const models = new Map<string, { name: string; category: string; items: number; isNew: boolean }>();
	const kits = new Map<string, { name: string; kitModel: string; items: number; isNew: boolean }>();
	let items = 0;
	for (const r of rows) {
		if (r.category && !cats.has(key(r.category)) && !newCats.has(key(r.category))) newCats.set(key(r.category), r.category);
		const m = models.get(key(r.name)) ?? { name: r.name, category: r.category, items: 0, isNew: !mods.has(key(r.name)) };
		m.items += r.quantity;
		models.set(key(r.name), m);
		if (r.kit) {
			const k = kits.get(key(r.kit)) ?? { name: r.kit, kitModel: kitModelName(r.kit), items: 0, isNew: !kitsHad.has(key(r.kit)) };
			k.items += r.quantity;
			kits.set(key(r.kit), k);
		}
		items += r.quantity;
	}
	return { categories: [...newCats.values()], models: [...models.values()], kits: [...kits.values()], items };
}
