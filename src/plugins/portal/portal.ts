// The customer portal's pure parts: tokens and their hashes, when a sign-in link or a session still works, whose
// records a customer may see, how a rental is worded, and the per-address and per-network limits. Unit-tested in
// tests/unit/portal.test.ts. Nothing here reads the database.
import { sha256 as sha } from '../../lib/server/sha256.ts';
import { randomBytes } from 'node:crypto';
import { isEmailAddress } from '../../lib/email-address.ts';
export { sha };

/** A sign-in link works for 15 minutes, once. */
export const LINK_MINUTES = 15;
/** A portal session lasts 30 days from sign-in (signing out, or out everywhere, ends it sooner). */
export const SESSION_DAYS = 30;
/** A handoff to the shop (Book again, Shop for gear) is used within 10 minutes, once. */
export const HANDOFF_MINUTES = 10;
/** Sign-in emails asked for in an hour: per address, and per network (whatever the address). */
export const PER_ADDRESS_HOUR = 3;
export const PER_NETWORK_HOUR = 10;

export const newToken = () => randomBytes(24).toString('hex');
export const isToken = (t: unknown): t is string => typeof t === 'string' && /^[a-f0-9]{48}$/.test(t);
/** The key a per-address limit counts under: a hash of the lowercased address, never the address. */
export const addressKey = (email: string) => `a:${sha(`portal-address:${email.trim().toLowerCase()}`)}`;
export const networkKey = (net: string) => `n:${net}`;

/** The one answer to "email me a link", whether or not the address is on file (and whether or not its own limit was
 *  reached), so the page never says who is a customer. */
export const SENT_WORDS = 'If that address belongs to one of our customers, we have emailed a sign-in link to it. The link works once, for 15 minutes. Check your spam folder if it doesn’t arrive in a few minutes.';

export const plusMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);
export const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export interface LinkRow { used_at: string | null; expires_at: string }
/** Can this link still be used now: 'ok', 'used' or 'expired' ('missing' when there is no such link). */
export function linkState(row: LinkRow | null | undefined, now: Date): 'ok' | 'used' | 'expired' | 'missing' {
	if (!row) return 'missing';
	if (row.used_at) return 'used';
	return row.expires_at > now.toISOString() ? 'ok' : 'expired';
}
export interface SessionRow { revoked_at: string | null; expires_at: string }
export const sessionLive = (row: SessionRow | null | undefined, now: Date) => !!row && !row.revoked_at && row.expires_at > now.toISOString();

/** Within its limits: fewer than `max` tries in the hour before `now`. */
export const underLimit = (times: string[], now: Date, max: number) => times.filter((t) => t > plusMinutes(now, -60).toISOString()).length < max;

/** Whose records the signed-in customer sees: their own, plus (with the CRM) their company's people and the invoices
 *  billed to it. The borrower themselves is always first and always in. */
export interface Scope { me: number; borrowerIds: number[]; invoiceIds: number[]; company: { id: number; name: string } | null }
export function scopeOf(me: number, crm: { company: { id: number; name: string } | null; borrowerIds: number[]; invoiceIds: number[] } | null): Scope {
	const ok = (xs: unknown) => (Array.isArray(xs) ? xs.map(Number).filter((x) => Number.isInteger(x) && x > 0) : []);
	if (!crm || !crm.company) return { me, borrowerIds: [me], invoiceIds: [], company: null };
	return { me, borrowerIds: [...new Set([me, ...ok(crm.borrowerIds)])], invoiceIds: [...new Set(ok(crm.invoiceIds))], company: { id: Number(crm.company.id), name: String(crm.company.name) } };
}
/** May this customer see a record that belongs to `borrowerId` (and, for an invoice, has id `invoiceId`)? */
export function mayOpen(scope: Scope, borrowerId: number | null | undefined, invoiceId?: number | null): boolean {
	if (borrowerId != null && scope.borrowerIds.includes(Number(borrowerId))) return true;
	return invoiceId != null && scope.invoiceIds.includes(Number(invoiceId));
}

/** A rental's place on the page and its status in words. */
export type Bucket = 'out' | 'upcoming' | 'past';
export function rentalState(
	b: { status: string; pickup_at: string; return_at: string; dropped_at?: string | null }, now: Date
): { bucket: Bucket; words: string; tone: 'ok' | 'info' | 'warn' | 'error' } {
	const late = b.return_at < now.toISOString();
	if (b.status === 'out' && b.dropped_at) return { bucket: 'out', words: 'Dropped off, not checked in yet', tone: 'info' };
	if (b.status === 'out') return { bucket: 'out', words: late ? 'Out with you: overdue' : 'Out with you', tone: late ? 'error' : 'warn' };
	if (b.status === 'reserved' || b.status === 'draft') return late
		? { bucket: 'past', words: 'Not picked up', tone: 'info' }
		: { bucket: 'upcoming', words: b.status === 'draft' ? 'Being prepared' : 'Booked', tone: 'info' };
	if (b.status === 'returned') return { bucket: 'past', words: 'Returned', tone: 'ok' };
	return { bucket: 'past', words: 'Cancelled', tone: 'info' };
}

/** An invoice's status in plain words (never color alone on the page). */
export function invoiceWords(i: { status: string; owedCents: number; paidCents: number; depositCents: number }): { words: string; tone: 'ok' | 'info' | 'warn' | 'error' } {
	if (i.status === 'void') return { words: 'Cancelled', tone: 'info' };
	if (i.status === 'paid' || i.owedCents <= 0) return { words: 'Paid', tone: 'ok' };
	if (i.paidCents > 0) return { words: 'Partly paid', tone: 'warn' };
	return { words: i.depositCents > 0 ? 'Deposit due' : 'To pay', tone: 'warn' };
}
export const QUOTE_WORDS: Record<string, string> = { sent: 'Waiting for your answer', accepted: 'Accepted', declined: 'Declined', expired: 'Expired' };

/** What the email-change form posted, checked: a different, real-looking address. */
export function newEmailProblem(next: string, current: string): string | null {
	const v = next.trim().toLowerCase();
	if (!v) return 'Enter your new email address.';
	if (v.length > 120 || !isEmailAddress(v)) return 'That doesn’t look like an email address. It should look like name@example.com.';
	if (v === current.trim().toLowerCase()) return 'That is the address we already have.';
	return null;
}
