// What the agreement plugins share for a signed record: a fingerprint of exactly what was signed, staff sign-offs
// (at checkout and at return, never changed or deleted), and the record as a PDF through ctx.core.document.
import { createHash } from 'node:crypto';
import type { CoreApi, DocumentSpec, DocumentTable, PluginDb } from '../lib/plugin-api.ts';
import { cleanDrawing, type Section } from '../lib/signing.ts';
import { idColumn, lockedRows, shownTerms, type Dialect } from './agreement-kit.ts';

/** Sixteen hex digits in four groups: the same text, signature and time always give the same fingerprint, and a
 *  change to any of them gives another. Printed on the record so a paper copy can be checked against the app. */
export function fingerprint(parts: { body: string; version: number; name: string; drawing: string | null; signedAt: string; extra?: string }): string {
	const h = createHash('sha256').update(JSON.stringify([parts.version, parts.body, parts.name, parts.drawing ?? '', parts.signedAt, parts.extra ?? ''])).digest('hex').slice(0, 16);
	return h.match(/.{4}/g)!.join(' ');
}

export type SignoffKind = 'checkout' | 'return';
export interface Signoff {
	id: number; booking_id: number; signature_id: number | null; kind: SignoffKind; staff_id: number; staff_name: string; at: string;
	drawing: string | null; condition: 'ok' | 'issues' | ''; note: string
}

/** The sign-offs table for a plugin: one row per sign-off, the database refuses to change or delete one. */
export const signoffTable = (t: string, d: Dialect) => `CREATE TABLE ${t} (
	${idColumn(d)},
	booking_id INTEGER NOT NULL REFERENCES bookings(id),
	signature_id INTEGER,
	kind TEXT NOT NULL CHECK (kind IN ('checkout', 'return')),
	staff_id INTEGER NOT NULL,
	staff_name TEXT NOT NULL,
	at TEXT NOT NULL,
	drawing TEXT,
	condition TEXT NOT NULL DEFAULT '' CHECK (condition IN ('', 'ok', 'issues')),
	note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ${t}_booking ON ${t}(booking_id, kind, id);
${lockedRows(t, 'sign-off', d)}`;

export const NOTE_MAX = 600;

/** Read a sign-off form: an optional drawn countersignature, and at a return the condition (ok, or issues with a
 *  note saying what). Errors in words by field. */
export function readSignoff(form: FormData, kind: SignoffKind): { ok: true; drawing: string | null; condition: Signoff['condition']; note: string } | { ok: false; errors: Record<string, string> } {
	const raw = form.get('drawing');
	const drawing = typeof raw === 'string' && raw ? cleanDrawing(raw) : null;
	const errors: Record<string, string> = {};
	if (typeof raw === 'string' && raw && !drawing) errors.drawing = 'That drawing couldn’t be read. Clear it and draw again, or leave it empty.';
	const note = String(form.get('note') ?? '').replace(/\s+/g, ' ').trim();
	let condition: Signoff['condition'] = '';
	if (kind === 'return') {
		const c = String(form.get('condition') ?? '');
		if (c !== 'ok' && c !== 'issues') errors.condition = 'Say how the gear came back.';
		else condition = c;
		if (c === 'issues' && note.length < 3) errors.note = 'Say what was wrong, so it can be followed up.';
	}
	if (note.length > NOTE_MAX) errors.note = `Keep the note under ${NOTE_MAX} characters.`;
	if (Object.keys(errors).length) return { ok: false, errors };
	return { ok: true, drawing, condition, note };
}

export async function signoffsOf(db: PluginDb, t: string, bookingId: number): Promise<Signoff[]> {
	return db.all<Signoff>(`SELECT * FROM ${t} WHERE booking_id = ? ORDER BY id`, bookingId);
}

const pngBytes = (d: string | null): Uint8Array | null => (d ? new Uint8Array(Buffer.from(d.replace(/^data:image\/png;base64,/, ''), 'base64')) : null);

const when = (iso: string, zone: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone });

/** The same agreement to print and sign by hand: the gear, every part of the text with a line for initials, and lines to
 *  sign on. `code` is printed on it, so whoever records the paper can see it is for what is on the booking now. */
export function blankSpec(
	r: {
		business?: string; kind: string; ref: number; title: string; version: number; sections: Section[]; borrower: string; number: string;
		code: string; facts: Array<{ label: string; value: string }>; table?: DocumentTable | null; fill: Record<string, string>; word?: string
	}
): DocumentSpec {
	return {
		kind: r.kind, ref: r.ref, title: r.title, number: r.number,
		parties: [{ label: r.word || 'Borrower', lines: [r.borrower] }],
		facts: [...r.facts, { label: 'Version', value: String(r.version) }, { label: 'Paper code', value: r.code }],
		...(r.table ? { table: r.table } : {}),
		sections: r.sections.map((s) => ({ heading: s.heading, text: ended(s.body, 'Initials:\u00a0____________', true) })),
		signatures: [{ label: r.word || 'Borrower', name: '', blank: true }, { label: 'Handed over by (staff)', name: '', blank: true }],
		footer: `${r.business ? `${r.business} • ` : ''}${r.title}, version ${r.version} • paper code ${r.code}`,
		fill: r.fill
	};
}

/** A signed agreement as a document: who and when, the gear (for a checkout), the text exactly as signed, the
 *  borrower's signature, every staff sign-off, and the fingerprint. */
export function recordSpec(r: {
	kind: string;
	ref: number;
	title: string;
	version: number;
	sections: Section[];
	borrower: string;
	name: string;
	drawing: string | null;
	signedAt: string;
	fingerprint: string;
	zone: string;
	facts?: Array<{ label: string; value: string }>;
	lines?: Array<{ name: string; qty: number }>;
	/** The gear as the sign page showed it, in groups. Left out for a record signed before that was kept: `lines` print. */
	table?: DocumentTable | null;
	signoffs?: Signoff[];
	/** Where the signed paper is, and who recorded it. */
	paper?: { where: string; by?: string } | null;
	number?: string;
	/** Words for other plugins' sections ({{booking}}). */
	fill?: Record<string, string>;
	/** The program's word for a borrower when it was signed, as kept. Without it the record is laid out as before 0.30.0. */
	word?: string;
}): DocumentSpec {
	const sigs: NonNullable<DocumentSpec['signatures']> = [];
	if (!r.paper) sigs.push({ label: 'Signed by', name: r.name, at: when(r.signedAt, r.zone), png: pngBytes(r.drawing), note: r.drawing ? undefined : 'Signed with their typed name.' });
	for (const s of r.signoffs ?? [])
		sigs.push({
			label: s.kind === 'checkout' ? 'Checked out by (staff)' : 'Return checked by (staff)',
			name: s.staff_name,
			at: when(s.at, r.zone),
			png: pngBytes(s.drawing),
			note: s.kind === 'return' ? (s.condition === 'ok' ? `Came back fine.${s.note ? ' ' + s.note : ''}` : `Came back with issues: ${s.note}`) : s.note || undefined
		});
	return {
		kind: r.kind,
		ref: r.ref,
		title: r.title,
		number: r.number,
		stamp: { text: r.paper ? 'On paper' : 'Signed', tone: 'ok' },
		parties: [{ label: r.word || 'Borrower', lines: [r.borrower] }],
		facts: [
			{ label: r.paper ? 'Recorded' : 'Signed', value: when(r.signedAt, r.zone) },
			...(r.paper?.by ? [{ label: 'Recorded by', value: r.paper.by }] : []),
			{ label: 'Version', value: String(r.version) },
			...(r.facts ?? []),
			{ label: 'Fingerprint', value: r.fingerprint }
		],
		...(r.table
			? { table: r.table }
			: r.lines?.length
				? { table: { columns: [{ label: 'Gear signed for', width: 6 }, { label: 'Qty', align: 'right' as const, width: 1 }], rows: r.lines.map((l) => [l.name, String(l.qty)]) } }
				: {}),
		sections: [
			...(r.paper ? [{ heading: 'Signed on paper', text: `The signed paper is kept here: ${r.paper.where}` }] : []),
			...r.sections.map((s) => ({ heading: s.heading, text: ended(s.body, 'Agreed.', !r.word) }))
		],
		signatures: sigs,
		footer: `${r.title}, version ${r.version} • fingerprint ${r.fingerprint}`,
		// Signed: other plugins' sections (Terms) print what applied at signing, on every later download.
		fixedAt: r.signedAt,
		...(r.fill ? { fill: r.fill } : {})
	};
}

// ---------- what a signed record showed, kept on its signature row ----------

/** The name of the staff member who is signed in, to keep with what they recorded. */
export const staffName = async (db: Pick<PluginDb, 'get'>, id: number | null | undefined) => (id ? ((await db.get<{ name: string }>(`SELECT name FROM staff WHERE id = ?`, id))?.name ?? '') : '');

/** What a signature row keeps of the record as it was shown at signing: the program's terms
 *  as filled and shown on the sign page (headings and text), the borrower's name as shown, the letterhead and the
 *  program's time zone. Every later PDF prints these, so renaming the borrower or the program, changing Settings →
 *  Documents or uninstalling Terms never changes a signed record. Rows signed before this have none (`kept` null) and
 *  print as they did, with the same fingerprint. */
export interface KeptRecord {
	terms: Array<{ heading: string; text: string }>; borrower: string; head: { name: string; lines: string[] } | null; zone: string | null;
	table?: DocumentTable; word?: string; number?: string; by?: string
}

const KEPT_RECORD_MAX = 256_000;

/** The JSON to keep on a signature row, worked out at signing from what the sign page showed. */
export async function keepRecord(
	core: CoreApi,
	r: {
		kind: string; at: string; fill: Record<string, string>; borrower: string; zone: string; word?: string; number?: string; by?: string;
		table?: DocumentTable
	}
): Promise<string> {
	const shown = await shownTerms(core, r.kind, new Date(r.at), r.fill);
	const head = (await core.letterheadNow?.()) ?? null;
	const k: KeptRecord = {
		terms: shown.sections.map((x) => ({ heading: x.heading, text: x.body })), borrower: r.borrower, head, zone: r.zone,
		word: r.word || 'Borrower', ...(r.number ? { number: r.number } : {}), ...(r.by ? { by: r.by } : {}),
		...(r.table ? { table: r.table } : {})
	};
	const json = JSON.stringify(k);
	if (json.length > KEPT_RECORD_MAX) throw new Error('kept record too long');
	return json;
}

/** A kept JSON read back: only the shapes it may hold, else null (the row predates keeping). */
export function readKeptRecord(raw: unknown): KeptRecord | null {
	if (typeof raw !== 'string' || !raw) return null;
	let v: unknown;
	try {
		v = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	if (typeof o.borrower !== 'string' || !Array.isArray(o.terms)) return null;
	const terms = (o.terms as unknown[])
		.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { text?: unknown }).text === 'string')
		.map((x) => ({ heading: typeof x.heading === 'string' ? x.heading : '', text: String(x.text) }));
	const h = o.head as Record<string, unknown> | null | undefined;
	const head = h && typeof h === 'object' && typeof h.name === 'string' && Array.isArray(h.lines)
		? { name: h.name, lines: (h.lines as unknown[]).filter((l): l is string => typeof l === 'string').slice(0, 5) }
		: null;
	let zone: string | null = typeof o.zone === 'string' ? o.zone : null;
	if (zone)
		try {
			new Intl.DateTimeFormat('en-US', { timeZone: zone });
		} catch {
			zone = null;
		}
	const t = o.table as DocumentTable | undefined;
	const table = t && typeof t === 'object' && Array.isArray(t.columns) && Array.isArray(t.rows) ? { table: t } : {};
	return {
		terms, borrower: o.borrower, head, zone, ...(typeof o.word === 'string' && o.word ? { word: o.word } : {}),
		...(typeof o.number === 'string' && o.number ? { number: o.number } : {}), ...(typeof o.by === 'string' && o.by ? { by: o.by } : {}),
		...table
	};
}

/** What a kept record adds to a new signature's fingerprint: the filled terms as shown, the borrower's name, and the table of gear when it was kept. Only
 *  for rows that kept them, so older signatures keep the fingerprint they were given. */
export const keptExtra = (k: KeptRecord | null): string =>
	k ? `|kept:${createHash('sha256').update(JSON.stringify([k.borrower, k.terms.map((t) => [t.heading, t.text]), ...(k.table ? [k.table] : [])])).digest('hex').slice(0, 32)}` : '';

/** Words at the end of a section's last paragraph, never alone on a line of their own, or on their own under a list or a heading. */
const ended = (text: string, words: string, apart = false) => `${text}${apart || /(?:^|\n)\s*(?:-|##)\s[^\n]*$/.test(text) ? '\n\n' : '\u00a0'}${words}`;

/** A signed record's spec with what it kept, and "Agreed." under each of the program's terms (each had its own tick).
 *  A row that kept nothing asks the plugins as before (Terms prints the versions pinned to it). */
export async function withKeptRecord(core: CoreApi, spec: DocumentSpec, k: KeptRecord | null, paper: boolean): Promise<DocumentSpec> {
	const agreed = (t: string) => (paper ? t : ended(t, 'Agreed.', !k?.word));
	const terms = k ? k.terms : ((await core.documentSections?.(spec)) ?? null);
	return {
		...spec,
		...(terms ? { keptSections: terms.map((t) => ({ ...(t.heading ? { heading: t.heading } : {}), text: agreed(t.text) })) } : {}),
		...(k?.head ? { keptHead: k.head } : {}),
		// The program's name at the foot, as on every other paper. Records from before 0.30.0 keep the foot they had.
		...(k?.head?.name && k.word ? { footer: `${k.head.name} • ${spec.footer}` } : {})
	};
}
