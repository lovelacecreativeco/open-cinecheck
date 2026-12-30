// Notifications: the rules, pure (no database), unit-tested in tests/unit/notify.test.ts. What is stored and sent is
// in index.ts. A notification is a short title and a same-app link, nothing else: never a borrower's note.

import { readJson } from '../../lib/json.ts';
import { hrefOk } from '../../lib/addresses.ts';

/** How long a notification is kept, read or not. */
export const KEEP_DAYS = 60;
/** Audit rows older than this when first read are passed over (a plugin switched on again after a while never
 *  floods the bell with what happened while it was off). */
export const STALE_HOURS = 24;
export const TITLE_MAX = 140;
/** The most people one notification reaches (a role on a big program). */
export const MAX_RECIPIENTS = 500;

export interface Kind { key: string; label: string; hint: string; /** Who gets it when they haven't chosen. */ audience: 'all' | 'admin' }
/** The kinds the plugin itself watches for. A plugin's own kinds ("supply.due") come through `core.notify`. */
export const KINDS: Kind[] = [
	{ key: 'review', label: 'A booking needs review', hint: 'Made online by a customer, not at the counter.', audience: 'all' },
	{ key: 'overdue', label: 'Gear overdue', hint: 'A booking that is out passed its return time.', audience: 'all' },
	{ key: 'incident', label: 'An incident opened', hint: 'Damage, a loss or a problem reported on gear (Incidents and repairs).', audience: 'all' },
	{ key: 'payment', label: 'A payment received', hint: 'A payment recorded on an invoice (Pricing and invoices).', audience: 'admin' },
	{ key: 'email_back', label: 'An email came back', hint: 'An address that doesn’t take email. Said by Postmark and EmailIt once you connect that.', audience: 'all' }
];
export const kindOf = (key: string) => KINDS.find((k) => k.key === key);

/** A plugin's kind: "<plugin id>.<name>", short, lowercase. */
export const kindOk = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9-]{0,40}\.[a-z][a-z0-9_-]{0,40}$/.test(v);
/** A plugin kind in words ("supply.due" → "Supply: due"). */
export function kindWords(key: string): string {
	const k = kindOf(key);
	if (k) return k.label;
	const [p, n] = key.split('.');
	const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
	return `${cap((p ?? '').replace(/-/g, ' '))}: ${(n ?? '').replace(/[_-]/g, ' ')}`;
}

export { hrefOk };

/** A title as it is stored: one line, trimmed, at most TITLE_MAX characters. */
export const cleanTitle = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);

export interface Wanted { staffIds: number[] | null; role: 'admin' | 'staff' | null; title: string; href: string; kind: string }
/** What `core.notify` was asked, checked: who (ids or a role, not both and not neither), a title, a same-app link
 *  and a kind. A refusal in words otherwise. */
export function readInput(raw: unknown): { ok: true; value: Wanted } | { ok: false; message: string } {
	const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const title = cleanTitle(o.title);
	if (!title) return { ok: false, message: 'A notification needs a title.' };
	if (!hrefOk(o.href)) return { ok: false, message: 'A notification’s link must be a path inside the app, like /bookings/12.' };
	const kind = String(o.kind ?? '');
	if (!kindOk(kind) && !kindOf(kind)) return { ok: false, message: 'A notification’s kind is "<plugin id>.<name>", lowercase.' };
	const ids = Array.isArray(o.staffIds) ? [...new Set(o.staffIds.filter((x): x is number => Number.isInteger(x) && (x as number) > 0))].slice(0, MAX_RECIPIENTS) : null;
	const role = o.role === 'admin' || o.role === 'staff' ? o.role : null;
	if ((ids && ids.length ? 1 : 0) + (role ? 1 : 0) !== 1) return { ok: false, message: 'Say who to tell: staffIds or a role ("admin" or "staff"), one of them.' };
	return { ok: true, value: { staffIds: ids && ids.length ? ids : null, role, title, href: o.href as string, kind } };
}

export interface Pref { app: boolean; email: boolean }
/** What a person gets of a kind: their own choice, else the kind's default (in the app for its audience, no email). */
export function prefFor(kind: string, role: 'admin' | 'staff', saved: Pref | undefined): Pref {
	if (saved) return saved;
	const k = kindOf(kind);
	const forThem = !k || k.audience === 'all' || role === 'admin';
	return { app: forThem, email: false };
}

/** An audit row the plugin turns into a notification, or null. Only fixed actions are read, and only ids from them. */
export interface AuditRow { id: number; at: string; staff_id: number | null; action: string; entity: string; entity_id: number | null; data: string }
export interface FromAudit { kind: string; title: string; href: string; /** Who did it: not told about their own act. */ actor: number | null }
export function fromAudit(r: AuditRow): FromAudit | null {
	const id = Number(r.entity_id);
	if (!Number.isInteger(id) || id <= 0) return null;
	const data = readJson<Record<string, unknown>>(r.data, {});
	const booking = Number.isInteger(data.booking) && (data.booking as number) > 0 ? (data.booking as number) : null;
	if (r.action === 'booking_created' && r.entity === 'booking' && r.staff_id === null)
		return { kind: 'review', title: `Booking #${id} was made online: check it`, href: `/bookings/${id}`, actor: null };
	if (r.action === 'incident_opened' && r.entity === 'incident')
		return { kind: 'incident', title: `Incident #${id} opened${booking ? ` on booking #${booking}` : ''}`, href: `/p/incidents/incident?id=${id}`, actor: r.staff_id };
	if (r.action === 'email_came_back' && r.entity === 'borrower')
		return { kind: 'email_back', title: data.spam === true ? 'Somebody marked an email as spam' : `An email came back${booking ? ` on booking #${booking}` : ''}: check the address`, href: `/borrowers/${id}`, actor: null };
	if (r.action === 'invoice_payment' && r.entity === 'invoice')
		return { kind: 'payment', title: `Payment received on invoice #${id}`, href: `/p/pricing/invoice?id=${id}`, actor: r.staff_id };
	return null;
}

/** The claim key for an overdue booking: a new return time is a new claim, so a booking moved and overdue again is
 *  told again, once. */
export const overdueKey = (bookingId: number, returnAt: string) => `overdue:${bookingId}:${returnAt}`;

/** The oldest time kept. */
export const keepFrom = (now: Date) => new Date(now.getTime() - KEEP_DAYS * 86_400_000);
