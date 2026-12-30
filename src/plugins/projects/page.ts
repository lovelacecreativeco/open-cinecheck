// A project’s own page.
import type { Block, FieldBlock, HookContext, PageContext } from '../../lib/plugin-api.ts';
import { STATUS_WORDS } from '../../lib/format.ts';
import { cap, intOf, lw, notice, span, toWall, when, day } from '../kit.ts';
import { DELIVERY_KINDS, lifecycle, lineCents, money, qtyText, serviceWords, type Results } from './rules.ts';
import {
	S, C, type Db, type Service, type Delivery, type Cost, statuses, types, getProject, jobsOf, linesOf, deliveriesOf, currencyOf,
	shownResults
} from './changes.ts';

/** A booking's state in a table, in the color it has everywhere. */
export const bookingCell = (status: string) => ({ text: STATUS_WORDS[status] ?? status, status });

export async function companyNames(ctx: Pick<HookContext, 'core'>, ids: number[]): Promise<Map<number, string>> {
	if (!ids.length) return new Map();
	const r = await ctx.core.use<Array<{ id: number; name: string }>>('crm', 'companies', { ids }).catch(() => null);
	return new Map((r ?? []).map((c) => [Number(c.id), c.name]));
}

function resultsBlocks(r: Results & { pricing?: boolean }, frozenAt: string | null, { zone, can }: Pick<PageContext, 'zone' | 'can'>): Block[] {
	const m = (c: number) => money(c, r.currency);
	// What a job costs can ask for a right of its own: then nothing here gives it away.
	if (!(r.permissions ?? []).every((p) => can?.(p))) return [notice('info', 'You may not see what these jobs cost', 'Whoever manages roles can let you.')];
	const missing = r.missing ?? [];
	const blocks: Block[] = [
		{
			type: 'stats',
			items: [
				{ label: 'Income', value: m(r.incomeCents) }, { label: 'Costs', value: m(r.costCents) },
				{ label: 'Margin', value: m(r.marginCents) },
				{ label: 'Margin share', value: r.marginPct === null ? (missing.length ? 'Not known yet' : 'No income yet') : `${r.marginPct}%` }
			]
		}
	];
	if (frozenAt) blocks.push(
		notice('info', `Frozen when it was closed, ${when(frozenAt, zone)}`, 'Invoices or costs added since don’t change these numbers. Reopen the project to work them out again.')
	);
	else if (r.estimated) blocks.push(notice('info', 'Includes estimates', 'A job with no invoice and no accepted quote counts what an invoice would come to now. Income is before tax.'));
	if (missing.length) blocks.push({
		type: 'notice', tone: 'warn', title: 'Not in it yet', text: 'The margin leaves these out:', items: missing.length > 12 ? [...missing.slice(0, 11), `and ${missing.length - 11} more`] : missing
	});
	if (r.pricing === false) blocks.push(notice('info', 'Pricing and invoices isn’t installed', 'Gear isn’t priced, so income is only the services. Install it to count rental and invoices.'));
	blocks.push(
		{
			type: 'table', caption: 'Income', columns: ['What', 'Amount'], empty: 'No income yet.',
			rows: r.income.map((x) => ({ cells: [x.label, m(x.cents)] })),
			foot: r.income.length ? [['Total income', m(r.incomeCents)]] : undefined
		},
		{
			type: 'table', caption: 'Costs', columns: ['What', 'Amount'], empty: 'No costs yet.',
			rows: r.costs.map((x) => ({ cells: [x.label, m(x.cents)] })), foot: r.costs.length ? [['Total costs', m(r.costCents)]] : undefined
		}
	);
	return blocks;
}

// ---- Page pieces ----

export const statusWords = (key: string, settings: Record<string, unknown>) => lifecycle(statuses(settings)).labels[key] ?? `${key} (no longer in the list)`;

async function gearOptions(db: Db) {
	const m = await db.all<{ id: number; name: string }>(`SELECT id, name FROM models ORDER BY lower(name) LIMIT 1000`);
	const k = await db.all<{ id: number; name: string }>(`SELECT id, name FROM kit_models ORDER BY lower(name) LIMIT 500`);
	return [...m.map((x) => ({ value: `m${x.id}`, label: x.name })), ...k.map((x) => ({ value: `k${x.id}`, label: `${x.name} (kit)` }))];
}

export async function driverField(ctx: Pick<HookContext, 'core'>, value: number | '' = ''): Promise<FieldBlock> {
	return {
		name: 'driver', label: 'Driver', type: 'select', value, hint: 'Someone on staff. A driver can’t have two windows at once.',
		options: [...(await ctx.core.staff()).map((s) => ({ value: s.id, label: s.name }))]
	};
}

export async function deliveryForm(ctx: PageContext, bookingField: FieldBlock, at?: { start: string; end: string }, extra: FieldBlock[] = []): Promise<Block> {
	return {
		type: 'form', id: 'delivery', action: 'addDelivery', submit: 'Plan it', title: 'Plan a delivery or collection',
		fields: [
			...extra,
			bookingField,
			{ name: 'kind', label: 'Delivery or collection', type: 'select', required: true, value: 'delivery', options: Object.entries(DELIVERY_KINDS).map(([value, label]) => ({ value, label })) },
			{ name: 'address', label: 'Address', type: 'textarea', max: 500, required: true, hint: 'Where the driver goes: street, city, and anything that helps (gate code, loading dock).' },
			{ name: 'start', label: 'Window starts', type: 'datetime', required: true, ...(at ? { value: toWall(new Date(at.start), ctx.zone) } : {}) },
			{
				name: 'end', label: 'Window ends', type: 'datetime', required: true,
				...(at ? { value: toWall(new Date(Math.min(new Date(at.start).getTime() + 2 * 3600_000, new Date(at.end).getTime())), ctx.zone) } : {}),
				hint: 'Inside the booking’s pick-up and return times.'
			},
			await driverField(ctx),
			{ name: 'cost', label: 'What it costs you', type: 'text', max: 20, value: '0.00', required: true, hint: 'Fuel, a van, a courier: counted in the job results. Like 40.00.' }
		]
	};
}

export function deliveryRows(ds: Delivery[], ctx: PageContext, jobName: (b: number) => string, currency: string, locked: (b: number) => boolean) {
	return ds.map((d) => ({
		cells: [
			DELIVERY_KINDS[d.kind as 'delivery'] ?? d.kind, { text: jobName(d.booking_id), href: `/bookings/${d.booking_id}` }, d.address,
			span(d.starts_at, d.ends_at, ctx.zone), d.driver ?? 'Not chosen', money(d.cost_cents, currency),
			d.status === 'done' ? { text: 'Done', tone: 'ok' as const } : { text: 'Planned', tone: 'info' as const }
		],
		actions: d.status === 'planned' && !locked(d.booking_id)
			? [
				{ label: 'Mark done', action: 'deliveryDone', values: { id: d.id } },
				{ label: 'Remove', action: 'deliveryRemove', values: { id: d.id }, confirm: `Remove this ${d.kind}?`, tone: 'danger' as const }
			]
			: []
	}));
}

async function serviceChoices(db: Db, currency: string) {
	return (await db.all<Service>(`SELECT * FROM ${S} WHERE active = 1 ORDER BY lower(name)`)).map((s) =>
		({ value: s.id, label: `${s.name} (${money(s.rate_cents, currency)} ${s.unit === 'each' ? 'each' : `a ${s.unit}`})` }));
}

export async function projectPage(ctx: PageContext): Promise<{ title: string; intro?: string; blocks: Block[] }> {
	const id = intOf(ctx.url.searchParams, 'id') ?? 0;
	const p = await getProject(ctx.db, id);
	const back: Block = { type: 'links', style: 'plain', items: [{ label: 'All projects', href: '/p/projects' }] };
	if (!p) return { title: 'No such project', blocks: [back, notice('error', 'That project isn’t here.', 'It may have been typed wrong. Open it from the list.')] };
	const currency = await currencyOf(ctx);
	const m = (c: number) => money(c, currency);
	const jobs = await jobsOf(ctx.db, p.id);
	const jobName = (b: number) => `${jobs.find((j) => j.booking_id === b)?.name ?? 'Job'} (#${b})`;
	const lines = await linesOf(ctx.db, p.id);
	const deliveries = await deliveriesOf(ctx.db, jobs.map((j) => j.booking_id));
	const costs = await ctx.db.all<Cost>(`SELECT * FROM ${C} WHERE project_id = ? ORDER BY id`, p.id);
	const locked = !!p.locked_at;
	const company = p.company_id ? (await companyNames(ctx, [p.company_id])).get(p.company_id) : undefined;
	const borrower = p.borrower_id ? (await ctx.db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, p.borrower_id))?.name : undefined;
	const blocks: Block[] = [back];
	if (locked) blocks.push({
		type: 'notice', tone: 'warn', title: `Closed and locked, ${when(p.locked_at!, ctx.zone)}`,
		text: `Its results are frozen. Its jobs’ gear and dates, services, deliveries and costs can’t change until an administrator reopens it.`
	});
	blocks.push({
		type: 'facts', items: [
			{ label: 'Status', value: statusWords(p.status, ctx.settings) },
			{ label: 'Type', value: p.type },
			{ label: 'Customer', value: borrower ?? 'Not chosen' },
			...(company ? [{ label: 'Company', value: company }] : []),
			{ label: 'Location', value: p.location || 'Not given' },
			{ label: 'Jobs', value: jobs.length }
		]
	});
	if (p.notes) blocks.push({ type: 'text', text: p.notes });

	// Status.
	if (!locked) {
		const l = lifecycle(statuses(ctx.settings));
		blocks.push({
			type: 'form', inline: true, id: 'status', action: 'status', submit: 'Change the status', title: 'Status',
			fields: [
				{ name: 'id', label: 'Project', type: 'hidden', value: p.id },
				{
					name: 'status', label: 'Status', type: 'select', required: true, value: p.status,
					options: l.keys.filter((k) => k !== l.closed).map((k) => ({ value: k, label: l.labels[k] })),
					hint: `“${l.labels[l.closed]}” is reached with Close and lock, below.`
				}
			]
		});
	}

	// Jobs.
	blocks.push({
		type: 'section', id: 'jobs', title: 'Jobs', blocks: [
			{
				type: 'table', caption: 'Jobs', columns: ['Job', cap(ctx.terms.booking, 'Booking'), cap(ctx.terms.borrower, 'Borrower'), 'Status', 'When', 'Delivery'],
				empty: `No jobs yet. Make one below, or add a ${lw(ctx.terms.booking, 'booking')} already made.`,
				rows: jobs.map((j) => ({
					cells: [{
						text: j.name, href: `/p/projects/job?booking=${j.booking_id}`
					}, { text: `#${j.booking_id}`, href: `/bookings/${j.booking_id}` }, j.borrower, bookingCell(j.status), span(j.pickup_at, j.return_at, ctx.zone),
						deliveries.filter((d) => d.booking_id === j.booking_id).map((d) => `${DELIVERY_KINDS[d.kind as 'delivery']}: ${day(d.starts_at, ctx.zone)}`).join(' • ') || 'None'],
					actions: locked
						? []
						: [{
							label: 'Take it off the project', action: 'detach', values: { id: p.id, booking: j.booking_id },
							confirm: `Take ${j.name} (#${j.booking_id}) off this project? The booking stays as it is.`, tone: 'danger' as const
						}]
				}))
			},
			...(locked ? [] : [
				{
					type: 'fold' as const, id: 'make', title: 'Make a job', note: `A new ${lw(ctx.terms.booking, 'booking')} for this project`, blocks: [{
						type: 'form' as const, action: 'makeJob', submit: 'Make the job',
						fields: [
							{ name: 'id', label: 'Project', type: 'hidden' as const, value: p.id },
							{ name: 'name', label: 'Job name', type: 'text' as const, max: 60, required: true, hint: 'Prep, Shoot, Wrap, Day 2…' },
							{
								name: 'borrower', label: cap(ctx.terms.borrower, 'Borrower'), type: 'select' as const, required: true, search: true,
								value: p.borrower_id ?? '',
								options: (await ctx.core.borrowers()).map((b) => ({ value: b.id, label: b.group_name ? `${b.name} (${b.group_name})` : b.name }))
							},
							{ name: 'pickup', label: 'Pick-up', type: 'datetime' as const, required: true },
							{ name: 'return', label: 'Return', type: 'datetime' as const, required: true },
							{
								name: 'gear', label: 'Gear', type: 'select' as const, required: true, search: true, options: await gearOptions(ctx.db),
								hint: `One model or kit to start with; add more on the ${lw(ctx.terms.booking, 'booking')}’s page.`
							},
							{ name: 'qty', label: 'How many', type: 'number' as const, required: true, value: 1, min: 1, max: 999 }
						]
					}]
				},
				{
					type: 'fold' as const, id: 'attach', title: `Add a ${lw(ctx.terms.booking, 'booking')} already made`, blocks: [{
						type: 'form' as const, action: 'attach', submit: 'Add it to the project',
						fields: [
							{ name: 'id', label: 'Project', type: 'hidden' as const, value: p.id },
							{ name: 'booking', label: `${cap(ctx.terms.booking, 'Booking')} number`, type: 'number' as const, required: true, min: 1 },
							{ name: 'name', label: 'Job name', type: 'text' as const, max: 60, required: true, hint: 'Prep, Shoot, Wrap…' }
						]
					}]
				}
			])
		]
	});

	// Services.
	const svc = await serviceChoices(ctx.db, currency);
	blocks.push({
		type: 'section', id: 'services', title: 'Services', note: 'Billable work that isn’t gear', blocks: [
			{
				type: 'table', caption: 'Services', columns: ['Service', 'On', 'How many', 'Price', 'Your cost'],
				empty: 'No services yet.',
				rows: lines.map((l) => ({
					cells: [
						l.name, l.booking_id ? jobName(l.booking_id) : 'The project',
						serviceWords(Number(qtyText(l.qty)), l.unit, l.rate_cents, currency), m(lineCents(l.qty, l.rate_cents)),
						m(lineCents(l.qty, l.cost_cents))
					],
					actions: locked ? [] : [{ label: 'Remove', action: 'removeService', values: { id: p.id, line: l.id }, confirm: `Remove ${l.name}?`, tone: 'danger' as const }]
				}))
			},
			...(locked ? [] : svc.length
				? [{
					type: 'form' as const, id: 'add-service', action: 'addService', submit: 'Add the service', title: 'Add a service',
					fields: [
						{ name: 'id', label: 'Project', type: 'hidden' as const, value: p.id },
						{ name: 'service', label: 'Service', type: 'select' as const, required: true, options: svc },
						{
							name: 'on', label: 'On', type: 'select' as const, required: true, value: 'project',
							options: [{ value: 'project', label: 'The project' }, ...jobs.filter((j) => j.status !== 'cancelled').map((j) => ({ value: j.booking_id, label: `${j.name} (#${j.booking_id})` }))],
							hint: 'On a job, it goes on that job’s quote and invoice (with Pricing).'
						},
						{ name: 'qty', label: 'How many', type: 'text' as const, max: 10, required: true, value: '1', hint: 'Hours and days may be halves, like 1.5.' }
					]
				}]
				: [notice('info', 'No services defined yet', ctx.staffRole === 'admin' ? 'Add them under Services: a technician day, a delivery, setup.' : 'An administrator adds them under Services.')])
		]
	});

	// Deliveries.
	const live = jobs.filter((j) => ['reserved', 'out'].includes(j.status));
	blocks.push({
		type: 'section', id: 'deliveries', title: 'Deliveries and collections', blocks: [
			{
				type: 'table', caption: 'Deliveries and collections',
				columns: ['What', 'Job', 'Address', 'Window', 'Driver', 'Your cost', 'Status'], empty: 'None planned.',
				rows: deliveryRows(deliveries, ctx, jobName, currency, () => locked)
			},
			...(locked || !live.length
				? []
				: [await deliveryForm(
					ctx,
					{ name: 'booking', label: 'Job', type: 'select', required: true, options: live.map((j) => ({ value: j.booking_id, label: `${j.name} (#${j.booking_id})` })) },
					undefined, [{ name: 'id', label: 'Project', type: 'hidden', value: p.id }]
				)]),
			{ type: 'links', style: 'plain', items: [{ label: 'Open the run sheet', href: '/p/projects/runs' }] }
		]
	});

	// Costs.
	blocks.push({
		type: 'section', id: 'costs', title: 'Other costs', note: 'Crew, transport, anything not above', blocks: [
			{
				type: 'table', caption: 'Other costs', columns: ['What', 'Amount'], empty: 'None yet.',
				rows: costs.map((c) =>
					({
						cells: [c.label, m(c.cents)],
						actions: locked ? [] : [{ label: 'Remove', action: 'removeCost', values: { id: p.id, cost: c.id }, confirm: `Remove “${c.label}”?`, tone: 'danger' as const }]
					}))
			},
			...(locked
				? []
				: [{
					type: 'form' as const, inline: true, id: 'add-cost', action: 'addCost', submit: 'Add the cost',
					fields: [
						{ name: 'id', label: 'Project', type: 'hidden' as const, value: p.id },
						{ name: 'label', label: 'What it was', type: 'text' as const, max: 120, required: true },
						{ name: 'amount', label: 'Amount', type: 'text' as const, max: 20, required: true, hint: 'Like 120.00.' }
					]
				}])
		]
	});

	// Results.
	const r = await shownResults(ctx, p);
	blocks.push({
		type: 'section', id: 'results', title: 'Job results',
		blocks: r ? resultsBlocks(r, p.locked_at, ctx) : [notice('error', 'The frozen results can’t be read.', 'Reopen the project to work them out again.')]
	});

	// Details, close, reopen.
	if (!locked) {
		const crm = (await ctx.core.use<Array<{ id: number; name: string }>>('crm', 'companies', {}).catch(() => null)) ?? null;
		blocks.push({
			type: 'fold', id: 'details', title: 'Change the details', blocks: [{
				type: 'form', action: 'details', submit: 'Save the details', fields: [
					{ name: 'id', label: 'Project', type: 'hidden', value: p.id },
					{ name: 'name', label: 'Project name', type: 'text', max: 120, required: true, value: p.name },
					{ name: 'type', label: 'Type', type: 'select', required: true, value: p.type, options: [...new Set([...types(ctx.settings), p.type])].map((t) => ({ value: t, label: t })) },
					{
						name: 'borrower',
						label: lw(ctx.terms.borrower, 'borrower') === 'customer' ? 'Customer' : `Customer (${lw(ctx.terms.borrower, 'borrower')})`,
						type: 'select', search: true, value: p.borrower_id ?? '',
						options: [...(await ctx.core.borrowers()).map((b) => ({ value: b.id, label: b.group_name ? `${b.name} (${b.group_name})` : b.name }))]
					},
					...(crm ? [{ name: 'company', label: 'Company', type: 'select' as const, value: p.company_id ?? '', options: [...crm.map((c) => ({ value: c.id, label: c.name }))] }] : []),
					{ name: 'location', label: 'Location', type: 'text', max: 200, value: p.location },
					{ name: 'notes', label: 'Notes', type: 'textarea', max: 2000, value: p.notes }
				]
			}]
		});
		blocks.push({ type: 'fold', id: 'close', title: 'Close and lock', note: 'Freezes the results', blocks: [
			{
				type: 'text',
				text: 'Closing freezes the job results as they are now and locks the jobs: their gear and dates, and the project’s services, deliveries and costs, can’t change. Only an administrator can reopen it.'
			},
			{ type: 'form', action: 'close', submit: 'Close and lock the project', fields: [{ name: 'id', label: 'Project', type: 'hidden', value: p.id }] }
		] });
	} else if (ctx.staffRole === 'admin') {
		blocks.push({
			type: 'form', id: 'reopen', action: 'reopen', submit: 'Reopen the project', title: 'Reopen', tone: 'quiet',
			fields: [{ name: 'id', label: 'Project', type: 'hidden', value: p.id }]
		});
	} else blocks.push({ type: 'text', muted: true, text: 'An administrator can reopen it.' });

	return { title: p.name, intro: `${p.type} • ${statusWords(p.status, ctx.settings)}`, blocks };
}
