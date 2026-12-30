// The words a PDF made by pdf-lib draws, page by page, for tests. pdf-lib writes embedded fonts as glyph ids with a
// ToUnicode map, so the words are read back through that map. Not a general PDF reader: enough for this app's own
// PDFs (one text show per drawText, `<hex> Tj` or `(text) Tj`).
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream } from 'pdf-lib';

const bytes = (s: PDFStream) => (s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : (s as unknown as { getContents(): Uint8Array }).getContents());
const text = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const utf16 = (hex: string) => {
	let out = '';
	for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
	return out;
};

/** A ToUnicode CMap: glyph code (hex) → characters. */
function cmap(src: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const block of src.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(m[1].toLowerCase(), utf16(m[2]));
	for (const block of src.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
		for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
			const lo = parseInt(m[1], 16);
			const hi = parseInt(m[2], 16);
			const w = m[1].length;
			const list = m[4] ? [...m[4].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => utf16(x[1])) : null;
			for (let c = lo; c <= hi; c++) {
				const key = c.toString(16).padStart(w, '0');
				if (list) map.set(key, list[c - lo] ?? '');
				else {
					const start = parseInt(m[3]!, 16) + (c - lo);
					map.set(key, String.fromCharCode(start));
				}
			}
		}
	}
	return map;
}

/** Words and where they begin, in points from the page's bottom left corner. */
export interface Placed { text: string; x: number; y: number }
/** Each page's text shows, in the order drawn. */
export const pdfText = async (buf: Uint8Array | Buffer): Promise<string[][]> => (await shows(buf)).map((p) => p.map((t) => t.text));
/** The first page's words with their places. */
export const pdfPlaces = async (buf: Uint8Array | Buffer): Promise<Placed[]> => (await shows(buf))[0];

async function shows(buf: Uint8Array | Buffer): Promise<Placed[][]> {
	const doc = await PDFDocument.load(buf);
	const ctx = doc.context;
	const look = <T>(v: unknown): T => (v instanceof PDFRef ? ctx.lookup(v) : v) as T;
	return doc.getPages().map((page) => {
		const fonts = new Map<string, { map: Map<string, string> | null; width: number }>();
		const fontDict = look<PDFDict | undefined>(page.node.Resources()?.get(PDFName.of('Font')));
		for (const [name, ref] of fontDict?.entries() ?? []) {
			const f = look<PDFDict>(ref);
			const tu = look<PDFStream | undefined>(f.get(PDFName.of('ToUnicode')));
			const map = tu ? cmap(text(bytes(tu))) : null;
			const width = map && map.size ? [...map.keys()][0].length : 2;
			fonts.set(name.asString(), { map, width });
		}
		const contents = look<PDFStream | PDFArray>(page.node.get(PDFName.of('Contents')));
		const streams = contents instanceof PDFArray ? contents.asArray().map((r) => look<PDFStream>(r)) : [contents];
		const src = streams.map((s) => text(bytes(s))).join('\n');
		const out: Placed[] = [];
		let x = 0, y = 0;
		let font: { map: Map<string, string> | null; width: number } | undefined;
		for (const m of src.matchAll(/(\/[^\s/]+)\s+[\d.]+\s+Tf|<([0-9a-fA-F]*)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj|(-?[\d.]+)\s+(-?[\d.]+)\s+Tm/g)) {
			if (m[1]) font = fonts.get(m[1]);
			else if (m[4] !== undefined) [x, y] = [Number(m[4]), Number(m[5])];
			else if (m[2] !== undefined) {
				const hex = m[2].toLowerCase();
				let s = '';
				const w = font?.width ?? 4;
				// A standard font (Helvetica) has no ToUnicode map: its codes are WinAnsi bytes, the same as Latin-1 for letters.
				if (!font?.map?.size) for (let i = 0; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
				else for (let i = 0; i < hex.length; i += w) s += font.map.get(hex.slice(i, i + w)) ?? '';
				out.push({ text: s, x, y });
			} else out.push({ text: m[3].replace(/\\(.)/g, '$1'), x, y });
		}
		return out;
	});
}
