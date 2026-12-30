// Quotes: a price offered before anything is booked, made from a booking (its gear priced as an invoice would price
// it) or from scratch (a borrower and lines: what, how many, how many days, at what rate). Numbered Q-<year>-0001 when
// sent; good until a day; the borrower accepts or declines it on its own page (no sign-in: the link holds a long
// random token, like an invoice's). Accepting checks the day at the time of the press, inside a transaction, so an
// expired quote is refused in words and a double press accepts once. A quote made from scratch whose lines name
// catalog gear books that gear for its dates when accepted. Staff then make the invoice from it: the same lines, the
// same totals (one sum function: totals.ts), the same deposit.
import type { SetContext as Ctx } from '../../lib/types/plugin-context.ts';
import { randomBytes } from 'node:crypto';
import type { Block, FieldBlock, HookContext, PageContext, PublicContext } from '../../lib/plugin-api.ts';
import { str, intOf, notice, cap, lw, span, toDay, parseWall, parseDay, toWall, borrowerField, emailAnswer } from '../kit.ts';
import { roundToCurrency } from '../pay-kit.ts';
import { asKept, keepOf, keptParties, quoteSpec, withKept, type QuoteDoc } from './document.ts';
import { isNoEnd } from '../../lib/no-end.ts';
import { BOOKED_PICKUP, NO_DAYS, chargedDays, daysCharged, dayWords, money, parseMoney } from './price.ts';
import {
	DEPOSIT_KINDS, depositCents, depositRule, discountOver, discountWords, lineAmount, quoteState, rateMp, rentalUnit, sumLinesAt, toMp
} from './totals.ts';
import { claimNumber, register } from './numbering.ts';
import { chooseProblem, versionNumber } from './rental-docs.ts';
import { offFor, priceListFor, priced } from './lists.ts';
import { addLine, customerLines, currencyOf, fromLines, rentalLabel, rulesAt, total, type Invoice } from './invoices.ts';
import { fractionWords } from './words.ts';
import { fullDay, printNote } from './words.ts';
import { answered, answersFor, askBlocks, askChange, noting, sawPaper } from './answers.ts';
import {
	aboutLine, aboutLines, byTheDay, fixParts, lineDetail, linesRows, linesText, LINE_COLUMNS, LINE_FIGURES, ratesWords, readAbout,
	usualOff, withParts, type LineParts
} from './line-parts.ts';

export const Q = 'p_pricing_quotes';
export const QL = 'p_pricing_quote_lines';
const I = 'p_pricing_invoices';
type Db = HookContext['db'];

export interface Quote extends QuoteDoc {
	token: string; tax_bp: number; /** The exact rate (thousandths of a percent), read before `tax_bp`. */ tax_mp?: number | null; deposit_kind: string; deposit_value: number; invoice_id: number | null; booking_problem: string | null; created_by: number | null;
	/** Versions of one quote (A, B…) share the first version's id here; null for a quote with one version. */
	group_id?: number | null; version?: string | null;
	/** 'not_chosen': the customer chose another version (its status is then declined). */
	version_state?: string | null;
}
export interface QuoteLine extends LineParts {
	target?: string | null; id: number; kind: string; label: string; qty: number; days: number; rate_cents: number; unit_cents: number;
	amount_cents: number; model_id: number | null; kit_model_id: number | null
}

export const QUOTE_STATUS: Record<string, { text: string; tone: 'ok' | 'warn' | 'danger' | 'info' }> = {
	draft: { text: 'Draft', tone: 'info' },
	sent: { text: 'Sent', tone: 'warn' },
	accepted: { text: 'Accepted', tone: 'ok' },
	declined: { text: 'Declined', tone: 'danger' },
	expired: { text: 'Expired', tone: 'danger' },
	not_chosen: { text: 'Not chosen', tone: 'info' }
};
const QUOTE_MAX_LINES = 200;
const TOKEN = /^[0-9a-f]{48}$/;

export const quoteLines = (db: Db, id: number) =>
	db.all<QuoteLine>(
		`SELECT id, kind, label, qty, days, rate_cents, unit_cents, amount_cents, model_id, kit_model_id, target, name, detail, codes, grp, grp_sort, by_day FROM ${QL} WHERE quote_id = ? ORDER BY sort, id`,
		id
	);
/** The lines to show: a draft's in the groups gear is listed in now, a sent one's as it was sent. */
export const shownQuoteLines = async (ctx: { db: Db; core?: HookContext['core'] }, q: Pick<Quote, 'id' | 'status'>) => {
	const ls = await quoteLines(ctx.db, q.id);
	return q.status === 'draft' ? withParts(ctx, ls) : ls;
};
export const today = (ctx: { now: Date; zone: string }) => toDay(ctx.now, ctx.zone);
/** The state a quote is in today (a sent one past its day is expired). */
export const stateOf = (
	q: Pick<Quote, 'status' | 'valid_until'> & { version_state?: string | null }, ctx: { now: Date; zone: string }
) => (q.version_state === 'not_chosen' ? 'not_chosen' : quoteState(q.status, q.valid_until, today(ctx)));
/** Every version of a quote, A first (a quote with one version: itself). */
export async function versionsOf(db: Db, q: Pick<Quote, 'id' | 'group_id'>): Promise<Quote[]> {
	if (!q.group_id) {
		const one = await db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, q.id);
		return one ? [one] : [];
	}
	return db.all<Quote>(`SELECT * FROM ${Q} WHERE group_id = ? ORDER BY version, id`, q.group_id);
}
export const quoteLink = (core: HookContext['core'], token: string) => (core.origin() ? `${core.origin()}/pub/pricing/quote/${token}` : '');

/** Subtotal, tax, total and deposit from its lines, with `sumLines`: what an invoice of the same lines adds up to. */
export async function quoteTotal(db: Db, id: number) {
	const q = await db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, id);
	if (!q) return;
	const ls = await quoteLines(db, id);
	const t = sumLinesAt(ls.map((l) => l.amount_cents), rateMp(q.tax_mp, q.tax_bp) ?? 0, q.currency);
	for (let i = 0; i < ls.length; i++) if (t.amounts[i] !== ls[i].amount_cents) await db.run(`UPDATE ${QL} SET amount_cents = ? WHERE id = ?`, t.amounts[i], ls[i].id);
	await db.run(
		`UPDATE ${Q} SET subtotal_cents = ?, tax_cents = ?, total_cents = ?, deposit_cents = ? WHERE id = ?`, t.subtotal, t.tax, t.total,
		depositCents(q.deposit_kind, q.deposit_value, t.total, q.currency), id
	);
}

export async function addQuoteLine(
	db: Db, quoteId: number,
	l: {
		kind: string; label: string; byDay?: boolean; name?: string | null; detail?: string | null; qty: number; days: number; rate: number;
		modelId?: number | null; kitModelId?: number | null; target?: string | null; off?: { bp: number; was: number } | null
	}
) {
	const sort = (await db.get<{ n: number }>(`SELECT coalesce(max(sort), 0) + 1 AS n FROM ${QL} WHERE quote_id = ?`, quoteId))?.n ?? 1;
	const unit = rentalUnit(l.rate, l.days);
	await db.run(
		`INSERT INTO ${QL} (quote_id, kind, label, qty, days, rate_cents, unit_cents, amount_cents, model_id, kit_model_id, sort, name, detail, target, off_bp, was_cents, by_day) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		quoteId, l.kind, l.label.slice(0, 200), l.qty, l.days, l.rate, unit, lineAmount(l.qty, unit), l.modelId ?? null, l.kitModelId ?? null, sort, (l.name ?? l.label).slice(0, 200), l.detail ? l.detail.slice(0, 500) : null, l.target
			?? (l.modelId ? `m${l.modelId}` : l.kitModelId ? `k${l.kitModelId}` : null), l.off?.bp ?? null, l.off?.was ?? null, l.byDay === undefined ? null : l.byDay ? 1 : 0
	);
}

/**
 * What a quote says of the customer's price list once its lines change by hand: the percent most of them have, once
 * above the lines, and on a line only what differs. A quote made from a booking has said its own already: only the
 * line just added is put into words, against that percent.
 * @param list The customer's price list, by name; null without one.
 * @param added The line just added, if one was.
 */
export async function sayOff(db: Db, quoteId: number, list: string | null, added?: number): Promise<void> {
	const q = await db.get<{ about: string | null; currency: string }>(`SELECT about, currency FROM ${Q} WHERE id = ?`, quoteId);
	if (!q) return;
	const about = readAbout(q.about), whole = !about?.days;
	const ls = await db.all<{ id: number; qty: number; rate_cents: number; off_bp: number | null; was_cents: number | null }>(
		`SELECT id, qty, rate_cents, off_bp, was_cents FROM ${QL} WHERE quote_id = ? AND kind = 'rental' ORDER BY id`, quoteId
	);
	const usual = usualOff(ls.filter((l) => l.off_bp !== null && (whole || l.id !== added)).map((l) => ({ day_cents: l.rate_cents, off_bp: l.off_bp! })));
	const rates = whole ? ratesWords(list, usual) : (about?.rates ?? '');
	for (const l of ls) {
		if (!whole && l.id !== added) continue;
		const detail = l.off_bp === null
			? (rates ? 'At a price of its own' : '')
			: lineDetail({ qty: l.qty, day_cents: l.rate_cents, off_bp: l.off_bp, was_cents: l.was_cents }, { never: 0, currency: q.currency, usual: rates ? usual : 0 });
		await db.run(`UPDATE ${QL} SET detail = ? WHERE id = ?`, detail || null, l.id);
	}
	if (whole) await db.run(`UPDATE ${Q} SET about = ? WHERE id = ?`, rates ? JSON.stringify({ rates }) : null, quoteId);
}
/** The name of the price list a customer's quotes use, or null. */
const listNameFor = async (ctx: { db: Db; core?: HookContext['core'] }, borrowerId: number) => (await priceListFor(ctx, borrowerId))?.list.name ?? null;

/** A new draft quote: from a booking (its gear priced for its dates, as its invoice would be) or from scratch. */
export async function createQuote(
	ctx: Ctx,
	input: { bookingId: number } | { borrowerId: number; pickupAt?: Date | null; returnAt?: Date | null; validUntil?: string | null }
): Promise<{ ok: true; id: number; said: string[] } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const r = rulesAt(ctx);
		const cur = currencyOf(ctx.settings);
		let borrower: number;
		let pickup: string | null;
		let ret: string | null;
		let booking: number | null = null;
		if ('bookingId' in input) {
			const b = await ctx.db.get<{ borrower_id: number; pickup_at: string; return_at: string; status: string }>(
				`SELECT borrower_id, ${BOOKED_PICKUP}, return_at, status FROM bookings WHERE id = ?`, input.bookingId
			);
			if (!b) return { ok: false as const, message: 'That booking isn’t here.' };
			const had = await ctx.db.get<{ id: number }>(`SELECT id FROM ${Q} WHERE booking_id = ? AND status IN ('draft', 'sent') ORDER BY id DESC LIMIT 1`, input.bookingId);
			if (had) return { ok: true as const, id: had.id, said: [] };
			if (isNoEnd(b.return_at)) return { ok: false as const, message: NO_DAYS };
			borrower = b.borrower_id;
			pickup = b.pickup_at;
			ret = b.return_at;
			booking = input.bookingId;
		} else {
			if (!(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, input.borrowerId))) return { ok: false as const, message: 'Choose who it is for.' };
			borrower = input.borrowerId;
			pickup = input.pickupAt ? input.pickupAt.toISOString() : null;
			ret = input.returnAt ? input.returnAt.toISOString() : null;
		}
		const days = Math.max(0, Number(ctx.settings.quote_days ?? 30));
		const valid = ('validUntil' in input && input.validUntil) || toDay(new Date(ctx.now.getTime() + days * 86_400_000), ctx.zone);
		const id = (
			await ctx.db.run(
				`INSERT INTO ${Q} (booking_id, borrower_id, status, currency, tax_bp, tax_mp, token, note, valid_until, pickup_at, return_at, created_at, created_by) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				booking, borrower, cur, Math.round(toMp(r.taxPct) / 10), toMp(r.taxPct), randomBytes(24).toString('hex'), String(ctx.settings.quote_note ?? '').slice(0, 500), valid, pickup, ret, ctx.now.toISOString(), ctx.staffId
			)
		).lastInsertRowid;
		// Billed to the borrower's company when they are a contact at one (the CRM, if installed).
		await ctx.core.use('crm', 'billByDefault', { quoteId: Number(id), borrowerId: borrower });
		const said: string[] = [];
		if (booking !== null && pickup && ret) {
			// Priced as the booking's invoice prices it: the same days, the same words, the same rate.
			const d = chargedDays(new Date(pickup), new Date(ret), r, ctx.zone);
			// At the customer's price list, when they have one (lists.ts), as their invoice would be.
			const ls = await customerLines(ctx, booking, borrower), usual = usualOff(ls);
			await ctx.db.run(`UPDATE ${Q} SET about = ? WHERE id = ?`, JSON.stringify({ days: daysCharged(d, r), rates: ratesWords(ls[0]?.list_name ?? null, usual) }), id);
			for (const l of ls) {
				if (l.day_cents === null) said.push(`${l.name} has no day rate yet, so it is quoted at 0. Set it on the model’s page, or change the line.`);
				const m = /^([mk])(\d+)$/.exec(l.target);
				await addQuoteLine(ctx.db, id, {
					kind: 'rental', label: rentalLabel(l, dayWords(d, r), cur, `booked ${span(pickup, ret, ctx.zone)}`, l.list), name: l.name,
					detail: [l.holds ?? '', lineDetail(l, { never: 0, currency: cur, usual })].filter(Boolean).join('. '), qty: l.qty, days: d.days,
					rate: l.day_cents ?? 0, modelId: m?.[1] === 'm' ? Number(m[2]) : null, kitModelId: m?.[1] === 'k' ? Number(m[2]) : null,
					target: l.target, off: l.day_cents === null ? null : { bp: l.off_bp ?? 0, was: l.was_cents ?? l.day_cents }
				});
			}
		}
		// Other plugins' billable lines on the booking (Projects' services), one day at their own price each.
		if (booking !== null) for (const c of await ctx.core.extraCharges(booking)) await addQuoteLine(ctx.db, id, { kind: 'service', label: c.label, qty: c.qty, days: 1, rate: c.unitCents });
		await quoteTotal(ctx.db, id);
		await ctx.core.audit('quote_created', 'quote', id, { booking: booking ?? 0 });
		return { ok: true as const, id, said };
	});
}

/** Give a draft its number (Q-<year>-0001, in order) and send it. */
export async function sendQuote(ctx: Ctx & { terms?: Record<string, string> }, id: number): Promise<{ ok: true; number: string } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, id);
		if (!q) return { ok: false as const, message: 'That quote isn’t here.' };
		if (q.status !== 'draft') return { ok: false as const, message: 'It has been sent already.' };
		// Every version goes out together, under one number (Q-2026-0004-A, -B): the customer sees them side by side.
		const vs = await versionsOf(ctx.db, q);
		if (vs.some((v) => v.status !== 'draft')) return { ok: false as const, message: 'It has been sent already.' };
		for (const v of vs) if (!(await quoteLines(ctx.db, v.id)).length) return {
			ok: false as const,
			message: vs.length > 1 ? `Version ${v.version} has nothing on it yet. Add a line to it, or remove it.` : 'There is nothing on it yet. Add a line first.'
		};
		if (q.valid_until < today(ctx)) return { ok: false as const, message: 'Its “valid until” day has passed. Choose a later day under Details first.' };
		const lead = vs[0];
		const base = await claimNumber(ctx, 'quote', lead.id);
		let number = base;
		for (const v of vs) {
			const n = versionNumber(base, v.version ?? null, vs.length);
			if (n !== base) await register(ctx, 'quote', n, v.id);
			if (v.id === q.id) number = n;
			// One "good until" day for the whole quote: the one on the version sent.
			await ctx.db.run(`UPDATE ${Q} SET number = ?, status = 'sent', sent_at = ?, valid_until = ? WHERE id = ?`, n, ctx.now.toISOString(), q.valid_until, v.id);
			await ctx.core.use('terms', 'pin', { kind: 'quote', ref: v.id, at: ctx.now.toISOString() });
			// Its lines keep the groups they have now, so gear grouped another way later never changes it.
			await fixParts(ctx, QL, await quoteLines(ctx.db, v.id));
			await ctx.db.run(`UPDATE ${Q} SET about = ? WHERE id = ?`, JSON.stringify(readAbout(v.about) ?? {}), v.id);
			// What it prints now stays with it: who it is for, Pricing's address, the terms.
			const sent = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, v.id);
			if (sent) await ctx.db.run(`UPDATE ${Q} SET kept = ? WHERE id = ?`, await keepOf(ctx.core, await quoteSpecOf({ ...ctx, terms: ctx.terms ?? {} }, sent), ctx), v.id);
			await ctx.core.audit('quote_sent', 'quote', v.id, { total_cents: v.total_cents, ...(vs.length > 1 ? { versions: vs.length } : {}) });
		}
		return { ok: true as const, number: vs.length > 1 ? `${base} (${vs.length} versions)` : number };
	});
}

/** The borrower accepts, on their page. Checked when the button is pressed, inside one transaction: the day (an
 *  expired quote is refused in words and marked expired), and the state (a second press changes nothing and says it
 *  was accepted). A quote made from scratch with catalog gear and dates books that gear then. */
export async function acceptQuote(
	ctx: Pick<HookContext, 'db' | 'core' | 'now' | 'zone'>, token: string, versionId?: number | null
): Promise<{ ok: true; message: string; again?: true; bookingId: number | null }
	| { ok: false; message: string; expired?: true }> {
	if (!TOKEN.test(token)) return { ok: false, message: 'This quote link doesn’t work.' };
	return ctx.core.transaction(async () => {
		const opened = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE token = ?`, token);
		if (!opened || opened.status === 'draft') return { ok: false as const, message: 'This quote link doesn’t work.' };
		// Versions: the link opens the whole quote; the version chosen is the one accepted, the rest are not chosen.
		const vs = opened.group_id ? await versionsOf(ctx.db, opened) : [opened];
		const q = vs.length > 1 ? vs.find((v) => v.id === (versionId ?? opened.id)) : opened;
		if (vs.length > 1) {
			const why = chooseProblem(vs, q?.id ?? -1, today(ctx));
			if (why && !(q && q.status === 'accepted')) {
				if (/expired/.test(why)) for (const v of vs) await ctx.db.run(`UPDATE ${Q} SET status = 'expired' WHERE id = ? AND status = 'sent' AND valid_until < ?`, v.id, today(ctx));
				return { ok: false as const, ...(/expired/.test(why) ? { expired: true as const } : {}), message: why };
			}
		}
		if (!q) return { ok: false as const, message: 'This quote link doesn’t work.' };
		if (q.status === 'accepted') return {
			ok: true as const, again: true as const, bookingId: q.booking_id,
			message: `You accepted this quote${q.decided_at ? ` on ${fullDay(q.decided_at, ctx.zone)}` : ''}. Nothing more to do here.`
		};
		if (q.status === 'declined') return { ok: false as const, message: 'This quote was declined, so it can’t be accepted now. Ask for a new one.' };
		if (stateOf(q, ctx) === 'expired' || q.status === 'expired') {
			if (q.status !== 'expired') await ctx.db.run(`UPDATE ${Q} SET status = 'expired' WHERE id = ? AND status = 'sent'`, q.id);
			return {
				ok: false as const, expired: true as const,
				message: `This quote was good until ${fullDay(`${q.valid_until}T12:00:00Z`, 'UTC')} and has expired, so it can’t be accepted. Ask for a new one.`
			};
		}
		const won = await ctx.db.run(`UPDATE ${Q} SET status = 'accepted', decided_at = ? WHERE id = ? AND status = 'sent'`, ctx.now.toISOString(), q.id);
		if (!won.changes) return { ok: true as const, again: true as const, bookingId: q.booking_id, message: 'You accepted this quote. Nothing more to do here.' };
		// The other versions: not chosen (kept as declined, so nothing else can accept them).
		if (vs.length > 1)
			await ctx.db.run(`UPDATE ${Q} SET status = 'declined', version_state = 'not_chosen', decided_at = ? WHERE group_id = ? AND id <> ? AND status = 'sent'`, ctx.now.toISOString(), q.group_id, q.id);
		let bookingId = q.booking_id;
		let problem: string | null = null;
		if (bookingId === null) {
			const want = new Map<string, { modelId?: number; kitModelId?: number; qty: number }>();
			for (const l of await quoteLines(ctx.db, q.id)) {
				if (!l.model_id && !l.kit_model_id) continue;
				const k = l.model_id ? `m${l.model_id}` : `k${l.kit_model_id}`;
				const had = want.get(k) ?? (l.model_id ? { modelId: l.model_id, qty: 0 } : { kitModelId: l.kit_model_id!, qty: 0 });
				had.qty += Math.max(0, l.qty);
				want.set(k, had);
			}
			if (want.size && q.pickup_at && q.return_at) {
				const made = await ctx.core.createBooking({
					borrowerId: q.borrower_id, pickupAt: new Date(q.pickup_at), returnAt: new Date(q.return_at),
					note: `From quote ${q.number}`.slice(0, 200), lines: [...want.values()]
				});
				if (made.ok) bookingId = made.id;
				else problem = made.message.slice(0, 300);
			} else if (want.size) problem = 'It has no dates, so nothing was booked.';
			await ctx.db.run(`UPDATE ${Q} SET booking_id = ?, booking_problem = ? WHERE id = ?`, bookingId, problem, q.id);
		}
		await ctx.core.audit('quote_accepted', 'quote', q.id, { booking: bookingId ?? 0, ...(vs.length > 1 ? { versions: vs.length } : {}) });
		return {
			ok: true as const, bookingId,
			message: vs.length > 1 ? `You chose version ${q.version}. Thank you: we’ll be in touch about what comes next.` : 'Accepted. Thank you: we’ll be in touch about what comes next.'
		};
	});
}

export async function declineQuote(ctx: Pick<HookContext, 'db' | 'core' | 'now' | 'zone'>, token: string): Promise<{ ok: boolean; message: string }> {
	if (!TOKEN.test(token)) return { ok: false, message: 'This quote link doesn’t work.' };
	return ctx.core.transaction(async () => {
		const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE token = ?`, token);
		if (!q || q.status === 'draft') return { ok: false, message: 'This quote link doesn’t work.' };
		if (q.group_id && (await versionsOf(ctx.db, q)).some((v) => v.status === 'accepted')) return {
			ok: false, message: 'A version of this quote was chosen already. To change your mind, ask the people who sent it.'
		};
		if (q.status === 'declined') return { ok: true, message: 'You declined this quote.' };
		if (q.status === 'accepted') return { ok: false, message: 'This quote was accepted already. To change your mind, ask the people who sent it.' };
		if (stateOf(q, ctx) !== 'sent') return { ok: false, message: 'This quote has expired: there is nothing to decline.' };
		const vs = q.group_id ? await versionsOf(ctx.db, q) : [q];
		if (vs.some((v) => v.status === 'accepted')) return { ok: false, message: 'A version of this quote was chosen already. To change your mind, ask the people who sent it.' };
		for (const v of vs) await ctx.db.run(`UPDATE ${Q} SET status = 'declined', decided_at = ? WHERE id = ? AND status = 'sent'`, ctx.now.toISOString(), v.id);
		await ctx.core.audit('quote_declined', 'quote', q.id, vs.length > 1 ? { versions: vs.length } : {});
		return { ok: true, message: 'Declined. Thank you for letting us know.' };
	});
}

const targetOf = (l: Pick<QuoteLine, 'target' | 'model_id' | 'kit_model_id'>) => l.target ?? (l.model_id ? `m${l.model_id}` : l.kit_model_id ? `k${l.kit_model_id}` : null);
/** The invoice for an accepted quote: its lines, tax rate and deposit as they are on the quote, so the totals match. */
export async function invoiceFromQuote(ctx: Ctx, quoteId: number): Promise<{ ok: true; id: number } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, quoteId);
		if (!q) return { ok: false as const, message: 'That quote isn’t here.' };
		if (q.status !== 'accepted') return { ok: false as const, message: 'Only an accepted quote is invoiced.' };
		if (q.invoice_id) {
			const had = await ctx.db.get<{ id: number; status: string }>(`SELECT id, status FROM ${I} WHERE id = ?`, q.invoice_id);
			if (had && had.status !== 'void') return { ok: true as const, id: had.id };
		}
		if (q.booking_id) {
			const other = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE booking_id = ? AND status <> 'void' ORDER BY id DESC LIMIT 1`, q.booking_id);
			if (other) return { ok: false as const, message: `This quote’s booking has an invoice already (${other.number ?? `draft ${other.id}`}). Open that one, or void it first.` };
		}
		const id = (
			await ctx.db.run(
				`INSERT INTO ${I} (booking_id, borrower_id, status, currency, subtotal_cents, tax_cents, total_cents, paid_cents, token, note, created_at, created_by, followup, tax_bp, tax_mp, deposit_kind, deposit_value, quote_id) VALUES (?, ?, 'draft', ?, 0, 0, 0, 0, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
				q.booking_id, q.borrower_id, q.currency, randomBytes(24).toString('hex'), String(ctx.settings.invoice_note ?? '').slice(0, 500), ctx.now.toISOString(), ctx.staffId, q.tax_bp, rateMp(q.tax_mp, q.tax_bp), q.deposit_kind, q.deposit_value, q.id
			)
		).lastInsertRowid;
		// Billed as the quote was (the CRM: a company, or the person), never worked out again.
		await ctx.core.use('crm', 'billByDefault', { invoiceId: Number(id), fromQuote: q.id });
		// The booking's lines each one is for, so the codes that went out stand on it too.
		const booked = q.booking_id ? await customerLines(ctx, q.booking_id, q.borrower_id) : [];
		for (const l of await quoteLines(ctx.db, q.id)) {
			const at = booked.findIndex((x) => x.target === targetOf(l) && x.qty === l.qty && (!l.name || x.name === l.name));
			const from = at < 0 ? undefined : fromLines(booked.splice(at, 1)[0]);
			await addLine(ctx.db, id, {
				kind: l.kind, label: l.label, name: l.name, detail: l.detail, qty: l.qty, unit: l.unit_cents,
				days: l.kind === 'rental' || (l.kind === 'other' && byTheDay(l)) ? l.days : null, target: targetOf(l), from
			});
		}
		await ctx.db.run(`UPDATE ${I} SET about = ? WHERE id = ?`, JSON.stringify({ ...(q.pickup_at && q.return_at ? { from: q.pickup_at, to: q.return_at } : {}), ...(readAbout(q.about) ?? {}) }), id);
		await total(ctx.db, id, rulesAt(ctx));
		await ctx.db.run(`UPDATE ${Q} SET invoice_id = ? WHERE id = ?`, id, q.id);
		await ctx.core.audit('invoice_created', 'invoice', id, { booking: q.booking_id ?? 0, quote: q.id });
		return { ok: true as const, id };
	});
}

export const quotePdfName = (q: Pick<Quote, 'number' | 'id'>) => `${(q.number ?? `quote-${q.id}-draft`).replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;
async function quoteSpecOf(ctx: Pick<PageContext, 'db' | 'core' | 'settings' | 'zone' | 'terms' | 'now'>, q: Quote) {
	const billTo = (await ctx.core.billTo('quote', q.id, q.borrower_id)).party;
	return quoteSpec(ctx.db, q, await shownQuoteLines(ctx, q), { settings: ctx.settings, zone: ctx.zone, terms: ctx.terms, state: stateOf(q, ctx), acceptUrl: quoteLink(ctx.core, q.token), billTo });
}

/** A quote as a PDF; a sent one with what it kept when it was sent (who it is for, the address, the terms). */
export async function quotePdf(ctx: Pick<PageContext, 'db' | 'core' | 'settings' | 'zone' | 'terms' | 'now'>, q: Quote) {
	const fixed = q.status !== 'draft';
	return ctx.core.document(withKept(await quoteSpecOf(asKept(ctx, q.kept, fixed), q), q.kept, fixed));
}

async function emailQuote(ctx: PageContext, q: Quote): Promise<string> {
	const b = await ctx.db.get<{ name: string; email: string }>(`SELECT name, email FROM borrowers WHERE id = ?`, q.borrower_id);
	if (!b?.email) return 'They have no email address, so it wasn’t emailed: give them the link.';
	const url = quoteLink(ctx.core, q.token);
	const ls = await shownQuoteLines(ctx, q);
	const vs = q.group_id ? await versionsOf(ctx.db, q) : [q];
	if (vs.length > 1) {
		const base = (q.number ?? '').replace(/-[A-E]$/, '');
		const text = [
			`Hi ${b.name},`,
			`Here is quote ${base}, with ${vs.length} versions to choose from, good until ${fullDay(`${q.valid_until}T12:00:00Z`, 'UTC')}:`,
			vs.map((v) => `- Version ${v.version}: ${money(v.total_cents, v.currency)}`).join('\n'),
			url ? `Compare them side by side and choose one: ${url}` : '',
			q.note
		].filter(Boolean).join('\n\n');
		const r = await ctx.core.sendEmail({ to: b.email, subject: `Quote ${base}: ${vs.length} versions to choose from`, text, kind: 'quote', bookingId: q.booking_id });
		if (r.ok) await ctx.core.audit('quote_emailed', 'quote', q.id, { versions: vs.length });
		return r.ok ? `Emailed to ${b.email}.` : `Not emailed: ${r.error}`;
	}
	const text = [
		`Hi ${b.name},`,
		`Here is quote ${q.number} for ${money(q.total_cents, q.currency)}, good until ${fullDay(`${q.valid_until}T12:00:00Z`, 'UTC')}.`,
		linesText(ls, q.currency),
		q.deposit_cents ? `A deposit of ${money(q.deposit_cents, q.currency)} is asked for on acceptance.` : '',
		url ? `See it, and accept or decline it: ${url}` : '',
		q.note
	]
		.filter(Boolean)
		.join('\n\n');
	const pdf = await quotePdf(ctx, q);
	const r = await ctx.core.sendEmail({
		to: b.email, subject: `Quote ${q.number}: ${money(q.total_cents, q.currency)}`, text, kind: 'quote', bookingId: q.booking_id,
		attachments: pdf.ok ? [{ filename: quotePdfName(q), type: 'application/pdf', content: pdf.pdf }] : []
	});
	if (r.ok) await ctx.core.audit('quote_emailed', 'quote', q.id, {});
	return r.ok ? `Emailed to ${b.email}.` : `Not emailed: ${r.error}`;
}

/** Catalog gear a line can name: models and kit models, by name. */
async function catalogOptions(db: Db) {
	const ms = await db.all<{ id: number; name: string }>(`SELECT id, name FROM models ORDER BY lower(name) LIMIT 1000`);
	const ks = await db.all<{ id: number; name: string }>(`SELECT id, name FROM kit_models ORDER BY lower(name) LIMIT 500`);
	return [...ms.map((m) => ({ value: `m${m.id}`, label: m.name })), ...ks.map((k) => ({ value: `k${k.id}`, label: `${k.name} (kit)` }))];
}
async function gearOf(db: Db, v: string): Promise<{ kind: string; id: number; name: string; day_cents: number | null; category_id: number | null } | null> {
	const m = /^([mk])(\d{1,9})$/.exec(v);
	if (!m) return null;
	const table = m[1] === 'm' ? 'models' : 'kit_models';
	const g = await db.get<{ id: number; name: string; day_cents: number | null; category_id: number | null }>(
		`SELECT g.id, g.name, r.day_cents, ${m[1] === 'm' ? 'g.category_id' : 'NULL AS category_id'} FROM ${table} g LEFT JOIN p_pricing_rates r ON r.target = ? AND r.made = g.created_at WHERE g.id = ?`,
		`${m[1]}${m[2]}`, Number(m[2])
	);
	return g ? { kind: m[1], ...g } : null;
}

// ---------- staff pages ----------

export async function quotesPage(ctx: PageContext) {
	const want = ['draft', 'sent', 'accepted', 'declined', 'expired'].includes(ctx.url.searchParams.get('status') ?? '') ? ctx.url.searchParams.get('status')! : '';
	const all = await ctx.db.all<Quote & { borrower: string }>(`SELECT q.*, w.name AS borrower FROM ${Q} q JOIN borrowers w ON w.id = q.borrower_id ORDER BY q.id DESC LIMIT 300`);
	const rows = all.map((q) => ({ ...q, state: stateOf(q, ctx) })).filter((q) => !want || q.state === want);
	const blocks: Block[] = [];
	// How many of each is in the chips, not in tiles repeating them.
	const states = all.map((q) => stateOf(q, ctx));
	const nOf = (v: string) => (v ? states.filter((s) => s === v).length : all.length);
	blocks.push({ type: 'links', items: [{ label: 'Make a quote', href: '/p/pricing/quote?new=1', primary: true }] });
	blocks.push({
		type: 'links', style: 'choices', label: 'Show',
		items: [
			['', 'All'], ['draft', 'Drafts'], ['sent', 'Sent'], ['accepted', 'Accepted'], ['declined', 'Declined'], ['expired', 'Expired']
		].map(([v, l]) => ({ label: l, href: `/p/pricing/quotes${v ? `?status=${v}` : ''}`, current: v === want, count: nOf(v) }))
	});
	blocks.push({
		type: 'table',
		caption: 'Quotes',
		columns: ['Quote', cap(ctx.terms.borrower, 'Borrower'), 'Total', 'Status', 'Valid until'],
		empty: `No quotes yet. Make one from scratch, or from a ${lw(ctx.terms.booking, 'booking')}’s page.`,
		rows: rows.map((q) =>
			({ cells: [
				{ text: q.number ?? `Draft ${q.id}`, href: `/p/pricing/quote?id=${q.id}` }, q.borrower, money(q.total_cents, q.currency),
				QUOTE_STATUS[q.state] ?? q.state, fullDay(`${q.valid_until}T12:00:00Z`, 'UTC')
			] }))
	});
	blocks.push({ type: 'links', style: 'plain', items: [{ label: 'Invoices', href: '/p/pricing' }] });
	return { title: 'Quotes', intro: `A price offered before anything is booked: the ${lw(ctx.terms.borrower, 'borrower')} accepts or declines it from its link.`, blocks };
}

const DEPOSIT_OPTIONS = [
	{ value: 'none', label: 'No deposit' },
	{ value: 'amount', label: 'An amount' },
	{ value: 'percent', label: 'A percent of the total' }
];
/** The deposit fields, shared by the quote and invoice drafts. */
export function depositFields(kind: string, value: number, idField: FieldBlock): FieldBlock[] {
	return [
		idField,
		{ name: 'deposit_kind', label: 'Deposit', type: 'select', value: kind, options: DEPOSIT_OPTIONS },
		{ name: 'deposit_value', label: 'Amount or percent', type: 'text', max: 20, value: kind === 'none' ? '' : (value / 100).toFixed(2), hint: 'Like 50.00 for an amount, or 25 for 25% of the total.' }
	];
}
/** Read the deposit fields: the kind and its value (cents, or hundredths of a percent), or words saying what is wrong. */
export function readDeposit(f: FormData, currency: string): { ok: true; kind: string; value: number } | { ok: false; message: string } {
	const kind = str(f, 'deposit_kind', 10);
	if (!DEPOSIT_KINDS.includes(kind as never)) return { ok: false, message: 'Choose how the deposit is set.' };
	if (kind === 'none') return { ok: true, kind, value: 0 };
	const v = parseMoney(str(f, 'deposit_value', 20).replace(/%$/, ''));
	if (v === null || v <= 0) return { ok: false, message: kind === 'percent' ? 'Write a percent, like 25.' : 'Write an amount, like 50.00.' };
	if (kind === 'percent' && v > 10000) return { ok: false, message: 'A deposit can’t be more than 100% of the total.' };
	if (kind === 'amount' && roundToCurrency(v, currency) !== v) return { ok: false, message: fractionWords(currency) };
	return { ok: true, kind, value: v };
}

export async function quotePage(ctx: PageContext) {
	const bookingId = intOf(ctx.url.searchParams, 'booking');
	let id = intOf(ctx.url.searchParams, 'id');
	if (!id && bookingId) id = (await ctx.db.get<{ id: number }>(`SELECT id FROM ${Q} WHERE booking_id = ? ORDER BY id DESC LIMIT 1`, bookingId))?.id ?? null;
	if (!id) {
		if (bookingId)
			return {
				title: `Quote for ${lw(ctx.terms.booking, 'booking')} #${bookingId}`,
				blocks: [
					{
						type: 'text',
						text: `This ${lw(ctx.terms.booking, 'booking')} has no quote yet. Making one prices its gear for its dates, as its invoice would; you can change it before it is sent.`
					} as Block,
					{ type: 'form', action: 'create', submit: 'Make a quote', fields: [{ name: 'booking', label: 'Booking', type: 'hidden', value: bookingId }] } as Block,
					{ type: 'links', style: 'plain', items: [{ label: `Back to ${lw(ctx.terms.booking, 'booking')} #${bookingId}`, href: `/bookings/${bookingId}` }] } as Block
				]
			};
		const days = Math.max(0, Number(ctx.settings.quote_days ?? 30));
		return {
			title: 'Make a quote',
			blocks: [
				{ type: 'text', text: `Who it is for and, when it is for gear, the dates. Add its lines next. With dates and catalog gear on it, accepting it books that gear.` } as Block,
				{
					type: 'form',
					action: 'create',
					submit: 'Make the quote',
					fields: [
						await borrowerField(ctx.core, ctx.terms),
						{ name: 'pickup', label: 'Pickup', type: 'datetime', hint: 'Leave empty for a quote that isn’t for dates.' },
						{ name: 'return', label: 'Return', type: 'datetime' },
						{ name: 'valid_until', label: 'Valid until', type: 'date', required: true, value: toDay(new Date(ctx.now.getTime() + days * 86_400_000), ctx.zone) }
					]
				} as Block,
				{ type: 'links', style: 'plain', items: [{ label: 'All quotes', href: '/p/pricing/quotes' }] } as Block
			]
		};
	}
	const q = await ctx.db.get<Quote & { borrower: string; email: string }>(`SELECT q.*, w.name AS borrower, w.email FROM ${Q} q JOIN borrowers w ON w.id = q.borrower_id WHERE q.id = ?`, id);
	if (!q) return { title: 'Quote', blocks: [notice('error', 'That quote isn’t here')] };
	const ls = await shownQuoteLines(ctx, q);
	const m = (c: number) => money(c, q.currency);
	const state = stateOf(q, ctx);
	const draft = q.status === 'draft';
	const blocks: Block[] = [];
	const vs = await versionsOf(ctx.db, q);
	if (ctx.url.searchParams.get('added')) blocks.push(notice('ok', `Version ${q.version} added`, 'Change its lines below. Every version is sent together.'));
	if (state === 'expired') blocks.push(
		notice('warn', 'This quote has expired', `It was good until ${fullDay(`${q.valid_until}T12:00:00Z`, 'UTC')} and can’t be accepted now. Make a new one if it is still wanted.`)
	);
	if (state === 'declined') blocks.push(notice('info', 'Declined', q.decided_at ? `They declined it on ${fullDay(q.decided_at, ctx.zone)}.` : undefined));
	if (state === 'accepted') {
		blocks.push(
			notice('ok', 'Accepted', `${q.decided_at ? `They accepted it on ${fullDay(q.decided_at, ctx.zone)}. ` : ''}${q.booking_id ? `It is ${lw(ctx.terms.booking, 'booking')} #${q.booking_id}.` : ''}`)
		);
		if (q.booking_problem) blocks.push(notice('warn', 'Nothing was booked', `${q.booking_problem} Make the ${lw(ctx.terms.booking, 'booking')} yourself, then link it below.`));
	}
	const bill = await ctx.core.billTo('quote', q.id, q.borrower_id);
	// As an invoice's page: what it is in one line, the dates and prices, then the lines; who it is for stands under them.
	const intro = [QUOTE_STATUS[state]?.text ?? state, q.borrower, `Good until ${fullDay(`${q.valid_until}T12:00:00Z`, 'UTC')}`].join(' • ');
	const about = readAbout(q.about), said = aboutLine({ ...about, from: q.pickup_at ?? undefined, to: q.return_at ?? undefined }, ctx.zone);
	if (said) blocks.push({ type: 'text', text: said, wide: true });
	if (!draft) for (const v of vs) blocks.push(...(await answersFor(ctx, 'quote', v.id)));
	blocks.push(...(await import('./versions.ts')).versionBlocks(ctx, q, vs));
	const foot = [
		...(q.tax_cents ? [['Subtotal', m(q.subtotal_cents)], ['Tax', m(q.tax_cents)]] : []), ['Total', m(q.total_cents)],
		...(q.deposit_cents ? [['Deposit on acceptance', m(q.deposit_cents)]] : [])
	];
	blocks.push({
		type: 'table',
		caption: 'Lines',
		columns: LINE_COLUMNS,
		figures: LINE_FIGURES,
		empty: 'Nothing on it yet.',
		rows: linesRows(ls, q.currency, (l) => ({ actions: draft ? [{ label: 'Remove', action: 'removeLine', values: { id, line: l.id }, tone: 'danger' as const }] : [] })),
		foot: ls.length ? foot : undefined
	});
	const under = [
		...(bill.party ? [{ label: 'Quote for', value: bill.party.lines.join('\n') }] : []),
		...(q.deposit_cents ? [{ label: 'Deposit', value: `${m(q.deposit_cents)} (${depositRule(q.deposit_kind, q.deposit_value, m)})` }] : [])
	];
	if (under.length) blocks.push({ type: 'facts', items: under });
	if (bill.actions.length) blocks.push({ type: 'links', style: 'plain', items: bill.actions });
	if (draft) {
		const defDays = q.pickup_at && q.return_at ? chargedDays(new Date(q.pickup_at), new Date(q.return_at), rulesAt(ctx), ctx.zone).days : 1;
		blocks.push({
			type: 'fold',
			title: 'Add a line',
			id: 'add-line',
			open: !ls.length,
			blocks: [
				{
					type: 'form',
					action: 'addLine',
					submit: 'Add the line',
					fields: [
						{ name: 'id', label: 'Quote', type: 'hidden', value: id },
						{
							name: 'gear', label: 'Catalog gear', type: 'select', search: true, value: '', options: await catalogOptions(ctx.db),
							hint: 'Leave it on Choose… for a line of its own. Gear from the catalog is booked when a quote with dates is accepted. Its day rate is used when Rate is left empty.'
						},
						{ name: 'label', label: 'Description', type: 'text', max: 200, hint: 'Shown on the quote. Left empty, the gear’s name is used.' },
						{ name: 'qty', label: 'How many', type: 'number', value: 1, min: 1, max: 999, required: true },
						{ name: 'days', label: 'Days', type: 'number', value: defDays, min: 1, max: 3650, required: true },
						{
							name: 'charged', label: 'Charged', type: 'select', required: true, value: 'day',
							options: [{ value: 'day', label: 'By the day (gear hired in)' }, { value: 'once', label: 'Once (a delivery, a fee)' }],
							hint: 'For a line of its own. Catalog gear is always charged by the day.'
						},
						{ name: 'rate', label: 'Price', type: 'text', max: 20, optionalText: false, hint: 'Of one: a day, or the whole of it when it is charged once. Like 25.00.' },
						...(ctx.staffRole === 'admin' ? [{ name: 'discount', label: 'Take it off (a discount)', type: 'checkbox' as const }] : [])
					]
				}
			]
		});
		blocks.push({
			type: 'fold', title: 'Deposit', id: 'deposit', note: q.deposit_cents ? m(q.deposit_cents) : 'None',
			blocks: [{ type: 'form', action: 'deposit', submit: 'Save the deposit', fields: depositFields(q.deposit_kind, q.deposit_value, { name: 'id', label: 'Quote', type: 'hidden', value: id }) }]
		});
		blocks.push({
			type: 'fold',
			title: 'Details',
			id: 'details',
			blocks: [
				{
					type: 'form',
					action: 'details',
					submit: 'Save the details',
					fields: [
						{ name: 'id', label: 'Quote', type: 'hidden', value: id },
						{ name: 'valid_until', label: 'Valid until', type: 'date', required: true, value: q.valid_until },
						...(q.booking_id
							? []
							: [
								{ name: 'pickup', label: 'Pickup', type: 'datetime' as const, value: q.pickup_at ? toWall(new Date(q.pickup_at), ctx.zone) : '' },
								{ name: 'return', label: 'Return', type: 'datetime' as const, value: q.return_at ? toWall(new Date(q.return_at), ctx.zone) : '' }
							]),
						{ name: 'note', label: 'Note on the quote', type: 'textarea', max: 500, value: q.note }
					]
				}
			]
		});
		// Seen before it goes out: once sent, neither its words nor its lines can be changed.
		const cannot = await printNote(ctx.core, [q.borrower, ...(bill.party?.lines ?? []), q.note, ...ls.map((l) => l.label)]);
		if (cannot) blocks.push(cannot);
		if (ls.length) blocks.push({ type: 'links', items: [{ label: 'See it as a PDF', href: `/p/pricing/files/quote.pdf?id=${q.id}&view=1`, print: true }] });
		const mailing = !!q.email && (await ctx.core.emailReady());
		if (q.email && !mailing) blocks.push({ type: 'text', muted: true, text: 'Email is off, so sending won’t email it. Copy its link after sending and pass that on.' });
		blocks.push({
			type: 'form', action: 'send', submit: mailing ? 'Send and email it' : 'Send it',
			fields: [{ name: 'id', label: 'Quote', type: 'hidden', value: id }, { name: 'email', label: 'Email', type: 'hidden', value: mailing ? 'yes' : 'no' }]
		});
		blocks.push({ type: 'text', muted: true, text: 'Sending gives it a number and opens its link for accepting or declining. It can’t be changed after that: make a new one instead.' });
	} else {
		const url = quoteLink(ctx.core, q.token) || `${ctx.url.origin}/pub/pricing/quote/${q.token}`;
		const cannot = await printNote(ctx.core, [q.borrower, q.note, ...ls.map((l) => l.label)]);
		if (cannot) blocks.push(cannot);
		blocks.push({
			type: 'links',
			items: [
				{ label: 'Download the quote (PDF)', href: `/p/pricing/files/quote.pdf?id=${q.id}` },
				{ label: `Open the ${lw(ctx.terms.borrower, 'borrower')}’s copy`, href: `/pub/pricing/quote/${q.token}` }
			]
		});
		if (state === 'sent') {
			blocks.push({ type: 'copy', label: `Link to the ${lw(ctx.terms.borrower, 'borrower')}’s copy`, value: url, hint: 'Anyone with the link can see this quote and accept or decline it.' } as Block);
			blocks.push({
				type: 'fold', id: 'said', title: 'They answered another way', note: 'By phone or at the counter', blocks: [
					{
						type: 'text',
						text: `${vs.length > 1 ? `Version ${q.version} is the one accepted; the others are not chosen. ` : ''}It is the same as when they press it themselves: with dates and catalog gear, accepting it books that gear.`
					},
					{ type: 'form', action: 'saidYes', submit: vs.length > 1 ? `They chose version ${q.version}` : 'They said yes', fields: [{ name: 'id', label: 'Quote', type: 'hidden', value: id }] },
					{ type: 'form', action: 'saidNo', submit: 'They said no', tone: 'quiet', fields: [{ name: 'id', label: 'Quote', type: 'hidden', value: id }] }
				]
			});
			if (q.email && (await ctx.core.emailReady())) blocks.push({
				type: 'form', action: 'email', submit: 'Email it again', tone: 'quiet', inline: true,
				fields: [{ name: 'id', label: 'Quote', type: 'hidden', value: id }]
			});
		}
		if (state === 'accepted') {
			if (q.invoice_id) {
				const inv = await ctx.db.get<{ id: number; number: string | null; status: string }>(`SELECT id, number, status FROM ${I} WHERE id = ?`, q.invoice_id);
				if (inv && inv.status !== 'void') blocks.push({
					type: 'links',
					items: [{ label: inv.number ? `Open invoice ${inv.number}` : `Open its draft invoice ${inv.id}`, href: `/p/pricing/invoice?id=${inv.id}` }]
				});
				else blocks.push({ type: 'form', action: 'invoice', submit: 'Make the invoice again', fields: [{ name: 'id', label: 'Quote', type: 'hidden', value: id }] });
			} else blocks.push({ type: 'form', action: 'invoice', submit: 'Make the invoice', fields: [{ name: 'id', label: 'Quote', type: 'hidden', value: id }] });
			// A contract for what was accepted: the customer signs it on its link, staff countersign.
			const contract = await ctx.db.get<{ id: number; number: string }>(`SELECT id, number FROM p_pricing_contracts WHERE quote_id = ? AND status = 'issued' ORDER BY id DESC LIMIT 1`, q.id);
			blocks.push({
				type: 'links',
				items: [contract ? { label: `Open contract ${contract.number}`, href: `/p/pricing/contract?id=${contract.id}` } : { label: 'Make a contract', href: `/p/pricing/contract?quote=${q.id}` }]
			});
			if (q.booking_id) blocks.push({ type: 'links', style: 'plain', items: [{ label: `Open ${lw(ctx.terms.booking, 'booking')} #${q.booking_id}`, href: `/bookings/${q.booking_id}` }] });
			else {
				const theirs = await ctx.db.all<{ id: number; pickup_at: string; return_at: string }>(
					`SELECT id, pickup_at, return_at FROM bookings WHERE borrower_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 50`,
					q.borrower_id
				);
				blocks.push({
					type: 'fold',
					title: `Link a ${lw(ctx.terms.booking, 'booking')}`,
					id: 'link',
					note: 'One made by hand',
					blocks: theirs.length
						? [{
							type: 'form', action: 'linkBooking', submit: `Link it`,
							fields: [
								{ name: 'id', label: 'Quote', type: 'hidden', value: id },
								{
									name: 'booking', label: cap(ctx.terms.booking, 'Booking'), type: 'select', required: true,
									options: theirs.map((b) => ({ value: b.id, label: `#${b.id}: ${span(b.pickup_at, b.return_at, ctx.zone)}` }))
								}
							]
						}]
						: [{ type: 'text', text: `${q.borrower} has no ${lw(ctx.terms.bookings, 'bookings')} yet.` }]
				});
			}
		}
	}
	blocks.push({
		type: 'links', style: 'plain',
		items: [...(q.booking_id ? [{ label: `Back to ${lw(ctx.terms.booking, 'booking')} #${q.booking_id}`, href: `/bookings/${q.booking_id}` }] : []), { label: 'All quotes', href: '/p/pricing/quotes' }]
	});
	return { title: q.number ? `Quote ${q.number}` : `Draft quote ${q.id}${vs.length > 1 ? `, version ${q.version}` : ''}`, intro, up: { label: 'Quotes', href: '/p/pricing/quotes' }, blocks };
}

const draftOf = async (ctx: PageContext & { form: FormData }) => {
	const id = intOf(ctx.form, 'id');
	const q = id ? await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, id) : undefined;
	return q && q.status === 'draft' ? q : null;
};

export const quoteActions = noting<PageContext & { form: FormData }>('quote', ['addLine', 'removeLine', 'deposit', 'details'], {
	/** They said yes by phone: the same as their own press, by the same rules. */
	async saidYes(ctx) {
		const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, intOf(ctx.form, 'id') ?? 0);
		if (!q || q.status !== 'sent') return { ok: false, message: 'Only a quote that was sent and isn’t answered can be accepted.' };
		const r = await acceptQuote(ctx, q.token, q.id);
		if (!r.ok) return { ok: false, message: r.expired ? 'It has expired. Make a new one.' : r.message };
		const now = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, q.id);
		return {
			ok: true,
			message: `Quote ${q.number} is accepted.${now?.booking_problem ? ` Nothing was booked: ${now.booking_problem}` : now?.booking_id ? ` It is ${lw(ctx.terms.booking, 'booking')} #${now.booking_id}.` : ''}`
		};
	},
	async saidNo(ctx) {
		const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, intOf(ctx.form, 'id') ?? 0);
		if (!q || q.status !== 'sent') return { ok: false, message: 'Only a quote that was sent and isn’t answered can be declined.' };
		const r = await declineQuote(ctx, q.token);
		return r.ok ? { ok: true, message: `Quote ${q.number} is declined.` } : r;
	},
	answered: (ctx) => answered(ctx, 'quote'),
	async addVersion(ctx) {
		return (await import('./versions.ts')).versionActions.addVersion(ctx);
	},
	async removeVersion(ctx) {
		return (await import('./versions.ts')).versionActions.removeVersion(ctx);
	},
	async create(ctx) {
		const booking = intOf(ctx.form, 'booking');
		if (booking) {
			const r = await createQuote(ctx, { bookingId: booking });
			return r.ok ? { redirect: `/p/pricing/quote?id=${r.id}` } : r;
		}
		const borrower = intOf(ctx.form, 'borrower');
		const values = { borrower: str(ctx.form, 'borrower', 12), pickup: str(ctx.form, 'pickup', 20), return: str(ctx.form, 'return', 20), valid_until: str(ctx.form, 'valid_until', 12) };
		if (!borrower) return { ok: false, message: `Choose who it is for.`, errors: { borrower: 'Choose who it is for.' }, values };
		const dates = readDates(ctx);
		if (!dates.ok) return { ok: false, message: dates.message, errors: { [dates.field]: dates.message }, values };
		const valid = readValid(ctx);
		if (!valid.ok) return { ok: false, message: valid.message, errors: { valid_until: valid.message }, values };
		const r = await createQuote(ctx, { borrowerId: borrower, pickupAt: dates.pickup, returnAt: dates.ret, validUntil: valid.day });
		return r.ok ? { redirect: `/p/pricing/quote?id=${r.id}` } : { ...r, values };
	},
	async addLine(ctx) {
		const q = await draftOf(ctx);
		if (!q) return { ok: false, message: 'Lines are added to a draft quote only.' };
		const values = {
			gear: str(ctx.form, 'gear', 12), label: str(ctx.form, 'label', 200), qty: str(ctx.form, 'qty', 6), days: str(ctx.form, 'days', 6),
			charged: str(ctx.form, 'charged', 6), rate: str(ctx.form, 'rate', 20)
		};
		if ((await quoteLines(ctx.db, q.id)).length >= QUOTE_MAX_LINES) return { ok: false, message: `A quote holds at most ${QUOTE_MAX_LINES} lines.` };
		const gear = values.gear ? await gearOf(ctx.db, values.gear) : null;
		if (values.gear && !gear) return { ok: false, message: 'That gear isn’t in the catalog any more.', errors: { gear: 'Choose it again.' }, values };
		const qty = Number(values.qty);
		if (!Number.isInteger(qty) || qty < 1 || qty > 999) return { ok: false, message: 'How many: a whole number from 1 to 999.', errors: { qty: 'A whole number from 1 to 999.' }, values };
		// Not said (a program that posts the form as it was): one day is a fee, more is by the day.
		const once = !gear && values.charged === 'once', days = once ? 1 : Number(values.days);
		if (!Number.isInteger(days) || days < 1 || days > 3650) return { ok: false, message: 'Days: a whole number from 1.', errors: { days: 'A whole number from 1, like 3.' }, values };
		// Catalog gear with no rate typed is quoted at the customer's price list, when they have one, and says so.
		const theirs = gear ? ((await priceListFor(ctx, q.borrower_id))?.list ?? null) : null;
		const list = !values.rate && gear ? priced(gear.day_cents, theirs, gear.category_id, q.currency) : { dayCents: null, words: '' };
		const rate = values.rate ? parseMoney(values.rate) : list.words ? list.dayCents : (gear?.day_cents ?? null);
		if (values.rate && rate === null) return { ok: false, message: 'Write the rate, like 25.00.', errors: { rate: 'Write the rate, like 25.00.' }, values };
		if (rate === null) return { ok: false, message: gear ? `${gear.name} has no day rate yet: type the rate.` : 'Type the rate, like 25.00.', errors: { rate: 'Type the rate, like 25.00.' }, values };
		if (roundToCurrency(rate, q.currency) !== rate) return { ok: false, message: fractionWords(q.currency), errors: { rate: fractionWords(q.currency) }, values };
		const label = `${values.label || gear?.name || ''}${list.words && (values.label || gear?.name) ? ` (${list.words})` : ''}`;
		if (!label) return { ok: false, message: 'Say what the line is for, or choose the gear.', errors: { label: 'Say what it is for.' }, values };
		const discount = ctx.form.get('discount') === 'yes';
		if (discount && ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can add a discount.' };
		if (discount) {
			const most = Math.max(0, q.subtotal_cents);
			if (lineAmount(qty, rentalUnit(rate, days)) > most) return {
				ok: false, message: `That discount is more than the quote. The most it can take off is ${money(most, q.currency)}.`,
				errors: { rate: 'Too large a discount.' }, values
			};
		}
		await ctx.core.transaction(async () => {
			await addQuoteLine(ctx.db, q.id, {
				kind: discount ? 'discount' : gear ? 'rental' : 'other', label, name: values.label || gear?.name,
				...(gear || discount || !values.charged ? {} : { byDay: !once }),
				off: gear && !values.rate && !discount ? { bp: list.words && theirs ? offFor(theirs, gear.category_id) : 0, was: gear.day_cents ?? 0 } : null,
				qty, days, rate: discount ? -rate! : rate!, modelId: gear?.kind === 'm' ? gear.id : null,
				kitModelId: gear?.kind === 'k' ? gear.id : null
			});
			const last = await ctx.db.get<{ id: number }>(`SELECT max(id) AS id FROM ${QL} WHERE quote_id = ?`, q.id);
			await sayOff(ctx.db, q.id, theirs?.name ?? (await listNameFor(ctx, q.borrower_id)), Number(last?.id));
			await quoteTotal(ctx.db, q.id);
		});
		return { ok: true, message: 'Line added.' };
	},
	async removeLine(ctx) {
		const q = await draftOf(ctx);
		if (!q) return { ok: false, message: 'Lines are removed from a draft quote only.' };
		const line = intOf(ctx.form, 'line');
		return ctx.core.transaction(async () => {
			// Taking a line off can't leave a discount bigger than the rest.
			const over = discountOver((await quoteLines(ctx.db, q.id)).filter((l) => l.id !== line).map((l) => l.amount_cents));
			if (over) return { ok: false, message: discountWords(over, (c) => money(c, q.currency), 'quote') };
			const r = await ctx.db.run(`DELETE FROM ${QL} WHERE id = ? AND quote_id = ?`, line, q.id);
			if (!r.changes) return { ok: false, message: 'That line isn’t on this quote.' };
			await sayOff(ctx.db, q.id, await listNameFor(ctx, q.borrower_id));
			await quoteTotal(ctx.db, q.id);
			return { ok: true, message: 'Removed.' };
		});
	},
	async deposit(ctx) {
		const q = await draftOf(ctx);
		if (!q) return { ok: false, message: 'The deposit is set on a draft quote only.' };
		const d = readDeposit(ctx.form, q.currency);
		if (!d.ok) return {
			ok: false, message: d.message, errors: { deposit_value: d.message },
			values: { deposit_kind: str(ctx.form, 'deposit_kind', 10), deposit_value: str(ctx.form, 'deposit_value', 20) }
		};
		await ctx.db.run(`UPDATE ${Q} SET deposit_kind = ?, deposit_value = ? WHERE id = ?`, d.kind, d.value, q.id);
		await quoteTotal(ctx.db, q.id);
		return { ok: true, message: d.kind === 'none' ? 'No deposit.' : 'Deposit saved.' };
	},
	async details(ctx) {
		const q = await draftOf(ctx);
		if (!q) return { ok: false, message: 'Details change on a draft quote only.' };
		const valid = readValid(ctx);
		if (!valid.ok) return { ok: false, message: valid.message, errors: { valid_until: valid.message } };
		let pickup = q.pickup_at, ret = q.return_at;
		if (!q.booking_id) {
			const dates = readDates(ctx);
			if (!dates.ok) return { ok: false, message: dates.message, errors: { [dates.field]: dates.message } };
			pickup = dates.pickup?.toISOString() ?? null;
			ret = dates.ret?.toISOString() ?? null;
		}
		await ctx.db.run(`UPDATE ${Q} SET valid_until = ?, pickup_at = ?, return_at = ?, note = ? WHERE id = ?`, valid.day, pickup, ret, str(ctx.form, 'note', 500), q.id);
		return { ok: true, message: 'Saved.' };
	},
	async send(ctx) {
		const id = intOf(ctx.form, 'id') ?? 0;
		const r = await sendQuote(ctx, id);
		if (!r.ok) return r;
		if (ctx.form.get('email') !== 'yes') return { ok: true, message: `Sent as ${r.number}. Copy its link below and pass it on.` };
		const q = (await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, id))!;
		const said = await emailQuote(ctx, q);
		return said.startsWith('Emailed')
			? { ok: true, message: `Sent as ${r.number}. ${said}` }
			: { ok: false, message: `Sent as ${r.number}, but ${said.charAt(0).toLowerCase()}${said.slice(1)} Copy its link below and pass it on.` };
	},
	async email(ctx) {
		const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, intOf(ctx.form, 'id'));
		if (!q || stateOf(q, ctx) !== 'sent') return { ok: false, message: 'Only a sent quote that hasn’t expired can be emailed.' };
		const said = await emailQuote(ctx, q);
		return emailAnswer(said);
	},
	async invoice(ctx) {
		const r = await invoiceFromQuote(ctx, intOf(ctx.form, 'id') ?? 0);
		return r.ok ? { redirect: `/p/pricing/invoice?id=${r.id}` } : r;
	},
	async linkBooking(ctx) {
		const id = intOf(ctx.form, 'id');
		const booking = intOf(ctx.form, 'booking');
		const q = id ? await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, id) : undefined;
		if (!q || q.status !== 'accepted' || q.booking_id) return { ok: false, message: `Only an accepted quote with no ${lw(ctx.terms.booking, 'booking')} can be linked.` };
		const b = booking ? await ctx.db.get<{ borrower_id: number }>(`SELECT borrower_id FROM bookings WHERE id = ?`, booking) : undefined;
		if (!b || b.borrower_id !== q.borrower_id) return { ok: false, message: `Choose one of the ${lw(ctx.terms.borrower, 'borrower')}’s own ${lw(ctx.terms.bookings, 'bookings')}.` };
		await ctx.db.run(`UPDATE ${Q} SET booking_id = ?, booking_problem = NULL WHERE id = ? AND booking_id IS NULL`, booking, q.id);
		await ctx.core.audit('quote_linked', 'quote', q.id, { booking: booking! });
		return { ok: true, message: `Linked to ${lw(ctx.terms.booking, 'booking')} #${booking}.` };
	}
});

function readDates(ctx: PageContext & { form: FormData }): { ok: true; pickup: Date | null; ret: Date | null } | { ok: false; message: string; field: string } {
	const p = str(ctx.form, 'pickup', 20), r = str(ctx.form, 'return', 20);
	if (!p && !r) return { ok: true, pickup: null, ret: null };
	const pickup = parseWall(p, ctx.zone), ret = parseWall(r, ctx.zone);
	if (!pickup) return { ok: false, message: 'Pickup: choose a day and time, or leave both empty.', field: 'pickup' };
	if (!ret) return { ok: false, message: 'Return: choose a day and time, or leave both empty.', field: 'return' };
	if (ret <= pickup) return { ok: false, message: 'The return must be after the pickup.', field: 'return' };
	return { ok: true, pickup, ret };
}
function readValid(ctx: PageContext & { form: FormData }): { ok: true; day: string } | { ok: false; message: string } {
	const v = str(ctx.form, 'valid_until', 12);
	if (!parseDay(v, ctx.zone)) return { ok: false, message: 'Valid until: choose a day.' };
	if (v < today(ctx)) return { ok: false, message: 'Valid until: choose today or a later day.' };
	return { ok: true, day: v };
}

// ---------- the borrower's page ----------

export async function publicQuote(ctx: PublicContext) {
	const q = TOKEN.test(ctx.rest)
		? await ctx.db.get<Quote & { borrower: string }>(`SELECT q.*, w.name AS borrower FROM ${Q} q JOIN borrowers w ON w.id = q.borrower_id WHERE q.token = ? AND q.status <> 'draft'`, ctx.rest)
		: undefined;
	if (!q) return { missing: 'This quote link doesn’t work. Check the link in the email, or ask the people who sent it.' };
	await sawPaper(ctx, 'quote', q.id);
	if (q.group_id) {
		const vs = await versionsOf(ctx.db, q);
		if (vs.length > 1) return (await import('./versions.ts')).publicVersions(ctx, q, vs);
	}
	const m = (c: number) => money(c, q.currency);
	const state = stateOf(q, ctx);
	const ls = await quoteLines(ctx.db, q.id);
	const contact = String(ctx.settings.contact ?? '').trim();
	const validWords = fullDay(`${q.valid_until}T12:00:00Z`, 'UTC');
	const blocks: Block[] = [];
	if (state === 'accepted') {
		blocks.push(notice('ok', 'Accepted', `You accepted this quote${q.decided_at ? ` on ${fullDay(q.decided_at, ctx.zone)}` : ''}. Thank you.`));
		const inv = q.invoice_id ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ? AND status IN ('open', 'paid')`, q.invoice_id) : undefined;
		if (inv) blocks.push({
			type: 'links',
			items: [{ label: inv.status === 'open' ? `Open the invoice to pay${inv.deposit_cents && !inv.paid_cents ? ' the deposit' : ''}` : 'Open the invoice', href: `/pub/pricing/invoice/${inv.token}` }]
		});
	}
	if (state === 'declined') blocks.push(notice('info', 'Declined', 'You declined this quote. Ask for a new one if you change your mind.'));
	if (state === 'expired') blocks.push(notice('warn', 'This quote has expired', `It was good until ${validWords}. ${contact ? `Ask ${contact} for a new one.` : 'Ask for a new one.'}`));
	if (state === 'sent') {
		blocks.push({
			type: 'facts',
			items: [{ label: 'Total', value: m(q.total_cents) }, ...(q.deposit_cents ? [{ label: 'Deposit on acceptance', value: m(q.deposit_cents) }] : []), { label: 'Good until', value: validWords }]
		});
		blocks.push({ type: 'form', action: 'accept', submit: 'Accept this quote', id: 'accept', fields: [] });
		blocks.push({ type: 'form', action: 'decline', submit: 'Decline it', tone: 'quiet', id: 'decline', fields: [] });
		blocks.push(...(await askBlocks(ctx, 'quote', q.id)));
	}
	const doc: Block[] = [];
	const about = readAbout(q.about);
	// As it was sent: its dates and words don't follow a setting changed since.
	const then = asKept(ctx, q.kept), sent = keptParties(q.kept);
	const foot = [
		...(q.tax_cents ? [['Subtotal', m(q.subtotal_cents)], ['Tax', m(q.tax_cents)]] : []), ['Total', m(q.total_cents)],
		...(q.deposit_cents ? [['Deposit on acceptance', m(q.deposit_cents)]] : [])
	];
	doc.push(
		about
			? { type: 'table', caption: 'What is quoted', columns: LINE_COLUMNS, figures: LINE_FIGURES, rows: linesRows(ls, q.currency), foot }
			: { type: 'table', caption: 'What is quoted', columns: ['What', 'Amount'], figures: [1], rows: ls.map((l) => ({ cells: [l.label, m(l.amount_cents)] })), foot }
	);
	if (ls.some((l) => l.kind === 'rental')) doc.push({ type: 'text', muted: true, text: `Each started 24 hours of the ${lw(then.terms.booking, 'booking')} counts as a day.` });
	doc.push({
		type: 'facts',
		items: [
			{ label: 'From', value: sent.from ?? [ctx.program, String(ctx.settings.from_details ?? '').trim()].filter(Boolean).join('\n') },
			{ label: 'To', value: sent.to ?? (await ctx.core.billTo('quote', q.id, q.borrower_id)).party?.lines.join('\n') ?? q.borrower },
			{ label: 'Date', value: fullDay(q.sent_at ?? q.created_at, then.zone) },
			q.pickup_at && q.return_at
				? { label: 'Dates', value: about ? aboutLines({ ...about, from: q.pickup_at, to: q.return_at }, then.zone, true).join('\n') : span(q.pickup_at, q.return_at, then.zone) }
				: { label: 'Good until', value: validWords },
			...(about?.rates && !(q.pickup_at && q.return_at) ? [{ label: 'Prices', value: about.rates }] : [])
		]
	});
	if (q.note) doc.push({ type: 'text', text: q.note });
	blocks.push({ type: 'section', paper: true, title: `Quote ${q.number}: details`, id: 'doc', blocks: doc });
	const cannot = await printNote(ctx.core, [q.borrower, q.note, ...ls.map((l) => l.label)]);
	if (cannot) blocks.push(cannot);
	blocks.push({ type: 'links', items: [{ label: 'Download the quote (PDF)', href: `/pub/pricing/files/quote/${q.token}` }] });
	blocks.push({ type: 'text', text: `Questions? ${contact ? `Ask ${contact}.` : `Ask the ${ctx.program} staff who sent it.`}` });
	return { title: `Quote ${q.number}`, blocks, staffBack: { label: 'the quote', href: `/p/pricing/quote?id=${q.id}` } };
}

export const publicQuoteActions = {
	async askChange(ctx: PublicContext & { form: FormData }) {
		const q = TOKEN.test(ctx.rest)
			? await ctx.db.get<Quote & { who: string }>(`SELECT q.*, w.name AS who FROM ${Q} q JOIN borrowers w ON w.id = q.borrower_id WHERE q.token = ?`, ctx.rest)
			: undefined;
		return q && stateOf(q, ctx) === 'sent' ? askChange(ctx, 'quote', q) : { ok: false, message: 'This quote can’t be changed now. Ask for a new one.' };
	},
	async accept(ctx: PublicContext & { form: FormData }) {
		const r = await acceptQuote(ctx, ctx.rest);
		return { ok: r.ok, message: r.message };
	},
	async decline(ctx: PublicContext & { form: FormData }) {
		return declineQuote(ctx, ctx.rest);
	},
	/** A quote with versions: choose one (accepts it only; the others are not chosen). */
	async choose(ctx: PublicContext & { form: FormData }) {
		return (await import('./versions.ts')).chooseAction(ctx);
	}
};

export async function quotePublicFile(ctx: PublicContext) {
	const q = TOKEN.test(ctx.rest) ? await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE token = ? AND status <> 'draft'`, ctx.rest) : undefined;
	if (!q) return { missing: 'This quote link doesn’t work. Check the link in the email, or ask the people who sent it.' };
	const pdf = await quotePdf(ctx, q);
	if (!pdf.ok) return { missing: pdf.message };
	return { filename: quotePdfName(q), type: 'application/pdf', body: pdf.pdf };
}

