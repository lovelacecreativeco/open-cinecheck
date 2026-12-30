// What Pricing offers other plugins (`provides`, called through `ctx.core.use('pricing', name, args)`): day rates, the
// price of a cart for dates, and an invoice made from a booking with a deposit, ready to pay. The Storefront plugin
// uses all three. A cart is priced with the same day count (`chargedDays`), line amounts and sums (`sumLines`) an
// invoice uses, so what a customer is shown before booking is the invoice's total (tests/unit/storefront.test.ts).
import type { HookContext } from '../../lib/plugin-api.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { BOOKED_PICKUP, chargedDays, chargedFrom, dayWords, NO_DAYS } from './price.ts';
import { depositCents, lineAmount, rentalUnit, sumLines, sumLinesAt, toMp } from './totals.ts';
import { cameLate, bookingLines, createInvoice, currencyOf, issueInvoice, link, lines, rulesAt, total, type Invoice } from './invoices.ts';
import { waiverCents, waiverName } from './waiver.ts';
import { creditsOf } from './income.ts';
import { shareOut, type BookedPackage } from '../package-kit.ts';

const I = 'p_pricing_invoices';
const R = 'p_pricing_rates';
type O = Record<string, unknown>;
const obj = (x: unknown): O => (x && typeof x === 'object' && !Array.isArray(x) ? (x as O) : {});
const id = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) < 2 ** 31 ? (v as number) : null);
const bp = (v: unknown) => (Number.isFinite(v) ? Math.round(Math.min(10000, Math.max(0, v as number))) : 0);
const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(id).filter((x): x is number => x !== null))].slice(0, 500) : []);

export interface Rates { currency: string; models: Record<number, number>; kitModels: Record<number, number> }

/** Day rates (whole cents) of these models and kit models; one with no rate set is left out. */
export async function rates(ctx: HookContext, args: unknown): Promise<Rates> {
	const a = obj(args), m = ids(a.models), k = ids(a.kitModels);
	const out: Rates = { currency: currencyOf(ctx.settings), models: {}, kitModels: {} };
	if (m.length)
		for (const r of await ctx.db.all<{ id: number; c: number | null }>(
			`SELECT x.id, r.day_cents AS c FROM models x JOIN ${R} r ON r.target = 'm' || x.id AND r.made = x.created_at WHERE x.id IN (${m.map(() => '?').join(', ')})`,
			...m
		))
			if (r.c !== null && r.c !== undefined) out.models[r.id] = Number(r.c);
	if (k.length)
		for (const r of await ctx.db.all<{ id: number; c: number | null }>(
			`SELECT x.id, r.day_cents AS c FROM kit_models x JOIN ${R} r ON r.target = 'k' || x.id AND r.made = x.created_at WHERE x.id IN (${k.map(() => '?').join(', ')})`,
			...k
		))
			if (r.c !== null && r.c !== undefined) out.kitModels[r.id] = Number(r.c);
	return out;
}

/** What packages rent for a day, by id (none without the Packages plugin). */
export const packagePrices = async (ctx: Pick<HookContext, 'core'>, ids: number[]) =>
	(await ctx.core.use<Record<number, { name: string; dayCents: number | null }>>('packages', 'prices', { ids })) ?? {};

export interface CartPrice {
	currency: string;
	days: number;
	/** "3 days", or how the days came to the charge ("9 days booked, charged as 5: …"). */
	daysWords: string;
	lines: Array<{ modelId: number | null; kitModelId: number | null; packageId: number | null; qty: number; dayCents: number | null; amountCents: number }>;
	/** Lines with no day rate set: priced at 0 here, and an invoice for them can't be issued until a rate is set. */
	unpriced: number;
	rentalCents: number;
	waiverCents: number;
	subtotalCents: number;
	taxCents: number;
	totalCents: number;
	depositCents: number;
	/** What is left after the deposit. */
	laterCents: number;
	taxPct: number;
}

/** A cart priced for its dates, as its invoice would be: each line's day rate × the days charged × how many, a waiver
 *  of `waiverBp` hundredths of a percent of the rental, tax, and a deposit of `depositBp` of the total. With `bookingId`
 *  in place of `lines`, what that booking holds, its packages at their price. */
export async function priceCart(ctx: HookContext, args: unknown): Promise<CartPrice | { error: string }> {
	const a = obj(args);
	const pickup = new Date(String(a.pickupAt ?? '')), ret = new Date(String(a.returnAt ?? ''));
	if (Number.isNaN(pickup.getTime()) || Number.isNaN(ret.getTime()) || !(ret > pickup)) return { error: 'The return must be after the pick-up.' };
	if (isNoEnd(ret)) return { error: NO_DAYS };
	const raw = (Array.isArray(a.lines) ? a.lines : []).slice(0, 200).map(obj);
	const want = raw.map((l) =>
		({
			modelId: id(l.modelId), kitModelId: id(l.kitModelId), packageId: id(l.packageId),
			qty: Math.max(0, Math.min(999, Math.round(Number(l.qty) || 0)))
		})).filter((l) => l.qty > 0 && [l.modelId, l.kitModelId, l.packageId].filter((x) => x !== null).length === 1);
	const r = rulesAt(ctx);
	const cur = currencyOf(ctx.settings);
	const d = chargedDays(pickup, ret, r, ctx.zone);
	const rt = await rates(ctx, { models: want.map((l) => l.modelId).filter(Boolean), kitModels: want.map((l) => l.kitModelId).filter(Boolean) });
	const boxed = want.some((l) => l.packageId) ? await packagePrices(ctx, want.flatMap((l) => (l.packageId ? [l.packageId] : []))) : {};
	const at = <T extends { qty: number }>(l: T, dayCents: number | null) => ({ ...l, dayCents, amountCents: lineAmount(l.qty, rentalUnit(dayCents ?? 0, d.days)) });
	const bookingId = id(a.bookingId);
	const out = bookingId
		? (await bookingLines(ctx, bookingId)).map((l) => {
				const n = Number(l.target.slice(1));
				return at({ modelId: l.target[0] === 'm' ? n : null, kitModelId: l.target[0] === 'k' ? n : null, packageId: l.target[0] === 'p' ? n : null, qty: l.qty }, l.day_cents);
			})
		: want.map((l) => at(l, l.packageId ? (boxed[l.packageId]?.dayCents ?? null) : l.modelId ? (rt.models[l.modelId] ?? null) : (rt.kitModels[l.kitModelId!] ?? null)));
	const rental = sumLines(out.map((l) => l.amountCents), 0, cur).subtotal;
	const waiver = waiverCents(rental, bp(a.waiverBp));
	const sums = sumLinesAt([...out.map((l) => l.amountCents), ...(waiver ? [waiver] : [])], toMp(r.taxPct), cur);
	const dep = depositCents('percent', bp(a.depositBp), sums.total, cur);
	return {
		currency: cur, days: d.days, daysWords: dayWords(d, r), lines: out, unpriced: out.filter((l) => l.dayCents === null).length,
		rentalCents: rental, waiverCents: waiver, subtotalCents: sums.subtotal, taxCents: sums.tax, totalCents: sums.total, depositCents: dep, laterCents: sums.total - dep, taxPct: r.taxPct
	};
}

/** A waiver of `bp` hundredths of a percent of a rental, rounded to the cent: the one rule (waiver.ts) every invoice's
 *  waiver line uses, so the cart's waiver is the invoice's. */
export { waiverCents };

export interface MadeInvoice { ok: true; id: number; number: string | null; issued: boolean; url: string; path: string; currency: string; totalCents: number; depositCents: number; note?: string }

/** An invoice for a booking (its rental lines worked out as usual, at the day rates the shop showed: never a price
 *  list), with a waiver line (kind `waiver`, the same line staff add on any invoice) and a deposit, issued so its
 *  pay page opens. Left a draft, with the reason in `note`, when it can't be issued yet (gear with no day rate):
 *  staff finish it. One invoice per booking: a booking that has one gets it back unchanged. */
export async function invoiceForBooking(ctx: HookContext, args: unknown): Promise<MadeInvoice | { ok: false; message: string }> {
	const a = obj(args);
	const bookingId = id(a.bookingId);
	if (!bookingId) return { ok: false, message: 'Which booking?' };
	const label = waiverName(a.waiverLabel);
	return ctx.core.transaction(async () => {
		const had = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE booking_id = ? AND status <> 'void' ORDER BY id DESC LIMIT 1`, bookingId);
		let invId: number;
		if (had) invId = had.id;
		else {
			const w = bp(a.waiverBp);
			const made = await createInvoice(ctx, bookingId, { waiver: w ? { bp: w, label } : null, noList: true });
			if (!made.ok) return { ok: false as const, message: made.message };
			invId = made.id;
			await ctx.db.run(`UPDATE ${I} SET deposit_kind = ?, deposit_value = ? WHERE id = ?`, bp(a.depositBp) ? 'percent' : 'none', bp(a.depositBp), invId);
			await total(ctx.db, invId, rulesAt(ctx));
		}
		let note: string | undefined;
		const now = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, invId);
		if (now?.status === 'draft' && a.issue !== false) {
			const r = await issueInvoice(ctx, invId);
			if (!r.ok) note = r.message;
		}
		const inv = (await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, invId))!;
		const path = `/pub/pricing/invoice/${inv.token}`;
		return {
			ok: true as const, id: inv.id, number: inv.number, issued: inv.status !== 'draft',
			url: inv.status === 'draft' ? '' : link(ctx.core, inv.token) || path, path: inv.status === 'draft' ? '' : path,
			currency: inv.currency, totalCents: inv.total_cents, depositCents: inv.deposit_cents ?? 0, ...(note ? { note } : {})
		};
	});
}

export interface InvoiceSummary {
	id: number; number: string | null; status: 'draft' | 'open' | 'paid' | 'void'; currency: string;
	lines: Array<{ kind: string; label: string; qty: number; amountCents: number }>;
	rentalCents: number; otherCents: number; subtotalCents: number; taxCents: number; totalCents: number;
	depositCents: number; paidCents: number;
	/** What is still owed after payments so far. */
	owedCents: number;
	/** The invoice's pay page (a path), once it is issued; '' while it is a draft or void. */
	payPath: string;
	payUrl: string;
}
/** An invoice's lines and totals for another plugin's page (the Storefront's confirmation): by its id, or the newest
 *  live invoice of `bookingId`. Never anything about the person. Null when there is none. */
export async function invoiceSummary(ctx: HookContext, args: unknown): Promise<InvoiceSummary | null> {
	const a = obj(args);
	const byId = id(a.invoiceId), byBooking = id(a.bookingId);
	const inv = byId
		? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, byId)
		: byBooking
			? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE booking_id = ? AND status <> 'void' ORDER BY id DESC LIMIT 1`, byBooking)
			: undefined;
	if (!inv) return null;
	const ls = (await lines(ctx.db, inv.id)).filter((l) => !l.proposed);
	const rental = ls.filter((l) => l.kind === 'rental').reduce((n, l) => n + l.amount_cents, 0);
	const live = inv.status === 'open' || inv.status === 'paid';
	const path = live ? `/pub/pricing/invoice/${inv.token}` : '';
	return {
		id: inv.id, number: inv.number, status: inv.status, currency: inv.currency,
		lines: ls.map((l) => ({ kind: l.kind, label: l.label, qty: l.qty, amountCents: l.amount_cents })),
		rentalCents: rental, otherCents: inv.subtotal_cents - rental, subtotalCents: inv.subtotal_cents, taxCents: inv.tax_cents, totalCents: inv.total_cents,
		depositCents: inv.deposit_cents ?? 0, paidCents: inv.paid_cents, owedCents: Math.max(0, inv.total_cents - inv.paid_cents),
		payPath: path, payUrl: live ? link(ctx.core, inv.token) || path : ''
	};
}

/** Void a booking's invoice while it is still a draft (a shop order staff declined): nothing was sent, so nothing is
 *  owed. An issued invoice is left alone (staff void it on its page, where a credit note may be needed). */
export async function voidDraft(ctx: HookContext, args: unknown): Promise<{ ok: boolean }> {
	const bookingId = id(obj(args).bookingId);
	if (!bookingId) return { ok: false };
	const r = await ctx.db.run(`UPDATE ${I} SET status = 'void' WHERE booking_id = ? AND status = 'draft'`, bookingId);
	return { ok: r.changes > 0 };
}

/** Void an invoice nobody has paid any of (a shop order whose deposit never came). `ok: false` when something was paid on
 *  it, or it isn't open or a draft any more. */
export async function voidUnpaid(ctx: HookContext, args: unknown): Promise<{ ok: boolean }> {
	const invoiceId = id(obj(args).invoiceId);
	if (!invoiceId) return { ok: false };
	const r = await ctx.db.run(`UPDATE ${I} SET status = 'void' WHERE id = ? AND status IN ('draft', 'open') AND paid_cents = 0`, invoiceId);
	if (r.changes) await ctx.core.audit('invoice_voided', 'invoice', invoiceId, {});
	return { ok: r.changes > 0 };
}

export interface CustomerInvoice extends InvoiceSummary {
	bookingId: number | null; borrowerId: number; issuedAt: string | null; dueOn: string | null; paidAt: string | null;
	/** The invoice's own PDF for its customer (a path with its unguessable token). */
	pdfPath: string;
	credits: Array<{ number: string; amountCents: number; at: string; pdfPath: string }>;
}
export interface CustomerQuote {
	id: number; number: string | null; state: string; currency: string; subtotalCents: number; taxCents: number; totalCents: number; depositCents: number;
	validUntil: string; sentAt: string | null; decidedAt: string | null; bookingId: number | null; borrowerId: number;
	pagePath: string; pdfPath: string;
}
/** A customer's own invoices and quotes (the customer portal): sent ones only (never a draft), for these borrowers,
 *  plus invoices billed to their company (`invoiceIds`, from the CRM). The caller has proved the ids are theirs. */
export async function customerDocuments(ctx: HookContext, args: unknown): Promise<{ invoices: CustomerInvoice[]; quotes: CustomerQuote[] }> {
	const a = obj(args);
	const who = ids(a.borrowerIds), billed = ids(a.invoiceIds);
	if (!who.length && !billed.length) return { invoices: [], quotes: [] };
	const marks = (xs: number[]) => (xs.length ? xs.map(() => '?').join(', ') : '-1');
	const invs = await ctx.db.all<Invoice & { deposit_cents: number | null }>(
		`SELECT * FROM ${I} WHERE status <> 'draft' AND (borrower_id IN (${marks(who)}) OR id IN (${marks(billed)})) ORDER BY coalesce(issued_at, created_at) DESC, id DESC LIMIT 200`,
		...who, ...billed
	);
	const invoices: CustomerInvoice[] = [];
	for (const inv of invs) {
		const s = (await invoiceSummary(ctx, { invoiceId: inv.id }))!;
		const credits = await ctx.db.all<{ number: string; amount_cents: number; at: string; token: string }>(
			`SELECT number, amount_cents, at, token FROM p_pricing_credits WHERE invoice_id = ? ORDER BY id`, inv.id
		).catch(() => []);
		invoices.push({
			...s, bookingId: inv.booking_id, borrowerId: inv.borrower_id, issuedAt: inv.issued_at, dueOn: inv.due_on, paidAt: inv.paid_at,
			pdfPath: `/pub/pricing/files/invoice/${inv.token}`,
			credits: credits.map((c) => ({ number: c.number, amountCents: c.amount_cents, at: c.at, pdfPath: `/pub/pricing/files/credit/${c.token}` }))
		});
	}
	const { stateOf, Q } = await import('./quotes.ts');
	const qs = who.length
		? await ctx.db.all<{
			id: number; number: string | null; status: string; currency: string; subtotal_cents: number; tax_cents: number; total_cents: number;
			deposit_cents: number; valid_until: string; sent_at: string | null; decided_at: string | null; booking_id: number | null;
			borrower_id: number; token: string
		}>(
				`SELECT id, number, status, currency, subtotal_cents, tax_cents, total_cents, deposit_cents, valid_until, sent_at, decided_at, booking_id, borrower_id, token FROM ${Q} WHERE status <> 'draft' AND borrower_id IN (${marks(who)}) ORDER BY coalesce(sent_at, created_at) DESC, id DESC LIMIT 100`,
				...who
			)
		: [];
	const quotes = qs.map((q) => ({
		id: q.id, number: q.number, state: stateOf(q, ctx), currency: q.currency, subtotalCents: q.subtotal_cents, taxCents: q.tax_cents, totalCents: q.total_cents, depositCents: q.deposit_cents,
		validUntil: q.valid_until, sentAt: q.sent_at, decidedAt: q.decided_at, bookingId: q.booking_id, borrowerId: q.borrower_id,
		pagePath: `/pub/pricing/quote/${q.token}`, pdfPath: `/pub/pricing/files/quote/${q.token}`
	}));
	return { invoices, quotes };
}

/** Accept a sent quote for a customer who has proved who they are (the customer portal): only a quote of one of these
 *  borrowers; anything else gets the same refusal as a quote that doesn't exist. The same checks as the quote's page. */
export async function acceptQuoteFor(ctx: HookContext, args: unknown): Promise<{ ok: boolean; message: string }> {
	const a = obj(args);
	const who = ids(a.borrowerIds), qid = id(a.quoteId);
	const { acceptQuote, Q } = await import('./quotes.ts');
	const q = qid && who.length
		? await ctx.db.get<{ token: string }>(`SELECT token FROM ${Q} WHERE id = ? AND status <> 'draft' AND borrower_id IN (${who.map(() => '?').join(', ')})`, qid, ...who)
		: undefined;
	if (!q) return { ok: false, message: 'That quote isn’t one of yours, or it no longer exists.' };
	const r = await acceptQuote(ctx, q.token);
	return { ok: r.ok, message: r.message };
}

export interface BookingIncome {
	currency: string;
	/** Per booking asked about: issued invoices' subtotals before tax (open and paid, every invoice of it: a
	 *  follow-up too), refunds given on them (credit notes) before tax too, drafts' subtotals, how many issued invoices, and what was
	 *  paid on them, the part of it that isn't tax. */
	bookings: Record<number, { invoicedCents: number; refundedCents: number; draftCents: number; issued: number; collectedCents: number }>;
}
/** What these bookings were billed (Projects' job results): sums only, never anything about the person. A booking
 *  with no invoice is left out. */
export async function bookingIncome(ctx: HookContext, args: unknown): Promise<BookingIncome> {
	const want = ids(obj(args).bookingIds);
	const out: BookingIncome = { currency: currencyOf(ctx.settings), bookings: {} };
	if (!want.length) return out;
	const marks = want.map(() => '?').join(', ');
	const rows = await ctx.db.all<{ booking_id: number; status: string; sub: number; n: number; paid: number }>(
		`SELECT booking_id, status, sum(subtotal_cents) AS sub, count(*) AS n, sum(CASE WHEN total_cents > 0 THEN round(paid_cents * 1.0 * subtotal_cents / total_cents) ELSE 0 END) AS paid FROM ${I} WHERE booking_id IN (${marks}) AND status <> 'void' GROUP BY booking_id, status`,
		...want
	);
	const credited = await creditsOf(ctx, want);
	const credits = (await ctx.db.all<{ id: number; booking_id: number }>(`SELECT id, booking_id FROM ${I} WHERE booking_id IN (${marks}) AND status <> 'void'`, ...want))
		.flatMap((i) => (credited.has(Number(i.id)) ? [{ booking_id: Number(i.booking_id), c: credited.get(Number(i.id))! }] : []));
	for (const r of rows) {
		const b = (out.bookings[Number(r.booking_id)] ??= { invoicedCents: 0, refundedCents: 0, draftCents: 0, issued: 0, collectedCents: 0 });
		b.collectedCents += Math.round(Number(r.paid));
		if (r.status === 'draft') b.draftCents += Number(r.sub);
		else {
			b.invoicedCents += Number(r.sub);
			b.issued += Number(r.n);
		}
	}
	for (const c of credits) if (out.bookings[Number(c.booking_id)]) out.bookings[Number(c.booking_id)].refundedCents += Number(c.c);
	return out;
}

/** How many days each of these bookings is charged for, by the program's own rules, from the pickup that was booked. One with no
 *  end date is left out: `{ bookingIds }` → `{ [bookingId]: days }`. */
export async function rentedDays(ctx: HookContext, args: unknown): Promise<Record<number, number>> {
	const want = ids(obj(args).bookingIds), r = rulesAt(ctx), out: Record<number, number> = {};
	if (!want.length) return out;
	const m = want.map(() => '?').join(', ');
	const rows = await ctx.db.all<{ id: number; pickup_at: string; return_at: string; out: string | null }>(
		`SELECT id, ${BOOKED_PICKUP}, return_at, (SELECT min(at) FROM (SELECT booking_id, out_at AS at FROM assignments UNION ALL SELECT booking_id, at FROM bulk_moves WHERE kind = 'out') x WHERE x.booking_id = bookings.id) AS out
		 FROM bookings WHERE id IN (${m})`, ...want
	);
	for (const b of rows) if (!isNoEnd(b.return_at)) out[Number(b.id)] = chargedDays(chargedFrom(b.pickup_at, b.out), new Date(b.return_at), r, ctx.zone).days;
	return out;
}

/** What came back late on these bookings, whether or not a late fee was charged: `{ bookingIds }` → how many pieces of which
 *  booking line, and how many days past the return time and the grace period. */
export async function lateGear(ctx: HookContext, args: unknown): Promise<Array<{ bookingId: number; lineId: number; qty: number; days: number }>> {
	const want = ids(obj(args).bookingIds), r = rulesAt(ctx), out: Array<{ bookingId: number; lineId: number; qty: number; days: number }> = [];
	if (!want.length) return out;
	// Only the few that had something back after the time are worked out.
	const m = want.map(() => '?').join(', '), rows = await ctx.db.all<{ id: number; return_at: string }>(
		`SELECT b.id, b.return_at FROM bookings b WHERE b.id IN (${m}) AND (EXISTS (SELECT 1 FROM assignments a WHERE a.booking_id = b.id AND a.in_at > b.return_at)
		   OR EXISTS (SELECT 1 FROM bulk_moves v WHERE v.booking_id = b.id AND v.kind <> 'out' AND v.at > b.return_at))`, ...want
	);
	for (const b of rows) for (const [lineId, back] of await cameLate(ctx.db, Number(b.id), new Date(b.return_at), r, ctx.zone))
		for (const x of back) out.push({ bookingId: Number(b.id), lineId, ...x });
	return out;
}

export interface PaidRental {
	invoiceId: number; number: string | null; bookingId: number | null; currency: string; paid: boolean; paidAt: string | null;
	/** Days the rental lines charged (a first invoice), else null. */
	days: number | null;
	/** The gear lines: each with the model or kit model it is for (`m12`, `k3`), quantity and amount before tax. A
	 *  package's line is one for each kind of gear in it, its amount shared out by their day rates. */
	lines: Array<{ id: number; target: string; qty: number; amountCents: number }>;
	/** Discount lines together (0 or less), and every other line that adds (a service, a late fee). */
	discountCents: number; otherCents: number;
}
/** What an invoice charged for gear, for consignments (Suppliers and subrentals): `{ invoiceId }` → its rental lines with
 *  their gear, or null for one that isn't here. Proposed lines are never counted. */
export async function paidRental(ctx: HookContext, args: unknown): Promise<PaidRental | null> {
	const iid = id(obj(args).invoiceId);
	if (!iid) return null;
	const inv = await ctx.db.get<Invoice & { rental_days: number | null }>(`SELECT * FROM ${I} WHERE id = ?`, iid);
	if (!inv) return null;
	const ls = (await lines(ctx.db, iid)).filter((l) => !l.proposed);
	const targets = await ctx.db.all<{ id: number; target: string | null }>(`SELECT id, target FROM p_pricing_lines WHERE invoice_id = ?`, iid);
	const tOf = new Map(targets.map((t) => [Number(t.id), t.target]));
	const out: PaidRental = {
		invoiceId: iid, number: inv.number, bookingId: inv.booking_id, currency: inv.currency, paid: inv.status === 'paid', paidAt: inv.paid_at,
		days: inv.rental_days ?? null, lines: [], discountCents: 0, otherCents: 0
	};
	const on = ls.some((l) => l.kind === 'rental' && tOf.get(Number(l.id))?.startsWith('p')) && inv.booking_id
		? ((await ctx.core.use<BookedPackage[]>('packages', 'onBooking', { bookingId: inv.booking_id })) ?? [])
		: [];
	for (const l of ls) {
		const t = tOf.get(Number(l.id));
		const pkg = l.kind === 'rental' && t?.startsWith('p') ? on.find((p) => `p${p.id}` === t) : undefined;
		if (pkg) {
			const rt = await rates(ctx, { models: pkg.parts.map((p) => p.modelId), kitModels: pkg.parts.map((p) => p.kitModelId) });
			const by = new Map<string, { qty: number; weight: number }>();
			for (const p of pkg.parts) {
				const k = p.modelId ? `m${p.modelId}` : `k${p.kitModelId}`, had = by.get(k);
				by.set(k, { qty: (had?.qty ?? 0) + p.qty * Number(l.qty), weight: (had?.weight ?? 0) + p.qty * ((p.modelId ? rt.models[p.modelId] : rt.kitModels[p.kitModelId!]) ?? 0) });
			}
			const cents = shareOut(Number(l.amount_cents), [...by.values()].map((x) => x.weight));
			[...by].forEach(([target, x], i) => out.lines.push({ id: Number(l.id), target, qty: x.qty, amountCents: cents[i] }));
			continue;
		}
		if (l.kind === 'rental' && t && /^[mk]\d+$/.test(t)) out.lines.push({ id: Number(l.id), target: t, qty: Number(l.qty), amountCents: Number(l.amount_cents) });
		else if (Number(l.amount_cents) < 0) out.discountCents += Number(l.amount_cents);
		else out.otherCents += Number(l.amount_cents);
	}
	return out;
}

/** The one damage waiver, set in Pricing's settings, for the Storefront and its kiosks: `pct` (0 when off) and its
 *  name. The Storefront once had a waiver setting of its own; the first time this is asked, a percent saved there is
 *  moved here when Pricing's is still unset or 0, and taken off the Storefront's saved settings, so it is read once. */
export async function waiver(ctx: HookContext): Promise<{ pct: number; label: string }> {
	const parse = (t: string | undefined): O => {
		try {
			return obj(JSON.parse(t ?? '{}'));
		} catch {
			return {};
		}
	};
	let pct = Number(ctx.settings.waiver_pct ?? 0);
	let label = waiverName(ctx.settings.waiver_label);
	const shop = await ctx.db.get<{ settings: string }>(`SELECT settings FROM plugin_state WHERE id = 'storefront'`);
	const old = parse(shop?.settings);
	if (shop && ('waiver_pct' in old || 'waiver_label' in old)) {
		const was = Number(old.waiver_pct);
		const mine = await ctx.db.get<{ settings: string }>(`SELECT settings FROM plugin_state WHERE id = 'pricing'`);
		const here = parse(mine?.settings);
		if (Number.isFinite(was) && was > 0 && !(Number(here.waiver_pct) > 0)) {
			pct = Math.min(100, was);
			if (String(old.waiver_label ?? '').trim()) label = waiverName(old.waiver_label);
			here.waiver_pct = pct;
			here.waiver_label = label;
			await ctx.db.run(`UPDATE plugin_state SET settings = ? WHERE id = 'pricing'`, JSON.stringify(here));
			await ctx.core.audit('plugin_settings', 'plugin', null, { plugin: 'pricing', from: 'storefront waiver' });
		}
		delete old.waiver_pct;
		delete old.waiver_label;
		await ctx.db.run(`UPDATE plugin_state SET settings = ? WHERE id = 'storefront'`, JSON.stringify(old));
	}
	return { pct: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0, label };
}
