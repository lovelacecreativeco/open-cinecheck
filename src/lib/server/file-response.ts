// How a plugin's file goes to the browser: text (CSV, JSON, XML, an iCalendar feed), a PDF or a picture. A PDF may
// open in the browser's viewer (`inline`) when asked and a picture always does; everything else downloads. The type
// is from a fixed list, never what a plugin says.
import type { PluginFileOut } from '../plugin-api.ts';
import { XLSX_TYPE } from './xlsx.ts';

const TEXT = /^(text\/csv|text\/plain|text\/calendar|application\/json|application\/xml)$/;
/**
 * A PDF the program itself made, open in the browser's own viewer to print from. Nothing keeps a copy on the way.
 * @param name The name it is saved under.
 */
export const pdfResponse = (pdf: Uint8Array, name: string) => new Response(pdf as BodyInit, {
	headers: {
		'content-type': 'application/pdf', 'content-disposition': `inline; filename="${name}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'
	}
});
const IMAGE = /^image\/(jpeg|png|webp)$/;

/**
 * Answers with a plugin's file. Only the types named above go out as they are; anything else goes out as plain text,
 * so a plugin can't serve a page or a script from this site.
 * @param out What the plugin answered: the file and its type.
 * @param name The name it is saved under.
 * @param inline Show it in the browser (a PDF, a picture) and don't save it.
 * @returns The answer, with headers that keep a browser from guessing another type.
 */
export function fileResponse(out: PluginFileOut, name: string, inline = false): Response {
	// A CSV made as bytes keeps its mark (so Excel reads accents right).
	const bytes = out.body instanceof Uint8Array, text = TEXT.test(out.type);
	const pdf = out.type === 'application/pdf' && bytes;
	const image = IMAGE.test(out.type) && bytes;
	// Any other file, as it is, to save: a browser never opens these bytes.
	const raw = (out.type === 'application/octet-stream' || out.type === XLSX_TYPE) && bytes;
	const type = pdf || image || raw ? out.type : `${text ? out.type : 'text/plain'}; charset=utf-8`;
	const body = pdf || image || raw || (text && bytes) ? (out.body as Uint8Array) : typeof out.body === 'string' ? out.body : new TextDecoder().decode(out.body);
	return new Response(body as BodyInit, {
		headers: {
			'content-type': type,
			'content-disposition': `${image || (pdf && inline) ? 'inline' : 'attachment'}; filename="${name}"`,
			// A picture whose address carries a hash of its bytes never changes there: kept a year.
			// A staff picture at a fixed address (a damage photo): this browser only, for an hour, never a shared cache.
			'cache-control': image && out.cache === 'long' ? 'public, max-age=31536000, immutable' : image && out.cache === 'private' ? 'private, max-age=3600' : 'no-store',
			'x-content-type-options': 'nosniff',
			'referrer-policy': 'no-referrer',
			...(image ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'cross-origin-resource-policy': 'same-origin' } : {})
		}
	});
}
