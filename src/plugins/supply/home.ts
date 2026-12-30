// Suppliers' widgets for Home: orders on their way and hired gear to send back.
import type { HomeWidget } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { day, toDay, when } from '../kit.ts';
import { billsWhere } from './bills.ts';

export const homeWidgets: HomeWidget[] = [
	{ key: 'to_receive', title: 'Orders on their way', about: 'Purchase orders sent to a supplier that haven’t come in.', group: 'purchases', icon: 'box', async load(ctx) {
		const rows = await ctx.db.all<{ id: number; number: string; name: string; sent_at: string | null }>(
			`SELECT o.id, o.number, s.name, o.sent_at FROM p_supply_orders o JOIN p_supply_suppliers s ON s.id = o.supplier_id WHERE o.status = 'sent' ORDER BY o.sent_at, o.id LIMIT 500`
		);
		return listOf(
			ctx, 'Orders on their way',
			rows.map((r) => ({ ref: r.number, text: r.name, href: `/p/supply/order?id=${r.id}`, note: r.sent_at ? `sent ${day(r.sent_at, ctx.zone)}` : '' })),
			{ empty: 'No order is on its way.', all: '/p/supply/orders' }
		);
	} },
	{ key: 'to_pay', title: 'Bills to pay', about: 'What suppliers billed and what came in without a bill yet, the soonest due first.', group: 'purchases', icon: 'receipt', async load(ctx) {
		const rows = await ctx.db.all<{ id: number; number: string; name: string; received_at: string | null; pay_days: number }>(
			`SELECT o.id, o.number, s.name, o.received_at, s.pay_days FROM p_supply_orders o JOIN p_supply_suppliers s ON s.id = o.supplier_id WHERE o.status = 'received' AND NOT EXISTS (SELECT 1 FROM p_supply_bills b WHERE b.order_id = o.id AND b.status <> 'void') ORDER BY o.received_at, o.id LIMIT 500`
		);
		const today = toDay(ctx.now, ctx.zone), bills = (await billsWhere(ctx, `b.status = 'open'`)).map((b) => ({
			ref: b.number || `#${b.id}`, text: b.supplier, href: `/p/supply/bill?id=${b.id}`, note: `pay by ${day(`${b.due_on}T12:00:00Z`, 'UTC')}`, ...(b.due_on < today
				? { badge: { text: 'Late', tone: 'error' as const } }
				: {})
		}));
		return listOf(
			ctx, 'Bills to pay',
			[...bills, ...rows.map((r) =>
				({ ref: r.number, text: r.name, href: `/p/supply/order?id=${r.id}`, note: r.received_at ? `pay by ${day(new Date(+new Date(r.received_at) + Number(r.pay_days) * 864e5), ctx.zone)}` : '' }))],
			{ empty: 'Nothing to pay.', all: '/p/supply/bills' }
		);
	} },
	{ key: 'to_return', title: 'Hired gear to send back', about: 'Subrentals you have here, by the day their supplier wants them back.', group: 'purchases', icon: 'swap', async load(ctx) {
		const rows = await ctx.db.all<{ id: number; gear: string; name: string; qty: number; end_at: string }>(
			`SELECT r.id, m.name AS gear, s.name, r.qty, r.end_at FROM p_supply_subrentals r JOIN p_supply_suppliers s ON s.id = r.supplier_id JOIN models m ON m.id = r.model_id WHERE r.status = 'received' ORDER BY r.end_at, r.id LIMIT 500`
		);
		return listOf(
			ctx, 'Hired gear to send back',
			rows.map((r) =>
				({
					text: `${r.qty} × ${r.gear}`, href: `/p/supply/subrental?id=${r.id}`, note: `${r.name}, by ${when(r.end_at, ctx.zone)}`,
					...(r.end_at <= ctx.now.toISOString() ? { badge: { text: 'Late', tone: 'error' as const } } : {})
				})),
			{ empty: 'Nothing hired is here.', all: '/p/supply' }
		);
	} }
];
