// What goes on one label and how it is drawn, for the PDF and for the designer's preview.

/**
 * What goes on one label, and how it is drawn. Pure: shared by the server (the PDF) and the designer in the browser,
 * so the preview and the print come from the same steps.
 *
 * A **template** is a list of elements placed from the label's top-left corner, in inches: the QR, text boxes that
 * may pull the item's fields in (`{{name}}`), boxes and rules, the program's logo, and a kit's list of what is in it.
 * `layout()` turns a template and one label's data into drawing steps, fitting text to its box.
 *
 * The QR always holds the item's own code. A template can place and size it, never change what it says.
 */

import { round3 } from './label-grid.ts';
import { DEFAULT_FONT, isFont, nearestWeight, type FontKey } from './label-fonts.ts';
import { ITEM_FIELDS, fieldValue, fillText, type FieldValues } from './label-fields.ts';
import { wholeDots } from './label-dots.ts';
import { MIN_BAR_SHEET, QUIET, stripes } from './label-stripes.ts';
import { cleanChoice, type LookChoice } from './label-looks.ts';

export { ITEM_FIELDS, fieldsIn, fillText, type ItemField } from './label-fields.ts';

/** A label's size in inches: all a template needs of its stock. */
export interface Size {
	w: number;
	h: number;
	/** The thinnest bar that prints well on it, for stripes. */
	bar?: number;
	/** The printer's dots in an inch, when they are known. */
	dpi?: number;
}

/** Kept between two numbers. */
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (v: unknown): number | null => {
	const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.trim().replace(/["″]$/, '')) : NaN;
	return Number.isFinite(n) ? n : null;
};
/** Inches as text without a tail of zeros: 1.5, not 1.500. */
export const trimIn = (n: number) => String(round3(n));

// ── Templates ────────────────────────────────────────────────────────────────

/** What a part of a label is for, so a switch can find it: turning the logo off takes the logo away and nothing else. */
export const PARTS = ['qr', 'stripes', 'name', 'code', 'serial', 'kit', 'program', 'logo', 'contents'] as const;
/** One of them. */
export type Part = (typeof PARTS)[number];
/** What every part of a label may carry. */
interface Common {
	/** What it is for, when a look or a switch put it there. */
	part?: Part;
	/** Printed only when this field has something in it (`contents`: only on the label of a kit with pieces in it). */
	when?: string;
}
/** The QR code on a label. Its content is set by the app, so a design can't make a label that opens something else. */
export interface QrEl extends Common {
	type: 'qr';
	x: number;
	y: number;
	size: number;
	/** The printer's dots in an inch. Set by the program, from the stock. */
	dpi?: number;
}
/** A text on a label. */
export interface TextEl extends Common {
	type: 'text';
	x: number;
	y: number;
	w: number;
	h: number;
	/** The words, with item fields written `{{name}}`, `{{code}}`, `{{serial}}`. */
	text: string;
	/** Largest size in points; text shrinks from here to fit its box. */
	size: number;
	font: FontKey;
	weight: number;
	align: 'left' | 'center' | 'right';
	/**
	 * Degrees the box is turned about its middle, counter-clockwise, in steps of 15 (0 to 345): 90 reads bottom to
	 * top, 270 top to bottom. `x`, `y`, `w` and `h` describe the box before it's turned.
	 */
	rot: number;
	/** `wrap` breaks onto more lines before shrinking. */
	fit: 'shrink' | 'wrap';
	/** White letters, for words on a filled box. */
	white?: boolean;
}
/** A striped barcode (Code 128) of the item's own code. Like the QR, a design can't change what it says. */
export interface StripesEl extends Common {
	type: 'stripes';
	x: number;
	y: number;
	/** The room it takes up, the white on both sides included. */
	w: number;
	h: number;
	/** 90: the stripes stand one above the other, for a tall, narrow label. */
	rot: 0 | 90;
	/** The thinnest bar this label stock takes, in inches, and its printer's dots in an inch. Set by the program, from the stock. */
	bar: number;
	dpi?: number;
}
/** A box or a rule on a label. */
export interface BoxEl extends Common {
	type: 'box';
	x: number;
	y: number;
	w: number;
	h: number;
	/** Line thickness in points. A box as thin as its line is a rule. */
	stroke: number;
	/** Black all over: a line when it is thin, a band to put white letters on when it isn't. */
	fill?: boolean;
}
/** The program's logo (Settings → General), fitted inside its box without stretching. */
export interface ImageEl extends Common {
	type: 'image';
	x: number;
	y: number;
	w: number;
	h: number;
}
/**
 * The list of what's inside a kit:
 * one line per physical item, "• <code> – <name>", the code heavier than the name, wrapped lines indented under the
 * code. It is filled only on a kit's label; on an item's label it prints nothing.
 */
export interface ItemsEl extends Common {
	type: 'items';
	x: number;
	y: number;
	w: number;
	h: number;
	/** Largest size in points; the list shrinks from here (to `MIN_TEXT_PT`) before it leaves items off. */
	size: number;
	font: FontKey;
	/** The item's name. */
	weight: number;
	/** The bullet and the code. Heavier than `weight` makes the code stand out ("bold code"). */
	codeWeight: number;
	/** How far a wrapped line starts in from the bullet, in inches (a hanging indent). */
	indent: number;
	/** Line height as a multiple of the size. */
	spacing: number;
	/**
	 * `shrink`: smaller until every item fits, then, at the smallest size, whole items are left off and the last line
	 * says "+N more". `cut`: stays at its size and leaves items off with "+N more". `line`: one line per item (a long
	 * name ends with "…"), smaller until they fit, then "+N more": the most items on a crowded label.
	 */
	fit: 'shrink' | 'cut' | 'line';
}
/** Anything a label's design can hold. */
export type El = QrEl | StripesEl | TextEl | BoxEl | ImageEl | ItemsEl;
/** A label's design: its parts, from the back to the front. */
export interface Template {
	elements: El[];
	/** The look and the switches it was made with (label-looks.ts). A design drawn from nothing has none. */
	from?: LookChoice;
}

/** A text turns in steps of this many degrees. */
export const ROT_STEP = 15;
/** A turn snapped to the nearest step, 0 to 345. */
export const cleanRot = (v: unknown) => (((Math.round((num(v) ?? 0) / ROT_STEP) * ROT_STEP) % 360) + 360) % 360;
/** The upright rectangle an element takes up on the label: for turned text, the box around the turned box. */
export function elBox(e: El): { x: number; y: number; w: number; h: number } {
	if (e.type === 'qr') return { x: e.x, y: e.y, w: e.size, h: e.size };
	if (e.type !== 'text' || !e.rot) return { x: e.x, y: e.y, w: e.w, h: e.h };
	const r = (e.rot * Math.PI) / 180;
	const w = Math.abs(e.w * Math.cos(r)) + Math.abs(e.h * Math.sin(r));
	const h = Math.abs(e.w * Math.sin(r)) + Math.abs(e.h * Math.cos(r));
	return { x: e.x + e.w / 2 - w / 2, y: e.y + e.h / 2 - h / 2, w, h };
}
/** A point turned about a middle, counter-clockwise as it looks on the label (y runs down). */
export function turn(px: number, py: number, cx: number, cy: number, deg: number): [number, number] {
	const r = (deg * Math.PI) / 180;
	const dx = px - cx;
	const dy = py - cy;
	return [cx + dx * Math.cos(r) + dy * Math.sin(r), cy - dx * Math.sin(r) + dy * Math.cos(r)];
}

/** The most parts one label may have. */
export const MAX_ELEMENTS = 40;
/** The line spacings offered. */
export const SPACING = [1, 2] as const;
/** Small type on tight lines, wrapped lines a little in: a full kit fits a 2 × 1 in label. */
export const ITEMS_DEFAULTS = { size: 4.3, weight: 700, codeWeight: 900, indent: 0.092, spacing: 1.17, fit: 'shrink' } as const;
/** The smallest text that can still be read in print. Text shrinks to this and is then cut. */
export const MIN_TEXT_PT = 4;
/** Below this a QR with our links stops scanning reliably off a thermal label. */
export const MIN_QR_IN = 0.2;
/** The most letters one text may have, its fields written out. */
export const MAX_WORDS = 240;
/** The least room for stripes, in inches: shorter ones are missed by a scanner held at a slant. */
export const MIN_STRIPES = { w: 0.5, h: 0.15 } as const;
/** Can a scanner read this label at all? One without a code is of no use, so it is never saved or printed. */
export const canScan = (t: Template) => t.elements.some((e) => e.type === 'qr' || e.type === 'stripes');
/** The part and the condition of an element, as far as they are known ones. A code is on every label, whatever the gear has. */
function common(e: Record<string, unknown>, type: El['type']): Common {
	const when = typeof e.when === 'string' && /^[a-zA-Z][\w.-]{0,80}$/.test(e.when) && type !== 'qr' && type !== 'stripes' ? e.when : '';
	return { ...(PARTS.includes(e.part as Part) ? { part: e.part as Part } : {}), ...(when ? { when } : {}) };
}

/**
 * Keep only what a template may hold, with every number inside the label. Never trusts stored or posted JSON.
 * @param raw The stored or posted design.
 * @param stock The label it has to fit on.
 * @returns Always a design. What can't be kept is left out, without a word.
 */
export function cleanTemplate(raw: unknown, stock: Size): Template {
	const list = raw && typeof raw === 'object' && Array.isArray((raw as { elements?: unknown }).elements) ? (raw as { elements: unknown[] }).elements : [];
	const out: El[] = [], dots = stock.dpi ? { dpi: stock.dpi } : {};
	const n = (v: unknown, lo: number, hi: number, d: number) => round3(clamp(num(v) ?? d, lo, hi));
	for (const r of list.slice(0, MAX_ELEMENTS * 2)) {
		if (!r || typeof r !== 'object') continue;
		const e = r as Record<string, unknown>;
		const x = n(e.x, 0, stock.w, 0);
		const y = n(e.y, 0, stock.h, 0);
		if (e.type === 'qr') {
			const size = n(e.size, MIN_QR_IN, Math.min(stock.w - x, stock.h - y, 4), MIN_QR_IN);
			if (size >= MIN_QR_IN) out.push({ type: 'qr', x, y, size, ...dots, ...common(e, 'qr') });
		} else if (e.type === 'stripes') {
			// Kept on the label by moving it in, not by making it narrow: narrow stripes don't scan.
			const rot = cleanRot(e.rot) === 90 ? 90 : 0, bar = stock.bar ?? MIN_BAR_SHEET, least = rot ? [MIN_STRIPES.h, MIN_STRIPES.w] : [MIN_STRIPES.w, MIN_STRIPES.h];
			if (stock.w < least[0] || stock.h < least[1]) continue;
			const w = n(e.w, least[0], stock.w, stock.w), h = n(e.h, least[1], stock.h, least[1]);
			out.push({ type: 'stripes', x: round3(Math.min(x, stock.w - w)), y: round3(Math.min(y, stock.h - h)), w, h, rot, bar, ...dots, ...common(e, 'stripes') });
		} else if (e.type === 'text') {
			// Layouts saved before text had fields in it named one `source`.
			const legacy = typeof e.source === 'string' && Object.hasOwn(ITEM_FIELDS, e.source) ? `{{${e.source}}}` : null;
			const font = isFont(e.font) ? e.font : DEFAULT_FONT;
			const weight = nearestWeight(font, e.weight === 'black' ? 900 : e.weight === 'bold' ? 700 : (num(e.weight) ?? 700));
			const rot = cleanRot(e.rot);
			// Before it's turned the box can be as long as the label's longer side; once turned, it's kept on the label.
			const flat = rot % 180 === 0;
			const side = rot % 180 === 90;
			const long = Math.max(stock.w, stock.h);
			const w = n(e.w, 0.05, flat ? stock.w : side ? stock.h : long, flat ? stock.w : 0.5);
			const h = n(e.h, 0.05, flat ? stock.h : side ? stock.w : long, 0.2);
			const el: TextEl = {
				type: 'text', x: 0, y: 0, w, h,
				text: legacy ?? String(e.text ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, MAX_WORDS),
				size: n(e.size, MIN_TEXT_PT, 96, 10),
				font,
				weight,
				align: e.align === 'left' || e.align === 'right' ? e.align : 'center',
				rot,
				fit: e.fit === 'wrap' ? 'wrap' : 'shrink',
				...(e.white === true ? { white: true } : {}), ...common(e, 'text')
			};
			// Keep the turned box on the label by its middle (a box bigger than the label is centered).
			const b = elBox(el);
			const mid = (v: number, half: number, max: number) => (half * 2 >= max ? max / 2 : clamp(v, half, max - half));
			const cx = mid((num(e.x) ?? 0) + w / 2, b.w / 2, stock.w);
			const cy = mid((num(e.y) ?? 0) + h / 2, b.h / 2, stock.h);
			el.x = round3(cx - w / 2);
			el.y = round3(cy - h / 2);
			out.push(el);
		} else if (e.type === 'items') {
			const font = isFont(e.font) ? e.font : DEFAULT_FONT;
			const w = n(e.w, 0.2, stock.w - x, stock.w - x);
			out.push({
				type: 'items', x, y, w,
				h: n(e.h, 0.1, stock.h - y, stock.h - y),
				size: n(e.size, MIN_TEXT_PT, 24, ITEMS_DEFAULTS.size),
				font,
				weight: nearestWeight(font, num(e.weight) ?? ITEMS_DEFAULTS.weight),
				codeWeight: nearestWeight(font, num(e.codeWeight) ?? ITEMS_DEFAULTS.codeWeight),
				indent: n(e.indent, 0, Math.min(0.5, w / 2), ITEMS_DEFAULTS.indent),
				spacing: n(e.spacing, SPACING[0], SPACING[1], ITEMS_DEFAULTS.spacing),
				fit: e.fit === 'cut' || e.fit === 'line' ? e.fit : 'shrink', ...common(e, 'items')
			});
		} else if (e.type === 'image') {
			out.push({ type: 'image', x, y, w: n(e.w, 0.05, stock.w - x, stock.w - x), h: n(e.h, 0.05, stock.h - y, stock.h - y), ...common(e, 'image') });
		} else if (e.type === 'box') {
			out.push({ type: 'box', x, y, w: n(e.w, 0.01, stock.w - x, stock.w - x), h: n(e.h, 0.01, stock.h - y, stock.h - y), stroke: n(e.stroke, 0.25, 6, 0.75), ...(e.fill === true ? { fill: true } : {}), ...common(e, 'box') });
		}
		if (out.length >= MAX_ELEMENTS) break;
	}
	const from = cleanChoice((raw as { from?: unknown } | null)?.from);
	return { elements: out, ...(from ? { from } : {}) };
}

/**
 * A sensible first layout for any stock, so a new size prints the moment it's added. Wide labels get the QR on the
 * left and the words beside it; tall labels get the QR on top and the words under it; a tiny label gets the QR and
 * the code. The program's name only appears where there's room for it.
 * @param stock The label it is for.
 * @param header The line at the top.
 * @returns A design that `cleanTemplate` has been over.
 */
export function starterTemplate(stock: Size, header = '{{program}}'): Template {
	const { w, h } = stock;
	const pad = round3(clamp(Math.min(w, h) * 0.06, 0.02, 0.1));
	const els: El[] = [];
	const text = (o: Partial<TextEl> & Pick<TextEl, 'x' | 'y' | 'w' | 'h' | 'text' | 'size'>): TextEl =>
		({ type: 'text', font: DEFAULT_FONT, weight: 700, align: 'center', rot: 0, fit: 'shrink', ...o });
	if (h >= w * 1.25) {
		// Tall: header, QR, name, code, top to bottom.
		const inner = w - 2 * pad;
		const head = h >= 1.5 ? round3(h * 0.09) : 0;
		const qr = round3(Math.min(w, Math.max(MIN_QR_IN, Math.min(inner, (h - head) * 0.5))));
		const top = pad + head;
		if (head) els.push(text({ x: pad, y: pad, w: inner, h: head, text: header, size: 14, weight: 900 }));
		els.push({ type: 'qr', x: round3((w - qr) / 2), y: round3(top), size: qr });
		const rest = h - top - qr - pad;
		const code = round3(Math.min(rest * 0.3, 0.3));
		els.push(text({ x: pad, y: round3(top + qr + pad * 0.5), w: inner, h: round3(rest - code - pad * 0.5), text: '{{name}}', size: 16, fit: 'wrap' }));
		els.push(text({ x: pad, y: round3(h - pad - code), w: inner, h: code, text: '{{code}}', size: 12 }));
		return cleanTemplate({ elements: els }, stock);
	}
	// Wide (or square): QR on the left, words on the right.
	// Never smaller than scans: on a tiny label the QR takes the padding's room.
	const qr = round3(Math.min(w, h, Math.max(MIN_QR_IN, Math.min(h - 2 * pad, w * 0.42))));
	const qx = round3(Math.min(pad, w - qr));
	const tx = round3(qx + qr + pad);
	const tw = round3(w - tx - pad);
	els.push({ type: 'qr', x: qx, y: round3((h - qr) / 2), size: qr });
	if (tw < 0.2) return cleanTemplate({ elements: els }, stock);
	const inner = h - 2 * pad;
	if (h < 0.4) {
		// One line beside the QR: the code is what staff read off a tiny label.
		els.push(text({ x: tx, y: pad, w: tw, h: round3(inner), text: '{{code}}', size: 9, weight: 900 }));
	} else if (h < 0.8) {
		els.push(text({ x: tx, y: pad, w: tw, h: round3(inner * 0.62), text: '{{name}}', size: 10, fit: 'wrap', weight: 900 }));
		els.push(text({ x: tx, y: round3(pad + inner * 0.66), w: tw, h: round3(inner * 0.34), text: '{{code}}', size: 8 }));
	} else {
		els.push(text({ x: tx, y: pad, w: tw, h: round3(inner * 0.2), text: header, size: 11, weight: 900 }));
		els.push(text({ x: tx, y: round3(pad + inner * 0.24), w: tw, h: round3(inner * 0.5), text: '{{name}}', size: 16, fit: 'wrap', weight: 900 }));
		els.push(text({ x: tx, y: round3(pad + inner * 0.78), w: tw, h: round3(inner * 0.22), text: '{{code}}', size: 11 }));
	}
	return cleanTemplate({ elements: els }, stock);
}

// ── Layout: a template and an item become drawing steps ──────────────────────

/** One item inside a kit, as its line on the kit's label. */
export interface KitLine {
	/** The item's own label code . */
	code: string;
	/** Its model's name. */
	name: string;
}
/** What one label says: the five fields every label has, and the others by their keys in `more` (label-fields.ts). */
export interface LabelData extends FieldValues {
	/** What the QR holds. Set by the app, never by a template. */
	url: string;
	/** What's inside, when this is a kit's label. An item's label has none, and the item list prints nothing. */
	contents?: KitLine[];
}
/** How wide `text` is at `sizePt`, in points. The PDF gives real font widths; a preview can estimate. */
export type Measure = (text: string, font: FontKey, weight: number, sizePt: number) => number;

/** One thing to draw. The PDF and the picture on the screen both draw this list, so what is shown is what prints. */
export type Op =
	| { op: 'qr'; x: number; y: number; size: number; url: string; dpi?: number }
	/** `x`,`y`: where the baseline starts, in inches from the label's top-left. */
	| { op: 'text'; x: number; y: number; size: number; font: FontKey; weight: number; rot: number; text: string; white?: boolean }
	/** Bars in inches, one after another. */
	| { op: 'bars'; bars: Array<{ x: number; y: number; w: number; h: number }> }
	| { op: 'box'; x: number; y: number; w: number; h: number; stroke: number; fill?: boolean }
	| { op: 'image'; x: number; y: number; w: number; h: number }
	/** A left-pointing arrow drawn as a shape (the fonts have no arrow): `x` is its right end, `y` its middle. */
	| { op: 'arrow'; x: number; y: number; size: number };

/** Words that start with an arrow ("← Scan if found") get a drawn one. */
const ARROW = /^\s*(←|<-)\s*/;

const PT = 72;
const LINE = 1.16;
/** Roughly where a capital's top sits above the baseline, as a share of the size. */
const CAP = 0.72;

/** Break `text` into lines no wider than `maxPt` at `size`. A single word that's too long stays whole (the caller shrinks). */
function wrapLines(text: string, el: Pick<TextEl, 'font' | 'weight'>, size: number, maxPt: number, measure: Measure): string[] {
	const words = text.split(/\s+/).filter(Boolean);
	const lines: string[] = [];
	let line = '';
	for (const word of words) {
		const next = line ? `${line} ${word}` : word;
		if (line && measure(next, el.font, el.weight, size) > maxPt) {
			lines.push(line);
			line = word;
		} else line = next;
	}
	if (line) lines.push(line);
	return lines;
}

/**
 * The lines and the size that fit a box `wPt` wide and `hPt` tall, starting from `size` and never below the smallest
 * readable size. `fits` is false when it's still too big at that smallest size.
 */
export function fitText(text: string, el: Pick<TextEl, 'size' | 'font' | 'weight' | 'fit'>, wPt: number, hPt: number, measure: Measure): { lines: string[]; size: number; fits: boolean } {
	let size = el.size;
	for (let i = 0; i < 80; i++) {
		const lines = el.fit === 'wrap' ? wrapLines(text, el, size, wPt, measure) : [text];
		const widest = Math.max(...lines.map((l) => measure(l, el.font, el.weight, size)));
		const tall = lines.length * size * LINE;
		const fits = widest <= wPt + 0.01 && tall <= hPt + 0.01;
		if (fits || size <= MIN_TEXT_PT) return { lines, size, fits };
		// Shrink by what's most over, a step at a time so wrapping can settle.
		size = Math.max(MIN_TEXT_PT, Math.min(size - 0.25, size * Math.max(0.8, Math.min(wPt / widest, hPt / tall))));
	}
	return { lines: el.fit === 'wrap' ? wrapLines(text, el, MIN_TEXT_PT, wPt, measure) : [text], size: MIN_TEXT_PT, fits: false };
}

/** One line of a kit's item list: its pieces of text, each with where it starts (points from the box's left). */
export interface ItemRow {
	runs: Array<{ x: number; text: string; weight: number }>;
	/** Which item it belongs to (-1 for the "+N more" line). */
	item: number;
}

/** `text` cut to fit `maxPt`, ending "…" when anything was cut. Never splits a surrogate pair. */
export function ellipsize(text: string, maxPt: number, width: (t: string) => number): string {
	if (width(text) <= maxPt + 0.01) return text;
	const chars = [...text];
	let lo = 0;
	let hi = chars.length;
	while (lo < hi) {
		const mid = Math.ceil((lo + hi) / 2);
		if (width(chars.slice(0, mid).join('').trimEnd() + '…') <= maxPt + 0.01) lo = mid;
		else hi = mid - 1;
	}
	return lo ? chars.slice(0, lo).join('').trimEnd() + '…' : '';
}

/** A word wider than `maxPt` broken into pieces that fit (the last piece keeps the rest). */
function breakWord(word: string, maxPt: number, width: (t: string) => number): string[] {
	const out: string[] = [];
	let piece = '';
	for (const ch of word) {
		if (piece && width(piece + ch) > maxPt + 0.01) {
			out.push(piece);
			piece = ch;
		} else piece += ch;
	}
	if (piece) out.push(piece);
	return out;
}

/**
 * The lines for every item at `size`, and the widest one. A word longer than a whole line is broken by characters
 * (an 80-character model number would run off the label). With `fit: 'line'` each item is one line, its name
 * cut with "…".
 */
function itemRows(list: KitLine[], el: Pick<ItemsEl, 'font' | 'weight' | 'codeWeight' | 'indent' | 'w' | 'fit'>, size: number, measure: Measure): { rows: ItemRow[]; widest: number } {
	const wPt = el.w * PT;
	const ind = el.indent * PT;
	const rows: ItemRow[] = [];
	let widest = 0;
	list.forEach((it, item) => {
		const code = it.code.trim();
		// A font with no bullet (IBM Plex Mono) gets a hyphen, in the picture and the print alike.
		const bullet = measure('•', el.font, el.codeWeight, size) > 0 ? '•' : '-';
		const prefix = code ? `${bullet} ${code} – ` : `${bullet} `;
		const pw = measure(prefix, el.font, el.codeWeight, size);
		const nameW = (t: string) => measure(t, el.font, el.weight, size);
		if (el.fit === 'line') {
			const name = ellipsize(it.name.replace(/\s+/g, ' ').trim(), wPt - pw, nameW);
			const runs: ItemRow['runs'] = [{ x: 0, text: prefix.trimEnd(), weight: el.codeWeight }];
			if (name) runs.push({ x: pw, text: name, weight: el.weight });
			widest = Math.max(widest, pw + (name ? nameW(name) : 0));
			rows.push({ runs, item });
			return;
		}
		const words = it.name.split(/\s+/).filter(Boolean).flatMap((w) => (nameW(w) > wPt - ind + 0.01 ? breakWord(w, wPt - ind, nameW) : [w]));
		let line = '';
		let first = true;
		const flush = () => {
			const runs: ItemRow['runs'] = first ? [{ x: 0, text: prefix.trimEnd(), weight: el.codeWeight }] : [];
			const start = first ? pw : ind;
			if (line) runs.push({ x: start, text: line, weight: el.weight });
			widest = Math.max(widest, start + (line ? measure(line, el.font, el.weight, size) : 0), first ? pw : 0);
			rows.push({ runs, item });
			first = false;
			line = '';
		};
		for (const word of words) {
			const next = line ? `${line} ${word}` : word;
			const avail = wPt - (first ? pw : ind);
			if (!line && first && measure(word, el.font, el.weight, size) > avail + 0.01 && measure(word, el.font, el.weight, size) <= wPt - ind + 0.01) {
				// The name's first word doesn't fit beside a long code but does on a line of its own.
				flush();
				line = word;
			} else if (line && measure(next, el.font, el.weight, size) > avail + 0.01) {
				flush();
				line = word;
			} else line = next;
		}
		flush();
	});
	return { rows, widest };
}

/**
 * How a kit's item list fits its box: shrunk (with `fit: 'shrink'`) until every line fits, never below the smallest
 * size; then whole items are left off from the end and the last line says "+N more". `fits` is false only when even
 * that runs past the box's width (a code too long for it).
 * @param list What is in the kit, a line for each kind.
 * @param el The box, with its font, size and what to do when it is too small.
 * @param measure How wide a text is in a font.
 * @returns The lines to print, their size, and how many items were left off.
 */
export function fitItems(list: KitLine[], el: ItemsEl, measure: Measure): { rows: ItemRow[]; size: number; more: number; fits: boolean } {
	const wPt = el.w * PT;
	const hPt = el.h * PT;
	let size = el.size;
	for (let i = 0; i < 80; i++) {
		const { rows, widest } = itemRows(list, el, size, measure);
		const tall = rows.length * size * el.spacing;
		if (widest <= wPt + 0.01 && tall <= hPt + 0.01) return { rows, size, more: 0, fits: true };
		if (el.fit === 'cut' || size <= MIN_TEXT_PT) break;
		size = Math.max(MIN_TEXT_PT, Math.min(size - 0.25, size * Math.max(0.85, Math.min(wPt / widest, Math.sqrt(hPt / tall)))));
	}
	// Still too long: as many whole items as fit with a line left for "+N more".
	const { rows, widest } = itemRows(list, el, size, measure);
	const room = Math.floor((hPt + 0.01) / (size * el.spacing));
	const shown: ItemRow[] = [];
	let items = 0;
	if (rows.length * size * el.spacing <= hPt + 0.01) return { rows, size, more: 0, fits: widest <= wPt + 0.01 };
	for (let k = 0; k < list.length; k++) {
		const mine = rows.filter((r) => r.item === k);
		if (shown.length + mine.length > room - 1) break;
		shown.push(...mine);
		items++;
	}
	const more = list.length - items;
	if (room >= 1) shown.push({ runs: [{ x: 0, text: `+${more} more`, weight: el.codeWeight }], item: -1 });
	const wide = Math.max(0, ...shown.map((r) => Math.max(...r.runs.map((run) => run.x + measure(run.text, el.font, run.weight, size)))));
	return { rows: shown, size, more, fits: wide <= wPt + 0.01 };
}

/**
 * The stripes of one label, as wide as their box allows in whole steps of the thinnest bar.
 * @param el The box, with the thinnest bar its label stock takes.
 * @param code What a scanner should read.
 * @returns The bars, and whether a printer can make them. Too thin ones are drawn all the same, so the screen shows
 * them; the fit says they won't scan, and nothing prints without that being said.
 */
function drawStripes(el: StripesEl, code: string): { bars: Array<{ x: number; y: number; w: number; h: number }>; fit: Omit<Fit, 'i'> } {
	const widths = stripes(code);
	if (!widths) return { bars: [], fit: { want: el.bar, size: 0, state: 'over', stripes: 'never' } };
	const total = widths.reduce((a, b) => a + b, 0) + 2 * QUIET, long = el.rot ? el.h : el.w;
	// Never wider than a scanner's window needs: past 20 thousandths a bar the code only takes room.
	const bar = wholeDots(Math.min(long / total, 0.02), el.dpi), start = (long - bar * total) / 2 + QUIET * bar;
	const bars: Array<{ x: number; y: number; w: number; h: number }> = [];
	let at = start;
	widths.forEach((n, k) => {
		if (k % 2 === 0) bars.push(el.rot ? { x: el.x, y: el.y + at, w: el.w, h: n * bar } : { x: el.x + at, y: el.y, w: n * bar, h: el.h });
		at += n * bar;
	});
	return { bars, fit: { want: el.bar, size: bar, state: bar < el.bar - 1e-6 ? 'over' : 'ok', ...(bar < el.bar - 1e-6 ? { stripes: 'thin' as const } : {}) } };
}

/** How one text box came out for one item: the size it was set to and the size it had to print at. */
export interface Fit {
	/** The element's place in the template. */
	i: number;
	want: number;
	size: number;
	/** `ok`: printed at its size. `shrunk`: made smaller to fit. `over`: too big even at the smallest size, so it is cut with "…" (a kit's list leaves items off instead). */
	state: 'ok' | 'shrunk' | 'over';
	/** A kit's item list: how many items were left off ("+N more"). */
	more?: number;
	/** Stripes: `size` and `want` are the thinnest bar, in inches, and `over` means a printer can't make it. `never`: letters stripes can't say. */
	stripes?: 'thin' | 'never';
}

/**
 * Turns a design and one item into things to draw.
 * @param template The design.
 * @param item The words and code of one label.
 * @param measure How wide a text is in a font: the PDF measures with the real font, the browser with a table.
 * @param fits Filled with how each text fitted, for the designer's warnings.
 * @returns What to draw, in order: the QR, words, boxes and pictures, in inches from the label's top left.
 */
export function layout(template: Template, item: LabelData, measure: Measure, fits?: Fit[]): Op[] {
	const ops: Op[] = [];
	template.elements.forEach((el, i) => {
		if (el.when && !(el.when === 'contents' ? item.contents?.length : fieldValue(el.when, item).trim())) return;
		if (el.type === 'stripes') {
			const drawn = drawStripes(el, item.code);
			fits?.push({ i, ...drawn.fit });
			if (drawn.bars.length) ops.push({ op: 'bars', bars: drawn.bars });
		} else if (el.type === 'qr') ops.push({ op: 'qr', x: el.x, y: el.y, size: el.size, url: item.url, ...(el.dpi ? { dpi: el.dpi } : {}) });
		else if (el.type === 'box') ops.push({ op: 'box', x: el.x, y: el.y, w: el.w, h: el.h, stroke: el.stroke, ...(el.fill ? { fill: true } : {}) });
		else if (el.type === 'image') ops.push({ op: 'image', x: el.x, y: el.y, w: el.w, h: el.h });
		else if (el.type === 'items') {
			if (!item.contents?.length) return;
			const fit = fitItems(item.contents, el, measure);
			fits?.push({ i, want: el.size, size: fit.size, state: fit.more || !fit.fits ? 'over' : fit.size < el.size - 0.05 ? 'shrunk' : 'ok', ...(fit.more ? { more: fit.more } : {}) });
			const lh = fit.size * el.spacing;
			fit.rows.forEach((row, k) => {
				const base = (el.y * PT + k * lh + (lh + fit.size * CAP) / 2) / PT;
				for (const run of row.runs) ops.push({ op: 'text', x: el.x + run.x / PT, y: base, size: fit.size, font: el.font, weight: run.weight, rot: 0, text: run.text });
			});
		} else {
			const filled = fillText(el.text, item);
			// The arrow is drawn on upright, one-line text; anywhere else it's left off.
			const arrow = ARROW.test(filled) && el.rot === 0 && el.fit === 'shrink';
			const text = filled.replace(ARROW, '');
			if (!text) return;
			const m = (t: string, size: number) => measure(t, el.font, el.weight, size);
			// Laid out in its own box as if upright, then every line is turned with the box about its middle.
			const fit = fitText(text, el, el.w * PT - (arrow ? el.size * 1.3 : 0), el.h * PT, measure);
			const { size } = fit;
			// Too long for its box even at the smallest size: a one-line box ends "…" instead of running off the label
			// (a long kit name would be cut by the label's edge). The flag still says it doesn't fit.
			// One that wraps keeps the lines there is room for, so it never prints over what stands under it.
			const room = Math.max(1, Math.floor((el.h * PT + 0.01) / (size * LINE)));
			const kept = fit.fits || fit.lines.length <= room ? fit.lines : [...fit.lines.slice(0, room - 1), fit.lines.slice(room - 1).join(' ')];
			const lines = fit.fits ? kept : kept.map((l) => ellipsize(l, el.w * PT - (arrow ? size * 1.3 : 0), (t) => m(t, size)));
			const lead = arrow ? size * 1.3 : 0;
			fits?.push({ i, want: el.size, size, state: !fit.fits ? 'over' : size < el.size - 0.05 ? 'shrunk' : 'ok' });
			const block = lines.length * size * LINE;
			const cx = el.x + el.w / 2;
			const cy = el.y + el.h / 2;
			let base = el.y * PT + (el.h * PT - block) / 2 + (size * LINE - size * CAP) / 2 + size * CAP;
			for (const line of lines) {
				const lw = m(line, size) + lead;
				const x0 = el.align === 'left' ? el.x * PT : el.align === 'right' ? (el.x + el.w) * PT - lw : el.x * PT + (el.w * PT - lw) / 2;
				if (arrow) ops.push({ op: 'arrow', x: (x0 + size * 0.95) / PT, y: (base - size * 0.33) / PT, size });
				const x = x0 + lead;
				const [px, py] = el.rot ? turn(x / PT, base / PT, cx, cy, el.rot) : [x / PT, base / PT];
				ops.push({ op: 'text', x: px, y: py, size, font: el.font, weight: el.weight, rot: el.rot, text: line, ...(el.white ? { white: true } : {}) });
				base += size * LINE;
			}
		}
	});
	return ops;
}

/** The worst a text box does across several items (the sample, the longest name…), for the "too big" flag. */
export function worstFits(template: Template, items: LabelData[], measure: Measure): Map<number, Fit> {
	const rank = { ok: 0, shrunk: 1, over: 2 };
	const worst = new Map<number, Fit>();
	for (const item of items) {
		const fits: Fit[] = [];
		layout(template, item, measure, fits);
		for (const f of fits) {
			const w = worst.get(f.i);
			if (!w || rank[f.state] > rank[w.state] || (f.state === w.state && f.size < w.size)) worst.set(f.i, f);
		}
	}
	return worst;
}

/**
 * What a template can't do well on this stock, for the stocks page and the designer.
 * @param template What is drawn.
 * @param stock The label's size, its thinnest bar and its printer's dots.
 * @returns Each in plain words; empty when there is nothing to say.
 */
export function templateWarnings(template: Template, stock: Size): string[] {
	const out: string[] = [];
	const qrs = template.elements.filter((e): e is QrEl => e.type === 'qr'), codes = template.elements.filter((e) => e.type === 'qr' || e.type === 'stripes');
	if (!codes.length) out.push('There is no QR code on this label, so it can’t be scanned.');
	else if (!qrs.length) out.push('Only a hand scanner reads stripes for sure: many phones can’t. Add a QR code beside them if people here scan with a phone.');
	for (const q of qrs) if (q.size < 0.3) out.push(`The QR code is ${trimIn(q.size)}″ across. Under 0.3″ it may not scan from a thermal label.`);
	for (const c of codes) {
		const q = elBox(c), on = template.elements.some((e) => { const b = elBox(e); return e !== c && !(e.type === 'box' && !e.fill) && Math.min(b.x + b.w, q.x + q.w) - Math.max(b.x, q.x) > 0.02 && Math.min(b.y + b.h, q.y + q.h) - Math.max(b.y, q.y) > 0.02; });
		if (on) out.push(`Something stands on the ${c.type === 'qr' ? 'QR code' : 'stripes'}. Move it off, or a scanner may not read the label.`);
	}
	for (const e of template.elements) {
		const b = elBox(e);
		if (b.x < -0.001 || b.y < -0.001 || b.x + b.w > stock.w + 0.001 || b.y + b.h > stock.h + 0.001) out.push('Something runs off the edge of the label.');
	}
	return [...new Set(out)];
}
