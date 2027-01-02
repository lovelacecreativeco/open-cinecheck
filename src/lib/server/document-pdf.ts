// The business documents a program sends: invoices, quotes, credit notes, signed records, time cards. One renderer
// so every document has the same letterhead, type and page furniture. A plugin describes the document as data
// (`DocumentSpec` in plugin-api.ts) and asks `ctx.core.document(spec)` for the PDF; it never draws.
//
// Letter paper, Overpass embedded (its Latin, Latin Extended, Cyrillic and Vietnamese subsets, picked per character,
// so "Łukasz Dvořák-Şahin", curly quotes and € print; a character no subset has, like Greek or Chinese, becomes "?"
// rather than breaking the file, and `unprintable` tells a page beforehand), a table that wraps long text, continues across pages and repeats its header,
// totals kept together, terms in the editor's small markdown, signatures with their drawings, and "Page n of N"
// on every page.
import { readFileSync } from 'node:fs';
import { termsBlocks } from '../terms-blocks.ts';
import { createRequire } from 'node:module';
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { qrPath } from './qr.ts';
import type { DocumentGroup, DocumentPart, DocumentRow, DocumentSpec, DocumentTable } from '../plugin-api.ts';

const require = createRequire(import.meta.url);
/** Overpass's subsets, in the order a character is looked for: the first that has it draws it. */
const SUBSETS = ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'vietnamese'] as const;
interface Face { regular: Uint8Array; bold: Uint8Array; chars: Set<number> }
let FACES: Face[] | null = null;
/** The font files, one for each group of letters, so a name in Cyrillic or Vietnamese prints as it is written. */
function faces(): Face[] {
	if (!FACES) {
		const dir = require.resolve('@fontsource/overpass/package.json').replace(/package\.json$/, 'files/');
		FACES = SUBSETS.map((n) => {
			const regular = readFileSync(`${dir}overpass-${n}-400-normal.woff`);
			const bold = readFileSync(`${dir}overpass-${n}-700-normal.woff`);
			return { regular, bold, chars: new Set<number>(fontkit.create(Buffer.from(regular)).characterSet) };
		});
	}
	return FACES;
}
type Shaped = { glyphs: unknown[] };
/** The font, shaping each word once. A long list says the same words on every line, and working out a line's width asks
 *  for each of its beginnings: 600 lines took 7 seconds, in which the program answered nobody else. pdf-lib uses only
 *  the glyphs of what is shaped, and no ligature goes over a space, so what is drawn is the same. */
function byWord(font: PDFFont): PDFFont {
	const inner = (font as unknown as { embedder?: { font?: { layout?: (t: string, f?: unknown) => Shaped } } }).embedder?.font;
	const shape = inner?.layout?.bind(inner);
	if (!inner || !shape) return font;
	const known = new Map<string, unknown[]>();
	const word = (t: string, f?: unknown) => {
		let g = known.get(t);
		if (!g) known.set(t, (g = shape(t, f).glyphs));
		return g;
	};
	inner.layout = (t, f) => ({ glyphs: t.split(/( )/).flatMap((w) => (w ? word(w, f) : [])) });
	return font;
}
/** Typographic look-alikes for characters no subset has (a non-breaking hyphen, a thin space). */
const LOOKALIKE: Record<string, string> = { '\u2011': '-', '\u202f': ' ', '\u2009': ' ', '\u00a0': ' ' };
const printableChar = (c: number) => faces().some((f) => f.chars.has(c));

/** The characters in these texts a PDF can't draw (each once, in order): they print as "?". A page that offers a PDF
 *  says so before it is made. Controls and line breaks don't count. */
export function unprintable(texts: string[]): string[] {
	const out: string[] = [];
	for (const t of texts)
		for (const ch of String(t ?? '')) {
			const c = ch.codePointAt(0)!;
			if (c < 32 || ch in LOOKALIKE || printableChar(c) || out.includes(ch)) continue;
			out.push(ch);
		}
	return out;
}

/** Every string a document draws, for choosing which subsets to embed. */
function strings(v: unknown, out: string[] = []): string[] {
	if (typeof v === 'string') out.push(v);
	else if (Array.isArray(v)) for (const x of v) strings(x, out);
	else if (v && typeof v === 'object' && !(v instanceof Uint8Array)) for (const x of Object.values(v)) strings(x, out);
	return out;
}

/** The most rows a document may hold: a booking past this is refused in words, never a file nobody can open. */
export const DOC_MAX_ROWS = 2000;
/** The rows of a table that count toward that: headings don't. */
export const rowsIn = (t: DocumentTable | undefined) => (t?.rows ?? []).filter((r) => !('group' in r)).length;
/** The rows of a whole document. */
export const rowsOf = (spec: DocumentSpec) => rowsIn(spec.table) + (spec.parts ?? []).reduce((n, p) => n + rowsIn(p.table), 0);

const W = 612, H = 792, M = 54; // Letter, 3/4 inch margins
const INK = rgb(0.1, 0.1, 0.11), MUTED = rgb(0.38, 0.39, 0.42), LINE = rgb(0.84, 0.85, 0.87), FILL = rgb(0.96, 0.965, 0.97), RULE = rgb(0.55, 0.56, 0.59), BAND = rgb(0.9, 0.91, 0.925);

/** What stands at the top of every document: the logo, the name and the address lines. */
export interface Letterhead { name: string; accent: string; lines: string[]; logo: { mime: string; bytes: Uint8Array } | null }

function hexRgb(hex: string): RGB {
	const n = /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#1e5bc6';
	return rgb(parseInt(n.slice(1, 3), 16) / 255, parseInt(n.slice(3, 5), 16) / 255, parseInt(n.slice(5, 7), 16) / 255);
}

/**
 * A document while it is being drawn: the fonts, the page and how far down it the text has come. It starts a new
 * page by itself.
 */
class Writer {
	pdf!: PDFDocument;
	/** One font per subset used, in SUBSETS order (index 0 is always Latin). */
	fontsR: PDFFont[] = [];
	fontsB: PDFFont[] = [];
	charsets: Array<Set<number>> = [];
	page!: PDFPage;
	y = 0;
	accent: RGB;
	tableHead: (() => void) | null = null;
	readonly spec: DocumentSpec;
	readonly head: Letterhead;
	constructor(spec: DocumentSpec, head: Letterhead) {
		this.spec = spec;
		this.head = head;
		this.accent = hexRgb(head.accent);
	}
	get font() {
		return this.fontsR[0];
	}
	get bold() {
		return this.fontsB[0];
	}
	async init() {
		this.pdf = await PDFDocument.create();
		this.pdf.registerFontkit(fontkit);
		// Latin always; another subset only when the document has a character only it draws.
		const used = new Set<number>();
		for (const t of strings([this.spec, this.head.name, this.head.lines])) for (const ch of t) used.add(ch.codePointAt(0)!);
		const all = faces();
		for (let i = 0; i < all.length; i++) {
			const need = i === 0 || [...used].some((c) => all[i].chars.has(c) && !all.slice(0, i).some((f) => f.chars.has(c)));
			if (!need) continue;
			this.fontsR.push(byWord(await this.pdf.embedFont(all[i].regular, { subset: true })));
			this.fontsB.push(byWord(await this.pdf.embedFont(all[i].bold, { subset: true })));
			this.charsets.push(all[i].chars);
		}
		this.pdf.setTitle(`${this.spec.title}${this.spec.number ? ' ' + this.spec.number : ''}`);
		this.pdf.setAuthor(this.head.name);
		this.pdf.setProducer('CineCheck');
		this.pdf.setCreationDate(new Date(0));
		this.pdf.setModificationDate(new Date(0));
	}
	/** Text the fonts can draw: typographic look-alikes kept, anything else "?", controls dropped. */
	safe(t: string): string {
		let out = '';
		for (const ch of String(t ?? '').replace(/[\t\r\n]+/g, ' ')) {
			const c = ch.codePointAt(0)!;
			if (c < 32) continue;
			out += this.charsets.some((s) => s.has(c)) ? ch : (LOOKALIKE[ch] ?? '?');
		}
		return out;
	}
	/** Safe text cut into runs, each drawn with the first embedded subset that has its characters. */
	runs(s: string): Array<{ text: string; i: number }> {
		const out: Array<{ text: string; i: number }> = [];
		for (const ch of s) {
			const c = ch.codePointAt(0)!;
			let i = this.charsets.findIndex((set) => set.has(c));
			if (i < 0) i = 0;
			const last = out[out.length - 1];
			if (last && last.i === i) last.text += ch;
			else out.push({ text: ch, i });
		}
		return out;
	}
	width(t: string, size: number, bold = false) {
		const f = bold ? this.fontsB : this.fontsR;
		return this.runs(t).reduce((n, r) => n + f[r.i].widthOfTextAtSize(r.text, size), 0);
	}
	/** Lines no wider than `max`; a word wider than a line is broken by characters. */
	wrap(text: string, size: number, max: number, bold = false): string[] {
		const words = this.safe(text).split(' ');
		const out: string[] = [];
		let cur = '';
		const push = (w: string) => {
			let rest = [...w];
			while (rest.length > 1 && this.width(rest.join(''), size, bold) > max) {
				let i = rest.length - 1;
				while (i > 1 && this.width(rest.slice(0, i).join(''), size, bold) > max) i--;
				out.push(rest.slice(0, i).join(''));
				rest = rest.slice(i);
			}
			return rest.join('');
		};
		for (const w of words) {
			const next = cur ? `${cur} ${w}` : w;
			if (this.width(next, size, bold) <= max) cur = next;
			else {
				if (cur) out.push(cur);
				cur = push(w);
			}
		}
		if (cur || !out.length) out.push(cur);
		return out;
	}
	text(t: string, x: number, y: number, size: number, opts: { bold?: boolean; color?: RGB; right?: boolean } = {}) {
		const s = this.safe(t);
		const fs = opts.bold ? this.fontsB : this.fontsR;
		let at = opts.right ? x - this.width(s, size, opts.bold) : x;
		for (const r of this.runs(s)) {
			this.page.drawText(r.text, { x: at, y, size, font: fs[r.i], color: opts.color ?? INK });
			at += fs[r.i].widthOfTextAtSize(r.text, size);
		}
	}
	newPage() {
		this.page = this.pdf.addPage([W, H]);
		// The paper itself. Left out, a viewer or a picture made of the page may show whatever is behind it: dark ink on a dark page.
		this.page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 1, 1) });
		this.y = H - M;
		if (this.pdf.getPageCount() > 1) {
			// A continuation page carries a slim running head, not the whole letterhead.
			this.text(this.head.name, M, this.y - 8, 9, { bold: true, color: MUTED });
			this.text(`${this.spec.title}${this.spec.number ? ' ' + this.spec.number : ''} (continued)`, W - M, this.y - 8, 9, { color: MUTED, right: true });
			this.page.drawLine({ start: { x: M, y: this.y - 16 }, end: { x: W - M, y: this.y - 16 }, thickness: 0.6, color: LINE });
			this.y -= 34;
			this.tableHead?.();
		}
	}
	/** Room for `h` more points above `floor` (some air over the footer), or a new page. */
	need(h: number, floor = M + 28) {
		if (this.y - h < floor) this.newPage();
	}
}

/** The logo, or null when there is none or it can't be drawn. */
async function logoImage(w: Writer): Promise<PDFImage | null> {
	const l = w.head.logo;
	if (!l) return null;
	try {
		if (l.mime === 'image/png') return await w.pdf.embedPng(l.bytes);
		if (l.mime === 'image/jpeg') return await w.pdf.embedJpg(l.bytes);
	} catch {
		return null;
	}
	return null; // webp can't go in a PDF; the name stands in
}

/**
 * The top of the first page: the logo (or the initials on a square in the main color), the name and the address
 * lines, with the document's title beside them.
 */
async function letterhead(w: Writer) {
	const top = H - M;
	let x: number;
	const img = await logoImage(w);
	if (img) {
		const h = 40, iw = Math.min(140, (img.width / img.height) * h);
		w.page.drawImage(img, { x: M, y: top - h, width: iw, height: (iw / img.width) * img.height });
		x = M + iw + 12;
	} else {
		// A square in the accent with the initials, so a program without a logo still has a mark.
		const initials = w.safe(w.head.name).split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase() || 'C';
		w.page.drawRectangle({ x: M, y: top - 40, width: 40, height: 40, color: w.accent });
		const iw = w.width(initials, 15, true);
		w.text(initials, M + 20 - iw / 2, top - 26, 15, { bold: true, color: rgb(1, 1, 1) });
		x = M + 52;
	}
	w.text(w.head.name, x, top - 15, 13, { bold: true });
	let ly = top - 29;
	// Settings → Documents' lines; when there are none, the ones the document brings (Pricing's address and tax number).
	const lines = w.head.lines.length ? w.head.lines : (w.spec.fromLines ?? []).map((l) => String(l).trim()).filter(Boolean);
	for (const l of lines.slice(0, 5)) {
		for (const part of w.wrap(l, 8.5, 250)) {
			w.text(part, x, ly, 8.5, { color: MUTED });
			ly -= 11;
		}
	}
	// The document's name and number, right.
	w.text(w.spec.title, W - M, top - 17, 22, { bold: true, right: true, color: w.accent });
	if (w.spec.number) w.text(w.spec.number, W - M, top - 33, 11, { bold: true, right: true });
	if (w.spec.stamp) {
		const t = w.safe(w.spec.stamp.text.toUpperCase());
		const tone = w.spec.stamp.tone === 'ok' ? rgb(0.09, 0.47, 0.25) : w.spec.stamp.tone === 'danger' ? rgb(0.7, 0.12, 0.12) : MUTED;
		const sw = w.width(t, 12, true) + 18;
		w.page.drawRectangle({ x: W - M - sw, y: top - 62, width: sw, height: 20, borderColor: tone, borderWidth: 1.6, color: rgb(1, 1, 1) });
		w.text(t, W - M - 9, top - 56, 12, { bold: true, color: tone, right: true });
	}
	w.y = Math.min(ly, top - (w.spec.stamp ? 70 : 52)) - 10;
	w.page.drawRectangle({ x: M, y: w.y, width: W - 2 * M, height: 2, color: w.accent });
	w.y -= 22;
}

/** Who it is for on the left, its dates and numbers on the right. */
function partiesAndFacts(w: Writer) {
	const s = w.spec;
	const colW = (W - 2 * M) / 3;
	const startY = w.y;
	let lowest = startY, under = startY;
	(s.parties ?? []).slice(0, 4).forEach((p, n) => {
		// Two beside each other; a third (what it is for) stands under them.
		const i = n % 2;
		if (n === 2) under = lowest - 6;
		let y = under;
		w.text(p.label, M + i * colW, y, 8, { bold: true, color: MUTED });
		y -= 13;
		for (const l of p.lines.slice(0, 8)) {
			for (const part of w.wrap(l, 9.5, colW - 14, l === p.lines[0])) {
				w.text(part, M + i * colW, y, 9.5, { bold: l === p.lines[0] });
				y -= 12.5;
			}
		}
		lowest = Math.min(lowest, y);
	});
	// A code to scan stands in the middle column: the lists that have one say who it is for in one party only.
	if (s.scan && (s.parties ?? []).length < 2) {
		const { path, n } = qrPath(s.scan.text), size = 58, x = M + colW + 14;
		w.page.drawSvgPath(path, { x, y: startY + 6, scale: size / n, color: INK, borderWidth: 0 });
		w.wrap(s.scan.label, 7.5, colW - size - 30).slice(0, 4).forEach((l, i) => w.text(l, x + size + 8, startY - 4 - i * 10, 7.5, { color: MUTED }));
		lowest = Math.min(lowest, startY - size + 2);
	}
	// Facts in the right column, label and value on one line each.
	let y = startY;
	const fx = M + 2 * colW, facts = (s.facts ?? []).slice(0, 10);
	// All the room its label leaves. A date with its year stays on one line: when the longest is a little too wide, they
	// are all written a little smaller, so none looks unlike the rest.
	const room = (f: { label: string }) => Math.max(colW * 0.62, colW - w.width(f.label, 8.5) - 10);
	const fits = facts.map((f) => (9.5 * room(f)) / Math.max(1, w.width(w.safe(f.value), 9.5, true))).filter((z) => z >= 8);
	const fs = Math.min(9.5, ...fits.map((z) => Math.floor(z * 10) / 10));
	for (const f of facts) {
		w.text(f.label, fx, y, 8.5, { color: MUTED });
		const v = w.wrap(f.value, fs, room(f), true);
		v.forEach((part, i) => w.text(part, W - M, y - i * 12, fs, { bold: true, right: true }));
		y -= 12 * v.length + 3;
	}
	lowest = Math.min(lowest, y);
	w.y = lowest - 14;
}

/** The lines, with the column names again on each new page, and the group they are in. */
function table(w: Writer, t: DocumentTable) {
	const sums = t.totals?.slice(0, 10) ?? [];
	// A plain sum takes 16 points; a strong one 26 (4 above its band, the 20-point band, 2 below), so the band never
	// covers the row above it.
	const sumsH = sums.length ? sums.reduce((n, r) => n + (r.strong ? 26 : 16), 0) + 12 : 0;
	const cols = t.columns.slice(0, 8);
	const total = cols.reduce((n, c) => n + (c.width ?? 1), 0);
	const avail = W - 2 * M;
	const widths = cols.map((c) => ((c.width ?? 1) / total) * avail);
	const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((a, b) => a + b, 0));
	const pad = 6, size = 9, lh = 11.5, small = 7.5, smallLh = 9.5, inset = 12;
	// The column the small lines and a kit's pieces belong to: the first with words in it.
	const main = Math.max(0, cols.findIndex((c) => !c.check && c.align !== 'right'));
	let group: DocumentGroup | null = null;
	const band = (g: DocumentGroup, again: boolean) => {
		w.page.drawRectangle({ x: M, y: w.y - 15, width: avail, height: 17, color: BAND });
		const value = again ? '' : (g.value ?? '');
		const [name] = w.wrap(`${g.group}${again ? ' (continued)' : ''}`, size, avail - 2 * pad - (value ? w.width(w.safe(value), size, true) + 16 : 0), true);
		w.text(name, M + pad, w.y - 9.5, size, { bold: true });
		if (value) w.text(value, W - M - pad, w.y - 9.5, size, { bold: true, right: true });
		w.y -= 17;
	};
	const drawHead = () => {
		w.page.drawRectangle({ x: M, y: w.y - 18, width: avail, height: 20, color: FILL });
		cols.forEach((c, i) => {
			const right = c.align === 'right';
			w.text(c.label, right ? xs[i] + widths[i] - pad : xs[i] + pad, w.y - 11.5, 8, { bold: true, color: MUTED, right });
		});
		w.y -= 22;
	};
	w.need(40);
	drawHead();
	w.tableHead = () => {
		drawHead();
		if (group) band(group, true);
	};
	// The space under each row. Less of it, when that is all it takes to keep a short paper on one page.
	let air = 8;
	const laidOut = (row: string[] | DocumentRow) => {
		const r: DocumentRow = Array.isArray(row) ? { cells: row } : row;
		const at = r.inside ? inset : 0;
		const cells = cols.map((_, i) => w.wrap(String(r.cells[i] ?? ''), size, widths[i] - 2 * pad - (i === main ? at : 0), false));
		const sub = (r.sub ?? []).filter(Boolean).flatMap((l) => w.wrap(l, small, widths[main] - 2 * pad - at));
		return { at, cells, sub, h: Math.max(Math.max(...cells.map((c) => c.length)) * lh, cells[main].length * lh + sub.length * smallLh) + air };
	};
	// What one page has room for under its two headings: a row past it (hundreds of codes) runs on, line by line.
	const page = H - 2 * M - 28 - 34 - 22 - 17;
	// What closes the paper (a few words, the signatures): when that would stand on a page of its own, the last lines and
	// the sums go over with it, so nobody signs, or pays from, a page that says nothing. Pages of terms run on by themselves.
	const words = sectionBlocks(w).reduce((h, b) => h + b.h, 0), closing = words + signsH(w.spec);
	const signs = words && closing > page * 0.45 ? 0 : closing;
	const at = (x: string[] | DocumentRow | DocumentGroup) => (!Array.isArray(x) && 'group' in x ? 17 : laidOut(x).h);
	const isGroup = (x: string[] | DocumentRow | DocumentGroup) => !Array.isArray(x) && 'group' in x;
	const high = (from: number) => t.rows.slice(from).reduce((h, x) => h + at(x), 0);
	// Words stop above the page's foot; signatures may stand on it.
	const floor = w.spec.signatures?.length ? M : M + 28, end = sumsH + 14 + (signs || closing), room = w.y - floor;
	if (high(0) + end > room) {
		air = 5;
		if (high(0) + end > room) air = 8;
	}
	// The last group goes over whole, so none is cut in two for it; a long one gives its last two lines.
	const last = t.rows.findLastIndex(isGroup);
	let over = signs ? (last > 0 && high(last) < page * 0.4 ? last : Math.max(0, t.rows.length - 2)) : -1;
	if (over > 0 && isGroup(t.rows[over - 1])) over--;
	const tail = over > 0 ? high(over) + sumsH + 14 + signs : 0;
	for (const [n, row] of t.rows.entries()) {
		if (n === over && over > 0 && tail < page && w.y - tail < floor) {
			if (!Array.isArray(row) && 'group' in row) group = null;
			w.newPage();
		}
		if (!Array.isArray(row) && 'group' in row) {
			const next = t.rows.slice(n + 1).find((x): x is string[] | DocumentRow => Array.isArray(x) || !('group' in x));
			group = null;
			w.need(17 + Math.min(next ? laidOut(next).h : 0, 80));
			band(row, false);
			group = row;
			continue;
		}
		const r = laidOut(row);
		w.need(Math.min(r.h, r.h > page ? 60 : r.h));
		cols.forEach((c, i) => {
			if (c.check) w.page.drawRectangle({ x: xs[i] + pad, y: w.y - 10.5, width: 9, height: 9, borderColor: INK, borderWidth: 0.8, color: rgb(1, 1, 1) });
			const right = c.align === 'right', x = right ? xs[i] + widths[i] - pad : xs[i] + pad + (i === main ? r.at : 0);
			r.cells[i].forEach((l, j) => w.text(l, x, w.y - 9 - j * lh, size, { right }));
		});
		if (r.h <= page) {
			r.sub.forEach((l, j) => w.text(l, xs[main] + pad + r.at, w.y - 8 - r.cells[main].length * lh - j * smallLh, small, { color: MUTED }));
			w.y -= r.h;
		} else {
			w.y -= Math.max(...r.cells.map((c) => c.length)) * lh;
			for (const l of r.sub) {
				w.need(smallLh);
				w.text(l, xs[main] + pad + r.at, w.y - 8, small, { color: MUTED });
				w.y -= smallLh;
			}
			w.y -= air;
		}
		w.page.drawLine({ start: { x: M, y: w.y + 2 }, end: { x: W - M, y: w.y + 2 }, thickness: 0.5, color: LINE });
	}
	w.tableHead = null;
	if (t.ruled) {
		// As many as the page has room for, and never fewer than three: boxes tall enough for a pen.
		const high = 23, foot = M + 4, n = Math.max(3, Math.floor((w.y - foot) / high));
		w.need(3 * high, foot);
		const top = w.y + 2, base = top - n * high;
		for (let i = 0; i <= n; i++) w.page.drawLine({ start: { x: M, y: top - i * high }, end: { x: W - M, y: top - i * high }, thickness: 0.6, color: RULE });
		for (const x of [...xs, W - M]) w.page.drawLine({ start: { x, y: top }, end: { x, y: base }, thickness: 0.6, color: RULE });
		w.y = base;
	}
	if (sums.length) {
		// They stay together, and under the table as long as the page has room at all.
		w.need(sumsH, M);
		w.y -= 6;
		const lx = W - M - 230;
		for (const r of sums) {
			if (r.strong) {
				w.y -= 4;
				w.page.drawRectangle({ x: lx - 6, y: w.y - 16, width: W - M - lx + 6, height: 20, color: FILL });
				w.page.drawRectangle({ x: lx - 6, y: w.y - 16, width: 2, height: 20, color: w.accent });
			}
			w.text(r.label, lx, w.y - 10, r.strong ? 10 : 9, { bold: r.strong, color: r.strong ? INK : MUTED });
			w.text(r.value, W - M - pad, w.y - 10, r.strong ? 11 : 9.5, { bold: true, right: true });
			w.y -= r.strong ? 22 : 16;
		}
	}
	w.y -= 14;
}

/** The most parts of one document. */
export const DOC_MAX_PARTS = 200;
/** The headed parts of a report: words, lines to write on, codes, a line over time, a table, in that order. A heading never stands alone at a page's foot. */
function parts(w: Writer) {
	for (const p of (w.spec.parts ?? []).slice(0, DOC_MAX_PARTS)) {
		w.need((p.heading ? 26 : 0) + (p.chart ? 170 : p.codes?.length ? CARD : p.table ? 62 : p.text && p.body ? 44 : 14));
		if (p.heading) { w.y -= 6; for (const l of w.wrap(p.heading, 11.5, W - 2 * M, true)) { w.text(l, M, w.y - 10, 11.5, { bold: true }); w.y -= 15; } w.y -= 4; }
		if (p.text) { for (const l of p.text.split('\n').flatMap((t) => w.wrap(t, 9, W - 2 * M))) { w.need(12); w.text(l, M, w.y - 9, 9, { color: MUTED }); w.y -= 12; } w.y -= 6; }
		if (p.body) { for (const l of p.body.split('\n').flatMap((t) => w.wrap(t, 9.5, W - 2 * M))) { w.need(13); w.text(l, M, w.y - 9.5, 9.5); w.y -= 13; } w.y -= 10; }
		if (p.lines) writeOn(w, p.lines);
		if (p.codes) codes(w, p.codes);
		if (p.chart) chart(w, p.chart);
		if (p.table) table(w, p.table);
	}
}
/** Lines to write on by hand, each after what goes there. */
function writeOn(w: Writer, labels: string[]) {
	const gap = 24, wide = (W - 2 * M - gap) / 2, all = labels.slice(0, 20);
	// The lines of a column start under each other.
	const room = [0, 1].map((c) => Math.min(wide * 0.6, Math.max(0, ...all.filter((_, i) => i % 2 === c).map((l) => w.width(w.safe(l), 9.5))) + 8));
	for (let i = 0; i < all.length; i += 2) {
		w.need(28);
		for (let c = 0; c < 2 && i + c < all.length; c++) {
			const x = M + c * (wide + gap);
			w.text(w.wrap(all[i + c], 9.5, room[c])[0], x, w.y - 18, 9.5, { color: MUTED });
			w.page.drawLine({ start: { x: x + room[c], y: w.y - 20 }, end: { x: x + wide, y: w.y - 20 }, thickness: 0.8, color: INK });
		}
		w.y -= 28;
	}
	w.y -= 12;
}
/** How tall a card with a code is. */
const CARD = 112;
/** Cards with a code to scan, its name and what it does. Each code has the white around it a scanner needs. */
function codes(w: Writer, list: NonNullable<DocumentPart['codes']>) {
	const gap = 14, wide = (W - 2 * M - gap) / 2, size = 80, inset = 16, all = list.slice(0, 60);
	for (let i = 0; i < all.length; i += 2) {
		w.need(CARD, M);
		for (let c = 0; c < 2 && i + c < all.length; c++) {
			const one = all[i + c], x = M + c * (wide + gap), top = w.y, { path, n } = qrPath(one.code), tx = x + inset + size + 14, room = wide - (tx - x) - 10;
			w.page.drawRectangle({ x, y: top - CARD, width: wide, height: CARD, borderColor: LINE, borderWidth: 0.8, color: rgb(1, 1, 1) });
			w.page.drawSvgPath(path, { x: x + inset, y: top - inset, scale: size / n, color: INK, borderWidth: 0 });
			const name = w.wrap(one.label, 12, room, true).slice(0, 2), says = w.wrap(one.says ?? '', 9, room).filter(Boolean).slice(0, 4), code = w.wrap(one.code, 7.5, room).slice(0, 2);
			// In the middle of the card, whatever there is to say.
			let y = top - (CARD - (name.length * 14 + says.length * 11.5 + 4 + code.length * 9)) / 2;
			for (const l of name) { w.text(l, tx, y - 11, 12, { bold: true }); y -= 14; }
			for (const l of says) { w.text(l, tx, y - 9, 9); y -= 11.5; }
			y -= 4;
			for (const l of code) { w.text(l, tx, y - 7, 7.5, { color: MUTED }); y -= 9; }
		}
		w.y -= CARD + gap;
	}
}
/** A chart over time: a line for these days, a dashed gray one for the days before. */
function chart(w: Writer, c: NonNullable<DocumentPart['chart']>) {
	const n = c.now.length, scale = c.scale.slice(0, 12);
	if (!n || scale.length < 2) return;
	const side = Math.max(...scale.map((s) => w.width(w.safe(s.label), 7.5))) + 8,
		left = M + side,
		right = W - M - 4,
		top = w.y - 8,
		base = top - 118,
		low = scale[0].at,
		high = scale[scale.length - 1].at;
	const x = (i: number) => (n === 1 ? (left + right) / 2 : left + ((right - left) * i) / (n - 1)), y = (v: number) => base + ((v - low) / (high - low || 1)) * (top - base);
	for (const s of scale) {
		w.page.drawLine({ start: { x: left, y: y(s.at) }, end: { x: right, y: y(s.at) }, thickness: s.at === 0 ? 0.8 : 0.4, color: LINE });
		w.text(s.label, left - 6, y(s.at) - 2.5, 7.5, { color: MUTED, right: true });
	}
	const step = Math.max(1, Math.ceil((n * (Math.max(...c.labels.map((l) => w.width(w.safe(l), 7.5))) + 10)) / (right - left)));
	c.labels.slice(0, n).forEach((l, i) => {
		if (i % step === 0) { const wide = w.width(w.safe(l), 7.5); w.text(l, Math.min(Math.max(x(i) - wide / 2, left), W - M - wide), base - 12, 7.5, { color: MUTED }); }
	});
	const line = (list: Array<number | null>, color: RGB, thickness: number, dashed: boolean) => list.slice(0, n).forEach((v, i) => {
		const next = list[i + 1];
		if (v === null || v === undefined) return;
		if (i + 1 < n && next !== null && next !== undefined) w.page.drawLine({
			start: { x: x(i), y: y(v) }, end: { x: x(i + 1), y: y(next) }, thickness, color, ...(dashed ? { dashArray: [3, 3] } : {})
		});
		else if (list[i - 1] === null || list[i - 1] === undefined) w.page.drawCircle({ x: x(i), y: y(v), size: 2, color });
	});
	if (c.was) line(c.was, MUTED, 0.9, true);
	line(c.now, w.accent, 1.8, false);
	w.y = base - 20;
	if (c.was && c.names) {
		w.page.drawLine({ start: { x: left, y: w.y - 5 }, end: { x: left + 16, y: w.y - 5 }, thickness: 1.8, color: w.accent });
		w.text(c.names.now, left + 21, w.y - 7.5, 8, { color: MUTED });
		const at = left + 21 + w.width(w.safe(c.names.now), 8) + 16;
		w.page.drawLine({ start: { x: at, y: w.y - 5 }, end: { x: at + 16, y: w.y - 5 }, thickness: 0.9, color: MUTED, dashArray: [3, 3] });
		w.text(c.names.was, at + 21, w.y - 7.5, 8, { color: MUTED });
		w.y -= 14;
	}
	w.y -= 10;
}

/** The words under the table, each with the room it takes. The terms editor's dialect (termsBlocks, shared with the sign page): "## " heading, "- " list item, blank line between paragraphs; ** and * dropped. */
function sectionBlocks(w: Writer) {
	const blocks: Array<{ kind: 'h' | 'p' | 'li'; text: string }> = [];
	for (const s of w.spec.sections ?? []) {
		if (s.heading) blocks.push({ kind: 'h', text: s.heading });
		const strip = (t: string) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1');
		for (const b of termsBlocks(String(s.text ?? ''))) blocks.push({ kind: b.kind, text: strip(b.text) });
	}
	return blocks.map((b) => {
		const indent = b.kind === 'li' ? 12 : 0, lines = b.kind === 'h' ? [b.text] : w.wrap(b.text, 9, W - 2 * M - indent);
		return { ...b, indent, lines, h: b.kind === 'h' ? 24 : lines.length * 12 + 5 };
	});
}

function sections(w: Writer) {
	const blocks = sectionBlocks(w);
	// Nobody signs a page with nothing on it: the last words, with their heading, go over with the signatures.
	const signs = signsH(w.spec), last = blocks.length - (blocks.length > 1 && blocks[blocks.length - 2].kind === 'h' ? 2 : 1);
	const tail = signs ? blocks.slice(last).reduce((h, b) => h + b.h, signs) : 0;
	for (const [n, b] of blocks.entries()) {
		if (n === last && tail && w.y - tail < M && tail < H - 2 * M - 40) w.newPage();
		if (b.kind === 'h') {
			w.need(36);
			w.y -= 6;
			w.text(b.text, M, w.y - 10, 10.5, { bold: true });
			w.y -= 18;
			continue;
		}
		b.lines.forEach((l, i) => {
			w.need(12);
			if (b.kind === 'li' && i === 0) w.text('•', M + 2, w.y - 9, 9, { color: MUTED });
			w.text(l, M + b.indent, w.y - 9, 9);
			w.y -= 12;
		});
		w.y -= 5;
	}
}

/** How tall a box to sign in is. */
const boxHeight = (sigs: NonNullable<DocumentSpec['signatures']>) => (sigs.every((x) => x.blank) ? 82 : 96);
/** The room the signatures need, with their heading. 0 without any. */
function signsH(spec: DocumentSpec): number {
	const sigs = (spec.signatures ?? []).slice(0, 6);
	return sigs.length ? 44 + Math.ceil(sigs.length / 2) * (boxHeight(sigs) + 10) - 10 : 0;
}

/** The signatures that were given, or lines to sign on. */
async function signatures(w: Writer) {
	const sigs = (w.spec.signatures ?? []).slice(0, 6);
	if (!sigs.length) return;
	const boxW = (W - 2 * M - 18) / 2, boxH = boxHeight(sigs);
	// Their own heading and every box stand on one page, close to its foot when that saves a page with nothing else on it.
	const floor = M;
	w.need(signsH(w.spec), floor);
	w.y -= 12;
	w.page.drawLine({ start: { x: M, y: w.y }, end: { x: W - M, y: w.y }, thickness: 0.6, color: LINE });
	w.text(sigs.length === 1 ? 'Signature' : 'Signatures', M, w.y - 18, 10.5, { bold: true });
	w.y -= 32;
	for (let i = 0; i < sigs.length; i += 2) {
		w.need(boxH, floor);
		for (let j = 0; j < 2 && i + j < sigs.length; j++) {
			const s = sigs[i + j];
			const x = M + j * (boxW + 18), top = w.y;
			w.text(s.label, x, top - 9, 8, { bold: true, color: MUTED });
			if (s.blank) {
				// Signed by hand: room to sign, then a line for the name in print and the date.
				for (const [y, under] of [[top - 40, 'Signature'], [top - 70, 'Name in print, and the date']] as const) {
					w.page.drawLine({ start: { x, y }, end: { x: x + boxW, y }, thickness: 0.8, color: INK });
					w.text(under, x, y - 9, 7.5, { color: MUTED });
				}
				continue;
			}
			const lineY = top - 66;
			if (s.png) {
				try {
					const img = await w.pdf.embedPng(s.png);
					const h = 40, iw = Math.min(boxW - 10, (img.width / img.height) * h);
					w.page.drawImage(img, { x: x + 4, y: lineY + 2, width: iw, height: (iw / img.width) * img.height });
				} catch {
					/* a drawing that won't embed is left out; the typed name stands */
				}
			} else if (s.name) {
				w.text(s.name, x + 4, lineY + 8, 15, { color: rgb(0.15, 0.2, 0.45) });
			}
			w.page.drawLine({ start: { x, y: lineY }, end: { x: x + boxW, y: lineY }, thickness: 0.8, color: INK });
			if (s.name) w.text(s.name, x, lineY - 12, 9, { bold: true });
			if (s.at) w.text(s.at, x + boxW, lineY - 12, 8.5, { color: MUTED, right: true });
			if (s.note) w.wrap(s.note, 8, boxW).slice(0, 2).forEach((l, k) => w.text(l, x, lineY - 24 - k * 10, 8, { color: MUTED }));
		}
		w.y -= boxH + 10;
	}
}

/**
 * Several documents as one file, one after another, each with its own page numbers.
 * @param files The PDFs, in order.
 * @returns The one file.
 */
export async function joinPdfs(files: Uint8Array[]): Promise<Uint8Array> {
	const all = await PDFDocument.create();
	for (const f of files) {
		const one = await PDFDocument.load(f);
		for (const p of await all.copyPages(one, one.getPageIndices())) all.addPage(p);
	}
	return all.save({ useObjectStreams: true });
}

/** What every page has at its foot. Drawn last, when the number of pages is known. */
function furniture(w: Writer) {
	const pages = w.pdf.getPages();
	const n = pages.length;
	pages.forEach((p, i) => {
		w.page = p;
		p.drawLine({ start: { x: M, y: M - 6 }, end: { x: W - M, y: M - 6 }, thickness: 0.5, color: LINE });
		const left = w.spec.footer ?? `${w.head.name} • ${w.spec.title}${w.spec.number ? (w.spec.number.includes('#') ? ', ' : ' ') + w.spec.number : ''}`;
		w.text(w.wrap(left, 7.5, W - 2 * M - 80)[0] ?? '', M, M - 18, 7.5, { color: MUTED });
		w.text(`Page ${i + 1} of ${n}`, W - M, M - 18, 7.5, { color: MUTED, right: true });
	});
}

/**
 * The PDF for a document. Throws in words when it holds more than `DOC_MAX_ROWS` rows.
 * @param spec What the document says.
 * @param head The program's name, logo, color and lines at the top.
 * @returns The file.
 * @throws An Error in words when it holds too many lines.
 */
export async function renderDocument(spec: DocumentSpec, head: Letterhead): Promise<Uint8Array> {
	if (rowsOf(spec) > DOC_MAX_ROWS) throw new Error(`This has more than ${DOC_MAX_ROWS} lines, which is more than one document can hold.`);
	const w = new Writer(spec, head);
	await w.init();
	w.newPage();
	await letterhead(w);
	partiesAndFacts(w);
	if (spec.intro) {
		for (const l of w.wrap(spec.intro, 9.5, W - 2 * M)) {
			w.need(13);
			w.text(l, M, w.y - 10, 9.5);
			w.y -= 13;
		}
		w.y -= 8;
	}
	if (spec.table) table(w, spec.table);
	parts(w);
	sections(w);
	await signatures(w);
	furniture(w);
	return w.pdf.save({ useObjectStreams: false });
}
