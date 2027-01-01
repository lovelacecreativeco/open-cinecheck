// The money beside each booking in a list: what it comes to and what is still owed. The figures are the ones on its invoice,
// quote and booking page, with tax, since that is what a customer pays (what a booking earns, before tax, is income.ts).
import type { BookingCell, BookingColumn, HookContext, ListAsk } from '../../lib/plugin-api.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { marks } from '../kit.ts';
import { bookingEstimate } from './estimate.ts';
import { acceptedQuoteOf, currencyOf, type Invoice } from './invoices.ts';
import { money } from './price.ts';
import { owedCents } from './totals.ts';

/** Several sums as words, a currency at a time: "$45.00" or "$45.00 + €20.00". They sort by the first. */
const said = (sums: Map<string, number>) => ({ text: [...sums].map(([cur, cents]) => money(cents, cur)).join(' + '), sort: [...sums.values()][0] ?? 0 });
const add = (sums: Map<string, number>, cur: string, cents: number) => sums.set(cur, (sums.get(cur) ?? 0) + cents);

/** The `bookingColumns` hook. */
export async function moneyColumns(ctx: HookContext, e: ListAsk): Promise<BookingColumn[]> {
	const total: BookingCell[] = [], owed: BookingCell[] = [], ids = e.bookingIds, shown = e.list === 'bookings';
	const answer: BookingColumn[] = [{ key: 'total', label: 'Comes to', kind: 'money', shown, cells: total }, { key: 'owed', label: 'Still owed', kind: 'money', shown, cells: owed }];
	if (!ids.length) return answer;
	const sum = e.wanted?.includes('total') ?? true;
	const q = marks(ids.length);
	const bookings = await ctx.db.all<{ id: number; status: string; return_at: string }>(`SELECT id, status, return_at FROM bookings WHERE id IN (${q})`, ...ids);
	const invoices = await ctx.db.all<Invoice>(`SELECT * FROM p_pricing_invoices WHERE booking_id IN (${q}) AND status <> 'void' ORDER BY id`, ...ids);
	const plans = await ctx.db.all<{ booking_id: number; subtotal_cents: number; tax_cents: number; currency: string }>(`SELECT booking_id, subtotal_cents, tax_cents, currency FROM p_pricing_part_plans WHERE booking_id IN (${q})`, ...ids);
	for (const b of bookings) {
		const bookingId = Number(b.id), mine = invoices.filter((i) => Number(i.booking_id) === bookingId), sent = mine.filter((i) => i.status !== 'draft');
		if (sent.length) {
			const open = new Map<string, number>();
			for (const i of sent) add(open, i.currency, owedCents(i));
			for (const [cur, cents] of open) if (!cents && open.size > 1) open.delete(cur);
			const o = said(open);
			owed.push(o.sort ? { bookingId, ...o, ...(b.status === 'returned' ? { tone: 'warn' as const } : {}) } : { bookingId, text: 'Paid', sort: 0 });
		}
		if (!sum) continue;
		const plan = plans.find((p) => Number(p.booking_id) === bookingId);
		if (plan) total.push({ bookingId, ...said(new Map([[plan.currency, Number(plan.subtotal_cents) + Number(plan.tax_cents)]])), note: 'in parts' });
		else if (mine.length) {
			const sums = new Map<string, number>();
			for (const i of mine) add(sums, i.currency, Number(i.total_cents) - Number(i.credited_cents ?? 0));
			total.push({ bookingId, ...said(sums), ...(sent.length ? {} : { note: 'draft' }) });
		} else if (b.status !== 'cancelled') {
			const quote = await acceptedQuoteOf(ctx.db, bookingId);
			if (quote) total.push({ bookingId, ...said(new Map([[quote.currency, Number(quote.total_cents)]])), note: 'quote' });
			else if (!isNoEnd(b.return_at)) {
				const s = await bookingEstimate(ctx, bookingId);
				// Nothing on it has a rate: that is no price, not a price of nothing.
				if (s && (s.totalCents || !s.unpriced.length)) total.push({ bookingId, ...said(new Map([[s.currency || currencyOf(ctx.settings), s.totalCents]])), note: s.unpriced.length ? 'estimate, a rate is missing' : 'estimate' });
			}
		}
	}
	return answer;
}
