// Labels drawn from designs, as a PDF. The PDF and the pictures on the pages come from the same `layout()` steps, measured
// with the same font files (label-faces.ts), so what the page shows is what prints. Which design a label gets is worked
// out in label-print.ts; a label without one is drawn the built-in way on the same sheet.
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { sql } from 'kysely';
import { DEFAULT_FONT, type FontKey } from '../label-fonts.ts';
import { nearestDot } from '../label-dots.ts';
import { alike } from '../label-measure.ts';
import { layout, starterTemplate, type KitLine, type LabelData, type Measure, type Template } from '../label-template.ts';
import { gridSlots, perPage, type LabelStock } from '../label-grid.ts';
import { breathe } from './breathe.ts';
import { all, type Store } from './db.ts';
import { readFont } from './label-faces.ts';
import { sizeOf } from './label-grids.ts';
import { readLogo, readSettings } from './settings.ts';
import { drawBuiltIn, drawQr, facesOf, type Faces, type Label, type LabelFormat } from './labels.ts';

const IN = 72;
/** A first design for a format: the starting layout for its size, with the program's name where there's room. */
export const startingDesign = (g: LabelStock): Template => starterTemplate(sizeOf(g));

/** Characters the font can't draw (emoji, scripts it lacks) are left out rather than printing as boxes. */
function safe(font: PDFFont, raw: string): string {
	const text = alike(raw);
	const fk = (font as unknown as { embedder?: { font?: { hasGlyphForCodePoint?: (cp: number) => boolean } } }).embedder?.font;
	let out = '';
	let dropped = false;
	for (const ch of text) {
		const cp = ch.codePointAt(0)!;
		if (fk?.hasGlyphForCodePoint && !fk.hasGlyphForCodePoint(cp)) {
			dropped = true;
			continue;
		}
		try {
			font.encodeText(ch);
			out += ch;
		} catch {
			dropped = true;
		}
	}
	return dropped ? out.replace(/ {2,}/g, ' ').trim() : out;
}

/**
 * The fonts these designs need, put into its PDF. One that can't be read is printed in Helvetica: a label in the wrong
 * font still scans.
 */
async function templateFonts(doc: PDFDocument, designs: Iterable<Template>): Promise<{ get: (font: FontKey, weight: number) => PDFFont; measure: Measure }> {
	doc.registerFontkit(fontkit);
	const faces = new Map<string, PDFFont>();
	let fallback: PDFFont | null = null;
	for (const el of [...designs].flatMap((t) => t.elements)) {
		if (el.type !== 'text' && el.type !== 'items') continue;
		const want = el.type === 'items' ? [el.weight, el.codeWeight] : [el.weight];
		for (const weight of want) {
			if (faces.has(`${el.font}/${weight}`)) continue;
			try {
				faces.set(`${el.font}/${weight}`, await doc.embedFont(await readFont(el.font, weight), { subset: true, features: { liga: false, clig: false, dlig: false } }));
			} catch {
				fallback ??= await doc.embedFont(StandardFonts.HelveticaBold);
				faces.set(`${el.font}/${weight}`, fallback);
			}
		}
	}
	const get = (font: FontKey, weight: number) => faces.get(`${font}/${weight}`) ?? faces.get(`${DEFAULT_FONT}/700`) ?? [...faces.values()][0];
	return {
		get,
		measure: (text, font, weight, size) => {
			const f = get(font, weight);
			return f ? f.widthOfTextAtSize(safe(f, text), size) : 0;
		}
	};
}

function arrowLeft(page: PDFPage, rightX: number, midY: number, size: number) {
	const len = size * 0.9;
	const head = size * 0.38;
	const t = Math.max(0.35, size * 0.11);
	page.drawLine({ start: { x: rightX - len + head * 0.6, y: midY }, end: { x: rightX, y: midY }, thickness: t, color: rgb(0, 0, 0) });
	page.drawSvgPath(`M ${rightX - len} ${-midY} L ${rightX - len + head} ${-(midY + head * 0.8)} L ${rightX - len + head} ${-(midY - head * 0.8)} Z`, { x: 0, y: 0, color: rgb(0, 0, 0) });
}

// ── Data ──────────────────────────────────────────────────────────────────────

/** What's inside each kit, one line per item: its code and its model's name, for a kit label's list. */
export async function kitContents(codes: string[], s?: Store): Promise<Map<string, KitLine[]>> {
	const out = new Map<string, KitLine[]>();
	if (!codes.length) return out;
	const rows = await all<{ kit: string; code: string; name: string }>(
		sql`SELECT k.code AS kit, i.code, m.name FROM kits k JOIN items i ON i.kit_id = k.id AND i.status NOT IN ('retired', 'lost') JOIN models m ON m.id = i.model_id WHERE k.code IN (${sql.join(codes)}) ORDER BY lower(m.name), i.code`,
		s
	);
	for (const r of rows) {
		const list = out.get(r.kit) ?? [];
		list.push({ code: r.code, name: r.name });
		out.set(r.kit, list);
	}
	return out;
}

/**
 * What one label says, as a design reads it.
 * @param contents A kit's pieces, for a design that lists them.
 */
export const dataFor = (l: Label, program: string, contents?: KitLine[]): LabelData =>
	({ name: l.name, code: l.code, serial: l.serial ?? '', kit: l.kit ?? '', program, url: l.code, ...(l.more ? { more: l.more } : {}), ...(contents ? { contents } : {}) });

// ── The PDF ───────────────────────────────────────────────────────────────────

/** How a file of labels is made besides its designs. */
export interface PdfOptions {
	program?: string;
	/** How many places of the first sheet to leave empty. */
	skip?: number;
	/** Draws each label's edge, to hold against the real sheet. */
	outline?: boolean;
	/** What is in each kit, by its code. */
	kits?: Map<string, KitLine[]>;
	/** The built-in layout of this stock, for labels without a design. */
	builtIn?: LabelFormat | LabelStock;
	/** The built-in layout makes a line smaller before it cuts it. */
	shrink?: boolean;
}

/** The logo, when a design has a place for it. WebP can't go in a PDF, so a WebP logo is left off. */
async function logoIn(doc: PDFDocument) {
	const l = await readLogo();
	try {
		return l?.mime === 'image/png' ? await doc.embedPng(l.bytes) : l?.mime === 'image/jpeg' ? await doc.embedJpg(l.bytes) : null;
	} catch {
		return null;
	}
}

/**
 * Labels drawn from designs on a grid (a sheet, or a roll one label to a page).
 * @param labels What to print.
 * @param g The label stock: the page and where the labels are on it.
 * @param t The design, or the design of each label; null draws that one the built-in way.
 * @param opts What else there is to know.
 * @returns The file.
 */
export async function designPdf(labels: Label[], g: LabelStock, t: Template | ((l: Label) => Template | null), opts: PdfOptions = {}): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.setTitle('Labels');
	doc.setProducer('CineCheck');
	const designs = labels.map((l) => (typeof t === 'function' ? t(l) : t));
	const used = new Set(designs.filter((d): d is Template => d !== null));
	const fonts = await templateFonts(doc, used);
	const program = opts.program ?? (await readSettings()).name;
	const black = rgb(0, 0, 0), white = rgb(1, 1, 1);
	const logo = [...used].some((d) => d.elements.some((e) => e.type === 'image')) ? await logoIn(doc) : null;
	let faces: Faces | null = null;
	const slots = gridSlots(g);
	const n = perPage(g);
	const skip = n > 1 ? Math.max(0, Math.min(n - 1, Math.floor(opts.skip ?? 0))) : 0;
	let page: PDFPage | null = null;
	for (let i = 0; i < labels.length; i++) {
		await breathe();
		const slot = (i + skip) % n;
		if (!page || slot === 0) page = doc.addPage([g.pageW * IN, g.pageH * IN]);
		const at = slots[slot];
		const left = at.x * IN;
		const top = g.pageH * IN - at.y * IN;
		const l = labels[i];
		if (opts.outline) page.drawRectangle({ x: left + 0.25, y: top - g.labelH * IN + 0.25, width: g.labelW * IN - 0.5, height: g.labelH * IN - 0.5, borderWidth: 0.5, borderColor: rgb(0.6, 0.6, 0.6) });
		const design = designs[i];
		if (!design) {
			await drawBuiltIn(doc, page, (faces ??= await facesOf(doc)), l, opts.builtIn ?? g, left, top, program, opts.shrink);
			continue;
		}
		for (const op of layout(design, dataFor(l, program, opts.kits?.get(l.code)), fonts.measure)) {
			if (op.op === 'qr') drawQr(page, op.url, { x: at.x + op.x, y: at.y + op.y, size: op.size }, g.pageH, op.dpi);
			else if (op.op === 'box') page.drawRectangle({ x: left + op.x * IN, y: top - (op.y + op.h) * IN, width: op.w * IN, height: op.h * IN, ...(op.fill ? { color: black } : { borderWidth: op.stroke, borderColor: black }) });
			else if (op.op === 'bars') {
				// All of them move together, onto the page's dots.
				const first = op.bars[0], dx = nearestDot(at.x + first.x, g.dpi) - at.x - first.x, dy = nearestDot(at.y + first.y, g.dpi) - at.y - first.y;
				for (const b of op.bars) page.drawRectangle({ x: left + (b.x + dx) * IN, y: top - (b.y + dy + b.h) * IN, width: b.w * IN, height: b.h * IN, color: black });
			}
			else if (op.op === 'arrow') arrowLeft(page, left + op.x * IN, top - op.y * IN, op.size);
			else if (op.op === 'image') {
				if (logo) {
					const k = Math.min((op.w * IN) / logo.width, (op.h * IN) / logo.height);
					page.drawImage(logo, {
						x: left + op.x * IN + (op.w * IN - logo.width * k) / 2, y: top - (op.y + op.h) * IN + (op.h * IN - logo.height * k) / 2,
						width: logo.width * k, height: logo.height * k
					});
				}
			} else {
				const font = fonts.get(op.font, op.weight);
				const text = safe(font, op.text);
				if (text) page.drawText(text, { x: left + op.x * IN, y: top - op.y * IN, size: op.size, font, color: op.white ? white : black, rotate: degrees(op.rot) });
			}
		}
	}
	if (labels.length === 0) doc.addPage([g.pageW * IN, g.pageH * IN]);
	return doc.save();
}
