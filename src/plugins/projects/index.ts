// Projects: several bookings ("jobs": prep, shoot, wrap) for one customer or company, with a type and a status
// lifecycle administrators set; deliveries and collections with an address, a window and a driver, and a day's run
// sheet; billable services (a technician day, delivery) on a job or the project, which Pricing puts on the job's
// quote and invoice through the core's `extraCharges` hook; and job results, income against costs. Close and lock
// freezes the results and refuses changes to the jobs' gear and dates (the core's `beforeBookingChange` hook) until an
// administrator reopens it. Other plugins' costs on a job (a subrental) come in through the core's `bookingCosts`.
// The rules are pure in rules.ts.
import type { BusyTime, Plugin } from '../../lib/plugin-api.ts';
import { mig, span, keptBy } from '../kit.ts';
import { projectColumn } from './columns.ts';
import { DEFAULT_STATUSES, DEFAULT_TYPES, DELIVERY_KINDS, asCharge, driverClash, lifecycle } from './rules.ts';
import { fault, listOf, mayAll, notFound, nullable, ok, S as Shape } from '../../lib/api-kit.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';
import { dimensions, figures, reports } from './figures.ts';
import { P, J, S, SL, D, C, type Line, statuses, getProject, jobOfBooking, deliveriesOf, currencyOf, shownResults, bookingSums } from './changes.ts';
import { statusWords } from './page.ts';
import { listPage, onePage, jobPage, runSheetPdf, runsPage, servicesPage } from './pages.ts';

export {
	liveResults, createProject, attachJob, detachJob, makeJob, addServiceLine, addDelivery, closeProject, reopenProject
} from './changes.ts';

export const projects: Plugin = withPageApi({
	id: 'projects',
	name: 'Projects and jobs',
	description: 'Group several bookings (prep, shoot, wrap) into one project for a customer, with deliveries and collections, billable services and job results.',
	version: 1,
	category: 'Business',
	bestFor: ['rental'],
	worksWith: [
		{ id: 'pricing', line: 'a project’s rental total from your prices' }, { id: 'crm', line: 'a project shows its company' },
		{ id: 'calendar', line: 'deliveries and collections show on the week' }
	],
	icon: 'film',
	adds: [
		'Projects with a type and a status list you set, grouping bookings as jobs',
		'Deliveries and collections with an address, a window and a driver; a printable run sheet per day',
		'Services (a technician day, delivery) priced on quotes and invoices with Pricing',
		'Job results: income against costs; Close and lock freezes them'
	],
	settings: [
		{
			key: 'statuses', label: 'Statuses, in order', type: 'textarea', maxLength: 1500, default: DEFAULT_STATUSES.join('\n'),
			hint: 'One a line. A new project starts on the first; the last is the closed one, reached only with Close and lock.'
		},
		{ key: 'types', label: 'Project types', type: 'textarea', maxLength: 1500, default: DEFAULT_TYPES.join('\n'), hint: 'One a line.' }
	],
	migrations: [
		mig('001_projects', `CREATE TABLE ${P} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL, borrower_id INTEGER REFERENCES borrowers(id), company_id INTEGER,
   location TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_by INTEGER, locked_at TEXT, locked_by INTEGER, frozen TEXT, status_before TEXT);
CREATE TABLE ${J} (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES ${P}(id), booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id), name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX ${J}_project ON ${J}(project_id);
CREATE TABLE ${S} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL CHECK (unit IN ('hour', 'day', 'each')), rate_cents INTEGER NOT NULL, cost_cents INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE ${SL} (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES ${P}(id), booking_id INTEGER REFERENCES bookings(id), service_id INTEGER REFERENCES ${S}(id), name TEXT NOT NULL, unit TEXT NOT NULL,
   qty INTEGER NOT NULL, rate_cents INTEGER NOT NULL, cost_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, created_by INTEGER);
CREATE INDEX ${SL}_project ON ${SL}(project_id);
CREATE INDEX ${SL}_booking ON ${SL}(booking_id);
CREATE TABLE ${D} (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id), kind TEXT NOT NULL CHECK (kind IN ('delivery', 'collection')), address TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
   driver_id INTEGER REFERENCES staff(id), cost_cents INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done', 'cancelled')), created_at TEXT NOT NULL, created_by INTEGER, done_at TEXT);
CREATE INDEX ${D}_booking ON ${D}(booking_id);
CREATE INDEX ${D}_starts ON ${D}(starts_at);
CREATE TABLE ${C} (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES ${P}(id), label TEXT NOT NULL, cents INTEGER NOT NULL, created_at TEXT NOT NULL, created_by INTEGER);
CREATE INDEX ${C}_project ON ${C}(project_id)`)
	],
	menu: [
		{
			label: 'Projects', href: '/p/projects', group: 'planning', icon: 'film', everyday: true,
			sub: [{ label: 'Run sheet', href: '/p/projects/runs' }, { label: 'Services', href: '/p/projects/services' }]
		}
	],
	events: [
		{ type: 'delivery_done', label: 'A delivery or collection is done (Projects and jobs plugin)', actions: ['project_delivery_done'], about: 'booking' },
		{ type: 'delivery_removed', label: 'A delivery or collection is removed (Projects and jobs plugin)', actions: ['project_delivery_removed'], about: 'booking' },
		{ type: 'cost_removed', label: 'A cost is taken off a project (Projects and jobs plugin)', actions: ['project_cost_removed'], about: 'project' },
		{ type: 'service_removed', label: 'A service is taken off a project (Projects and jobs plugin)', actions: ['project_service_removed'], about: 'project' },
		{ type: 'closed', label: 'A project is closed and locked', actions: ['project_closed'], about: 'project' },
		{ type: 'reopened', label: 'A closed project is reopened', actions: ['project_reopened'], about: 'project' },
		{ type: 'created', label: 'A project is made (Projects and jobs plugin)', actions: ['project_created'], about: 'project' },
		{ type: 'changed', label: 'A project’s details change (Projects and jobs plugin)', actions: ['project_changed'], about: 'project' },
		{ type: 'status', label: 'A project’s status changes (Projects and jobs plugin)', actions: ['project_status'], about: 'project' },
		{ type: 'job_added', label: 'A booking is put on a project (Projects and jobs plugin)', actions: ['project_job_added'], about: 'project' },
		{ type: 'job_removed', label: 'A booking is taken off a project (Projects and jobs plugin)', actions: ['project_job_removed'], about: 'project' },
		{ type: 'service_added', label: 'A service is added to a project (Projects and jobs plugin)', actions: ['project_service_added'], about: 'project' },
		{ type: 'cost_added', label: 'A cost is added to a project (Projects and jobs plugin)', actions: ['project_cost_added'], about: 'project' },
		{ type: 'delivery_added', label: 'A delivery or pickup is planned (Projects and jobs plugin)', actions: ['project_delivery_added'], about: 'booking' },
		{ type: 'driver_changed', label: 'A delivery’s driver changes (Projects and jobs plugin)', actions: ['project_driver_changed'], about: 'booking' },
		{ type: 'service_defined', label: 'A service is added to the list (Projects and jobs plugin)', actions: ['project_service_defined'] },
		{ type: 'service_priced', label: 'A service’s price changes (Projects and jobs plugin)', actions: ['project_service_priced'] }
	],
	pages: {
		'': listPage,
		project: onePage,
		job: jobPage,
		runs: runsPage,
		services: servicesPage
	},
	files: { 'runs.pdf': { make: runSheetPdf } },
	provides: {
		/** Calendar's week: planned and done deliveries and collections, with the job and its address. */
		calendar: async (ctx, args) => {
			const a = (args && typeof args === 'object' ? args : {}) as { from?: unknown; to?: unknown };
			const from = String(a.from ?? ''), to = String(a.to ?? '');
			if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return [];
			const lo = new Date(Date.parse(from + 'T00:00:00Z') - 86_400_000).toISOString(), hi = new Date(Date.parse(to + 'T00:00:00Z') + 86_400_000).toISOString();
			const rows = await ctx.db.all<{ kind: string; starts_at: string; address: string; status: string; booking_id: number; job: string; project: string }>(
				`SELECT d.kind, d.starts_at, d.address, d.status, d.booking_id, j.name AS job, p.name AS project FROM ${D} d JOIN ${J} j ON j.booking_id = d.booking_id JOIN ${P} p ON p.id = j.project_id
				 WHERE d.status <> 'cancelled' AND d.starts_at >= ? AND d.starts_at < ? ORDER BY d.starts_at LIMIT 300`, lo, hi);
			return rows.map((r) =>
				({
					at: r.starts_at, what: DELIVERY_KINDS[r.kind as 'delivery'] ?? 'Delivery', who: `${r.project}: ${r.job}`,
					href: `/bookings/${r.booking_id}`, detail: r.address, status: r.status === 'done' ? 'Done' : 'Planned'
				}));
		},
		/** Deliveries and collections somebody on staff drives between two instants. */
		busy: async (ctx, args): Promise<BusyTime[]> => {
			const a = (args ?? {}) as { from?: unknown; to?: unknown };
			const rows = await ctx.db.all<{ driver_id: number; kind: string; starts_at: string; ends_at: string; booking_id: number }>(
				`SELECT driver_id, kind, starts_at, ends_at, booking_id FROM ${D} WHERE status = 'planned' AND driver_id IS NOT NULL AND starts_at < ? AND ends_at > ? ORDER BY starts_at, id LIMIT 2000`, String(a.to ?? ''), String(a.from ?? '')
			);
			return rows.map((r) => ({ staffId: Number(r.driver_id), start: r.starts_at, end: r.ends_at, what: DELIVERY_KINDS[r.kind as 'delivery'] ?? 'Delivery', bookingId: Number(r.booking_id), href: '/p/projects/runs' }));
		},
		/** The project a booking is a job of, or null: { projectId, name, job, locked }. For the subrentals plugin and others. */
		projectOfBooking: async (ctx, args) => {
			const b = Number((args as { bookingId?: unknown })?.bookingId);
			if (!Number.isInteger(b) || b <= 0) return null;
			const j = await jobOfBooking(ctx.db, b);
			return j ? { projectId: j.project_id, name: j.project, job: j.name, locked: !!j.locked_at } : null;
		},
		/** A project's job results (frozen once it is closed): sums in whole cents and their lines' words. */
		results: async (ctx, args) => {
			const id = Number((args as { projectId?: unknown })?.projectId);
			const p = Number.isInteger(id) && id > 0 ? await getProject(ctx.db, id) : undefined;
			return p ? shownResults(ctx, p) : null;
		}
	},
	homeWidgets: homeWidgets((key, settings) => ({ text: statusWords(key, settings), over: lifecycle(statuses(settings)).closed === key })),
	dimensions, figures, reports,
	hooks: {
		bookingColumns: projectColumn,
		keepsPerson: (ctx, e) => keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${P} WHERE borrower_id IN (${q}) AND locked_at IS NULL`, 'an open project'),
		async staffHolds(ctx, e) {
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${D} WHERE driver_id = ? AND status = 'planned'`, e.staffId))?.n ?? 0);
			return [{
				key: 'drives', count: n, label: n === 1 ? '1 delivery or collection to drive' : `${n} deliveries and collections to drive`,
				then: 'give', href: '/p/projects/runs', hint: 'One that overlaps something they drive already is left without a driver.'
			}];
		},
		async staffLeaves(ctx, e) {
			const planned = async (who: number) =>
				(await ctx.db.all<{ id: number; booking_id: number; starts_at: string; ends_at: string }>(
					`SELECT id, booking_id, starts_at, ends_at FROM ${D} WHERE driver_id = ? AND status = 'planned' ORDER BY starts_at, id`, who
				)).map((d) => ({ ...d, start: new Date(d.starts_at), end: new Date(d.ends_at) }));
			const mine = await planned(e.staffId), theirs = e.to ? await planned(e.to.id) : [], none: string[] = [];
			for (const d of mine) {
				const ok = !!e.to && !driverClash(d, theirs);
				if (ok) theirs.push(d);
				else none.push(`booking #${d.booking_id}, ${span(d.start, d.end, ctx.zone)}`);
				await ctx.db.run(`UPDATE ${D} SET driver_id = ? WHERE id = ?`, ok ? e.to!.id : null, d.id);
				await ctx.core.audit('project_driver_changed', 'booking', d.booking_id, { driver: ok ? e.to!.id : 0, from: e.staffId });
			}
			const given = mine.length - none.length;
			return [
				...(given ? [`${e.to!.name} drives ${given} more.`] : []),
				...(none.length ? [`No driver: ${none.slice(0, 6).join('; ')}${none.length > 6 ? `, and ${none.length - 6} more` : ''}.`] : [])
			];
		},
		async beforeBookingChange(ctx, e) {
			const j = await jobOfBooking(ctx.db, e.bookingId);
			if (!j?.locked_at) return { ok: true };
			return {
				ok: false,
				reason: `This booking is the ${j.name} job of “${j.project}”, which is closed and locked, so its ${e.what === 'lines' ? 'gear' : e.what === 'pickup' ? 'pickup time' : 'return time'} can’t change. An administrator reopens the project first.`
			};
		},
		bookingIncome: (ctx, e) => bookingSums(ctx, e.bookingIds, 'income'),
		bookingCosts: (ctx, e) => bookingSums(ctx, e.bookingIds, 'costs'),
		async extraCharges(ctx, e) {
			const lines = await ctx.db.all<Line>(`SELECT * FROM ${SL} WHERE booking_id = ? ORDER BY id`, e.bookingId);
			if (!lines.length) return [];
			const currency = await currencyOf(ctx);
			return lines.map((l) => asCharge({ name: l.name, unit: l.unit, qty: l.qty, rateCents: l.rate_cents }, currency));
		},
		async bookingNotices(ctx, e) {
			const j = await jobOfBooking(ctx.db, e.bookingId);
			const ds = await deliveriesOf(ctx.db, [e.bookingId]);
			const out = [];
			if (j) out.push({
				tone: j.locked_at ? ('warn' as const) : ('info' as const),
				title: j.locked_at ? `Locked: “${j.project}” is closed` : `${j.name} job of “${j.project}”`,
				text: j.locked_at ? 'Its gear and return time can’t change until an administrator reopens the project.' : undefined,
				action: { label: 'Open the project', href: `/p/projects/project?id=${j.project_id}` }
			});
			for (const d of ds) out.push({
				tone: 'info' as const,
				title: `${DELIVERY_KINDS[d.kind as 'delivery']} ${span(d.starts_at, d.ends_at, ctx.zone)}${d.status === 'done' ? ' (done)' : ''}`,
				text: `Driver: ${d.driver ?? 'not chosen yet'}.`,
				action: { label: 'See delivery and services', href: `/p/projects/job?booking=${e.bookingId}` }
			});
			return out;
		},
		bookingLinks: (_ctx, e) => [{ label: 'Project, delivery and services', href: `/p/projects/job?booking=${e.bookingId}` }],
		// A cancelled booking's planned runs come off the run sheet.
		async afterCancel(ctx, e) {
			await ctx.db.run(`UPDATE ${D} SET status = 'cancelled' WHERE booking_id = ? AND status = 'planned'`, e.bookingId);
		},
		// Put back: whoever plans the day is told, since a driver may have been given something else.
		async afterReopen(ctx, e) {
			await ctx.db.run(`UPDATE ${D} SET status = 'planned' WHERE booking_id = ? AND status = 'cancelled'`, e.bookingId);
		}
	},
	apiSchemas: {
		ProjectResult: {
			type: 'object',
			properties: {
				currency: Shape.str, income_cents: { ...Shape.int, description: 'Before tax, less credit notes.' }, cost_cents: Shape.int, margin_cents: Shape.int,
				margin_percent: nullable({ type: 'number', description: 'Null while there is no income.' }), estimated: { ...Shape.yes, description: 'A job isn’t invoiced yet and counts at its price.' },
				frozen: { ...Shape.yes, description: 'As it was when the project was closed.' },
				income: listOf({
					type: 'object', properties: { label: Shape.str, cents: Shape.int, estimated: Shape.yes }
				}), costs: listOf({ type: 'object', properties: { label: Shape.str, cents: Shape.int } }),
				missing: listOf({ ...Shape.str, description: 'What isn’t in it yet, in words. With anything here the margin isn’t the whole story.' })
			}
		}
	},
	apiRoutes: [{
		op: 'getProjectResult', method: 'GET', path: '/projects/{id}/result', scope: 'projects:read', summary: 'What a project brought in and what it cost', idOf: 'The project.',
		ok: { status: 200, schema: 'ProjectResult' },
		async run(ctx, call) {
			const { id } = call, p = id ? await getProject(ctx.db, id) : undefined, r = p && (await shownResults(ctx, p));
			if (!p) return notFound('project');
			if (!r) return fault(409, 'refused', 'Its results can’t be read.');
			if (!mayAll(call, r.permissions)) return fault(403, 'not_allowed', 'It holds costs you may not see.');
			return ok({
				currency: r.currency, income_cents: r.incomeCents, cost_cents: r.costCents, margin_cents: r.marginCents, margin_percent: r.marginPct, estimated: r.estimated, frozen: !!p.locked_at,
				income: r.income, costs: r.costs, missing: r.missing ?? []
			});
		}
	}]
}, pageApi);
