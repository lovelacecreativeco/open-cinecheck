// Projects in the reports (opencinecheck.com/docs/plugins/dashboards): what they cost, and what each brings in once its bookings are invoiced.
import type { Dimension, Figure, Report } from '../../lib/plugin-api.ts';
import { leadFrom, namesFrom, span } from '../../lib/figure-names.ts';

/** What figures can be told apart by. A booking leads to its project, so a project has everything its bookings have. */
export const dimensions: Dimension[] = [
	{
		key: 'project', label: 'Project', through: 'booking',
		lead: leadFrom('SELECT booking_id AS id, project_id AS v FROM p_projects_jobs WHERE booking_id IN (?)'),
		names: namesFrom('SELECT id, name AS label FROM p_projects_projects WHERE id IN (?)', (id) => `/p/projects/project?id=${id}`)
	},
	{
		key: 'project_type', label: 'Project type', through: 'project',
		lead: leadFrom('SELECT id, type AS v FROM p_projects_projects WHERE id IN (?)'),
		names: async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: k }]))
	},
	{ key: 'service', label: 'Service', names: async (_, keys) => Object.fromEntries(keys.map((k) => [k, { label: k }])) },
	{ key: 'driver', label: 'Driver', permission: 'staff', names: namesFrom('SELECT id, name AS label FROM staff WHERE id IN (?)') }
];
/** What it counts. */
export const figures: Figure[] = [
	{ key: 'costs', section: 'profit', label: 'Project costs', about: 'Costs written on projects in these days.', unit: 'money', good: 'down', counts: 'cost', by: ['project', 'borrower', 'booking'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; cents: number; project_id: number; borrower_id: number | null }>(
			'SELECT c.created_at AS at, c.cents, c.project_id, p.borrower_id FROM p_projects_costs c JOIN p_projects_projects p ON p.id = c.project_id WHERE c.created_at >= ? AND c.created_at < ?',
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cents), in: { project: r.project_id, borrower: r.borrower_id, booking: null } })) },
	{ key: 'service_cost', section: 'profit', label: 'Service costs', about: 'What the services added to projects in these days cost you: crew, operators, a technician.', unit: 'money', good: 'down', counts: 'cost', by: [
		'project', 'borrower', 'booking', 'service'
	], load: async (ctx) =>
		(await ctx.db.all<{ at: string; cents: number; project_id: number; borrower_id: number | null; booking_id: number | null; name: string }>(
			'SELECT s.created_at AS at, s.qty * s.cost_cents AS cents, s.project_id, p.borrower_id, s.booking_id, s.name FROM p_projects_service_lines s JOIN p_projects_projects p ON p.id = s.project_id WHERE s.created_at >= ? AND s.created_at < ?',
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cents), in: { project: r.project_id, borrower: r.borrower_id, booking: r.booking_id, service: r.name } })) },
	{ key: 'delivery_cost', section: 'profit', label: 'Delivery costs', about: 'What deliveries and collections in these days cost. Cancelled ones aren’t in it.', unit: 'money', good: 'down', counts: 'cost', by: ['booking', 'driver'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; cents: number; booking_id: number; driver_id: number | null }>(
			`SELECT starts_at AS at, cost_cents AS cents, booking_id, driver_id FROM p_projects_deliveries WHERE status <> 'cancelled' AND starts_at >= ? AND starts_at < ?`,
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cents), in: { booking: r.booking_id, driver: r.driver_id } })) },
	{ key: 'service_sales', section: 'sales', label: 'Services sold', about: 'Services added to projects in these days, at what you charge for them.', unit: 'money', good: 'up', by: [
		'project', 'borrower', 'booking', 'service'
	], load: async (ctx) =>
		(await ctx.db.all<{ at: string; cents: number; project_id: number; borrower_id: number | null; booking_id: number | null; name: string }>(
			'SELECT s.created_at AS at, s.qty * s.rate_cents AS cents, s.project_id, p.borrower_id, s.booking_id, s.name FROM p_projects_service_lines s JOIN p_projects_projects p ON p.id = s.project_id WHERE s.created_at >= ? AND s.created_at < ?',
			...span(ctx)
		)).map((r) => ({ at: r.at, value: Number(r.cents), in: { project: r.project_id, borrower: r.borrower_id, booking: r.booking_id, service: r.name } })) },
	{ key: 'started', section: 'bookings', label: 'New projects', about: 'Projects made in these days.', good: 'up', by: ['project', 'borrower'], load: async (ctx) =>
		(await ctx.db.all<{ id: number; at: string; borrower_id: number | null }>(
			'SELECT id, created_at AS at, borrower_id FROM p_projects_projects WHERE created_at >= ? AND created_at < ?', ...span(ctx)
		)).map((r) => ({ at: r.at, value: 1, in: { project: r.id, borrower: r.borrower_id } })) },
	{ key: 'deliveries', section: 'bookings', label: 'Deliveries and collections', about: 'Runs planned or done in these days.', by: ['booking', 'driver', 'weekday', 'hour'], load: async (ctx) =>
		(await ctx.db.all<{ at: string; booking_id: number; driver_id: number | null }>(
			`SELECT starts_at AS at, booking_id, driver_id FROM p_projects_deliveries WHERE status <> 'cancelled' AND starts_at >= ? AND starts_at < ?`,
			...span(ctx)
		)).map((r) => ({ at: r.at, value: 1, in: { booking: r.booking_id, driver: r.driver_id } })) }
];
/** Its reports. */
export const reports: Report[] = [
	{ key: 'profit', section: 'profit', title: 'By project', about: 'Which projects are worth doing: what each brought in, cost and left.', words: 'job margin profitability events', figures: [
		'core.profit', 'core.income', 'costs', 'service_cost', 'delivery_cost'
	],
		parts: [
			{ title: 'Profit by project', figure: 'core.profit', by: 'project' },
			{ title: 'Margin by project', figure: 'core.margin', by: 'project' },
			{ title: 'Profit by project type', figure: 'core.profit', by: 'project_type' }
		] },
	{ key: 'projects', section: 'bookings', title: 'Projects and deliveries', about: 'New projects, the services on them, and the runs that were driven.', words: 'jobs transport drivers services crew', figures: [
		'started', 'deliveries', 'service_sales'
	],
		parts: [
			{ title: 'New projects by type', figure: 'started', by: 'project_type' },
			{ title: 'Runs by driver', figure: 'deliveries', by: 'driver' }, { title: 'Services sold', figure: 'service_sales', by: 'service' }
		] }
];
