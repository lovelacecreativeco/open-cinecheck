// Pricing and invoices: a day rate and a replacement value on each model and kit model, rules for how days are
// counted (a week as N days, weekends free or not, a grace period), late fees, damage and loss charges, and
// invoices made from a booking. An issued invoice has its own page anyone with its link can open (no sign-in; the
// link holds a long random token) to see it and pay it through a payment plugin (Stripe, PayPal) with the
// administrator's own account. A payment counts only once the provider confirms it (paymentReceived).
import { moneyColumns } from './columns.ts';
import { stillOut } from './invoices.ts';
import type { Block, HookContext, PageContext, Plugin, PluginNotice } from '../../lib/plugin-api.ts';
import { intOf, notice, csvCell, toDay, toWall, keptBy, numbered } from '../kit.ts';
import { numberingActions, numberingPage } from './numbering-page.ts';
import { deliveryPdf, partsActions, partsPage, planOf, receiptPdf } from './documents.ts';
import {
	contractActions, contractPage, contractPdf, contractPublicFile, publicContract, publicContractActions, K as CONTRACTS, type Contract
} from './contracts.ts';
import { money } from './price.ts';
import {
	Q, QL, QUOTE_STATUS, publicQuote, publicQuoteActions, quoteActions, quotePage, quotePdf, quotePdfName, quotePublicFile, quotesPage,
	stateOf, type Quote
} from './quotes.ts';
import {
	acceptQuoteFor, bookingIncome, customerDocuments, invoiceForBooking, invoiceSummary, paidRental, lateGear, priceCart, rates, rentedDays, voidDraft,
	voidUnpaid, waiver
} from './services.ts';
import { chargeBooking, chargedFor } from './charge.ts';
import { bookingPrice, priceNotice } from './estimate.ts';
import { behindMoney, bookingIncomes, daysBilled } from './income.ts';
import { csvRef } from './cash-rules.ts';
import { makeSample, removeSample, sampleInvoices } from './sample.ts';
import { apiRoutes, apiSchemas, apiScopes } from './api-invoices.ts';
import { cashActions, cashPage, methodLabels, methodsActions, methodsPage, paymentsByMethodCsv } from './cash.ts';
import { C, creditPdf, creditPdfName, creditPublicFile, type Credit } from './credits.ts';
import { listActions, listChanging, listFields, listNotice, listsPage, priceListOf } from './lists.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';
import { dimensions, figures, reports } from './figures.ts';
import {
	R, I, L, P, type Invoice, rulesOf, dueText, currencyOf, customerLines, lateOwed, moneyNotice, invoiceOf, invoicePdf, pdfName,
	recordPayment
} from './invoices.ts';
import { STATUS } from './words.ts';
import { listPage } from './pages.ts';
import { onePage, publicInvoice } from './invoice-page.ts';
import { migrations } from './migrations.ts';
export { invoiceDiscountOver } from './invoices.ts';
export { fractionWords } from './words.ts';

export {
	stillOut, LINE_COLS, rulesOf, rulesAt, dueText, currencyOf, lines, shownLines, total, newWaiver, addLine, bookingLines, goneOf, lateOf,
	NEVER_OUT, rentalLabel, customerLines, fromLines, lateOwed, priceBooking, moneyNotice, acceptedQuoteOf, openEnded, createInvoice,
	issueInvoice, link, invoiceRef, recordPayment, announcePaid, removePayment, type Invoice, type PricedLine
} from './invoices.ts';
export { PROVIDER } from './words.ts';
export { KINDS, STATUS, fullDay, printNote, shownRef } from './words.ts';

/** What a change to an invoiced rental means for its money, said on the rental: days added since the invoice (a second
 *  invoice bills them), days taken off (a credit note gives them back), or a cancelled rental that still holds money. */
async function moneyAfterChange(ctx: HookContext, e: { bookingId: number; status: string }): Promise<PluginNotice[]> {
	const issued = await ctx.db.all<Invoice & { rental_days: number | null }>(`SELECT * FROM ${I} WHERE booking_id = ? AND status IN ('open', 'paid') ORDER BY id`, e.bookingId);
	if (!issued.length) return [];
	const m = (c: number) => money(c, issued[0].currency);
	const numbers = issued.map((i) => i.number).join(', ');
	if (e.status === 'cancelled') {
		const kept = issued.reduce((n, inv) => n + Math.max(0, inv.paid_cents - (inv.credited_cents ?? 0)), 0);
		const first = issued.find((inv) => inv.paid_cents - (inv.credited_cents ?? 0) > 0) ?? issued[0];
		return kept
			? [{
				tone: 'warn', title: `Cancelled with ${m(kept)} paid`,
				text: `${numbers} still ${issued.length === 1 ? 'holds' : 'hold'} it. Refund it with a credit note, or keep it if your cancellation terms say so.`,
				action: { label: `Open ${first.number}`, href: `/p/pricing/invoice?id=${first.id}#credit` }
			}]
			: [{
				tone: 'warn', title: 'Cancelled with an open invoice',
				text: `${numbers} still ${issued.length === 1 ? 'asks' : 'ask'} for payment. Void it if nothing is owed.`,
				action: { label: `Open ${issued[0].number}`, href: `/p/pricing/invoice?id=${issued[0].id}` }
			}];
	}
	const last = issued[issued.length - 1];
	const notices: PluginNotice[] = [];
	if (e.status === 'returned') {
		const at = await ctx.db.get<{ return_at: string; borrower_id: number }>(`SELECT return_at, borrower_id FROM bookings WHERE id = ?`, e.bookingId);
		const late = at && !(await stillOut(ctx.db, e.bookingId))
			? await lateOwed(ctx, e.bookingId, at.return_at, await customerLines(ctx, e.bookingId, Number(at.borrower_id), !!(issued[0] as { no_list?: number | null }).no_list))
			: null;
		if (late) notices.push({
			tone: 'warn', title: `Back late: ${m(late.cents)} late fee not billed yet`,
			text: `Make a second invoice from ${last.number} to charge it, or leave it if you don’t charge for this.`,
			action: { label: `Open ${last.number}`, href: `/p/pricing/invoice?id=${last.id}#more` }
		});
	}
	const days = await daysBilled(ctx, e.bookingId, issued);
	if (!days) return notices;
	const { now, billed } = days;
	if (now > billed)
		return [
			...notices,
			{
				tone: 'warn', title: `${now - billed} more ${now - billed === 1 ? 'day' : 'days'} not billed yet`,
				text: `This rental is now ${now} days; its invoices charge ${billed}. Make a second invoice from ${last.number} to bill the added days.`,
				action: { label: `Open ${last.number}`, href: `/p/pricing/invoice?id=${last.id}#more` }
			}
		];
	if (now < billed)
		return [
			...notices,
			{
				tone: 'warn', title: `Billed for ${billed - now} ${billed - now === 1 ? 'day' : 'days'} more than the rental now has`,
				text: `This rental is now ${now} days; its invoices charge ${billed}. Give back the difference with a credit note, or leave it if your terms keep it.`,
				action: { label: `Open ${last.number}`, href: `/p/pricing/invoice?id=${last.id}` }
			}
		];
	return notices;
}

/** Currencies offered (Stripe and PayPal both take these). */
const CURRENCIES = ['USD', 'CAD', 'MXN', 'EUR', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'AUD', 'NZD', 'JPY', 'SGD', 'HKD', 'ZAR', 'BRL', 'INR'];
function currencyName(c: string): string {
	try {
		return new Intl.DisplayNames(['en'], { type: 'currency' }).of(c) ?? c;
	} catch {
		return c;
	}
}

/** Prices used to have a page of their own; they live on each model and kit model now. */
function pricesMoved(ctx: PageContext) {
	return {
		title: 'Prices',
		blocks: [
			notice(
				'info', 'Prices are on each model now',
				`Set a day rate and a value on a model’s or kit model’s page, or for many at once from the Models and Kit models lists (tick them, then Change several at once). The Models and Kit models spreadsheets carry them too, in ${currencyOf(ctx.settings)}.`
			),
			{ type: 'links', style: 'plain', items: [{ label: 'Models', href: '/models' }, { label: 'Kit models', href: '/kits/models' }, { label: 'Spreadsheets', href: '/sheets?sheet=models' }] } as Block
		]
	};
}

export const pricing: Plugin = withPageApi({
	id: 'pricing',
	name: 'Pricing and invoices',
	description: 'Day rates on models and kit models, rules for counting days, late fees, damage and loss charges, quotes, invoices made from bookings, deposits and credit notes.',
	version: 1,
	category: 'Business',
	pricedPapers: true,
	bestFor: ['rental'],
	worksWith: [
		{ id: 'crm', line: 'a company’s price list and billing go on its people’s invoices' },
		{ id: 'insurance', line: 'a valid certificate on file drops the damage waiver' },
		{ id: 'packages', line: 'a package is one line at its one price' },
		{ id: 'terms', line: 'each invoice keeps the version of your terms it was made under' }
	],
	icon: 'receipt',
	gearColumns: [{ table: L, column: 'target', as: 'target' }, { table: L, column: 'from_lines', as: 'json' }, { table: QL, column: 'target', as: 'target' }],
	adds: [
		'A day rate and replacement value per model and kit model', 'Invoices from a booking: rental, late fee, damage and loss, discounts',
		'Quotes a borrower accepts or declines from a link; deposits; credit notes for refunds',
		'A week as N days, weekends free or not, grace hours, tax', 'A borrower’s invoice page with Pay buttons (with Stripe or PayPal)'
	],
	settings: [
		{
			key: 'currency', label: 'Currency', type: 'text', default: 'USD',
			options: CURRENCIES.map((c) => ({ value: c, label: `${c}: ${currencyName(c)}` })),
			hint: 'What prices and new invoices are in. An invoice already made keeps its own currency.'
		},
		{ key: 'week_days', label: 'A week counts as this many days', type: 'number', default: 7, min: 1, max: 7 },
		{
			key: 'weekends', label: 'Weekends count as days', type: 'boolean', default: true,
			hint: 'Off: a Saturday or Sunday in a rental isn’t charged, and a full week counts as at most 5 days (or the number above, if it is less). A day is the 24 hours from the pickup time, judged by the weekday of its middle. Handing gear over early adds no day; a late pickup is charged from the hand-over.'
		},
		{ key: 'min_days', label: 'Charge at least this many days', type: 'number', default: 1, min: 0, max: 30 },
		{
			key: 'grace_hours', label: 'Grace period (hours)', type: 'number', decimals: 2, default: 1, min: 0, max: 24,
			hint: 'Off the end of a rental before another day counts, and after the return time before a late day counts.'
		},
		{ key: 'late_pct', label: 'Late fee: percent of the day rate per late day', type: 'number', decimals: 2, default: 100, min: 0, max: 1000 },
		{
			key: 'damage_pct', label: 'Suggest a damage charge of this percent of the replacement value', type: 'number', decimals: 2, default: 0,
			min: 0, max: 100,
			hint: 'For gear flagged for repair after a booking (Maintenance plugin). 0 suggests nothing. Staff keep or drop each suggestion.'
		},
		{ key: 'tax_pct', label: 'Tax (percent)', type: 'number', decimals: 3, default: 0, min: 0, max: 50, hint: 'Up to three decimals, like 8.875.' },
		{
			key: 'tax_next_on', label: 'A new tax rate starts on', type: 'date', default: '',
			hint: 'Quotes and invoices made from then on use the rate below, by the calendar here. What was issued or quoted before keeps its rate. Leave empty when no change is coming.'
		},
		{
			key: 'tax_next_pct', label: 'The tax from that day (percent)', type: 'number', decimals: 3, default: 0, min: 0, max: 50,
			hint: 'Used only with a day above. Afterwards, write it as the tax and empty the day.'
		},
		{ key: 'due_days', label: 'Due this many days after it is issued', type: 'number', default: 14, min: 0, max: 120 },
		{
			key: 'from_details', label: 'Your address and tax number on invoices', type: 'text', default: '',
			hint: 'Shown after your name under From, like “12 Harbor St, Long Beach CA 90802 • Tax ID 12-3456789”, and printed under your name on invoice, quote, credit note and contract PDFs. Lines set in Settings → Documents take its place on PDFs. Leave empty for the name alone.'
		},
		{ key: 'invoice_note', label: 'A note on every invoice', type: 'text', default: '', hint: 'How else to pay, say. Each invoice takes the note as it is when the invoice is issued, and keeps it.' },
		{ key: 'contact', label: 'Who to ask about an invoice', type: 'text', default: '', hint: 'An email address or phone number, printed on every invoice, quote and credit note.' },
		{
			key: 'quote_days', label: 'Quotes are good for this many days', type: 'number', default: 30, min: 1, max: 365,
			hint: 'The “valid until” day a new quote starts with. It can be changed on each quote before it is sent.'
		},
		{ key: 'quote_note', label: 'A note on every quote', type: 'text', default: '', hint: 'What a quote includes or leaves out, say. Each new quote starts with it.' },
		{
			key: 'waiver_pct', label: 'Damage waiver: percent of the rental', type: 'number', decimals: 2, default: 0, min: 0, max: 100,
			hint: 'A charge on an invoice for accidental damage, worked out from its rental charges and taxed with them. 0 turns it off. Staff add it to or take it off a draft invoice. The Storefront and its kiosks offer this same waiver.'
		},
		{ key: 'waiver_label', label: 'Name of the damage waiver', type: 'text', default: 'Damage waiver', hint: 'Printed on the invoice line, like “Damage waiver (10% of the rental, $270.00)”.' },
		{
			key: 'waiver_auto', label: 'Add the damage waiver to new invoices by itself', type: 'boolean', default: false,
			hint: 'Not for a customer with a valid certificate of insurance on file (with the Insurance plugin). Staff can still take it off a draft.'
		}
	],
	async beforeUninstall(ctx) {
		// Asked whenever it holds anything: open invoices, any invoice at all, or a single day rate.
		const c = await ctx.db.get<{ open: number; all: number; rates: number }>(
			`SELECT (SELECT count(*) FROM ${I} WHERE status = 'open') AS open, (SELECT count(*) FROM ${I}) AS "all", (SELECT count(*) FROM ${R} WHERE day_cents IS NOT NULL OR replacement_cents IS NOT NULL) AS rates`
		);
		const sent = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${Q} WHERE status = 'sent'`))?.n ?? 0);
		const open = Number(c?.open ?? 0), all = Number(c?.all ?? 0), rates = Number(c?.rates ?? 0);
		if (!open && !all && !rates && !sent) return null;
		const said: string[] = [];
		if (sent) said.push(`${sent} sent ${sent === 1 ? 'quote stops' : 'quotes stop'} opening for ${sent === 1 ? 'its borrower' : 'their borrowers'}`);
		if (open) said.push(
			`${open} open ${open === 1 ? 'invoice stops' : 'invoices stop'} opening for ${open === 1 ? 'its borrower' : 'their borrowers'} (the emailed links say they are switched off until you install it again)`
		);
		else if (all) said.push(`${all === 1 ? 'Its invoice leaves' : `Its ${all} invoices leave`} the menu`);
		if (rates) said.push(`${open || all || sent ? 'the' : 'The'} day rates and values set on ${rates === 1 ? 'one model' : `${rates} models and kit models`} leave the lists and spreadsheets`);
		return `${said.join(', and ')}, until you install it again. Nothing is deleted.`;
	},
	migrations,
	// Prices are changed only by a role with Pricing's administrator permission: a rate of 0.01 would otherwise do what
	// a discount (administrators only) does.
	fields: [
		{
			key: 'day_rate', on: ['model', 'kit_model'], label: 'Day rate', type: 'money', unitSetting: 'currency',
			aliases: ['daily rate', 'rental rate', 'rate', 'rate per day', 'day price', 'daily price', 'price per day', 'rental price', 'rate/day', 'price/day', 'per day'],
			column: true, hint: 'What one costs a day. 0.00 if it is free.', admin: true
		},
		// The value if lost is the core's Value now (migration 030 moved it; 014 here reads it).
	],
	menu: [
		{
			label: 'Invoices', href: '/p/pricing', group: 'finances', icon: 'receipt', everyday: true,
			sub: [
				{ label: 'Drafts', href: '/p/pricing?status=draft' }, { label: 'Open', href: '/p/pricing?status=open' },
				{ label: 'Paid', href: '/p/pricing?status=paid' }, { label: 'Void', href: '/p/pricing?status=void' },
				{ label: 'Document numbers', href: '/p/pricing/numbering' }
			]
		},
		{
			label: 'Quotes', href: '/p/pricing/quotes', group: 'finances', icon: 'chat', everyday: true,
			sub: [
				{ label: 'Drafts', href: '/p/pricing/quotes?status=draft' }, { label: 'Sent', href: '/p/pricing/quotes?status=sent' },
				{ label: 'Accepted', href: '/p/pricing/quotes?status=accepted' }, { label: 'Declined', href: '/p/pricing/quotes?status=declined' },
				{ label: 'Expired', href: '/p/pricing/quotes?status=expired' }
			]
		},
		{ label: 'Payments', href: '/p/pricing/cash', group: 'finances', icon: 'tap', sub: [{ label: 'Cash drawer', href: '/p/pricing/cash' }, { label: 'Payment methods', href: '/p/pricing/methods' }] },
		{ label: 'Price lists', href: '/p/pricing/price-lists', group: 'finances', icon: 'star' }
	],
	events: [
		{
			type: 'payment_methods_changed', label: 'A way of paying is added, renamed or switched off (Pricing and invoices plugin)',
			actions: ['payment_method_added', 'payment_method_renamed', 'payment_method_switched']
		},
		{ type: 'payments_exported', label: 'Payments are exported for the bookkeeping (Pricing and invoices plugin)', actions: ['payments_exported'] },
		{ type: 'numbering_changed', label: 'How invoices, quotes and contracts are numbered changes (Pricing and invoices plugin)', actions: ['numbering_changed'] },
		{ type: 'quote.sent', label: 'A quote is sent (Pricing plugin)', actions: ['quote_sent'], about: 'quote' },
		{ type: 'quote.accepted', label: 'A quote is accepted (Pricing plugin)', actions: ['quote_accepted'], about: 'quote' },
		{ type: 'credit_note.issued', label: 'A credit note (refund) is issued (Pricing plugin)', actions: ['credit_note_issued'], about: 'invoice' },
		{ type: 'invoice.created', label: 'An invoice is made (Pricing and invoices plugin)', actions: ['invoice_created'], about: 'invoice' },
		{ type: 'invoice.part_made', label: 'Part of a job is invoiced (Pricing and invoices plugin)', actions: ['invoice_part_made'], about: 'invoice' },
		{ type: 'invoice.issued', label: 'An invoice is issued (Pricing and invoices plugin)', actions: ['invoice_issued'], about: 'invoice' },
		{ type: 'invoice.emailed', label: 'An invoice is emailed (Pricing and invoices plugin)', actions: ['invoice_emailed'], about: 'invoice' },
		{ type: 'invoice.paid', label: 'An invoice is paid in full (Pricing and invoices plugin)', actions: ['invoice_paid'], about: 'invoice' },
		{ type: 'invoice.payment', label: 'A payment comes in (Pricing and invoices plugin)', actions: ['invoice_payment'], about: 'invoice' },
		{ type: 'invoice.payment_removed', label: 'A payment is taken off an invoice (Pricing and invoices plugin)', actions: ['invoice_payment_removed'], about: 'invoice' },
		{
			type: 'invoice.payment_refused', label: 'A payment couldn’t be matched to its invoice (Pricing and invoices plugin)',
			actions: ['invoice_payment_refused', 'invoice_paid_after_void'], about: 'invoice'
		},
		{ type: 'invoice.voided', label: 'An invoice is voided (Pricing and invoices plugin)', actions: ['invoice_voided'], about: 'invoice' },
		{ type: 'invoice.charge_added', label: 'A charge is put on an invoice (Pricing and invoices plugin)', actions: ['invoice_charge_added'], about: 'invoice' },
		{ type: 'proforma.made', label: 'A proforma is made (Pricing and invoices plugin)', actions: ['proforma_made'], about: 'invoice' },
		{ type: 'proforma.withdrawn', label: 'A proforma is withdrawn (Pricing and invoices plugin)', actions: ['proforma_withdrawn'], about: 'invoice' },
		{ type: 'quote.created', label: 'A quote is made (Pricing and invoices plugin)', actions: ['quote_created'], about: 'quote' },
		{ type: 'quote.emailed', label: 'A quote is emailed (Pricing and invoices plugin)', actions: ['quote_emailed'], about: 'quote' },
		{ type: 'quote.declined', label: 'A quote is declined (Pricing and invoices plugin)', actions: ['quote_declined'], about: 'quote' },
		{ type: 'quote.version_added', label: 'A second version of a quote is made (Pricing and invoices plugin)', actions: ['quote_version_added'], about: 'quote' },
		{ type: 'contract.made', label: 'A contract is made (Pricing and invoices plugin)', actions: ['contract_made'], about: 'contract' },
		{ type: 'contract.signed', label: 'A customer signs a contract (Pricing and invoices plugin)', actions: ['contract_signed'], about: 'contract' },
		{ type: 'contract.countersigned', label: 'You sign a contract too (Pricing and invoices plugin)', actions: ['contract_countersigned'], about: 'contract' },
		{ type: 'contract.voided', label: 'A contract is voided (Pricing and invoices plugin)', actions: ['contract_voided'], about: 'contract' },
		{ type: 'delivery-note.made', label: 'A delivery note gets its number (Pricing and invoices plugin)', actions: ['delivery_note_made'], about: 'booking' },
		{ type: 'receipt.made', label: 'A receipt is made (Pricing and invoices plugin)', actions: ['receipt_made'], about: 'invoice' },
		{ type: 'drawer.opened', label: 'A cash drawer is opened (Pricing and invoices plugin)', actions: ['cash_drawer_opened'] },
		{ type: 'drawer.closed', label: 'A cash drawer is counted and closed (Pricing and invoices plugin)', actions: ['cash_drawer_closed'] },
		...([
			['quote.changed', 'A draft quote changes', ['quote_changed']], ['quote.version_removed', 'A version of a quote is taken away', ['quote_version_removed'], 'quote'],
			['quote.linked', 'An accepted quote is linked to a booking', ['quote_linked']], ['quote.seen', 'A customer opens a quote for the first time', ['quote_seen']],
			['quote.change_asked', 'A customer asks for a change to a quote', ['quote_change_asked']], ['quote.change_answered', 'A change asked for on a quote is dealt with', ['quote_change_answered']],
			['invoice.changed', 'A draft invoice changes', ['invoice_changed', 'invoice_waiver']], ['invoice.deleted', 'A draft for a part of a job is deleted', ['invoice_part_deleted']],
			['invoice.seen', 'A customer opens an invoice for the first time', ['invoice_seen']], ['contract.seen', 'A customer opens a contract for the first time', ['contract_seen']],
			['contract.change_asked', 'A customer asks for a change to a contract', ['contract_change_asked']], [
				'contract.change_answered', 'A change asked for on a contract is dealt with', ['contract_change_answered']
			],
			['contract.declined', 'A customer turns a contract down', ['contract_declined']]
		] as Array<[string, string, string[]]>).map(([type, label, actions]) => ({ type, label: `${label} (Pricing and invoices plugin)`, actions, about: type.split('.')[0] })),
		{ type: 'price_list.given', label: 'Somebody is given a price list, or it is taken off (Pricing and invoices plugin)', actions: ['price_list_given'] },
		{ type: 'price_list.deleted', label: 'A price list is deleted (Pricing and invoices plugin)', actions: ['price_list_deleted'] },
		{ type: 'price_list.saved', label: 'A price list changes (Pricing and invoices plugin)', actions: ['price_list_saved'] }
	],
	// Invoices and payments for a bookkeeper, administrators only. Amounts in the currency's units;
	// dates and times in the program's time zone, as every page shows them.
	files: {
		'invoice.pdf': {
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const inv = id ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ?`, id) : undefined;
				if (!inv) return { filename: 'no-invoice.txt', type: 'text/plain', body: '', missing: 'There is no such invoice.' };
				const pdf = await invoicePdf(ctx, inv);
				if (!pdf.ok) return { filename: 'invoice-not-made.txt', type: 'text/plain', body: pdf.message };
				return { filename: pdfName(inv), type: 'application/pdf', body: pdf.pdf };
			}
		},
		'quote.pdf': {
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const q = id ? await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE id = ?`, id) : undefined;
				if (!q) return { filename: 'no-quote.txt', type: 'text/plain', body: '', missing: 'There is no such quote.' };
				const pdf = await quotePdf(ctx, q);
				if (!pdf.ok) return { filename: 'quote-not-made.txt', type: 'text/plain', body: pdf.message };
				return { filename: quotePdfName(q), type: 'application/pdf', body: pdf.pdf };
			}
		},
		'credit.pdf': {
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const c = id ? await ctx.db.get<Credit>(`SELECT * FROM ${C} WHERE id = ?`, id) : undefined;
				if (!c) return { filename: 'no-credit-note.txt', type: 'text/plain', body: '', missing: 'There is no such credit note.' };
				const pdf = await creditPdf(ctx, c);
				if (!pdf.ok) return { filename: 'credit-note-not-made.txt', type: 'text/plain', body: pdf.message };
				return { filename: creditPdfName(c), type: 'application/pdf', body: pdf.pdf };
			}
		},
		'proforma.pdf': {
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const inv = id ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE id = ? AND status = 'draft' AND proforma_number IS NOT NULL`, id) : undefined;
				if (!inv) return { filename: 'no-proforma.txt', type: 'text/plain', body: '', missing: 'There is no such proforma.' };
				const pdf = await invoicePdf(ctx, inv);
				if (!pdf.ok) return { filename: 'proforma-not-made.txt', type: 'text/plain', body: pdf.message };
				return { filename: `${inv.proforma_number!.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`, type: 'application/pdf', body: pdf.pdf };
			}
		},
		'payments-by-method.csv': { admin: true, make: paymentsByMethodCsv },
		'receipt.pdf': { make: (ctx) => receiptPdf(ctx, intOf(ctx.url.searchParams, 'id') ?? 0) },
		'delivery.pdf': { make: (ctx) => deliveryPdf(ctx, intOf(ctx.url.searchParams, 'booking') ?? 0) },
		'contract.pdf': {
			async make(ctx) {
				const c = await ctx.db.get<Contract>(`SELECT * FROM ${CONTRACTS} WHERE id = ?`, intOf(ctx.url.searchParams, 'id') ?? 0);
				return c ? contractPdf(ctx, c) : { filename: 'no-contract.txt', type: 'text/plain', body: '', missing: 'There is no such contract.' };
			}
		},
		'invoices.csv': {
			admin: true,
			async make(ctx) {
				const rows = await ctx.db.all<Invoice & { borrower: string }>(`SELECT i.*, w.name AS borrower FROM ${I} i JOIN borrowers w ON w.id = i.borrower_id ORDER BY i.id`);
				const amt = (c: number) => (c / 100).toFixed(2);
				const out = [[
					'Invoice', 'Status', 'Booking', 'Borrower', 'Currency', 'Subtotal', 'Tax', 'Total', 'Paid', 'Still to pay', 'Issued', 'Due',
					'Paid on', 'Made', 'Refunded'
				].map(csvCell).join(',')];
				for (const r of rows) out.push([
					r.number ?? `Draft ${r.id}`, STATUS[r.status]?.text ?? r.status, r.booking_id ?? '', r.borrower, r.currency,
					amt(r.subtotal_cents), amt(r.tax_cents), amt(r.total_cents), amt(r.paid_cents),
					amt(r.status === 'open' ? Math.max(0, r.total_cents - r.paid_cents) : 0),
					r.issued_at ? toDay(new Date(r.issued_at), ctx.zone) : '', r.due_on ?? '', r.paid_at ? toDay(new Date(r.paid_at), ctx.zone) : '',
					toDay(new Date(r.created_at), ctx.zone), amt(r.credited_cents ?? 0)
				].map(csvCell).join(','));
				return { filename: 'invoices.csv', type: 'text/csv', body: out.join('\r\n') + '\r\n' };
			}
		},
		'payments.csv': {
			admin: true,
			async make(ctx) {
				const rows = await ctx.db.all<{ number: string | null; invoice_id: number; provider: string; provider_ref: string; amount_cents: number; currency: string; at: string }>(
					`SELECT i.number, p.invoice_id, p.provider, p.provider_ref, p.amount_cents, p.currency, p.at FROM ${P} p JOIN ${I} i ON i.id = p.invoice_id ORDER BY p.id`
				);
				const labels = await methodLabels(ctx.db);
				const out = [['When', 'Invoice', 'How', 'Reference', 'Amount', 'Currency'].map(csvCell).join(',')];
				for (const r of rows) out.push([
					toWall(new Date(r.at), ctx.zone).replace('T', ' ').slice(0, 16), r.number ?? `Draft ${r.invoice_id}`,
					labels[r.provider] ?? r.provider, csvRef(r.provider, r.provider_ref)
				].map(csvCell).concat((r.amount_cents / 100).toFixed(2), csvCell(r.currency)).join(','));
				return { filename: 'payments.csv', type: 'text/csv', body: out.join('\r\n') + '\r\n' };
			}
		}
	},
	// For other plugins, through ctx.core.use('pricing', …): the Storefront prices its cart and makes its invoice here.
	currency: (settings) => String(settings.currency ?? ''),
	apiRoutes,
	apiScopes,
	apiSchemas,
	provides: {
		rates, priceCart, waiver, invoiceForBooking, invoiceSummary, voidDraft, voidUnpaid, customerDocuments, acceptQuoteFor, bookingIncome,
		chargeBooking, chargedFor, paidRental, rentedDays, lateGear, priceListOf, makeSample, removeSample, sampleInvoices
	},
	homeWidgets,
	autoEmails: [{
		key: 'customer_answer', on: false, label: 'A customer asks for a change or turns a contract down', when: 'As soon as they send it from the link of a quote or contract', to: 'Every administrator',
		without: 'It still shows under the bell and on the quote’s or contract’s page.', subject: '{{customer}} {{what}}: {{paper}}', body: '{{customer}} {{what}}: {{paper}}.\n\n{{words}}\n\n{{link}}',
		placeholders: [
			{ key: 'customer', label: 'who' }, { key: 'what', label: 'asks for a change, or turned down' },
			{ key: 'paper', label: 'the quote or contract' }, { key: 'words', label: 'what they wrote' }, { key: 'link', label: 'its page' }
		]
	}],
	dimensions, figures, reports,
	hooks: {
		// Each person's price list, on the person.
		recordFields: (ctx) => listFields(ctx),
		fieldChanging: (ctx, e) => listChanging(ctx, e),
		keepsPerson: (ctx, e) => keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${I} WHERE status = 'open' AND total_cents > paid_cents AND borrower_id IN (${q})`, 'an unpaid invoice'),
		// Day rates and a running total on New booking.
		bookingPrice,
		bookingIncome: (ctx, e) => bookingIncomes(ctx, e.bookingIds),
		bookingColumns: moneyColumns,
		bookingsBehind: (ctx, e) => behindMoney(ctx, e.records),
		// A scan back inside the grace period isn't "Late": no late fee is charged for it either.
		lateGrace: (ctx) => rulesOf(ctx.settings).graceHours * 60,
		// What gear is worth (Insurance, loss charges) is the core's Value now: core.itemValues answers it without Pricing.
		async bookingLinks(ctx, e) {
			const inv = await invoiceOf(ctx.db, e.bookingId);
			const q = await ctx.db.get<Quote>(`SELECT * FROM ${Q} WHERE booking_id = ? ORDER BY id DESC LIMIT 1`, e.bookingId);
			const st = q ? stateOf(q, ctx) : '';
			const quote = q
				? [{ label: q.number ? `Quote ${q.number}: ${(QUOTE_STATUS[st]?.text ?? st).toLowerCase()}` : 'Draft quote', href: `/p/pricing/quote?id=${q.id}` }]
				: inv ? [] : [{ label: 'Make a quote', href: `/p/pricing/quote?booking=${e.bookingId}` }];
			const contract = await ctx.db.get<{ id: number; number: string }>(`SELECT id, number FROM ${CONTRACTS} WHERE booking_id = ? AND status = 'issued' ORDER BY id DESC LIMIT 1`, e.bookingId);
			const plan = await planOf(ctx.db, e.bookingId);
			const docs = [
				contract ? { label: `Contract ${contract.number}`, href: `/p/pricing/contract?id=${contract.id}` } : { label: 'Make a contract', href: `/p/pricing/contract?booking=${e.bookingId}` },
				{ label: plan ? 'Invoices in parts' : 'Bill in parts', href: `/p/pricing/parts?booking=${e.bookingId}` },
				{ label: 'Delivery note', href: `/p/pricing/files/delivery.pdf?booking=${e.bookingId}&view=1`, print: true }
			];
			if (plan) return [...quote, ...docs];
			// The invoice first: the booking page keeps the first two links as buttons and lists the rest more quietly.
			return [
				{
					label: inv
						? (inv.number
							? `Invoice ${inv.number}${inv.status === 'paid' ? ': paid' : inv.status === 'void' ? ': voided' : `: ${money(inv.total_cents - inv.paid_cents, inv.currency)} owed`}`
							: 'Draft invoice')
						: 'Make an invoice',
					href: inv ? `/p/pricing/invoice?id=${inv.id}` : `/p/pricing/invoice?booking=${e.bookingId}`
				},
				...quote, ...docs
			];
		},
		async bookingNotices(ctx, e) {
			// A notice for each invoice with money still owed (a booking can have a second one).
			const open = await ctx.db.all<Invoice>(`SELECT * FROM ${I} WHERE booking_id = ? AND status = 'open' ORDER BY id`, e.bookingId);
			return [
				...(await moneyAfterChange(ctx, e)), ...(await priceNotice(ctx, e, await invoiceOf(ctx.db, e.bookingId))),
				...open.map((inv) =>
					({
						tone: 'info' as const, title: `Invoice ${inv.number}: ${money(inv.total_cents - inv.paid_cents, inv.currency)} owed`,
						text: inv.due_on ? `Due ${dueText(inv.due_on)}.` : undefined,
						action: { label: 'Open the invoice', href: `/p/pricing/invoice?id=${inv.id}` }
					}))
			];
		},
		/** Only an open invoice takes money: one voided or paid since a payment page was opened doesn't. */
		async mayPay(ctx, e) {
			const inv = await ctx.db.get<{ status: string }>(`SELECT status FROM ${I} WHERE id = ?`, e.invoiceId);
			if (inv && inv.status !== 'open') return { refuse: 'This invoice can’t be paid now.' };
		},
		async paymentReceived(ctx, e) {
			await recordPayment(ctx.db, ctx.core, ctx.now, e);
		},
		// What a person owes on open invoices (or that all is paid), and what their price list takes off.
		async borrowerNotices(ctx, e) {
			return [...(await moneyNotice(ctx, e.borrowerId)), ...(await listNotice(ctx, e.borrowerId))];
		}
	},
	pages: {
		'': { load: listPage },
		prices: { load: pricesMoved },
		quotes: { load: quotesPage },
		quote: { record: { kind: 'quote', name: 'A quote', named: numbered('p_pricing_quotes', 'Quote') }, load: quotePage, actions: quoteActions },
		parts: { load: partsPage, actions: partsActions },
		contract: { record: { kind: 'contract', name: 'A contract', named: numbered('p_pricing_contracts', 'Contract') }, load: contractPage, actions: contractActions, adminActions: ['void'] },
		numbering: { load: numberingPage, actions: numberingActions, admin: true },
		cash: { load: cashPage, actions: cashActions },
		methods: { load: methodsPage, actions: methodsActions, admin: true },
		// Staff see the price lists and who has one; only administrators make, change or give them.
		'price-lists': { load: listsPage, actions: listActions, adminActions: Object.keys(listActions) },
		invoice: onePage
	},
	publicFiles: {
		quote: quotePublicFile,
		credit: creditPublicFile,
		contract: contractPublicFile,
		async invoice(ctx) {
			const inv = /^[0-9a-f]{48}$/.test(ctx.rest) ? await ctx.db.get<Invoice>(`SELECT * FROM ${I} WHERE token = ? AND status <> 'draft'`, ctx.rest) : undefined;
			if (!inv) return { missing: 'This invoice link doesn’t work. Check the link in the email, or ask the people who sent it.' };
			const pdf = await invoicePdf(ctx, inv);
			if (!pdf.ok) return { missing: pdf.message };
			return { filename: pdfName(inv), type: 'application/pdf', body: pdf.pdf };
		}
	},
	public: {
		quote: { load: publicQuote, actions: publicQuoteActions },
		contract: { load: publicContract, actions: publicContractActions },
		invoice: publicInvoice
	}
}, pageApi);
