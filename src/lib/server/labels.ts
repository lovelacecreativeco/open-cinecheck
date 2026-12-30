// Printable QR labels. The QR holds the item's or kit's code (what a scanner types into the scan box).
import { escapeHtml as esc } from '../text.ts';
import type { LabelKind } from '../label-kinds.ts';
import { MIN_TEXT_PT, type ItemField } from '../label-template.ts';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import QRCode from 'qrcode';
import { nearestDot, qrInDots } from '../label-dots.ts';
import { checkStock, gridSlots, labelLayout, perPage, type LabelStock } from '../label-grid.ts';
import { breathe } from './breathe.ts';

/** What one label needs to be printed. */
export interface Label {
	code: string;
	name: string;
	/** What it is stuck on, which decides the design it prints with. */
	kind?: LabelKind;
	/** The item's, the kit's or the counted model's id. A blank label has none. */
	id?: number;
	serial?: string;
	/** What else a design prints on it, by the field's key (label-pieces.ts). */
	more?: Record<string, string>;
	/** The kit an item lives in, printed under its name so it's clear the kit's label is the one to scan. */
	kit?: string | null;
}

/** The built-in formats. */
export type LabelFormat = 'sheet30' | 'roll2x1';
/** Their names on the page. */
export const FORMATS: Record<LabelFormat, string> = {
	sheet30: 'US Letter sheet of 30 (2.625 × 1 in, like Avery 5160)',
	roll2x1: 'Roll of 2 × 1 in labels'
};

const IN = 72;

/** Latin-1 only: the standard PDF fonts can't draw anything else. */
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7e\xa0-\xff•]/g, '?');

/** The two faces of the built-in layout. */
export interface Faces { font: PDFFont; bold: PDFFont }
/** Puts the two faces into a PDF. */
export const facesOf = async (pdf: PDFDocument): Promise<Faces> => ({ font: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) });
let measuring: Promise<Faces> | null = null;
/** The same two faces for measuring only: they are in no file. */
export const builtInFaces = (): Promise<Faces> => (measuring ??= PDFDocument.create().then(facesOf));

/** One line of the built-in layout: `x` and its baseline `y` are in points from the label's top left. */
interface Line { text: string; x: number; y: number; size: number; strong: boolean; gray: number; /** What it says, and what is lost of that: its end, or letters the font doesn't have. */ field: ItemField; lost?: 'end' | 'letters' }
/** The built-in layout of one label, in points from its top left: the PDF, the picture on the page and the check draw and read this. */
export interface BuiltIn { qr: { x: number; y: number; w: number; h: number }; lines: Line[] }

/** A line cut to the room it has, and what is lost by it. */
function line(face: PDFFont, l: Omit<Line, 'text' | 'lost'>, raw: string, max: number, shrink = false): Line {
	const whole = safe(raw), strange = whole.replace(/\?/g, '') !== raw.replace(/\?/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
	let text = whole;
	if (shrink) l = { ...l, size: Math.max(MIN_TEXT_PT, Math.min(l.size, Math.floor(((l.size * max) / Math.max(1, face.widthOfTextAtSize(whole, l.size))) * 100) / 100)) };
	if (face.widthOfTextAtSize(whole, l.size) > max) {
		while (text.length > 1 && face.widthOfTextAtSize(text + '…', l.size) > max) text = text.slice(0, -1);
		text += '…';
	}
	return { ...l, text, ...(text !== whole ? { lost: 'end' as const } : strange ? { lost: 'letters' as const } : {}) };
}
/** A code is never cut: it is made smaller until it fits, down to what can still be read. */
const codeSize = (code: string, bold: PDFFont, size: number, max: number) => Math.max(MIN_TEXT_PT, Math.min(size, Math.floor(((size * max) / Math.max(1, bold.widthOfTextAtSize(safe(code), size))) * 100) / 100));

/**
 * Where everything goes on a label that has no design of its own.
 * @param l The label.
 * @param on One of the two built-in formats, or a plugin's stock.
 * @param program The program's name. A plugin's stock has no place for it.
 * @param shrink Make a line smaller before cutting it.
 * @returns The QR code and the lines, each with what had to be cut off.
 */
export function builtInLayout(l: Label, on: LabelFormat | LabelStock, program: string, { font, bold }: Faces, shrink = false): BuiltIn {
	if (typeof on === 'object') return stockLayout(l, on, { font, bold }, shrink);
	const w = (on === 'roll2x1' ? 2 : 2.625) * IN, h = 1 * IN, pad = 0.08 * IN, q = h - 2 * pad, x = pad * 2 + q, tw = w - x - pad;
	const big = codeSize(l.code, bold, 15, tw), lines = [line(bold, { x, y: pad + 15, size: big, strong: true, gray: 0, field: 'code' }, l.code, tw, shrink)];
	lines.push(line(font, { x, y: pad + 28, size: 8.5, strong: false, gray: 0, field: 'name' }, l.name, tw, shrink));
	if (l.kit) lines.push(line(font, { x, y: pad + 38, size: 7, strong: false, gray: 0.2, field: 'kit' }, 'in ' + l.kit, tw, shrink));
	// The program's name, small, so a camera found down the hall says where it goes back to.
	if (program) lines.push(line(font, { x, y: h - pad - 10, size: 6, strong: false, gray: 0.3, field: 'program' }, program, tw, shrink));
	if (l.serial) lines.push(line(font, { x, y: h - pad - 1, size: 6.5, strong: false, gray: 0.2, field: 'serial' }, 'S/N ' + l.serial, tw, shrink));
	return { qr: { x: pad, y: pad, w: q, h: q }, lines };
}

/** On a stock from a plugin (Label stocks): the QR at the left, at the stock's size, and the chosen words beside it, each
 *  line as large as the label's height allows. On a roll that says its printer's dots, a line gets smaller before it is cut. */
function stockLayout(l: Label, s: LabelStock, { font, bold }: Faces, fit: boolean): BuiltIn {
	const shrink = fit || !!s.dpi;
	const lay = labelLayout(s), qr = { x: lay.qr.x * IN, y: lay.qr.y * IN, w: lay.qr.w * IN, h: lay.qr.h * IN }, lines: Line[] = [];
	const words: Array<{ text: string; strong: boolean; field: ItemField }> = [];
	for (const one of lay.text ? s.lines : []) {
		if (one === 'code') words.push({ text: l.code, strong: true, field: 'code' });
		if (one === 'name') words.push({ text: l.name + (l.kit ? ` • in ${l.kit}` : ''), strong: false, field: 'name' });
		if (one === 'serial' && l.serial) words.push({ text: 'S/N ' + l.serial, strong: false, field: 'serial' });
	}
	if (!lay.text || !words.length) return { qr, lines };
	// The code is the biggest line; the others are 60% of it. All of them fit in the label's height.
	const units = words.reduce((n, w) => n + (w.strong ? 1 : 0.6), 0) * 1.2, big = Math.max(MIN_TEXT_PT, Math.min(16, (lay.text.h * IN) / units)), tw = lay.text.w * IN;
	let y = lay.text.y * IN;
	for (const w of words) {
		const size = w.strong ? big : Math.max(MIN_TEXT_PT, big * 0.6);
		y += size * 1.1;
		lines.push(line(w.strong ? bold : font, { x: lay.text.x * IN, y, size: w.strong ? codeSize(w.text, bold, size, tw) : size, strong: w.strong, gray: 0, field: w.field }, w.text, tw, shrink));
		y += size * 0.1;
	}
	return { qr, lines };
}

/**
 * Draws a QR code as squares, so it stays sharp at any size.
 * @param page Where it is drawn.
 * @param text What it says.
 * @param room Its room on the page, in inches from the page's top left.
 * @param pageH The page's height, in inches.
 * @param dpi The printer's dots in an inch: every square is then the same number of whole dots, on the page's own dots.
 */
export function drawQr(page: PDFPage, text: string, room: { x: number; y: number; size: number }, pageH: number, dpi?: number) {
	const qr = QRCode.create(text, { errorCorrectionLevel: 'M' }), n = qr.modules.size;
	const at = qrInDots(room, n, dpi), x = nearestDot(at.x, dpi) * IN, y = (pageH - nearestDot(at.y, dpi) - at.size) * IN, size = at.size * IN, cell = size / n;
	for (let r = 0; r < n; r++) {
		let c = 0;
		while (c < n) {
			if (!qr.modules.get(r, c)) {
				c++;
				continue;
			}
			let run = 1;
			while (c + run < n && qr.modules.get(r, c + run)) run++;
			// A hair of overlap: no white lines between squares on a thermal printer.
			page.drawRectangle({ x: x + c * cell, y: y + size - (r + 1) * cell, width: run * cell + 0.01, height: cell + 0.01, color: rgb(0, 0, 0) });
			c += run;
		}
	}
}

/** Draws one label the built-in way. `x` and `top` are its top left corner on the page, in points from the page's bottom left. */
export async function drawBuiltIn(pdf: PDFDocument, page: PDFPage, faces: Faces, l: Label, on: LabelFormat | LabelStock, x: number, top: number, program = '', shrink = false) {
	const lay = builtInLayout(l, on, program, faces, shrink);
	if (typeof on === 'object' && on.dpi) drawQr(page, l.code, { x: (x + lay.qr.x) / IN, y: (page.getHeight() - top + lay.qr.y) / IN, size: lay.qr.w / IN }, page.getHeight() / IN, on.dpi);
	else {
		const code = await pdf.embedPng(await QRCode.toBuffer(l.code, { errorCorrectionLevel: 'M', margin: 0, scale: 8 }));
		page.drawImage(code, { x: x + lay.qr.x, y: top - lay.qr.y - lay.qr.h, width: lay.qr.w, height: lay.qr.h });
		await code.embed(); // now, or the end does them all in one go
	}
	for (const t of lay.lines) page.drawText(t.text, { x: x + t.x, y: top - t.y, size: t.size, font: t.strong ? faces.bold : faces.font, color: rgb(t.gray, t.gray, t.gray) });
}

/** One label of the built-in layout as a picture for the page, from the same steps as the PDF. */
export async function sampleSvg(l: Label | undefined, program: string, on: LabelFormat | LabelStock = 'sheet30', shrink = false): Promise<string> {
	const W = (typeof on === 'object' ? on.labelW : on === 'roll2x1' ? 2 : 2.625) * IN, H = (typeof on === 'object' ? on.labelH : 1) * IN;
	if (!l) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"/>`;
	const lay = builtInLayout(l, on, program, await builtInFaces(), shrink);
	const qr = await QRCode.toString(l.code, { type: 'svg', errorCorrectionLevel: 'M', margin: 0 }), across = QRCode.create(l.code, { errorCorrectionLevel: 'M' }).modules.size;
	const at = qrInDots({ x: lay.qr.x / IN, y: lay.qr.y / IN, size: lay.qr.w / IN }, across, typeof on === 'object' ? on.dpi : undefined), side = at.size * IN;
	const inner = qr.replace(/^[\s\S]*?<svg[^>]*viewBox="([^"]+)"[^>]*>/, `<svg x="${at.x * IN}" y="${at.y * IN}" width="${side}" height="${side}" viewBox="$1">`);
	const n = (v: number) => Math.round(v * 100) / 100;
	const words = lay.lines.map((t) => {
		const ink = Math.round(t.gray * 255).toString(16).padStart(2, '0').repeat(3);
		return `<text x="${n(t.x)}" y="${n(t.y)}" font-family="Helvetica, Arial, sans-serif" font-size="${n(t.size)}" font-weight="${t.strong ? 700 : 400}" fill="#${ink}">${esc(t.text)}</text>`;
	}).join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${n((W * 4) / 3)}" height="${n((H * 4) / 3)}"><rect x=".4" y=".4" width="${W - 0.8}" height="${H - 0.8}" rx="4" fill="#fff" stroke="#999" stroke-width=".75"/>${inner}${words}</svg>`;
}

/**
 * Labels on a stock from a plugin, a page at a time (a roll is one label to a page). Every value is checked again
 * here, whatever the plugin said: a stock that doesn't pass prints nothing (`null`).
 * @param labels What to print.
 * @param raw The stock, as the plugin gave it.
 * @param opts `skip` leaves the first places of a sheet empty; `outline` draws each label's edge.
 * @returns The file.
 */
export async function stockPdf(labels: Label[], raw: LabelStock, opts: { skip?: number; outline?: boolean } = {}): Promise<Uint8Array | null> {
	const c = checkStock(raw);
	if (!c.ok) return null;
	const s = c.stock;
	const pdf = await PDFDocument.create();
	pdf.setTitle(opts.outline ? `Test page: ${safe(s.name)}` : 'Labels');
	pdf.setProducer('CineCheck');
	const faces = await facesOf(pdf);
	const slots = gridSlots(s);
	const n = perPage(s);
	const skip = n > 1 ? Math.max(0, Math.min(n - 1, Math.floor(opts.skip ?? 0))) : 0;
	let page: PDFPage | null = null;
	for (let i = 0; i < labels.length; i++) {
		const slot = (i + skip) % n;
		if (!page || slot === 0) page = pdf.addPage([s.pageW * IN, s.pageH * IN]);
		const at = slots[slot];
		const x = at.x * IN, top = s.pageH * IN - at.y * IN;
		if (opts.outline) page.drawRectangle({ x, y: top - s.labelH * IN, width: s.labelW * IN, height: s.labelH * IN, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.5 });
		await drawBuiltIn(pdf, page, faces, labels[i], s, x, top);
		await breathe();
	}
	if (labels.length === 0) pdf.addPage([s.pageW * IN, s.pageH * IN]);
	return pdf.save();
}

/** A test page for a stock: every place on one page filled with a sample label, each outlined, to hold against the
 *  real sheet (or roll) before printing on it. Codes are TEST-1, TEST-2…, never anything in the catalog. */
export async function stockTestPdf(raw: LabelStock): Promise<Uint8Array | null> {
	const c = checkStock(raw);
	if (!c.ok) return null;
	const n = c.stock.kind === 'roll' ? 3 * c.stock.cols : perPage(c.stock);
	const labels = Array.from({ length: n }, (_, i) => ({ code: `TEST-${i + 1}`, name: 'Sample camera kit', serial: 'SN 0000' }));
	return stockPdf(labels, c.stock, { outline: true });
}

/**
 * Prints labels as a PDF.
 * @param labels What to print.
 * @param format One of the built-in formats, or a plugin's stock.
 * @param opts `skip` leaves the first places of a sheet empty, for one that was partly used.
 * @returns The file.
 * @throws When a plugin's label stock doesn't add up. Better no labels than a sheet of crooked ones.
 */
export async function labelsPdf(labels: Label[], format: LabelFormat | LabelStock, opts: { program?: string; skip?: number } = {}): Promise<Uint8Array> {
	if (typeof format === 'object') {
		const out = await stockPdf(labels, format, { skip: opts.skip });
		if (out) return out;
		throw new Error('That label stock failed its check: nothing printed.');
	}
	const program = opts.program ?? '';
	const pdf = await PDFDocument.create();
	pdf.setTitle('Labels');
	pdf.setProducer('CineCheck');
	const faces = await facesOf(pdf);
	if (format === 'roll2x1') {
		for (const l of labels) {
			const page = pdf.addPage([2 * IN, 1 * IN]);
			await drawBuiltIn(pdf, page, faces, l, format, 0, 1 * IN, program);
			await breathe();
		}
	} else {
		// Letter, 3 across × 10 down, 2.625 × 1 in, 0.5 in top margin, 0.1875 in side margin, 0.125 in gap.
		const W = 2.625 * IN, H = 1 * IN, left = 0.1875 * IN, top = 0.5 * IN, gap = 0.125 * IN;
		let page: PDFPage | null = null;
		// Start part-way down a sheet that already has some labels peeled off.
		const skip = Math.max(0, Math.min(29, Math.floor(opts.skip ?? 0)));
		for (let i = 0; i < labels.length; i++) {
			const slot = (i + skip) % 30;
			if (i === 0 && slot !== 0) page = pdf.addPage([8.5 * IN, 11 * IN]);
			if (slot === 0) page = pdf.addPage([8.5 * IN, 11 * IN]);
			const col = slot % 3, row = Math.floor(slot / 3);
			const x = left + col * (W + gap);
			await drawBuiltIn(pdf, page!, faces, labels[i], format, x, 11 * IN - top - row * H, program);
			await breathe();
		}
	}
	if (labels.length === 0) pdf.addPage([8.5 * IN, 11 * IN]);
	return pdf.save();
}
