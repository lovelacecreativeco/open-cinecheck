// An invoice’s page with what can be done on it, and the same invoice behind the customer’s link.
import { invoiceDiscountOver } from './invoices.ts';
import { fractionWords } from './words.ts';
import { randomBytes } from 'node:crypto';
import type { Block, PageContext, PublicContext, PluginPage, PublicPage } from '../../lib/plugin-api.ts';
import { str, intOf, notice, lw, span, emailAnswer, numbered } from '../kit.ts';
import { roundToCurrency } from '../pay-kit.ts';
import { asKept, keptParties } from './document.ts';
import { docInvoiceActions, lockedWords, receiptFor } from './documents.ts';
import { noting, sawPaper } from './answers.ts';
import { BOOKED_PICKUP, money, parseMoney } from './price.ts';
import {
	depositDue, discountOver, discountWords, lineAmount, overpaidCents, toRefundCents, overpayWords, owedCents, refundWord
} from './totals.ts';
import { invoiceFromQuote, readDeposit } from './quotes.ts';
import { countInDrawer, methodLabels, methodsOf } from './cash.ts';
import { creditAction, creditsOf } from './credits.ts';
import { aboutLines, outSince, linesRows, LINE_COLUMNS, LINE_FIGURES, readAbout } from './line-parts.ts';
import { waiverSetting } from './waiver.ts';
import {
	R, I, L, P, type Invoice, rulesAt, dueText, lines, total, addLine, priceBooking, acceptedQuoteOf, createInvoice, issueInvoice, link,
	emailInvoice, invoiceRef, recordPayment, removePayment
} from './invoices.ts';
import { KINDS, STATUS, fullDay, printNote } from './words.ts';
import { noValue, invoiceTexts, invoicePage } from './pages.ts';



const idOf = (f: FormData) => intOf(f, 'id');

export const onePage: PluginPage = {
	record: { kind: 'invoice', name: 'An invoice', named: numbered('p_pricing_invoices', 'Invoice') },
	load: invoicePage,
	adminActions: ['void', 'credit', 'unpay'],
	actions: noting<PageContext & { form: FormData }>('invoice', ['addLine', 'keep', 'removeLine', 'recalc', 'deposit'], {
		async create(ctx) {
			const b = intOf(ctx.form, 'booking');
			if (!b) return { ok: false, message: 'No booking chosen.' };
			const r = await createInvoice(ctx, b);
			if (!r.ok) return r;
			return { redirect: `/p/pricing/invoice?id=${r.id}` };
		},
		// A rules-priced draft replaced by the invoice of the booking's accepted quote.
		async fromquote(ctx) {
			const id = idOf(ctx.form);
			const inv = id ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id) : undefined;
			if (!inv || inv.status !== 'draft' || !inv.booking_id || inv.quote_id) return { ok: false, message: 'Only a draft made from the booking is replaced by its quote.' };
			const q = await acceptedQuoteOf(ctx.db, inv.booking_id);
			if (!q) return { ok: false, message: 'This booking has no accepted quote now.' };
			const r = await ctx.core.transaction(async () => {
				await ctx.db.run(`UPDATE ${I} SET status = 'void' WHERE id = ? AND status = 'draft'`, inv.id);
				const made = await invoiceFromQuote(ctx, q.id);
				if (!made.ok) await ctx.db.run(`UPDATE ${I} SET status = 'draft' WHERE id = ?`, inv.id);
				return made;
			});
			if (!r.ok) return { ok: false, message: r.message };
			await ctx.core.audit('invoice_voided', 'invoice', inv.id, { replacedBy: r.id, quote: q.id });
			return { redirect: `/p/pricing/invoice?id=${r.id}` };
		},
		async followup(ctx) {
			const b = intOf(ctx.form, 'booking');
			if (!b) return { ok: false, message: 'No booking chosen.' };
			const r = await createInvoice(ctx, b, { followUp: true, empty: ctx.form.get('empty') === 'yes' });
			if (!r.ok) return { ok: false, message: r.message };
			return { redirect: `/p/pricing/invoice?id=${r.id}` };
		},
						async recalc(ctx) {
			const id = idOf(ctx.form);
			const inv = id ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id) : undefined;
			if (!inv || inv.status !== 'draft' || !inv.booking_id) return { ok: false, message: 'Only a draft made from a booking can be recalculated.' };
			const locked = lockedWords(inv, lw(ctx.terms.booking, 'booking'));
			if (locked) return { ok: false, message: locked };
			if (inv.quote_id) return { ok: false, message: 'This invoice was made from an accepted quote: its charges are the quote’s, so it isn’t recalculated from the booking.' };
			// Recalculated charges that come to less than the discount on it are refused and nothing changes.
			const DISCOUNT = Symbol('discount');
			let over = 0;
			try {
				const said = await ctx.core.transaction(async () => {
					const said = await priceBooking(ctx, inv.id, inv.booking_id!);
					over = await invoiceDiscountOver(ctx.db, inv.id);
					if (over) throw DISCOUNT;
					return said;
				});
				return { ok: true, message: ['Recalculated.', ...said].join(' ') };
			} catch (e) {
				if (e !== DISCOUNT) throw e;
				return {
					ok: false,
					message: `Not recalculated: the charges from the ${lw(ctx.terms.booking, 'booking')} would come to less than the discount. ${discountWords(over, (c) => money(c, inv.currency))}`
				};
			}
		},
		async addLine(ctx) {
			const id = idOf(ctx.form);
			const inv = id ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id) : undefined;
			if (!inv || inv.status !== 'draft') return { ok: false, message: 'Charges can be added to a draft only.' };
			const locked = lockedWords(inv, lw(ctx.terms.booking, 'booking'));
			if (locked) return { ok: false, message: locked };
			const kind = str(ctx.form, 'kind', 20);
			if (!(kind in KINDS) || kind === 'rental' || kind === 'late' || kind === 'waiver') return { ok: false, message: 'Choose a kind.' };
			// Taking money off is an administrator's call; counter staff add charges and take payments (a
			// worker could otherwise zero a friend's invoice with a discount).
			if (kind === 'discount' && ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can add a discount.' };
			const amountText = str(ctx.form, 'amount', 20);
			let amount = amountText ? parseMoney(amountText) : null;
			if (amountText && amount === null) return { ok: false, message: 'Write an amount, like 25.00.', errors: { amount: 'Write an amount, like 25.00.' } };
			if (amount !== null && roundToCurrency(amount, inv.currency) !== amount) return { ok: false, message: fractionWords(inv.currency), errors: { amount: fractionWords(inv.currency) } };
			const itemId = intOf(ctx.form, 'item');
			const item = itemId
				? await ctx.db.get<{ code: string; name: string; rep: number | null }>(
					`SELECT i.code, m.name, coalesce((SELECT CAST(v.value AS INTEGER) FROM record_fields v WHERE v.plugin = 'core' AND v.field = 'value' AND v.entity = 'item' AND v.entity_id = i.id AND v.made = i.created_at), r.replacement_cents) AS rep FROM assignments a JOIN items i ON i.id = a.item_id JOIN models m ON m.id = i.model_id LEFT JOIN ${R} r ON r.target = 'm' || i.model_id AND r.made = m.created_at WHERE a.booking_id = ? AND i.id = ?`,
					inv.booking_id, itemId
				)
				: undefined;
			if (itemId && !item) return { ok: false, message: 'That item wasn’t on this booking.' };
			if (amount === null && kind === 'loss' && item?.rep) amount = item.rep;
			if (amount === null || amount === 0) return {
				ok: false, message: kind === 'loss' && item ? 'This item has no replacement value set: type an amount.' : 'Type an amount.',
				errors: { amount: 'Type an amount.' }
			};
			// A discount larger than what it is taken off would leave the total at 0.00 without a word.
			if (kind === 'discount' && amount > Math.max(0, inv.subtotal_cents)) {
				const most = Math.max(0, inv.subtotal_cents);
				const words = most ? `The most it can take off is ${money(most, inv.currency)}, the invoice’s subtotal now.` : 'There is nothing on the invoice yet to take it off.';
				return { ok: false, message: `That discount is more than the invoice. ${words}`, errors: { amount: words } };
			}
			const label = str(ctx.form, 'label', 200) || `${KINDS[kind]}${item ? `: ${item.name} ${item.code}` : ''}`;
			await ctx.core.transaction(async () => {
				await addLine(ctx.db, id!, {
					kind, label, name: str(ctx.form, 'label', 200) || `${KINDS[kind]}${item ? `: ${item.name}` : ''}`,
					codes: item ? [item.code] : [], qty: 1, unit: kind === 'discount' ? -amount! : amount!, item: itemId
				});
				await total(ctx.db, id!, rulesAt(ctx));
			});
			return { ok: true, message: `${KINDS[kind]} added.` };
		},
		async keep(ctx) {
			const id = idOf(ctx.form);
			const line = intOf(ctx.form, 'line');
			const was = id && line ? (await lines(ctx.db, id)).find((l) => l.id === line) : undefined;
			if (was && noValue(was)) {
				const field = `value_${was.id}`;
				const text = str(ctx.form, field, 20);
				const inv = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id);
				const amount = parseMoney(text);
				const why = !amount || amount < 0 ? 'Write an amount, like 180.00.' : roundToCurrency(amount, inv!.currency) !== amount ? fractionWords(inv!.currency) : '';
				if (why) return { ok: false, message: `${was.label.split(':')[0]} has no value set. ${why}`, errors: { [field]: why }, values: { [field]: text } };
				await ctx.db.run(
					`UPDATE ${L} SET unit_cents = ?, amount_cents = ? WHERE id = ? AND invoice_id = ? AND proposed = 1 AND invoice_id IN (SELECT id FROM ${I} WHERE status = 'draft' AND proforma_number IS NULL AND part_plan_id IS NULL)`,
					amount, lineAmount(was.qty, amount!), line, id
				);
			}
			const r = await ctx.db.run(
				`UPDATE ${L} SET proposed = 0, auto = 0 WHERE id = ? AND invoice_id = ? AND invoice_id IN (SELECT id FROM ${I} WHERE status = 'draft' AND proforma_number IS NULL AND part_plan_id IS NULL)`,
				line, id
			);
			if (!r.changes) return { ok: false, message: 'That charge isn’t on a draft.' };
			await total(ctx.db, id!, rulesAt(ctx));
			return { ok: true, message: 'Kept.' };
		},
		async removeLine(ctx) {
			const id = idOf(ctx.form);
			const line = intOf(ctx.form, 'line');
			return ctx.core.transaction(async () => {
				// Taking a charge off can't leave a discount bigger than what is left.
				const over = id ? await invoiceDiscountOver(ctx.db, id, line) : 0;
				if (over) {
					const cur = (await ctx.db.get<{ currency: string }>(`SELECT currency FROM ${I} WHERE id = ?`, id))?.currency ?? 'USD';
					return { ok: false, message: discountWords(over, (c) => money(c, cur)) };
				}
				const was = await ctx.db.get<{ kind: string }>(`SELECT kind FROM ${L} WHERE id = ? AND invoice_id = ?`, line, id);
				// The rental and late charges come from the rates, which only administrators set: counter staff
				// taking them off could bill a friend a cent. Staff still take off what staff add.
				if ((was?.kind === 'rental' || was?.kind === 'late') && ctx.staffRole !== 'admin') return {
					ok: false,
					message: 'Only an administrator can take the rental or late charge off. Recalculate to bring the rates back up to date.'
				};
				const r = await ctx.db.run(
					`DELETE FROM ${L} WHERE id = ? AND invoice_id = ? AND invoice_id IN (SELECT id FROM ${I} WHERE status = 'draft' AND proforma_number IS NULL AND part_plan_id IS NULL)`,
					line, id
				);
				if (!r.changes) return { ok: false, message: 'That charge isn’t on a draft.' };
				// The waiver's line taken off takes the waiver off: it isn't worked out again.
				if (was?.kind === 'waiver') await ctx.db.run(`UPDATE ${I} SET waiver_bp = NULL WHERE id = ?`, id);
				await total(ctx.db, id!, rulesAt(ctx));
				return { ok: true, message: 'Removed.' };
			});
		},
		async issue(ctx) {
			const id = idOf(ctx.form);
			const r = await issueInvoice(ctx, id ?? 0);
			if (!r.ok) return r;
			const inv = (await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id))!;
			if (inv.status !== 'open') return { ok: true, message: `Issued as ${r.number}. Nothing is owed, so it is marked paid.` };
			if (ctx.form.get('send') !== 'yes') return { ok: true, message: `Issued as ${r.number}. Copy its link below and send it.` };
			const emailed = await emailInvoice(ctx, inv);
			// Issued either way; a send that failed is a warning, never a green "done".
			return emailed.startsWith('Not') || emailed.startsWith('They have')
				? { ok: false, message: `Issued as ${r.number}, but ${emailed.charAt(0).toLowerCase()}${emailed.slice(1)} Copy its link below and send it.` }
				: { ok: true, message: `Issued as ${r.number}. ${emailed}` };
		},
		async email(ctx) {
			const inv = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, idOf(ctx.form));
			if (!inv || inv.status !== 'open') return { ok: false, message: 'Only an open invoice can be emailed.' };
			const said = await emailInvoice(ctx, inv);
			return emailAnswer(said);
		},
		async unpay(ctx) {
			if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can remove a payment.' };
			const id = idOf(ctx.form);
			if (!ctx.form.get('sure')) return { ok: false, message: 'Tick the box to say you mean it, then press Remove the payment.', errors: { sure: 'Tick this to remove it.' } };
			const r = await ctx.core.transaction(() => removePayment(ctx.db, ctx.core, id!, Number(str(ctx.form, 'payment', 20)), ctx));
			return r.ok
				? { ok: true, message: `Payment of ${money(r.cents, r.currency)} removed. ${r.open ? 'The invoice is open again.' : 'The invoice is still covered.'}` }
				: { ok: false, message: r.message };
		},
		async record(ctx) {
			const id = idOf(ctx.form);
			const amount = parseMoney(str(ctx.form, 'amount', 20));
			if (!amount) return { ok: false, message: 'Write the amount taken, like 25.00.', errors: { amount: 'Write the amount taken, like 25.00.' } };
			const ways = (await methodsOf(ctx.db)).map((x) => x.key);
			const how = str(ctx.form, 'how', 40);
			if (!ways.includes(how)) return { ok: false, message: 'Choose how it was paid.', errors: { how: 'Choose how it was paid.' } };
			const ref = str(ctx.form, 'ref', 80) || `${how}-${randomBytes(6).toString('hex')}`;
			const inv = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id);
			if (!inv || inv.status !== 'open') return { ok: false, message: 'Payments are recorded on an open invoice.' };
			if (roundToCurrency(amount, inv.currency) !== amount) return { ok: false, message: fractionWords(inv.currency), errors: { amount: fractionWords(inv.currency) } };
			// Never more than is owed: money past the total would exist nowhere as a credit, and the
			// documents wouldn't add up. Checked again inside the transaction (recordPayment).
			const owed = inv.total_cents - inv.paid_cents;
			const tooMuch = overpayWords(amount, owed, (c) => money(c, inv.currency));
			if (tooMuch) return { ok: false, message: tooMuch, errors: { amount: tooMuch }, values: { amount: str(ctx.form, 'amount', 20), how, ref: str(ctx.form, 'ref', 80) } };
			// A payment taken at the counter gets its counter receipt (RC number) in the same transaction.
			let receipt: string | null = null;
			let drawer: number | null = null;
			const r = await ctx.core.transaction(async () => {
				const done = await recordPayment(ctx.db, ctx.core, ctx.now, { invoiceId: id!, amountCents: amount, currency: inv.currency, provider: how, providerRef: ref, byHand: true }, ctx.staffId);
				if (done !== 'recorded') return done;
				const pay = await ctx.db.get<{ id: number }>(`SELECT id FROM ${P} WHERE provider = ? AND provider_ref = ?`, how, ref);
				if (pay) {
					receipt = await receiptFor(ctx, pay.id, ctx.staffId);
					drawer = await countInDrawer(ctx.db, pay.id, how, inv.currency);
				}
				return done;
			});
			if (r === 'again') return { ok: false, message: `A payment by ${((await methodLabels(ctx.db))[how] ?? how).toLowerCase()} with reference ${ref} is recorded already.` };
			if (r === 'over') {
				const now = await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id);
				const say = overpayWords(amount, now ? now.total_cents - now.paid_cents : 0, (c) => money(c, inv.currency)) ?? 'That is more than is owed.';
				return { ok: false, message: say, errors: { amount: say }, values: { amount: str(ctx.form, 'amount', 20), how, ref: str(ctx.form, 'ref', 80) } };
			}
			if (r !== 'recorded') return { ok: false, message: 'Payments are recorded on an open invoice.' };
			const cash = how === 'cash' ? (drawer ? ' It counts in the open cash drawer.' : ' No cash drawer is open, so it isn’t in a drawer count.') : '';
			return { ok: true, message: `${receipt ? `Payment recorded. Counter receipt ${receipt} is below.` : 'Payment recorded.'}${cash}` };
		},
		credit: creditAction,
		...docInvoiceActions,
		async deposit(ctx) {
			const id = idOf(ctx.form);
			const inv = id ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id) : undefined;
			if (!inv || inv.status !== 'draft') return { ok: false, message: 'The deposit is set on a draft invoice only.' };
			const locked = lockedWords(inv, lw(ctx.terms.booking, 'booking'));
			if (locked) return { ok: false, message: locked };
			const d = readDeposit(ctx.form, inv.currency);
			if (!d.ok) return {
				ok: false, message: d.message, errors: { deposit_value: d.message },
				values: { deposit_kind: str(ctx.form, 'deposit_kind', 10), deposit_value: str(ctx.form, 'deposit_value', 20) }
			};
			await ctx.core.transaction(async () => {
				await ctx.db.run(`UPDATE ${I} SET deposit_kind = ?, deposit_value = ? WHERE id = ?`, d.kind, d.value, inv.id);
				await total(ctx.db, inv.id, rulesAt(ctx));
			});
			return { ok: true, message: d.kind === 'none' ? 'No deposit.' : 'Deposit saved.' };
		},
		async waiver(ctx) {
			const id = idOf(ctx.form);
			const inv = id ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id) : undefined;
			if (!inv || inv.status !== 'draft') return { ok: false, message: 'The waiver is added to or taken off a draft invoice only.' };
			const locked = lockedWords(inv, lw(ctx.terms.booking, 'booking'));
			if (locked) return { ok: false, message: locked };
			const on = ctx.form.get('on') === 'yes';
			const ws = waiverSetting(ctx.settings);
			if (on && !ws.bp) return { ok: false, message: 'Set the damage waiver’s percent in Pricing’s settings first.' };
			if (on && inv.waiver_bp) return { ok: true, message: 'The waiver is on it already.' };
			if (!on) {
				const over = discountOver((await lines(ctx.db, inv.id)).filter((l) => !l.proposed && l.kind !== 'waiver').map((l) => l.amount_cents));
				if (over) return { ok: false, message: discountWords(over, (c) => money(c, inv.currency)) };
			}
			await ctx.core.transaction(async () => {
				await ctx.db.run(`UPDATE ${I} SET waiver_bp = ?, waiver_label = ? WHERE id = ?`, on ? ws.bp : null, on ? ws.name : (inv.waiver_label ?? null), inv.id);
				await total(ctx.db, inv.id, rulesAt(ctx));
			});
			await ctx.core.audit('invoice_waiver', 'invoice', inv.id, { on, bp: on ? ws.bp : 0 });
			if (!on) return { ok: true, message: 'Waiver taken off.' };
			const has = await ctx.db.get(`SELECT 1 AS x FROM ${L} WHERE invoice_id = ? AND kind = 'waiver'`, inv.id);
			return { ok: true, message: has ? `${ws.name} added.` : `${ws.name} added. It comes to nothing until the invoice has rental charges.` };
		},
		async void(ctx) {
			const id = idOf(ctx.form);
			if (!ctx.form.get('sure')) return { ok: false, message: 'Tick the box to say you mean it, then press Void it.', errors: { sure: 'Tick this to void it.' } };
			const r = await ctx.db.run(`UPDATE ${I} SET status = 'void' WHERE id = ? AND status = 'open' AND paid_cents = 0`, id);
			if (!r.changes) return { ok: false, message: 'Only an open invoice with no payments can be voided.' };
			await ctx.core.audit('invoice_voided', 'invoice', id, {});
			return { ok: true, message: `Voided. Make a new invoice from the ${lw(ctx.terms.booking, 'booking')} if one is still needed.` };
		}
	})
};

export const publicInvoice: PublicPage = {
	async load(ctx: PublicContext) {
		const inv = /^[0-9a-f]{48}$/.test(ctx.rest)
			? await ctx.db.get<Invoice & { borrower: string }>(`SELECT i.*, w.name AS borrower FROM ${I} i JOIN borrowers w ON w.id = i.borrower_id WHERE i.token = ? AND i.status <> 'draft'`, ctx.rest)
			: undefined;
		if (!inv) return { missing: 'This invoice link doesn’t work. Check the link in the email, or ask the people who sent it.' };
		await sawPaper(ctx, 'invoice', inv.id);
		const m = (c: number) => money(c, inv.currency);
		const ls = (await lines(ctx.db, inv.id)).filter((l) => !l.proposed);
		const about = readAbout(inv.about);
		// The sheet below says what the paper says: its dates and words as they were when it was issued.
		const then = asKept(ctx, inv.kept), sent = keptParties(inv.kept);
		const blocks: Block[] = [];
		// Back from the provider before it confirmed: say so, and offer no Pay button (it would invite paying twice).
		// Waiting for a confirmation only while nothing has come in: once part of it is paid the page says so and
		// offers the rest, whatever the address says.
		const waiting = ctx.url.searchParams.get('paid') === '1' && inv.status === 'open' && !inv.paid_cents;
		if (inv.status === 'open' && inv.paid_cents > 0) blocks.push(notice('info', `Paid ${m(inv.paid_cents)} so far`, `Still to pay: ${m(Math.max(0, inv.total_cents - inv.paid_cents))}.`));
		if (refundWord(inv)) blocks.push(notice('info', refundWord(inv), `${m(inv.credited_cents ?? 0)} was given back to you on this invoice. The credit notes below say when and why.`));
		if (waiting) blocks.push({
			...notice('info', 'Payment sent: waiting for the confirmation', 'This page shows Paid once the payment service confirms it, usually within a minute. Please don’t pay again.'),
			action: { label: 'Check again', href: `/pub/pricing/invoice/${inv.token}?paid=1` }
		} as Block);
		if (inv.status === 'paid' && overpaidCents(inv)) blocks.push(
			notice(
				'warn', `You paid ${m(overpaidCents(inv))} more than this invoice`,
				`Paid in full${inv.paid_at ? ` on ${fullDay(inv.paid_at, ctx.zone)}` : ''}, and more: the difference will be refunded to you. Please don’t pay again. If it hasn’t come back within a week, contact us.`
			)
		);
		else if (inv.status === 'paid') blocks.push(notice('ok', 'Paid', `Paid in full${inv.paid_at ? ` on ${fullDay(inv.paid_at, ctx.zone)}` : ''}. Thank you.`));
		if (inv.status === 'void') blocks.push(
			notice(
				'warn', 'This invoice was voided',
				toRefundCents(inv)
					? `Nothing is owed on it. Your payment of ${m(toRefundCents(inv))} arrived after it was voided and will be refunded to you. If it hasn’t come back within a week, contact us.`
					: 'Nothing is owed on it.'
			)
		);
		const bk = inv.booking_id ? await ctx.db.get<{ pickup_at: string; return_at: string }>(`SELECT ${BOOKED_PICKUP}, return_at FROM bookings WHERE id = ?`, inv.booking_id) : undefined;
		const contact = String(ctx.settings.contact ?? '').trim();
		const owed = owedCents(inv);
		const dep = depositDue(inv);
		// What to pay and how come first: on a phone the Pay buttons are on the first screen. With a deposit still to
		// pay, its own buttons come first (a partial payment), then the whole amount.
		if (inv.status === 'open') {
			blocks.push({
				type: 'facts',
				items: [
					...(dep ? [{ label: 'Deposit due now', value: m(dep) }] : []), { label: dep ? 'Whole amount' : 'To pay', value: m(owed) },
					...(inv.due_on ? [{ label: 'Due', value: dueText(inv.due_on, true) }] : [])
				]
			});
			if (!waiting) {
				const ways = (await ctx.core.payWays()).filter((w) => !w.problem);
				if (ways.length) {
					if (dep) for (const w of ways) blocks.push({
						type: 'form', action: 'pay', submit: `Pay the ${m(dep)} deposit with ${w.label}`, id: `deposit-${w.id}`,
						fields: [{ name: 'way', label: 'Way', type: 'hidden', value: w.id }, { name: 'part', label: 'Part', type: 'hidden', value: 'deposit' }]
					});
					for (const w of ways) blocks.push({
						type: 'form', action: 'pay', submit: `Pay ${dep ? 'all ' : ''}${m(owed)} with ${w.label}`, id: `pay-${w.id}`,
						tone: dep ? 'quiet' : undefined, fields: [{ name: 'way', label: 'Way', type: 'hidden', value: w.id }]
					});
				} else blocks.push({ type: 'text', text: contact ? `Pay at the counter, or ask: ${contact}.` : inv.note ? 'Pay at the counter, or as the note below says.' : 'Pay at the counter.' });
			}
		}
		// The invoice itself is one sheet: the charges and their sums, then who and what for, and the note. On a phone the
		// lines are what somebody opens it for, so they come first, as on the staff page. The amount to pay is said once,
		// beside the Pay button above it.
		const doc: Block[] = [];
		// One table that ends in its sums, as an invoice reads on paper.
		const credited = inv.credited_cents ?? 0;
		const foot = [
			...(inv.tax_cents ? [['Subtotal', m(inv.subtotal_cents)], ['Tax', m(inv.tax_cents)]] : []), ['Total', m(inv.total_cents)],
			...(credited ? [['Refunded (credit notes)', `− ${m(credited)}`]] : []),
			...(inv.paid_cents ? [[credited ? 'Paid, less refunds' : 'Paid', m(inv.paid_cents - credited)], ...(owed ? [['Still to pay', m(owed)]] : [])] : []),
			...(dep ? [['Deposit due now', m(dep)]] : [])
		];
		doc.push(
			about
				? { type: 'table', caption: 'Charges', columns: LINE_COLUMNS, figures: LINE_FIGURES, rows: linesRows(ls, inv.currency), foot }
				: { type: 'table', caption: 'Charges', columns: ['What', 'Amount'], figures: [1], rows: ls.map((l) => ({ cells: [l.label, m(l.amount_cents)] })), foot }
		);
		if (ls.some((l) => l.kind === 'rental')) doc.push({ type: 'text', muted: true, text: `Each started 24 hours of the ${lw(then.terms.booking, 'booking')} counts as a day.` });
		doc.push({
			type: 'facts',
			items: [
				// The address and tax number a business needs on its invoices, when set.
				{ label: 'From', value: sent.from ?? [ctx.program, String(ctx.settings.from_details ?? '').trim()].filter(Boolean).join('\n') },
				{ label: 'To', value: sent.to ?? (await ctx.core.billTo('invoice', inv.id, inv.borrower_id)).party?.lines.join('\n') ?? inv.borrower },
				{ label: 'Issued', value: inv.issued_at ? fullDay(inv.issued_at, then.zone) : '' },
				about?.from
					? { label: `For the ${lw(then.terms.booking, 'booking')}`, value: aboutLines(about, then.zone, true).join('\n') }
					: bk ? { label: `For the ${lw(then.terms.booking, 'booking')}`, value: span(bk.pickup_at, bk.return_at, then.zone) } : { label: 'Status', value: STATUS[inv.status].text }
			]
		});
		if (inv.note) doc.push({ type: 'text', text: inv.note });
		const since = inv.status === 'void' ? [] : await outSince(ctx, inv, ls);
		if (since.length) doc.push({ type: 'text', muted: true, text: `Handed over since this was issued: ${since.join('; ')}.` });
		blocks.push({ type: 'section', paper: true, title: `Invoice ${inv.number}: details`, id: 'doc', blocks: doc });
		// On paper the Pay buttons can't be pressed: print where to pay instead, only when it can be paid online.
		if (inv.status === 'open' && (await ctx.core.payWays()).some((w) => !w.problem)) {
			const url = link(ctx.core, inv.token) || `${ctx.url.origin}/pub/pricing/invoice/${inv.token}`;
			blocks.push({ type: 'text', printOnly: true, text: `To pay ${m(owed)} online, open ${url}` });
		}
		const credits = await creditsOf(ctx.db, inv.id);
		const cannot = await printNote(ctx.core, invoiceTexts(inv, ls, [String(ctx.settings.from_details ?? '')]));
		if (cannot) blocks.push(cannot);
		blocks.push({
			type: 'links',
			items: [
				{ label: 'Download the invoice (PDF)', href: `/pub/pricing/files/invoice/${inv.token}` },
				...credits.map((c) => ({ label: `Download credit note ${c.number} (PDF)`, href: `/pub/pricing/files/credit/${c.token}` }))
			]
		});
		blocks.push({ type: 'text', text: `Questions? ${contact ? `Ask ${contact}.` : `Ask the ${ctx.program} staff.`}` });
		return { title: `Invoice ${inv.number}`, blocks, staffBack: { label: 'the invoice', href: `/p/pricing/invoice?id=${inv.id}` } };
	},
	actions: {
		async pay(ctx) {
			const inv = /^[0-9a-f]{48}$/.test(ctx.rest)
				? await ctx.db.get<Invoice & { email: string }>(`SELECT i.*, w.email FROM ${I} i JOIN borrowers w ON w.id = i.borrower_id WHERE i.token = ?`, ctx.rest)
				: undefined;
			if (!inv || inv.status !== 'open') return { ok: false, message: 'This invoice can’t be paid now.' };
			const here = `${ctx.core.origin() || ctx.url.origin}/pub/pricing/invoice/${inv.token}`;
			// The deposit alone (a partial payment) while some of it is still to pay; else what is owed.
			const dep = ctx.form.get('part') === 'deposit' ? depositDue(inv) : 0;
			const amount = dep || owedCents(inv);
			if (amount <= 0) return { ok: false, message: 'Nothing is owed on this invoice now.' };
			const r = await ctx.core.startPayment(str(ctx.form, 'way', 40), {
				invoiceId: inv.id, number: inv.number!, amountCents: amount, currency: inv.currency,
				description: `${dep ? 'Deposit on invoice' : 'Invoice'} ${inv.number} from ${ctx.program}`, email: inv.email,
				returnUrl: `${here}?paid=1`, cancelUrl: here, reference: invoiceRef(inv.token)
			});
			return r.ok ? { redirect: r.url } : { ok: false, message: r.error };
		}
	}
};
