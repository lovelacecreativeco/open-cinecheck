// The CRM's widgets for Home: what was noted last and who is new.
import type { HomeWidget, WidgetContext } from '../../lib/plugin-api.ts';
import { listOf } from '../home-kit.ts';
import { day, toDay, when } from '../kit.ts';

const deals = async (ctx: WidgetContext, title: string, where: string, args: Array<string | number>, order: string, empty: string) => {
	const rows = await ctx.db.all<{ id: number; name: string; stage: string; value_cents: number; close_on: string | null; company: string | null }>(
		`SELECT d.id, d.name, s.name AS stage, d.value_cents, d.close_on, co.name AS company FROM p_crm_deals d JOIN p_crm_stages s ON s.id = d.stage_id AND s.kind = 'open' LEFT JOIN p_crm_companies co ON co.id = d.company_id WHERE ${where} ORDER BY ${order} LIMIT ?`,
		...args, ctx.rows
	);
	const total = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM p_crm_deals d JOIN p_crm_stages s ON s.id = d.stage_id AND s.kind = 'open' WHERE ${where}`, ...args))?.n ?? 0);
	return listOf(
		ctx, title,
		rows.map((r) => ({ text: r.name, href: `/p/crm/deal?id=${r.id}`, note: [r.company, r.stage, r.close_on ? `by ${day(`${r.close_on}T12:00:00Z`, 'UTC')}` : ''].filter(Boolean).join(', ') })),
		{ empty, all: '/p/crm/deals', total }
	);
};
export const homeWidgets: HomeWidget[] = [
	{
		key: 'my_deals', title: 'My deals', about: 'The open deals you look after, the one to be decided soonest first.',
		group: 'communication', icon: 'swap',
		load: (ctx) => deals(ctx, 'My deals', 'd.owner_id = ?', [ctx.staffId], 'd.close_on IS NULL, d.close_on, d.id', 'You look after no open deals.')
	},
	{
		key: 'late_deals', title: 'Deals to ask about',
		about: 'Open deals whose day of decision has passed, or that stood still for two weeks.', group: 'communication', icon: 'clock',
		load: (ctx) =>
			deals(
				ctx, 'Deals to ask about', '(d.close_on < ? OR d.stage_at < ?)',
				[toDay(ctx.now, ctx.zone), new Date(ctx.now.getTime() - 14 * 86_400_000).toISOString()], 'd.stage_at, d.id', 'Nothing stands still.'
			)
	},
	{ key: 'notes', title: 'Latest CRM notes', about: 'What anybody wrote on a company or a contact, newest first.', group: 'communication', icon: 'chat', async load(ctx) {
		const rows = await ctx.db.all<{ body: string; at: string; company_id: number | null; contact_id: number | null; name: string }>(
			`SELECT n.body, n.at, n.company_id, n.contact_id, coalesce(co.name, c.name) AS name FROM p_crm_notes n LEFT JOIN p_crm_companies co ON co.id = n.company_id LEFT JOIN p_crm_contacts c ON c.id = n.contact_id ORDER BY n.id DESC LIMIT ?`,
			ctx.rows
		);
		return {
			rows: rows.map((r) =>
				({
					text: r.name, href: r.company_id ? `/p/crm/company?id=${r.company_id}` : `/p/crm/contact?id=${r.contact_id}`,
					note: `${r.body.replace(/\s+/g, ' ').slice(0, 90)} (${when(r.at, ctx.zone)})`
				})),
			empty: 'No notes yet.', links: [{ label: 'View all', href: '/p/crm' }]
		};
	} },
	{ key: 'companies', title: 'New companies', about: 'The companies added last.', group: 'communication', icon: 'people', sizes: ['third', 'half'], async load(ctx) {
		const rows = await ctx.db.all<{ id: number; name: string; created_at: string }>('SELECT id, name, created_at FROM p_crm_companies ORDER BY id DESC LIMIT ?', ctx.rows);
		return listOf(
			ctx, 'New companies',
			rows.map((r) => ({ text: r.name, href: `/p/crm/company?id=${r.id}`, note: `since ${day(r.created_at, ctx.zone)}` })),
			{ empty: 'No companies yet.', all: '/p/crm', total: 0 }
		);
	} }
];
