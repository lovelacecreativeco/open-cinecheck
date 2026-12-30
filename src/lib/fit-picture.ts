// Making a picture fit before it is sent, in the browser (the server has no way to shrink one): a phone photo or a copied
// product shot is often over the 3 MB a picture of gear may be. One that already fits goes as it is.
import { HEIC_WORDS, isHeic } from './images';

/** The most the server takes, and how large a picture that is made again gets. */
export const FITS = 3 * 1024 * 1024;
const SIDE = 2000;
/** A PNG over this is nearly always a photo that was copied: as a JPEG it is a tenth the size. */
const PNG_FINE = 700 * 1024;

/** The kinds the server takes. */
const KINDS = ['image/jpeg', 'image/png', 'image/webp'];
/** Over this it isn't opened at all: a phone would run out of memory. */
const TOO_BIG = 80 * 1024 * 1024;
/** How long a picture may take to open. */
const WAIT = 15_000;

/** The size a picture is drawn at so neither side is over `side`, its shape kept. */
export function within(w: number, h: number, side = SIDE): { w: number; h: number } {
	const by = Math.min(1, side / Math.max(w, h));
	return { w: Math.max(1, Math.round(w * by)), h: Math.max(1, Math.round(h * by)) };
}
/** Whether it can go as it is: a kind the server takes, small enough. */
export const goesAsIs = (type: string, size: number, w: number, h: number, max = FITS, types: string[] = KINDS) =>
	size <= max && w <= 6000 && h <= 6000 && types.includes(type) && (type === 'image/jpeg' || type === 'image/webp' || (type === 'image/png' && size <= PNG_FINE));

/** A picture made small enough to send, and its size. */
export interface Fitted { file: File; w: number; h: number }
/** A picture open in memory, to draw. */
interface Open { from: ImageBitmap | HTMLImageElement; w: number; h: number; close: () => void }
const inTime = <T>(p: Promise<T>) => {
	let t: ReturnType<typeof setTimeout>;
	return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error('slow')), WAIT); })]).finally(() => clearTimeout(t));
};
/** Opens it the right way up, or null. Safari reads some photos (HEIC) as a picture on a page that it won't open the other way. */
async function open(given: Blob): Promise<Open | null> {
	if (given.size > TOO_BIG) return null;
	try {
		const map = await inTime(createImageBitmap(given));
		return { from: map, w: map.width, h: map.height, close: () => map.close() };
	} catch { /* The other way, then. */ }
	const url = URL.createObjectURL(given), img = new Image();
	try {
		img.src = url;
		await inTime(img.decode());
		return img.naturalWidth ? { from: img, w: img.naturalWidth, h: img.naturalHeight, close: () => URL.revokeObjectURL(url) } : null;
	} catch {
		URL.revokeObjectURL(url);
		return null;
	}
}
/**
 * What to say when a picture can't be read here.
 * @param given The file.
 * @returns Whether it is an iPhone's HEIC, and the words for it.
 */
export async function unread(given: Blob): Promise<{ heic: boolean; words: string }> {
	const heic = isHeic(new Uint8Array(await given.slice(0, 12).arrayBuffer()));
	return { heic, words: heic ? HEIC_WORDS : 'That couldn’t be read as a picture. Try another, or save it as a JPEG first.' };
}

/**
 * The picture, ready to send; null when this browser can't read it as one.
 * @param given The file chosen, or a picture pasted.
 * @param how The most bytes it may be, and the kinds the server takes there.
 * @returns The file to send, which is the same one when it fits already, with its width and height.
 */
export async function fitPicture(given: Blob, how: { max?: number; types?: string[] } = {}): Promise<Fitted | null> {
	const max = how.max ?? FITS, map = await open(given);
	if (!map) return null;
	const called = given instanceof File ? given.name.replace(/\.[^.]*$/, '') || 'picture' : 'picture';
	const named = (b: Blob, ext: string) => new File([b], `${called}.${ext}`, { type: b.type });
	try {
		if (goesAsIs(given.type, given.size, map.w, map.h, max, how.types)) return { file: given instanceof File ? given : named(given, given.type.split('/')[1]), w: map.w, h: map.h };
		const at = within(map.w, map.h), canvas = document.createElement('canvas');
		canvas.width = at.w;
		canvas.height = at.h;
		const on = canvas.getContext('2d')!;
		// A JPEG has no see-through: white behind it, as shops show gear.
		on.fillStyle = '#fff';
		on.fillRect(0, 0, at.w, at.h);
		on.imageSmoothingQuality = 'high';
		on.drawImage(map.from, 0, 0, at.w, at.h);
		for (const q of [0.9, 0.8, 0.6]) {
			const b = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', q));
			if (b && b.size <= max) return { file: named(b, 'jpg'), ...at };
		}
		return null;
	} finally {
		map.close();
	}
}

/** Where a copied picture says it is from, out of the HTML that came with it: a web address, but not a search engine's own
 *  small copy, or ''. */
export function copiedFrom(html: string): string {
	const src = /<img\b[^>]*\bsrc\s*=\s*["']?(https:\/\/[^"'\s>]+)/i.exec(html.slice(0, 20_000))?.[1]?.replace(/&amp;/g, '&') ?? '';
	if (!src || src.length > 2000 || !URL.canParse(src)) return '';
	return /(^|\.)(gstatic|googleusercontent|google|bing|brave|duckduckgo)\.[a-z.]+$/i.test(new URL(src).hostname) ? '' : src;
}
