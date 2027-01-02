// Subrentals and suppliers in the reports (opencinecheck.com/docs/plugins/dashboards): what gear rented in cost, what owners get, what was ordered.
import type { Dimension, Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { namesFrom, span } from '../../lib/figure-names.ts';
import { parseDay, toDay } from '../kit.ts';
import { billRest, billsWhere } from './bills.ts';
import { orderedForJobs } from './costs.ts';

const inHere = (ctx: FigureContext) => String(ctx.settings.currency ?? 'USD').toUpperCase();
/** Orders with what they come to before tax. */
const orders = (ctx: FigureContext, where: string, at: string, ...args: string[]) => ctx.db.all<{ id: number; supplier_id: number; model_id: number | null; at: string; cents: number }>(
	`SELECT o.id, o.supplier_id, l.model_id, ${at} AS at, l.qty * l.unit_cents AS cents FROM p_supply_orders o JOIN p_supply_order_lines l ON l.order_id = o.id WHERE o.status <> 'cancelled' AND ${where}`, ...args);
const orderRow = (o: { id: number; supplier_id: number; model_id: number | null; cents: number }) => ({ value: Number(o.cents), in: { order: o.id, supplier: o.supplier_id, model: o.model_id } });

/** What these figures can be told apart by. */
export const dimensions: Dimension[] = [
	{ key: 'supplier', label: 'Supplier', names: namesFrom('SELECT id, name AS label FROM p_supply_suppliers WHERE id IN (?)') },
	{ key: 'order', label: 'Purchase order', names: namesFrom('SELECT id, number AS label FROM p_supply_orders WHERE id IN (?)', (id) => `/p/supply/order?id=${id}`) },
	{ key: 'owner', label: 'Owner', names: async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: k }])) }
];
/** What it counts. */
export const figures: Figure[] = [
	{ key: 'subrental_cost', section: 'purchases', label: 'Gear rented in', about: 'What subrentals cost, on the day each begins. Cancelled ones aren’t in it.', unit: 'money', good: 'down', counts: 'cost', by: ['booking', 'supplier', 'model'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; cost_cents: number; booking_id: number | null; supplier_id: number; model_id: number }>(
			`SELECT start_at AS at, cost_cents, booking_id, supplier_id, model_id FROM p_supply_subrentals WHERE status <> 'cancelled' AND start_at >= ? AND start_at < ?`,
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cost_cents), in: { booking: r.booking_id, supplier: r.supplier_id, model: r.model_id } })) },
	{ key: 'owner_share', section: 'purchases', label: 'Owners’ share', about: 'What the owners of consigned gear earned from invoices issued in these days.', unit: 'money', counts: 'cost', by: ['booking', 'owner'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; share_cents: number; booking_id: number | null; owner: string }>(
			'SELECT at, share_cents, booking_id, owner FROM p_supply_consign_owed WHERE currency = ? AND at >= ? AND at < ?', inHere(ctx),
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.share_cents), in: { booking: r.booking_id, owner: r.owner } })) },
	{
		key: 'job_orders', section: 'purchases', label: 'Ordered for jobs', about: 'Things ordered for one booking and used up on it, on the day the order was sent: its bills, or what was ordered until they come. Before tax. Gear from the catalog isn’t in it.',
		unit: 'money', good: 'down', counts: 'cost', by: ['booking', 'supplier', 'order'],
		load: async (ctx) => (await orderedForJobs(ctx, ...span(ctx))).map((x) =>
			({ at: x.order.sent_at!, value: x.cents, in: { booking: x.line.booking_id, supplier: x.order.supplier_id, order: x.order.id } }))
	},
	{ key: 'ordered', section: 'purchases', label: 'Ordered', about: 'Purchase orders sent in these days, before tax: gear you bought, and subrentals that have an order.', unit: 'money', by: ['order', 'supplier', 'model'], load: async (ctx) =>
		(await orders(ctx, 'o.sent_at >= ? AND o.sent_at < ?', 'o.sent_at', ...span(ctx))).map((o) => ({ at: o.at, ...orderRow(o) })) },
	{
		key: 'to_pay', section: 'purchases', label: 'To pay now', about: 'Orders that came in, have no bill yet and aren’t marked as paid, before tax.',
		unit: 'money', now: true, by: ['order', 'supplier', 'model'],
		load: async (ctx) => (await orders(ctx, `o.status = 'received' AND NOT EXISTS (SELECT 1 FROM p_supply_bills b WHERE b.order_id = o.id AND b.status <> 'void')`, 'o.received_at')).map(orderRow)
	},
	{
		key: 'bills_open', section: 'purchases', label: 'Bills to pay now', about: 'What is left to pay on bills from suppliers that were approved, with tax.', unit: 'money', now: true, by: ['supplier', 'order'],
		load: async (ctx) => (await billsWhere(ctx, `b.status = 'open'`)).map((b) => ({ value: billRest(b), in: { supplier: b.supplier_id, order: b.order_id } }))
	},
	{
		key: 'billed', section: 'purchases', label: 'Billed by suppliers', about: 'Bills by the date on them, before tax. Drafts and voided ones aren’t in it. It isn’t taken off profit, which counts subrentals, repairs, what was ordered for a job, and gear, each where it is written down.', unit: 'money', by: ['supplier', 'order'],
		load: async (ctx) => {
			// Whole days: the last one is the day the moment before the end is in.
			const [a, b] = span(ctx), from = toDay(new Date(a), ctx.zone), to = toDay(new Date(Date.parse(b) - 1), ctx.zone);
			return (await billsWhere(ctx, `b.status IN ('open', 'paid') AND b.billed_on >= ? AND b.billed_on <= ?`, [from, to])).map((b) =>
				({ at: parseDay(b.billed_on, ctx.zone)!.toISOString(), value: b.net_cents, in: { supplier: b.supplier_id, order: b.order_id } }));
		}
	},
	{
		key: 'coming', section: 'purchases', label: 'On order now', about: 'Orders that were sent and haven’t come in, before tax.',
		unit: 'money', now: true, by: ['order', 'supplier', 'model'],
		load: async (ctx) => (await orders(ctx, `o.status = 'sent'`, 'o.sent_at')).map(orderRow)
	}
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'purchases', section: 'purchases', title: 'Overview', about: 'What was ordered, from whom, and what still has to be paid.', words: 'spend expenses bills vendors suppliers', figures: [
		'ordered', 'coming', 'billed', 'bills_open', 'to_pay'
	],
		parts: [
			{ title: 'Ordered by supplier', figure: 'ordered', by: 'supplier' }, { title: 'Ordered by model', figure: 'ordered', by: 'model' },
			{ title: 'Bills to pay by supplier', figure: 'bills_open', by: 'supplier' }, { title: 'Not billed yet, by supplier', figure: 'to_pay', by: 'supplier' }
		] },
	{ key: 'subrentals', section: 'purchases', title: 'Gear rented in', about: 'What you rent from others most: what may be cheaper to own.', words: 'subrental subhire shortage buy or rent', figures: [
		'subrental_cost', 'owner_share', 'job_orders'
	],
		parts: [
			{ title: 'Rented in by model', figure: 'subrental_cost', by: 'model' },
			{ title: 'Rented in by supplier', figure: 'subrental_cost', by: 'supplier' },
			{ title: 'Share by owner', figure: 'owner_share', by: 'owner' }
		] }
];
