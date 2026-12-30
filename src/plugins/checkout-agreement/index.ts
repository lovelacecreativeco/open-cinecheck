// Checkout agreement: before a booking's first item goes out, the borrower signs for the gear on it, at the counter.
// The signature covers the booking's list of gear (models and kit types with quantities). If the list changes, the
// signature is for an earlier list and counts as none: they sign again. Signatures are rows the database refuses to
// change or delete. Scans refused for want of a signature wait on the booking (hold) and go out in one press after.
import { sha256 as hashed } from '../../lib/server/sha256.ts';
import type { CoreApi, DocumentTable, Plugin, PluginDb, PluginNotice } from '../../lib/plugin-api.ts';
import { readSignature } from '../../lib/plugin-api.ts';
import { fault, notFound, ok } from '../../lib/api-kit.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { bookingRef, lw, paperWhen } from '../kit.ts';
import { createHash, randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { blankSpec, fingerprint, keepRecord, keptExtra, readKeptRecord, readSignoff, recordSpec, signoffTable, signoffsOf, staffName, withKeptRecord, type SignoffKind } from '../signoff-kit.ts';
import { backTo, idColumn, plainDefault, type Dialect, currentText, shownTerms, TERMS_CHANGED, TermsChanged, lockedRows, saveText, sections, signedValues, textsTable, textVersion, type AgreementText } from '../agreement-kit.ts';

const T = 'p_checkout_agreement_texts';
const S = 'p_checkout_agreement_signatures';
const O = 'p_checkout_agreement_signoffs';
const L = 'p_checkout_agreement_links';
export const ID = 'checkout-agreement';

const DEFAULT_BODY = `## Taking care of the gear
I will keep the gear with me or locked away, out of the weather, and use it only for school work.

## Bringing it back on time
I will bring every piece back by the return time I was given, or ask for more time before it is due.

## Loss and damage
If something is lost, stolen or damaged while I have it, I will tell the staff the same day. I may be asked to replace or pay for it.`;

/** The first default said "school work"; a rental house signs this instead (any program can, so it replaces the
 *  untouched first one everywhere). */
const PLAIN_BODY = DEFAULT_BODY.replace('and use it only for school work.', 'and use it only for what it was booked for.');

export interface Line { name: string; qty: number }
export interface Signature {
	id: number; booking_id: number; version: number; lines_print: string; lines: string; return_at: string; name: string;
	drawing: string | null; no_draw: number; ticks: number; signed_at: string; terms_print?: string | null; kept?: string | null;
	how?: 'signed' | 'paper'; reason?: string
}

/** Who signs for what, as one string: the borrower and the booking's list of gear (order-free, quantities
 *  included). A booking handed to someone else, or its gear changed, needs signing again. */
export async function linesPrint(db: PluginDb, bookingId: number): Promise<string> {
	const rows = await db.all<{ k: string }>(
		`SELECT CASE WHEN option_id IS NOT NULL THEN 'm' || model_id || 'o' || option_id WHEN model_id IS NOT NULL THEN 'm' || model_id ELSE 'k' || kit_model_id END || 'x' || qty AS k FROM booking_lines WHERE booking_id = ? ORDER BY k`,
		bookingId
	);
	const who = await db.get<{ borrower_id: number }>('SELECT borrower_id FROM bookings WHERE id = ?', bookingId);
	return `b${who?.borrower_id ?? 0}:${rows.map((r) => r.k).join(',')}`;
}
export async function linesOf(db: PluginDb, bookingId: number): Promise<Line[]> {
	return await db.all<Line>(
		`SELECT coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name || ' (kit)') AS name, l.qty FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id WHERE l.booking_id = ? ORDER BY lower(coalesce(m.name, km.name))`,
		bookingId
	);
}

/** The gear to sign for, as the program lists it: in groups, with what is in each kit and what it is worth. */
const gearTable = async (core: CoreApi, bookingId: number): Promise<DocumentTable | null> => (await core.bookingList?.(bookingId, 'booked', { table: true }))?.table ?? null;
/** That table in a few letters: the sign page and a paper copy carry it, so what is signed is what was shown. */
const tablePrint = (t: DocumentTable | null) => (t ? createHash('sha256').update(JSON.stringify(t)).digest('hex').slice(0, 16) : '');
/** What a paper copy is for (who, the gear, the text, the terms), as two groups of four letters printed on it. */
const paperCode = (print: string, version: number, table: DocumentTable | null, terms: string) =>
	createHash('sha256').update(JSON.stringify([print, version, tablePrint(table), terms])).digest('hex').slice(0, 8).toUpperCase().replace(/^(.{4})/, '$1-');

/** The same list with the ids that stand for its gear and its person now: two records of the same model (or person) made
 *  one since is the same gear and the same person, so what was signed still holds. */
async function printNow(db: PluginDb, print: string): Promise<string> {
	const moved = await db.all<{ kind: string; old_id: number; new_id: number }>('SELECT kind, old_id, new_id FROM combined_records WHERE old_id <> new_id ORDER BY id DESC');
	const now = (kind: string, id: string) => String(moved.find((r) => r.kind === kind && Number(r.old_id) === Number(id))?.new_id ?? id);
	const [who, gear = ''] = print.split(':'), by = new Map<string, number>();
	for (const x of gear.split(',').filter(Boolean)) {
		const m = /^([mk])(\d+)(?:o(\d+))?x(\d+)$/.exec(x);
		if (!m) return print;
		const k = `${m[1]}${now(m[1] === 'm' ? 'model' : 'kit_model', m[2])}${m[3] ? `o${now('option', m[3])}` : ''}`;
		by.set(k, (by.get(k) ?? 0) + Number(m[4]));
	}
	return `b${now('borrower', who.slice(1))}:${[...by].map(([k, n]) => `${k}x${n}`).sort().join(',')}`;
}
/** The booking's list is what was signed for. */
async function sameLines(db: PluginDb, signed: string, now: string): Promise<boolean> {
	return signed === now || (await printNow(db, signed)) === `${now.split(':')[0]}:${(now.split(':')[1] ?? '').split(',').filter(Boolean).sort().join(',')}`;
}

export type State = { status: 'none' } | { status: 'signed' | 'stale'; sig: Signature };
/** Signed for the gear on the booking now, signed for an earlier list (stale), or never signed. */
export async function stateOf(db: PluginDb, bookingId: number): Promise<State> {
	const sig = await db.get<Signature>(`SELECT * FROM ${S} WHERE booking_id = ? ORDER BY id DESC LIMIT 1`, bookingId);
	if (!sig) return { status: 'none' };
	return { status: (await sameLines(db, sig.lines_print, await linesPrint(db, bookingId))) ? 'signed' : 'stale', sig };
}

/** "Signed by Ada Park", "Signed on paper". */
const signedWords = (s: Signature) => (s.how === 'paper' ? 'Signed on paper' : `Signed by ${s.name}`);

interface BookingRow { id: number; status: string; pickup_at: string; return_at: string; borrower: string; borrower_id: number }
const bookingRow = async (db: PluginDb, id: number) =>
	await db.get<BookingRow>('SELECT b.id, b.status, b.pickup_at, b.return_at, br.name AS borrower, br.id AS borrower_id FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ?', id);
const signHref = (id: number) => `/p/${ID}/sign?booking=${id}`;
/** The sign page reached from another agreement's locked page: back to the booking once staff unlock. */
const stepHref = (id: number) => `${signHref(id)}&back=${encodeURIComponent(`/bookings/${id}`)}`;
const signoffHref = (id: number, kind: SignoffKind) => `/p/${ID}/record?booking=${id}&signoff=${kind}#signoff`;

/** The fingerprint of one signature: the text as signed, the gear, the name, the drawing and the time. */
async function printOf(db: PluginDb, sig: Signature): Promise<string> {
	const text = await textVersion(db, T, sig.version);
	// Signed on paper: where the paper is stands for the name and the drawing, which only the paper has.
	const name = sig.how === 'paper' ? `paper:${sig.reason}` : sig.name;
	// The terms printed with it are part of what was signed (signatures made before terms were kept verify as before).
	return fingerprint({
		body: text?.body ?? '', version: sig.version, name, drawing: sig.drawing, signedAt: sig.signed_at,
		extra: `${sig.lines_print}|${sig.lines}${sig.terms_print ? `|terms:${sig.terms_print}` : ''}${keptExtra(readKeptRecord(sig.kept))}`
	});
}

/** The signed record as a PDF: the newest signature, with its staff sign-offs. */
export async function recordPdf(ctx: { db: PluginDb; core: import('../../lib/plugin-api.ts').CoreApi; zone: string; terms?: Record<string, string> }, bookingId: number) {
	const b = await bookingRow(ctx.db, bookingId);
	const sig = b ? await ctx.db.get<Signature>(`SELECT * FROM ${S} WHERE booking_id = ? ORDER BY id DESC LIMIT 1`, bookingId) : undefined;
	if (!b || !sig) return { ok: false as const, message: `This ${lw(ctx.terms?.booking, 'booking')} has no signed checkout agreement.` };
	const text = (await textVersion(ctx.db, T, sig.version))!;
	const offs = (await signoffsOf(ctx.db, O, bookingId)).filter((o) => o.signature_id === sig.id || o.kind === 'return');
	// What it showed at signing, kept on the row: the borrower's name, the terms as filled, the letterhead, the zone.
	const k = readKeptRecord(sig.kept);
	const zone = k?.zone ?? ctx.zone, number = k?.number ?? bookingRef(ctx.terms, bookingId);
	const spec = recordSpec({
		kind: 'checkout-record', ref: bookingId, title: text.title, number, version: sig.version, sections: sections(text), borrower: k?.borrower ?? b.borrower, name: sig.name, drawing: sig.drawing, signedAt: sig.signed_at,
		fingerprint: await printOf(ctx.db, sig), zone, lines: JSON.parse(sig.lines) as Line[], table: k?.table ?? null, paper: sig.how === 'paper'
			? { where: sig.reason ?? '', by: k?.by }
			: null, signoffs: offs, fill: { booking: number }, ...(k?.word ? { word: k.word } : {}),
		facts: [{
			label: 'Due back',
			value: k?.word
				? paperWhen(sig.return_at, zone)
				: new Date(sig.return_at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone })
		}]
	});
	return ctx.core.document(await withKeptRecord(ctx.core, spec, k, sig.how === 'paper'));
}
const recordHref = (id: number) => `/p/${ID}/record?booking=${id}`;
/** The agreement for a booking as it is now, to print and sign by hand. */
export async function blankPdf(ctx: { db: PluginDb; core: CoreApi; zone: string; now: Date; terms?: Record<string, string> }, bookingId: number) {
	const b = await bookingRow(ctx.db, bookingId);
	const print = b ? await linesPrint(ctx.db, b.id) : '';
	if (!b || !print || !(await linesOf(ctx.db, b.id)).length) return { ok: false as const, message: 'There is nothing on this booking to sign for.' };
	const text = await currentText(ctx.db, T), table = await gearTable(ctx.core, b.id);
	const fill = termsFill(ctx.terms, b, text.title), shown = await shownTerms(ctx.core, 'checkout-record', ctx.now, fill);
	return ctx.core.document({
		...blankSpec({
			business: (await ctx.core.letterheadNow?.())?.name,
			kind: 'checkout-record', ref: b.id, title: text.title, version: text.version, sections: [...sections(text), ...shown.sections], borrower: b.borrower, number: bookingRef(ctx.terms, b.id), code: paperCode(
				print, text.version, table, shown.print
			), table, fill, word: ctx.terms?.borrower,
			facts: [{ label: 'Due back', value: paperWhen(b.return_at, ctx.zone) }]
		}),
		// Its terms are among the parts to initial already.
		keptSections: []
	});
}
/** The words the record's PDF fills the terms with (the core adds {{business}} and {{date}}): the sign page shows the same. */
const termsFill = (words: Record<string, string> | undefined, b: { id: number; borrower: string }, title: string) =>
	({ title, number: bookingRef(words, b.id), borrower: b.borrower, booking: bookingRef(words, b.id) });

/** The first migration, for either database. */
const firstMigration = (d: Dialect) => `${textsTable(T, 'Checkout agreement', DEFAULT_BODY, d)}
			CREATE TABLE ${S} (
				${idColumn(d)},
				booking_id INTEGER NOT NULL REFERENCES bookings(id),
				version INTEGER NOT NULL REFERENCES ${T}(version),
				lines_print TEXT NOT NULL,
				lines TEXT NOT NULL,
				return_at TEXT NOT NULL,
				name TEXT NOT NULL,
				drawing TEXT,
				no_draw INTEGER NOT NULL CHECK (no_draw IN (0, 1)),
				ticks INTEGER NOT NULL,
				signed_at TEXT NOT NULL,
				staff_id INTEGER,
				CHECK (drawing IS NOT NULL OR no_draw = 1)
			);
			CREATE INDEX ${S}_booking ON ${S}(booking_id, id);
			${lockedRows(S, 'signature', d)}`;
const signoffMigration = (d: Dialect) => signoffTable(O, d);
// The terms that applied at signing, as a hash for the fingerprint (adding a column leaves the rows' guard in place).
const termsMigration = `ALTER TABLE ${S} ADD COLUMN terms_print TEXT;`;
// Signed on paper instead: `reason` says where the paper is kept.
const paperMigration = `ALTER TABLE ${S} ADD COLUMN how TEXT NOT NULL DEFAULT 'signed';
ALTER TABLE ${S} ADD COLUMN reason TEXT NOT NULL DEFAULT '';`;
// What the record showed at signing: the same in either database.
const keptMigration = `ALTER TABLE ${S} ADD COLUMN kept TEXT;`;

/** What there is to sign on a booking, as the counter's page and a phone show it. */
async function toSign({ db, core, terms, now }: { db: PluginDb; core: CoreApi; terms?: Record<string, string>; now: Date }, b: BookingRow) {
	const text = await currentText(db, T), st = await stateOf(db, b.id), table = await gearTable(core, b.id);
	// The program's terms (Terms plugin) that signing would pin to the record and print on it: shown here, each
	// with its own tick, filled as the record's PDF fills them.
	const shown = await shownTerms(core, 'checkout-record', now, termsFill(terms, b, text.title));
	return {
		booking: b, lines: await linesOf(db, b.id), table, tablePrint: tablePrint(table), print: await linesPrint(db, b.id), text,
		sections: [...sections(text), ...shown.sections], termsPrint: shown.print, termsCount: shown.sections.length,
		state: st.status, live: b.status === 'reserved' || b.status === 'out'
	};
}

/**
 * Take the signature a sign page posted: at the counter, or on the borrower's own phone.
 * @param b The booking it is for.
 * @param again Where to read the terms again when they changed meanwhile.
 * @returns `first` when this press wrote it; false when it was signed already. Or why not, with what they had filled in.
 */
async function takeSignature(
	ctx: { db: PluginDb; core: CoreApi; form: FormData; staffId: number | null; now: Date; zone: string; terms?: Record<string, string> }, b: BookingRow, again: string
): Promise<{ ok: true; first: boolean } | { ok: false; message: string; changed?: boolean; redirect?: string; errors?: Record<string, string>; kept?: unknown }> {
	const { db, core, form, staffId, now, zone, terms: words } = ctx;
	if (b.status !== 'reserved' && b.status !== 'out') return { ok: false, message: 'This booking is closed, so there is nothing to sign for.' };
	const print = await linesPrint(db, b.id);
	if (!print) return { ok: false, message: 'There’s nothing on this booking yet. Add it first, then sign.' };
	// One signature per list of gear: a second press (or a second tab) keeps the first and adds none.
	if ((await stateOf(db, b.id)).status === 'signed') return { ok: true, first: false };
	// The page showed a list; the signature covers that list only if it is still the list now.
	if (String(form.get('print') ?? '') !== print) return { ok: false, changed: true, message: 'What’s on this booking changed while you were signing. Read the list again, then sign.' };
	// The table shown is the table kept: what is in a kit or what it is worth may have changed since. A form that
	// carries none (from before the page showed it) keeps the plain list.
	const shownTable = String(form.get('table_print') ?? '');
	const table = shownTable ? await gearTable(core, b.id) : null;
	if (tablePrint(table) !== shownTable) return { ok: false, changed: true, message: 'What’s on this booking changed while you were signing. Read the list again, then sign.' };
	const text: AgreementText | undefined = await textVersion(db, T, Number(form.get('version')));
	if (!text) return { ok: false, message: 'That version of the agreement doesn’t exist.' };
	// The terms shown are the terms pinned: the page passed their print; anything else now is a change to read again.
	const shownPrint = String(form.get('terms_print') ?? '');
	const would = await core.use<{ docs: unknown[]; print: string } | null>('terms', 'pin', { kind: 'checkout-record', at: now.toISOString(), dry: true });
	if ((would?.print ?? '') !== shownPrint) return {
		ok: false, changed: true, message: TERMS_CHANGED, redirect: again
	};
	const r = readSignature(form, sections(text).length + (would?.docs.length ?? 0), b.borrower);
	if (!r.ok) return { ok: false, message: 'Not signed yet. Check the parts marked below.', errors: r.errors, kept: r.kept };
	const v = signedValues(r.value, staffId, now);
	// The program's terms that print on the signed record (Terms plugin) are pinned to it now and fingerprinted.
	let twice = false;
	try {
		await core.transaction(async () => {
			// Two presses at once: the second finds the first inside the transaction and writes nothing.
			if ((await stateOf(db, b.id)).status === 'signed') { twice = true; return; }
			const terms = await core.use<{ print: string } | null>('terms', 'pin', { kind: 'checkout-record', ref: b.id, at: v.signed_at });
			if ((terms?.print ?? '') !== shownPrint) throw new TermsChanged();
			// Kept as shown: the terms filled as the sign page filled them, the name, the letterhead, the zone.
			const kept = await keepRecord(core, {
				kind: 'checkout-record', at: v.signed_at, fill: termsFill(words, b, text.title), borrower: b.borrower, zone,
				word: words?.borrower, number: bookingRef(words, b.id), ...(table ? { table } : {})
			});
			await db.run(
				`INSERT INTO ${S} (booking_id, version, lines_print, lines, return_at, name, drawing, no_draw, ticks, signed_at, staff_id, terms_print, kept) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				b.id, text.version, print, JSON.stringify(await linesOf(db, b.id)), b.return_at, v.name, v.drawing, v.no_draw, v.ticks, v.signed_at, v.staff_id, typeof terms?.print === 'string'
					? terms.print
					: null, kept
			);
		});
	} catch (e) {
		if (e instanceof TermsChanged) return {
			ok: false, changed: true, message: TERMS_CHANGED, redirect: again
		};
		throw e;
	}
	if (twice) return { ok: true, first: false };
	await db.run(
		`INSERT INTO audit_log (at, staff_id, action, entity, entity_id, data) VALUES (?, ?, 'checkout_agreement_signed', 'booking', ?, ?)`,
		v.signed_at, staffId, b.id, JSON.stringify({ version: text.version, drawn: v.no_draw ? 0 : 1 })
	);
	await emailCopy({ db, core, zone, terms: words }, b.id, 'signed');
	return { ok: true, first: true };
}

/** How long a link to sign on one's own phone works. */
const LINK_MS = 30 * 60_000;
/**
 * A link to sign on the borrower's own phone: for this booking only, for half an hour, and only the newest one works.
 * @returns The address and until when, or why there is nothing to sign.
 */
async function makeLink(
	ctx: { db: PluginDb; core: CoreApi; staffId: number | null; now: Date; url: URL }, bookingId: number
): Promise<{ ok: true; url: string; until: string } | { ok: false; message: string }> {
	const { db, core, now } = ctx, b = await bookingRow(db, bookingId);
	if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
	if (b.status !== 'reserved' && b.status !== 'out') return { ok: false, message: 'This booking is closed, so there is nothing to sign for.' };
	if (!(await linesOf(db, b.id)).length) return { ok: false, message: 'There’s nothing on this booking yet. Add it first, then sign.' };
	if ((await stateOf(db, b.id)).status === 'signed') return { ok: false, message: 'It is signed already.' };
	const token = randomBytes(24).toString('base64url'), until = new Date(now.getTime() + LINK_MS).toISOString();
	await core.transaction(async () => {
		await db.run(`DELETE FROM ${L} WHERE booking_id = ? OR until < ?`, b.id, now.toISOString());
		await db.run(`INSERT INTO ${L} (booking_id, token_hash, until, staff_id) VALUES (?, ?, ?, ?)`, b.id, hashed(token), until, ctx.staffId);
		await core.audit('checkout_agreement_link', 'booking', b.id, { until });
	});
	return { ok: true, url: `${core.origin() || ctx.url.origin}/pub/${ID}/sign/${token}`, until };
}
/** The booking a link is for, while the link works. */
async function byLink(db: PluginDb, rest: string, now: Date): Promise<BookingRow | undefined> {
	if (!/^[\w-]{32}$/.test(rest)) return undefined;
	const l = await db.get<{ booking_id: number }>(`SELECT booking_id FROM ${L} WHERE token_hash = ? AND until >= ?`, hashed(rest), now.toISOString());
	return l ? await bookingRow(db, Number(l.booking_id)) : undefined;
}
const linkTable = (d: Dialect) => `CREATE TABLE ${L} (
				${idColumn(d)},
				booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
				token_hash TEXT NOT NULL UNIQUE,
				until TEXT NOT NULL,
				staff_id INTEGER
			);`;

const agreement: Plugin = {
	id: ID,
	name: 'Checkout agreement',
	description: 'The borrower signs at the counter for what’s on a booking before anything goes out. Adding or removing anything means signing again.',
	version: 1,
	category: 'Agreements',
	bestFor: ['everyone'],
	worksWith: [
		{ id: 'user-agreement', line: 'both are signed in one visit' }, { id: 'terms', line: 'a signature records the terms it agreed to' },
		{ id: 'portal', line: 'borrowers download what they signed' }
	],
	icon: 'check',
	adds: ['A sign step before a booking’s first item goes out', 'Wording you edit, with versions', 'A signed record for each booking'],
	autoEmails: [
		{
			key: 'signed', label: 'Copy of the signed agreement', when: 'A borrower signs a checkout agreement', to: 'The borrower',
			setting: 'email_copy', subject: 'Your signed checkout agreement (booking #{{booking}})',
			body: 'Hi {{borrower}},\n\nHere is a copy of the checkout agreement you signed for booking #{{booking}}, with the gear it covers.',
			placeholders: [{ key: 'borrower', label: 'their name' }, { key: 'booking', label: 'its number' }]
		},
		{
			key: 'returned', label: 'Copy with the return signed off', when: 'Staff sign off that everything is back', to: 'The borrower',
			setting: 'email_copy', subject: 'Your gear is back (booking #{{booking}})',
			body: 'Hi {{borrower}},\n\nEverything on booking #{{booking}} is back. The signed record, with the return sign-off, is attached.',
			placeholders: [{ key: 'borrower', label: 'their name' }, { key: 'booking', label: 'its number' }]
		}
	],
	events: [
		{ type: 'link_made', label: 'A link to sign on one’s own phone is made (Checkout agreement plugin)', actions: ['checkout_agreement_link'], about: 'booking' },
		{ type: 'signed', label: 'An agreement is signed (Checkout agreement plugin)', actions: ['agreement_signed_off'], about: 'booking' },
		{ type: 'on_paper', label: 'A paper agreement is recorded (Checkout agreement plugin)', actions: ['checkout_agreement_paper'], about: 'booking' }
	],
	migrations: [
		{
			name: '001_agreement',
			sql: firstMigration('sqlite'),
			postgres: firstMigration('postgres')
		},
		{ name: '002_signoffs', sql: signoffMigration('sqlite'), postgres: signoffMigration('postgres') },
		{ name: '003_terms_print', sql: termsMigration },
		{ name: '004_kept', sql: keptMigration },
		{ name: '005_plain_default', sql: plainDefault(T, DEFAULT_BODY, PLAIN_BODY) },
		{ name: '006_paper', sql: paperMigration },
		{ name: '007_links', sql: linkTable('sqlite'), postgres: linkTable('postgres') }
	],
	settings: [
		{
			key: 'require_signoff', label: 'Staff sign off before anything goes out', type: 'boolean', default: false,
			hint: 'On: after the borrower signs, a staff member presses Sign off (and may draw their own signature) before the first scan out. Off: sign-off is offered but not needed.'
		},
		{
			key: 'email_copy', label: 'Email the borrower their signed copy', type: 'boolean', default: true,
			hint: 'A PDF of what they signed, sent when they sign (and again with the return sign-off). Needs email set up under Settings → Email and an address on the borrower.'
		}
	],
	files: {
		'blank.pdf': {
			async make(ctx) {
				const id = Number(ctx.url.searchParams.get('booking'));
				const pdf = Number.isInteger(id) ? await blankPdf(ctx, id) : { ok: false as const, message: 'No booking chosen.' };
				if (!pdf.ok) return { filename: 'nothing-to-sign.txt', type: 'text/plain', body: pdf.message };
				return { filename: `checkout-agreement-booking-${id}-to-sign.pdf`, type: 'application/pdf', body: pdf.pdf };
			}
		},
		'record.pdf': {
			async make(ctx) {
				const id = Number(ctx.url.searchParams.get('booking'));
				const pdf = Number.isInteger(id) ? await recordPdf(ctx, id) : { ok: false as const, message: 'No booking chosen.' };
				if (!pdf.ok) return { filename: 'no-record.txt', type: 'text/plain', body: '', missing: pdf.message };
				return { filename: `checkout-agreement-booking-${id}.pdf`, type: 'application/pdf', body: pdf.pdf };
			}
		}
	},
	menu: [{ label: 'Checkout agreement', href: `/p/${ID}`, group: 'program', icon: 'check' }],
	// For other plugins, through ctx.core.use('checkout-agreement', …): the customer portal offers the signed record.
	provides: {
		/** The sign page for a booking still out or to go out with gear on it, and whether a signature is due there
		 *  (the User agreement plugin's locked sign page goes on to it, so the borrower signs both in one hand-over). */
		signStep: async (ctx, args) => {
			const id = Number((args as { bookingId?: unknown })?.bookingId);
			const b = Number.isInteger(id) && id > 0 ? await bookingRow(ctx.db, id) : undefined;
			if (!b || (b.status !== 'reserved' && b.status !== 'out')) return null;
			if (!await ctx.db.get('SELECT 1 FROM booking_lines WHERE booking_id = ? LIMIT 1', b.id)) return null;
			return { href: stepHref(b.id), due: (await stateOf(ctx.db, b.id)).status !== 'signed' };
		},
		/** Which of these bookings have a signed record (the caller has already proved they are the customer's own). */
		signedBookings: async (ctx, args) => {
			const ids = Array.isArray((args as { bookingIds?: unknown })?.bookingIds)
				? [...new Set(((args as { bookingIds: unknown[] }).bookingIds).map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 1000)
				: [];
			if (!ids.length) return [];
			return (await ctx.db.all<{ booking_id: number }>(`SELECT DISTINCT booking_id FROM ${S} WHERE booking_id IN (${ids.map(() => '?').join(', ')})`, ...ids)).map((r) => Number(r.booking_id));
		},
		/** One booking's signed record as a PDF (base64), or null when it has none. */
		recordFor: async (ctx, args) => {
			const id = Number((args as { bookingId?: unknown })?.bookingId);
			if (!Number.isInteger(id) || id < 1) return null;
			const r = await recordPdf(ctx, id);
			return r.ok ? { b64: Buffer.from(r.pdf).toString('base64') } : null;
		}
	},
	hooks: {
		async beforeCheckout(ctx, e) {
			const st = await stateOf(ctx.db, e.bookingId);
			if (st.status === 'signed') {
				if (ctx.settings.require_signoff !== true) return { ok: true };
				const off = await ctx.db.get(`SELECT 1 FROM ${O} WHERE booking_id = ? AND kind = 'checkout' AND signature_id = ?`, e.bookingId, st.sig.id);
				if (off) return { ok: true };
				return {
					ok: false, hold: true, reason: 'A staff member signs off the checkout agreement before anything goes out.',
					action: { label: 'Sign off', href: signoffHref(e.bookingId, 'checkout') }
				};
			}
			const b = await bookingRow(ctx.db, e.bookingId);
			const who = b?.borrower ?? 'The borrower';
			return {
				ok: false,
				hold: true,
				reason: st.status === 'stale' ? `${who} signed for an earlier list of gear. They sign again for what’s on the booking now.` : `${who} hasn’t signed the checkout agreement yet.`,
				action: { label: 'Sign the checkout agreement', href: signHref(e.bookingId) }
			};
		},
		async bookingNotices(ctx, e) {
			const st = await stateOf(ctx.db, e.bookingId);
			const live = e.status === 'reserved' || e.status === 'out';
			const hasLines = !!await ctx.db.get('SELECT 1 FROM booking_lines WHERE booking_id = ? LIMIT 1', e.bookingId);
			const out: PluginNotice[] = [];
			const offs = st.status === 'none' ? [] : await signoffsOf(ctx.db, O, e.bookingId);
			if (e.status === 'returned' && st.status !== 'none' && !offs.some((o) => o.kind === 'return'))
				out.push({
					tone: 'info', title: 'Return not signed off yet', text: 'Say how the gear came back, so the signed record is complete.',
					action: { label: 'Sign off the return', href: signoffHref(e.bookingId, 'return') }
				});
			if (st.status === 'signed') {
				const off = offs.find((o) => o.kind === 'checkout' && o.signature_id === st.sig.id);
				out.push({
					tone: 'ok', title: 'Checkout agreement signed', text: `${signedWords(st.sig)}.${off ? ` Signed off by ${off.staff_name}.` : ''}`,
					action: { label: 'See the signed agreement', href: recordHref(e.bookingId) }
				});
			}
			else if (live && hasLines && st.status === 'stale') out.push({
				tone: 'warn', title: 'Signed for an earlier list of gear',
				text: 'The gear on this booking changed since they signed. They sign again before anything else goes out.',
				action: { label: 'Sign the checkout agreement', href: signHref(e.bookingId) }
			});
			else if (live && hasLines) out.push({
				tone: 'warn', title: 'Checkout agreement not signed',
				text: e.status === 'out' ? 'Nothing more goes out until they sign for what’s on it.' : 'Nothing goes out until they sign for what’s on it.',
				action: { label: 'Sign the checkout agreement', href: signHref(e.bookingId) }
			});
			else if (st.status === 'stale') out.push({
				tone: 'info', title: 'Checkout agreement signed', text: `${signedWords(st.sig)} for an earlier list of gear.`,
				action: { label: 'See the signed agreement', href: recordHref(e.bookingId) }
			});
			return out;
		}
	},
	// The same page on the borrower's own phone, by the code staff show them. It works for half an hour and says nothing
	// about anybody else; what is signed there is held to the same checks as at the counter.
	public: {
		sign: {
			async load({ db, core, terms, now, rest, url }) {
				const b = await byLink(db, rest, now);
				if (!b) return { missing: 'This link to sign has run out. Ask the staff for a new one.' };
				return {
					title: 'Sign the checkout agreement', ...(await toSign({ db, core, terms, now }, b)),
					termsChanged: url.searchParams.get('changed') === 'terms' ? TERMS_CHANGED : null, back: '', paper: null, after: null, phoneToo: false,
					ref: bookingRef(terms, b.id), locked: true, own: true, done: url.searchParams.get('done') === '1',
					staffBack: { label: bookingRef(terms, b.id), href: `/bookings/${b.id}` }
				};
			},
			actions: {
				async sign(ctx) {
					const b = await byLink(ctx.db, ctx.rest, ctx.now), here = `/pub/${ID}/sign/${ctx.rest}`;
					if (!b) return { ok: false, message: 'This link to sign has run out. Ask the staff for a new one.' };
					const r = await takeSignature({ ...ctx, staffId: null }, b, `${here}?changed=terms`);
					return r.ok ? { ok: true, redirect: `${here}?done=1` } : r;
				}
			}
		}
	},
	pages: {
		'': {
			async load({ db }) {
				const text = await currentText(db, T);
				return {
					title: 'Checkout agreement',
					text,
					sections: sections(text),
					recent: await db.all<{ booking_id: number; borrower: string; name: string; version: number; signed_at: string }>(
						`SELECT s.booking_id, br.name AS borrower, s.name, s.version, s.signed_at FROM ${S} s JOIN bookings b ON b.id = s.booking_id JOIN borrowers br ON br.id = b.borrower_id ORDER BY s.id DESC LIMIT 20`
					)
				};
			},
			adminActions: ['saveText'],
			actions: {
				saveText: ({ db, form, staffId }) => saveText(db, T, form, staffId)
			}
		},
		// The customer holds the screen here: staff can lock it as a kiosk (no menu, the account's password to leave).
		sign: {
			kiosk: true,
			// Locked here, the screen also opens the user agreement's sign page for the same borrower, so they sign both.
			async kioskPaths({ url, core }) {
				const id = Number(url.searchParams.get('booking'));
				if (!Number.isInteger(id) || id < 1) return [];
				const next = await core.use<{ href: string } | null>('user-agreement', 'signStep', { bookingId: id });
				return next ? [next.href] : [];
			},
			async load({ db, url, core, terms, now, kiosk }) {
				const id = Number(url.searchParams.get('booking'));
				const b = Number.isInteger(id) ? await bookingRow(db, id) : undefined;
				if (!b) return { title: 'Sign the checkout agreement', missing: true };
				return {
					title: 'Sign the checkout agreement', ...(await toSign({ db, core, terms, now }, b)), up: { href: '/bookings' },
					termsChanged: url.searchParams.get('changed') === 'terms' ? TERMS_CHANGED : null,
					back: backTo(url.searchParams.get('back'), `/bookings/${b.id}`),
					ref: bookingRef(terms, b.id),
					// Locked as a kiosk while the customer holds it: no way back to the rental, and a thank-you once signed.
					locked: !!kiosk,
					done: !!kiosk && url.searchParams.get('done') === '1',
					phoneToo: !kiosk,
					paper: kiosk ? null : `/p/${ID}/paper?booking=${b.id}`,
					// Came here straight from signing the user agreement on the same locked screen.
					after: url.searchParams.get('then') === 'user-agreement' ? 'user agreement' : null
				};
			},
			actions: {
				async sign(ctx) {
					const { form, core, db } = ctx, b = await bookingRow(db, Number(form.get('booking')) || 0);
					if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
					const back = backTo(form.get('back'), `/bookings/${b.id}`);
					const r = await takeSignature(ctx, b, `${signHref(b.id)}&changed=terms&back=${encodeURIComponent(back)}`);
					if (!r.ok) return r;
					// The same person goes straight on to the user agreement when that is due too: one hand-over, locked or not.
					const next = r.first ? await core.use<{ href: string; due: boolean } | null>('user-agreement', 'signStep', { bookingId: b.id }) : null;
					if (next?.due) return { ok: true, redirect: `${next.href}&then=${ID}` };
					return { ok: true, redirect: `${back}${String(form.get('back') ?? '').includes('?') ? '&' : '?'}signed=${ID}` };
				},
				/** A code to scan: the same page on the borrower's own phone. */
				async phone(ctx) {
					const r = await makeLink(ctx, Number(ctx.form.get('booking')) || 0);
					if (!r.ok) return r;
					return {
						ok: true, phone: {
							url: r.url, until: r.until, here: /^https?:\/\/(localhost|127\.|\[::1\])/.test(r.url),
							svg: await QRCode.toString(r.url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' })
						}
					};
				}
			}
		},
		// Signed by hand: print it, have it signed, then say where the paper is. For staff only, so it is a page of its own
		// that a screen locked for a customer can't open.
		paper: {
			async load({ db, url, core, terms, now }) {
				const id = Number(url.searchParams.get('booking'));
				const b = Number.isInteger(id) ? await bookingRow(db, id) : undefined;
				if (!b) return { title: 'Sign on paper', missing: true };
				const text = await currentText(db, T), print = await linesPrint(db, b.id), table = await gearTable(core, b.id);
				const shown = await shownTerms(core, 'checkout-record', now, termsFill(terms, b, text.title));
				return {
					title: 'Sign on paper', booking: b, ref: bookingRef(terms, b.id), state: (await stateOf(db, b.id)).status,
					live: b.status === 'reserved' || b.status === 'out', any: !!table || !!(await linesOf(db, b.id)).length,
					code: paperCode(print, text.version, table, shown.print), pdf: `/p/${ID}/files/blank.pdf?booking=${b.id}`, sign: signHref(b.id)
				};
			},
			actions: {
				async paper({ db, form, staffId, now, core, zone, terms: words, kiosk }) {
					if (kiosk) return { ok: false, message: 'Staff record a paper signature. Unlock the screen first.' };
					const id = Number(form.get('booking'));
					const b = Number.isInteger(id) ? await bookingRow(db, id) : undefined;
					if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
					if (b.status !== 'reserved' && b.status !== 'out') return { ok: false, message: 'This booking is closed, so there is nothing to sign for.' };
					const reason = String(form.get('reason') ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
					if (reason.length < 3) return { ok: false, message: 'Not recorded yet. Check the part marked below.', errors: { reason: 'Say where the paper copy is, so someone can find it.' }, reason };
					const doneTo = `/bookings/${b.id}?signed=${ID}`;
					const r = await core.transaction(async () => {
						if ((await stateOf(db, b.id)).status === 'signed') return { ok: true as const };
						const text = await currentText(db, T), print = await linesPrint(db, b.id), table = await gearTable(core, b.id), at = now.toISOString();
						const shown = await shownTerms(core, 'checkout-record', now, termsFill(words, b, text.title));
						// The paper was printed for a list, a text and terms: recorded only while they are still the ones on the booking.
						if (String(form.get('code') ?? '') !== paperCode(print, text.version, table, shown.print)) return {
							ok: false as const,
							message: 'What’s on this booking, or the agreement, changed since this page was opened. Look at the code below: if the paper has another, print it again.'
						};
						const lines = await linesOf(db, b.id);
						if (!lines.length) return { ok: false as const, message: 'There’s nothing on this booking yet.' };
						const pinned = await core.use<{ print: string } | null>('terms', 'pin', { kind: 'checkout-record', ref: b.id, at });
						const kept = await keepRecord(core, {
							kind: 'checkout-record', at, fill: termsFill(words, b, text.title), borrower: b.borrower, zone, word: words?.borrower,
							number: bookingRef(words, b.id), by: await staffName(db, staffId), ...(table ? { table } : {})
						});
						await db.run(
							`INSERT INTO ${S} (booking_id, version, lines_print, lines, return_at, name, drawing, no_draw, ticks, signed_at, staff_id, terms_print, kept, how, reason) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, ?, ?, ?, 'paper', ?)`,
							b.id, text.version, print, JSON.stringify(lines), b.return_at, b.borrower, sections(text).length + shown.sections.length, at, staffId, typeof pinned?.print === 'string'
								? pinned.print
								: null, kept, reason
						);
						await core.audit('checkout_agreement_paper', 'booking', b.id, { version: text.version });
						return { ok: true as const };
					});
					return r.ok ? { ok: true, redirect: doneTo } : { ...r, reason };
				}
			}
		},
		record: {
			async load({ db, url, terms }) {
				const id = Number(url.searchParams.get('booking'));
				const b = Number.isInteger(id) ? await bookingRow(db, id) : undefined;
				if (!b) return { title: 'Signed checkout agreement', missing: true };
				const sigs = [];
				for (const s of await db.all<Signature>(`SELECT * FROM ${S} WHERE booking_id = ? ORDER BY id DESC`, b.id)) {
					const text = (await textVersion(db, T, s.version))!;
					// The program's terms it kept are part of what was agreed, each with its own tick.
					const k = readKeptRecord(s.kept);
					const own = sections(text);
					const all = [...own, ...(k?.terms ?? []).map((t) => ({ heading: t.heading, body: t.text }))];
					sigs.push({ ...s, lines: JSON.parse(s.lines) as Line[], table: k?.table ?? null, text, sections: all, total: k ? all.length : Math.max(s.ticks, own.length) });
				}
				const offs = await signoffsOf(db, O, b.id);
				const st = await stateOf(db, b.id);
				const asked = url.searchParams.get('signoff');
				return {
					title: 'Signed checkout agreement',
					booking: b,
					ref: bookingRef(terms, b.id),
					paper: st.status !== 'signed' && (b.status === 'reserved' || b.status === 'out') ? `/p/${ID}/paper?booking=${b.id}` : null,
					signatures: await Promise.all(sigs.map(async (s) => ({ ...s, fingerprint: await printOf(db, { ...s, lines: JSON.stringify(s.lines) } as Signature) }))),
					current: st.status,
					signoffs: offs,
					// What a staff member may sign off now: the checkout (the current signature, not yet), the return
					// (returned, not yet). The page opens the form asked for.
					canCheckout: st.status === 'signed' && !offs.some((o) => o.kind === 'checkout' && o.signature_id === st.sig.id) && b.status !== 'cancelled',
					canReturn: b.status === 'returned' && st.status !== 'none' && !offs.some((o) => o.kind === 'return'),
					open: asked === 'checkout' || asked === 'return' ? asked : null,
					pdf: sigs.length ? `/p/${ID}/files/record.pdf?booking=${b.id}` : null
				};
			},
			actions: {
				async signoff({ db, form, staffId, now, core, zone, terms: words }) {
					const id = Number(form.get('booking'));
					const kind = form.get('kind') === 'return' ? 'return' : 'checkout';
					const b = Number.isInteger(id) ? await bookingRow(db, id) : undefined;
					if (!b) return { ok: false, message: 'That booking doesn’t exist.' };
					const read = readSignoff(form, kind);
					if (!read.ok) return { ok: false, kind, message: 'Not signed off yet. Check the parts marked below.', errors: read.errors };
					const me = (await core.staff()).find((x) => x.id === staffId);
					return core.transaction(async () => {
						const st = await stateOf(db, b.id);
						if (st.status === 'none') return { ok: false, kind, message: 'The borrower hasn’t signed yet, so there is nothing to sign off.' };
						if (kind === 'checkout' && st.status !== 'signed') return { ok: false, kind, message: 'They signed for an earlier list of gear. They sign again first.' };
						if (kind === 'return' && b.status !== 'returned') return { ok: false, kind, message: 'Not everything is back yet. Sign off the return once it is.' };
						const dup = await db.get(`SELECT 1 FROM ${O} WHERE booking_id = ? AND kind = ? AND (? = 'return' OR signature_id = ?)`, b.id, kind, kind, st.sig.id);
						if (dup) return { ok: true, kind, message: kind === 'return' ? 'The return was already signed off.' : 'It was already signed off.' };
						await db.run(
							`INSERT INTO ${O} (booking_id, signature_id, kind, staff_id, staff_name, at, drawing, condition, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
							b.id, st.sig.id, kind, staffId, me?.name ?? 'Staff', now.toISOString(), read.drawing, read.condition, read.note
						);
						await core.audit('agreement_signed_off', 'booking', b.id, { kind, drawn: read.drawing ? 1 : 0, issues: read.condition === 'issues' ? 1 : 0 });
						if (kind === 'return') await emailCopy({ db, core, zone, terms: words }, b.id, 'returned');
						return { ok: true, kind, message: kind === 'return' ? 'Return signed off.' : 'Signed off. The gear can go out.' };
					});
				}
			}
		}
	}
};

/** The plugin, with its papers in the API. */
export const checkoutAgreement: Plugin = withPageApi({
	...agreement,
	apiSchemas: { SignLink: { type: 'object', properties: { url: { type: 'string' }, until: { type: 'string', format: 'date-time' } } } },
	apiRoutes: [{
		op: 'linkToSignCheckoutAgreement', method: 'POST', path: '/bookings/{id}/checkout-agreement/link', scope: `${ID}:write`, permission: `${ID}.use`, writes: true,
		summary: 'Make a link to sign a booking’s checkout agreement on one’s own phone',
		description: 'The address opens the agreement for this booking only, for half an hour. A new link ends the one before.',
		ok: { status: 201, schema: 'SignLink' },
		async run(ctx, { id }) {
			const r = await makeLink({ ...ctx, url: new URL(ctx.origin) }, id ?? 0);
			if (r.ok) return ok({ url: r.url, until: r.until }, 201);
			return (await bookingRow(ctx.db, id ?? 0)) ? fault(409, 'refused', r.message) : notFound('booking');
		}
	}]
}, {
	scope: ID,
	scopes: [{ key: `${ID}:read`, label: 'Read signed checkout agreements', hint: 'The PDF with the signatures on it.', permission: `${ID}.use` },
		{ key: `${ID}:write`, label: 'Make links to sign checkout agreements', hint: 'For the borrower’s own phone, half an hour each.', permission: `${ID}.use` }],
	papers: [
		{ op: 'getCheckoutAgreementPdf', path: '/bookings/{id}/checkout-agreement', file: 'record.pdf', by: 'booking', word: 'signed agreement', summary: 'A booking’s signed checkout agreement' },
		{
			op: 'getCheckoutAgreementToSignPdf', path: '/bookings/{id}/checkout-agreement-to-sign', file: 'blank.pdf', by: 'booking',
			word: 'booking', summary: 'A booking’s checkout agreement to sign on paper'
		}
	]
});

/** The borrower's copy by email, with the PDF, when email is set up and they have an address. Never throws. */
async function emailCopy(ctx: { db: PluginDb; core: import('../../lib/plugin-api.ts').CoreApi; zone: string; terms?: Record<string, string> }, bookingId: number, why: 'signed' | 'returned') {
	try {
		const b = await ctx.db.get<{ name: string; email: string }>('SELECT br.name, br.email FROM bookings bk JOIN borrowers br ON br.id = bk.borrower_id WHERE bk.id = ?', bookingId);
		if (!b) return;
		await ctx.core.autoEmail(`${ID}.${why}`, {
			to: b.email, kind: 'agreement_copy', bookingId, values: { borrower: b.name, booking: String(bookingId) },
			attachments: async () => {
				const pdf = await recordPdf(ctx, bookingId);
				return pdf.ok ? [{ filename: `checkout-agreement-booking-${bookingId}.pdf`, type: 'application/pdf', content: pdf.pdf }] : [];
			}
		});
	} catch (e) {
		console.error('[checkout-agreement] copy not emailed:', (e as Error).name);
	}
}
