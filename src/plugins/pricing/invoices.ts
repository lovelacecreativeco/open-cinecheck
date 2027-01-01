// Invoices: priced from a booking, made, issued, paid, emailed and printed. No page is drawn here.
import { createHash, randomBytes } from 'node:crypto';
import type { HookContext, PageContext, PluginNotice } from '../../lib/plugin-api.ts';
import { cap, span, isDay, toDay } from '../kit.ts';
import { roundToCurrency, toMinor } from '../pay-kit.ts';
import { asKept, invoiceSpec, keepOf, withKept } from './document.ts';
import { claimNumber } from './numbering.ts';
import { planOf, voidReceipt } from './documents.ts';
import { apart, partKey, type BookedPackage } from '../package-kit.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import {
	BOOKED_PICKUP, NO_DAYS, chargedDays, chargedFrom, cleanRules, daysCharged, dayWords, lateCents, lateDays, money, rentalCents,
	validCurrency, type Rules
} from './price.ts';
import { bpPercent, depositCents, discountOver, discountWords, lineAmount, rateMp, rentalUnit, sumLinesAt, toMp } from './totals.ts';
import { Q, invoiceFromQuote, type Quote } from './quotes.ts';
import { writtenDown, D as DRAWERS } from './cash.ts';
import { offFor, priceListFor, priced } from './lists.ts';
import {
	fixParts, gearFor, lineDetail, linesText, ratesWords, readAbout, usualOff, withParts, type About, type LineParts, type OfGear
} from './line-parts.ts';
import { autoWaiver, cleanBp, waiverCents, waiverLabel, waiverName, waiverSetting } from './waiver.ts';

export const R = 'p_pricing_rates';
export const I = 'p_pricing_invoices';
export const L = 'p_pricing_lines';
export const P = 'p_pricing_payments';
export type Db = HookContext['db'];
export type Core = HookContext['core'];

export interface Invoice {
	id: number; number: string | null; booking_id: number | null; borrower_id: number; status: 'draft' | 'open' | 'paid' | 'void'; currency: string;
	subtotal_cents: number; tax_cents: number; total_cents: number; paid_cents: number; token: string; note: string; due_on: string | null;
	created_at: string; issued_at: string | null; paid_at: string | null;
	/** What it printed when it was issued (document.ts `Kept`, JSON); null on a draft and on invoices issued before it was kept. */
	kept?: string | null;
	/** 1: a second invoice for a booking already invoiced (a late fee or damage after it was paid); no rental lines. */
	followup?: number;
	/** Hundredths of a percent of tax this invoice keeps (one made from a quote: the quote's rate), or null for the setting. */
	tax_bp?: number | null;
	/** The tax rate (hundredths of a percent) its totals were last worked out at: what its documents print. */
	tax_rate_bp?: number | null;
	/** The same two rates exact to three decimals (thousandths of a percent: 8.875% is 8875), read before the older ones. */
	tax_mp?: number | null; tax_rate_mp?: number | null;
	/** A deposit asked for first: `amount` (cents) or `percent` (hundredths of a percent), and what it comes to. */
	deposit_kind?: string; deposit_value?: number; deposit_cents?: number;
	/** What credit notes gave back so far (refunds of payments). */
	credited_cents?: number;
	/** The quote it was made from. */
	quote_id?: number | null;
	/** Sent as a proforma (its PF number) while still a draft. */
	proforma_number?: string | null; proforma_at?: string | null;
	/** A part of a booking billed in parts: the plan, its place, and the tax fixed by the plan. */
	part_plan_id?: number | null; part_no?: number | null; fixed_tax_cents?: number | null;
	/** The damage waiver on it: hundredths of a percent of its rental lines (null: none) and its name (waiver.ts). */
	waiver_bp?: number | null; waiver_label?: string | null;
	/** 1: priced at the day rates whatever price list its customer has (a shop order, priced as the shop showed it). */
	no_list?: number;
	/** What is said once above its lines (line-parts.ts `About`, JSON); null on one issued before lines were short. */
	about?: string | null;
}
export interface LineRow extends LineParts, OfGear {
	id: number; kind: string; label: string; qty: number; unit_cents: number; amount_cents: number; item_id: number | null; proposed: number;
	auto: number; days: number | null
}
/** A line's columns, wherever lines are read to be shown. */
export const LINE_COLS = 'id, kind, label, qty, unit_cents, amount_cents, item_id, proposed, auto, days, target, name, detail, codes, grp, grp_sort, from_lines';

export const rulesOf = (s: Record<string, unknown>): Rules =>
	cleanRules({ weekDays: s.week_days, weekends: s.weekends, minDays: s.min_days, graceHours: s.grace_hours, latePct: s.late_pct, taxPct: s.tax_pct });
/** The rules on the day it is now: from the day written down for it, tax is the rate set ahead. */
export function rulesAt(ctx: Pick<HookContext, 'settings' | 'zone'> & { now?: Date }): Rules {
	const r = rulesOf(ctx.settings), on = String(ctx.settings.tax_next_on ?? '');
	return isDay(on) && toDay(ctx.now ?? new Date(), ctx.zone) >= on ? { ...r, taxPct: cleanRules({ taxPct: ctx.settings.tax_next_pct }).taxPct } : r;
}
/** Whether a draft was added up at the tax before a rate that was set ahead and applies now. One made from a quote, and
 *  one part of a booking billed in parts, keep the tax they were agreed at. */
export const oldTax = (ctx: Pick<HookContext, 'settings' | 'now' | 'zone'>, inv: Invoice) => {
	const now = toMp(rulesAt(ctx).taxPct);
	return now !== toMp(rulesOf(ctx.settings).taxPct) && rateMp(inv.tax_mp, inv.tax_bp) === null && inv.part_plan_id == null && rateMp(inv.tax_rate_mp, inv.tax_rate_bp) !== now;
};
/** "Sat, Dec 19" for a due date (a calendar day, the same in every zone); the year when it isn't this one. */
export function dueText(d: string, year = false): string {
	const at = new Date(`${d}T12:00:00Z`);
	if (Number.isNaN(at.getTime())) return d;
	const other = year || at.getUTCFullYear() !== new Date().getUTCFullYear();
	return at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(other ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}
export const currencyOf = (s: Record<string, unknown>) => validCurrency(String(s.currency ?? '')) ?? 'USD';

export async function lines(db: Db, invoiceId: number) {
	return db.all<LineRow>(`SELECT ${LINE_COLS} FROM ${L} WHERE invoice_id = ? ORDER BY CASE kind WHEN 'rental' THEN 0 WHEN 'late' THEN 1 WHEN 'discount' THEN 3 ELSE 2 END, sort, id`, invoiceId);
}
/** The lines to show: a draft's with the groups and codes they have now, any other's as they were issued. */
export const shownLines = async (ctx: { db: Db; core?: Core }, inv: Pick<Invoice, 'id' | 'status' | 'booking_id'>) => {
	const ls = await lines(ctx.db, inv.id);
	return inv.status === 'draft' ? withParts(ctx, ls, inv.booking_id) : ls;
};

/** Subtotal, tax, total and deposit from the lines that aren't proposals, written back to the invoice. The sums are
 *  `sumLines`, the same function a quote adds up with, so an invoice made from a quote has the quote's totals. */
export async function total(db: Db, id: number, r: Rules) {
	await syncWaiver(db, id);
	const ls = (await lines(db, id)).filter((l) => !l.proposed);
	// Every amount is rounded to what the invoice's currency can hold (a 50% late fee on ¥1,250 left 0.5
	// yen owed that no provider can take, so a paid invoice stayed open).
	const inv = await db.get<{
		currency: string; tax_bp: number | null; tax_mp: number | null; deposit_kind: string; deposit_value: number;
		fixed_tax_cents: number | null
	}>(`SELECT currency, tax_bp, tax_mp, deposit_kind, deposit_value, fixed_tax_cents FROM ${I} WHERE id = ?`, id);
	const cur = inv?.currency ?? 'USD';
	// An invoice made from a quote keeps the quote's tax rate; any other, the rate set now. A part of a booking billed
	// in parts keeps the tax its plan gave it (partial.ts), so the parts add up to the whole to the cent.
	const mp = rateMp(inv?.tax_mp, inv?.tax_bp) ?? toMp(r.taxPct);
	const t0 = sumLinesAt(ls.map((l) => l.amount_cents), mp, cur);
	const fixed = inv?.fixed_tax_cents;
	const t = fixed === null || fixed === undefined ? t0 : { ...t0, tax: Number(fixed), total: t0.subtotal + Number(fixed) };
	for (let i = 0; i < ls.length; i++)
		if (t.amounts[i] !== ls[i].amount_cents) await db.run(`UPDATE ${L} SET amount_cents = ? WHERE id = ?`, t.amounts[i], ls[i].id);
	const dep = depositCents(inv?.deposit_kind ?? 'none', Number(inv?.deposit_value ?? 0), t.total, cur);
	// The rate is kept with the sums it made, so a document prints it as it was, never worked back.
	await db.run(
		`UPDATE ${I} SET subtotal_cents = ?, tax_cents = ?, total_cents = ?, deposit_cents = ?, tax_rate_bp = ?, tax_rate_mp = ? WHERE id = ?`,
		t.subtotal, t.tax, t.total, dep, Math.round(mp / 10), mp, id
	);
}

/** The waiver a new invoice for this person starts with by Pricing's setting (waiver.ts), or null. */
export async function newWaiver(ctx: { settings: Record<string, unknown>; core: Core }, borrowerId: number): Promise<{ bp: number; label: string } | null> {
	const ws = waiverSetting(ctx.settings);
	const asked = ws.bp > 0 && ws.auto ? await ctx.core.use<boolean>('insurance', 'validCertificate', { borrowerId }) : null;
	return autoWaiver(ws, asked) ? { bp: ws.bp, label: ws.name } : null;
}
/** A draft's waiver line, worked out again from its rental lines: added, changed or taken off to match the waiver set
 *  on the invoice (waiver.ts). An issued invoice keeps the line it printed. */
async function syncWaiver(db: Db, id: number) {
	const inv = await db.get<{ status: string; currency: string; waiver_bp: number | null; waiver_label: string | null }>(`SELECT status, currency, waiver_bp, waiver_label FROM ${I} WHERE id = ?`, id);
	if (!inv || inv.status !== 'draft') return;
	const ls = await lines(db, id);
	const had = ls.filter((l) => l.kind === 'waiver');
	const rental = ls.filter((l) => l.kind === 'rental' && !l.proposed).reduce((n, l) => n + l.amount_cents, 0);
	const bp = inv.waiver_bp === null || inv.waiver_bp === undefined ? 0 : cleanBp(Number(inv.waiver_bp));
	const amount = roundToCurrency(waiverCents(rental, bp), inv.currency);
	if (!bp || amount <= 0) {
		if (had.length) await db.run(`DELETE FROM ${L} WHERE invoice_id = ? AND kind = 'waiver'`, id);
		return;
	}
	const label = waiverLabel(inv.waiver_label ?? '', bp, rental, inv.currency).slice(0, 200);
	const name = waiverName(inv.waiver_label ?? ''), detail = `${bpPercent(bp)} of the rental, ${money(rental, inv.currency)}`;
	const [first, ...extra] = had;
	for (const x of extra) await db.run(`DELETE FROM ${L} WHERE id = ?`, x.id);
	if (!first) await addLine(db, id, { kind: 'waiver', label, name, detail, qty: 1, unit: amount });
	else if (first.label !== label || first.unit_cents !== amount || first.amount_cents !== amount || first.qty !== 1) await db.run(
		`UPDATE ${L} SET label = ?, name = ?, detail = ?, qty = 1, unit_cents = ?, amount_cents = ? WHERE id = ?`, label, name, detail, amount,
		amount, first.id
	);
}

/** Adds a line. `label` is the whole line in one sentence, kept for programs that read it; `name`, `detail` and `codes`
 *  are what people see (line-parts.ts). */
export async function addLine(
	db: Db, invoiceId: number,
	l: {
		kind: string; label: string; name?: string | null; detail?: string | null; codes?: string[]; from?: Array<{ line: number; n: number }>;
		qty: number; unit: number; item?: number | null; proposed?: boolean; auto?: boolean; target?: string | null; days?: number | null
	}
) {
	const sort = (await db.get<{ n: number }>(`SELECT coalesce(max(sort), 0) + 1 AS n FROM ${L} WHERE invoice_id = ?`, invoiceId))?.n ?? 1;
	await db.run(
		`INSERT INTO ${L} (invoice_id, kind, label, qty, unit_cents, amount_cents, item_id, proposed, auto, sort, target, days, name, detail, codes, from_lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		invoiceId, l.kind, l.label.slice(0, 200), l.qty, l.unit, lineAmount(l.qty, l.unit), l.item ?? null, l.proposed ? 1 : 0, l.auto ? 1 : 0, sort, l.target ?? null, l.days ?? null,
		(l.name ?? l.label).slice(0, 200), l.detail ? l.detail.slice(0, 500) : null, l.codes?.length ? JSON.stringify(l.codes) : null, l.from?.length ? JSON.stringify(l.from) : null
	);
}

export interface PricedLine {
	/** The booking line, or a package's id below zero. */
	id: number; name: string; qty: number; day_cents: number | null; target: string; category_id: number | null;
	/** Pieces of this booking line that came with a package: charged there, and counted first among what went out. */
	inside?: number;
	/** A package's own gear: which booking lines hold it, and how many of each are in one. */
	parts?: Array<{ line: number; per: number }>;
	/** A package's own gear in words: "Camcorder, 2 × Battery". */
	holds?: string;
}
/** What the booking asks for, with its prices: each package on it (the Packages plugin) at its one price, then the gear
 *  beside them at its day rates. */
export async function bookingLines(ctx: { db: Db; core?: Core }, bookingId: number): Promise<PricedLine[]> {
	const rows = await ctx.db.all<{
		id: number; name: string; qty: number; day_cents: number | null; target: string; category_id: number | null; model_id: number | null;
		option_id: number | null; kit_model_id: number | null
	}>(
		`SELECT l.id, l.model_id, l.option_id, l.kit_model_id, coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name) AS name, l.qty, r.day_cents, m.category_id, CASE WHEN l.model_id IS NOT NULL THEN 'm' || l.model_id ELSE 'k' || l.kit_model_id END AS target
		 FROM booking_lines l LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id
		 LEFT JOIN ${R} r ON r.target = (CASE WHEN l.model_id IS NOT NULL THEN 'm' || l.model_id ELSE 'k' || l.kit_model_id END) AND r.made = coalesce(m.created_at, km.created_at)
		 WHERE l.booking_id = ? ORDER BY l.id`,
		bookingId
	);
	const on = (await ctx.core?.use<BookedPackage[]>('packages', 'onBooking', { bookingId })) ?? [];
	const lines = apart(rows.map((r) => ({ ...r, id: Number(r.id), key: partKey({ modelId: r.model_id, optionId: r.option_id, kitModelId: r.kit_model_id }), qty: Number(r.qty) })), on);
	const at = new Map(lines.map((l) => [l.key, l.id]));
	return [
		...on.map((p) =>
			({
				id: -p.id, name: p.name, qty: p.qty, day_cents: p.dayCents, target: `p${p.id}`, category_id: null,
				parts: p.parts.flatMap((x) => (at.has(partKey(x)) ? [{ line: at.get(partKey(x))!, per: x.qty }] : [])),
				holds: p.parts.map((x) => `${x.qty > 1 ? `${x.qty} × ` : ''}${x.name}`).join(', ')
			})),
		...lines.filter((l) => l.extra > 0 || !l.inside).map((l) =>
			({ id: l.id, name: l.name, qty: l.extra, day_cents: l.day_cents, target: l.target, category_id: l.category_id, ...(l.inside ? { inside: l.inside } : {}) }))
	];
}

/** How many of a priced line went out: of gear beside a package, what is more than the package's own; of a package, each
 *  one any piece of which went. */
export function goneOf(l: Pick<PricedLine, 'id' | 'qty' | 'inside' | 'parts'>, went: ReadonlyMap<number, number>): number {
	const n = l.parts ? Math.max(0, ...l.parts.map((p) => Math.ceil((went.get(p.line) ?? 0) / p.per))) : (went.get(l.id) ?? 0) - (l.inside ?? 0);
	return Math.min(l.qty, Math.max(0, n));
}

/** What came back late, by what is charged for it. Pieces beside a package are counted first, the latest first; then each
 *  package is back with its last piece, as a kit is. Never more pieces than a line holds (one swapped for another counts
 *  once). */
export function lateOf(
	ls: Array<Pick<PricedLine, 'id' | 'qty' | 'day_cents' | 'inside' | 'parts'>>,
	back: ReadonlyMap<number, Array<{ qty: number; days: number }>>
): Array<{ qty: number; dayCents: number; days: number }> {
	const owe: Array<{ qty: number; dayCents: number; days: number }> = [];
	const left = new Map<number, number[]>();
	const pieces = (line: number) => {
		if (!left.has(line)) left.set(line, (back.get(line) ?? []).flatMap((x) => Array<number>(x.qty).fill(x.days)).sort((a, z) => z - a));
		return left.get(line)!;
	};
	const add = (dayCents: number | null, days: number[]) => {
		const by = new Map<number, number>();
		for (const d of days) if (d > 0) by.set(d, (by.get(d) ?? 0) + 1);
		for (const [d, qty] of by) owe.push({ qty, dayCents: dayCents ?? 0, days: d });
	};
	for (const l of ls) if (!l.parts) add(l.day_cents, pieces(l.id).splice(0, l.qty));
	for (const l of ls) if (l.parts) add(l.day_cents, Array.from({ length: l.qty }, () => Math.max(0, ...l.parts!.flatMap((p) => pieces(p.line).splice(0, p.per)))));
	return owe;
}

/** What a rental line says of gear that stayed on the shelf; the draft's page and the booking's look for it. */
export const NEVER_OUT = 'never went out';

/** How many of each line were handed over at all, by line id (a kit counts once). */
async function wentOut(db: Db, bookingId: number): Promise<Map<number, number>> {
	const rows = await db.all<{ line: number; n: number }>(
		`SELECT line_id AS line, sum(n) AS n FROM (
		   SELECT line_id, count(*) AS n FROM (SELECT line_id, coalesce(kit_id, -item_id) AS what FROM assignments WHERE booking_id = ? GROUP BY line_id, coalesce(kit_id, -item_id)) AS g GROUP BY line_id
		   UNION ALL SELECT line_id, sum(qty) FROM bulk_moves WHERE booking_id = ? AND kind = 'out' GROUP BY line_id) AS x GROUP BY line_id`,
		bookingId, bookingId
	);
	return new Map(rows.map((r) => [Number(r.line), Number(r.n)]));
}

/** A piece closed as lost (/checkin/problem writes this note): it was marked, and didn't come back. */
const LOST = `(in_how = 'by_hand' AND in_note LIKE 'Didn’t come back%')`;

/** What came back after the return time (and the grace period), by line: how many pieces, each with its own late days.
 *  Gear that came back on time, never went out, or was marked “didn’t come back” (that is a loss, offered as its own
 *  charge) owes no late fee. A kit is back with its last piece. */
export async function cameLate(db: Db, bookingId: number, due: Date, r: Rules, tz?: string): Promise<Map<number, Array<{ qty: number; days: number }>>> {
	const rows = await db.all<{ line: number; n: number; back: string }>(
		`SELECT line_id AS line, 1 AS n, max(in_at) AS back FROM assignments WHERE booking_id = ? AND in_at IS NOT NULL AND NOT ${LOST} GROUP BY line_id, coalesce(kit_id, -item_id)
		 UNION ALL SELECT line_id, qty, at FROM bulk_moves WHERE booking_id = ? AND kind IN ('back', 'damaged')`,
		bookingId, bookingId
	);
	const by = new Map<number, Array<{ qty: number; days: number }>>();
	for (const x of rows) {
		const days = lateDays(due, new Date(x.back), r, tz);
		if (days > 0) by.set(Number(x.line), [...(by.get(Number(x.line)) ?? []), { qty: Number(x.n), days }]);
	}
	return by;
}

/** A rental line's words: "2 × Tripod: 3 days at $12.50 a day each (out Thu, Dec 10 to Sat, Dec 12)". Quotes say it the
 *  same way. Priced with a price list, it says which after the rate: "… at $38.25 a day, at the Production house rate,
 *  15% off $45.00 (out …)". */
export const rentalLabel = (l: { qty: number; name: string; day_cents: number | null }, how: string, currency: string, charged: string, list = '') =>
	`${l.qty > 1 ? `${l.qty} × ` : ''}${l.name}: ${how}${l.day_cents === null ? ', no day rate yet' : ` at ${money(l.day_cents, currency)} a day${l.qty > 1 ? ' each' : ''}`}${list ? `, ${list}` : ''} (${charged})`;

/** A booking's lines at the rates its customer pays: their price list's (lists.ts) when they have one, with the words
 *  each line prints; the day rates as set when they have none, or when `noList`. */
export async function customerLines(ctx: { db: Db; core?: Core; settings: Record<string, unknown> }, bookingId: number, borrowerId: number, noList = false) {
	const cur = currencyOf(ctx.settings);
	const pl = noList ? null : await priceListFor(ctx, borrowerId);
	return (await bookingLines(ctx, bookingId)).map((l) => {
		const p = priced(l.day_cents, pl?.list ?? null, l.category_id, cur);
		return { ...l, day_cents: p.dayCents, list: p.words, was_cents: l.day_cents, off_bp: p.words ? offFor(pl!.list, l.category_id) : 0, list_name: pl?.list.name ?? null };
	});
}
/** Which booking lines a priced line charges for, and how many of each: where its codes come from. */
export const fromLines = (l: Pick<PricedLine, 'id' | 'qty' | 'parts'>) => (l.parts ? l.parts.map((p) => ({ line: p.line, n: p.per * l.qty })) : [{ line: l.id, n: l.qty }]);

/** The late fee a booking owes now that no other invoice of it charges, and the words of its line; null while gear is
 *  out, or when nothing is owed. */
export async function lateOwed(
	ctx: Pick<HookContext, 'db' | 'settings' | 'zone'>, bookingId: number, returnAt: string,
	ls: Array<Pick<PricedLine, 'id' | 'qty' | 'day_cents' | 'inside' | 'parts'>>, invoiceId = 0
): Promise<{ cents: number; label: string; detail: string } | null> {
	const r = rulesAt(ctx);
	const back = await cameLate(ctx.db, bookingId, new Date(returnAt), r, ctx.zone);
	const owe = lateOf(ls, back);
	const late = Math.max(0, ...owe.map((x) => x.days));
	const cents = lateCents(owe.map((x) => ({ qty: x.qty, dayCents: x.dayCents * x.days })), 1, r);
	const all = ls.reduce((n, l) => n + l.qty, 0), pieces = owe.reduce((n, x) => n + x.qty, 0);
	const which = `${owe.some((x) => x.days !== late) ? 'up to ' : ''}${late} ${late === 1 ? 'day' : 'days'} late${pieces < all ? `, ${pieces} of ${all} pieces` : ''}`;
	const billed = await ctx.db.get<{ n: number }>(
		`SELECT coalesce(sum(l.amount_cents), 0) AS n FROM ${L} l JOIN ${I} i ON i.id = l.invoice_id WHERE i.booking_id = ? AND i.id <> ? AND i.status <> 'void' AND l.kind = 'late' AND l.proposed = 0`,
		bookingId, invoiceId
	);
	const owed = cents - Number(billed?.n ?? 0);
	if (!late || owed <= 0) return null;
	const less = owed < cents ? `, less ${money(cents - owed, currencyOf(ctx.settings))} on an earlier invoice` : '';
	return { cents: owed, label: `Back ${which} (${r.latePct}% of the day rate a day)${less}`, detail: `${cap(which, which)}, at ${r.latePct}% of the day rate a day${less}` };
}

/** Rental and late-fee lines from the booking as it is now (the lines a person added stay). */
export async function priceBooking(ctx: Pick<HookContext, 'db' | 'settings' | 'now' | 'zone'> & { core?: HookContext['core'] }, invoiceId: number, bookingId: number): Promise<string[]> {
	const r = rulesAt(ctx);
	const b = await ctx.db.get<{ pickup_at: string; return_at: string; status: string }>(`SELECT ${BOOKED_PICKUP}, return_at, status FROM bookings WHERE id = ?`, bookingId);
	if (!b) return ['That booking isn’t here any more.'];
	if (isNoEnd(b.return_at)) return [NO_DAYS];
	await ctx.db.run(`DELETE FROM ${L} WHERE invoice_id = ? AND auto = 1`, invoiceId);
	// At the customer's price list, when they have one (lists.ts): the rate, the late fee and the days added later.
	const who = await ctx.db.get<{ borrower_id: number; no_list: number | null }>(`SELECT borrower_id, no_list FROM ${I} WHERE id = ?`, invoiceId);
	const ls = await customerLines(ctx, bookingId, Number(who?.borrower_id ?? 0), !!who?.no_list);
	// A follow-up invoice holds what the first couldn't: no rental, and only the part of the late fee
	// and the damage no other invoice of this booking already charges.
	const followup = !!(await ctx.db.get<{ f: number }>(`SELECT followup AS f FROM ${I} WHERE id = ?`, invoiceId))?.f;
	// Charged from the booked pickup, or from when it went out if that was later, to when it was booked back.
	// Counted stock (opencinecheck.com/docs/catalog/counted-stock) goes out and comes back as moves; it counts like items.
	const out = await ctx.db.get<{ at: string | null; back: string | null; open: number }>(
		`SELECT min(at) AS at, max(back) AS back, sum(open) AS open FROM (
		   SELECT out_at AS at, in_at AS back, CASE WHEN in_at IS NULL THEN 1 ELSE 0 END AS open FROM assignments WHERE booking_id = ?
		   UNION ALL SELECT CASE WHEN kind = 'out' THEN at END, CASE WHEN kind <> 'out' THEN at END, CASE WHEN kind = 'out' THEN qty ELSE -qty END FROM bulk_moves WHERE booking_id = ?) AS x`,
		bookingId,
		bookingId
	);
	const from = chargedFrom(b.pickup_at, out?.at);
	const d = chargedDays(from, new Date(b.return_at), r, ctx.zone);
	const said: string[] = [];
	const charged = `${out?.at ? 'out' : 'booked'} ${span(from, b.return_at, ctx.zone)}`;
	const went = await wentOut(ctx.db, bookingId);
	// Said once above the lines: the dates, the days and the price list. A line says only what differs.
	const usual = usualOff(ls), cur = currencyOf(ctx.settings);
	const about: About = {
		from: from.toISOString(), to: b.return_at, ...(from.toISOString() !== new Date(b.pickup_at).toISOString() ? { handed: 'yes' } : {}),
		days: daysCharged(d, r), ...(followup ? {} : { rates: ratesWords(ls[0]?.list_name ?? null, usual) })
	};
	await ctx.db.run(`UPDATE ${I} SET about = ? WHERE id = ?`, JSON.stringify(about), invoiceId);
	for (const l of followup ? [] : ls) {
		if (l.day_cents === null) said.push(`${l.name} has no day rate yet, so it is charged at 0. Set it on the model’s page.`);
		// "Out" is only said of gear that was handed over. What never was, on a rental that is over, is still charged as
		// booked (the gear was kept for them), and both the line and the answer say so.
		const gone = goneOf(l, went), never = b.status === 'returned' ? l.qty - gone : 0;
		const how = gone
			? `${charged}${never ? `; ${never} of ${l.qty} ${NEVER_OUT}` : ''}`
			: out?.at ? `booked ${span(new Date(b.pickup_at), b.return_at, ctx.zone)}${never ? `, ${NEVER_OUT}` : ''}` : charged;
		if (never) said.push(`${never > 1 || l.qty > 1 ? `${never} × ` : ''}${l.name} never went out. It is charged as booked: remove the line, or add a discount, if you don’t charge for that.`);
		await addLine(ctx.db, invoiceId, {
			kind: 'rental', label: rentalLabel(l, dayWords(d, r), cur, how, l.list), name: l.name,
			detail: [l.holds ?? '', lineDetail(l, { never, currency: cur, usual })].filter(Boolean).join('. '), from: fromLines(l), qty: l.qty,
			unit: rentalUnit(l.day_cents ?? 0, d.days), auto: true, target: l.target, days: d.days
		});
	}
	// Billable lines other plugins add (Projects' services: a technician day, a delivery), at their own price, on a
	// first invoice only (a follow-up holds only what the first couldn't).
	if (!followup && ctx.core)
		for (const c of await ctx.core.extraCharges(bookingId)) await addLine(ctx.db, invoiceId, { kind: 'service', label: c.label, qty: c.qty, unit: c.unitCents, auto: true });
	// Days, never money: a first invoice records the days it charged and a day's cost then; a follow-up bills only the
	// days added since (Change return time), at that rate. A price changed since, or a rental line replaced by hand,
	// bills nothing again.
	if (!followup) await ctx.db.run(`UPDATE ${I} SET rental_days = ?, day_total_cents = ? WHERE id = ?`, d.days, rentalCents(ls.map((l) => ({ qty: l.qty, dayCents: l.day_cents ?? 0 })), 1), invoiceId);
	else {
		const was = await ctx.db.get<{ days: number | null; rate: number | null }>(
			`SELECT max(rental_days) AS days, max(day_total_cents) AS rate FROM ${I} WHERE booking_id = ? AND id <> ? AND status <> 'void' AND rental_days IS NOT NULL`,
			bookingId, invoiceId
		);
		const added = was?.days != null ? d.days - Number(was.days) : 0;
		const rate = Number(was?.rate ?? 0);
		await ctx.db.run(`UPDATE ${I} SET rental_days = ?, day_total_cents = ? WHERE id = ?`, added > 0 ? d.days : null, added > 0 ? rate : null, invoiceId);
		const gear = await gearFor(ctx.db, bookingId);
		if (added > 0 && rate > 0)
			await addLine(ctx.db, invoiceId, {
				kind: 'rental',
				label: `${added} more ${added === 1 ? 'day' : 'days'} at ${money(rate, currencyOf(ctx.settings))} a day: now ${dayWords(d, r)} (${charged}), ${was!.days} charged before`,
				name: `${added} more ${added === 1 ? 'day' : 'days'}`,
				detail: [`${was!.days} charged before`, gear.words].filter(Boolean).join('. '), from: gear.from, qty: 1,
				unit: rentalUnit(rate, added), auto: true, days: added
			});
	}
	// Late: once it is all back, each piece that came back late from the return time to when it came back; while out,
	// said and left for later.
	if (out?.open) said.push('Gear is still out: a late fee, if any, is added when you recalculate after it comes back.');
	else if (out?.back) {
		const late = await lateOwed(ctx, bookingId, b.return_at, ls, invoiceId);
		if (late) await addLine(ctx.db, invoiceId, { kind: 'late', label: late.label, name: 'Late return', detail: late.detail, qty: 1, unit: late.cents, auto: true });
	}
	// Damage: an item flagged for maintenance after this booking (the Maintenance plugin) is offered as a charge.
	const pct = Math.max(0, Math.min(100, Number(ctx.settings.damage_pct ?? 0)));
	if (pct > 0 && (await ctx.db.get(`SELECT 1 AS x FROM plugin_state WHERE id = 'maintenance' AND enabled = 1`))) {
		const flagged = await ctx.db.all<{ item_id: number; code: string; name: string; rep: number | null }>(
			`SELECT DISTINCT a.item_id, i.code, m.name, coalesce((SELECT CAST(v.value AS INTEGER) FROM record_fields v WHERE v.plugin = 'core' AND v.field = 'value' AND v.entity = 'item' AND v.entity_id = i.id AND v.made = i.created_at), r.replacement_cents) AS rep FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id
			 JOIN p_maintenance_flags f ON f.item_id = a.item_id LEFT JOIN ${R} r ON r.target = 'm' || i.model_id AND r.made = m.created_at
			 WHERE a.booking_id = ? AND a.in_at IS NOT NULL AND f.flagged_at >= a.out_at`,
			bookingId
		);
		for (const f of flagged)
			if (!(await ctx.db.get(
				`SELECT 1 AS x FROM ${L} l JOIN ${I} i ON i.id = l.invoice_id WHERE (l.invoice_id = ? OR (i.booking_id = ? AND i.status <> 'void')) AND l.item_id = ? AND l.kind IN ('damage', 'loss')`,
				invoiceId, bookingId, f.item_id
			)))
				await addLine(ctx.db, invoiceId, {
					kind: 'damage',
					label: `${f.name} ${f.code}: flagged for repair after this booking${f.rep ? ` (${pct}% of its replacement value)` : ''}`,
					name: `Repair: ${f.name}`, codes: [f.code],
					detail: f.rep ? `${pct}% of its replacement value` : 'Flagged for repair after it came back', qty: 1,
					unit: Math.round(((f.rep ?? 0) * pct) / 100), item: f.item_id, proposed: true, auto: true
				});
	}
	// A labeled piece marked "didn't come back": offered at its value, like counted stock counted missing.
	const lost = await ctx.db.all<{ item_id: number; code: string; name: string; rep: number | null }>(
		`SELECT DISTINCT a.item_id, i.code, m.name, coalesce((SELECT CAST(v.value AS INTEGER) FROM record_fields v WHERE v.plugin = 'core' AND v.field = 'value' AND v.entity = 'item' AND v.entity_id = i.id AND v.made = i.created_at), r.replacement_cents) AS rep
		 FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id LEFT JOIN ${R} r ON r.target = 'm' || i.model_id AND r.made = m.created_at
		 WHERE a.booking_id = ? AND a.in_at IS NOT NULL AND ${LOST.replaceAll('in_', 'a.in_')} ORDER BY i.code`,
		bookingId
	);
	for (const f of lost)
		if (!(await ctx.db.get(
			`SELECT 1 AS x FROM ${L} l JOIN ${I} i ON i.id = l.invoice_id WHERE (l.invoice_id = ? OR (i.booking_id = ? AND i.status <> 'void')) AND l.item_id = ? AND l.kind IN ('damage', 'loss')`,
			invoiceId, bookingId, f.item_id
		)))
			await addLine(ctx.db, invoiceId, {
				kind: 'loss', label: `${f.name} ${f.code}: didn’t come back${f.rep ? ' (its replacement value)' : ''}`,
				name: `Not returned: ${f.name}`, codes: [f.code], detail: f.rep ? 'Its replacement value' : '', qty: 1, unit: f.rep ?? 0,
				item: f.item_id, proposed: true, auto: true
			});
	// Counted stock counted back missing or damaged (opencinecheck.com/docs/catalog/counted-stock): offered as charges, like an item, never added
	// by themselves. Missing at the replacement value; damaged at the damage share, when one is set.
	const counted = await ctx.db.all<{ kind: string; n: number; name: string; rep: number | null }>(
		`SELECT bm.kind, sum(bm.qty) AS n, m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END AS name, r.replacement_cents AS rep
		 FROM bulk_moves bm JOIN models m ON m.id = bm.model_id LEFT JOIN model_options o ON o.id = bm.option_id LEFT JOIN ${R} r ON r.target = 'm' || m.id AND r.made = m.created_at
		 WHERE bm.booking_id = ? AND bm.kind IN ('missing', 'damaged') GROUP BY bm.kind, m.name, o.name, r.replacement_cents ORDER BY m.name`,
		bookingId
	);
	for (const c of counted) {
		const kind = c.kind === 'missing' ? 'loss' : 'damage';
		if (kind === 'damage' && !(pct > 0)) continue;
		const label = c.kind === 'missing' ? `${c.n} × ${c.name}: counted missing at check-in` : `${c.n} × ${c.name}: counted damaged at check-in${c.rep ? ` (${pct}% of the replacement value)` : ''}`;
		if (await ctx.db.get(
			`SELECT 1 AS x FROM ${L} l JOIN ${I} i ON i.id = l.invoice_id WHERE i.booking_id = ? AND i.id <> ? AND i.status <> 'void' AND l.label IN (?, ?)`,
			bookingId, invoiceId, label, `${c.n} × ${c.name}: counted damaged at check-in`
		)) continue;
		const unit = c.kind === 'missing' ? (c.rep ?? 0) : Math.round(((c.rep ?? 0) * pct) / 100);
		await addLine(ctx.db, invoiceId, {
			kind, label, name: `${kind === 'loss' ? 'Not returned' : 'Repair'}: ${c.name}`, detail: kind === 'loss'
				? `Counted missing at check-in${c.rep ? ': its replacement value' : ''}`
				: `Counted damaged at check-in${c.rep ? `: ${pct}% of the replacement value` : ''}`,
			qty: Number(c.n), unit, proposed: true, auto: true
		});
	}
	await total(ctx.db, invoiceId, r);
	return said;
}

/** A person's money, for their page: what they owe on open invoices, by currency, with a link to each (up to three,
 *  then the Invoices list), and what they have paid. Nothing while they have no issued invoice. */
export async function moneyNotice(ctx: Pick<HookContext, 'db'>, borrowerId: number): Promise<PluginNotice[]> {
	const rows = await ctx.db.all<Pick<Invoice, 'id' | 'number' | 'status' | 'currency' | 'total_cents' | 'paid_cents'>>(
		`SELECT id, number, status, currency, total_cents, paid_cents FROM ${I} WHERE borrower_id = ? AND status IN ('open', 'paid') ORDER BY id`,
		borrowerId
	);
	if (!rows.length) return [];
	const sum = (xs: typeof rows, f: (r: (typeof rows)[number]) => number) => {
		const by = new Map<string, number>();
		for (const r of xs) by.set(r.currency, (by.get(r.currency) ?? 0) + f(r));
		return [...by].filter(([, c]) => c > 0).map(([cur, c]) => money(c, cur)).join(' and ');
	};
	const open = rows.filter((r) => r.status === 'open' && r.total_cents > r.paid_cents);
	const paid = sum(rows, (r) => Math.max(0, Math.min(r.paid_cents, r.total_cents)));
	if (!open.length) return [{
		tone: 'ok', title: 'Nothing owed',
		text: `${paid ? `${paid} paid on ` : ''}${rows.length} ${rows.length === 1 ? 'invoice' : 'invoices'}.`,
		action: { label: 'Their invoices', href: `/p/pricing?who=${borrowerId}` }
	}];
	const owed = sum(open, (r) => r.total_cents - r.paid_cents);
	const named = open.slice(0, 3).map((r) => r.number ?? `#${r.id}`).join(', ');
	return [
		{
			tone: 'warn',
			title: `Owes ${owed} on ${open.length} open ${open.length === 1 ? 'invoice' : 'invoices'}`,
			text: `${named}${open.length > 3 ? ` and ${open.length - 3} more` : ''}.${paid ? ` Paid so far: ${paid}.` : ''}`,
			action: open.length === 1 ? { label: `Open ${open[0].number ?? 'the invoice'}`, href: `/p/pricing/invoice?id=${open[0].id}` } : { label: 'Their invoices', href: `/p/pricing?who=${borrowerId}` }
		}
	];
}

/** The booking's accepted quote that has no live invoice yet, if any (the one a rental's invoice must follow). */
export async function acceptedQuoteOf(db: Db, bookingId: number): Promise<Quote | undefined> {
	return db.get<Quote>(
		`SELECT q.* FROM ${Q} q LEFT JOIN ${I} i ON i.id = q.invoice_id WHERE q.booking_id = ? AND q.status = 'accepted' AND (q.invoice_id IS NULL OR i.status = 'void' OR i.id IS NULL) ORDER BY q.id DESC LIMIT 1`,
		bookingId
	);
}

/** Whether a booking has no end date, so nothing can be charged by the day yet. */
export const openEnded = async (db: Db, bookingId: number) => isNoEnd((await db.get<{ return_at: string }>(`SELECT return_at FROM bookings WHERE id = ?`, bookingId))?.return_at);

/** The booking's invoice that isn't void, if any. */
export const invoiceOf = (db: Db, bookingId: number) => db.get<Invoice>(`SELECT * FROM ${I} WHERE booking_id = ? AND status <> 'void' ORDER BY id DESC LIMIT 1`, bookingId);

export async function createInvoice(
	ctx: Pick<HookContext, 'db' | 'settings' | 'now' | 'zone' | 'core' | 'staffId'>, bookingId: number,
	opts: {
		followUp?: boolean; empty?: boolean; waiver?: { bp: number; label: string } | null; noList?: boolean
	} = {}
): Promise<{ ok: true; id: number; said: string[] } | { ok: false; message: string; nothing?: true }> {
	// A booking whose customer accepted a quote is invoiced from that quote (its lines, prices, discounts, tax and
	// deposit), never priced again by the rules: what they agreed to is what they are asked for.
	if (!opts.followUp && opts.waiver === undefined && !opts.noList && !(await invoiceOf(ctx.db, bookingId)) && !(await planOf(ctx.db, bookingId))) {
		const q = await acceptedQuoteOf(ctx.db, bookingId);
		if (q) {
			const r = await invoiceFromQuote(ctx, q.id);
			if (r.ok) return { ok: true as const, id: r.id, said: [`Made from quote ${q.number ?? `#${q.id}`}, which was accepted: its lines, prices, discounts, tax and deposit.`] };
		}
	}
	if (await openEnded(ctx.db, bookingId)) return { ok: false as const, message: NO_DAYS };
	return ctx.core.transaction(async () => {
		if (!opts.followUp && (await planOf(ctx.db, bookingId))) return { ok: false as const, message: 'This booking is billed in parts: make its next part from Bill in parts.' };
		const had = await invoiceOf(ctx.db, bookingId);
		// One draft at a time; a follow-up only after an invoice was issued (its first one stays as it was).
		if (had && (!opts.followUp || had.status === 'draft')) return { ok: true as const, id: had.id, said: [] };
		if (opts.followUp && !had) return { ok: false as const, message: 'This booking has no invoice yet: make its first one.' };
		const b = await ctx.db.get<{ borrower_id: number }>(`SELECT borrower_id FROM bookings WHERE id = ?`, bookingId);
		if (!b) return { ok: false as const, message: 'That booking isn’t here.' };
		const id = (
			await ctx.db.run(
				`INSERT INTO ${I} (booking_id, borrower_id, status, currency, subtotal_cents, tax_cents, total_cents, paid_cents, token, note, created_at, created_by, followup) VALUES (?, ?, 'draft', ?, 0, 0, 0, 0, ?, ?, ?, ?, ?)`,
				bookingId, b.borrower_id, currencyOf(ctx.settings), randomBytes(24).toString('hex'), String(ctx.settings.invoice_note ?? '').slice(0, 500), ctx.now.toISOString(), ctx.staffId, opts.followUp ? 1 : 0
			)
		).lastInsertRowid;
		// The damage waiver: as the caller says (the Storefront's checkout), else by Pricing's setting for a customer
		// with no valid certificate of insurance (waiver.ts). A follow-up carries the first invoice's waiver, so the
		// days it adds are covered the same way (its waiver line is worked out from its own rental lines).
		const ws = waiverSetting(ctx.settings);
		const first = opts.followUp && had ? await ctx.db.get<{ waiver_bp: number | null; waiver_label: string | null }>(`SELECT waiver_bp, waiver_label FROM ${I} WHERE id = ?`, had.id) : undefined;
		const waiver = opts.waiver !== undefined
			? opts.waiver
			: opts.followUp ? (first?.waiver_bp ? { bp: first.waiver_bp, label: first.waiver_label ?? ws.name } : null) : await newWaiver(ctx, b.borrower_id);
		if (waiver || opts.noList) await ctx.db.run(
			`UPDATE ${I} SET waiver_bp = ?, waiver_label = ?, no_list = ? WHERE id = ?`, waiver ? cleanBp(waiver.bp) || null : null,
			waiver ? waiverName(waiver.label) : null, opts.noList ? 1 : 0, id
		);
		const said = await priceBooking(ctx, id, bookingId);
		// A follow-up the rules give nothing for (back on time, no damage flagged) isn't made unless asked: an empty
		// $0.00 draft offered for issuing helps nobody.
		if (opts.followUp && !opts.empty && !(await lines(ctx.db, id)).length) {
			await ctx.db.run(`DELETE FROM ${L} WHERE invoice_id = ?`, id);
			await ctx.db.run(`DELETE FROM ${I} WHERE id = ?`, id);
			return {
				ok: false as const, nothing: true as const,
				message: 'Nothing more to bill by the rules: no days were added, it came back on time and no damage is flagged. To bill something else, tick “Start it empty” and add the charge on the draft.'
			};
		}
		// Billed to the borrower's company when they are a contact at one (the CRM, if installed);
		// staff can bill the person instead on the draft.
		await ctx.core.use('crm', 'billByDefault', { invoiceId: Number(id), borrowerId: b.borrower_id });
		await ctx.core.audit('invoice_created', 'invoice', id, { booking: bookingId, ...(opts.followUp ? { followup: true } : {}) });
		return { ok: true as const, id, said };
	});
}

/** Give a draft its number (INV-<year>-0001, in order) and open it. */
export async function issueInvoice(
	ctx: Pick<HookContext, 'db' | 'settings' | 'now' | 'core' | 'zone'> & { terms?: Record<string, string> }, id: number
): Promise<{ ok: true; number: string } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		let inv = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id);
		if (!inv) return { ok: false as const, message: 'That invoice isn’t here.' };
		// Written before a new tax rate and issued after it: tax is what it is on the day of the invoice.
		if (inv.status === 'draft' && oldTax(ctx, inv)) {
			await total(ctx.db, id, rulesAt(ctx));
			inv = (await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id))!;
		}
		if (inv.status !== 'draft') return { ok: false as const, message: 'It has been issued already.' };
		const have = await lines(ctx.db, id);
		if (!have.length) return { ok: false as const, message: 'There is nothing on it yet. Add a charge, or Recalculate from the booking.' };
		if (have.some((l) => l.proposed)) return { ok: false as const, message: 'Keep or drop the suggested charges first (marked Suggested).' };
		// The total must equal its lines: discounts larger than the charges are refused, never printed as 0.00.
		const over = discountOver(have.map((l) => l.amount_cents));
		if (over) return { ok: false as const, message: discountWords(over, (c) => money(c, inv.currency)) };
		// Gear with no day rate would go out at 0 without anyone deciding that; 0.00 set on the model is a decision.
		const unpriced = inv.booking_id && !inv.quote_id && !inv.part_plan_id ? (await bookingLines(ctx, inv.booking_id)).filter((l) => l.day_cents === null).map((l) => l.name) : [];
		if (unpriced.length) return { ok: false as const, message: `Set a day rate for ${unpriced.join(', ')} on its model’s page first (0.00 if it’s free), then Recalculate.` };
		// The numbering rule for invoices (Pricing → Numbering): never a number handed out before. A proforma issued
		// here is converted into the invoice: it takes an invoice number, and its PF number stays spent.
		const number = await claimNumber(ctx, 'invoice', id);
		const due = toDay(new Date(ctx.now.getTime() + Math.max(0, Number(ctx.settings.due_days ?? 14)) * 86_400_000), ctx.zone);
		const status = inv.total_cents <= 0 ? 'paid' : 'open';
		// The note is the one set when it is issued (a draft made before the note changed takes the new one); an issued
		// invoice keeps its own, as it was sent.
		await ctx.db.run(
			`UPDATE ${I} SET number = ?, status = ?, issued_at = ?, due_on = ?, paid_at = ?, note = ? WHERE id = ?`, number, status,
			ctx.now.toISOString(), due, status === 'paid' ? ctx.now.toISOString() : null, String(ctx.settings.invoice_note ?? '').slice(0, 500),
			id
		);
		// The terms that apply now stay with it (the Terms plugin, when installed): later PDFs print these versions.
		await ctx.core.use('terms', 'pin', { kind: 'invoice', ref: id, at: ctx.now.toISOString() });
		// Its lines keep the codes and groups they have now, and it says itself what it was for: a booking changed later, or
		// gear grouped another way, never changes it.
		await fixParts(ctx, L, have, inv.booking_id);
		const dates = inv.booking_id ? await ctx.db.get<{ pickup_at: string; return_at: string }>(`SELECT ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, inv.booking_id) : undefined;
		await ctx.db.run(`UPDATE ${I} SET about = ? WHERE id = ?`, JSON.stringify({ ...(dates ? { from: dates.pickup_at, to: dates.return_at } : {}), ...(readAbout(inv.about) ?? {}) }), id);
		// What it prints now stays with it: who it is to, Pricing's address, the terms.
		const issued = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id);
		if (issued) await ctx.db.run(`UPDATE ${I} SET kept = ? WHERE id = ?`, await keepOf(ctx.core, await invoiceSpecOf({ ...ctx, terms: ctx.terms ?? {} }, issued), ctx), id);
		await ctx.core.audit('invoice_issued', 'invoice', id, { total_cents: inv.total_cents, ...(inv.proforma_number ? { from_proforma: true } : {}) });
		// Nothing to pay is paid in full: receivers of invoice.paid hear of it too.
		if (status === 'paid') await ctx.core.audit('invoice_paid', 'invoice', id, { total_cents: inv.total_cents });
		return { ok: true as const, number };
	});
}

export const link = (core: Core, token: string) => (core.origin() ? `${core.origin()}/pub/pricing/invoice/${token}` : '');

/** The invoice's document spec as of now (who it is billed to today, Pricing's settings today). */
async function invoiceSpecOf(ctx: Pick<PageContext, 'db' | 'core' | 'settings' | 'zone' | 'terms'>, inv: Invoice, payOnline?: boolean) {
	const online = payOnline ?? (await ctx.core.payWays()).some((w) => !w.problem);
	const billTo = (await ctx.core.billTo('invoice', inv.id, inv.borrower_id)).party;
	return invoiceSpec(ctx.db, inv, (await shownLines(ctx, inv)).filter((l) => !l.proposed), {
		settings: ctx.settings, zone: ctx.zone, terms: ctx.terms, payOnline: online, payUrl: link(ctx.core, inv.token), billTo
	});
}

/** The invoice as a PDF, from the same stored rows the pages show; an issued one with what it kept at issue. */
export async function invoicePdf(ctx: Pick<PageContext, 'db' | 'core' | 'settings' | 'zone' | 'terms'>, inv: Invoice) {
	const payOnline = (await ctx.core.payWays()).some((w) => !w.problem);
	const fixed = inv.status !== 'draft';
	const spec = withKept(await invoiceSpecOf(asKept(ctx, inv.kept, fixed), inv, payOnline), inv.kept, fixed);
	// A proforma is invoice-shaped, never an invoice: its own number and title, and it says so.
	if (inv.status === 'draft' && inv.proforma_number)
		return ctx.core.document({
			...spec, kind: 'proforma', title: 'Proforma invoice', number: inv.proforma_number, stamp: { text: 'Proforma', tone: 'info' },
			intro: 'This is a proforma: a statement of what will be invoiced, not an invoice. It has no invoice number and asks for no tax invoice to be booked.',
			fill: { ...(spec.fill ?? {}), title: 'Proforma invoice', number: inv.proforma_number }
		});
	return ctx.core.document(spec);
}
export const pdfName = (inv: Invoice) => `${(inv.number ?? `invoice-${inv.id}-draft`).replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;

export async function emailInvoice(ctx: PageContext, inv: Invoice): Promise<string> {
	const b = await ctx.db.get<{ name: string; email: string }>(`SELECT name, email FROM borrowers WHERE id = ?`, inv.borrower_id);
	if (!b?.email) return 'They have no email address, so it wasn’t emailed: give them the link.';
	const url = link(ctx.core, inv.token);
	const ls = (await shownLines(ctx, inv)).filter((l) => !l.proposed);
	const text = [
		`Hi ${b.name},`,
		`Here is invoice ${inv.number} for ${money(inv.total_cents, inv.currency)}${inv.due_on ? `, due ${dueText(inv.due_on)}` : ''}.`,
		linesText(ls, inv.currency),
		url ? `See it and pay: ${url}` : '',
		inv.note
	]
		.filter(Boolean)
		.join('\n\n');
	// The PDF goes with it, so the invoice can be filed without opening a link; without one the email still goes.
	const pdf = await invoicePdf(ctx, inv);
	const r = await ctx.core.sendEmail({
		to: b.email, subject: `Invoice ${inv.number}: ${money(inv.total_cents, inv.currency)}`, text, kind: 'invoice',
		bookingId: inv.booking_id, attachments: pdf.ok ? [{ filename: pdfName(inv), type: 'application/pdf', content: pdf.pdf }] : []
	});
	if (r.ok) await ctx.core.audit('invoice_emailed', 'invoice', inv.id, {});
	return r.ok ? `Emailed to ${b.email}.` : `Not emailed: ${r.error}`;
}

/** An invoice's proof for a payment provider, made from its secret link token (never the token itself). */
export const invoiceRef = (token: string) => createHash('sha256').update(`pay:${token}`).digest('hex').slice(0, 32);

/** A confirmed payment. Recorded once per provider reference; the invoice is paid once it is covered. A provider's
 *  payment counts only with this invoice's own reference (another program on the same account numbers its invoices
 *  1, 2, 3 too); one staff record by hand (staffId) needs none. */
export async function recordPayment(
	db: Db, core: Core, now: Date,
	e: {
		invoiceId: number; amountCents: number; currency: string; provider: string; providerRef: string; reference?: string; byHand?: boolean
	},
	staffId: number | null = null
): Promise<'recorded' | 'again' | 'no_invoice' | 'wrong_currency' | 'not_ours' | 'after_void' | 'over'> {
	const inv = await db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, e.invoiceId);
	if (!inv || inv.status === 'draft') return 'no_invoice';
	const hand = staffId !== null || !!e.byHand;
	if (!hand && e.reference !== invoiceRef(inv.token)) {
		await core.audit('invoice_payment_refused', 'invoice', e.invoiceId, { reason: 'reference', provider: e.provider.slice(0, 20) });
		return 'not_ours';
	}
	// Money that arrives for a voided invoice (a payment page left open) is kept on it, for staff to refund.
	if (inv.status === 'void') {
		if (hand) return 'no_invoice';
		if (await db.get(`SELECT 1 AS x FROM ${P} WHERE provider = ? AND provider_ref = ?`, e.provider, e.providerRef)) return 'again';
		await db.run(
			`INSERT INTO ${P} (invoice_id, provider, provider_ref, amount_cents, currency, at, staff_id) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
			e.invoiceId, e.provider, e.providerRef.slice(0, 200), Math.round(e.amountCents), e.currency, now.toISOString()
		);
		await db.run(`UPDATE ${I} SET paid_cents = paid_cents + ? WHERE id = ?`, Math.round(e.amountCents), e.invoiceId);
		await core.audit('invoice_paid_after_void', 'invoice', e.invoiceId, { amount_cents: Math.round(e.amountCents), provider: e.provider.slice(0, 20) });
		return 'after_void';
	}
	// A payment in another currency can't be added to this one's total; staff see it in the provider's dashboard.
	if (e.currency.toUpperCase() !== inv.currency.toUpperCase()) {
		await core.audit('invoice_payment_refused', 'invoice', e.invoiceId, { reason: 'currency', provider: e.provider.slice(0, 20) });
		return 'wrong_currency';
	}
	if (await db.get(`SELECT 1 AS x FROM ${P} WHERE provider = ? AND provider_ref = ?`, e.provider, e.providerRef)) return 'again';
	// A payment staff record by hand is never more than is owed, read here, inside the payment's
	// transaction, so two at once can't both pass. A provider's payment is money that arrived: it is kept.
	if (hand && Math.round(e.amountCents) > inv.total_cents - inv.paid_cents) return 'over';
	await db.run(
		`INSERT INTO ${P} (invoice_id, provider, provider_ref, amount_cents, currency, at, staff_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, e.invoiceId,
		e.provider, e.providerRef.slice(0, 200), Math.round(e.amountCents), e.currency, now.toISOString(), staffId
	);
	const paid = (await db.get<{ n: number }>(`SELECT coalesce(sum(amount_cents), 0) AS n FROM ${P} WHERE invoice_id = ? AND provider <> 'refund'`, e.invoiceId))!.n;
	// Covered when nothing the currency can hold is left owing.
	const done = toMinor(inv.total_cents - paid, inv.currency) <= 0;
	await db.run(`UPDATE ${I} SET paid_cents = ?, status = ?, paid_at = ? WHERE id = ?`, paid, done ? 'paid' : inv.status, done ? (inv.paid_at ?? now.toISOString()) : inv.paid_at, e.invoiceId);
	await core.audit('invoice_payment', 'invoice', e.invoiceId, { amount_cents: Math.round(e.amountCents), provider: e.provider.slice(0, 20) });
	if (done && inv.status !== 'paid') {
		await core.audit('invoice_paid', 'invoice', e.invoiceId, { total_cents: inv.total_cents });
		await announcePaid(core, e.invoiceId);
	}
	return 'recorded';
}

/** An invoice is paid in full: every other installed plugin that provides an `invoicePaid` service hears it, inside
 *  the payment's transaction (Suppliers and subrentals records what consigned gear earned its owners). A plugin that
 *  answers nothing is fine; one that throws is logged and never undoes the payment. */
export async function announcePaid(core: Core, invoiceId: number) {
	for (const id of await core.installed()) {
		if (id === 'pricing') continue;
		try {
			await core.use(id, 'invoicePaid', { invoiceId });
		} catch (err) {
			console.error(`plugin ${id} invoicePaid failed:`, (err as Error).name);
		}
	}
}

/** Ways staff record a payment by hand at the counter. */

/** Take off a payment staff recorded by hand. The invoice's paid total is worked out again from what is left, and a
 *  paid invoice no longer covered goes back to open. A provider's payment is never removed here. */
export async function removePayment(
	db: Db, core: Core, invoiceId: number, paymentId: number, o: { now?: Date; zone?: string; staffId?: number | null } = {}
): Promise<{ ok: true; cents: number; currency: string; open: boolean } | { ok: false; message: string }> {
	const inv = await db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, invoiceId);
	const pay = await db.get<{ id: number; amount_cents: number; provider: string; staff_id: number | null; currency: string; drawer_id: number | null }>(
		`SELECT id, amount_cents, provider, staff_id, currency, drawer_id FROM ${P} WHERE id = ? AND invoice_id = ?`, paymentId, invoiceId
	);
	if (!inv || !pay) return { ok: false, message: 'That payment isn’t on this invoice any more.' };
	if (inv.status === 'void') return { ok: false, message: 'A voided invoice keeps its payments.' };
	if (!(await writtenDown(db)).has(pay.provider)) return { ok: false, message: 'A payment through Stripe or PayPal is refunded in their dashboard, not removed here.' };
	// Cash counted in a drawer that is closed stays: the count was made with it.
	if (pay.drawer_id !== null && (await db.get(`SELECT 1 AS x FROM ${DRAWERS} WHERE id = ? AND closed_at IS NOT NULL`, pay.drawer_id))) return {
		ok: false,
		message: 'This cash was counted in a cash drawer that is closed now, so it stays. Record a refund with a credit note instead.'
	};
	// A refund was given back out of what was paid: the payments left must still cover it.
	if (inv.paid_cents - pay.amount_cents < (inv.credited_cents ?? 0)) return {
		ok: false,
		message: 'A credit note gave back part of what was paid, so this payment can’t be taken off: the payments left wouldn’t cover the refund.'
	};
	// Its counter receipt is void from now on: the customer has it, so it can still be printed and says so.
	await voidReceipt({ db, core, now: o.now ?? new Date(), zone: o.zone ?? 'UTC' }, pay.id, o.staffId ?? null);
	await db.run(`DELETE FROM ${P} WHERE id = ?`, pay.id);
	const paid = (await db.get<{ n: number }>(`SELECT coalesce(sum(amount_cents), 0) AS n FROM ${P} WHERE invoice_id = ? AND provider <> 'refund'`, invoiceId))!.n;
	const covered = paid >= inv.total_cents && inv.total_cents > 0;
	const status = inv.status === 'paid' && !covered ? 'open' : inv.status;
	await db.run(`UPDATE ${I} SET paid_cents = ?, status = ?, paid_at = ? WHERE id = ?`, paid, status, status === 'paid' ? inv.paid_at : null, invoiceId);
	await core.audit('invoice_payment_removed', 'invoice', invoiceId, { amount_cents: pay.amount_cents });
	return { ok: true, cents: pay.amount_cents, currency: inv.currency, open: status === 'open' };
}


/** Pieces of a booking still out: its late fee waits for them. */
export const stillOut = async (db: Db, bookingId: number) =>
	Number((await db.get<{ n: number }>(
		`SELECT (SELECT count(*) FROM assignments WHERE booking_id = ? AND in_at IS NULL) + (SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) FROM bulk_moves WHERE booking_id = ?) AS n`,
		bookingId, bookingId
	))?.n ?? 0);

/** How far the discounts on an invoice pass its charges (0 when they don't): asked before anything is removed,
 *  recalculated or issued. `without` leaves one line out (the one about to be removed). */
export async function invoiceDiscountOver(db: Db, id: number, without?: number | null): Promise<number> {
	return discountOver((await lines(db, id)).filter((l) => !l.proposed && l.id !== without).map((l) => l.amount_cents));
}
