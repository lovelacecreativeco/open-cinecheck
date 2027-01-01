// The pages for subrentals, suppliers and purchase orders.
import { cur } from './rules.ts';
import type { Block, FieldBlock, PageContext } from '../../lib/plugin-api.ts';
import { bookingRef, intOf, span, toWall, when, day } from '../kit.ts';
import { money, payWords, PO_STATUS_WORDS, PO_TONE, subNumber, SUB_STATUS_WORDS, SUB_TONE } from './rules.ts';
import { BILL_WORDS, billsWhere, billTotal } from './bills.ts';
import { type Supplier, type Subrental, type Order, gearName, bookingCosts, orderTotals, gearChoices, suppliersList } from './orders.ts';
import { ID, SU, SR, SI, PO, PL } from './tables.ts';

export const DO = 'p_supply_documents';
/** How far an order is, in the list and on its page alike. */
const orderWords = (o: Pick<Order, 'status' | 'approved_at'> & { part?: unknown }) =>
	o.approved_at && o.status === 'draft' ? 'Approved, not sent yet' : o.status === 'sent' && Number(o.part) ? 'Sent, part of it came' : PO_STATUS_WORDS[o.status];
/** For `orderWords`: whether some of an order's lines came already. */
const PART = `EXISTS (SELECT 1 FROM ${PL} x WHERE x.order_id = o.id AND x.came > 0)`;

// ---- Pages ----

export const tabs = (current: 'subrentals' | 'suppliers' | 'orders' | 'bills' | 'consignments'): Block => ({
	type: 'links', style: 'choices', label: 'Show',
	items: [
		{ label: 'Subrentals', href: `/p/${ID}`, current: current === 'subrentals' },
		{ label: 'Suppliers', href: `/p/${ID}/suppliers`, current: current === 'suppliers' },
		{ label: 'Purchase orders', href: `/p/${ID}/orders`, current: current === 'orders' },
		{ label: 'Bills', href: `/p/${ID}/bills`, current: current === 'bills' },
		{ label: 'Consignments', href: `/p/${ID}/consignments`, current: current === 'consignments' }
	]
});

export async function subrentalsPage(ctx: PageContext) {
	const c = cur(ctx.settings);
	const live = await ctx.db.all<Subrental & { supplier: string }>(
		`SELECT s.*, su.name AS supplier FROM ${SR} s JOIN ${SU} su ON su.id = s.supplier_id WHERE s.status IN ('planned', 'received') ORDER BY s.start_at, s.id`
	);
	const closed = await ctx.db.all<Subrental & { supplier: string }>(
		`SELECT s.*, su.name AS supplier FROM ${SR} s JOIN ${SU} su ON su.id = s.supplier_id WHERE s.status IN ('returned', 'cancelled') ORDER BY s.returned_at DESC, s.id DESC LIMIT 50`
	);
	const row = async (r: Subrental & { supplier: string }) => ({
		cells: [
			{ text: subNumber(r.id), href: `/p/${ID}/subrental?id=${r.id}` }, r.supplier, `${r.qty} × ${await gearName(ctx.db, r.model_id, r.option_id)}`, span(r.start_at, r.end_at, ctx.zone),
			r.booking_id ? { text: `#${r.booking_id}`, href: `/bookings/${r.booking_id}` } : 'None', money(r.cost_cents, c),
			{
				text: r.status === 'received' && new Date(r.end_at) <= ctx.now ? 'Due back to the supplier' : SUB_STATUS_WORDS[r.status],
				tone: r.status === 'received' && new Date(r.end_at) <= ctx.now ? ('warn' as const) : SUB_TONE[r.status]
			}
		]
	});
	const due = live.filter((r) => r.status === 'received' && new Date(r.end_at) <= ctx.now).length;
	const blocks: Block[] = [tabs('subrentals')];
	if (due) blocks.push({
		type: 'notice', tone: 'warn', title: `${due} ${due === 1 ? 'subrental is' : 'subrentals are'} due back to the supplier`,
		text: 'Check the gear in, then press Back to the supplier on its page.'
	});
	const rows = [];
	for (const r of live) rows.push(await row(r));
	blocks.push({ type: 'table', caption: 'Subrentals on their way or here', columns: ['Number', 'Supplier', 'Gear', 'Dates', 'Booking', 'Cost', 'Status'], tags: [1], rows, empty: 'Nothing is subrented now.' });
	blocks.push({ type: 'section', id: 'subrent', title: 'Subrent gear', blocks: await subrentForm(ctx) });
	const old = [];
	for (const r of closed) old.push(await row(r));
	blocks.push({
		type: 'fold', id: 'closed', title: 'Closed lately', note: String(closed.length),
		blocks: [{
			type: 'table', caption: 'Returned and cancelled subrentals (the latest 50)',
			columns: ['Number', 'Supplier', 'Gear', 'Dates', 'Booking', 'Cost', 'Status'], tags: [1], rows: old, empty: 'None yet.'
		}]
	});
	return {
		title: 'Subrentals',
		intro: 'Gear borrowed from a supplier to fill a shortfall. It counts as yours only for bookings whose whole time is inside its dates, and goes back to the supplier at the end.',
		blocks
	};
}

async function subrentForm(ctx: PageContext): Promise<Block[]> {
	const sups = await suppliersList(ctx.db);
	if (!sups.length) return [{
		type: 'notice', tone: 'info', title: 'Add a supplier first', text: 'A subrental comes from a supplier.',
		action: { label: 'Add a supplier', href: `/p/${ID}/suppliers#add` }
	}];
	const q = ctx.url.searchParams;
	const bookingId = intOf(q, 'booking');
	const booking = bookingId ? await ctx.core.booking(bookingId) : undefined;
	const model = intOf(q, 'model');
	const option = intOf(q, 'option');
	const out: Block[] = [];
	if (booking) out.push({
		type: 'facts',
		items: [{ label: 'For booking', value: `#${booking.id}, ${booking.borrower}` }, { label: 'Its dates', value: span(booking.pickup_at, booking.return_at, ctx.zone) }]
	});
	out.push({
		type: 'form', action: 'subrent', submit: 'Subrent it', id: 'subrent-form', fields: [
			{ name: 'supplier', label: 'Supplier', type: 'select', required: true, search: sups.length > 10, options: sups.map((s) => ({ value: s.id, label: s.name })) },
			{
				name: 'gear', label: 'Gear', type: 'select', required: true, search: true,
				value: model ? (option ? `${model}:${option}` : String(model)) : undefined, options: await gearChoices(ctx.db),
				hint: 'Gear with a label on each piece. Each piece gets a label of its own when it arrives.'
			},
			{ name: 'qty', label: 'How many', type: 'number', required: true, min: 1, max: 200, value: intOf(q, 'qty') ?? 1 },
			{ name: 'start', label: 'From (you have it from)', type: 'datetime', required: true, value: booking ? toWall(new Date(booking.pickup_at), ctx.zone) : toWall(ctx.now, ctx.zone) },
			{ name: 'end', label: 'Back to the supplier', type: 'datetime', required: true, value: booking ? toWall(new Date(booking.return_at), ctx.zone) : undefined },
			{ name: 'cost', label: `Cost (${cur(ctx.settings)})`, type: 'text', required: true, hint: 'What the supplier charges for all of it, like 150.00.' },
			{ name: 'ref', label: 'Their order number', type: 'text', max: 80 },
			...(booking
				? [
						{ name: 'booking', label: 'Booking', type: 'hidden' as const, value: booking.id },
						{
							name: 'fill', label: `Also add them to booking #${booking.id}`, type: 'checkbox' as const, value: !q.get('short'),
							hint: q.get('short')
								? 'Leave it off to cover what the booking already holds. On: its line of this gear goes up by how many you subrent.'
								: 'Its line of this gear goes up by how many you subrent, by the usual availability check.'
						}
					]
				: [])
		]
	});
	return out;
}

export async function subrentalPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id') ?? 0;
	const r = await ctx.db.get<Subrental & { supplier: string }>(`SELECT s.*, su.name AS supplier FROM ${SR} s JOIN ${SU} su ON su.id = s.supplier_id WHERE s.id = ?`, id);
	if (!r) return { title: 'Subrental', blocks: [tabs('subrentals'), { type: 'notice', tone: 'error', title: 'There is no such subrental.', action: { label: 'All subrentals', href: `/p/${ID}` } }] };
	const c = cur(ctx.settings);
	const name = await gearName(ctx.db, r.model_id, r.option_id);
	const items = await ctx.db.all<{ id: number; code: string; serial: string; status: string; out: number }>(
		`SELECT i.id, i.code, i.serial, i.status, EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out FROM ${SI} x JOIN items i ON i.id = x.item_id WHERE x.subrental_id = ? ORDER BY i.id`,
		id
	);
	const blocks: Block[] = [tabs('subrentals')];
	const overdue = r.status === 'received' && new Date(r.end_at) <= ctx.now;
	if (overdue) blocks.push({
		type: 'notice', tone: 'warn', title: 'Due back to the supplier',
		text: `It was due back ${when(r.end_at, ctx.zone)}. Check the gear in, then press Back to the supplier.`
	});
	blocks.push({
		type: 'facts', items: [
			{ label: 'Status', value: SUB_STATUS_WORDS[r.status] }, { label: 'Supplier', value: r.supplier }, { label: 'Gear', value: `${r.qty} × ${name}` },
			{ label: 'Dates', value: span(r.start_at, r.end_at, ctx.zone) }, { label: 'Cost', value: money(r.cost_cents, c) }, { label: 'Their order number', value: r.ref || 'None' },
			{ label: 'Booking', value: r.booking_id ? `#${r.booking_id}` : 'None' }
		]
	});
	const links: Array<{ label: string; href: string; print?: boolean }> = [{ label: `Supplier: ${r.supplier}`, href: `/p/${ID}/supplier?id=${r.supplier_id}` }];
	if (r.booking_id) links.unshift({ label: `Open booking #${r.booking_id}`, href: `/bookings/${r.booking_id}` });
	if (items.length) links.push({ label: 'Print the labels', href: `/p/${ID}/files/labels.pdf?id=${id}&view=1`, print: true });
	const po = await ctx.db.get<{ id: number; number: string }>(`SELECT id, number FROM ${PO} WHERE subrental_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1`, id);
	if (po) links.push({ label: `Purchase order ${po.number}`, href: `/p/${ID}/order?id=${po.id}` });
	blocks.push({ type: 'links', style: 'plain', items: links });
	if (r.booking_id) blocks.push(...(await marginBlocks(ctx, r.booking_id)));
	if (items.length)
		blocks.push({
			type: 'table', caption: 'Its items', columns: ['Label', 'Serial number', 'Where'], empty: 'None.',
			rows: items.map((i) =>
				({ cells: [
					{ text: i.code, href: `/items/${i.id}` }, i.serial || 'None',
					i.status === 'retired'
						? 'Back with the supplier'
						: Number(i.out) ? { text: 'Out on a booking', status: 'out' } : i.status === 'maintenance' ? { text: 'In maintenance', status: 'maintenance' } : { text: 'Here', tone: 'ok' }
				] }))
		});
	if (r.status === 'planned')
		blocks.push({
			type: 'section', id: 'receive', title: 'It arrived',
			blocks: [{
				type: 'form', action: 'receive', submit: `Add ${r.qty} ${r.qty === 1 ? 'item' : 'items'} with labels`,
				fields: [
					{ name: 'id', label: '', type: 'hidden', value: id },
					{ name: 'serials', label: 'Serial numbers', type: 'textarea', hint: 'One per line, in any order. Leave it empty if you don’t keep them.' }
				]
			}]
		});
	if (r.status === 'received')
		blocks.push({
			type: 'section', id: 'return', title: 'Back to the supplier',
			blocks: [
				{ type: 'text', text: 'Check every piece in first. Its items are then retired: they keep their history and stop counting as your gear.' },
				{ type: 'form', action: 'return', submit: 'It went back to the supplier', fields: [{ name: 'id', label: '', type: 'hidden', value: id }] }
			]
		});
	if (r.status === 'planned' || r.status === 'received')
		blocks.push({
			type: 'fold', id: 'change', title: 'Change its dates or cost', blocks: [{
				type: 'form', action: 'change', submit: 'Save the changes', fields: [
					{ name: 'id', label: '', type: 'hidden', value: id },
					{ name: 'qty', label: 'How many', type: 'number', required: true, min: 1, max: 200, value: r.qty, hint: items.length ? 'It arrived, so this can’t change.' : undefined },
					{ name: 'start', label: 'From', type: 'datetime', required: true, value: toWall(new Date(r.start_at), ctx.zone) },
					{ name: 'end', label: 'Back to the supplier', type: 'datetime', required: true, value: toWall(new Date(r.end_at), ctx.zone) },
					{ name: 'cost', label: `Cost (${c})`, type: 'text', required: true, value: (r.cost_cents / 100).toFixed(2) }
				]
			}]
		});
	if (r.status !== 'cancelled') blocks.push({ type: 'links', items: [{ label: 'Write down its bill', href: `/p/${ID}/add-bill?sub=${id}` }] });
	if (r.status !== 'cancelled' && !po)
		blocks.push({ type: 'form', action: 'order', submit: 'Make a purchase order for its cost', tone: 'quiet', fields: [{ name: 'id', label: '', type: 'hidden', value: id }] });
	if (r.status === 'planned') blocks.push({ type: 'form', action: 'cancel', submit: 'Cancel this subrental', tone: 'danger', fields: [{ name: 'id', label: '', type: 'hidden', value: id }] });
	return { title: `Subrental ${subNumber(id)}`, blocks };
}

/** What the booking earns after every cost, the same sum as everywhere else; for whoever may see all of it. */
async function marginBlocks(ctx: PageContext, bookingId: number): Promise<Block[]> {
	const costs = await bookingCosts(ctx, [bookingId]), items = [{ label: 'Subrental costs', value: money(costs.totalCents, costs.currency) }];
	const r = (await ctx.core.bookingResults?.([bookingId]))?.[0], c = await ctx.core.currency?.() ?? costs.currency;
	if (!r || !r.income.length || !r.permissions.every((p) => ctx.can?.(p))) return [{ type: 'stats', items }];
	items.unshift({ label: r.stage === 'planned' ? 'The booking brings in (estimate)' : 'The booking brings in', value: money(r.incomeCents, c) });
	items.push({ label: 'All its costs', value: money(r.costCents, c) }, { label: 'Margin', value: r.marginCents === null ? 'Not known yet' : money(r.marginCents, c) });
	return [{ type: 'stats', items }, ...(r.missing.length ? [{ type: 'notice' as const, tone: 'info' as const, title: 'Not in the margin yet', items: r.missing }] : [])];
}

export async function suppliersPage(ctx: PageContext) {
	const all = await ctx.db.all<Supplier & { live: number; orders: number }>(
		`SELECT s.*, (SELECT count(*) FROM ${SR} r WHERE r.supplier_id = s.id AND r.status IN ('planned', 'received')) AS live, (SELECT count(*) FROM ${PO} o WHERE o.supplier_id = s.id AND o.status IN ('draft', 'sent', 'received')) AS orders FROM ${SU} s ORDER BY s.active DESC, lower(s.name), s.id`
	);
	return {
		title: 'Suppliers', intro: 'Companies you rent gear from or buy from.',
		blocks: [
			tabs('suppliers'),
			{
				type: 'table', caption: 'Suppliers', columns: ['Name', 'Contact', 'Terms', 'Subrentals now', 'Open orders'], empty: 'No suppliers yet.',
				rows: all.map((s) =>
					({ cells: [
						{ text: s.active ? s.name : `${s.name} (not used any more)`, href: `/p/${ID}/supplier?id=${s.id}` },
						[s.contact, s.email, s.phone].filter(Boolean).join(' • ') || 'None', payWords(s.pay_days), Number(s.live), Number(s.orders)
					] }))
			},
			{ type: 'section', id: 'add', title: 'Add a supplier', blocks: [{ type: 'form', action: 'saveSupplier', submit: 'Add the supplier', fields: await supplierFields(ctx, null) }] }
		]
	};
}

async function supplierFields(ctx: PageContext, s: Supplier | null) {
	const companies = await ctx.core.use<Array<{ id: number; name: string }>>('crm', 'companies');
	return [
		...(s ? [{ name: 'id', label: '', type: 'hidden' as const, value: s.id }] : []),
		{ name: 'name', label: 'Name', type: 'text' as const, max: 120, required: true, value: s?.name },
		...(companies
			? [{
				name: 'company', label: 'CRM company', type: 'select' as const, value: s?.company_id ?? '', search: companies.length > 10,
				options: companies.map((c) => ({ value: c.id, label: c.name })),
				hint: 'Optional: the same company in the CRM, so its timeline and contacts are one click away.'
			}]
			: []),
		{ name: 'contact', label: 'Contact person', type: 'text' as const, max: 120, value: s?.contact },
		{ name: 'email', label: 'Email', type: 'email' as const, value: s?.email },
		{ name: 'phone', label: 'Phone', type: 'text' as const, max: 60, value: s?.phone },
		{ name: 'pay_days', label: 'Pay within (days)', type: 'number' as const, required: true, min: 0, max: 365, value: s?.pay_days ?? 30, hint: '0 for pay on receipt.' },
		{ name: 'terms', label: 'Terms and notes', type: 'textarea' as const, max: 2000, value: s?.terms, hint: 'Deposits, delivery, insurance: anything to remember when renting from them.' }
	];
}

/** Bills as rows of a table: number, day, total, status. */
const billRows = async (ctx: PageContext, where: string, id: number) => (await billsWhere(ctx, where, [id], 'b.id DESC')).map((b) =>
	({ cells: [{ text: b.number || `#${b.id}`, href: `/p/${ID}/bill?id=${b.id}` }, day(`${b.due_on}T12:00:00Z`, 'UTC'), money(billTotal(b), cur(ctx.settings)), BILL_WORDS[b.status]] }));

export async function supplierPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id') ?? 0;
	const s = await ctx.db.get<Supplier>(`SELECT * FROM ${SU} WHERE id = ?`, id);
	if (!s) return {
		title: 'Supplier',
		blocks: [tabs('suppliers'), { type: 'notice', tone: 'error', title: 'There is no such supplier.', action: { label: 'All suppliers', href: `/p/${ID}/suppliers` } }]
	};
	const c = cur(ctx.settings);
	const co = s.company_id ? await ctx.core.use<{ id: number; name: string } | null>('crm', 'company', { id: s.company_id }) : null;
	const docs = await ctx.db.all<{ id: number; name: string; added_at: string }>(`SELECT id, name, added_at FROM ${DO} WHERE supplier_id = ? ORDER BY id DESC`, id);
	const subs = await ctx.db.all<Subrental>(`SELECT * FROM ${SR} WHERE supplier_id = ? ORDER BY id DESC LIMIT 50`, id);
	const orders = await ctx.db.all<Order & { part: number }>(`SELECT o.*, CASE WHEN ${PART} THEN 1 ELSE 0 END AS part FROM ${PO} o WHERE o.supplier_id = ? ORDER BY o.id DESC LIMIT 50`, id);
	const subRows = [];
	for (const r of subs) subRows.push({
		cells: [
			{ text: subNumber(r.id), href: `/p/${ID}/subrental?id=${r.id}` }, `${r.qty} × ${await gearName(ctx.db, r.model_id, r.option_id)}`,
			span(r.start_at, r.end_at, ctx.zone), money(r.cost_cents, c), { text: SUB_STATUS_WORDS[r.status], tone: SUB_TONE[r.status] }
		]
	});
	const orderRows = [];
	for (const o of orders) orderRows.push({
		cells: [
			{ text: o.number, href: `/p/${ID}/order?id=${o.id}` }, day(o.created_at, ctx.zone), money((await orderTotals(ctx.db, o)).total, c),
			{ text: orderWords(o), tone: PO_TONE[o.status] }
		]
	});
	const blocks: Block[] = [
		tabs('suppliers'),
		{
			type: 'facts',
			items: [
				{ label: 'Contact', value: s.contact || 'None' }, { label: 'Email', value: s.email || 'None' },
				{ label: 'Phone', value: s.phone || 'None' }, { label: 'Terms', value: payWords(s.pay_days) },
				...(s.company_id ? [{ label: 'CRM company', value: co ? co.name : 'Not in the CRM (or the CRM isn’t installed)' }] : []),
				{ label: 'In use', value: s.active ? 'Yes' : 'No' }
			]
		},
		...(s.terms ? [{ type: 'text' as const, text: s.terms }] : []),
		...(co ? [{ type: 'links' as const, style: 'plain' as const, items: [{ label: `Open ${co.name} in the CRM`, href: `/p/crm/company?id=${co.id}` }] }] : []),
		{ type: 'table', caption: 'Subrentals from them', columns: ['Number', 'Gear', 'Dates', 'Cost', 'Status'], rows: subRows, empty: 'None yet.' },
		{ type: 'table', caption: 'Purchase orders', columns: ['Number', 'Date', 'Total', 'Status'], rows: orderRows, empty: 'None yet.' },
		{ type: 'table', caption: 'Bills from them', columns: ['Number', 'Pay by', 'Total', 'Status'], rows: await billRows(ctx, 'b.supplier_id = ?', id), empty: 'None yet.' },
		...(s.active ? [{ type: 'links' as const, items: [{ label: 'Write a bill down', href: `/p/${ID}/add-bill?supplier=${id}` }] }] : []),
		{
			type: 'section', id: 'docs', title: 'Their documents', blocks: [
				{
					type: 'table', caption: 'Documents (price lists, rental terms, insurance)', columns: ['Name', 'Added'], empty: 'None yet.',
					rows: docs.map((d) =>
						({
							cells: [{ text: d.name, href: `/p/${ID}/files/doc?id=${d.id}` }, day(d.added_at, ctx.zone)],
							actions: [{ label: 'Remove', action: 'removeDoc', values: { id: d.id }, confirm: `Remove ${d.name} for good?`, tone: 'danger' as const }]
						}))
				},
				{
					type: 'form', action: 'addDoc', submit: 'Add the document',
					fields: [
						{ name: 'supplier', label: '', type: 'hidden', value: id },
						{ name: 'name', label: 'What it is', type: 'text', max: 120, required: true, hint: 'Like “2027 price list”.' },
						{ name: 'file', label: 'The file (PDF, JPEG or PNG)', type: 'file', accept: 'application/pdf,image/jpeg,image/png', required: true, hint: 'Up to 5 MB.' }
					]
				}
			]
		},
		{ type: 'fold', id: 'edit', title: 'Change their details', blocks: [{ type: 'form', action: 'saveSupplier', submit: 'Save', fields: await supplierFields(ctx, s) }] },
		{
			type: 'form', action: 'activeSupplier', submit: s.active ? 'Stop using this supplier' : 'Use this supplier again', tone: 'quiet',
			fields: [{ name: 'id', label: '', type: 'hidden', value: id }, { name: 'active', label: '', type: 'hidden', value: s.active ? 0 : 1 }]
		}
	];
	return { title: s.name, blocks };
}

export async function ordersPage(ctx: PageContext) {
	const c = cur(ctx.settings);
	const orders = await ctx.db.all<Order & { supplier: string; part: number }>(
		`SELECT o.*, s.name AS supplier, CASE WHEN ${PART} THEN 1 ELSE 0 END AS part FROM ${PO} o JOIN ${SU} s ON s.id = o.supplier_id ORDER BY o.id DESC LIMIT 200`
	);
	const rows = [];
	for (const o of orders) rows.push({
		cells: [
			{ text: o.number, href: `/p/${ID}/order?id=${o.id}` }, o.supplier, day(o.created_at, ctx.zone),
			money((await orderTotals(ctx.db, o)).total, c), { text: orderWords(o), tone: PO_TONE[o.status] }
		]
	});
	const sups = await suppliersList(ctx.db), booking = intOf(ctx.url.searchParams, 'booking');
	return {
		title: 'Purchase orders', intro: 'Orders to buy gear or pay a supplier. Receiving an order for gear adds it to the catalog in one step.',
		blocks: [
			tabs('orders'),
			{ type: 'table', caption: 'Purchase orders (the latest 200)', columns: ['Number', 'Supplier', 'Date', 'Total', 'Status'], tags: [1], rows, empty: 'No purchase orders yet.' },
			{
				type: 'section', id: 'new', title: booking ? `New purchase order for booking #${booking}` : 'New purchase order', blocks: sups.length
					? [{
						type: 'form', action: 'newOrder', submit: 'Start the order',
						fields: [
							...(booking ? [{ name: 'booking', label: '', type: 'hidden' as const, value: booking }] : []),
							{ name: 'supplier', label: 'Supplier', type: 'select', required: true, search: sups.length > 10, options: sups.map((s) => ({ value: s.id, label: s.name })) },
							{ name: 'note', label: 'Note on the order', type: 'textarea', max: 500, hint: 'Printed on the PDF: delivery address, what it is for.' }
						]
					}]
					: [{ type: 'notice', tone: 'info', title: 'Add a supplier first', action: { label: 'Add a supplier', href: `/p/${ID}/suppliers#add` } }]
			}
		]
	};
}

export async function orderPage(ctx: PageContext) {
	const id = intOf(ctx.url.searchParams, 'id') ?? 0;
	const o = await ctx.db.get<Order & { supplier: string }>(`SELECT o.*, s.name AS supplier FROM ${PO} o JOIN ${SU} s ON s.id = o.supplier_id WHERE o.id = ?`, id);
	if (!o) return {
		title: 'Purchase order',
		blocks: [tabs('orders'), { type: 'notice', tone: 'error', title: 'There is no such order.', action: { label: 'All purchase orders', href: `/p/${ID}/orders` } }]
	};
	const c = cur(ctx.settings);
	const t = await orderTotals(ctx.db, o);
	// Approved: still a draft, and locked.
	const draft = o.status === 'draft' && !o.approved_at,
		bills = await billRows(ctx, 'b.order_id = ?', id),
		part = o.status === 'sent' && t.lines.some((l) => Number(l.came) > 0),
		admin = ctx.staffRole === 'admin';
	const coming = o.status === 'draft' || o.status === 'sent' ? t.lines.filter((l) => l.model_id !== null && !l.received) : [], waits = ctx.settings.approve_orders === true && draft;
	// Only once a line names one: most orders are for nobody in particular.
	const counted = !!o.subrental_id || !!Number(o.repair);
	const named = t.lines.some((l) => l.booking_id !== null), pad = named ? [''] : [], asked = intOf(ctx.url.searchParams, 'booking');
	const forFields = (booking: number | undefined): FieldBlock[] => [
		{ name: 'booking', label: 'For booking number', type: 'number', min: 1, value: booking, hint: 'With none, its cost counts toward no booking’s margin.' },
		{
			name: 'ours', label: 'What happens to it', type: 'select', value: '', hint: 'What stays yours isn’t charged to one booking.',
			options: [{ value: '', label: 'Gear stays ours, anything else is for this booking only' }, { value: 'no', label: 'For this booking only' }, { value: 'yes', label: 'Ours to keep' }]
		}
	];
	const blocks: Block[] = [
		tabs('orders'),
		{
			type: 'facts',
			items: [
				{
					label: 'Status',
					value: orderWords({ ...o, part: part ? 1 : 0 })
				}, { label: 'Supplier', value: o.supplier },
				{ label: 'Date', value: day(o.created_at, ctx.zone) },
				...(o.subrental_id ? [{ label: 'For subrental', value: subNumber(o.subrental_id) }] : [])
			]
		},
		{
			type: 'links', style: 'plain',
			items: [
				{ label: 'Download the order (PDF)', href: `/p/${ID}/files/po.pdf?id=${id}` },
				{ label: `Supplier: ${o.supplier}`, href: `/p/${ID}/supplier?id=${o.supplier_id}` },
				...(o.subrental_id ? [{ label: `Subrental ${subNumber(o.subrental_id)}`, href: `/p/${ID}/subrental?id=${o.subrental_id}` }] : [])
			]
		},
		...(o.note ? [{ type: 'text' as const, text: o.note }] : []),
		{
			type: 'table', caption: 'Lines', columns: ['Item', 'Qty', 'Unit price', 'Amount', 'Into the catalog', ...(named ? ['For'] : [])], empty: 'No lines yet.',
			rows: t.lines.map((l, i) =>
				({
					cells: [l.description, l.qty, money(l.unit_cents, c), money(t.amounts[i], c), l.model_id === null
						? 'Not gear' : l.received ? { text: 'Added', tone: 'ok' as const } : Number(l.came) ? { text: `${l.came} of ${l.qty} came`, tone: 'warn' as const } : 'When received',
					...(named ? [l.booking_id ? { text: bookingRef(ctx.terms, l.booking_id), href: `/bookings/${l.booking_id}`, note: Number(l.ours) ? 'Ours to keep' : 'Its cost' } : 'None'] : [])],
					actions: draft ? [{ label: 'Remove', action: 'removeLine', values: { id: l.id, order: id }, tone: 'danger' as const }] : undefined
				})),
			foot: [['Subtotal', '', '', money(t.subtotal, c), '', ...pad], ...(t.tax ? [['Tax', '', '', money(t.tax, c), '', ...pad]] : []), ['Total', '', '', money(t.total, c), '', ...pad]]
		}
	];
	if (draft)
		blocks.push({
			type: 'section', id: 'line', title: 'Add a line', blocks: [{
				type: 'form', action: 'addLine', submit: 'Add the line', fields: [
					{ name: 'order', label: '', type: 'hidden', value: id },
					{
						name: 'gear', label: 'Gear', type: 'select', search: true, options: await gearChoices(ctx.db, { counted: true }),
						hint: 'Leave it on Choose… for something that isn’t gear (a service, a subrental’s bill).'
					},
					{ name: 'description', label: 'What it is', type: 'text', max: 200, hint: 'For gear: optional, the gear’s name is used.' },
					{ name: 'qty', label: 'How many', type: 'number', required: true, min: 1, max: 10000, value: 1 },
					{ name: 'unit', label: `Price of one (${c})`, type: 'text', required: true },
					...(counted ? [] : forFields(asked ?? (t.lines.at(-1)?.booking_id || undefined)))
				]
			}]
		});
	if (t.lines.length && !counted && o.status !== 'cancelled') blocks.push({
		type: 'fold', id: 'for', title: 'Which booking a line is for', note: named ? undefined : 'None yet', blocks: [{
			type: 'form', action: 'lineFor', submit: 'Save', fields: [
				{ name: 'order', label: '', type: 'hidden', value: id },
				{ name: 'line', label: 'Line', type: 'select', required: true, value: t.lines.length === 1 ? t.lines[0].id : undefined, options: t.lines.map((l) => ({ value: l.id, label: l.description })) },
				...forFields(asked ?? undefined)
			]
		}]
	});
	if (waits && t.lines.length && !admin) blocks.push({ type: 'notice', tone: 'info', title: 'An administrator approves it next', text: 'Then it can be sent.' });
	const acts: Array<{ action: string; submit: string; tone?: 'danger' | 'quiet' }> = [];
	if (draft && admin && t.lines.length) acts.push({ action: 'approve', submit: 'Approve it', ...(waits ? {} : { tone: 'quiet' as const }) });
	if (o.status === 'draft' && !waits) acts.push({ action: 'send', submit: 'Mark it sent' });
	if (coming.length && !waits) acts.push({ action: 'receive', submit: part ? 'The rest arrived: add it to the catalog' : 'It arrived: add the gear to the catalog' });
	if ((o.status === 'sent' && !part) || o.status === 'received') acts.push({ action: 'pay', submit: 'Mark it paid' });
	if (part) acts.push({ action: 'close', submit: 'The rest isn’t coming', tone: 'quiet' });
	if (o.status === 'draft' && o.approved_at && admin) acts.push({ action: 'reopen', submit: 'Open it again to change it', tone: 'quiet' });
	if (bills.length) blocks.push({ type: 'table', caption: 'Bills for it', columns: ['Number', 'Pay by', 'Total', 'Status'], rows: bills });
	else if (o.status === 'sent' || o.status === 'received') blocks.push({ type: 'links', items: [{ label: 'Write down its bill', href: `/p/${ID}/add-bill?order=${id}` }] });
	if (coming.length && !waits && coming.reduce((n, l) => n + Number(l.qty) - Number(l.came), 0) > 1) blocks.push({
		type: 'fold', id: 'part', title: 'Only part of it came', note: 'Say how many', blocks: [{
			type: 'form', action: 'receive', submit: 'Add what came to the catalog', fields: [
				{ name: 'id', label: '', type: 'hidden', value: id }, { name: 'part', label: '', type: 'hidden', value: 'yes' },
				...coming.map((l) =>
					({ name: `came_${l.id}`, label: l.description, type: 'number' as const, min: 0, max: Number(l.qty) - Number(l.came), value: 0, hint: `${Number(l.qty) - Number(l.came)} still to come.` }))
			]
		}]
	});
	if ((o.status === 'draft' || o.status === 'sent') && !part) acts.push({ action: 'cancelOrder', submit: 'Cancel this order', tone: 'danger' });
	for (const a of acts) blocks.push({ type: 'form', action: a.action, submit: a.submit, tone: a.tone, fields: [{ name: 'id', label: '', type: 'hidden', value: id }] });
	return { title: `Purchase order ${o.number}`, up: { label: 'Purchase orders', href: `/p/${ID}/orders` }, blocks };
}
