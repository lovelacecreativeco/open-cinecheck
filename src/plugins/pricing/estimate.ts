// What a booking costs before it has an invoice: on New booking while it is being made, and on the booking's page.
// It uses the invoice's own day count, rates (the customer's price list), waiver, tax and sums, so the figure staff
// say at the counter is the one the draft invoice comes to (tests/unit/booking-price.test.ts).
import type { BookingPrice, HookContext, PluginNotice, PriceAsk } from '../../lib/plugin-api.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { BOOKED_PICKUP, chargedDays, chargedFrom, dayWords, money, rentalCents } from './price.ts';
import { lineAmount, rateMp, rentalUnit, sumLinesAt, toMp } from './totals.ts';
import { autoWaiver, cleanBp, waiverCents, waiverSetting } from './waiver.ts';
import { roundToCurrency } from '../pay-kit.ts';
import { priced, priceListFor } from './lists.ts';
import { acceptedQuoteOf, currencyOf, customerLines, lateOwed, NEVER_OUT, rulesAt, type Invoice } from './invoices.ts';
import { stillOut } from './invoices.ts';
import { planOf } from './documents.ts';
import { packagePrices } from './services.ts';

type Ctx = Pick<HookContext, 'db' | 'settings' | 'zone' | 'core'>;
const L = 'p_pricing_lines';
interface Line { name: string; qty: number; day_cents: number | null }
interface Sum { currency: string; days: number; daysWords: string; totalCents: number; taxCents: number; waiverCents: number; unpriced: string[] }

/** Rental lines (at the customer's rates) and services, summed as `total` sums an invoice. */
async function sumUp(ctx: Ctx, borrowerId: number | null, from: Date, to: Date, lines: Line[], services: Array<{ qty: number; unitCents: number }>): Promise<Sum> {
	const r = rulesAt(ctx), currency = currencyOf(ctx.settings);
	const d = chargedDays(from, to, r, ctx.zone);
	const rental = lines.map((l) => lineAmount(l.qty, rentalUnit(l.day_cents ?? 0, d.days)));
	const ws = waiverSetting(ctx.settings);
	const certificate = borrowerId && ws.bp > 0 && ws.auto ? await ctx.core.use<boolean>('insurance', 'validCertificate', { borrowerId }) : null;
	const waiver = autoWaiver(ws, certificate) ? roundToCurrency(waiverCents(rental.reduce((n, x) => n + x, 0), ws.bp), currency) : 0;
	const t = sumLinesAt([...rental, ...services.map((s) => lineAmount(s.qty, s.unitCents)), ...(waiver > 0 ? [waiver] : [])], toMp(r.taxPct), currency);
	return {
		currency, days: d.days, daysWords: dayWords(d, r), totalCents: t.total, taxCents: t.tax, waiverCents: waiver,
		unpriced: [...new Set(lines.filter((l) => l.day_cents === null).map((l) => l.name))]
	};
}

const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '));
/** Beside the total, so nobody quotes one with a piece left out. */
const leftOut = (names: string[]) => (names.length ? `. Not in it, no day rate yet: ${list(names)}` : '');
const unpricedWords = (names: string[]) => (names.length ? `No day rate yet, counted as nothing: ${list(names)}.` : '');
const withWords = (s: Sum) => {
	const parts = [...(s.waiverCents > 0 ? [`the damage waiver (${money(s.waiverCents, s.currency)})`] : []), ...(s.taxCents > 0 ? [`tax (${money(s.taxCents, s.currency)})`] : [])];
	return parts.length ? `, with ${parts.join(' and ')}` : '';
};

/** The `bookingPrice` hook: a day rate for each thing on the list and the total of what is chosen so far. */
export async function bookingPrice(ctx: HookContext, e: PriceAsk): Promise<BookingPrice | null> {
	const currency = currencyOf(ctx.settings);
	const rows = await ctx.db.all<{ target: string; name: string; day_cents: number | null; category_id: number | null }>(
		`SELECT r.target, m.name, r.day_cents, m.category_id FROM p_pricing_rates r JOIN models m ON r.target = 'm' || m.id AND r.made = m.created_at
		 UNION ALL SELECT r.target, k.name, r.day_cents, NULL AS category_id FROM p_pricing_rates r JOIN kit_models k ON r.target = 'k' || k.id AND r.made = k.created_at`
	);
	const set = new Map(rows.map((r) => [r.target, r]));
	const pl = e.borrowerId ? await priceListFor(ctx, e.borrowerId) : null;
	const sets = e.gear.flatMap((g) => (g.setId ? [g.setId] : []));
	const boxed = sets.length ? await packagePrices(ctx, sets) : {};
	const at = (g: { modelId?: number; kitModelId?: number; setId?: number }) => {
		const r = g.setId ? { day_cents: boxed[g.setId]?.dayCents ?? null, category_id: null } : set.get(g.modelId ? `m${g.modelId}` : `k${g.kitModelId}`);
		return { full: r?.day_cents ?? null, now: priced(r?.day_cents ?? null, pl?.list ?? null, r?.category_id, currency).dayCents };
	};
	const rates: Record<string, string> = {};
	for (const g of e.gear) {
		const p = at(g);
		if (p.now !== null) rates[g.key] = `${money(p.now, currency)} a day${p.full !== null && p.now !== p.full ? ` (full rate ${money(p.full, currency)})` : ''}`;
	}
	const chosen = e.gear.filter((g) => g.qty > 0);
	const listWords = pl ? `${pl.list.name} rates${pl.via === 'company' ? `, from ${pl.company}` : ''}.` : '';
	if (!chosen.length) return { rates, total: null, text: '', note: listWords };
	if (isNoEnd(e.returnAt)) return { rates, total: null, text: 'With no end date there is no total: it is worked out once it has one', note: listWords };
	const s = await sumUp(ctx, e.borrowerId, e.pickupAt, e.returnAt, chosen.map((g) => ({ name: g.name, qty: g.qty, day_cents: at(g).now })), []);
	// Nothing chosen has a rate: that is no price, not a price of nothing.
	if (!s.totalCents && s.unpriced.length) return { rates, total: null, text: `No price yet: no day rate for ${list(s.unpriced)}`, note: listWords };
	return { rates, total: money(s.totalCents, currency), text: `for ${s.daysWords}${withWords(s)}${leftOut(s.unpriced)}`, note: listWords };
}

/** When it first went out, if it did (chargedFrom). */
export const outAt = async (ctx: Ctx, bookingId: number) =>
	(await ctx.db.get<{ at: string | null }>(
		`SELECT min(at) AS at FROM (SELECT out_at AS at FROM assignments WHERE booking_id = ? UNION ALL SELECT at FROM bulk_moves WHERE booking_id = ? AND kind = 'out') AS x`,
		bookingId, bookingId
	))?.at
		?? null;

/** What a draft invoice made now would come to, or null when there is nothing to price. */
export async function bookingEstimate(ctx: Ctx, bookingId: number): Promise<Sum | null> {
	const b = await ctx.db.get<{ borrower_id: number; pickup_at: string; return_at: string }>(`SELECT borrower_id, ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, bookingId);
	if (!b || isNoEnd(b.return_at)) return null;
	const lines = await customerLines(ctx, bookingId, b.borrower_id);
	const services = await ctx.core.extraCharges(bookingId);
	if (!lines.length && !services.length) return null;
	return sumUp(ctx, b.borrower_id, chargedFrom(b.pickup_at, await outAt(ctx, bookingId)), new Date(b.return_at), lines, services);
}

interface Behind { totalCents: number; why: string; unpriced: string[] }
/** What Recalculate would make of a draft the booking (or a rate) has moved on from, to the cent, or null when the draft
 *  is up to date. It keeps what Recalculate keeps: lines added by hand, a discount, the invoice's own waiver and tax
 *  (priceBooking, total, syncWaiver; tests/unit/booking-price.test.ts holds the two together). A charge taken off by
 *  hand is somebody's decision, so it is no reason; nor is a draft that isn't the booking's to follow (a quote's, a
 *  part's, a sent one). */
export async function draftBehind(ctx: Ctx, inv: Invoice, bookingId: number): Promise<Behind | null> {
	if (inv.quote_id || inv.part_plan_id || inv.proforma_number || inv.followup) return null;
	const b = await ctx.db.get<{ pickup_at: string; return_at: string }>(`SELECT ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, bookingId);
	const own = await ctx.db.get<{
		rental_days: number | null; day_total_cents: number | null; waiver_bp: number | null; tax_bp: number | null; tax_mp: number | null
	}>(`SELECT rental_days, day_total_cents, waiver_bp, tax_bp, tax_mp FROM p_pricing_invoices WHERE id = ?`, inv.id);
	if (!b || !own || isNoEnd(b.return_at)) return null;
	const has = await ctx.db.all<{ kind: string; target: string | null; label: string; qty: number; unit: number; amount: number; auto: number }>(
		`SELECT kind, target, label, qty, unit_cents AS unit, amount_cents AS amount, auto FROM ${L} WHERE invoice_id = ? AND proposed = 0 AND kind <> 'waiver'`,
		inv.id
	);
	const auto = has.filter((l) => Number(l.auto)), byHand = has.filter((l) => !Number(l.auto));
	// Its own charges replaced by hand: that is somebody's decision too.
	if (!auto.length && byHand.some((l) => l.kind === 'service')) return null;
	const lines = await customerLines(ctx, bookingId, inv.borrower_id, !!inv.no_list);
	const services = await ctx.core.extraCharges(bookingId);
	const r = rulesAt(ctx);
	const days = chargedDays(chargedFrom(b.pickup_at, await outAt(ctx, bookingId)), new Date(b.return_at), r, ctx.zone).days;
	const rental = lines.map((l) => ({ kind: 'rental', what: l.target, qty: l.qty, unit: rentalUnit(l.day_cents ?? 0, days) }));
	const extra = services.map((c) => ({ kind: 'service', what: c.label.slice(0, 200), qty: c.qty, unit: c.unitCents }));
	const say = (l: { kind: string; what: string | null; qty: number; unit: number }) => [l.kind, l.what, Number(l.qty), Number(l.unit)].join('|');
	const want = new Set([...rental, ...extra].map(say));
	const dayTotal = rentalCents(lines.map((l) => ({ qty: l.qty, dayCents: l.day_cents ?? 0 })), 1);
	const moved =
		(own.rental_days !== null && (Number(own.rental_days) !== days || Number(own.day_total_cents) !== dayTotal)) ||
		auto.some((l) => (l.kind === 'rental' || l.kind === 'service') && !want.has(say({ ...l, what: l.kind === 'rental' ? l.target : l.label })));
	// The late fee Recalculate would put on it (or change), once everything is back.
	const late = (await stillOut(ctx.db, bookingId)) ? null : await lateOwed(ctx, bookingId, b.return_at, lines, inv.id);
	const lateNow = late && !has.some((l) => l.kind === 'late' && Number(l.amount) === late.cents) ? late : null;
	const missing = extra.filter((c) => !has.some((l) => l.kind === 'service' && l.label === c.what)).map((c) => c.what);
	if (!moved && !missing.length && !lateNow) return null;
	const waiver = own.waiver_bp
		? roundToCurrency(waiverCents(rental.reduce((n, l) => n + roundToCurrency(lineAmount(l.qty, l.unit), inv.currency), 0), cleanBp(Number(own.waiver_bp))), inv.currency)
		: 0;
	const amounts = [...[...rental, ...extra].map((l) => lineAmount(l.qty, l.unit)), ...(late ? [late.cents] : []), ...byHand.map((l) => Number(l.amount)), ...(waiver > 0 ? [waiver] : [])];
	const t = sumLinesAt(amounts, rateMp(own.tax_mp, own.tax_bp) ?? toMp(r.taxPct), inv.currency);
	// A rental charge taken off by hand: Recalculate brings it back, so that is said first.
	const was = auto.filter((l) => l.kind === 'rental').reduce((n, l) => n + Number(l.qty) * Number(l.unit), 0);
	const tookOff = own.rental_days !== null && was < Number(own.day_total_cents) * Number(own.rental_days);
	const why = lateNow && !moved && !missing.length
		? `it came back late, and the late fee (${money(lateNow.cents, inv.currency)}) isn’t on it. To charge it, open it and press Recalculate.`
		: moved
			? `something changed since it was made. Open it and press Recalculate.${tookOff ? ' That also brings back the charge that was taken off by hand.' : ''}`
			: `${missing.map((m) => `“${m}”`).join(', ')} ${missing.length === 1 ? 'isn’t' : 'aren’t'} on it. To charge for ${missing.length === 1 ? 'it' : 'them'}, open it and press Recalculate.`;
	return { totalCents: t.total, why, unpriced: [...new Set(lines.filter((l) => l.day_cents === null).map((l) => l.name))] };
}

/** The price on a booking's page, live or just back (the moment to settle up): its draft invoice's, its accepted quote's, or what an invoice would come to.
 *  Issued invoices have their own notice, and a booking billed in parts its own page. */
export async function priceNotice(ctx: HookContext, e: { bookingId: number; status: string }, inv: Invoice | undefined): Promise<PluginNotice[]> {
	const over = e.status === 'returned';
	if ((e.status !== 'reserved' && e.status !== 'out' && !over) || (inv && inv.status !== 'draft') || (await planOf(ctx.db, e.bookingId))) return [];
	if (inv) {
		const now = await draftBehind(ctx, inv, e.bookingId);
		if (now) return [{
			tone: 'warn', title: `Price now: ${money(now.totalCents, inv.currency)}`,
			text: `The draft invoice still says ${money(inv.total_cents, inv.currency)}: ${now.why}${now.unpriced.length ? ` ${unpricedWords(now.unpriced)}` : ''}`,
			action: { label: 'Open the draft', href: `/p/pricing/invoice?id=${inv.id}` }
		}];
		// Made when it looked finished, and open again (a scan undone): what it says went out may no longer be so.
		const early = !over && !!(await ctx.db.get(`SELECT 1 AS x FROM ${L} WHERE invoice_id = ? AND auto = 1 AND (kind = 'late' OR label LIKE ?)`, inv.id, `%${NEVER_OUT}%`));
		return [{
			tone: 'info', title: `Price: ${money(inv.total_cents, inv.currency)}`,
			text: `From its draft invoice.${early ? ' It was made when everything looked returned: recalculate it once the gear is back.' : ''}`,
			...(early ? { action: { label: 'Open the draft', href: `/p/pricing/invoice?id=${inv.id}` } } : {})
		}];
	}
	const q = await acceptedQuoteOf(ctx.db, e.bookingId);
	if (q) return [{ tone: 'info', title: `Price: ${money(q.total_cents, q.currency)}`, text: `As agreed in quote ${q.number ?? `#${q.id}`}.` }];
	const s = await bookingEstimate(ctx, e.bookingId);
	if (!s) return [];
	if (!s.totalCents && s.unpriced.length) return over ? [] : [{ tone: 'info', title: 'No price yet', text: unpricedWords(s.unpriced) }];
	return [{
		tone: 'info', title: `Price: ${money(s.totalCents, s.currency)}`,
		text: `For ${s.daysWords}${withWords(s)}. ${over ? 'A late fee or damage is worked out on the invoice. ' : ''}${unpricedWords(s.unpriced)}`.trim()
	}];
}
