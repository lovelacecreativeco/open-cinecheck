// The list of projects, a project with what can be done on it, a booking’s job, the day’s deliveries, and the services.
import type { Block, PageContext, PluginFileOut, PluginPage } from '../../lib/plugin-api.ts';
import { sayTerms, type Terms } from '../../lib/terms.ts';
import { cap, intOf, kept, lw, notice, parseWall, refuse, span, str, toDay, when, day, parseDay, timeOnly, namedBy } from '../kit.ts';
import {
	DELIVERY_KINDS, UNITS, lifecycle, lineCents, lockProblem, money, parseCents, perUnit, qtyText, serviceProblem, serviceWords, statusKey,
	statusMoveProblem
} from './rules.ts';
import {
	P, J, S, SL, D, C, type Project, type Service, type Line, type Delivery, statuses, types, getProject, jobOfBooking, deliveriesOf,
	currencyOf, lockedProject, createProject, attachJob, detachJob, makeJob, addServiceLine, addDelivery, changeDelivery, closeProject,
	reopenProject
} from './changes.ts';
import { bookingCell, companyNames, statusWords, driverField, deliveryForm, deliveryRows, projectPage } from './page.ts';

/** A message written with "booking" in the program's own word ("Checkout #12 is a job of this project now"). */
const say = (ctx: { terms: Record<string, string> }, m: string) =>
	sayTerms(m, { booking: ctx.terms.booking || 'Booking', bookings: ctx.terms.bookings || 'Bookings', gear: ctx.terms.gear || 'Gear' } satisfies Pick<Terms, 'booking' | 'bookings' | 'gear'>);

async function readDelivery(ctx: PageContext & { form: FormData }, bookingId: number) {
	const values = kept(ctx.form, ['booking', 'kind', 'address', 'start', 'end', 'driver', 'cost']);
	const r = await addDelivery(ctx, {
		bookingId, kind: str(ctx.form, 'kind', 20), address: str(ctx.form, 'address', 500), start: parseWall(str(ctx.form, 'start', 20), ctx.zone), end: parseWall(str(ctx.form, 'end', 20), ctx.zone),
		driverId: intOf(ctx.form, 'driver'), costCents: parseCents(str(ctx.form, 'cost', 20) || '0')
	});
	return r.ok ? { ok: true, message: 'Planned. It is on the run sheet for its day.' } : refuse(r.message, r.field, values);
}

const projectIdOf = (f: FormData) => intOf(f, 'id') ?? 0;

export const listPage: PluginPage = {
	async load(ctx) {
		const l = lifecycle(statuses(ctx.settings));
		const want = String(ctx.url.searchParams.get('status') ?? '');
		const filter = l.keys.includes(want) ? want : '';
		const rows = await ctx.db.all<Project & { jobs: number; first: string | null; last: string | null; borrower: string | null }>(
			`SELECT p.*, (SELECT count(*) FROM ${J} j WHERE j.project_id = p.id) AS jobs,
			        (SELECT min(b.pickup_at) FROM ${J} j JOIN bookings b ON b.id = j.booking_id WHERE j.project_id = p.id) AS first,
			        (SELECT max(b.return_at) FROM ${J} j JOIN bookings b ON b.id = j.booking_id WHERE j.project_id = p.id) AS last, br.name AS borrower
			 FROM ${P} p LEFT JOIN borrowers br ON br.id = p.borrower_id ${filter ? 'WHERE p.status = ?' : ''} ORDER BY p.id DESC LIMIT 300`,
			...(filter ? [filter] : [])
		);
		const byStatus = await ctx.db.all<{ status: string; n: number }>(`SELECT status, count(*) AS n FROM ${P} GROUP BY status`);
		const companies = await companyNames(ctx, [...new Set(rows.map((r) => r.company_id).filter((x): x is number => !!x))]);
		const crm = (await ctx.core.use<Array<{ id: number; name: string }>>('crm', 'companies', {}).catch(() => null)) ?? null;
		const blocks: Block[] = [
			// Once there are projects the form is below the list: its button sits at the top right.
			{ type: 'links', head: true, items: [{ label: 'Run sheet', href: '/p/projects/runs' }, ...(ctx.staffRole === 'admin' ? [{ label: 'Services', href: '/p/projects/services' }] : []), ...(rows.length ? [{ label: 'New project', href: '/p/projects#new', primary: true }] : [])] },
			{
				type: 'links', style: 'choices', label: 'Show',
				items: [
					{ label: 'All', href: '/p/projects', current: !filter, count: byStatus.reduce((t, c) => t + Number(c.n), 0) },
					...l.keys.map((k) => ({ label: l.labels[k], href: `/p/projects?status=${encodeURIComponent(k)}`, current: filter === k, count: Number(byStatus.find((c) => c.status === k)?.n ?? 0) }))
				]
			},
			{
				type: 'table', caption: filter ? `Projects: ${l.labels[filter]}` : 'Projects', columns: ['Project', 'Type', 'Customer', 'Status', 'Jobs', 'When'], tags: [1],
				empty: filter ? 'None with that status.' : 'No projects yet. Make the first one below.',
				rows: rows.map((r) => ({
					cells: [{ text: r.name, href: `/p/projects/project?id=${r.id}` }, r.type, [r.borrower, r.company_id ? companies.get(r.company_id) : null].filter(Boolean).join(' • ') || 'Not chosen',
						r.locked_at
							? { text: `${statusWords(r.status, ctx.settings)}, locked`, tone: 'ok' as const }
							: statusWords(r.status, ctx.settings), r.jobs, r.first && r.last ? span(r.first, r.last, ctx.zone) : 'No jobs yet']
				}))
			},
			{
				type: 'form', id: 'new', action: 'create', submit: 'Make the project', title: 'New project',
				fields: [
					{ name: 'name', label: 'Project name', type: 'text', max: 120, required: true, hint: 'Like “Harbor Lights feature”.' },
					{ name: 'type', label: 'Type', type: 'select', required: true, options: types(ctx.settings).map((t) => ({ value: t, label: t })) },
					{
						name: 'borrower',
						label: lw(ctx.terms.borrower, 'borrower') === 'customer' ? 'Customer' : `Customer (${lw(ctx.terms.borrower, 'borrower')})`,
						type: 'select', search: true, value: '',
						options: [...(await ctx.core.borrowers()).map((b) => ({ value: b.id, label: b.group_name ? `${b.name} (${b.group_name})` : b.name }))],
						hint: 'Who the jobs are booked for, usually.'
					},
					...(crm ? [{ name: 'company', label: 'Company', type: 'select' as const, value: '', options: [...crm.map((c) => ({ value: c.id, label: c.name }))] }] : []),
					{ name: 'location', label: 'Location', type: 'text', max: 200, hint: 'Where it shoots, or the main address.' },
					{ name: 'notes', label: 'Notes', type: 'textarea', max: 2000 }
				]
			}
		];
		return {
			title: 'Projects',
			intro: `A project groups ${lw(ctx.terms.bookings, 'bookings')} (jobs such as prep, shoot and wrap) for one ${lw(ctx.terms.borrower, 'customer')} or company, with deliveries, services and results.`,
			blocks
		};
	},
	actions: {
		async create(ctx) {
			const values = kept(ctx.form, ['name', 'type', 'borrower', 'company', 'location', 'notes']);
			const r = await createProject(ctx, {
				name: str(ctx.form, 'name', 120), type: str(ctx.form, 'type', 60), borrowerId: intOf(ctx.form, 'borrower'),
				companyId: intOf(ctx.form, 'company'), location: str(ctx.form, 'location', 200), notes: str(ctx.form, 'notes', 2000)
			});
			return r.ok ? { redirect: `/p/projects/project?id=${r.id}` } : refuse(r.message, r.field, values);
		}
	}
};

export const onePage: PluginPage = {
	record: { kind: 'project', name: 'A project', named: namedBy('p_projects_projects') },
	adminActions: ['reopen'],
	load: projectPage,
	actions: {
		async status(ctx) {
			const id = projectIdOf(ctx.form);
			return ctx.core.transaction(async () => {
				const p = await getProject(ctx.db, id);
				if (!p) return { ok: false, message: 'That project isn’t here any more.' };
				const to = statusKey(str(ctx.form, 'status', 60));
				const no = statusMoveProblem(p.status, to, statuses(ctx.settings), !!p.locked_at);
				if (no) return refuse(no, 'status');
				await ctx.db.run(`UPDATE ${P} SET status = ? WHERE id = ?`, to, id);
				await ctx.core.audit('project_status', 'project', id, { to });
				return { ok: true, message: `Now “${statusWords(to, ctx.settings)}”.` };
			});
		},
		async details(ctx) {
			const id = projectIdOf(ctx.form);
			const values = kept(ctx.form, ['name', 'type', 'borrower', 'company', 'location', 'notes']);
			const name = str(ctx.form, 'name', 120), type = str(ctx.form, 'type', 60);
			if (!name) return refuse('Name the project.', 'name', values);
			return ctx.core.transaction(async () => {
				const p = await getProject(ctx.db, id);
				if (!p) return { ok: false, message: 'That project isn’t here any more.' };
				if (p.locked_at) return { ok: false, message: lockProblem(p)! };
				if (type !== p.type && !types(ctx.settings).includes(type)) return refuse('Choose a type from the list.', 'type', values);
				const borrower = intOf(ctx.form, 'borrower');
				if (borrower !== null && !(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, borrower))) return refuse('Choose someone from the list.', 'borrower', values);
				const company = ctx.form.has('company') ? intOf(ctx.form, 'company') : p.company_id;
				await ctx.db.run(
					`UPDATE ${P} SET name = ?, type = ?, borrower_id = ?, company_id = ?, location = ?, notes = ? WHERE id = ?`, name, type,
					borrower, company, str(ctx.form, 'location', 200), str(ctx.form, 'notes', 2000), id
				);
				await ctx.core.audit('project_changed', 'project', id, {});
				return { ok: true, message: 'Saved.' };
			});
		},
		async makeJob(ctx) {
			const values = kept(ctx.form, ['name', 'borrower', 'pickup', 'return', 'gear', 'qty']);
			const borrower = intOf(ctx.form, 'borrower');
			if (!borrower) return refuse(`Choose the ${lw(ctx.terms.borrower, 'borrower')}.`, 'borrower', values);
			const pickup = parseWall(str(ctx.form, 'pickup', 20), ctx.zone), ret = parseWall(str(ctx.form, 'return', 20), ctx.zone);
			if (!pickup) return refuse('Enter the pick-up time.', 'pickup', values);
			if (!ret) return refuse('Enter the return time.', 'return', values);
			const g = /^([mk])(\d{1,9})$/.exec(str(ctx.form, 'gear', 20));
			if (!g) return refuse('Choose the gear to book.', 'gear', values);
			const qty = intOf(ctx.form, 'qty');
			if (!qty || qty > 999) return refuse('Write how many, from 1 to 999.', 'qty', values);
			const r = await makeJob(ctx, projectIdOf(ctx.form), {
				name: str(ctx.form, 'name', 60), borrowerId: borrower, pickupAt: pickup, returnAt: ret,
				lines: [g[1] === 'm' ? { modelId: Number(g[2]), qty } : { kitModelId: Number(g[2]), qty }]
			});
			return r.ok
				? {
					ok: true, message: `Job made: ${lw(ctx.terms.booking, 'booking')} #${r.bookingId}.`,
					action: { label: `Open ${lw(ctx.terms.booking, 'booking')} #${r.bookingId}`, href: `/bookings/${r.bookingId}` }
				}
				: { ok: false, message: say(ctx, r.message), values };
		},
		async attach(ctx) {
			const values = kept(ctx.form, ['booking', 'name']);
			const b = intOf(ctx.form, 'booking');
			if (!b) return refuse(`Write the ${lw(ctx.terms.booking, 'booking')}’s number.`, 'booking', values);
			const r = await attachJob(ctx, projectIdOf(ctx.form), b, str(ctx.form, 'name', 60));
			return r.ok ? { ...r, message: say(ctx, r.message) } : refuse(say(ctx, r.message), 'booking', values);
		},
		async detach(ctx) {
			const r = await detachJob(ctx, projectIdOf(ctx.form), intOf(ctx.form, 'booking') ?? 0);
			return { ...r, message: say(ctx, r.message) };
		},
		async addService(ctx) {
			const values = kept(ctx.form, ['service', 'on', 'qty']);
			const r = await addServiceLine(ctx, projectIdOf(ctx.form), { serviceId: intOf(ctx.form, 'service') ?? 0, bookingId: intOf(ctx.form, 'on'), qty: str(ctx.form, 'qty', 10) });
			return r.ok ? { ok: true, message: 'Service added.' } : refuse(r.message, r.field, values);
		},
		async removeService(ctx) {
			const id = projectIdOf(ctx.form);
			return ctx.core.transaction(async () => {
				const locked = await lockedProject(ctx.db, id);
				if (locked) return { ok: false, message: locked };
				const line = intOf(ctx.form, 'line') ?? 0, was = (await ctx.db.get<{ booking_id: number | null }>(`SELECT booking_id FROM ${SL} WHERE id = ? AND project_id = ?`, line, id))?.booking_id;
				const r = await ctx.db.run(`DELETE FROM ${SL} WHERE id = ? AND project_id = ?`, line, id);
				if (r.changes) await ctx.core.audit('project_service_removed', 'project', id, { line, ...(was ? { booking: Number(was) } : {}) });
				return r.changes ? { ok: true, message: 'Service removed.' } : { ok: false, message: 'That service isn’t on this project.' };
			});
		},
		async addDelivery(ctx) {
			const b = intOf(ctx.form, 'booking') ?? 0;
			if (!(await ctx.db.get(`SELECT 1 AS x FROM ${J} WHERE project_id = ? AND booking_id = ?`, projectIdOf(ctx.form), b))) return refuse('Choose one of this project’s jobs.', 'booking');
			return readDelivery(ctx, b);
		},
		deliveryDone: async (ctx) => changeDelivery(ctx, intOf(ctx.form, 'id') ?? 0, 'done'),
		deliveryRemove: async (ctx) => changeDelivery(ctx, intOf(ctx.form, 'id') ?? 0, 'cancelled'),
		async addCost(ctx) {
			const values = kept(ctx.form, ['label', 'amount']);
			const id = projectIdOf(ctx.form);
			const label = str(ctx.form, 'label', 120);
			if (!label) return refuse('Write what the cost was for.', 'label', values);
			const cents = parseCents(str(ctx.form, 'amount', 20));
			if (cents === null) return refuse('Write an amount, like 120.00.', 'amount', values);
			return ctx.core.transaction(async () => {
				const locked = await lockedProject(ctx.db, id);
				if (locked) return { ok: false, message: locked, values };
				const c = await ctx.db.run(`INSERT INTO ${C} (project_id, label, cents, created_at, created_by) VALUES (?, ?, ?, ?, ?)`, id, label, cents, ctx.now.toISOString(), ctx.staffId);
				await ctx.core.audit('project_cost_added', 'project', id, { cost: c.lastInsertRowid });
				return { ok: true, message: 'Cost added.' };
			});
		},
		async removeCost(ctx) {
			const id = projectIdOf(ctx.form);
			return ctx.core.transaction(async () => {
				const locked = await lockedProject(ctx.db, id);
				if (locked) return { ok: false, message: locked };
				const r = await ctx.db.run(`DELETE FROM ${C} WHERE id = ? AND project_id = ?`, intOf(ctx.form, 'cost') ?? 0, id);
				if (r.changes) await ctx.core.audit('project_cost_removed', 'project', id, {});
				return r.changes ? { ok: true, message: 'Cost removed.' } : { ok: false, message: 'That cost isn’t on this project.' };
			});
		},
		close: async (ctx) => closeProject(ctx, projectIdOf(ctx.form)),
		reopen: async (ctx) => reopenProject(ctx, projectIdOf(ctx.form))
	}
};

export const jobPage: PluginPage = {
	async load(ctx) {
		const bookingId = intOf(ctx.url.searchParams, 'booking') ?? 0;
		const b = await ctx.core.booking(bookingId);
		const word = lw(ctx.terms.booking, 'booking');
		if (!b) return { title: 'No such booking', blocks: [notice('error', `That ${word} isn’t here.`), { type: 'links', style: 'plain', items: [{ label: 'All projects', href: '/p/projects' }] }] };
		const job = await jobOfBooking(ctx.db, b.id);
		const currency = await currencyOf(ctx);
		const locked = !!job?.locked_at;
		const blocks: Block[] = [
			{
				type: 'links', style: 'plain',
				items: [{ label: `Back to ${word} #${b.id}`, href: `/bookings/${b.id}` }, ...(job ? [{ label: `Project: ${job.project}`, href: `/p/projects/project?id=${job.project_id}` }] : [])]
			},
			{
				type: 'facts',
				items: [
					{ label: cap(ctx.terms.borrower, 'Borrower'), value: b.borrower },
					{ label: 'Status', value: bookingCell(b.status).text },
					{ label: 'When', value: span(b.pickup_at, b.return_at, ctx.zone) },
					{ label: 'Project', value: job ? `${job.project} (job: ${job.name})` : 'None' }
				]
			}
		];
		if (locked) blocks.push(notice('warn', 'Its project is closed and locked', 'Nothing here can change until an administrator reopens the project.'));
		if (!job) {
			const open = await ctx.db.all<{ id: number; name: string }>(`SELECT id, name FROM ${P} WHERE locked_at IS NULL ORDER BY id DESC LIMIT 300`);
			blocks.push(open.length
				? {
					type: 'form', id: 'attach', title: 'Add it to a project', action: 'attach', submit: 'Add it to the project',
					fields: [
						{ name: 'booking', label: 'Booking', type: 'hidden', value: b.id },
						{ name: 'project', label: 'Project', type: 'select', required: true, search: true, options: open.map((p) => ({ value: p.id, label: p.name })) },
						{ name: 'name', label: 'Job name', type: 'text', max: 60, required: true, hint: 'Prep, Shoot, Wrap…' }
					]
				}
				: { type: 'notice', tone: 'info', title: 'No open projects', text: 'Make a project first.', action: { label: 'Open Projects', href: '/p/projects' } });
		}
		const lines = await ctx.db.all<Line>(`SELECT * FROM ${SL} WHERE booking_id = ? ORDER BY id`, b.id);
		blocks.push({
			type: 'section', id: 'services', title: 'Services on this job', blocks: [
				{
					type: 'table', caption: 'Services on this job', columns: ['Service', 'How many', 'Price'],
					empty: job ? 'None yet. Add them on the project’s page.' : 'Services belong to a project: add this booking to one first.',
					rows: lines.map((l) => ({ cells: [l.name, serviceWords(Number(qtyText(l.qty)), l.unit, l.rate_cents, currency), money(lineCents(l.qty, l.rate_cents), currency)] }))
				},
				...(lines.length
					? [{ type: 'text' as const, muted: true, text: 'With Pricing installed they go on this booking’s quote and invoice (made after they were added; Recalculate a draft).' }]
					: [])
			]
		});
		const ds = await deliveriesOf(ctx.db, [b.id]);
		blocks.push({
			type: 'section', id: 'deliveries', title: 'Delivery and collection', blocks: [
				{
					type: 'table', caption: 'Delivery and collection',
					columns: ['What', 'Job', 'Address', 'Window', 'Driver', 'Your cost', 'Status'], empty: 'None planned.',
					rows: deliveryRows(ds, ctx, () => `#${b.id}`, currency, () => locked)
				},
				...(locked || !['reserved', 'out'].includes(b.status)
					? []
					: [await deliveryForm(ctx, { name: 'booking', label: 'Booking', type: 'hidden', value: b.id }, { start: b.pickup_at, end: b.return_at })])
			]
		});
		return { title: `${cap(ctx.terms.booking, 'Booking')} #${b.id}: project, delivery and services`, blocks };
	},
	actions: {
		async attach(ctx) {
			const values = kept(ctx.form, ['project', 'name']);
			const project = intOf(ctx.form, 'project');
			if (!project) return refuse('Choose a project.', 'project', values);
			const r = await attachJob(ctx, project, intOf(ctx.form, 'booking') ?? 0, str(ctx.form, 'name', 60));
			return r.ok ? r : refuse(r.message, 'project', values);
		},
		addDelivery: async (ctx) => readDelivery(ctx, intOf(ctx.form, 'booking') ?? 0),
		deliveryDone: async (ctx) => changeDelivery(ctx, intOf(ctx.form, 'id') ?? 0, 'done'),
		deliveryRemove: async (ctx) => changeDelivery(ctx, intOf(ctx.form, 'id') ?? 0, 'cancelled')
	}
};

/** The deliveries and collections of the day an address asks for (`?day=`, `?driver=`), in time order. */
async function runsOn(ctx: PageContext) {
	const start = parseDay(String(ctx.url.searchParams.get('day') ?? ''), ctx.zone) ?? parseDay(toDay(ctx.now, ctx.zone), ctx.zone)!,
		next = parseDay(toDay(new Date(start.getTime() + 36 * 3600_000), ctx.zone), ctx.zone)!,
		driver = intOf(ctx.url.searchParams, 'driver');
	const rows = await ctx.db.all<Delivery & { b_status: string; pickup_at: string; return_at: string; borrower: string; job: string | null; project: string | null; project_id: number | null }>(
		`SELECT d.*, s.name AS driver, b.status AS b_status, b.pickup_at, b.return_at, br.name AS borrower, j.name AS job, p.name AS project, p.id AS project_id
		 FROM ${D} d JOIN bookings b ON b.id = d.booking_id JOIN borrowers br ON br.id = b.borrower_id LEFT JOIN staff s ON s.id = d.driver_id
		 LEFT JOIN ${J} j ON j.booking_id = d.booking_id LEFT JOIN ${P} p ON p.id = j.project_id
		 WHERE d.status <> 'cancelled' AND d.starts_at < ? AND d.ends_at > ? ${driver ? 'AND d.driver_id = ?' : ''} ORDER BY d.starts_at, d.id`,
		next.toISOString(), start.toISOString(), ...(driver ? [driver] : [])
	);
	const who = driver ? rows[0]?.driver ?? (await ctx.core.staff()).find((s) => s.id === driver)?.name ?? '' : '';
	return { start, next, driver, rows, who };
}
/** The run sheet to take along: a box to tick, when, where and for whom. */
export async function runSheetPdf(ctx: PageContext): Promise<PluginFileOut> {
	const { start, rows, who } = await runsOn(ctx), on = toDay(start, ctx.zone);
	const r = await ctx.core.document({
		kind: 'run-sheet', title: 'Run sheet', number: day(start, ctx.zone),
		...(who ? { parties: [{ label: 'Driver', lines: [who] }] } : {}),
		facts: [{ label: 'Stops', value: String(rows.length) }, { label: 'Printed', value: when(ctx.now, ctx.zone) }],
		...(rows.length
			? {
				table: {
					columns: [
						{ label: '', check: true, width: 0.3 }, { label: 'Window', width: 1.7 }, { label: 'What', width: 0.9 }, { label: cap(ctx.terms.booking, 'Booking'), width: 1.9 }, { label: 'Address', width: 2.2 },
						...(who ? [] : [{ label: 'Driver', width: 1.1 }])
					],
					rows: rows.map((d) => [
						'', `${timeOnly(d.starts_at, ctx.zone)} to ${timeOnly(d.ends_at, ctx.zone)}`, `${DELIVERY_KINDS[d.kind as 'delivery'] ?? d.kind}${d.status === 'done' ? ' (done)' : ''}`,
						`#${d.booking_id} ${d.borrower}${d.project ? ` (${d.project}: ${d.job})` : ''}`, d.address, ...(who ? [] : [d.driver ?? 'Not chosen'])
					])
				}
			}
			: { intro: 'Nothing to deliver or collect this day.' })
	});
	return r.ok ? { filename: `run-sheet-${on}.pdf`, type: 'application/pdf', body: r.pdf } : { filename: 'run-sheet-not-made.txt', type: 'text/plain', body: r.message };
}

export const runsPage: PluginPage = {
	async load(ctx) {
		const { start, next, driver, rows, who } = await runsOn(ctx), dayText = toDay(start, ctx.zone);
		const prev = parseDay(toDay(new Date(start.getTime() - 12 * 3600_000), ctx.zone), ctx.zone)!;
		const off = rows.filter((r) => r.b_status === 'cancelled' || new Date(r.starts_at) < new Date(r.pickup_at) || new Date(r.ends_at) > new Date(r.return_at));
		const blocks: Block[] = [
			{ type: 'links', style: 'plain', items: [{ label: 'All projects', href: '/p/projects' }] },
			{
				type: 'links', style: 'choices', label: 'Day',
				items: [
					{ label: 'Day before', href: `/p/projects/runs?day=${toDay(prev, ctx.zone)}${driver ? `&driver=${driver}` : ''}` },
					{ label: 'Today', href: '/p/projects/runs', current: dayText === toDay(ctx.now, ctx.zone) && !driver },
					{ label: 'Day after', href: `/p/projects/runs?day=${toDay(next, ctx.zone)}${driver ? `&driver=${driver}` : ''}` }
				]
			},
			{ type: 'form', method: 'get', inline: true, action: 'show', submit: 'Show', tone: 'quiet', fields: [{ name: 'day', label: 'Day', type: 'date', value: dayText }, await driverField(ctx, driver ?? '')] }
		];
		if (off.length) blocks.push({
			type: 'notice', tone: 'warn',
			title: `${off.length} ${off.length === 1 ? 'run no longer fits its booking' : 'runs no longer fit their bookings'}`,
			text: 'The booking was cancelled or its times moved. Remove the run, or plan it again inside the booking’s times.',
			items: off.map((r) => `${DELIVERY_KINDS[r.kind as 'delivery']} for #${r.booking_id}: ${span(r.starts_at, r.ends_at, ctx.zone)}`)
		});
		blocks.push({
			type: 'section', paper: true, title: `Run sheet, ${day(start, ctx.zone)}`, blocks: [
				{ type: 'heading', text: `Run sheet, ${day(start, ctx.zone)}${who ? `: ${who}` : ''}` },
				{
					type: 'table', caption: `Run sheet, ${day(start, ctx.zone)}`, columns: ['Window', 'What', cap(ctx.terms.booking, 'Booking'), 'Customer', 'Address', 'Driver', 'Status'],
					empty: 'Nothing to deliver or collect this day.',
					rows: rows.map((r) => ({
						cells: [
							`${timeOnly(r.starts_at, ctx.zone)} to ${timeOnly(r.ends_at, ctx.zone)}`, DELIVERY_KINDS[r.kind as 'delivery'] ?? r.kind,
							{ text: `#${r.booking_id}${r.project ? ` (${r.project}: ${r.job})` : ''}`, href: `/bookings/${r.booking_id}` },
							r.borrower, r.address, r.driver ?? 'Not chosen',
							r.status === 'done' ? { text: 'Done', tone: 'ok' as const } : { text: 'Planned', tone: 'info' as const }
						],
						actions: r.status === 'planned' ? [{ label: 'Mark done', action: 'deliveryDone', values: { id: r.id } }] : []
					}))
				},
				{ type: 'links', items: [{ label: 'Print the run sheet', href: `/p/projects/files/runs.pdf?day=${dayText}${driver ? `&driver=${driver}` : ''}&view=1`, print: true }] }
			]
		});
		return { title: 'Run sheet', intro: 'Deliveries and collections in time order, for one day.', blocks };
	},
	actions: {
		deliveryDone: async (ctx) => changeDelivery(ctx, intOf(ctx.form, 'id') ?? 0, 'done')
	}
};

export const servicesPage: PluginPage = {
	admin: true,
	async load(ctx) {
		const currency = await currencyOf(ctx);
		const list = await ctx.db.all<Service>(`SELECT * FROM ${S} ORDER BY active DESC, lower(name)`);
		const unitOptions = Object.keys(UNITS).map((u) => ({ value: u, label: perUnit(u) }));
		const blocks: Block[] = [
			{ type: 'links', style: 'plain', items: [{ label: 'All projects', href: '/p/projects' }] },
			{
				type: 'table', caption: 'Services', columns: ['Service', 'Priced', 'Price', 'Your cost', 'Status'], empty: 'No services yet. Add the first below.',
				rows: list.map((s) => ({
					cells: [
						s.name, perUnit(s.unit), money(s.rate_cents, currency), money(s.cost_cents, currency),
						s.active ? { text: 'Offered', tone: 'ok' as const } : { text: 'Not offered', tone: 'info' as const }
					],
					actions: [{ label: s.active ? 'Stop offering it' : 'Offer it again', action: 'toggle', values: { id: s.id } }]
				}))
			},
			{
				type: 'form', id: 'add', action: 'add', submit: 'Add the service', title: 'Add a service',
				fields: [
					{ name: 'name', label: 'Name', type: 'text', max: 100, required: true, hint: 'Like “Technician day”, “Delivery”, “Setup”.' },
					{ name: 'unit', label: 'Priced', type: 'select', required: true, value: 'day', options: unitOptions },
					{ name: 'rate', label: `Price (${currency})`, type: 'text', required: true, hint: `What the ${lw(ctx.terms.borrower, 'customer')} pays for one, like 350.00.` },
					{
						name: 'cost', label: `Your cost (${currency})`, type: 'text', required: true, value: '0.00',
						hint: `What one costs you (a freelancer’s fee): counted in job results, never shown to the ${lw(ctx.terms.borrower, 'customer')}.`
					}
				]
			}
		];
		if (list.length)
			blocks.push({
				type: 'fold', id: 'change', title: 'Change a price', note: 'Lines already added keep their price', blocks: [{
					type: 'form', action: 'change', submit: 'Save the price', fields: [
						{ name: 'id', label: 'Service', type: 'select', required: true, options: list.map((s) => ({ value: s.id, label: s.name })) },
						{ name: 'rate', label: `Price (${currency})`, type: 'text', required: true },
						{ name: 'cost', label: `Your cost (${currency})`, type: 'text', required: true }
					]
				}]
			});
		return { title: 'Services', intro: 'Billable work that isn’t gear. Added to a project or one of its jobs; with Pricing, a job’s services go on its quote and invoice.', blocks };
	},
	actions: {
		async add(ctx) {
			const values = kept(ctx.form, ['name', 'unit', 'rate', 'cost']);
			const input = {
				name: str(ctx.form, 'name', 100), unit: str(ctx.form, 'unit', 10), rateCents: parseCents(str(ctx.form, 'rate', 20)),
				costCents: parseCents(str(ctx.form, 'cost', 20) || '0')
			};
			const no = serviceProblem(input);
			if (no) return refuse(no.message, no.field, values);
			return ctx.core.transaction(async () => {
				if (await ctx.db.get(`SELECT 1 AS x FROM ${S} WHERE lower(name) = lower(?)`, input.name)) return refuse(
					'There’s a service with that name already. Change its price instead.', 'name', values
				);
				const r = await ctx.db.run(
					`INSERT INTO ${S} (name, unit, rate_cents, cost_cents, active, created_at) VALUES (?, ?, ?, ?, 1, ?)`, input.name, input.unit,
					input.rateCents, input.costCents, ctx.now.toISOString()
				);
				await ctx.core.audit('project_service_defined', 'service', r.lastInsertRowid, {});
				return { ok: true, message: `${input.name} added.` };
			});
		},
		async change(ctx) {
			const values = kept(ctx.form, ['id', 'rate', 'cost']);
			const rate = parseCents(str(ctx.form, 'rate', 20)), cost = parseCents(str(ctx.form, 'cost', 20));
			if (rate === null) return refuse('Write the price, like 350.00.', 'rate', values);
			if (cost === null) return refuse('Write what it costs you, like 200.00 (0 if nothing).', 'cost', values);
			const id = intOf(ctx.form, 'id') ?? 0;
			const r = await ctx.db.run(`UPDATE ${S} SET rate_cents = ?, cost_cents = ? WHERE id = ?`, rate, cost, id);
			if (!r.changes) return refuse('Choose a service from the list.', 'id', values);
			await ctx.core.audit('project_service_priced', 'service', id, {});
			return { ok: true, message: 'Price saved. Lines already on projects keep the price they were added at.' };
		},
		async toggle(ctx) {
			const id = intOf(ctx.form, 'id') ?? 0;
			const r = await ctx.db.run(`UPDATE ${S} SET active = 1 - active WHERE id = ?`, id);
			return r.changes ? { ok: true, message: 'Saved.' } : { ok: false, message: 'That service isn’t here.' };
		}
	}
};
