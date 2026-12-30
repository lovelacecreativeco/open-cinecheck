// The sample a new rental house can start with (Setup → Rental house → "Start with sample gear…"): the core makes the
// gear, a customer and a rental going out today, then asks here for that rental's invoice, issued and open, so the
// first screen has an invoice to take a payment on. "Remove the sample" (Home, then the page that asks first) asks
// here what there is, then to take it away: only the rows tied to that one sample booking, never anything else, and
// never an invoice someone has recorded a payment on.
import type { HookContext } from '../../lib/plugin-api.ts';
import { createInvoice, issueInvoice } from './invoices.ts';
import { NOTES, PLANS } from './documents.ts';
import { K as CONTRACTS } from './contracts.ts';
import { Q } from './quotes.ts';

const I = 'p_pricing_invoices';
const P = 'p_pricing_payments';
const C = 'p_pricing_credits';
const NUMBERS = 'p_pricing_numbers';

const bookingOf = (args: unknown) => {
	const id = (args as { bookingId?: unknown } | null)?.bookingId;
	return Number.isInteger(id) && (id as number) > 0 ? (id as number) : null;
};

/** Make the sample booking's invoice and issue it. `{ bookingId }` → `{ ok, invoiceId, number }`. */
export async function makeSample(ctx: HookContext, args: unknown): Promise<{ ok: true; invoiceId: number; number: string } | { ok: false; message: string }> {
	const bookingId = bookingOf(args);
	if (!bookingId) return { ok: false, message: 'Which booking is the sample?' };
	return ctx.core.transaction(async () => {
		const made = await createInvoice(ctx, bookingId);
		if (!made.ok) return { ok: false as const, message: made.message };
		const issued = await issueInvoice(ctx, made.id);
		if (!issued.ok) return { ok: false as const, message: issued.message };
		return { ok: true as const, invoiceId: Number(made.id), number: issued.number };
	});
}

export interface SampleInvoice { id: number; number: string | null; status: string; totalCents: number; paidCents: number; currency: string; payments: number }

/** What Pricing holds for the sample booking, read only, for the page that asks before the sample goes: each invoice
 *  with its total, what was paid and how many payments were recorded on it. `{ bookingId }` → `{ invoices }`. */
export async function sampleInvoices(ctx: HookContext, args: unknown): Promise<{ invoices: SampleInvoice[] }> {
	const bookingId = bookingOf(args);
	if (!bookingId) return { invoices: [] };
	const rows = await ctx.db.all<{ id: number; number: string | null; status: string; total_cents: number; paid_cents: number; currency: string; payments: number }>(
		`SELECT i.id, i.number, i.status, i.total_cents, (SELECT coalesce(sum(p.amount_cents), 0) FROM ${P} p WHERE p.invoice_id = i.id) AS paid_cents, i.currency, (SELECT count(*) FROM ${P} p WHERE p.invoice_id = i.id) AS payments FROM ${I} i WHERE i.booking_id = ? ORDER BY i.id`,
		bookingId
	);
	return {
		invoices: rows.map((r) =>
			({ id: Number(r.id), number: r.number, status: r.status, totalCents: Number(r.total_cents), paidCents: Number(r.paid_cents), currency: r.currency, payments: Number(r.payments) }))
	};
}

/** Take away what Pricing holds for the sample booking: its invoices with their lines and credits, any quote,
 *  delivery note or billing plan made from it. An invoice with a payment recorded on it stays, with its payments and
 *  receipts, since money was taken; then its quotes, notes and plans stay beside it too. A signed contract can't be
 *  undone: then nothing is removed and it says so. `{ bookingId }` → `{ ok, invoices, kept }`. The numbers of the
 *  invoices removed stay spent (never handed out twice). */
export async function removeSample(ctx: HookContext, args: unknown): Promise<{ ok: true; invoices: number; kept: SampleInvoice[] } | { ok: false; message: string }> {
	const bookingId = bookingOf(args);
	if (!bookingId) return { ok: false, message: 'Which booking is the sample?' };
	return ctx.core.transaction(async () => {
		if (await ctx.db.get(`SELECT 1 AS x FROM ${CONTRACTS} WHERE booking_id = ?`, bookingId)) return {
			ok: false as const,
			message: 'A rental contract was made on the sample rental, and a contract stays for the record. Void it from Pricing → Contracts and keep the sample rental.'
		};
		const all = (await sampleInvoices(ctx, { bookingId })).invoices;
		const kept = all.filter((x) => x.payments > 0);
		const gone = all.filter((x) => x.payments === 0);
		for (const { id } of gone) {
			await ctx.db.run(`DELETE FROM ${C} WHERE invoice_id = ?`, id);
			await ctx.db.run(`DELETE FROM p_pricing_lines WHERE invoice_id = ?`, id);
			await ctx.db.run(`UPDATE ${NUMBERS} SET ref = NULL WHERE kind = 'invoice' AND ref = ?`, id);
			await ctx.db.run(`DELETE FROM ${I} WHERE id = ?`, id);
		}
		if (!kept.length) {
			await ctx.db.run(`DELETE FROM p_pricing_quote_lines WHERE quote_id IN (SELECT id FROM ${Q} WHERE booking_id = ?)`, bookingId);
			await ctx.db.run(`DELETE FROM ${Q} WHERE booking_id = ?`, bookingId);
			await ctx.db.run(`DELETE FROM ${NOTES} WHERE booking_id = ?`, bookingId);
			await ctx.db.run(`DELETE FROM ${PLANS} WHERE booking_id = ?`, bookingId);
		}
		await ctx.core.audit('pricing_sample_removed', 'booking', bookingId, { invoices: gone.length, kept: kept.length });
		return { ok: true as const, invoices: gone.length, kept };
	});
}
