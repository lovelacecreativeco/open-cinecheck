// Incidents and repair tickets: the rules, pure (no database), unit-tested in tests/unit/incidents.test.ts.
// What custody does with each answer (out of service, back, retired) is in index.ts, through the core's own paths.
import { HEIC_WORDS, isHeic } from '../../lib/images.ts';
import { formatMoney, parseMoney } from '../../lib/money.ts';
import type { ShortBooking } from '../../lib/plugin-api.ts';

export const INCIDENT_STATUS = {
	open: 'Open',
	investigating: 'Investigating',
	waiting_repair: 'Waiting on repair',
	resolved: 'Resolved',
	written_off: 'Written off'
} as const;
export type IncidentStatus = keyof typeof INCIDENT_STATUS;
export const STATUS_ORDER: IncidentStatus[] = ['open', 'investigating', 'waiting_repair', 'resolved', 'written_off'];
export const isStatus = (v: unknown): v is IncidentStatus => typeof v === 'string' && Object.hasOwn(INCIDENT_STATUS, v);

export const INCIDENT_KINDS = { damage: 'Damage', loss: 'Lost or missing', problem: 'A problem' } as const;
export type IncidentKind = keyof typeof INCIDENT_KINDS;
export const isKind = (v: unknown): v is IncidentKind => typeof v === 'string' && Object.hasOwn(INCIDENT_KINDS, v);

/** Statuses that keep the gear out of service: it can't be booked or go out. */
export const blocks = (s: IncidentStatus) => s === 'open' || s === 'investigating' || s === 'waiting_repair';
export const tone = (s: IncidentStatus): 'ok' | 'warn' | 'danger' | 'info' => (s === 'resolved' ? 'ok' : s === 'written_off' ? 'danger' : s === 'waiting_repair' ? 'info' : 'warn');

/** Where an incident may go next. Written off is final; resolved can be opened again. */
export const NEXT: Record<IncidentStatus, IncidentStatus[]> = {
	open: ['investigating', 'resolved', 'written_off'],
	investigating: ['open', 'resolved', 'written_off'],
	waiting_repair: ['investigating', 'written_off'],
	resolved: ['open'],
	written_off: []
};

/** Why an incident can't move from one status to another, or null. `openTickets`: its tickets still open. */
export function moveProblem(from: IncidentStatus, to: IncidentStatus, f: { openTickets: number }): string | null {
	if (from === to) return `It is already ${INCIDENT_STATUS[to].toLowerCase()}.`;
	if (from === 'written_off') return 'It was written off, which is final. Report a new incident if the gear turns up.';
	if (!NEXT[from].includes(to)) {
		if (to === 'waiting_repair') return 'It waits on repair once a repair ticket is opened for it.';
		if (from === 'waiting_repair' && to === 'resolved') return 'Close its repair ticket (Done) and it is resolved, with the gear back in service.';
		return `An incident that is ${INCIDENT_STATUS[from].toLowerCase()} can’t be moved to ${INCIDENT_STATUS[to].toLowerCase()}.`;
	}
	if (to === 'investigating' && from === 'waiting_repair' && f.openTickets > 0) return 'Close or cancel its repair ticket first.';
	if (to === 'written_off' && f.openTickets > 0) return 'Cancel its open repair ticket first: written-off gear isn’t repaired.';
	return null;
}

/** What custody does once an incident has moved: take the gear out of service, put it back, retire it (written off),
 *  or leave it as it is (resolved while another open incident still holds the same gear). */
export function serviceAfter(to: IncidentStatus, othersBlocking: number): 'out' | 'back' | 'retire' | 'keep' {
	if (to === 'written_off') return othersBlocking > 0 ? 'keep' : 'retire';
	if (blocks(to)) return 'out';
	return othersBlocking > 0 ? 'keep' : 'back';
}

export const TICKET_STATUS = { open: 'Open', in_progress: 'Being repaired', waiting_parts: 'Waiting on parts', done: 'Done', cancelled: 'Cancelled' } as const;
export type TicketStatus = keyof typeof TICKET_STATUS;
export const isTicketStatus = (v: unknown): v is TicketStatus => typeof v === 'string' && Object.hasOwn(TICKET_STATUS, v);
export const ticketOpen = (s: TicketStatus) => s === 'open' || s === 'in_progress' || s === 'waiting_parts';

export function ticketMoveProblem(from: TicketStatus, to: TicketStatus): string | null {
	if (from === to) return `It is already ${TICKET_STATUS[to].toLowerCase()}.`;
	if (!ticketOpen(from)) return `This ticket is ${TICKET_STATUS[from].toLowerCase()}, which is final. Open a new ticket for more work.`;
	return null;
}

export const REPAIRERS = { in_house: 'In house', supplier: 'A supplier' } as const;
export type Repairer = keyof typeof REPAIRERS;

/** Money typed by a person ("120", "1,250.50", "$80", "85,50") as whole cents through the shared parser; '' is null
 *  (not known yet); anything else 'bad'. */
export function centsOf(v: string): number | null | 'bad' {
	if (!v.trim()) return null;
	return parseMoney(v, 9_999_999_999) ?? 'bad';
}
/** Cents in the program's currency (Pricing's, else USD); null prints nothing. */
export const dollars = (c: number | null, currency = 'USD') => (c === null ? '' : formatMoney(c, currency));
const plain = (c: number | null) => (c === null ? '' : (c / 100).toFixed(2));
export { plain as centsText };

export interface TicketInput { repairer: Repairer; repairerName: string; estimateCents: number | null; actualCents: number | null; parts: string; dueOn: string | null }

/** A repair ticket's form, checked. Errors are by field, in words. */
export function readTicket(get: (k: string) => string): { ok: true; value: TicketInput } | { ok: false; errors: Record<string, string> } {
	const errors: Record<string, string> = {};
	const repairer = get('repairer');
	if (repairer !== 'in_house' && repairer !== 'supplier') errors.repairer = 'Say who repairs it: in house or a supplier.';
	const repairerName = get('repairer_name').replace(/\s+/g, ' ').trim();
	if (repairer === 'supplier' && repairerName.length < 2) errors.repairer_name = 'Name the supplier that repairs it.';
	if (repairerName.length > 120) errors.repairer_name = 'Keep the name under 120 characters.';
	const est = centsOf(get('estimate')), act = centsOf(get('actual'));
	if (est === 'bad') errors.estimate = 'Write the estimate as an amount, like 120 or 85.50.';
	if (act === 'bad') errors.actual = 'Write the actual cost as an amount, like 120 or 85.50.';
	const parts = get('parts').trim();
	if (parts.length > 1000) errors.parts = 'Keep the parts list under 1,000 characters.';
	const due = get('due').trim();
	if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) errors.due = 'Pick a date, or leave it empty.';
	if (Object.keys(errors).length) return { ok: false, errors };
	return { ok: true, value: { repairer: repairer as Repairer, repairerName, estimateCents: est as number | null, actualCents: act as number | null, parts, dueOn: due || null } };
}

/** What a repair charges the borrower by default: the actual cost once known, else the estimate. */
export const chargeDefault = (t: { actual_cents: number | null; estimate_cents: number | null }) => t.actual_cents ?? t.estimate_cents ?? null;

/** Why a ticket's cost can't be charged now, or null. */
export function chargeProblem(f: { bookingId: number | null; chargedInvoice: number | null; amount: number | null | 'bad'; pricing: boolean }): string | null {
	if (f.chargedInvoice) return 'It was already charged. Change the invoice itself if the amount must change.';
	if (!f.bookingId) return 'No booking is linked to this incident, so there is nobody to charge.';
	if (f.amount === 'bad' || f.amount === null || f.amount < 1) return 'Give an amount to charge, like 120 or 85.50.';
	if (!f.pricing) return 'Pricing isn’t installed, so nothing was charged. Bill the borrower another way; the ticket keeps its costs.';
	return null;
}

/** What an incident report asks for, checked. `counted`: counted stock, which needs how many. */
export function readReport(f: { kind: string; summary: string; qty: string; counted: boolean }): { ok: true; kind: IncidentKind; summary: string; qty: number }
	| { ok: false; errors: Record<string, string> } {
	const errors: Record<string, string> = {};
	if (!isKind(f.kind)) errors.kind = 'Say what happened: damage, lost or a problem.';
	const summary = f.summary.replace(/\s+/g, ' ').trim();
	if (summary.length < 3) errors.summary = 'Say what is wrong, in a few words.';
	if (summary.length > 300) errors.summary = 'Keep it under 300 characters; add more as a note afterwards.';
	let qty = 1;
	if (f.counted) {
		qty = /^\d{1,5}$/.test(f.qty.trim()) ? Number(f.qty.trim()) : 0;
		if (qty < 1) errors.qty = 'Say how many pieces, 1 or more.';
	}
	if (Object.keys(errors).length) return { ok: false, errors };
	return { ok: true, kind: f.kind as IncidentKind, summary, qty };
}

/** The bookings a repair leaves short, as one sentence for staff. */
export function shortWords(short: Array<Pick<ShortBooking, 'bookingId' | 'borrower' | 'what' | 'needs' | 'free'>>): string {
	if (!short.length) return '';
	const each = short.map((b) => `#${b.bookingId} (${b.borrower}) needs ${b.needs} × ${b.what}, ${b.free} free`);
	return `${short.length === 1 ? 'This booking is' : 'These bookings are'} now short: ${each.join('; ')}. Open each and swap in another model or other times, or finish the repair before it starts.`;
}

/** A purchase order's lines from a ticket (for a purchasing plugin, src/lib/plugin-api.md): what a supplier is asked for. */
export function orderLines(t: { estimate_cents: number | null; parts: string }, what: string): Array<{ label: string; qty: number; unitCents: number }> {
	const out = [{ label: `Repair: ${what}`.slice(0, 200), qty: 1, unitCents: t.estimate_cents ?? 0 }];
	for (const line of t.parts.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 20)) out.push({ label: `Part: ${line}`.slice(0, 200), qty: 1, unitCents: 0 });
	return out;
}

// ---- Damage photos. ----

/** How big damage photos may be, how many go up at once and how many an incident keeps. */
export const PHOTO_LIMITS = { maxBytes: 10 * 1024 * 1024, perUpload: 6, perIncident: 24, sideMax: 10_000, captionMax: 200 } as const;
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';

export interface PhotoIn { bytes: Uint8Array; type: 'image/jpeg' | 'image/png' | 'image/webp'; w: number; h: number }

/** The form's hint for a photos field: the limits, and the server's limit for everything sent together when it is
 *  lower than a full upload (6 × 10 MB). */
export function photoHint(bodyLimit: number | null, words: (n: number) => string): string {
	const each = `JPEG, PNG or WebP, up to ${PHOTO_LIMITS.perUpload} at a time, each up to ${words(PHOTO_LIMITS.maxBytes)}`;
	return bodyLimit !== null && bodyLimit < PHOTO_LIMITS.perUpload * PHOTO_LIMITS.maxBytes ? `${each}, all together under ${words(bodyLimit)}.` : `${each}.`;
}

/** Damage photos from a form, checked by their bytes (never their names or what the browser says). Empty file boxes
 *  are skipped. `already`: photos the incident has now. Errors are one sentence for the photos field. */
export function readPhotos(
	files: Array<{ bytes: Uint8Array }>,
	already: number,
	sniff: (b: Uint8Array) => { type: 'image/jpeg' | 'image/png' | 'image/webp'; w: number; h: number } | null
): { ok: true; photos: PhotoIn[] } | { ok: false; error: string } {
	const got = files.filter((f) => f.bytes.length > 0);
	if (got.length > PHOTO_LIMITS.perUpload) return { ok: false, error: `That is ${got.length} photos; upload up to ${PHOTO_LIMITS.perUpload} at a time.` };
	const room = PHOTO_LIMITS.perIncident - already;
	if (got.length > room)
		return {
			ok: false,
			error: room <= 0
				? `This incident has ${PHOTO_LIMITS.perIncident} photos, the most it keeps. Remove one to add another.`
				: `This incident has ${already} photos and keeps up to ${PHOTO_LIMITS.perIncident}: add ${room} more at most.`
		};
	const photos: PhotoIn[] = [];
	for (const [n, f] of got.entries()) {
		const which = got.length === 1 ? 'That photo' : `Photo ${n + 1} of ${got.length}`;
		if (f.bytes.length > PHOTO_LIMITS.maxBytes) return {
			ok: false,
			error: `${which} is over ${PHOTO_LIMITS.maxBytes / (1024 * 1024)} MB. Save a smaller copy (2000 pixels wide is plenty) and upload that.`
		};
		const s = sniff(f.bytes);
		if (!s && isHeic(f.bytes)) return { ok: false, error: got.length === 1 ? HEIC_WORDS : `${which}: ${HEIC_WORDS}` };
		if (!s) return { ok: false, error: got.length === 1 ? 'Upload JPEG, PNG or WebP photos. That file isn’t one.' : `Upload JPEG, PNG or WebP photos. ${which} isn’t one.` };
		if (!s.w || !s.h || s.w >= PHOTO_LIMITS.sideMax || s.h >= PHOTO_LIMITS.sideMax) return {
			ok: false, error: `${which} is ${s.w} × ${s.h} pixels; keep each side under ${PHOTO_LIMITS.sideMax.toLocaleString('en-US')}.`
		};
		photos.push({ bytes: f.bytes, type: s.type, w: s.w, h: s.h });
	}
	return { ok: true, photos };
}

/** A photo's words for people who can't see it: its caption, else "Photo 1 of incident #12". */
export const photoAlt = (p: { caption: string }, n: number, incidentId: number) => p.caption || `Photo ${n} of incident #${incidentId}`;
/** "2 photos", "1 photo", or nothing. */
export const photoCount = (n: number) => (n > 0 ? `${n} ${n === 1 ? 'photo' : 'photos'}` : '');
