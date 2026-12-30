// What bookings bring in, for what they earn (the `bookingIncome` hook). One figure for each booking, the strongest there is:
// its invoices, else its draft, else its accepted quote, else what an invoice made now would come to. Before tax.
import type { BookingSum, HookContext } from '../../lib/plugin-api.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { idsOf, marks } from '../kit.ts';
import { bookingEstimate, draftBehind, outAt } from './estimate.ts';
import { acceptedQuoteOf, bookingLines, currencyOf, rulesOf, type Invoice } from './invoices.ts';
import { BOOKED_PICKUP, chargedDays, chargedFrom } from './price.ts';

const I = 'p_pricing_invoices', PLANS = 'p_pricing_part_plans';

/** The `bookingsBehind` hook: whose invoices and quotes these are. */
export async function behindMoney(ctx: Pick<HookContext, 'db'>, records: Array<{ kind: string; id: number }>): Promise<number[]> {
	const out: number[] = [];
	for (const [kind, table] of [['invoice', I], ['quote', 'p_pricing_quotes']] as const) {
		const ids = idsOf(records, kind);
		if (ids.length) out.push(
			...(await ctx.db.all<{ id: number }>(`SELECT DISTINCT booking_id AS id FROM ${table} WHERE booking_id IS NOT NULL AND id IN (${marks(ids.length)})`, ...ids)).map((r) => Number(r.id))
		);
	}
	return out;
}

/** The part of a credit note that was for the work, and not for the tax on it. */
export const creditNet = (cents: number, tax: number, total: number): number => cents - (total ? Math.round((cents * tax) / total) : 0);

/** What was credited on these bookings' invoices, before tax, by invoice. */
export async function creditsOf(ctx: Pick<HookContext, 'db'>, ids: number[]): Promise<Map<number, number>> {
	const rows = ids.length
		? await ctx.db.all<{ id: number; cents: number; tax: number; total: number }>(
				`SELECT i.id, c.amount_cents AS cents, i.tax_cents AS tax, i.total_cents AS total FROM p_pricing_credits c JOIN ${I} i ON i.id = c.invoice_id WHERE i.booking_id IN (${marks(ids.length)})`, ...ids
			)
		: [];
	const by = new Map<number, number>();
	for (const c of rows) by.set(Number(c.id), (by.get(Number(c.id)) ?? 0) + creditNet(Number(c.cents), Number(c.tax), Number(c.total)));
	return by;
}

/** How many days a booking is charged for now, and how many its invoices charge. Null when none charges by the day, or it has no end. */
export async function daysBilled(ctx: HookContext, bookingId: number, issued: Array<{ rental_days?: number | null }>) {
	const billed = Math.max(0, ...issued.map((i) => Number(i.rental_days ?? 0)));
	const b = billed ? await ctx.db.get<{ pickup_at: string; return_at: string }>(`SELECT ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, bookingId) : null;
	if (!b || isNoEnd(b.return_at)) return null;
	return { billed, now: chargedDays(chargedFrom(b.pickup_at, await outAt(ctx, bookingId)), new Date(b.return_at), rulesOf(ctx.settings), ctx.zone).days };
}

/** Gear on a booking that its invoices (or its accepted quote) don't charge for: put on since they were made. Nothing when
 *  nobody can tell: gear charged in words of somebody's own, a charge taken off by hand, a later invoice with lines typed on
 *  it. Those were decided. */
async function gearNotBilled(ctx: HookContext, bookingId: number, sent: Array<Invoice & { rental_days: number | null; day_total_cents?: number | null }>, quoteId: number | null): Promise<string[]> {
	const lines = quoteId
		? await ctx.db.all<{ inv: number; target: string | null; qty: number; amount: number; auto: number; kind: string }>(
				`SELECT 0 AS inv, CASE WHEN model_id IS NOT NULL THEN 'm' || model_id WHEN kit_model_id IS NOT NULL THEN 'k' || kit_model_id END AS target, qty, amount_cents AS amount, 1 AS auto, kind
				 FROM p_pricing_quote_lines WHERE quote_id = ? AND kind = 'rental'`, quoteId
			)
		: await ctx.db.all<{ inv: number; target: string | null; qty: number; amount: number; auto: number; kind: string }>(
				`SELECT invoice_id AS inv, target, qty, amount_cents AS amount, auto, kind FROM p_pricing_lines WHERE proposed = 0 AND invoice_id IN (${marks(sent.length)})`, ...sent.map((i) => i.id)
			);
	const later = new Set(sent.filter((i) => i.followup).map((i) => Number(i.id)));
	if (lines.some((l) => later.has(Number(l.inv)) && !Number(l.auto))) return [];
	const rental = lines.filter((l) => l.kind === 'rental' && !later.has(Number(l.inv)));
	if (!rental.length || rental.some((l) => !l.target)) return [];
	const first = sent.find((i) => !i.followup);
	if (first && !first.quote_id && first.rental_days && rental.reduce((n, l) => n + Number(l.amount), 0) < Number(first.day_total_cents ?? 0) * Number(first.rental_days)) return [];
	const billed = new Map<string, number>(), now = new Map<string, { name: string; qty: number }>();
	for (const l of rental) billed.set(l.target!, (billed.get(l.target!) ?? 0) + Number(l.qty));
	for (const l of await bookingLines(ctx, bookingId)) if (l.day_cents !== 0) now.set(l.target, { name: l.name, qty: (now.get(l.target)?.qty ?? 0) + Number(l.qty) });
	return [...now].flatMap(([target, l]) => {
		const more = l.qty - (billed.get(target) ?? 0);
		return more > 0 ? [`${more > 1 ? `${more} × ` : ''}${l.name}`] : [];
	});
}

const few = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '));
const at = (i: Pick<Invoice, 'id'>) => `/p/pricing/invoice?id=${i.id}`;

/** What an invoice made now would come to, for a booking with nothing better. */
async function estimate(ctx: HookContext, b: { id: number; return_at: string }): Promise<BookingSum[]> {
	if (isNoEnd(b.return_at)) return [{ bookingId: b.id, label: 'No price until it has an end date', cents: 0, missing: true }];
	const s = await bookingEstimate(ctx, b.id);
	if (!s) return [];
	const waits = await ctx.db.get<{ number: string | null }>(`SELECT number FROM p_pricing_quotes WHERE booking_id = ? AND status = 'sent' ORDER BY id DESC LIMIT 1`, b.id);
	const out: BookingSum[] = s.unpriced.length ? [{ bookingId: b.id, label: `No day rate for ${few(s.unpriced)}`, cents: 0, missing: true }] : [];
	// Nothing on it has a rate: that is no price, not a price of nothing.
	if (s.totalCents || !s.unpriced.length) out.push({
		bookingId: b.id, cents: s.totalCents - s.taxCents, stage: 'planned', currency: s.currency,
		label: `Estimate at today’s rates${waits ? `: quote ${waits.number ?? ''} isn’t accepted yet`.replace('  ', ' ') : ''}`
	});
	return out;
}

/** The `bookingIncome` hook. */
export async function bookingIncomes(ctx: HookContext, ids: number[]): Promise<BookingSum[]> {
	if (!ids.length) return [];
	const q = marks(ids.length);
	const bookings = await ctx.db.all<{ id: number; status: string; return_at: string }>(`SELECT id, status, return_at FROM bookings WHERE id IN (${q})`, ...ids);
	const invoices = await ctx.db.all<Invoice & { rental_days: number | null }>(`SELECT * FROM ${I} WHERE booking_id IN (${q}) AND status <> 'void' ORDER BY id`, ...ids);
	const plans = await ctx.db.all<{ id: number; booking_id: number; subtotal_cents: number; currency: string }>(
		`SELECT id, booking_id, subtotal_cents, currency FROM ${PLANS} WHERE booking_id IN (${q})`, ...ids
	);
	const credited = await creditsOf(ctx, ids), out: BookingSum[] = [];
	for (const b of bookings.map((x) => ({ ...x, id: Number(x.id) }))) {
		const mine = invoices.filter((i) => Number(i.booking_id) === b.id), sent = mine.filter((i) => i.status !== 'draft'), drafts = mine.filter((i) => i.status === 'draft');
		const plan = plans.find((p) => Number(p.booking_id) === b.id), off = b.status === 'cancelled';
		for (const i of sent) {
			const back = credited.get(Number(i.id)) ?? 0;
			// Called off: nobody knows whether the rest of an unpaid invoice is still owed, so only what was paid counts.
			if (off && i.status === 'open') {
				const kept = Math.max(0, Number(i.paid_cents) - Number(i.credited_cents ?? 0)), name = i.number ?? `#${i.id}`;
				if (kept) out.push({
					bookingId: b.id, label: `Paid on invoice ${name}`, cents: creditNet(kept, Number(i.tax_cents), Number(i.total_cents)), stage: 'final', currency: i.currency, href: at(i)
				});
				out.push({ bookingId: b.id, label: `Called off, and invoice ${name} isn’t paid${kept ? ' in full' : ''}`, cents: 0, missing: true, currency: i.currency, href: at(i) });
				continue;
			}
			out.push({
				bookingId: b.id, label: `Invoice ${i.number ?? `#${i.id}`}${back ? ', less what was credited' : ''}`, cents: Math.max(0, Number(i.subtotal_cents) - back),
				stage: 'final', currency: i.currency, href: at(i)
			});
		}
		// Nothing more is coming on a booking that was called off.
		if (off) continue;
		// Kept longer than was billed. Once it is back, whoever didn't bill the days chose that.
		const days = sent.length && b.status !== 'returned' && !drafts.length ? await daysBilled(ctx, b.id, sent) : null;
		if (days && days.now > days.billed) out.push({
			bookingId: b.id, label: `${days.now - days.billed} more ${days.now - days.billed === 1 ? 'day' : 'days'}, not billed yet`, cents: 0, missing: true, href: `${at(sent[sent.length - 1])}#more`
		});
		const more = sent.length && !plan && b.status !== 'returned' && !drafts.length ? await gearNotBilled(ctx, b.id, sent, null) : [];
		if (more.length) out.push({ bookingId: b.id, label: `${few(more)}: put on since the invoice, not billed yet`, cents: 0, missing: true, href: `${at(sent[sent.length - 1])}#more` });
		if (plan) {
			const billed = sent.filter((i) => Number(i.part_plan_id) === Number(plan.id)).reduce((n, i) => n + Number(i.subtotal_cents), 0), rest = Number(plan.subtotal_cents) - billed;
			if (rest > 0) out.push({
				bookingId: b.id, label: billed ? 'The parts not invoiced yet' : 'Agreed, to invoice in parts', cents: rest, stage: 'agreed',
				currency: plan.currency, href: `/p/pricing/parts?booking=${b.id}`
			});
		}
		for (const i of drafts.filter((d) => !d.part_plan_id)) {
			const now = await draftBehind(ctx, i, b.id);
			out.push({
				bookingId: b.id, label: `${i.followup ? 'Follow-up invoice' : 'Invoice'}, still a draft${now ? ' and out of date: recalculate it' : ''}`,
				// Made from an accepted quote, its price is agreed.
				cents: Number(i.subtotal_cents), stage: i.quote_id ? 'agreed' : 'planned', currency: i.currency, href: at(i)
			});
		}
		if (plan || mine.some((i) => !i.followup)) continue;
		const quote = await acceptedQuoteOf(ctx.db, b.id);
		if (quote) {
			const it = { bookingId: b.id, href: `/p/pricing/quote?id=${quote.id}` }, added = b.status === 'returned' ? [] : await gearNotBilled(ctx, b.id, [], quote.id);
			out.push({ ...it, label: `Quote ${quote.number ?? `#${quote.id}`}, accepted`, cents: Number(quote.subtotal_cents), stage: 'agreed', currency: quote.currency });
			if (added.length) out.push({ ...it, label: `${few(added)}: put on since the quote, no price agreed yet`, cents: 0, missing: true });
		}
		else out.push(...(await estimate(ctx, b)));
	}
	return out.map((r) => ({ ...r, currency: r.currency ?? currencyOf(ctx.settings) }));
}
