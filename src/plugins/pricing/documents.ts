// A rental house's other documents, built on the invoices already here (opencinecheck.com/docs/developers/notes/compared section 3):
// - Billing in parts: a booking billed by a share (50% now) or by period (a long rental, month by month). The whole is
//   worked out once (the accepted quote's totals, else the booking priced by the rules) and kept as the part plan;
//   each part is an ordinary invoice with one line and a fixed tax (`fixed_tax_cents`), so it is issued, paid,
//   emailed and voided like any other. The parts never add up to more than the whole (`planPart`, partial.ts).
// - Proformas: a draft invoice sent as a proforma gets a PF number (not an invoice number) and a "Proforma invoice"
//   PDF; it can't be changed while it is one; issuing it converts it into the invoice (an INV number).
// - Counter receipts: every payment recorded by hand at the counter gets an RC number and a short PDF.
// - Delivery notes: a booking's gear as a printed list with signature lines (one DN number per booking).
import { randomBytes } from 'node:crypto';
import type { Block, HookContext, PageContext, PluginFileOut, DocumentSpec, DocumentTable } from '../../lib/plugin-api.ts';
import { day, intOf, lw, notice, paperDay, paperWhen, parseDay, str, when } from '../kit.ts';
import {
	addLine, bookingLines, openEnded, currencyOf, lines, newWaiver, priceBooking, rulesAt, shownLines, total, type Invoice
} from './invoices.ts';
import { PROVIDER } from './words.ts';
import { STATUS } from './words.ts';
import { BOOKED_PICKUP, NO_DAYS, money } from './price.ts';
import { rateMp } from './totals.ts';
import { claimNumber } from './numbering.ts';
import { keepOf, paidUpTo, withKept } from './document.ts';
import { leftOf, planPart, readShare, shareWords, type Ask, type Part } from './partial.ts';
import { Q, shownQuoteLines, type Quote } from './quotes.ts';
import { gearFor, keepLine, readAbout, type About, type KeptLine } from './line-parts.ts';

const I = 'p_pricing_invoices';
const L = 'p_pricing_lines';
const P = 'p_pricing_payments';
export const PLANS = 'p_pricing_part_plans';
export const RECEIPTS = 'p_pricing_receipts';
/** Receipts whose payment was taken off again: the customer has the paper, so it is still here to print, as void. */
const VOID_RECEIPTS = 'p_pricing_receipts_void';
export const voidReceiptsMigration = `CREATE TABLE ${VOID_RECEIPTS} (number TEXT PRIMARY KEY, receipt_id INTEGER NOT NULL, invoice_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL, currency TEXT NOT NULL, provider TEXT NOT NULL, at TEXT NOT NULL, kept TEXT NOT NULL, voided_at TEXT NOT NULL, staff_id INTEGER);
CREATE INDEX ${VOID_RECEIPTS}_invoice ON ${VOID_RECEIPTS}(invoice_id);`;
export const NOTES = 'p_pricing_delivery_notes';
/** Payments taken at the counter by hand: the ones a counter receipt is for. */
import { byHand, methodLabels } from './cash.ts';

type Ctx = Pick<PageContext, 'db' | 'core' | 'settings' | 'now' | 'zone' | 'staffId' | 'terms'>;
export interface PartPlanRow {
	id: number; booking_id: number; currency: string; subtotal_cents: number; tax_cents: number; start_at: string; end_at: string;
	source: string; created_at: string; tax_bp?: number | null; tax_mp?: number | null
}

/** The invoice that bills a booking as a whole: not a part of it, nor a second one for what came later. */
export const mainInvoice = (db: Ctx['db'], bookingId: number) =>
	db.get<Invoice>(`SELECT * FROM ${I} WHERE booking_id = ? AND status <> 'void' AND part_plan_id IS NULL AND followup = 0 ORDER BY CASE status WHEN 'draft' THEN 1 ELSE 0 END, id LIMIT 1`, bookingId);

/** What is billed for a booking as a whole. Its invoice's lines and sums when there is one, so a contract says what the
 *  invoice says, with every charge and discount staff put on it; else its accepted quote's; else the booking priced by the
 *  rules now. A draft that follows the booking is priced again (as Recalculate does) and keeps what was added by hand.
 *  Refused in words when gear has no day rate. */
export async function wholeOf(ctx: Ctx, bookingId: number): Promise<{
	ok: true; subtotal: number; tax: number; taxBp: number | null; taxMp: number | null; currency: string; source: string; lines: KeptLine[];
	about: About | null
}
	| { ok: false; message: string }> {
	const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE booking_id = ? AND status = 'accepted' ORDER BY id DESC LIMIT 1`, bookingId);
	const billed = await mainInvoice(ctx.db, bookingId);
	// Issued, sent as a proforma, or made from a quote: it says what it says.
	if (billed && (billed.status !== 'draft' || billed.quote_id || (billed as { proforma_number?: string | null }).proforma_number)) {
		const ls = (await shownLines(ctx, billed)).filter((l) => !l.proposed), about = readAbout(billed.about);
		return {
			ok: true, subtotal: billed.subtotal_cents, tax: billed.tax_cents, taxBp: billed.tax_rate_bp ?? null,
			taxMp: rateMp(billed.tax_rate_mp, billed.tax_rate_bp), currency: billed.currency,
			source: q && billed.quote_id === q.id ? `quote ${q.number}` : 'the rules', about,
			lines: about ? ls.map(keepLine) : ls.map((l) => ({ label: l.label, qty: l.qty, amount: l.amount_cents }))
		};
	}
	if (q && !billed) {
		const ls = await shownQuoteLines(ctx, q);
		return {
			ok: true, subtotal: q.subtotal_cents, tax: q.tax_cents, taxBp: q.tax_bp, taxMp: rateMp(q.tax_mp, q.tax_bp), currency: q.currency,
			source: `quote ${q.number}`, about: readAbout(q.about),
			lines: q.about ? ls.map(keepLine) : ls.map((l) => ({ label: l.label, qty: l.qty, amount: l.amount_cents }))
		};
	}
	const b = await ctx.db.get<{ borrower_id: number }>(`SELECT borrower_id FROM bookings WHERE id = ?`, bookingId);
	if (!b) return { ok: false, message: 'That booking isn’t here.' };
	if (await openEnded(ctx.db, bookingId)) return { ok: false, message: NO_DAYS };
	const unpriced = (await bookingLines(ctx, bookingId)).filter((l) => l.day_cents === null).map((l) => l.name);
	if (unpriced.length) return { ok: false, message: `Set a day rate for ${unpriced.join(', ')} on its model’s page first (0.00 if it’s free).` };
	return ctx.core.transaction(async () => {
		const id = (
			await ctx.db.run(
				`INSERT INTO ${I} (booking_id, borrower_id, status, currency, subtotal_cents, tax_cents, total_cents, paid_cents, token, note, created_at, created_by) VALUES (?, ?, 'draft', ?, 0, 0, 0, 0, ?, '', ?, ?)`,
				bookingId, b.borrower_id, currencyOf(ctx.settings), randomBytes(24).toString('hex'), ctx.now.toISOString(), ctx.staffId
			)
		).lastInsertRowid;
		// The damage waiver too, or a customer signs for less than they are billed: as the booking's draft has it (staff may
		// have taken it off, or added it), else as a new invoice would. The draft's tax, prices and added lines with it.
		const waiver = billed ? (billed.waiver_bp ? { bp: billed.waiver_bp, label: billed.waiver_label ?? '' } : null) : await newWaiver(ctx, b.borrower_id);
		if (waiver) await ctx.db.run(`UPDATE ${I} SET waiver_bp = ?, waiver_label = ? WHERE id = ?`, waiver.bp, waiver.label, id);
		if (billed) await ctx.db.run(
			`UPDATE ${I} SET no_list = (SELECT no_list FROM ${I} WHERE id = ?), tax_bp = (SELECT tax_bp FROM ${I} WHERE id = ?), tax_mp = (SELECT tax_mp FROM ${I} WHERE id = ?) WHERE id = ?`,
			billed.id, billed.id, billed.id, id
		);
		await priceBooking(ctx, id, bookingId);
		if (billed)
			for (const l of (await lines(ctx.db, billed.id)).filter((x) => !x.proposed && !Number(x.auto) && x.kind !== 'waiver'))
				await addLine(ctx.db, id, { kind: l.kind, label: l.label, name: l.name, detail: l.detail, codes: JSON.parse(l.codes || '[]') as string[], qty: l.qty, unit: l.unit_cents, days: l.days });
		await total(ctx.db, id, rulesAt(ctx));
		const inv = (await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id))!;
		const ls = await shownLines(ctx, inv);
		await ctx.db.run(`DELETE FROM ${L} WHERE invoice_id = ?`, id);
		await ctx.db.run(`DELETE FROM ${I} WHERE id = ?`, id);
		return {
			ok: true as const, subtotal: inv.subtotal_cents, tax: inv.tax_cents, taxBp: inv.tax_rate_bp ?? null,
			taxMp: rateMp(inv.tax_rate_mp, inv.tax_rate_bp), currency: inv.currency, source: 'the rules', about: readAbout(inv.about),
			lines: ls.filter((l) => !l.proposed).map(keepLine)
		};
	});
}

export const planOf = (db: Ctx['db'], bookingId: number) => db.get<PartPlanRow>(`SELECT * FROM ${PLANS} WHERE booking_id = ?`, bookingId);
/** The parts so far (drafts too: they are planned), voided ones left out. */
export async function partsOf(db: Ctx['db'], planId: number) {
	return db.all<Invoice & { part_no: number; fixed_tax_cents: number }>(`SELECT * FROM ${I} WHERE part_plan_id = ? AND status <> 'void' ORDER BY part_no, id`, planId);
}
const asParts = (rows: Array<{ subtotal_cents: number; fixed_tax_cents: number | null; tax_cents: number }>): Part[] =>
	rows.map((r) => ({ subtotal: r.subtotal_cents, tax: Number(r.fixed_tax_cents ?? r.tax_cents) }));

/** Make the next part as a draft invoice. One transaction: the plan (made with the first part), the parts so far, the
 *  share, the draft. */
export async function makePart(ctx: Ctx, bookingId: number, ask: Ask, words: string): Promise<{ ok: true; id: number; last: boolean } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const b = await ctx.db.get<{ id: number; borrower_id: number; pickup_at: string; return_at: string }>(`SELECT id, borrower_id, ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, bookingId);
		if (!b) return { ok: false as const, message: 'That booking isn’t here.' };
		let plan = await planOf(ctx.db, bookingId);
		if (!plan) {
			const whole = await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${I} WHERE booking_id = ? AND status <> 'void' AND part_plan_id IS NULL AND status <> 'draft'`, bookingId);
			if (Number(whole?.n ?? 0)) return { ok: false as const, message: 'This booking has an invoice for the whole already. Void it first to bill in parts.' };
			const w = await wholeOf(ctx, bookingId);
			if (!w.ok) return w;
			// A draft invoice for the whole goes: the parts take its place.
			for (const d of await ctx.db.all<{ id: number }>(`SELECT id FROM ${I} WHERE booking_id = ? AND status = 'draft' AND part_plan_id IS NULL`, bookingId)) {
				await ctx.db.run(`DELETE FROM ${L} WHERE invoice_id = ?`, d.id);
				await ctx.db.run(`DELETE FROM ${I} WHERE id = ?`, d.id);
			}
			const pid = (
				await ctx.db.run(
					`INSERT INTO ${PLANS} (booking_id, currency, subtotal_cents, tax_cents, start_at, end_at, source, created_at, created_by, tax_bp, tax_mp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					bookingId, w.currency, w.subtotal, w.tax, b.pickup_at, b.return_at, w.source.slice(0, 60), ctx.now.toISOString(), ctx.staffId,
					w.taxBp, w.taxMp
				)
			).lastInsertRowid;
			plan = (await ctx.db.get<PartPlanRow>(`SELECT * FROM ${PLANS} WHERE id = ?`, pid))!;
		}
		const parts = await partsOf(ctx.db, plan.id);
		const r = planPart({ subtotal: plan.subtotal_cents, tax: plan.tax_cents }, asParts(parts), ask, plan.currency);
		if (!r.ok) return { ok: false as const, message: r.reason };
		const no = Number((await ctx.db.get<{ n: number | null }>(`SELECT max(part_no) AS n FROM ${I} WHERE part_plan_id = ?`, plan.id))?.n ?? 0) + 1;
		const id = (
			await ctx.db.run(
				`INSERT INTO ${I} (booking_id, borrower_id, status, currency, subtotal_cents, tax_cents, total_cents, paid_cents, token, note, created_at, created_by, part_plan_id, part_no, fixed_tax_cents, tax_bp, tax_mp) VALUES (?, ?, 'draft', ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				bookingId, b.borrower_id, plan.currency, randomBytes(24).toString('hex'), String(ctx.settings.invoice_note ?? '').slice(0, 500), ctx.now.toISOString(), ctx.staffId, plan.id, no, r.tax, plan.tax_bp ?? null, rateMp(plan.tax_mp, plan.tax_bp)
			)
		).lastInsertRowid;
		await ctx.core.use('crm', 'billByDefault', { invoiceId: Number(id), borrowerId: b.borrower_id });
		const booking = lw(ctx.terms.booking, 'booking'), gear = await gearFor(ctx.db, bookingId);
		await addLine(ctx.db, id, {
			kind: 'rental', label: `Part ${no}${r.last ? ' (the rest)' : ''} of ${booking} #${bookingId}: ${words}`,
			name: `Part ${no}${r.last ? ' (the rest)' : ''}: ${words}`, detail: gear.words, from: gear.from, qty: 1, unit: r.subtotal
		});
		await total(ctx.db, id, rulesAt(ctx));
		await ctx.core.audit('invoice_part_made', 'invoice', id, { booking: bookingId, part: no, ...(r.last ? { last: true } : {}) });
		return { ok: true as const, id, last: r.last };
	});
}

/** The form's ask: a share, a period (days in the program's zone) or the rest. */
export function readAsk(
	f: FormData, plan: { start_at: string; end_at: string } | null, booking: { pickup_at: string; return_at: string }, zone: string
): { ok: true; ask: Ask; words: string } | { ok: false; errors: Record<string, string>; message: string } {
	const how = str(f, 'how', 10);
	if (how === 'rest') return { ok: true, ask: { kind: 'rest' }, words: 'what is left' };
	if (how === 'period') {
		const from = parseDay(str(f, 'from', 10), zone), to = parseDay(str(f, 'to', 10), zone);
		const errors: Record<string, string> = {};
		if (!from) errors.from = 'Choose the first day of the period.';
		if (!to) errors.to = 'Choose the last day of the period.';
		if (from && to && to < from) errors.to = 'The last day has to be on or after the first.';
		if (Object.keys(errors).length) return { ok: false, errors, message: 'Choose the period’s first and last days.' };
		const end = new Date(to!.getTime() + 86_400_000);
		const s = plan?.start_at ?? booking.pickup_at, e = plan?.end_at ?? booking.return_at;
		return { ok: true, ask: { kind: 'period', start: new Date(s).getTime(), end: new Date(e).getTime(), from: from!.getTime(), to: end.getTime() }, words: `${day(from!, zone)} to ${day(to!, zone)}` };
	}
	const bp = readShare(str(f, 'share', 10));
	if (!bp) return { ok: false, errors: { share: 'Write a share from 0.01 to 100, like 50.' }, message: 'Write a share from 0.01 to 100, like 50.' };
	return { ok: true, ask: { kind: 'percent', bp }, words: `${shareWords(bp)} of the total` };
}

/** Bill in parts: /p/pricing/parts?booking=N. */
export async function partsPage(ctx: PageContext) {
	const bookingId = intOf(ctx.url.searchParams, 'booking');
	const b = bookingId
		? await ctx.db.get<{ id: number; pickup_at: string; return_at: string; status: string }>(`SELECT id, ${BOOKED_PICKUP}, return_at, status FROM bookings WHERE id = ?`, bookingId)
		: undefined;
	const booking = lw(ctx.terms.booking, 'booking');
	if (!b) return { title: 'Bill in parts', blocks: [notice('warn', `No ${booking} chosen`, `Open a ${booking} and choose Bill in parts.`)] };
	const plan = await planOf(ctx.db, b.id);
	const parts = plan ? await partsOf(ctx.db, plan.id) : [];
	const blocks: Block[] = [{ type: 'links', style: 'plain', items: [{ label: `Back to ${booking} #${b.id}`, href: `/bookings/${b.id}` }] }];
	if (plan) {
		const m = (c: number) => money(c, plan.currency);
		const whole = plan.subtotal_cents + plan.tax_cents;
		const left = leftOf({ subtotal: plan.subtotal_cents, tax: plan.tax_cents }, asParts(parts));
		blocks.push({
			type: 'stats',
			items: [{ label: 'The whole', value: m(whole) }, { label: 'Billed in parts', value: m(whole - left.subtotal - left.tax) }, { label: 'Left to bill', value: m(left.subtotal + left.tax) }]
		} as Block);
		blocks.push({
			type: 'text',
			text: `The whole is ${m(whole)} (${m(plan.subtotal_cents)} before tax), from ${plan.source}, fixed when the first part was made. The parts never add up to more; the last one bills exactly what is left.`
		});
		blocks.push({
			type: 'table',
			caption: 'The parts',
			columns: ['Part', 'Invoice', 'Status', 'Before tax', 'Tax', 'Total'],
			rows: parts.map((p) =>
				({ cells: [
					`Part ${p.part_no}`, { text: p.number ?? `Draft ${p.id}`, href: `/p/pricing/invoice?id=${p.id}` },
					STATUS[p.status]?.text ?? p.status, m(p.subtotal_cents), m(Number(p.fixed_tax_cents ?? p.tax_cents)), m(p.total_cents)
				] })),
			empty: 'No parts yet.',
			foot: [[
				'Total of the parts', '', '', m(parts.reduce((n, p) => n + p.subtotal_cents, 0)),
				m(parts.reduce((n, p) => n + Number(p.fixed_tax_cents ?? p.tax_cents), 0)), m(parts.reduce((n, p) => n + p.total_cents, 0))
			]]
		} as Block);
		if (left.subtotal + left.tax <= 0) blocks.push(notice('ok', 'Everything is billed', 'The parts add up to the whole. Void a part to bill it again.'));
	} else {
		blocks.push({
			type: 'text',
			text: `Bill this ${booking} in parts: a share now (50%, say) and the rest later, or a long rental month by month. The whole is worked out when you make the first part: the accepted quote’s total, or the ${booking} priced by the rules. A draft invoice for the whole is replaced by the parts.`
		});
	}
	if (!plan || leftOf({ subtotal: plan.subtotal_cents, tax: plan.tax_cents }, asParts(parts)).subtotal + leftOf({ subtotal: plan.subtotal_cents, tax: plan.tax_cents }, asParts(parts)).tax > 0)
		blocks.push({
			type: 'form',
			action: 'part',
			submit: 'Make the part as a draft invoice',
			fields: [
				{ name: 'booking', label: 'Booking', type: 'hidden', value: b.id },
				{
					name: 'how', label: 'Bill', type: 'select', required: true, value: 'percent',
					options: [{ value: 'percent', label: 'A share of the total' }, { value: 'period', label: 'A period of the rental' }, ...(plan ? [{ value: 'rest', label: 'What is left' }] : [])]
				},
				{ name: 'share', label: 'Share (percent)', type: 'text', max: 10, value: '50', hint: 'For a share: 50 bills half of the total.' },
				{ name: 'from', label: 'Period’s first day', type: 'date', hint: 'For a period: the rental’s days in it are billed.' },
				{ name: 'to', label: 'Period’s last day', type: 'date' }
			]
		});
	return { title: `Bill ${booking} #${b.id} in parts`, blocks };
}

export const partsActions = {
	async part(ctx: PageContext & { form: FormData }) {
		const bookingId = intOf(ctx.form, 'booking') ?? 0;
		const b = await ctx.db.get<{ pickup_at: string; return_at: string }>(`SELECT ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, bookingId);
		if (!b) return { ok: false, message: 'That booking isn’t here.' };
		const a = readAsk(ctx.form, (await planOf(ctx.db, bookingId)) ?? null, b, ctx.zone);
		if (!a.ok) return {
			ok: false, message: a.message, errors: a.errors,
			values: { how: str(ctx.form, 'how', 10), share: str(ctx.form, 'share', 10), from: str(ctx.form, 'from', 10), to: str(ctx.form, 'to', 10) }
		};
		const r = await makePart(ctx, bookingId, a.ask, a.words);
		return r.ok ? { redirect: `/p/pricing/invoice?id=${r.id}` } : r;
	},
	async deletePart(ctx: PageContext & { form: FormData }) {
		const id = intOf(ctx.form, 'id') ?? 0;
		return ctx.core.transaction(async () => {
			const inv = await ctx.db.get<Invoice & { part_plan_id: number | null }>(`SELECT * FROM ${I} WHERE id = ?`, id);
			if (!inv || inv.status !== 'draft' || !inv.part_plan_id) return { ok: false, message: 'Only a draft part can be deleted.' };
			await ctx.db.run(`DELETE FROM ${L} WHERE invoice_id = ?`, id);
			await ctx.db.run(`DELETE FROM ${I} WHERE id = ?`, id);
			await ctx.core.audit('invoice_part_deleted', 'invoice', id, { booking: inv.booking_id ?? 0 });
			return { redirect: `/p/pricing/parts?booking=${inv.booking_id}` };
		});
	}
};

// ---------- proformas ----------

/** Send a draft as a proforma: a PF number, and it can't be changed while it is one. */
export async function makeProforma(ctx: Ctx, id: number): Promise<{ ok: true; number: string } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const inv = await ctx.db.get<Invoice & { proforma_number: string | null }>(`SELECT * FROM ${I} WHERE id = ?`, id);
		if (!inv || inv.status !== 'draft') return { ok: false as const, message: 'A proforma is made from a draft invoice.' };
		if (inv.proforma_number) return { ok: false as const, message: `It is proforma ${inv.proforma_number} already.` };
		const ls = await ctx.db.all<{ proposed: number }>(`SELECT proposed FROM ${L} WHERE invoice_id = ?`, id);
		if (!ls.length) return { ok: false as const, message: 'There is nothing on it yet. Add a charge first.' };
		if (ls.some((l) => l.proposed)) return { ok: false as const, message: 'Keep or drop the suggested charges first (marked Suggested).' };
		const number = await claimNumber(ctx, 'proforma', id);
		await ctx.db.run(`UPDATE ${I} SET proforma_number = ?, proforma_at = ? WHERE id = ?`, number, ctx.now.toISOString(), id);
		await ctx.core.audit('proforma_made', 'invoice', id, { total_cents: inv.total_cents });
		return { ok: true as const, number };
	});
}
/** Take a draft back from being a proforma, to change it (its PF number stays spent; a new proforma gets a new one). */
export async function dropProforma(ctx: Ctx, id: number) {
	const r = await ctx.db.run(`UPDATE ${I} SET proforma_number = NULL, proforma_at = NULL WHERE id = ? AND status = 'draft' AND proforma_number IS NOT NULL`, id);
	if (r.changes) await ctx.core.audit('proforma_withdrawn', 'invoice', id, {});
	return r.changes > 0;
}
/** Why a draft can't be changed now (a proforma, or a part), or null. */
export function lockedWords(inv: { proforma_number?: string | null; part_plan_id?: number | null }, booking = 'booking'): string | null {
	if (inv.proforma_number) return `This draft was sent as proforma ${inv.proforma_number}, so it can’t be changed. Take it back from being a proforma first, or issue it as the invoice.`;
	if (inv.part_plan_id) return `This is a part of a ${booking} billed in parts: its amount is the planned share. Delete it and make the part again instead.`;
	return null;
}

// ---------- counter receipts ----------

/** A receipt for a payment taken by hand (inside the payment's transaction). Once per payment. */
export async function receiptFor(ctx: Pick<HookContext, 'db' | 'now' | 'zone' | 'core'>, paymentId: number, staffId: number | null): Promise<string | null> {
	const p = await ctx.db.get<{ provider: string }>(`SELECT provider FROM ${P} WHERE id = ?`, paymentId);
	if (!p || !byHand(p.provider)) return null;
	const had = await ctx.db.get<{ number: string }>(`SELECT number FROM ${RECEIPTS} WHERE payment_id = ?`, paymentId);
	if (had) return had.number;
	const number = await claimNumber(ctx, 'receipt', paymentId);
	await ctx.db.run(`INSERT INTO ${RECEIPTS} (number, payment_id, at, staff_id) VALUES (?, ?, ?, ?)`, number, paymentId, ctx.now.toISOString(), staffId);
	await keepReceipt(ctx, (await receiptRow(ctx.db, 'payment_id', paymentId))!);
	await ctx.core.audit('receipt_made', 'invoice', paymentId, {});
	return number;
}

export async function receiptsOf(db: Ctx['db'], invoiceId: number) {
	return db.all<{ id: number; number: string; at: string; amount_cents: number; provider: string; currency: string }>(
		`SELECT r.id, r.number, r.at, p.amount_cents, p.provider, p.currency FROM ${RECEIPTS} r JOIN ${P} p ON p.id = r.payment_id WHERE p.invoice_id = ? ORDER BY r.id`,
		invoiceId
	);
}

/** Receipts of an invoice whose payment was taken off, with the day it was. */
const voidReceiptsOf = (db: Ctx['db'], invoiceId: number) =>
	db.all<{ number: string; at: string; amount_cents: number; provider: string; currency: string; voided_at: string; receipt_id: number }>(
		`SELECT number, receipt_id, at, amount_cents, provider, currency, voided_at FROM ${VOID_RECEIPTS} WHERE invoice_id = ? ORDER BY receipt_id, number`,
		invoiceId
	);

/** Before a payment is taken off: its receipt moves to the void ones, with the page as it was handed over. */
export async function voidReceipt(ctx: Pick<HookContext, 'db' | 'zone' | 'core' | 'now'>, paymentId: number, staffId: number | null): Promise<void> {
	const r = await receiptRow(ctx.db, 'payment_id', paymentId);
	if (!r) return;
	const kept = r.kept || (await keepReceipt(ctx, r));
	await ctx.db.run(
		`INSERT INTO ${VOID_RECEIPTS} (number, receipt_id, invoice_id, amount_cents, currency, provider, at, kept, voided_at, staff_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.number, r.id, r.invoice_id, r.amount_cents, r.currency, r.provider, r.at, kept, ctx.now.toISOString(), staffId
	);
	await ctx.db.run(`DELETE FROM ${RECEIPTS} WHERE id = ?`, r.id);
}

interface Receipt {
	id: number; number: string; at: string; kept: string | null; payment_id: number; amount_cents: number; currency: string; provider: string;
	provider_ref: string; invoice_id: number
}
const receiptRow = (db: Ctx['db'], by: 'id' | 'payment_id', id: number) =>
	db.get<Receipt>(
		`SELECT r.id, r.number, r.at, r.kept, r.payment_id, p.amount_cents, p.currency, p.provider, p.provider_ref, p.invoice_id FROM ${RECEIPTS} r JOIN ${P} p ON p.id = r.payment_id WHERE r.${by} = ?`,
		id
	);

/** What a receipt says. What is still owed is what was owed after this payment: a later one changes nothing on it. */
async function receiptSpec(ctx: Pick<HookContext, 'db' | 'zone'>, r: Receipt): Promise<DocumentSpec> {
	const inv = (await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, r.invoice_id))!;
	const who = await ctx.db.get<{ name: string; email: string }>(`SELECT name, email FROM borrowers WHERE id = ?`, inv.borrower_id);
	const m = (c: number) => money(c, r.currency);
	return {
		kind: 'receipt',
		ref: r.id,
		title: 'Receipt',
		number: r.number,
		stamp: { text: 'Paid', tone: 'ok' },
		parties: [{ label: 'Received from', lines: [who?.name ?? 'Unknown', who?.email ?? ''].filter(Boolean) }, { label: 'For invoice', lines: [inv.number ?? `Draft ${inv.id}`] }],
		facts: [
			{ label: 'Date', value: paperWhen(r.at, ctx.zone).replace(/^\w+, /, '') },
			{ label: 'Paid by', value: (await methodLabels(ctx.db))[r.provider] ?? PROVIDER[r.provider] ?? r.provider },
			{ label: 'Amount', value: m(r.amount_cents) }
		],
		table: {
			columns: [{ label: 'Description', width: 6 }, { label: 'Amount', align: 'right', width: 1.6 }],
			rows: [[`Payment on invoice ${inv.number ?? inv.id}`, m(r.amount_cents)]],
			totals: [
				{ label: 'Received', value: m(r.amount_cents), strong: true },
				{ label: 'Still owed on the invoice', value: m(Math.max(0, inv.total_cents - (await paidUpTo(ctx.db, inv.id, r.payment_id)))) }
			]
		},
		sections: [{ text: `Thank you. Keep this receipt for your records.` }],
		fill: { title: 'Receipt' }
	};
}

/** Keeps the page as it is now on its row.
 * @returns What was kept. */
async function keepReceipt(ctx: Pick<HookContext, 'db' | 'zone' | 'core'> & { settings?: Record<string, unknown> }, r: Receipt): Promise<string> {
	const spec = await receiptSpec(ctx, r), kept = JSON.stringify({ spec, kept: await keepOf(ctx.core, spec, ctx) });
	await ctx.db.run(`UPDATE ${RECEIPTS} SET kept = ? WHERE id = ?`, kept, r.id);
	return kept;
}

/** The receipt as it was handed over, kept on its row: the customer's copy and a reprint always agree. */
function keptReceipt(raw: string | null): DocumentSpec | null {
	if (!raw) return null;
	try {
		const k = JSON.parse(raw) as { spec?: DocumentSpec; kept?: string };
		return k.spec?.kind === 'receipt' ? withKept(k.spec, k.kept, true) : null;
	} catch {
		return null;
	}
}

/** A receipt as a PDF, as it was when it was made. One from before that was kept is kept the first time it is printed.
 *  One whose payment was taken off says it is void, and since when. */
export async function receiptPdf(ctx: Pick<PageContext, 'db' | 'core' | 'zone' | 'settings'>, receiptId: number): Promise<PluginFileOut> {
	const r = await receiptRow(ctx.db, 'id', receiptId);
	const gone = r
		? undefined
		: await ctx.db.get<{ number: string; kept: string; voided_at: string }>(`SELECT number, kept, voided_at FROM ${VOID_RECEIPTS} WHERE receipt_id = ? ORDER BY voided_at DESC LIMIT 1`, receiptId);
	if (!r && !gone) return { filename: 'no-receipt.txt', type: 'text/plain', body: '', missing: 'There is no such receipt.' };
	let spec = keptReceipt(r ? r.kept || (await keepReceipt(ctx, r)) : gone!.kept)!;
	if (gone) spec = {
		...spec, stamp: { text: 'Void', tone: 'danger' },
		sections: [{ text: `Void since ${paperDay(gone.voided_at, ctx.zone)}: this payment was recorded by mistake and taken off the invoice.` }]
	};
	const out = await ctx.core.document(spec);
	if (!out.ok) return { filename: 'receipt-not-made.txt', type: 'text/plain', body: out.message };
	return { filename: `${r?.number ?? gone!.number}.pdf`, type: 'application/pdf', body: out.pdf };
}

// ---------- delivery notes ----------

/** The delivery note's table: what was handed out, as on the checkout list, then what isn't picked yet. */
export async function deliveryTable(core: Ctx['core'], bookingId: number): Promise<{ table: DocumentTable; pieces: number }> {
	const went = await core.bookingList?.(bookingId, 'out', { table: true });
	const left = await core.bookingList?.(bookingId, 'pull');
	const columns = went?.table?.columns ?? [{ label: 'Qty', align: 'right' as const, width: 0.5 }, { label: 'Item', width: 4 }, { label: 'Code', width: 1.5 }];
	const rows = left?.groups.flatMap((g) => g.rows) ?? [];
	return {
		table: {
			columns,
			rows: [
				...(went?.table?.rows ?? []),
				...(rows.length
					? [
						{ group: 'Not picked yet', value: `${left!.pieces} ${left!.pieces === 1 ? 'piece' : 'pieces'}` },
						...rows.map((r) => columns.map((_, i) => (i === 0 ? String(r.qty) : i === 1 ? r.name : '')))
					]
					: [])
			]
		},
		pieces: (went?.pieces ?? 0) + (left?.pieces ?? 0)
	};
}

export async function deliveryPdf(ctx: Pick<PageContext, 'db' | 'core' | 'zone' | 'settings' | 'terms' | 'now'>, bookingId: number): Promise<PluginFileOut> {
	const b = await ctx.db.get<{ id: number; borrower_id: number; pickup_at: string; return_at: string }>(`SELECT id, borrower_id, pickup_at, return_at FROM bookings WHERE id = ?`, bookingId);
	if (!b) return { filename: 'no-booking.txt', type: 'text/plain', body: '', missing: 'There is no such booking.' };
	const number = await ctx.core.transaction(async () => {
		const had = await ctx.db.get<{ number: string }>(`SELECT number FROM ${NOTES} WHERE booking_id = ?`, bookingId);
		if (had) return had.number;
		const n = await claimNumber(ctx, 'delivery', bookingId);
		await ctx.db.run(`INSERT INTO ${NOTES} (booking_id, number, at) VALUES (?, ?, ?)`, bookingId, n, ctx.now.toISOString());
		await ctx.core.audit('delivery_note_made', 'booking', bookingId, { number: n });
		return n;
	});
	const who = await ctx.db.get<{ name: string; email: string; group_name: string }>(`SELECT name, email, group_name FROM borrowers WHERE id = ?`, b.borrower_id);
	const { table, pieces } = await deliveryTable(ctx.core, bookingId);
	const booking = lw(ctx.terms.booking, 'booking');
	const out = await ctx.core.document({
		kind: 'delivery-note',
		ref: bookingId,
		title: 'Delivery note',
		number,
		parties: [
			{ label: 'Deliver to', lines: [who?.name ?? 'Unknown', who?.email ?? '', who?.group_name ?? ''].filter(Boolean) },
			{ label: `${booking.charAt(0).toUpperCase()}${booking.slice(1)}`, lines: [`#${b.id}`] }
		],
		// Printed again after a change it keeps its number, so when it was printed says which copy is the newer one.
		facts: [
			{ label: 'Pickup', value: paperWhen(b.pickup_at, ctx.zone) }, { label: 'Back by', value: paperWhen(b.return_at, ctx.zone) },
			{ label: 'Pieces', value: String(pieces) }, { label: 'Printed', value: paperWhen(ctx.now, ctx.zone) }
		],
		intro: 'Check every piece against this list when it is handed over and when it comes back. Sign at the end.',
		table,
		signatures: [
			{ label: 'Handed over by', name: '', blank: true },
			{ label: 'Received by', name: '', blank: true },
			{ label: 'Returned by', name: '', blank: true },
			{ label: 'Checked back in by', name: '', blank: true }
		],
		fill: { title: 'Delivery note' }
	});
	if (!out.ok) return { filename: 'delivery-note-not-made.txt', type: 'text/plain', body: out.message };
	return { filename: `${number}.pdf`, type: 'application/pdf', body: out.pdf };
}

// ---------- the invoice page's part ----------

export async function invoiceDocBlocks(
	ctx: PageContext,
	inv: Invoice & { proforma_number?: string | null; proforma_at?: string | null; part_plan_id?: number | null; part_no?: number | null }
): Promise<Block[]> {
	const blocks: Block[] = [];
	const booking = lw(ctx.terms.booking, 'booking');
	if (inv.part_plan_id)
		blocks.push({
			type: 'notice', tone: 'info', title: `Part ${inv.part_no} of ${booking} #${inv.booking_id}, billed in parts`,
			text: 'Its amount is the planned share, so its charges can’t be changed.',
			action: { label: 'See every part', href: `/p/pricing/parts?booking=${inv.booking_id}` }
		} as Block);
	if (inv.status === 'draft' && inv.part_plan_id)
		blocks.push({ type: 'form', action: 'deletePart', submit: 'Delete this draft part', tone: 'quiet', fields: [{ name: 'id', label: 'Invoice', type: 'hidden', value: inv.id }] });
	if (inv.status === 'draft') {
		const fields = [{ name: 'id', label: 'Invoice', type: 'hidden' as const, value: inv.id }];
		blocks.push({
			type: 'fold',
			title: 'Proforma',
			id: 'proforma',
			note: inv.proforma_number ? `Sent as ${inv.proforma_number}` : 'Not a proforma',
			open: !!inv.proforma_number,
			blocks: inv.proforma_number
				? [
						{
							type: 'text',
							text: `This draft is proforma ${inv.proforma_number}, made ${when(inv.proforma_at!, ctx.zone)}: a document to pay against, not an invoice. Issue it (above) to convert it into the invoice; it then takes an invoice number.`
						},
						{ type: 'links', items: [{ label: 'Download the proforma (PDF)', href: `/p/pricing/files/proforma.pdf?id=${inv.id}` }] },
						{ type: 'form', action: 'unproforma', submit: 'Take it back to change it', tone: 'quiet', fields }
					]
				: [
						{
							type: 'text',
							text: 'A proforma is invoice-shaped but isn’t an invoice: it has its own number (not one from the invoice sequence) and says Proforma. Send it before the rental; issue it later to make the invoice.'
						},
						{ type: 'form', action: 'proforma', submit: 'Make it a proforma', fields }
					]
		} as Block);
	}
	const rs = await receiptsOf(ctx.db, inv.id);
	const labels = await methodLabels(ctx.db), gone = await voidReceiptsOf(ctx.db, inv.id);
	if (rs.length || gone.length)
		blocks.push({
			type: 'table', caption: 'Counter receipts', columns: ['Receipt', 'When', 'How', 'Amount', 'PDF'],
			rows: rs.map((r) =>
				({
					cells: [
						r.number, when(r.at, ctx.zone), labels[r.provider] ?? PROVIDER[r.provider] ?? r.provider, money(r.amount_cents, r.currency),
						{ text: `Download ${r.number}`, href: `/p/pricing/files/receipt.pdf?id=${r.id}` }
					]
				})).concat(
				gone.map((r) =>
					({ cells: [
						r.number, when(r.at, ctx.zone), `Void since ${when(r.voided_at, ctx.zone)}`, money(r.amount_cents, r.currency),
						{ text: `Download ${r.number}`, href: `/p/pricing/files/receipt.pdf?id=${r.receipt_id}` }
					] }))
			)
		} as Block);
	return blocks;
}

export const docInvoiceActions = {
	async proforma(ctx: PageContext & { form: FormData }) {
		const r = await makeProforma(ctx, intOf(ctx.form, 'id') ?? 0);
		return r.ok ? { ok: true, message: `Made proforma ${r.number}. Download it below and send it.` } : r;
	},
	async unproforma(ctx: PageContext & { form: FormData }) {
		return (await dropProforma(ctx, intOf(ctx.form, 'id') ?? 0))
			? { ok: true, message: 'It is an ordinary draft again. A new proforma gets a new number.' }
			: { ok: false, message: 'It isn’t a proforma.' };
	},
	deletePart: partsActions.deletePart
};
