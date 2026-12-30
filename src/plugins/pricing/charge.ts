// A charge another plugin puts on a booking's invoice (`core.use('pricing', 'chargeBooking', args)`): a repair the
// borrower pays for (Incidents and repairs). It goes on the booking's draft invoice; when the booking's invoice was
// already issued, on a second invoice (a follow-up, as a damage found later does); with no invoice yet, on its first
// one. Always a draft: staff read it and issue it as usual. The caller keeps which charge it made (so a second press
// adds nothing); the audit entry holds the invoice and the kind, never the amount.
import type { HookContext } from '../../lib/plugin-api.ts';
import { addLine, createInvoice, rulesAt, total, type Invoice } from './invoices.ts';

const I = 'p_pricing_invoices';
const CHARGE_KINDS = ['damage', 'loss', 'other'] as const;
export const CHARGE_MAX_CENTS = 100_000_000;

/** What a charge asks for, checked. Pure. */
export function readCharge(args: unknown): { ok: true; bookingId: number; kind: (typeof CHARGE_KINDS)[number]; label: string; amountCents: number; itemId: number | null }
	| { ok: false; message: string } {
	const a = (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
	const bookingId = Number.isInteger(a.bookingId) && (a.bookingId as number) > 0 ? (a.bookingId as number) : null;
	if (!bookingId) return { ok: false, message: 'Which booking is it charged on?' };
	const kind = CHARGE_KINDS.find((k) => k === a.kind) ?? 'damage';
	const label = String(a.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
	if (label.length < 3) return { ok: false, message: 'Say what the charge is for.' };
	const amountCents = a.amountCents;
	if (!Number.isInteger(amountCents) || (amountCents as number) < 1) return { ok: false, message: 'The amount must be more than zero.' };
	if ((amountCents as number) > CHARGE_MAX_CENTS) return { ok: false, message: 'That amount is too large for one charge.' };
	const itemId = Number.isInteger(a.itemId) && (a.itemId as number) > 0 ? (a.itemId as number) : null;
	return { ok: true, bookingId, kind, label, amountCents: amountCents as number, itemId };
}

/** The invoice that charges for a piece of gear lost or damaged on a booking (`{ bookingId, itemId }`), or null: so nobody is
 *  asked twice. */
export async function chargedFor(ctx: HookContext, args: unknown): Promise<{ invoiceId: number } | null> {
	const a = (args && typeof args === 'object' ? args : {}) as { bookingId?: unknown; itemId?: unknown };
	if (!Number.isInteger(a.bookingId) || !Number.isInteger(a.itemId)) return null;
	const r = await ctx.db.get<{ id: number }>(
		`SELECT i.id FROM ${I} i JOIN p_pricing_lines l ON l.invoice_id = i.id WHERE i.booking_id = ? AND l.item_id = ? AND l.kind IN ('damage', 'loss') AND i.status <> 'void' ORDER BY i.id LIMIT 1`,
		a.bookingId, a.itemId
	);
	return r ? { invoiceId: Number(r.id) } : null;
}

export async function chargeBooking(ctx: HookContext, args: unknown): Promise<{ ok: true; invoiceId: number; number: string | null; followUp: boolean; path: string }
	| { ok: false; message: string }> {
	const c = readCharge(args);
	if (!c.ok) return c;
	return ctx.core.transaction(async () => {
		const b = await ctx.db.get<{ id: number }>(`SELECT id FROM bookings WHERE id = ?`, c.bookingId);
		if (!b) return { ok: false as const, message: 'That booking isn’t here.' };
		const had = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE booking_id = ? AND status <> 'void' ORDER BY id DESC LIMIT 1`, c.bookingId);
		const followUp = !!had && had.status !== 'draft';
		let invId: number;
		if (had && had.status === 'draft') invId = had.id;
		else {
			const made = await createInvoice(ctx, c.bookingId, followUp ? { followUp: true, empty: true } : {});
			if (!made.ok) return { ok: false as const, message: made.message };
			invId = made.id;
		}
		await addLine(ctx.db, invId, { kind: c.kind, label: c.label, qty: 1, unit: c.amountCents, item: c.itemId });
		await total(ctx.db, invId, rulesAt(ctx));
		await ctx.core.audit('invoice_charge_added', 'invoice', invId, { booking: c.bookingId, kind: c.kind });
		const inv = await ctx.db.get<{ number: string | null }>(`SELECT number FROM ${I} WHERE id = ?`, invId);
		return { ok: true as const, invoiceId: invId, number: inv?.number ?? null, followUp, path: `/p/pricing/invoice?id=${invId}` };
	});
}
