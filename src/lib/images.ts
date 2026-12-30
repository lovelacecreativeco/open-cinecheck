// Pictures people upload, checked by their bytes: JPEG, PNG or WebP, and how big they are. Shared by the shop's
// product photos (storefront) and damage photos on an incident (incidents).

/**
 * A picture's type and size from its first bytes (never what the browser says): JPEG, PNG or WebP.
 * @param b The file. Only its first bytes are read.
 * @returns Its type, the ending its name should have and its size in pixels; null for anything else.
 */
export function sniffImage(b: Uint8Array): { type: 'image/jpeg' | 'image/png' | 'image/webp'; ext: string; w: number; h: number } | null {
	if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
		const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
		return { type: 'image/png', ext: 'png', w: v.getUint32(16), h: v.getUint32(20) };
	}
	if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
		let i = 2;
		while (i + 9 < b.length) {
			if (b[i] !== 0xff) return null;
			const marker = b[i + 1];
			const len = (b[i + 2] << 8) | b[i + 3];
			// Start of frame (baseline, progressive …), not the huffman/arith markers C4, C8, CC.
			if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'image/jpeg', ext: 'jpg', h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
			if (len < 2) return null;
			i += 2 + len;
		}
		return null;
	}
	if (b.length >= 30 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') {
		const kind = String.fromCharCode(...b.slice(12, 16));
		if (kind === 'VP8X') return { type: 'image/webp', ext: 'webp', w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
		if (kind === 'VP8 ') return { type: 'image/webp', ext: 'webp', w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff };
		if (kind === 'VP8L') {
			const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
			return { type: 'image/webp', ext: 'webp', w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
		}
	}
	return null;
}

/** What to do with an iPhone's own kind of photo. An iPhone turns it into a JPEG by itself when it is chosen there. */
export const HEIC_WORDS = 'That is an iPhone photo saved as HEIC, which can’t be used as it is. Add it from the iPhone itself, or save it as a JPEG first.';
/**
 * Whether a file is a HEIC or HEIF photo, by its first bytes.
 * @param b The file. Only its first bytes are read.
 */
export function isHeic(b: Uint8Array): boolean {
	return b.length >= 12 && at4(b, 4) === 'ftyp' && ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'].includes(at4(b, 8));
}
/**
 * Why a file that isn't one of the kinds asked for can't be kept.
 * @param b The file.
 * @param otherwise What to say when nothing more is known about it.
 * @returns A sentence.
 */
export const wrongKind = (b: Uint8Array, otherwise: string) => (isHeic(b) ? HEIC_WORDS : otherwise);

const at4 = (b: Uint8Array, i: number) => String.fromCharCode(...b.slice(i, i + 4));
/** Which way up a photo is (Exif orientation, 2 to 8), read from its Exif block; 1 when it doesn't say. */
function turned(tiff: Uint8Array): number {
	if (tiff.length < 14) return 1;
	const v = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength), little = tiff[0] === 0x49;
	const start = v.getUint32(4, little);
	if (start + 2 > tiff.length) return 1;
	const n = v.getUint16(start, little);
	for (let i = 0, p = start + 2; i < n && p + 12 <= tiff.length; i++, p += 12)
		if (v.getUint16(p, little) === 0x0112) {
			const o = v.getUint16(p + 8, little);
			return o >= 1 && o <= 8 ? o : 1;
		}
	return 1;
}
/** An Exif block that says which way up the photo is and nothing else. */
const onlyTurned = (o: number) => [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0];

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);
const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
/**
 * The picture without what a camera hides in it: where and when it was taken, the phone, its owner's name, a small
 * earlier version, a film clip after the end. Only the parts that draw it are kept (an allowlist), and which way up it
 * is. For every picture anyone can open; a damaged one is kept as far as it can be read.
 * @param b A JPEG, PNG or WebP file.
 * @returns A new file, or the same one when it is none of these.
 */
export function plainPicture(b: Uint8Array): Uint8Array {
	const kind = sniffImage(b)?.type;
	const out: Uint8Array[] = [];
	const keep = (from: number, to: number) => void out.push(b.subarray(from, Math.min(to, b.length)));
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (kind === 'image/png') {
		keep(0, 8);
		for (let i = 8; i + 8 <= b.length; ) {
			const name = at4(b, i + 4), end = i + 12 + v.getUint32(i);
			if (PNG_KEEP.has(name)) keep(i, end);
			if (name === 'IEND') break;
			i = end;
		}
	} else if (kind === 'image/jpeg') {
		keep(0, 2);
		const kept: Uint8Array[] = [];
		let o = 1;
		for (let i = 2; i + 2 <= b.length && b[i] === 0xff; ) {
			const m = b[i + 1];
			if (m === 0xff) { i++; continue; } // padding
			if (m === 0xd9) kept.push(b.subarray(i, i + 2));
			if (m === 0xd9 || i + 4 > b.length) break;
			let end = i + 2 + v.getUint16(i + 2);
			if (m === 0xe1 && at4(b, i + 4) === 'Exif') o = turned(b.subarray(i + 10, end));
			// The scan's own data runs to the next marker that isn't a restart or a stuffed zero.
			if (m === 0xda) while (end < b.length && !(b[end] === 0xff && end + 1 < b.length && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
			const app = m >= 0xe0 && m <= 0xef;
			const word = at4(b, i + 4);
			// Kept beside what draws it: the JFIF and Adobe headers and the color profile. Never a comment (FE).
			if ((!app && m !== 0xfe) || (m === 0xe0 && word === 'JFIF') || (m === 0xe2 && word === 'ICC_') || (m === 0xee && word === 'Adob')) kept.push(b.subarray(i, Math.min(end, b.length)));
			i = end;
		}
		if (o !== 1) {
			const t = onlyTurned(o);
			out.push(Uint8Array.from([0xff, 0xe1, 0, t.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0, ...t]));
		}
		out.push(...kept);
	} else if (kind === 'image/webp') {
		for (let i = 12; i + 8 <= b.length; ) {
			const name = at4(b, i), size = v.getUint32(i + 4, true), end = i + 8 + size + (size & 1);
			if (name === 'VP8X') {
				const x = b.slice(i, end);
				x[8] &= ~0x0c; // it no longer holds Exif (8) or XMP (4)
				out.push(x);
			} else if (WEBP_KEEP.has(name)) keep(i, end);
			i = end;
		}
		const size = 4 + out.reduce((n, p) => n + p.length, 0);
		out.unshift(Uint8Array.from([0x52, 0x49, 0x46, 0x46, size & 255, (size >> 8) & 255, (size >> 16) & 255, size >>> 24, 0x57, 0x45, 0x42, 0x50]));
	} else return b;
	const all = new Uint8Array(out.reduce((n, p) => n + p.length, 0));
	let i = 0;
	for (const p of out) { all.set(p, i); i += p.length; }
	return all;
}

const MB = 1024 * 1024;
/** The largest form post the server takes, in bytes: BODY_SIZE_LIMIT read the way the Node adapter reads it ("512K",
 *  "25M", "1G", plain bytes; unset is the adapter's 512K). null when there is no limit ("Infinity"). Several photos
 *  in one post must fit under it together, so a form's hint says it. */
export function bodyLimitBytes(text: string | undefined = globalThis.process?.env?.BODY_SIZE_LIMIT): number | null {
	const v = String(text ?? '512K').trim() || '512K';
	if (/^infinity$/i.test(v)) return null;
	const unit = ({ K: 1024, M: MB, G: 1024 * MB } as Record<string, number>)[v.slice(-1).toUpperCase()] ?? 1;
	const n = Number(unit === 1 ? v : v.slice(0, -1)) * unit;
	return Number.isFinite(n) && n > 0 ? n : 512 * 1024;
}
/** Bytes in words: "10 MB", "512 KB". */
export const bytesWords = (n: number) => (n >= MB ? `${Math.floor((n / MB) * 10) / 10} MB` : `${Math.max(1, Math.floor(n / 1024))} KB`);
