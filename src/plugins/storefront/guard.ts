// Who may take gear off the shelf from the website, and for how long (opencinecheck.com/docs/developers/shop-api). Gear is held for somebody only
// when something stands behind the order: they are signed in, they opened a link we emailed them, a member of staff said
// yes, or they are paying the deposit now. An order that waits for its deposit has a time to pay by; past it the invoice
// is voided and the gear is free again. The shop's own pages and the API both go through here.
import type { CoreApi, PluginDb } from '../../lib/plugin-api.ts';
import type { InvoiceSummary } from '../pricing/services.ts';

export const O = 'p_storefront_orders';
export const HELD = 'p_storefront_held';
const TRIES = 'p_storefront_tries';

/** Checkouts one network may try in an hour, whatever cart or address they use. */
export const CHECKOUTS_PER_NETWORK = 20;
/** Orders one network, and one person, may have waiting for a deposit at once. */
export const UNPAID_PER_NETWORK = 4;
export const UNPAID_PER_PERSON = 2;
/** "Confirm your booking" emails one address can be sent in an hour, and one network can have sent. */
export const LINKS_PER_ADDRESS = 3;
export const LINKS_PER_NETWORK = 10;
/** Requests waiting for staff from one network at once. */
export const ASKS_PER_NETWORK = 4;
/** Pressing Pay keeps the gear this long at least: a card page is open for 30 minutes. */
export const PAY_PAGE_MINUTES = 35;
/** However often Pay is pressed, the gear isn't kept longer than this after the time first given. */
const MOST_EXTRA_MINUTES = 120;
/** A payment made in the last minute still has to reach us. */
const GRACE_MINUTES = 2;

/** What an order from the website needs before its gear is held: nothing more, a link opened from an email, or a yes from staff. */
export type Way = 'book' | 'link' | 'ask';
/**
 * Decides how an order goes.
 * @param o What is known: they are signed in as the person they typed; the address is on file already; what the shop asks
 *  of somebody new first; whether the deposit can be paid online now; whether the link can be emailed; whether staff
 *  confirm each order.
 * @returns `book`: hold the gear now. `link`: when they open the emailed link. `ask`: when staff say so.
 */
export function wayFor(o: { signedIn: boolean; onFile: boolean; first: 'pay' | 'email'; paysOnline: boolean; mails: boolean; approval: boolean }): Way {
	if (o.signedIn) return 'book';
	if (!o.onFile && o.first === 'pay' && o.paysOnline && !o.approval) return 'book';
	return o.mails ? 'link' : 'ask';
}

const plus = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);
/** Tries in the last hour under these keys. */
async function triesOf(db: PluginDb, k: string, now: Date): Promise<number> {
	return Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${TRIES} WHERE k = ? AND at > ?`, k, plus(now, -60).toISOString()))?.n ?? 0);
}
/** Counts one try, unless that would be more than `max` in an hour. False: too many already. */
export async function take(db: PluginDb, k: string, max: number, now: Date): Promise<boolean> {
	if ((await triesOf(db, k, now)) >= max) return false;
	await db.run(`INSERT INTO ${TRIES} (k, at) VALUES (?, ?)`, k, now.toISOString());
	return true;
}

/** Why this network or person can't place another order that waits for a deposit, or null. */
export async function tooManyUnpaid(db: PluginDb, o: { net: string | null; borrowerId: number }): Promise<string | null> {
	const n = async (sql: string, ...p: unknown[]) => Number((await db.get<{ n: number }>(sql, ...p))?.n ?? 0);
	const mine = await n(`SELECT count(*) AS n FROM ${O} o JOIN bookings b ON b.id = o.booking_id WHERE o.pay_by IS NOT NULL AND b.borrower_id = ?`, o.borrowerId);
	const near = o.net ? await n(`SELECT count(*) AS n FROM ${O} WHERE pay_by IS NOT NULL AND net = ?`, o.net) : 0;
	return mine >= UNPAID_PER_PERSON || near >= UNPAID_PER_NETWORK ? 'You have orders waiting for their deposit. Pay for those first, or wait until we let them go.' : null;
}

interface Waiting { id: number; booking_id: number; invoice_id: number | null; pay_by: string; pay_until: string | null }
type Ctx = { db: PluginDb; core: CoreApi; now: Date };
const summary = (ctx: Ctx, o: Pick<Waiting, 'invoice_id' | 'booking_id'>) =>
	ctx.core.use<InvoiceSummary>('pricing', 'invoiceSummary', o.invoice_id ? { invoiceId: o.invoice_id } : { bookingId: o.booking_id });

/**
 * Pay was pressed, or the money is about to be taken: is the gear still theirs, and until when?
 * @param invoiceId The invoice being paid.
 * @returns Nothing when the invoice isn't an order's that waits; else the time the payment page may stay open.
 */
export async function paying(ctx: Ctx, invoiceId: number): Promise<{ until: Date } | void> {
	const o = await ctx.db.get<Waiting>(`SELECT id, booking_id, invoice_id, pay_by, pay_until FROM ${O} WHERE invoice_id = ? AND pay_by IS NOT NULL`, invoiceId);
	if (!o) return;
	const by = new Date(o.pay_by), last = o.pay_until ? new Date(o.pay_until) : plus(by, MOST_EXTRA_MINUTES);
	const wants = plus(ctx.now, PAY_PAGE_MINUTES);
	const next = wants > by ? (wants < last ? wants : last > by ? last : by) : by;
	await ctx.db.run(`UPDATE ${O} SET pay_by = ?, pay_until = ? WHERE id = ? AND pay_by IS NOT NULL`, next.toISOString(), last.toISOString(), o.id);
	return { until: next };
}

/** What became of one waiting order. */
export type Settled = { bookingId: number; did: 'paid' | 'let_go' | 'kept' };
/**
 * Looks at every order that waits for its deposit: paid ones stand, and those past their time are let go. Each is done in
 * a transaction of its own that asks the invoice again, so money that lands at the same moment keeps the gear.
 * @returns What became of each, so the customer can be told.
 */
export async function settle(ctx: Ctx, tell: (s: Settled) => Promise<void>): Promise<void> {
	const list = await ctx.db.all<Waiting>(`SELECT id, booking_id, invoice_id, pay_by, pay_until FROM ${O} WHERE pay_by IS NOT NULL ORDER BY id LIMIT 500`);
	for (const o of list) {
		const did = await ctx.core.transaction(async (): Promise<Settled['did'] | null> => {
			const inv = await summary(ctx, o);
			const booking = await ctx.db.get<{ status: string }>(`SELECT status FROM bookings WHERE id = ?`, o.booking_id);
			const stands = async () => (await ctx.db.run(`UPDATE ${O} SET pay_by = NULL, net = NULL WHERE id = ? AND pay_by IS NOT NULL`, o.id)).changes > 0;
			if (inv && inv.paidCents > 0) return (await stands()) ? 'paid' : null;
			// Cancelled, or handed over by staff before it was paid: theirs to sort out now.
			if (!booking || booking.status !== 'reserved') return (await stands()) ? 'kept' : null;
			if (plus(new Date(o.pay_by), GRACE_MINUTES) > ctx.now) return null;
			// The invoice can't be asked (Pricing is off): nobody can say it wasn't paid, so the gear stays.
			if (!inv) return null;
			// Voided by staff, who have the order in hand.
			if (inv.status !== 'open' && inv.status !== 'draft') return (await stands()) ? 'kept' : null;
			const c = await ctx.core.cancelBooking(o.booking_id, { told: true });
			if (!c.ok) throw new Error(`booking ${o.booking_id} couldn’t be let go`);
			if (!(await ctx.core.use<{ ok: boolean }>('pricing', 'voidUnpaid', { invoiceId: inv.id }))?.ok) throw new Error(`the invoice of booking ${o.booking_id} couldn’t be voided`);
			await ctx.db.run(`UPDATE ${O} SET pay_by = NULL, net = NULL, status = 'let_go', decided_at = ? WHERE id = ?`, ctx.now.toISOString(), o.id);
			await ctx.core.audit('storefront_let_go', 'booking', o.booking_id, {});
			return 'let_go';
		}).catch((e: Error) => (console.error(`[plugin storefront] ${e.message}`), null));
		if (did) await tell({ bookingId: Number(o.booking_id), did });
	}
}

/** Orders let go whose payment came after all (a card page left open): the money is on the voided invoice, and staff give
 *  it back or book again. Marked once, so they are told once. */
export async function paidLate(ctx: Ctx): Promise<void> {
	const list = await ctx.db.all<Waiting>(
		`SELECT id, booking_id, invoice_id, pay_by, pay_until FROM ${O} WHERE status = 'let_go' AND decided_at > ? LIMIT 500`,
		plus(ctx.now, -7 * 24 * 60).toISOString()
	);
	for (const o of list) {
		if (!((await summary(ctx, o))?.paidCents ?? 0)) continue;
		if ((await ctx.db.run(`UPDATE ${O} SET status = 'paid_late' WHERE id = ? AND status = 'let_go'`, o.id)).changes) await ctx.core.audit('storefront_paid_late', 'booking', o.booking_id, {});
	}
}

/** Old counts go. */
export const tidy = (db: PluginDb, now: Date) => db.run(`DELETE FROM ${TRIES} WHERE at < ?`, plus(now, -120).toISOString());

/** An order's waiting room gets names of its own (somebody new isn't on file yet), and an order a time to pay by. */
export const guardMigration = `CREATE TABLE ${TRIES} (id INTEGER PRIMARY KEY, k TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX ${TRIES}_k ON ${TRIES}(k, at);
ALTER TABLE ${O} ADD COLUMN pay_by TEXT;
ALTER TABLE ${O} ADD COLUMN pay_until TEXT;
ALTER TABLE ${O} ADD COLUMN net TEXT;
CREATE INDEX ${O}_pay_by ON ${O}(pay_by);
CREATE TABLE ${HELD}_new (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, borrower_id INTEGER REFERENCES borrowers(id) ON DELETE CASCADE,
  way TEXT NOT NULL DEFAULT 'link' CHECK (way IN ('link', 'ask')), name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', company TEXT NOT NULL DEFAULT '',
  net TEXT, source TEXT NOT NULL DEFAULT 'online', from_day TEXT NOT NULL, to_day TEXT NOT NULL, lines TEXT NOT NULL, insurance TEXT NOT NULL, cert TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
INSERT INTO ${HELD}_new (token_hash, borrower_id, from_day, to_day, lines, insurance, cert, created_at, expires_at, used_at) SELECT token_hash, borrower_id, from_day, to_day, lines, insurance, cert, created_at, expires_at, used_at FROM ${HELD};
DROP TABLE ${HELD};
ALTER TABLE ${HELD}_new RENAME TO ${HELD};
CREATE INDEX ${HELD}_expires ON ${HELD}(expires_at);`;
