// Suppliers, subrentals and purchase orders in the API (src/lib/page-api.ts): the same buttons as the pages.
import { listOf, nullable, S } from '../../lib/api-kit.ts';
import { formOf, billOf, type BillStatus } from './bills.ts';
import { PL, PO, SR, SU } from './tables.ts';
import { centsBox, dayBox, idBox, textBox, timeBox, wholeBox, yesBox, type PageApi } from '../../lib/page-api.ts';

const BILL: BillStatus[] = ['draft', 'open', 'paid', 'void'], SUB = ['planned', 'received', 'returned', 'cancelled'], ORDER = ['draft', 'sent', 'received', 'paid', 'cancelled'];
const supplier = {
	contact: textBox('contact', 120, 'Who to ask for.'), email: textBox('email', 200), phone: textBox('phone', 60),
	pay_days: wholeBox('pay_days', 0, 365, 'Days they give to pay.'), terms: textBox('terms', 2000),
	company_id: idBox('company', 'The CRM company they are.')
};
// The page's one box for gear is a model, and an option after a colon.
const gear = { model_id: idBox('_model'), option_id: idBox('_option', 'One option of the model.') };
const asGear = (sent: Record<string, unknown>) => ({ gear: sent.model_id ? `${sent.model_id}${sent.option_id ? `:${sent.option_id}` : ''}` : '' });
const aSub = { id: 'id', idOf: 'The subrental.', answers: 'Subrental', undoes: true }, anOrder = { id: 'id', idOf: 'The order.', answers: 'PurchaseOrder', undoes: true };

const forBooking = {
	booking_id: idBox('booking', 'The booking it is bought for: its cost counts there.'),
	ours: {
		...yesBox('ours', 'It stays yours after that, so it isn’t the booking’s cost. Left out: gear from the catalog stays yours, anything else doesn’t.'),
		write: (v: unknown, n: string, z: string) => yesBox('ours').write(v, n, z) || 'no'
	}
};
const aBill = { id: 'id', idOf: 'The bill.', answers: 'SupplierBill', undoes: true };
const billed = {
	number: textBox('number', 60, 'As the supplier printed it.'), due_on: dayBox('due_on', 'When it has to be paid; left out, by the supplier’s terms.'), tax_cents: centsBox('tax', 'The tax on it.'),
	what: textBox('what', 300, 'What for.'), order_id: idBox('order', 'The purchase order it is for.'), subrental_id: idBox('sub', 'The subrental it is for.')
};

export const pageApi: PageApi = {
	scope: 'supply',
	scopes: [
		{ key: 'supply:read', label: 'Read suppliers, subrentals and orders', hint: 'With what they cost.', permission: 'supply.use' },
		{ key: 'supply:write', label: 'Add suppliers, subrentals and orders', hint: 'And move them on. Receiving a subrental puts its gear in your catalog for its dates.', permission: 'supply.use' },
		{ key: 'supply:manage', label: 'Approve, pay and cancel orders and bills', hint: 'No money moves: it is written down.', permission: 'supply.admin' }
	],
	papers: [
		{ op: 'getSupplierBillPaper', path: '/supplier-bills/{id}/paper', file: 'bill', word: 'paper with that bill', summary: 'The paper kept with a supplier’s bill: a PDF, JPEG or PNG' },
		{ op: 'getPurchaseOrderPdf', path: '/purchase-orders/{id}/pdf', file: 'po.pdf', word: 'purchase order', summary: 'A purchase order’s PDF' }
	],
	records: [
		{
			schema: 'Supplier', word: 'supplier', table: SU, path: '/suppliers',
			fields: {
				name: ['t.name', S.str], contact: ['t.contact', S.str], email: ['t.email', S.str], phone: ['t.phone', S.str],
				pay_days: ['t.pay_days', S.int], terms: ['t.terms', S.str], company_id: ['t.company_id', nullable(S.id)],
				active: ['t.active', S.yes], updated_at: ['t.updated_at', S.time]
			},
			list: { op: 'listSuppliers', summary: 'List suppliers' }, get: { op: 'getSupplier', summary: 'One supplier' }
		},
		{
			schema: 'Subrental', word: 'subrental', table: SR, path: '/subrentals',
			fields: {
				supplier_id: ['t.supplier_id', S.id], model_id: ['t.model_id', S.id], option_id: ['t.option_id', nullable(S.id)], qty: ['t.qty', S.int], start_at: ['t.start_at', S.time], end_at: ['t.end_at', S.time], cost_cents: ['t.cost_cents', S.int], booking_id: ['t.booking_id', nullable(S.id)],
				status: ['t.status', { type: 'string', enum: SUB }], ref: ['t.ref', S.str], received_at: ['t.received_at', nullable(S.time)], returned_at: ['t.returned_at', nullable(S.time)]
			},
			list: {
				op: 'listSubrentals', summary: 'List gear rented from others',
				only: {
					status: { sql: 't.status = ?', param: { type: 'string', values: SUB, description: 'Only these.' } },
					booking_id: { sql: 't.booking_id = ?', param: { type: 'integer', description: 'Only for this booking.' } }
				}
			}, get: { op: 'getSubrental', summary: 'One subrental' }
		},
		{
			schema: 'PurchaseOrder', word: 'order', table: PO, path: '/purchase-orders',
			fields: {
				number: ['t.number', S.str], supplier_id: ['t.supplier_id', S.id], status: ['t.status', { type: 'string', enum: ORDER }],
				note: ['t.note', S.str], subrental_id: ['t.subrental_id', nullable(S.id)], created_at: ['t.created_at', S.time],
				sent_at: ['t.sent_at', nullable(S.time)], received_at: ['t.received_at', nullable(S.time)], paid_at: ['t.paid_at', nullable(S.time)],
				approved_at: ['t.approved_at', nullable(S.time)]
			},
			more: {
				fields: {
					lines: listOf({
						type: 'object',
						properties: { id: S.id, description: S.str, model_id: nullable(S.id), qty: S.int, came: { ...S.int, description: 'How many of them are in the catalog.' }, unit_cents: S.int,
							booking_id: { ...nullable(S.id), description: 'The booking it was bought for.' }, ours: { ...S.yes, description: 'It stays yours, so it isn’t that booking’s cost.' } }
					})
				},
				async read(ctx, rows) {
					const lines = rows.length
						? await ctx.db.all<Record<string, number> & { description: string }>(
							`SELECT id, order_id, description, model_id, qty, came, unit_cents, booking_id, ours FROM ${PL} WHERE order_id IN (${rows.map(() => '?').join(', ')}) ORDER BY id`,
							...rows.map((r) => r.id)
						)
						: [];
					for (const r of rows) r.lines = lines.filter((l) => Number(l.order_id) === r.id).map((l) =>
						({ id: Number(l.id), description: l.description, model_id: l.model_id === null ? null : Number(l.model_id), qty: Number(l.qty), came: Number(l.came), unit_cents: Number(l.unit_cents),
							booking_id: l.booking_id === null ? null : Number(l.booking_id), ours: !!Number(l.ours) }));
				}
			},
			list: {
				op: 'listPurchaseOrders', summary: 'List purchase orders',
				only: {
					status: { sql: 't.status = ?', param: { type: 'string', values: ORDER, description: 'Only these.' } },
					supplier_id: { sql: 't.supplier_id = ?', param: { type: 'integer', description: 'Only to this supplier.' } }
				}
			}, get: { op: 'getPurchaseOrder', summary: 'One purchase order, with its lines' }
		},
		{
			schema: 'SupplierBill', word: 'bill', table: 'p_supply_bills', path: '/supplier-bills',
			fields: {
				number: ['t.number', S.str], supplier_id: ['t.supplier_id', S.id], supplier: [`(SELECT s.name FROM ${SU} s WHERE s.id = t.supplier_id)`, S.str], status: [
					't.status', { type: 'string', enum: BILL, description: '`open` is approved and to pay.' }
				],
				what: ['t.what', S.str], billed_on: [
					't.billed_on', { type: 'string', format: 'date' }
				], due_on: ['t.due_on', { type: 'string', format: 'date' }], net_cents: ['t.net_cents', S.int], tax_cents: ['t.tax_cents', S.int],
				paid_cents: [
					'(SELECT coalesce(sum(p.cents), 0) FROM p_supply_bill_payments p WHERE p.bill_id = t.id)', S.int
				], order_id: ['t.order_id', nullable(S.id)], subrental_id: ['t.subrental_id', nullable(S.id)],
				approved_at: ['t.approved_at', nullable(S.time)], paid_at: ['t.paid_at', nullable(S.time)], void_why: ['t.void_why', S.str], created_at: ['t.created_at', S.time]
			},
			list: {
				op: 'listSupplierBills', summary: 'List bills from suppliers',
				only: {
					status: { sql: 't.status = ?', param: { type: 'string', values: BILL, description: 'Only these.' } }, supplier_id: {
						sql: 't.supplier_id = ?', param: { type: 'integer', description: 'Only from this supplier.' }
					},
					due_by: {
						sql: 't.due_on <= ?', param: { type: 'string', format: 'date', description: 'Only those due on this day or before.' }
					}, number: { sql: 'lower(t.number) = lower(?)', param: { type: 'string', description: 'Only with this number on it.' } }
				}
			}, get: { op: 'getSupplierBill', summary: 'One bill from a supplier' }
		}
	],
	acts: [
		{
			op: 'addSupplierBill', path: '/supplier-bills', page: 'add-bill', action: 'add', summary: 'Write a supplier’s bill down',
			description: 'A draft until it is approved. The same number from the same supplier twice is refused.',
			takes: { supplier_id: idBox('supplier', '', true), billed_on: dayBox('billed_on', 'The date on it.', true), net_cents: centsBox('net', 'Before tax.', true), ...billed },
			answers: 'SupplierBill', which: 'made'
		},
		{
			op: 'updateSupplierBill', method: 'PATCH', path: '/supplier-bills/{id}', page: 'bill', action: 'save',
			summary: 'Change a supplier’s bill', description: 'While it is a draft. What you leave out stays as it is.',
			takes: { supplier_id: idBox('supplier'), billed_on: dayBox('billed_on', 'The date on it.'), net_cents: centsBox('net', 'Before tax.'), ...billed },
			...aBill, fill: async (ctx, id) => { const b = await billOf(ctx, id ?? 0); return b ? formOf(b) : {}; }
		},
		{
			op: 'approveSupplierBill', path: '/supplier-bills/{id}/approve', page: 'bill', action: 'approve',
			summary: 'Approve a supplier’s bill', description: 'From then on it is to pay, and can’t change.', ...aBill
		},
		{
			op: 'paySupplierBill', path: '/supplier-bills/{id}/payments', page: 'bill', action: 'pay',
			summary: 'Write down that a supplier’s bill was paid',
			description: 'All that is left, or a part. No money moves. Once it is paid in full, its purchase order is marked paid too.',
			takes: { amount_cents: centsBox('amount', 'Left out: all that is left.'), paid_on: dayBox('paid_on', 'Left out: today.'), how: textBox('how', 100, 'Bank transfer, card…') },
			...aBill
		},
		{ op: 'voidSupplierBill', path: '/supplier-bills/{id}/void', page: 'bill', action: 'void', summary: 'Void a supplier’s bill', takes: { why: textBox('why', 200, '', true) }, ...aBill },
		{
			op: 'deleteSupplierBill', method: 'DELETE', path: '/supplier-bills/{id}', page: 'bill', action: 'remove', id: 'id', idOf: 'The bill.',
			summary: 'Delete a supplier’s bill that is still a draft', undoes: true
		},
		{
			op: 'approvePurchaseOrder', path: '/purchase-orders/{id}/approve', page: 'order', action: 'approve',
			summary: 'Approve a purchase order', description: 'Its lines are locked until it is opened again.', ...anOrder
		},
		{
			op: 'reopenPurchaseOrder', path: '/purchase-orders/{id}/reopen', page: 'order', action: 'reopen',
			summary: 'Open an approved purchase order again', description: 'So that its lines can change.', ...anOrder
		},
		{
			op: 'receivePartOfPurchaseOrder', path: '/purchase-orders/{id}/receive-part', page: 'order', action: 'receive',
			summary: 'Take part of a purchase order in', description: 'One line of it at a time. The order stays sent until everything came.',
			takes: { line_id: idBox('_line', 'The line that came.', true), qty: wholeBox('_qty', 1, 10_000, 'How many came.', true) },
			join: (sent) => ({ part: 'yes', [`came_${sent.line_id}`]: sent.qty }), ...anOrder
		},
		{ op: 'closePurchaseOrder', path: '/purchase-orders/{id}/close', page: 'order', action: 'close', summary: 'Say the rest of a purchase order isn’t coming', ...anOrder },
		{
			op: 'addSupplier', path: '/suppliers', page: 'suppliers', action: 'saveSupplier', summary: 'Add a supplier',
			takes: { name: textBox('name', 200, '', true), ...supplier }, fill: () => ({ pay_days: 30 }), answers: 'Supplier', which: 'made'
		},
		{
			op: 'updateSupplier', method: 'PATCH', path: '/suppliers/{id}', page: 'supplier', action: 'saveSupplier', id: 'id', idOf: 'The supplier.', summary: 'Change a supplier', description: 'What you leave out stays as it is.', takes: {
				name: textBox('name', 200), ...supplier
			}, answers: 'Supplier', undoes: true,
			fill: async (ctx, id) => (await ctx.db.get<Record<string, unknown>>(`SELECT name, contact, email, phone, pay_days, terms, company_id AS company FROM ${SU} WHERE id = ?`, id ?? 0)) ?? {}
		},
		{
			op: 'createSubrental', path: '/subrentals', page: '', action: 'subrent', summary: 'Rent gear from a supplier', description: 'Planned: it counts as yours for its dates once it is received.', answers: 'Subrental', which: 'made', join: asGear,
			takes: {
				supplier_id: idBox('supplier', '', true), ...gear, model_id: { ...gear.model_id, required: true },
				qty: wholeBox('qty', 1, 200, '', true), start_at: timeBox('start', '', true), end_at: timeBox('end', '', true),
				cost_cents: centsBox('cost', 'What they charge for all of it.', true), ref: textBox('ref', 80, 'Their number for it.'),
				booking_id: idBox('booking', 'The booking it is for.'), put_on_booking: yesBox('fill', 'Put it on that booking too.')
			}
		},
		{
			op: 'receiveSubrental', path: '/subrentals/{id}/receive', page: 'subrental', action: 'receive', summary: 'Take a subrental in',
			description: 'Its gear is in the catalog until it goes back.',
			takes: { serials: textBox('serials', 20_000, 'One serial number a line.') }, ...aSub
		},
		{ op: 'returnSubrental', path: '/subrentals/{id}/return', page: 'subrental', action: 'return', summary: 'Send a subrental back', ...aSub },
		{ op: 'cancelSubrental', path: '/subrentals/{id}/cancel', page: 'subrental', action: 'cancel', summary: 'Cancel a subrental', ...aSub },
		{
			op: 'createPurchaseOrder', path: '/purchase-orders', page: 'orders', action: 'newOrder', summary: 'Start a purchase order',
			takes: { supplier_id: idBox('supplier', '', true), note: textBox('note', 500) }, answers: 'PurchaseOrder', which: 'made'
		},
		{
			op: 'addPurchaseOrderLine', path: '/purchase-orders/{id}/lines', page: 'order', action: 'addLine',
			summary: 'Add a line to a purchase order', description: 'A model from the catalog, or what it is in words.', ...anOrder,
			undoes: undefined, id: 'order', join: asGear,
			takes: { ...gear, description: textBox('description', 200), qty: wholeBox('qty', 1, 10_000, '', true), unit_cents: centsBox('unit', 'What one costs.', true), ...forBooking }
		},
		{
			op: 'setPurchaseOrderLineBooking', path: '/purchase-orders/{id}/lines/booking', page: 'order', action: 'lineFor',
			summary: 'Say which booking a line of a purchase order is for', description: 'Its cost then counts on that booking, unless it stays yours. At any time, also once it is sent. Without `booking_id` it is for none.',
			...anOrder, id: 'order', takes: { line_id: idBox('line', '', true), ...forBooking }
		},
		{
			op: 'removePurchaseOrderLine', path: '/purchase-orders/{id}/lines/remove', page: 'order', action: 'removeLine',
			summary: 'Take a line off a purchase order', ...anOrder, id: 'order', takes: { line_id: idBox('id', '', true) }
		},
		{
			op: 'sendPurchaseOrder', path: '/purchase-orders/{id}/send', page: 'order', action: 'send', summary: 'Mark a purchase order sent',
			description: 'No email goes: send its PDF yourself.', ...anOrder
		},
		{
			op: 'receivePurchaseOrder', path: '/purchase-orders/{id}/receive', page: 'order', action: 'receive',
			summary: 'Take a purchase order in', description: 'Gear from the catalog on it is added to your stock.', ...anOrder
		},
		{
			op: 'payPurchaseOrder', path: '/purchase-orders/{id}/paid', page: 'order', action: 'pay', summary: 'Mark a purchase order paid',
			description: 'It writes that down, no money moves.', ...anOrder
		},
		{ op: 'cancelPurchaseOrder', path: '/purchase-orders/{id}/cancel', page: 'order', action: 'cancelOrder', summary: 'Cancel a purchase order', ...anOrder }
	]
};
