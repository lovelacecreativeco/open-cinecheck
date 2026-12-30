// Making, issuing and settling invoices, quotes and contracts in the API (src/lib/page-api.ts): the same buttons as the
// pages. Reading invoices is in api-invoices.ts. A payment here is one somebody took and writes down: none is taken.
import { toWall } from '../kit.ts';
import { listOf, nullable, S } from '../../lib/api-kit.ts';
import { centsBox, dayBox, idBox, oneBox, textBox, timeBox, wholeBox, type PageApi } from '../../lib/page-api.ts';
import { invoiceShown } from './api-invoices.ts';
import { answerFields } from './answers.ts';

const Q = 'p_pricing_quotes', QL = 'p_pricing_quote_lines', K = 'p_pricing_contracts', STATES = ['draft', 'sent', 'accepted', 'declined', 'expired'];
const day = { type: 'string', format: 'date' };
const inv = { page: 'invoice', id: 'id', idOf: 'The invoice.', answers: 'Invoice', scope: 'invoices' }, quote = { page: 'quote', id: 'id', idOf: 'The quote.', answers: 'Quote' };
const DID = (kind: 'quote' | 'contract'): Record<string, [string, Record<string, unknown>]> => ({
	seen_at: [answerFields(kind).seen, { ...nullable(S.time), description: 'When the customer first opened its link.' }], change_asked: [
		answerFields(kind).asked, { ...nullable(S.str), description: 'What the customer asked to have changed, until somebody dealt with it.' }
	]
});
const contract = { page: 'contract', id: 'id', idOf: 'The contract.', answers: 'Contract', undoes: true };
const sure = () => ({ sure: 'yes' });
const HOW = 'A way to pay from Pricing’s settings: cash, card, check, bank.';

export const pageApi: PageApi = {
	scope: 'quotes',
	scopes: [
		{ key: 'invoices:write', label: 'Make and issue invoices', hint: 'Add and remove charges, issue one, email it to the customer.', permission: 'pricing.use' },
		{ key: 'invoices:manage', label: 'Void invoices and write credit notes', hint: 'With an app, discounts too.', permission: 'pricing.admin' },
		{ key: 'payments:write', label: 'Write down payments', hint: 'Money somebody took at the counter or by bank. It never takes any.', permission: 'pricing.use' },
		{ key: 'quotes:read', label: 'Read quotes and contracts', hint: 'Numbers, status, dates, lines and totals.', permission: 'pricing.use' },
		{ key: 'quotes:write', label: 'Make and send quotes and contracts', hint: 'And turn an accepted quote into an invoice.', permission: 'pricing.use' },
		{ key: 'quotes:manage', label: 'Void contracts', hint: 'A new one can be made after.', permission: 'pricing.admin' }
	],
	records: [
		{
			schema: 'Receipt', word: 'receipt', table: '(SELECT r.id, r.number, r.at, r.payment_id, p.invoice_id, p.amount_cents, p.currency, p.provider FROM p_pricing_receipts r JOIN p_pricing_payments p ON p.id = r.payment_id)',
			path: '/receipts', scope: 'invoices',
			fields: {
				number: ['t.number', S.str], at: ['t.at', S.time], invoice_id: ['t.invoice_id', S.id], payment_id: ['t.payment_id', S.id], amount_cents: ['t.amount_cents', S.int],
				currency: ['t.currency', S.str], how: ['t.provider', S.str]
			},
			list: {
				op: 'listReceipts', summary: 'List counter receipts', description: 'One whose payment was taken off is void and isn’t in it.',
				only: { invoice_id: { sql: 't.invoice_id = ?', param: { type: 'integer', description: 'Only this invoice’s.' } } }
			}
		},
		{ schema: 'Invoice', word: 'invoice', table: 'p_pricing_invoices', path: '/invoices', fields: {}, one: invoiceShown },
		{
			schema: 'Quote', word: 'quote', table: Q, path: '/quotes',
			fields: {
				...DID('quote'), note: ['t.note', S.str], number: ['t.number', { ...nullable(S.str), description: 'Given when it is sent.' }], status: [
					't.status', { type: 'string', enum: STATES, description: 'One sent and past `valid_until` still reads sent.' }
				], borrower_id: ['t.borrower_id', S.id], booking_id: ['t.booking_id', nullable(S.id)], invoice_id: ['t.invoice_id', nullable(S.id)],
				pickup_at: ['t.pickup_at', nullable(S.time)], return_at: ['t.return_at', nullable(S.time)], valid_until: ['t.valid_until', day], currency: ['t.currency', S.str], subtotal_cents: ['t.subtotal_cents', S.int], tax_cents: ['t.tax_cents', S.int], total_cents: ['t.total_cents', S.int], deposit_cents: ['t.deposit_cents', S.int], created_at: ['t.created_at', S.time], sent_at: ['t.sent_at', nullable(S.time)], decided_at: ['t.decided_at', nullable(S.time)]
			},
			more: {
				fields: { lines: listOf({ type: 'object', properties: { id: S.id, label: S.str, qty: S.int, days: S.int, rate_cents: S.int, amount_cents: S.int } }) },
				async read(ctx, rows) {
					const lines = rows.length
						? await ctx.db.all<Record<string, number> & { label: string }>(
							`SELECT id, quote_id, label, qty, days, rate_cents, amount_cents FROM ${QL} WHERE quote_id IN (${rows.map(() => '?').join(', ')}) ORDER BY sort, id`,
							...rows.map((r) => r.id)
						)
						: [];
					for (const r of rows) r.lines = lines.filter((l) => Number(l.quote_id) === r.id).map((l) =>
						({ id: Number(l.id), label: l.label, qty: Number(l.qty), days: Number(l.days), rate_cents: Number(l.rate_cents), amount_cents: Number(l.amount_cents) }));
				}
			},
			list: {
				op: 'listQuotes', summary: 'List quotes',
				only: {
					status: { sql: 't.status = ?', param: { type: 'string', values: STATES, description: 'Only these.' } },
					borrower_id: { sql: 't.borrower_id = ?', param: { type: 'integer', description: 'Only this borrower’s.' } },
					booking_id: { sql: 't.booking_id = ?', param: { type: 'integer', description: 'Only this booking’s.' } }
				}
			},
			get: { op: 'getQuote', summary: 'One quote, with its lines' }
		},
		{
			schema: 'Contract', word: 'contract', table: K, path: '/contracts',
			fields: {
				...DID('contract'), declined_at: ['t.declined_at', nullable(S.time)], number: ['t.number', S.str], status: [
					't.status', { type: 'string', enum: ['issued', 'void'] }
				], booking_id: ['t.booking_id', nullable(S.id)], quote_id: ['t.quote_id', nullable(S.id)], borrower_id: ['t.borrower_id', S.id], created_at: ['t.created_at', S.time],
				signed_by_customer: [
					`(SELECT count(*) FROM p_pricing_contract_signatures s WHERE s.contract_id = t.id AND s.role = 'customer')`, S.yes
				], signed_by_us: [`(SELECT count(*) FROM p_pricing_contract_signatures s WHERE s.contract_id = t.id AND s.role = 'staff')`, S.yes]
			},
			list: {
				op: 'listContracts', summary: 'List contracts',
				only: { booking_id: { sql: 't.booking_id = ?', param: { type: 'integer', description: 'Only this booking’s.' } } }
			}, get: { op: 'getContract', summary: 'One contract' }
		}
	],
	papers: [
		{ op: 'getReceiptPdf', path: '/receipts/{id}/pdf', file: 'receipt.pdf', word: 'receipt', scope: 'invoices', summary: 'A counter receipt’s PDF' },
		{ op: 'getInvoicePdf', path: '/invoices/{id}/pdf', file: 'invoice.pdf', word: 'invoice', scope: 'invoices', summary: 'An invoice’s PDF' },
		{ op: 'getProformaPdf', path: '/invoices/{id}/proforma-pdf', file: 'proforma.pdf', word: 'proforma', scope: 'invoices', summary: 'A proforma’s PDF' },
		{ op: 'getQuotePdf', path: '/quotes/{id}/pdf', file: 'quote.pdf', word: 'quote', summary: 'A quote’s PDF' },
		{ op: 'getContractPdf', path: '/contracts/{id}/pdf', file: 'contract.pdf', word: 'contract', summary: 'A contract’s PDF' },
		{ op: 'getDeliveryNotePdf', path: '/bookings/{id}/delivery-note', file: 'delivery.pdf', by: 'booking', word: 'booking', scope: 'invoices', summary: 'A booking’s delivery note' }
	],
	acts: [
		{
			...inv, op: 'createInvoice', path: '/invoices', id: undefined, idOf: undefined, action: 'create', summary: 'Make a booking’s invoice',
			description: 'A draft, priced as on the page. One booking has one: when it is there already, that one is answered.',
			takes: { booking_id: idBox('booking', '', true) }, which: 'made'
		},
		{
			...inv, op: 'addInvoiceCharge', path: '/invoices/{id}/charges', action: 'addLine', summary: 'Add a charge to a draft invoice',
			description: 'A discount needs `pricing.admin`.',
			takes: {
				kind: oneBox('kind', ['damage', 'loss', 'other', 'service', 'discount'], '', true),
				label: textBox('label', 200, 'What it says on the invoice.'),
				amount_cents: centsBox('amount', 'Left out for lost gear: its replacement value.'),
				item_id: idBox('item', 'The item it is for, one from this booking.')
			}
		},
		{
			...inv, op: 'removeInvoiceCharge', path: '/invoices/{id}/charges/remove', action: 'removeLine',
			summary: 'Take a charge off a draft invoice', takes: { line_id: idBox('line', 'The `id` of the line.', true) }, undoes: true
		},
		{ ...inv, op: 'recalculateInvoice', path: '/invoices/{id}/recalculate', action: 'recalc', summary: 'Work out a draft invoice again', description: 'From the booking as it is now.', undoes: true },
		{
			...inv, op: 'issueInvoice', path: '/invoices/{id}/issue', action: 'issue', summary: 'Issue an invoice',
			description: 'It gets its number and can’t change after. Nothing is emailed: that is `/email`.', undoes: true
		},
		{ ...inv, op: 'emailInvoice', path: '/invoices/{id}/email', action: 'email', summary: 'Email an open invoice to the customer', answers: undefined, outside: true },
		{
			...inv, op: 'recordPayment', path: '/invoices/{id}/payments', action: 'record', scope: 'payments', summary: 'Write down a payment',
			description: 'Money that was taken already. Never more than is owed.',
			takes: { amount_cents: centsBox('amount', '', true), how: textBox('how', 40, HOW, true), reference: textBox('ref', 80, 'A check’s number, say. The same one isn’t taken twice.') }
		},
		{
			...inv, op: 'creditInvoice', path: '/invoices/{id}/credit', action: 'credit', summary: 'Write a credit note',
			description: 'It says money went back. It sends none.',
			takes: { amount_cents: centsBox('amount', '', true), how: textBox('how', 10, HOW, true), reason: textBox('reason', 300, 'Printed on it.', true) },
			undoes: true
		},
		{ ...inv, op: 'voidInvoice', path: '/invoices/{id}/void', action: 'void', summary: 'Void an open invoice', description: 'Only one with no payments.', fill: sure, undoes: true },
		{
			...inv, op: 'makeProforma', path: '/invoices/{id}/proforma', action: 'proforma', summary: 'Make a proforma of a draft invoice',
			description: 'To be paid ahead. The draft is locked until it is paid or withdrawn.', undoes: true
		},
		{
			...quote, op: 'createQuote', path: '/quotes', id: undefined, idOf: undefined, action: 'create', summary: 'Make a quote',
			description: 'From a booking, with its gear and prices, or an empty one for a borrower.',
			takes: { booking_id: idBox('booking'), borrower_id: idBox('borrower'), pickup_at: timeBox('pickup'), return_at: timeBox('return'), valid_until: dayBox('valid_until') },
			which: 'made'
		},
		{
			...quote, op: 'addQuoteLine', path: '/quotes/{id}/lines', action: 'addLine', summary: 'Add a line to a draft quote', description: 'Gear from the catalog, at its price unless you give one, or anything else in words.',
			takes: {
				model_id: idBox('gear', '', false, 'm'), kit_model_id: idBox('gear', '', false, 'k'),
				label: textBox('label', 200, 'What it says. Left out: the gear’s name.'), qty: wholeBox('qty', 1, 999, '', true),
				days: wholeBox('days', 1, 3650, 'How many days it is charged for.', true),
				rate_cents: centsBox('rate', 'A day. Left out: the catalog’s.')
			}
		},
		{
			...quote, op: 'removeQuoteLine', path: '/quotes/{id}/lines/remove', action: 'removeLine', summary: 'Take a line off a draft quote',
			takes: { line_id: idBox('line', 'The `id` of the line.', true) }, undoes: true
		},
		{
			...quote, op: 'sendQuote', path: '/quotes/{id}/send', action: 'send', summary: 'Send a quote',
			description: 'It gets its number and its link works. Nothing is emailed: that is `/email`.', undoes: true
		},
		{ ...quote, op: 'emailQuote', path: '/quotes/{id}/email', action: 'email', summary: 'Email a sent quote to the customer', answers: undefined, outside: true },
		{
			...quote, op: 'updateQuote', method: 'PATCH', path: '/quotes/{id}', action: 'details', summary: 'Change a draft quote’s dates and note', description: 'What you leave out stays as it is.',
			takes: { valid_until: dayBox('valid_until'), pickup_at: timeBox('pickup'), return_at: timeBox('return'), note: textBox('note', 500, 'Printed on it.') }, undoes: true,
			async fill(ctx, id) {
				const q = await ctx.db.get<{
					valid_until: string; pickup_at: string | null; return_at: string | null; note: string
				}>(`SELECT valid_until, pickup_at, return_at, note FROM ${Q} WHERE id = ?`, id ?? 0);
				return q
					? { valid_until: q.valid_until, pickup: q.pickup_at ? toWall(new Date(q.pickup_at), ctx.zone) : '', return: q.return_at ? toWall(new Date(q.return_at), ctx.zone) : '', note: q.note }
					: {};
			}
		},
		{
			...quote, op: 'acceptQuote', path: '/quotes/{id}/accept', action: 'saidYes', summary: 'Say a customer accepted a quote',
			description: 'For a yes by phone or at the counter. With dates and catalog gear, it books that gear.', undoes: true
		},
		{ ...quote, op: 'declineQuote', path: '/quotes/{id}/decline', action: 'saidNo', summary: 'Say a customer declined a quote', undoes: true },
		{ ...quote, op: 'settleQuoteChange', path: '/quotes/{id}/change-asked/done', action: 'answered', summary: 'Say a change asked for on a quote is dealt with', undoes: true },
		{
			...quote, op: 'linkQuoteToBooking', path: '/quotes/{id}/booking', action: 'linkBooking',
			summary: 'Link an accepted quote to a booking', takes: { booking_id: idBox('booking', 'One of the same borrower’s.', true) },
			undoes: true
		},
		{
			...inv, op: 'removePayment', path: '/invoices/{id}/payments/remove', action: 'unpay', summary: 'Take a payment written down by mistake off an invoice',
			description: 'Its receipt prints as void. No money is sent back.', takes: {
				payment_id: idBox('payment', 'The payment’s number: `payment_id` on its receipt (`GET /receipts?invoice_id=`).', true)
			}, fill: sure, undoes: true
		},
		{ ...quote, op: 'invoiceFromQuote', path: '/quotes/{id}/invoice', action: 'invoice', summary: 'Make the invoice of an accepted quote', answers: 'Invoice', which: 'made' },
		{
			op: 'makeContract', path: '/contracts', page: 'contract', action: 'make', summary: 'Make a contract',
			description: 'From an accepted quote or a booking, as it is now.',
			takes: { quote_id: idBox('quote'), booking_id: idBox('booking'), terms_id: idBox('terms', 'Terms printed under it, from the Terms plugin.') },
			answers: 'Contract', which: 'made'
		},
		{
			...contract, op: 'recordContractSignature', path: '/contracts/{id}/signature', action: 'onPaper',
			summary: 'Write down that a customer signed a contract on paper', takes: { name: textBox('name', 120, 'Who signed.', true) },
			fill: sure
		},
		{ ...contract, op: 'settleContractChange', path: '/contracts/{id}/change-asked/done', action: 'answered', summary: 'Say a change asked for on a contract is dealt with' },
		{ op: 'voidContract', path: '/contracts/{id}/void', page: 'contract', action: 'void', id: 'id', idOf: 'The contract.', summary: 'Void a contract', fill: sure, answers: 'Contract', undoes: true }
	]
};
