// The pure half of the Terms plugin: where a terms document can print, its placeholders and how they fill.
export const PLACES = [
	{ value: 'invoice', label: 'Invoices' },
	{ value: 'quote', label: 'Quotes' },
	{ value: 'credit-note', label: 'Credit notes and refunds' },
	{ value: 'checkout-record', label: 'Signed checkout agreements' },
	{ value: 'user-agreement-record', label: 'Signed user agreements' }
] as const;
export type Place = (typeof PLACES)[number]['value'];
export const PLACE_KEYS = PLACES.map((p) => p.value) as string[];

/** What a terms document may say in double braces. Anything else is left out (an unknown name prints nothing). */
export const PLACEHOLDERS: Array<{ key: string; what: string }> = [
	{ key: 'business', what: 'your program’s name' },
	{ key: 'program', what: 'your program’s name (the same as {{business}})' },
	{ key: 'borrower', what: 'the name of the borrower the document is for' },
	{ key: 'number', what: 'the document’s own number (INV-2026-0042, Booking #12)' },
	{ key: 'booking', what: 'the booking it is about (Booking #12), where there is one' },
	{ key: 'invoice', what: 'the invoice’s number (INV-2026-0042) on an invoice or credit note' },
	{ key: 'due', what: 'the invoice’s due date; blank on other documents' },
	{ key: 'title', what: 'the document’s title (Invoice, Quote)' },
	{ key: 'date', what: 'the document’s date: the day it was issued, sent or signed (today on a draft)' }
];
const KNOWN = new Set(PLACEHOLDERS.map((p) => p.key));
/** A placeholder that falls back to another's value when the document doesn't give its own. */
const ALIAS: Record<string, string> = { program: 'business' };

export const BODY_MAX = 6000;
export const TITLE_MAX = 120;

const EMPTY = '\u0000';
/** Fill `{{name}}` from `values`; unknown names and empty values print nothing, and take the comma or space that
 *  joined them with them ("on Q-7, {{booking}}, dated" with no booking reads "on Q-7, dated", never "on Q-7, , dated"). */
export function fillTerms(text: string, values: Record<string, string>): string {
	const marked = text.replace(/\u0000/g, '').replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, k: string) => {
		const key = k.toLowerCase();
		if (!KNOWN.has(key)) return EMPTY;
		return (values[key] || (ALIAS[key] ? values[ALIAS[key]] ?? '' : '')).replace(/\u0000/g, '') || EMPTY;
	});
	return marked
		.replace(/[ \t]*[,;][ \t]*\u0000(?=[ \t]*[,;])/g, '') // "a, E, b" → "a, b"
		.replace(/(^|[(\n])[ \t]*\u0000[ \t]*[,;:][ \t]*/g, '$1') // "E, then" at a line's start → "then"
		.replace(/[ \t]*[,;:][ \t]*\u0000(?=[ \t]*([.!?)\n]|$))/g, '') // "for a, E." → "for a."
		.replace(/[ \t]*\(\s*\u0000\s*\)/g, '') // "(E)" → ""
		.replace(/[ \t]+\u0000(?=[ \t])/g, '') // "for E today" → "for today"
		.replace(/[ \t]+\u0000(?=[.,;:!?])/g, '') // "Hi E, welcome" → "Hi, welcome"
		.replace(/\u0000/g, '');
}

/** Names in the text that aren't placeholders, so the editor can say so before saving. */
export function unknownPlaceholders(text: string): string[] {
	return [...new Set([...text.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase()).filter((k) => !KNOWN.has(k)))];
}

/** What each signed agreement fills in. Anything else prints nothing there (“pays {{invoice}} by
 *  {{due}}” read “pays by” on the page a borrower signs). Kept beside the two agreement plugins’ fills. */
export const FILLED_ON: Partial<Record<Place, string[]>> = {
	'checkout-record': ['business', 'program', 'date', 'title', 'number', 'borrower', 'booking'],
	'user-agreement-record': ['business', 'program', 'date', 'title', 'borrower']
};
/** Placeholders the text uses that are blank on a signed agreement it is ticked for, with where: the editor warns. */
export function blankOnAgreements(text: string, places: string[]): Array<{ key: string; places: string[] }> {
	const used = [...new Set([...text.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase()).filter((k) => KNOWN.has(k)))];
	const out: Array<{ key: string; places: string[] }> = [];
	for (const key of used) {
		const where = places.filter((p) => FILLED_ON[p as Place] && !FILLED_ON[p as Place]!.includes(key));
		if (where.length) out.push({ key, places: where });
	}
	return out;
}
/** The editor's warning, or null when nothing is blank. */
export function blankWarning(text: string, places: string[]): string | null {
	const blank = blankOnAgreements(text, places);
	if (!blank.length) return null;
	const label = (p: string) => PLACES.find((x) => x.value === p)?.label.toLowerCase() ?? p;
	const said = blank.map((b) => `{{${b.key}}} prints nothing on ${b.places.map(label).join(' and ')}`).join('; ');
	return `${said}. Reword those parts, or untick the agreements for these terms.`;
}

export interface TermsInput { title: string; body: string; places: string[] }
export function readTerms(form: FormData): { ok: true; value: TermsInput } | { ok: false; errors: Record<string, string>; values: Record<string, string> } {
	const title = String(form.get('title') ?? '').replace(/\s+/g, ' ').trim();
	const body = String(form.get('body') ?? '').replace(/\r\n?/g, '\n').trim();
	const places = PLACE_KEYS.filter((k) => form.get(`place_${k}`) === 'yes' || form.get(`place_${k}`) === 'on');
	const errors: Record<string, string> = {};
	if (title.length < 2) errors.title = 'Give it a heading, like “Rental terms”.';
	if (title.length > TITLE_MAX) errors.title = `Keep the heading under ${TITLE_MAX} characters.`;
	if (body.length < 3) errors.body = 'Write the terms.';
	if (body.length > BODY_MAX) errors.body = `Keep it under ${BODY_MAX} characters (it has ${body.length}).`;
	const bad = unknownPlaceholders(body);
	if (bad.length) errors.body = `{{${bad[0]}}} isn’t a placeholder. Use one of: ${PLACEHOLDERS.map((p) => `{{${p.key}}}`).join(', ')}.`;
	if (Object.keys(errors).length) return { ok: false, errors, values: { title, body } };
	return { ok: true, value: { title, body, places } };
}

// ---------- which version applies to a record ----------

export interface DocRow { id: number; created_at: string; removed_at: string | null }
export interface VersionRow { doc_id: number; version: number; title: string; body: string; places: string; created_at: string }

const time = (iso: string) => new Date(iso).getTime();
export const placesIn = (places: string): string[] => {
	try {
		const p = JSON.parse(places);
		return Array.isArray(p) ? p.filter((x) => PLACE_KEYS.includes(x)) : [];
	} catch {
		return [];
	}
};

/** The terms that applied to a document of `kind` made at `at`: each document that existed then and wasn't removed
 *  yet, at the newest version saved by then, when that version printed on this kind. Oldest document first. A record
 *  fixed before any terms were written (or before this kind was ticked) gets none. */
export function inForce(docs: DocRow[], versions: VersionRow[], kind: string, at: string): VersionRow[] {
	const t = time(at);
	if (!Number.isFinite(t)) return [];
	const out: VersionRow[] = [];
	for (const d of [...docs].sort((a, b) => a.id - b.id)) {
		if (time(d.created_at) > t || (d.removed_at && time(d.removed_at) <= t)) continue;
		const v = versions.filter((x) => x.doc_id === d.id && time(x.created_at) <= t).sort((a, b) => b.version - a.version)[0];
		if (v && placesIn(v.places).includes(kind)) out.push(v);
	}
	return out;
}

/** What a signature's fingerprint holds of the terms it was signed under: each document's id, version, heading and
 *  words as written (before placeholders are filled, so it never depends on the day it is printed). */
export function termsPrintSource(vs: Array<Pick<VersionRow, 'doc_id' | 'version' | 'title' | 'body'>>): string {
	return JSON.stringify(vs.map((v) => [Number(v.doc_id), Number(v.version), v.title, v.body]));
}

/** The heading a terms document prints under: its own heading and its version, so a reader can tell which one. */
export const headingOf = (v: { title: string; version: number }) => `${v.title} • Version ${v.version}`;

/** A day as documents print it ("December 9, 2026"), in the program's time zone: the same words as the core's {{date}}. */
export const dayWords = (at: Date, zone: string) => at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: zone });
