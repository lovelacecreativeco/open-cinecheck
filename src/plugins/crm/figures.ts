// The CRM in the reports (opencinecheck.com/docs/plugins/dashboards): everything by company, and how often somebody was in touch.
import type { Dimension, Figure, FigureContext, Report } from '../../lib/plugin-api.ts';
import { leadFrom, namesFrom, span } from '../../lib/figure-names.ts';

const byPerson = leadFrom('SELECT borrower_id AS id, company_id AS v FROM p_crm_contacts WHERE borrower_id IN (?)');
// The company an invoice or a quote is made out to; without one, the company its customer works for.
const billed = (table: string, col: string, bills: string) =>
	leadFrom(
		`SELECT i.id, coalesce(b.company_id, c.company_id) AS v FROM ${table} i LEFT JOIN ${bills} b ON b.${col} = i.id LEFT JOIN p_crm_contacts c ON c.borrower_id = i.borrower_id WHERE i.id IN (?)`
	);
const byInvoice = billed('p_pricing_invoices', 'invoice_id', 'p_crm_bills'), byQuote = billed('p_pricing_quotes', 'quote_id', 'p_crm_quote_bills');
type DealRow = {
	id: number; value_cents: number; created_at: string; closed_at: string | null; stage_id: number; kind: string; company_id: number | null;
	owner_id: number | null; lost_reason: string
};
const deals = (ctx: FigureContext, where: string, args: readonly unknown[]) =>
	ctx.db.all<DealRow>(
		`SELECT d.id, d.value_cents, d.created_at, d.closed_at, d.stage_id, s.kind, d.company_id, d.owner_id, d.lost_reason FROM p_crm_deals d JOIN p_crm_stages s ON s.id = d.stage_id WHERE ${where}`,
		...args
	);
const closed = (ctx: FigureContext) => deals(ctx, "s.kind <> 'open' AND d.closed_at >= ? AND d.closed_at < ?", span(ctx));
const DEAL = ['deal_stage', 'company', 'staff'], dealIn = (d: DealRow) => ({ deal_stage: d.stage_id, company: d.company_id, staff: d.owner_id });
/** What figures can be told apart by. */
export const dimensions: Dimension[] = [
	{
		key: 'company', label: 'Company', through: ['invoice', 'quote', 'borrower'],
		lead: (ctx, keys, from) => (from === 'invoice' ? byInvoice : from === 'quote' ? byQuote : byPerson)(ctx, keys, from),
		names: namesFrom('SELECT id, name AS label FROM p_crm_companies WHERE id IN (?)', (id) => `/p/crm/company?id=${id}`)
	},
	{ key: 'deal_stage', label: 'Stage of the deal', names: namesFrom('SELECT id, name AS label FROM p_crm_stages WHERE id IN (?)') },
	{ key: 'lost_reason', label: 'Why it was lost', names: async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: k }])) }
];
/** What it counts. */
export const figures: Figure[] = [
	{
		key: 'new_companies', section: 'people', label: 'New companies', about: 'Added to the CRM in these days.', good: 'up', by: ['company'],
		load: async (ctx) =>
			(await ctx.db.all<{ id: number; at: string }>(
				'SELECT id, created_at AS at FROM p_crm_companies WHERE created_at >= ? AND created_at < ?', ...span(ctx)
			)).map((r) => ({ at: r.at, value: 1, in: { company: r.id } }))
	},
	{
		key: 'deals_open', section: 'sales', label: 'Open deals', about: 'Deals in an open stage, now.', now: true, by: DEAL,
		load: async (ctx) => (await deals(ctx, "s.kind = 'open'", [])).map((d) => ({ at: ctx.to.toISOString(), value: 1, in: dealIn(d) }))
	},
	{
		key: 'deals_value', section: 'sales', label: 'What open deals may bring', about: 'What was written on each open deal, added up, now.',
		unit: 'money', now: true, good: 'up', by: DEAL,
		load: async (ctx) => (await deals(ctx, "s.kind = 'open'", [])).map((d) => ({ at: ctx.to.toISOString(), value: Number(d.value_cents), in: dealIn(d) }))
	},
	{
		key: 'deals_new', section: 'sales', label: 'New deals', about: 'Added in these days.', good: 'up', by: [...DEAL, 'weekday'],
		load: async (ctx) => (await deals(ctx, 'd.created_at >= ? AND d.created_at < ?', span(ctx))).map((d) => ({ at: d.created_at, value: 1, in: dealIn(d) }))
	},
	{
		key: 'deals_won', section: 'sales', label: 'Deals won', about: 'Moved to a won stage in these days, and still there.', good: 'up',
		by: DEAL,
		load: async (ctx) => (await closed(ctx)).filter((d) => d.kind === 'won').map((d) => ({ at: d.closed_at!, value: 1, in: dealIn(d) }))
	},
	{
		key: 'deals_won_value', section: 'sales', label: 'What won deals bring',
		about: 'What was written on the deals won in these days. It isn’t money that came in: that is under Invoiced.', unit: 'money',
		good: 'up', by: DEAL,
		load: async (ctx) => (await closed(ctx)).filter((d) => d.kind === 'won').map((d) => ({ at: d.closed_at!, value: Number(d.value_cents), in: dealIn(d) }))
	},
	{
		key: 'win_rate', section: 'sales', label: 'Deals won, of those closed',
		about: 'Of the deals won or lost in these days, how many were won.', unit: 'percent', good: 'up', by: DEAL,
		load: async (ctx) => (await closed(ctx)).map((d) => ({ at: d.closed_at!, value: d.kind === 'won' ? 1 : 0, of: 1, in: dealIn(d) }))
	},
	{
		key: 'days_to_win', section: 'sales', label: 'Days until won', about: 'From added to won, on average, for deals won in these days.',
		unit: 'days', average: true, good: 'down', by: DEAL,
		load: async (ctx) =>
			(await closed(ctx)).filter((d) => d.kind === 'won').map((d) => ({ at: d.closed_at!, value: Math.max(0, Date.parse(d.closed_at!) - Date.parse(d.created_at)) / 864e5, of: 1, in: dealIn(d) }))
	},
	{
		key: 'deals_lost', section: 'sales', label: 'Deals lost', about: 'Moved to a lost stage in these days, and still there.', good: 'down',
		by: [...DEAL, 'lost_reason'],
		load: async (ctx) => (await closed(ctx)).filter((d) => d.kind === 'lost').map((d) => ({ at: d.closed_at!, value: 1, in: { ...dealIn(d), lost_reason: d.lost_reason || 'No reason given' } }))
	},
	{ key: 'notes', section: 'people', label: 'Notes in the CRM', about: 'Calls, meetings and emails written down on a company or a contact in these days.', by: ['company', 'staff', 'weekday'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; company_id: number | null; staff_id: number | null }>(
			'SELECT n.at, coalesce(n.company_id, c.company_id) AS company_id, n.staff_id FROM p_crm_notes n LEFT JOIN p_crm_contacts c ON c.id = n.contact_id WHERE n.at >= ? AND n.at < ?',
			...span(ctx)
		)).map((r) => ({ at: r.at, value: 1, in: { company: r.company_id, staff: r.staff_id } })) }
];
/** Its reports, and what it adds to others'. */
export const reports: Report[] = [
	{ key: 'companies', section: 'people', title: 'Companies', about: 'Which companies come, what they bring in, and who was in touch with them.', words: 'accounts clients crm contacts', figures: [
		'core.picked_up', 'pricing.invoiced', 'new_companies', 'notes'
	],
		parts: [
			{ title: 'Invoiced by company', figure: 'pricing.invoiced', by: 'company' },
			{ title: 'Picked up by company', figure: 'core.picked_up', by: 'company' },
			{ title: 'Owed by company', figure: 'pricing.owed', by: 'company' }, { title: 'Notes by staff member', figure: 'notes', by: 'staff' }
		] },
	{ key: 'deals', section: 'sales', title: 'Deals', about: 'What is being talked about, what came of it, and why the rest was lost.', words: 'pipeline opportunities leads funnel win', figures: [
		'deals_value', 'deals_open', 'deals_new', 'deals_won', 'deals_won_value', 'win_rate', 'days_to_win'
	],
		parts: [
			{ title: 'What open deals may bring, by stage', figure: 'deals_value', by: 'deal_stage' },
			{ title: 'Won by staff member', figure: 'deals_won_value', by: 'staff' },
			{ title: 'Won by company', figure: 'deals_won_value', by: 'company' },
			{ title: 'Why deals were lost', figure: 'deals_lost', by: 'lost_reason' }
		] },
	{ key: 'sales', section: 'sales', of: 'pricing.sales', title: '', about: '', figures: [], parts: [{ title: 'Invoiced by company', figure: 'pricing.invoiced', by: 'company' }] },
	{ key: 'quotes', section: 'sales', of: 'pricing.quotes', title: '', about: '', figures: [], parts: [{ title: 'Accepted by company', figure: 'pricing.accepted', by: 'company' }] },
	{ key: 'owed', section: 'money', of: 'pricing.owed', title: '', about: '', figures: [], parts: [{ title: 'Owed by company', figure: 'pricing.owed', by: 'company' }] },
	{ key: 'profit', section: 'profit', of: 'core.profit', title: '', about: '', figures: [], parts: [{ title: 'Profit by company', figure: 'core.profit', by: 'company' }] }
];
