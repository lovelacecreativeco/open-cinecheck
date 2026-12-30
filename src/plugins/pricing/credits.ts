// Credit notes: money given back on an invoice that was paid, all or part of it. Numbered CN-<year>-0001, a reason
// required, never more than was paid less what earlier credit notes gave back. CineCheck sends no refund to a payment
// provider: staff refund in Stripe's or PayPal's dashboard (or in cash), and the credit note records it. The refund is
// a line in the invoice's payments (negative), the invoice says Refunded or Partly refunded, and the credit note has
// its own PDF (kind 'credit-note', so the Terms plugin's terms for refunds print on it).
import type { WorkContext as Ctx } from '../../lib/types/plugin-context.ts';
import { randomBytes } from 'node:crypto';
import type { HookContext, PageContext, PublicContext } from '../../lib/plugin-api.ts';
import { str, intOf } from '../kit.ts';
import { roundToCurrency } from '../pay-kit.ts';
import { creditSpec, asKept, keepOf, keptSpec, withKept, withSpec, type CreditDoc } from './document.ts';
import { money, parseMoney } from './price.ts';
import { refundable } from './totals.ts';
import { claimNumber } from './numbering.ts';
import { fractionWords } from './words.ts';
import { PROVIDER } from './words.ts';
import type { Invoice } from './invoices.ts';
import { countInDrawer, methodsOf } from './cash.ts';
import { AUTOMATIC } from './cash-rules.ts';

export const C = 'p_pricing_credits';
const I = 'p_pricing_invoices';
const P = 'p_pricing_payments';
export interface Credit extends CreditDoc { token: string; staff_id: number | null }

/** How the money went back: where staff made the refund. */
export const REFUND_WAYS: Record<string, string> = {
	stripe: 'Stripe (in its dashboard)', paypal: 'PayPal (in its dashboard)', cash: 'Cash', check: 'Check', card: 'Card at the counter',
	transfer: 'Bank transfer', other: 'Other'
};
export const REASON_MAX = 500;

/** Issue a credit note. Checked inside one transaction, so two at once can't give back more than was paid. */
export async function issueCredit(
	ctx: Ctx & { settings?: Record<string, unknown>; terms?: Record<string, string> }, invoiceId: number,
	input: { amountCents: number; how: string; reason: string }
): Promise<{ ok: true; id: number; number: string } | { ok: false; message: string; field?: string }> {
	const reason = input.reason.replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);
	if (!reason) return { ok: false, message: 'Say why it is refunded: it prints on the credit note.', field: 'reason' };
	if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) return { ok: false, message: 'Write the amount refunded, like 25.00.', field: 'amount' };
	return ctx.core.transaction(async () => {
		// Stripe or PayPal (refunded in their dashboard), or one of the methods switched on (Pricing → Payment methods).
		if (!(input.how in AUTOMATIC) && !(await methodsOf(ctx.db)).some((m) => m.key === input.how)) return { ok: false as const, message: 'Choose how the money went back.', field: 'how' };
		const inv = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, invoiceId);
		if (!inv || inv.status === 'draft') return { ok: false as const, message: 'Only an issued invoice that was paid can be refunded.' };
		if (roundToCurrency(input.amountCents, inv.currency) !== input.amountCents) return { ok: false as const, message: fractionWords(inv.currency), field: 'amount' };
		const most = refundable(inv);
		if (most <= 0) return { ok: false as const, message: 'Nothing paid on it is left to refund.', field: 'amount' };
		if (input.amountCents > most) return {
			ok: false as const,
			message: `That is more than can be refunded: ${money(most, inv.currency)} (what was paid${inv.credited_cents ? ', less earlier credit notes' : ''}).`,
			field: 'amount'
		};
		const number = await claimNumber(ctx, 'credit', invoiceId);
		const at = ctx.now.toISOString();
		const id = (await ctx.db.run(
			`INSERT INTO ${C} (number, invoice_id, amount_cents, currency, how, reason, token, at, staff_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			number, inv.id, input.amountCents, inv.currency, input.how, reason, randomBytes(24).toString('hex'), at, ctx.staffId
		)).lastInsertRowid;
		// In the payments list as money going back; never counted as a payment (recordPayment adds up the rest).
		const pay = await ctx.db.run(
			`INSERT INTO ${P} (invoice_id, provider, provider_ref, amount_cents, currency, at, staff_id) VALUES (?, 'refund', ?, ?, ?, ?, ?)`,
			inv.id, number, -input.amountCents, inv.currency, at, ctx.staffId
		);
		// Cash handed back counts out of the open cash drawer.
		await countInDrawer(ctx.db, Number(pay.lastInsertRowid), input.how, inv.currency);
		await ctx.db.run(`UPDATE ${I} SET credited_cents = credited_cents + ? WHERE id = ?`, input.amountCents, inv.id);
		await ctx.core.use('terms', 'pin', { kind: 'credit-note', ref: Number(id), at });
		// What it prints now stays with it, word for word: who it is to, its sums, Pricing's address, the terms. A payment
		// removed or taken later changes nothing on it.
		const made = await ctx.db.get<Credit>(`SELECT * FROM ${C} WHERE id = ?`, Number(id));
		const fresh = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, inv.id);
		if (made && fresh) {
			const spec = await creditSpecOf({ ...ctx, settings: ctx.settings ?? {}, terms: ctx.terms ?? {} }, made, fresh);
			await ctx.db.run(`UPDATE ${C} SET kept = ? WHERE id = ?`, withSpec(await keepOf(ctx.core, spec, ctx), spec), made.id);
		}
		await ctx.core.audit('credit_note_issued', 'invoice', inv.id, { credit_note: id, amount_cents: input.amountCents });
		return { ok: true as const, id, number };
	});
}

export const creditsOf = (db: HookContext['db'], invoiceId: number) => db.all<Credit>(`SELECT * FROM ${C} WHERE invoice_id = ? ORDER BY id`, invoiceId);
export const creditPdfName = (c: Pick<Credit, 'number'>) => `${c.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;

async function creditSpecOf(ctx: Pick<PageContext, 'db' | 'core' | 'settings' | 'zone' | 'terms'>, c: Credit, inv: Invoice) {
	const billTo = (await ctx.core.billTo('invoice', inv.id, inv.borrower_id)).party;
	return creditSpec(ctx.db, c, inv, { zone: ctx.zone, terms: ctx.terms, settings: ctx.settings, howWords: REFUND_WAYS[c.how] ?? PROVIDER[c.how] ?? c.how, billTo });
}

/** A credit note as a PDF, as it was when it was made. One from before the whole page was kept adds its sums up again
 *  this once, and keeps them from then on. */
export async function creditPdf(ctx: Pick<PageContext, 'db' | 'core' | 'settings' | 'zone' | 'terms'>, c: Credit) {
	const inv = (await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, c.invoice_id))!;
	const had = keptSpec(c.kept, 'credit-note');
	if (had) return ctx.core.document(withKept(had, c.kept, true));
	const spec = await creditSpecOf(asKept(ctx, c.kept), c, inv);
	await ctx.db.run(`UPDATE ${C} SET kept = ? WHERE id = ?`, withSpec(c.kept || (await keepOf(ctx.core, spec, ctx)), spec), c.id);
	return ctx.core.document(withKept(spec, c.kept, true));
}

/** The staff action: an administrator issues it from the invoice page. */
export async function creditAction(ctx: PageContext & { form: FormData }) {
	if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can issue a credit note.' };
	const id = intOf(ctx.form, 'id');
	const values = { amount: str(ctx.form, 'amount', 20), how: str(ctx.form, 'how', 10), reason: str(ctx.form, 'reason', REASON_MAX) };
	const amount = parseMoney(values.amount);
	if (amount === null) return { ok: false, message: 'Write the amount refunded, like 25.00.', errors: { amount: 'Write the amount refunded, like 25.00.' }, values };
	const r = await issueCredit(ctx, id ?? 0, { amountCents: amount, how: values.how, reason: values.reason });
	if (!r.ok) return { ok: false, message: r.message, errors: r.field ? { [r.field]: r.message } : undefined, values };
	return {
		ok: true,
		message: `Credit note ${r.number} issued for ${money(amount, (await ctx.db.get<{ currency: string }>(`SELECT currency FROM ${I} WHERE id = ?`, id))!.currency)}. Nothing was sent to a payment service: make the refund there yourself if you haven’t.`
	};
}

export async function creditPublicFile(ctx: PublicContext) {
	const c = /^[0-9a-f]{48}$/.test(ctx.rest) ? await ctx.db.get<Credit>(`SELECT * FROM ${C} WHERE token = ?`, ctx.rest) : undefined;
	if (!c) return { missing: 'This credit note link doesn’t work. Ask the people who sent it.' };
	const pdf = await creditPdf(ctx, c);
	if (!pdf.ok) return { missing: pdf.message };
	return { filename: creditPdfName(c), type: 'application/pdf', body: pdf.pdf };
}
