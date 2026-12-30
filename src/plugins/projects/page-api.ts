// Projects, their jobs, services, costs and deliveries in the API (src/lib/page-api.ts): the same buttons as the pages.
import { listOf, nullable, S } from '../../lib/api-kit.ts';
import { centsBox, idBox, oneBox, textBox, timeBox, wholeBox, type PageApi } from '../../lib/page-api.ts';
import { DELIVERY_KINDS, UNITS } from './rules.ts';

const P = 'p_projects_projects', J = 'p_projects_jobs', D = 'p_projects_deliveries', KINDS = Object.keys(DELIVERY_KINDS), PLAN = ['planned', 'done', 'cancelled'];
const about = {
	type: textBox('type', 60, 'One of the types in the plugin’s settings.'), borrower_id: idBox('borrower'),
	company_id: idBox('company', 'A CRM company.'), location: textBox('location', 200), notes: textBox('notes', 2000)
};
const idOf = 'The project.';
export const pageApi: PageApi = {
	scope: 'projects',
	scopes: [
		{ key: 'projects:read', label: 'Read projects', hint: 'With their jobs, deliveries and services.', permission: 'projects.use' },
		{ key: 'projects:write', label: 'Make and change projects', hint: 'Their jobs, services, costs and deliveries, and closing one.', permission: 'projects.use' },
		{ key: 'projects:manage', label: 'Reopen closed projects', hint: 'Which were locked when they closed.', permission: 'projects.admin' }
	],
	records: [
		{
			schema: 'Project', word: 'project', table: P, path: '/projects',
			fields: {
				name: ['t.name', S.str], type: ['t.type', S.str], status: ['t.status', S.str], borrower_id: ['t.borrower_id', nullable(S.id)],
				company_id: ['t.company_id', nullable(S.id)], location: ['t.location', S.str], notes: ['t.notes', S.str],
				created_at: ['t.created_at', S.time], closed_at: ['t.locked_at', nullable(S.time)]
			},
			more: {
				fields: { jobs: listOf({ type: 'object', properties: { booking_id: S.id, name: S.str } }) },
				async read(ctx, rows) {
					const jobs = rows.length
						? await ctx.db.all<{ project_id: number; booking_id: number; name: string }>(
							`SELECT project_id, booking_id, name FROM ${J} WHERE project_id IN (${rows.map(() => '?').join(', ')}) ORDER BY id`,
							...rows.map((r) => r.id)
						)
						: [];
					for (const r of rows) r.jobs = jobs.filter((j) => Number(j.project_id) === r.id).map((j) => ({ booking_id: Number(j.booking_id), name: j.name }));
				}
			},
			list: {
				op: 'listProjects', summary: 'List projects',
				only: {
					status: { sql: 't.status = ?', param: { type: 'string', description: 'Only with this status, as `status` reads.' } },
					borrower_id: { sql: 't.borrower_id = ?', param: { type: 'integer', description: 'Only this borrower’s.' } }
				}
			},
			get: { op: 'getProject', summary: 'One project, with its jobs' }
		},
		{
			schema: 'Delivery', word: 'delivery', table: D, path: '/deliveries',
			fields: {
				booking_id: ['t.booking_id', S.id], kind: ['t.kind', { type: 'string', enum: KINDS }], address: ['t.address', S.str],
				starts_at: ['t.starts_at', S.time], ends_at: ['t.ends_at', S.time],
				driver_id: ['t.driver_id', { ...nullable(S.id), description: 'A member of staff.' }], cost_cents: ['t.cost_cents', S.int],
				status: ['t.status', { type: 'string', enum: PLAN }]
			},
			list: {
				op: 'listDeliveries', summary: 'List deliveries and collections',
				only: {
					booking_id: { sql: 't.booking_id = ?', param: { type: 'integer', description: 'Only this booking’s.' } },
					status: { sql: 't.status = ?', param: { type: 'string', values: PLAN, description: 'Only these.' } }
				}
			},
			get: { op: 'getDelivery', summary: 'One delivery' }
		},
		{
			schema: 'ProjectService', word: 'service', table: 'p_projects_services', path: '/project-services', where: 't.active = 1',
			fields: {
				name: ['t.name', S.str], unit: ['t.unit', { type: 'string', enum: Object.keys(UNITS) }], rate_cents: ['t.rate_cents', S.int]
			}, list: { op: 'listProjectServices', summary: 'List the services a project can have' }
		}
	],
	acts: [
		{
			op: 'createProject', path: '/projects', page: '', action: 'create', summary: 'Make a project',
			takes: { name: textBox('name', 120, '', true), ...about, type: { ...about.type, required: true } }, answers: 'Project', which: 'made'
		},
		{
			op: 'updateProject', method: 'PATCH', path: '/projects/{id}', page: 'project', action: 'details', id: 'id', idOf, summary: 'Change a project', description: 'What you leave out stays as it is.', takes: { name: textBox('name', 120), ...about }, answers: 'Project', undoes: true,
			fill: async (ctx, id) => (await ctx.db.get<Record<string, unknown>>(`SELECT name, type, borrower_id AS borrower, company_id AS company, location, notes FROM ${P} WHERE id = ?`, id ?? 0)) ?? {}
		},
		{
			op: 'setProjectStatus', path: '/projects/{id}/status', page: 'project', action: 'status', id: 'id', idOf,
			summary: 'Change a project’s status', takes: { status: textBox('status', 60, 'One of the statuses in the plugin’s settings.', true) },
			answers: 'Project', undoes: true
		},
		{
			op: 'addProjectJob', path: '/projects/{id}/jobs', page: 'project', action: 'makeJob', id: 'id', idOf, summary: 'Book gear for a project', description: 'A new booking, on the project from the start. Give a model or a kit model.', answers: 'Project',
			takes: {
				borrower_id: idBox('borrower', '', true), pickup_at: timeBox('pickup', '', true), return_at: timeBox('return', '', true),
				model_id: idBox('gear', '', false, 'm'), kit_model_id: idBox('gear', '', false, 'k'), qty: wholeBox('qty', 1, 999, '', true),
				name: textBox('name', 60, 'What the job is called: Prep, Shoot.')
			}
		},
		{
			op: 'attachBooking', path: '/projects/{id}/bookings', page: 'project', action: 'attach', id: 'id', idOf,
			summary: 'Put a booking on a project',
			takes: { booking_id: idBox('booking', '', true), name: textBox('name', 60, 'What the job is called: Prep, Shoot.') },
			answers: 'Project'
		},
		{
			op: 'detachBooking', path: '/projects/{id}/bookings/take-off', page: 'project', action: 'detach', id: 'id', idOf,
			summary: 'Take a booking off a project', description: 'The booking stays.', takes: { booking_id: idBox('booking', '', true) },
			answers: 'Project', undoes: true
		},
		{
			op: 'addProjectService', path: '/projects/{id}/services', page: 'project', action: 'addService', id: 'id', idOf,
			summary: 'Add a service to a project',
			takes: { service_id: idBox('service', '', true), qty: textBox('qty', 10, 'How many hours, days or pieces: 2 or 1.5.', true), booking_id: idBox('on', 'The job it is for.') }
		},
		{
			op: 'defineProjectService', path: '/project-services', page: 'services', action: 'add', summary: 'Add a service to the list',
			description: 'Something a project can be charged for: a technician’s day, a delivery.',
			takes: {
				name: textBox('name', 100, '', true), unit: oneBox('unit', Object.keys(UNITS), '', true),
				rate_cents: centsBox('rate', 'What the customer pays for one.', true), cost_cents: centsBox('cost', 'What one costs you.', true)
			},
			answers: 'ProjectService', which: 'made'
		},
		{
			op: 'priceProjectService', path: '/project-services/{id}/price', page: 'services', action: 'change', id: 'id', idOf: 'The service.',
			summary: 'Change a service’s price', description: 'Lines already on projects keep the price they were added at.',
			takes: { rate_cents: centsBox('rate', '', true), cost_cents: centsBox('cost', '', true) }, answers: 'ProjectService', undoes: true
		},
		{
			op: 'addProjectCost', path: '/projects/{id}/costs', page: 'project', action: 'addCost', id: 'id', idOf,
			summary: 'Write down a cost of a project',
			takes: { label: textBox('label', 120, 'What it was for.', true), amount_cents: centsBox('amount', '', true) }
		},
		{
			op: 'planDelivery', path: '/bookings/{id}/deliveries', page: 'job', action: 'addDelivery', id: 'booking', idOf: 'The booking.',
			summary: 'Plan a delivery or a collection', answers: 'Delivery', which: 'made',
			takes: {
				kind: oneBox('kind', KINDS, '', true), address: textBox('address', 500, '', true), starts_at: timeBox('start', '', true),
				ends_at: timeBox('end', '', true), driver_id: idBox('driver', 'A member of staff.'), cost_cents: centsBox('cost')
			}
		},
		{ op: 'finishDelivery', path: '/deliveries/{id}/done', page: 'job', action: 'deliveryDone', id: 'id', idOf: 'The delivery.', summary: 'Mark a delivery done', answers: 'Delivery', undoes: true },
		{
			op: 'cancelDelivery', path: '/deliveries/{id}/cancel', page: 'job', action: 'deliveryRemove', id: 'id', idOf: 'The delivery.',
			summary: 'Take a delivery off the plan', answers: 'Delivery', undoes: true
		},
		{
			op: 'closeProject', path: '/projects/{id}/close', page: 'project', action: 'close', id: 'id', idOf,
			summary: 'Close and lock a project', description: 'Its figures are kept as they are now.', answers: 'Project', undoes: true
		},
		{ op: 'reopenProject', path: '/projects/{id}/reopen', page: 'project', action: 'reopen', id: 'id', idOf, summary: 'Reopen a closed project', answers: 'Project', undoes: true }
	]
};
