// Signing an agreement at the counter, shared by every agreement plugin (pure, unit-tested). An agreement's text is
// sections: a line starting "## " opens one, the lines after it are its body. The borrower ticks each section,
// types their name, and draws a signature (or says they can't draw). Nothing here touches the database.

/** One part of an agreement, agreed to on its own. */
export interface Section { heading: string; body: string }

/**
 * Split an agreement's text into sections. Text before the first heading becomes an untitled first section.
 * @param text The agreement as typed in Settings.
 * @returns In order. Empty when nothing was typed.
 */
export function sectionsOf(text: string): Section[] {
	const out: Section[] = [];
	let cur: Section | null = null;
	for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
		const m = /^##\s+(.+?)\s*$/.exec(raw);
		if (m) {
			if (cur) out.push(cur);
			cur = { heading: m[1], body: '' };
		} else {
			if (!cur) {
				if (!raw.trim()) continue;
				cur = { heading: '', body: '' };
			}
			cur.body += (cur.body ? '\n' : '') + raw;
		}
	}
	if (cur) out.push(cur);
	return out.map((x) => ({ heading: x.heading.slice(0, 120), body: x.body.trim() })).filter((x) => x.heading || x.body);
}

/** Problems with an agreement's text as an admin writes it, or null. */
export function textProblem(text: string): string | null {
	const t = text.trim();
	if (!t) return 'Write the agreement first: at least one section.';
	if (t.length > 20000) return 'That agreement is too long: keep it under 20,000 characters.';
	const s = sectionsOf(t);
	if (s.length === 0) return 'Write the agreement first: at least one section.';
	if (s.length > 20) return 'Keep it to 20 sections or fewer: each one is a tick for the borrower.';
	if (s.some((x) => !x.heading)) return 'Start each section with a heading line, like “## Taking care of the gear”.';
	return null;
}

/** A drawn signature is a PNG as a data URL, at most this many bytes once decoded. */
export const SIGNATURE_MAX_BYTES = 150_000;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A data URL that really is a PNG under the size limit, or null. */
export function cleanDrawing(v: unknown): string | null {
	if (typeof v !== 'string') return null;
	const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(v);
	if (!m) return null;
	if (m[1].length > Math.ceil((SIGNATURE_MAX_BYTES * 4) / 3) + 4) return null;
	const bytes = Buffer.from(m[1], 'base64');
	if (bytes.length < 60 || bytes.length > SIGNATURE_MAX_BYTES) return null;
	return PNG.every((b, i) => bytes[i] === b) ? v : null;
}

/** A signature as it was given: the typed name, the drawing if there is one, and how many parts were ticked. */
export interface SignatureInput { name: string; drawing: string | null; noDraw: boolean; ticks: number }
/** A signature that counts, or what is missing, with what was already given so nobody starts again. */
export type SignatureRead = { ok: true; value: SignatureInput } | { ok: false; errors: Record<string, string>; kept: { name: string; ticked: number[]; drawing: string | null; noDraw: boolean } };

/**
 * Read the sign form: `agree_<i>` = yes for every section, `name`, and `drawing` or `no_draw` = yes.
 * @param form The posted form.
 * @param sections How many there are to agree to.
 * @param nameOnFile What the typed name has to match.
 * @returns The signature; or errors, with what was filled in so nobody has to do it twice.
 */
export function readSignature(form: FormData, sections: number, nameOnFile?: string): SignatureRead {
	const errors: Record<string, string> = {};
	const ticked: number[] = [];
	for (let i = 0; i < sections; i++) {
		if (form.get(`agree_${i}`) === 'yes') ticked.push(i);
		else errors[`agree_${i}`] = 'Tick this section to agree to it.';
	}
	const name = String(form.get('name') ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
	if (name.length < 2) errors.name = 'Type your full name.';
	else if (nameOnFile && !sameName(name, nameOnFile)) errors.name = `Type the name on this booking: ${nameOnFile}.`;
	const noDraw = form.get('no_draw') === 'yes';
	const rawDrawing = form.get('drawing');
	const drawing = noDraw ? null : cleanDrawing(rawDrawing);
	if (!noDraw && !drawing) errors.drawing = typeof rawDrawing === 'string' && rawDrawing
		? 'That drawing couldn’t be read. Draw it again, or tick “I can’t draw a signature”.'
		: 'Draw your signature in the box, or tick “I can’t draw a signature”.';
	if (Object.keys(errors).length) return { ok: false, errors, kept: { name, ticked, drawing: noDraw ? null : cleanDrawing(rawDrawing), noDraw } };
	return { ok: true, value: { name, drawing, noDraw, ticks: ticked.length } };
}

/** The typed name matches the name on file, ignoring case, accents, spaces and punctuation. */
export function sameName(a: string, b: string): boolean {
	const k = (x: string) => x.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
	return k(a) !== '' && k(a) === k(b);
}
