// The label fonts' files: read once, put into a PDF, and asked how wide a letter is and whether they have it.
import fontkit from '@pdf-lib/fontkit';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { LABEL_FONTS, fontFile, type FontKey } from '../label-fonts.ts';
import { alike, type Widths } from '../label-measure.ts';
import type { Measure } from '../label-template.ts';

const fontBytes = new Map<string, Promise<Buffer>>();
/** A font's file, read once. A read that failed is tried again the next time. */
export function readFont(font: FontKey, weight: number): Promise<Buffer> {
	const key = `${font}/${weight}`;
	let p = fontBytes.get(key);
	if (!p) {
		p = readFile(createRequire(import.meta.url).resolve(fontFile(font, weight)));
		fontBytes.set(key, p);
		p.catch(() => fontBytes.delete(key));
	}
	return p;
}

interface Face { unitsPerEm: number; hasGlyphForCodePoint(cp: number): boolean; glyphForCodePoint(cp: number): { advanceWidth: number } }
/** What the program asks of the fonts without making a PDF. */
export interface Faces {
	measure: Measure;
	/** Whether a font can draw all of a text. */
	draws(font: FontKey, weight: number, text: string): boolean;
}
let loaded: Promise<Faces> | null = null;
/**
 * Every label font, ready to measure with. The widths are the PDF's own.
 * @returns A face whose file can't be read measures as Helvetica nearly does, and draws nothing unusual.
 */
export function labelFaces(): Promise<Faces> {
	loaded ??= (async () => {
		const faces = new Map<string, { face: Face; widths: Map<string, number> }>();
		await Promise.all(
			(Object.keys(LABEL_FONTS) as FontKey[]).flatMap((font) => LABEL_FONTS[font].weights.map(async (weight) => {
				try {
					faces.set(`${font}/${weight}`, { face: fontkit.create(await readFont(font, weight)) as unknown as Face, widths: new Map() });
				} catch {
					/* measured by its length */
				}
			}))
		);
		return {
			measure: (text, font, weight, size) => {
				const f = faces.get(`${font}/${weight}`);
				if (!f) return text.length * size * 0.55;
				let sum = 0;
				for (const ch of alike(text)) {
					let w = f.widths.get(ch);
					if (w === undefined) f.widths.set(ch, (w = f.face.hasGlyphForCodePoint(ch.codePointAt(0)!) ? f.face.glyphForCodePoint(ch.codePointAt(0)!).advanceWidth / f.face.unitsPerEm : 0));
					sum += w;
				}
				return sum * size;
			},
			draws: (font, weight, text) => {
				const f = faces.get(`${font}/${weight}`);
				return !f || [...alike(text)].every((ch) => f.face.hasGlyphForCodePoint(ch.codePointAt(0)!));
			}
		};
	})();
	loaded.catch(() => (loaded = null));
	return loaded;
}

const WIDTH_CHARS = (() => {
	const cps: number[] = [];
	for (let c = 32; c < 127; c++) cps.push(c);
	for (let c = 160; c < 384; c++) cps.push(c);
	cps.push(0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x2032, 0x2033, 0x2122);
	return cps;
})();
let widthCache: Promise<Widths> | null = null;
/**
 * How wide each letter of each font is, so the designer in the browser breaks lines where the printer will.
 * @returns By font and weight, then by letter. Worked out once.
 */
export function labelFontWidths(): Promise<Widths> {
	widthCache ??= (async () => {
		const out: Widths = {};
		for (const font of Object.keys(LABEL_FONTS) as FontKey[]) {
			for (const weight of LABEL_FONTS[font].weights) {
				try {
					const f = fontkit.create(await readFont(font, weight)) as unknown as Face;
					const table: Record<string, number> = {};
					for (const cp of WIDTH_CHARS) if (f.hasGlyphForCodePoint(cp)) table[String.fromCodePoint(cp)] = Math.round((f.glyphForCodePoint(cp).advanceWidth / f.unitsPerEm) * 10000) / 10000;
					out[`${font}/${weight}`] = table;
				} catch {
					/* the designer falls back to the browser's own measure for this face */
				}
			}
		}
		return out;
	})();
	widthCache.catch(() => (widthCache = null));
	return widthCache;
}
