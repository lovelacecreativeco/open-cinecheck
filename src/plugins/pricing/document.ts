// An invoice as a PDF: the document spec for ctx.core.document. Every number comes from the stored invoice and its
// lines (the same rows the invoice pages show), so the PDF can't disagree with the screen.
import type { DocumentSpec, HookContext } from '../../lib/plugin-api.ts';
import { BOOKED_PICKUP, money } from './price.ts';
import { depositDue, overpaidCents, rateMp, refundWord, taxLabelMp } from './totals.ts';
import { aboutLines, linesTable, readAbout, type LineParts } from './line-parts.ts';
import type { Invoice } from './invoices.ts';

type Db = HookContext['db'];
interface Row extends LineParts { kind: string; label: string; qty: number; unit_cents: number; amount_cents: number; days?: number | null }

const day = (iso: string | null | undefined, tz: string) =>
	iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: iso.length === 10 ? 'UTC' : tz }) : '';

/** Pricing's own address and tax number (Settings → Plugins → Pricing), for the PDF's letterhead when Settings →
 *  Documents has no lines (one field that reaches the paper). */
export const fromLines = (settings: Record<string, unknown>) => String(settings.from_details ?? '').split(/\s*\n\s*/).map((l) => l.trim()).filter(Boolean).slice(0, 5);

/** A table row's Days and Rate: a rental line kept its days, and its "each" is the day rate times them. */
export function daysAndRate(r: Row): { days: string; rate: number } {
	const d = r.days ?? null;
	return d && d > 0 ? { days: String(d), rate: Math.round(r.unit_cents / d) } : { days: '', rate: r.unit_cents };
}

/** The columns of an invoice or quote sent before lines were short (line-parts.ts). */
const OLD_COLUMNS: NonNullable<DocumentSpec['table']>['columns'] = [
	{ label: 'Description', width: 4.6 },
	{ label: 'Qty', align: 'right', width: 0.7 },
	{ label: 'Days', align: 'right', width: 0.8 },
	{ label: 'Rate', align: 'right', width: 1.4 },
	{ label: 'Amount', align: 'right', width: 1.6 }
];

/** The totals block, in the order a reader adds them up. */
/** A refund (credit note) lowers the total and what was paid alike, so the lines add up: Total, less what was credited,
 *  less what was paid and kept, is the balance (the same as the total less every payment). */
export function totalsOf(
	inv: Pick<Invoice, 'subtotal_cents' | 'tax_cents' | 'total_cents' | 'paid_cents' | 'currency' | 'status' | 'deposit_cents' | 'credited_cents' | 'tax_rate_bp' | 'tax_rate_mp'>
) {
	const m = (c: number) => money(c, inv.currency);
	const owed = Math.max(0, inv.total_cents - inv.paid_cents);
	const credited = inv.credited_cents ?? 0;
	const out: Array<{ label: string; value: string; strong?: boolean }> = [];
	out.push({ label: 'Subtotal', value: m(inv.subtotal_cents) });
	if (inv.tax_cents) out.push({ label: taxLabelMp(rateMp(inv.tax_rate_mp, inv.tax_rate_bp)), value: m(inv.tax_cents) });
	out.push({ label: 'Total', value: m(inv.total_cents), strong: !inv.paid_cents });
	if (credited) out.push({ label: 'Credited (refunded)', value: `− ${m(credited)}` });
	if (inv.paid_cents) {
		out.push({ label: credited ? 'Paid, less refunds' : 'Paid', value: `− ${m(inv.paid_cents - credited)}` });
		out.push({ label: inv.status === 'void' ? 'Balance' : 'Balance due', value: m(inv.status === 'void' ? 0 : owed), strong: true });
		const over = overpaidCents(inv);
		if (over) out.push({ label: 'Overpaid, to be refunded', value: m(over), strong: true });
	}
	const dep = depositDue(inv);
	if (dep) out.push({ label: 'Deposit due now', value: m(dep), strong: !inv.paid_cents });
	return out;
}

/** An invoice as a PDF.
 * @param rows Its lines as they are shown (index.ts `shownLines`), without the suggested ones. */
export async function invoiceSpec(
	db: Db,
	inv: Invoice,
	rows: Row[],
	opts: {
		settings: Record<string, unknown>; zone: string; terms: Record<string, string>; payUrl?: string; payOnline?: boolean;
		extraSections?: Array<{ heading?: string; text: string }>; billTo?: { label: string; lines: string[] } | null
	}
): Promise<DocumentSpec> {
	const m = (c: number) => money(c, inv.currency);
	// Issued before lines were short: it prints the sentences it was issued with, in the columns it had.
	const about = readAbout(inv.about) ?? (inv.status === 'draft' ? {} : null);
	const who = await db.get<{ name: string; email: string; group_name: string }>(`SELECT name, email, group_name FROM borrowers WHERE id = ?`, inv.borrower_id);
	const bk = inv.booking_id ? await db.get<{ id: number; pickup_at: string; return_at: string }>(`SELECT id, ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, inv.booking_id) : undefined;
	const bookingWord = (opts.terms.booking || 'Booking').replace(/^./, (c) => c.toUpperCase());
	const owed = Math.max(0, inv.total_cents - inv.paid_cents);
	const contact = String(opts.settings.contact ?? '').trim();
	const sections: Array<{ heading?: string; text: string }> = [];
	if (inv.status === 'open' && owed) {
		const online = opts.payOnline && opts.payUrl ? `Pay online: ${opts.payUrl}` : '';
		const how = [
			depositDue(inv) ? `A deposit of ${m(depositDue(inv))} is due now; the rest by the due date.` : '',
			online,
			// "Or" only after another way to pay.
			online ? 'Or pay at the counter.' : 'Pay at the counter.',
			inv.due_on ? `Due by ${day(inv.due_on, opts.zone)}.` : ''
		].filter(Boolean);
		sections.push({ heading: 'How to pay', text: how.join('\n\n') });
	}
	if (rows.some((r) => r.kind === 'rental')) sections.push({
		heading: 'How days are counted',
		text: `Each started 24 hours of the ${(opts.terms.booking || 'booking').toLowerCase()} counts as a day.`
	});
	if (inv.note) sections.push({ heading: 'Notes', text: inv.note });
	sections.push(...(opts.extraSections ?? []));
	if (contact) sections.push({ text: `Questions about this invoice? ${contact}` });
	return {
		kind: 'invoice',
		ref: inv.id,
		title: 'Invoice',
		// A draft has no number yet: its stamp says what it is.
		...(inv.number ? { number: inv.number } : {}),
		stamp: refundWord(inv)
			? { text: refundWord(inv), tone: 'info' }
			: inv.status === 'paid' ? { text: 'Paid', tone: 'ok' } : inv.status === 'void' ? { text: 'Void', tone: 'danger' } : inv.status === 'draft' ? { text: 'Draft', tone: 'info' } : undefined,
		parties: [
			opts.billTo ?? { label: 'Bill to', lines: [who?.name ?? 'Unknown', who?.email ?? '', who?.group_name ?? ''].filter(Boolean) },
			...(about && (about.from || bk)
				? [{
					label: inv.booking_id ? `For ${bookingWord.toLowerCase()} #${inv.booking_id}` : 'For',
					lines: aboutLines({ ...(bk ? { from: bk.pickup_at, to: bk.return_at } : {}), ...about }, opts.zone, true)
				}]
				: bk ? [{ label: `For ${bookingWord.toLowerCase()} #${bk.id}`, lines: [`${day(bk.pickup_at, opts.zone)} to ${day(bk.return_at, opts.zone)}`] }] : [])
		],
		facts: [
			{ label: 'Issued', value: day(inv.issued_at ?? inv.created_at, opts.zone) },
			...(inv.due_on && inv.status !== 'void' ? [{ label: 'Due', value: day(inv.due_on, opts.zone) }] : []),
			{ label: inv.status === 'paid' ? 'Paid' : 'Amount due', value: inv.status === 'paid' ? day(inv.paid_at, opts.zone) || m(inv.paid_cents) : m(inv.status === 'void' ? 0 : owed) }
		],
		table: about ? linesTable(rows, inv.currency, totalsOf(inv)) : {
			columns: OLD_COLUMNS,
			// Rate is the day rate on a rental line (with its days beside it), else what one costs.
			rows: rows.map((r) => {
				const d = daysAndRate(r);
				return [r.label, String(r.qty), d.days, m(d.rate), m(r.amount_cents)];
			}),
			totals: totalsOf(inv)
		},
		sections,
		// Terms print as they stood when it was issued (pinned then); a draft follows the newest.
		fixedAt: inv.status !== 'draft' ? inv.issued_at : null,
		fill: { invoice: inv.number ?? '', due: inv.due_on && inv.status !== 'void' ? day(inv.due_on, opts.zone) : '', booking: bk ? `${bookingWord} #${bk.id}` : '' },
		fromLines: fromLines(opts.settings)
	};
}

// ---------- quotes and credit notes ----------

export interface QuoteDoc {
	id: number; number: string | null; status: string; currency: string; subtotal_cents: number; tax_cents: number; total_cents: number; tax_bp: number; tax_mp?: number | null;
	deposit_cents: number; valid_until: string; note: string; created_at: string; sent_at: string | null; decided_at: string | null;
	pickup_at: string | null; return_at: string | null; booking_id: number | null; borrower_id: number;
	/** What it printed when it was sent (`Kept`, JSON); null on a draft and on quotes sent before it was kept. */
	kept?: string | null;
	/** What is said once above its lines (line-parts.ts `About`, JSON); null on one sent before lines were short. */
	about?: string | null;
}
export interface QuoteDocLine extends LineParts { label: string; qty: number; days: number; rate_cents: number; amount_cents: number; kind: string }

const QUOTE_STAMP: Record<string, { text: string; tone: 'ok' | 'danger' | 'info' }> = {
	draft: { text: 'Draft', tone: 'info' },
	accepted: { text: 'Accepted', tone: 'ok' },
	declined: { text: 'Declined', tone: 'danger' },
	expired: { text: 'Expired', tone: 'danger' }
};

/** A quote as a PDF: the lines as staff priced them (the same rows the pages show), its totals and deposit, and how to
 *  accept it. `state` is the quote's state today (a sent quote past its day is expired). */
export async function quoteSpec(
	db: Db,
	q: QuoteDoc,
	rows: QuoteDocLine[],
	opts: { settings: Record<string, unknown>; zone: string; terms: Record<string, string>; state: string; acceptUrl?: string; billTo?: { label: string; lines: string[] } | null }
): Promise<DocumentSpec> {
	const m = (c: number) => money(c, q.currency);
	const who = await db.get<{ name: string; email: string; group_name: string }>(`SELECT name, email, group_name FROM borrowers WHERE id = ?`, q.borrower_id);
	const bookingWord = (opts.terms.booking || 'booking').toLowerCase();
	const contact = String(opts.settings.contact ?? '').trim();
	const sections: Array<{ heading?: string; text: string }> = [];
	if (opts.state === 'sent')
		sections.push({
			heading: 'How to accept',
			text: [
				opts.acceptUrl ? `Accept or decline it online: ${opts.acceptUrl}` : 'Tell us you accept it.',
				`This quote is good until ${day(q.valid_until, opts.zone)}.`,
				q.deposit_cents ? `A deposit of ${m(q.deposit_cents)} is asked for on acceptance.` : ''
			].filter(Boolean).join('\n\n')
		});
	if (rows.some((r) => r.kind === 'rental')) sections.push({ heading: 'How days are counted', text: `Each started 24 hours of the ${bookingWord} counts as a day.` });
	if (q.note) sections.push({ heading: 'Notes', text: q.note });
	if (contact) sections.push({ text: `Questions about this quote? ${contact}` });
	const about = readAbout(q.about) ?? (q.status === 'draft' ? {} : null);
	const totals: Array<{ label: string; value: string; strong?: boolean }> = [{ label: 'Subtotal', value: m(q.subtotal_cents) }];
	if (q.tax_cents) totals.push({ label: taxLabelMp(rateMp(q.tax_mp, q.tax_bp)), value: m(q.tax_cents) });
	totals.push({ label: 'Total', value: m(q.total_cents), strong: true });
	if (q.deposit_cents) totals.push({ label: 'Deposit on acceptance', value: m(q.deposit_cents) });
	return {
		kind: 'quote',
		ref: q.id,
		title: 'Quote',
		// A draft has no number yet: its stamp says what it is.
		...(q.number ? { number: q.number } : {}),
		stamp: QUOTE_STAMP[opts.state],
		parties: [
			opts.billTo ?? { label: 'Quote for', lines: [who?.name ?? 'Unknown', who?.email ?? '', who?.group_name ?? ''].filter(Boolean) },
			...(q.pickup_at && q.return_at
				? [{
					label: q.booking_id ? `For ${bookingWord} #${q.booking_id}` : 'For the dates',
					lines: about ? aboutLines({ ...about, from: q.pickup_at, to: q.return_at }, opts.zone, true) : [`${day(q.pickup_at, opts.zone)} to ${day(q.return_at, opts.zone)}`]
				}]
				: [])
		],
		facts: [
			{ label: 'Date', value: day(q.sent_at ?? q.created_at, opts.zone) },
			{ label: 'Valid until', value: day(q.valid_until, opts.zone) },
			// With dates it stands with them; without, here: a price that isn't the catalog's is always explained.
			...(about?.rates && !(q.pickup_at && q.return_at) ? [{ label: 'Prices', value: about.rates }] : []),
			{ label: 'Total', value: m(q.total_cents) }
		],
		table: about ? linesTable(rows, q.currency, totals) : {
			columns: OLD_COLUMNS,
			rows: rows.map((r) => [r.label, String(r.qty), String(r.days), m(r.rate_cents), m(r.amount_cents)]),
			totals
		},
		sections,
		fill: { title: 'Quote', booking: q.booking_id ? `${bookingWord.replace(/^./, (c) => c.toUpperCase())} #${q.booking_id}` : '' },
		fixedAt: q.status !== 'draft' ? q.sent_at : null,
		fromLines: fromLines(opts.settings)
	};
}

export interface CreditDoc {
	id: number; number: string; invoice_id: number; amount_cents: number; currency: string; how: string; reason: string; at: string;
	kept?: string | null
}

/** What had been paid on an invoice up to and with one of its payments, refunds not counted: a paper about that payment
 *  says the same however much is paid later. */
export async function paidUpTo(db: Db, invoiceId: number, paymentId: number): Promise<number> {
	const r = await db.get<{ n: number }>(`SELECT coalesce(sum(amount_cents), 0) AS n FROM p_pricing_payments WHERE invoice_id = ? AND provider <> 'refund' AND id <= ?`, invoiceId, paymentId);
	return Number(r?.n ?? 0);
}

/** A credit note as a PDF: what was given back on which invoice, how, and why. */
export async function creditSpec(
	db: Db,
	c: CreditDoc,
	inv: Invoice,
	opts: { zone: string; terms: Record<string, string>; settings: Record<string, unknown>; howWords: string; billTo?: { label: string; lines: string[] } | null }
): Promise<DocumentSpec> {
	const m = (x: number) => money(x, c.currency);
	const who = await db.get<{ name: string; email: string; group_name: string }>(`SELECT name, email, group_name FROM borrowers WHERE id = ?`, inv.borrower_id);
	const earlier = await db.get<{ n: number }>(`SELECT coalesce(sum(amount_cents), 0) AS n FROM p_pricing_credits WHERE invoice_id = ? AND id < ?`, c.invoice_id, c.id);
	const before = Number(earlier?.n ?? 0);
	// What had been paid when it was made: a payment taken since isn't on it.
	const refund = await db.get<{ id: number }>(`SELECT id FROM p_pricing_payments WHERE invoice_id = ? AND provider = 'refund' AND provider_ref = ?`, c.invoice_id, c.number);
	const paid = refund ? await paidUpTo(db, c.invoice_id, refund.id) : inv.paid_cents;
	const contact = String(opts.settings.contact ?? '').trim();
	const totals: Array<{ label: string; value: string; strong?: boolean }> = [
		{ label: 'Invoice total', value: m(inv.total_cents) },
		{ label: 'Paid on it', value: m(paid) },
		...(before ? [{ label: 'Credited before', value: `− ${m(before)}` }] : []),
		{ label: 'This credit note', value: `− ${m(c.amount_cents)}`, strong: true },
		{ label: 'Paid, less refunds', value: m(paid - before - c.amount_cents) }
	];
	return {
		kind: 'credit-note',
		ref: c.id,
		title: 'Credit note',
		number: c.number,
		parties: [
			opts.billTo ? { ...opts.billTo, label: 'Credit to' } : { label: 'Credit to', lines: [who?.name ?? 'Unknown', who?.email ?? '', who?.group_name ?? ''].filter(Boolean) },
			{ label: 'For invoice', lines: [inv.number ?? `Draft ${inv.id}`] }
		],
		facts: [
			{ label: 'Issued', value: day(c.at, opts.zone) },
			{ label: 'Refunded by', value: opts.howWords },
			{ label: 'Amount', value: m(c.amount_cents) }
		],
		intro: `This credits ${m(c.amount_cents)} on invoice ${inv.number ?? inv.id}, given back by ${opts.howWords.toLowerCase()}.`,
		table: {
			columns: [{ label: 'Description', width: 6 }, { label: 'Amount', align: 'right', width: 1.6 }],
			rows: [[`Refund on invoice ${inv.number ?? inv.id}`, `− ${m(c.amount_cents)}`]],
			totals
		},
		sections: [{ heading: 'Reason', text: c.reason }, ...(contact ? [{ text: `Questions about this credit note? ${contact}` }] : [])],
		fill: { title: 'Credit note', invoice: inv.number ?? '', booking: inv.booking_id ? `${(opts.terms.booking || 'Booking').replace(/^./, (x) => x.toUpperCase())} #${inv.booking_id}` : '' },
		fixedAt: c.at,
		fromLines: fromLines(opts.settings)
	};
}

// ---------- what an issued record printed, kept on it ----------

/** What a record printed when it was fixed (an invoice issued, a quote sent, a credit note made), kept on its row as
 *  JSON (`kept`): who it was to as printed (the borrower's name, email and group, or the company another plugin
 *  billed), Pricing's own address lines, and what other plugins printed (Terms' sections). Every later PDF of it
 *  prints these, so renaming a borrower, moving the address or uninstalling Terms or the CRM never changes it.
 *  Records fixed before this was kept have none and print today's values. */
export interface Kept {
	party: { label: string; lines: string[] } | null;
	from: string[];
	sections: Array<{ heading?: string; text: string }>;
	/** The letterhead as printed: the program's name and the lines under it (Settings → Documents', else Pricing's
	 *  own). Missing on records fixed before the letterhead was kept: those print today's. */
	head?: { name: string; lines: string[] } | null;
	/** The program's time zone when it was fixed, so its dates read the same after the zone changes. */
	zone?: string | null;
	/** What the program called a booking then ("Rental"), and whom to ask about it. Missing on records fixed before
	 *  0.30.0: those say today's. */
	word?: string | null;
	contact?: string | null;
}

const KEPT_MAX = 64_000;

/** The JSON to keep for a spec made at the moment it was fixed. */
export async function keepOf(
	core: { documentSections?(spec: DocumentSpec): Promise<Array<{ heading?: string; text: string }>>; letterheadNow?(): Promise<{ name: string; lines: string[] }> },
	spec: DocumentSpec,
	at: { zone?: string; terms?: Record<string, string>; settings?: Record<string, unknown> } = {}
): Promise<string> {
	const now = (await core.letterheadNow?.()) ?? null;
	// The lines the PDF prints: Settings → Documents' own, else the ones the document brings (Pricing's address).
	const head = now ? { name: now.name, lines: now.lines.length ? now.lines : (spec.fromLines ?? []) } : null;
	const kept: Kept = {
		party: spec.parties?.[0] ?? null, from: spec.fromLines ?? [], sections: (await core.documentSections?.(spec)) ?? [], head,
		zone: at.zone ?? null, word: at.terms?.booking ?? null, contact: at.settings ? String(at.settings.contact ?? '').trim() : null
	};
	const json = JSON.stringify(kept);
	return json.length <= KEPT_MAX ? json : JSON.stringify({ ...kept, sections: [] });
}

/** What a record kept, with the whole page as it was drawn: its sums too, so nothing that happens later moves them. */
export const withSpec = (kept: string, spec: DocumentSpec): string => JSON.stringify({ ...(JSON.parse(kept) as object), spec });
/** The page kept with a record, or null when it kept only the parts `Kept` names. */
export function keptSpec(raw: unknown, kind: string): DocumentSpec | null {
	if (typeof raw !== 'string' || !raw) return null;
	try {
		const spec = (JSON.parse(raw) as { spec?: DocumentSpec } | null)?.spec;
		return spec?.kind === kind ? spec : null;
	} catch {
		return null;
	}
}

/** Read a kept JSON back: only the shapes it may hold, else null (print today's values). */
export function readKept(raw: unknown): Kept | null {
	if (typeof raw !== 'string' || !raw) return null;
	let v: unknown;
	try {
		v = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	const strs = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string').slice(0, 20) : []);
	const p = o.party as Record<string, unknown> | null | undefined;
	const party = p && typeof p === 'object' && typeof p.label === 'string' ? { label: p.label, lines: strs(p.lines) } : null;
	const sections = Array.isArray(o.sections)
		? (o.sections as unknown[])
				.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { text?: unknown }).text === 'string')
				.map((x) => ({ ...(typeof x.heading === 'string' ? { heading: x.heading } : {}), text: String(x.text) }))
		: [];
	const h = o.head as Record<string, unknown> | null | undefined;
	const head = h && typeof h === 'object' && typeof h.name === 'string' ? { name: h.name, lines: strs(h.lines).slice(0, 5) } : null;
	const zone = typeof o.zone === 'string' && validZone(o.zone) ? o.zone : null;
	return { party, from: strs(o.from), sections, head, zone, word: typeof o.word === 'string' && o.word ? o.word : null, contact: typeof o.contact === 'string' ? o.contact : null };
}

const validZone = (z: string) => {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: z });
		return true;
	} catch {
		return false;
	}
};

/**
 * A context that speaks as the program did when a record was fixed: its time zone, its word for a booking, and whom to
 * ask. Whatever wasn't kept (a draft, a record from before it was) is the program's now.
 * @param raw What the record kept.
 * @param fixed False for a draft: nothing is taken from it.
 */
export function asKept<T extends { zone: string; terms: Record<string, string>; settings: Record<string, unknown> }>(ctx: T, raw: unknown, fixed = true): T {
	const k = fixed ? readKept(raw) : null;
	if (!k) return ctx;
	return {
		...ctx, zone: k.zone ?? ctx.zone, ...(k.word ? { terms: { ...ctx.terms, booking: k.word } } : {}),
		...(typeof k.contact === 'string' ? { settings: { ...ctx.settings, contact: k.contact } } : {})
	};
}
/** Who a fixed record is from and to, as it printed them, a line each, for its pages. Null for what it didn't keep. */
export function keptParties(raw: unknown): { from: string | null; to: string | null } {
	const k = readKept(raw);
	return { from: k?.head ? [k.head.name, ...k.head.lines].filter(Boolean).join('\n') : null, to: k?.party?.lines.length ? k.party.lines.join('\n') : null };
}

/** A fixed record's spec with what it kept: its first party, Pricing's address lines and other plugins' sections as
 *  they printed then. A draft, or a record with nothing kept, is unchanged. */
export function withKept(spec: DocumentSpec, raw: unknown, fixed: boolean): DocumentSpec {
	const k = fixed ? readKept(raw) : null;
	if (!k) return spec;
	const parties = [...(spec.parties ?? [])];
	if (k.party) parties[0] = k.party;
	return { ...spec, parties, fromLines: k.from, keptSections: k.sections, ...(k.head ? { keptHead: k.head } : {}) };
}
