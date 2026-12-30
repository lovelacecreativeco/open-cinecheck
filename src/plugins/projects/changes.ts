// A project’s jobs, services, deliveries and result: every change and every sum. No page is drawn here.
import type { SetContext as Ctx } from '../../lib/types/plugin-context.ts';
import type { BookingSum, HookContext } from '../../lib/plugin-api.ts';
import { cap, span } from '../kit.ts';
import {
	DEFAULT_STATUSES, DEFAULT_TYPES, DELIVERY_KINDS, UNITS, deliveryProblem, driverClash, lifecycle, lineCents, lockProblem, parseList,
	parseQty, qtyText, results, statusKey, type Results
} from './rules.ts';

export const P = 'p_projects_projects';
export const J = 'p_projects_jobs';
export const S = 'p_projects_services';
export const SL = 'p_projects_service_lines';
export const D = 'p_projects_deliveries';
export const C = 'p_projects_costs';
export type Db = HookContext['db'];

export interface Project {
	id: number; name: string; type: string; status: string; borrower_id: number | null; company_id: number | null; location: string;
	notes: string; created_at: string; locked_at: string | null; locked_by: number | null; frozen: string | null; status_before: string | null
}
interface Job { id: number; project_id: number; booking_id: number; name: string; status: string; pickup_at: string; return_at: string; borrower: string; borrower_id: number }
export interface Service { id: number; name: string; unit: string; rate_cents: number; cost_cents: number; active: number }
export interface Line { id: number; project_id: number; booking_id: number | null; name: string; unit: string; qty: number; rate_cents: number; cost_cents: number }
export interface Delivery {
	id: number; booking_id: number; kind: string; address: string; starts_at: string; ends_at: string; driver_id: number | null;
	cost_cents: number; status: string; driver: string | null
}
export interface Cost { id: number; project_id: number; label: string; cents: number }

export const statuses = (s: Record<string, unknown>) => parseList(s.statuses, DEFAULT_STATUSES);
export const types = (s: Record<string, unknown>) => parseList(s.types, DEFAULT_TYPES);

export const getProject = (db: Db, id: number) => db.get<Project>(`SELECT * FROM ${P} WHERE id = ?`, id);
export const jobsOf = (db: Db, projectId: number) =>
	db.all<Job>(
		`SELECT j.*, b.status, b.pickup_at, b.return_at, b.borrower_id, br.name AS borrower FROM ${J} j JOIN bookings b ON b.id = j.booking_id JOIN borrowers br ON br.id = b.borrower_id WHERE j.project_id = ? ORDER BY b.pickup_at, j.id`,
		projectId
	);
export const jobOfBooking = (db: Db, bookingId: number) =>
	db.get<{ project_id: number; name: string; project: string; locked_at: string | null }>(
		`SELECT j.project_id, j.name, p.name AS project, p.locked_at FROM ${J} j JOIN ${P} p ON p.id = j.project_id WHERE j.booking_id = ?`,
		bookingId
	);
export const linesOf = (db: Db, projectId: number) => db.all<Line>(`SELECT * FROM ${SL} WHERE project_id = ? ORDER BY id`, projectId);
export const deliveriesOf = (db: Db, bookingIds: number[]) =>
	bookingIds.length
		? db.all<Delivery>(
			`SELECT d.*, s.name AS driver FROM ${D} d LEFT JOIN staff s ON s.id = d.driver_id WHERE d.booking_id IN (${bookingIds.map(() => '?').join(', ')}) AND d.status <> 'cancelled' ORDER BY d.starts_at`,
			...bookingIds
		)
		: Promise.resolve([] as Delivery[]);

export async function currencyOf(ctx: Pick<HookContext, 'core'>): Promise<string> {
	const r = await ctx.core.use<{ currency: string }>('pricing', 'rates', {}).catch(() => null);
	return r?.currency ?? 'USD';
}

/** A project's results now: what each of its bookings earns, as every page counts it, with the project's own services and
 *  cost lines. */
export async function liveResults(ctx: Ctx, projectId: number): Promise<Results & { pricing: boolean }> {
	const jobs = await jobsOf(ctx.db, projectId);
	const by = new Map((await ctx.core.bookingResults?.(jobs.map((j) => j.booking_id)) ?? []).map((r) => [r.bookingId, r]));
	const own = (await linesOf(ctx.db, projectId)).filter((l) => l.booking_id === null);
	const costs = await ctx.db.all<Cost>(`SELECT * FROM ${C} WHERE project_id = ? ORDER BY id`, projectId);
	return {
		...results({
			currency: await currencyOf(ctx),
			jobs: jobs.flatMap((j) => { const result = by.get(j.booking_id); return result ? [{ name: `${j.name} (#${j.booking_id})`, result }] : []; }),
			services: own.map((l) => ({ name: l.name, qty: l.qty, rateCents: l.rate_cents, costCents: l.cost_cents })),
			costs: costs.map((c) => ({ label: c.label, cents: c.cents }))
		}),
		pricing: (await ctx.core.installed()).includes('pricing')
	};
}

/** What the services and runs on these bookings cost, and, without Pricing, what the services bring in (with it they are on
 *  its invoice). A booking that was called off has neither. */
export async function bookingSums(ctx: Pick<HookContext, 'db' | 'core'>, ids: number[], which: 'income' | 'costs'): Promise<BookingSum[]> {
	if (!ids.length || (which === 'income' && (await ctx.core.installed()).includes('pricing'))) return [];
	const href = (id: number) => `/p/projects/job?booking=${id}`;
	const lines = await ctx.db.all<Line & { status: string }>(
		`SELECT l.*, b.status FROM ${SL} l JOIN bookings b ON b.id = l.booking_id WHERE b.status <> 'cancelled' AND l.booking_id IN (${ids.map(() => '?').join(', ')}) ORDER BY l.id`, ...ids
	);
	const out: BookingSum[] = lines.map((l) => ({
		bookingId: Number(l.booking_id), label: `${l.name} (${qtyText(l.qty)})`, cents: lineCents(l.qty, which === 'income' ? l.rate_cents : l.cost_cents),
		stage: l.status === 'returned' ? 'final' : 'agreed', href: href(Number(l.booking_id))
	}));
	if (which === 'income') return out;
	const runs = (await deliveriesOf(ctx.db, ids)).filter((d) => d.cost_cents > 0);
	return [
		...out.filter((x) => x.cents > 0),
		...runs.map((d) => ({
			bookingId: Number(d.booking_id), label: DELIVERY_KINDS[d.kind as 'delivery'] ?? 'Delivery', cents: Number(d.cost_cents),
			stage: d.status === 'done' ? 'final' as const : 'agreed' as const, href: href(Number(d.booking_id))
		}))
	];
}

/** The results a page shows: frozen at close, else worked out now. */
export async function shownResults(ctx: Ctx, p: Project): Promise<(Results & { pricing?: boolean }) | null> {
	if (p.locked_at && p.frozen) {
		try {
			return JSON.parse(p.frozen) as Results;
		} catch {
			return null;
		}
	}
	return liveResults(ctx, p.id);
}

// ---- Writes. Each one checks the lock inside its transaction. ----

export async function lockedProject(db: Db, projectId: number): Promise<string | null> {
	const p = await getProject(db, projectId);
	if (!p) return 'That project isn’t here any more.';
	return lockProblem(p);
}

export async function createProject(
	ctx: Ctx, input: { name: string; type: string; borrowerId: number | null; companyId: number | null; location: string; notes: string }
): Promise<{ ok: true; id: number } | { ok: false; field: string; message: string }> {
	if (!input.name) return { ok: false, field: 'name', message: 'Name the project, like “Harbor Lights feature”.' };
	if (!types(ctx.settings).includes(input.type)) return { ok: false, field: 'type', message: 'Choose a type from the list.' };
	return ctx.core.transaction(async () => {
		if (input.borrowerId !== null
			&& !(await ctx.db.get(`SELECT 1 AS x FROM borrowers WHERE id = ?`, input.borrowerId))) return { ok: false as const, field: 'borrower', message: 'Choose someone from the list.' };
		const first = statusKey(statuses(ctx.settings)[0]);
		const id = (await ctx.db.run(
			`INSERT INTO ${P} (name, type, status, borrower_id, company_id, location, notes, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			input.name, input.type, first, input.borrowerId, input.companyId, input.location, input.notes, ctx.now.toISOString(), ctx.staffId
		)).lastInsertRowid;
		await ctx.core.audit('project_created', 'project', id, {});
		return { ok: true as const, id };
	});
}

/** Put a booking on a project as a job. One project per booking. */
export async function attachJob(ctx: Ctx, projectId: number, bookingId: number, name: string): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const locked = await lockedProject(ctx.db, projectId);
		if (locked) return { ok: false as const, message: locked };
		const b = await ctx.core.booking(bookingId);
		if (!b) return { ok: false as const, message: `There’s no booking #${bookingId}.` };
		if (b.status === 'cancelled') return { ok: false as const, message: 'That booking was cancelled.' };
		const had = await jobOfBooking(ctx.db, bookingId);
		if (had) return { ok: false as const, message: had.project_id === projectId ? 'It’s already a job of this project.' : `It’s already a job of “${had.project}”. Take it off that project first.` };
		await ctx.db.run(`INSERT INTO ${J} (project_id, booking_id, name, created_at) VALUES (?, ?, ?, ?)`, projectId, bookingId, name || 'Job', ctx.now.toISOString());
		await ctx.core.audit('project_job_added', 'project', projectId, { booking: bookingId });
		return { ok: true as const, message: `Booking #${bookingId} is a job of this project now.` };
	});
}

export async function detachJob(ctx: Ctx, projectId: number, bookingId: number): Promise<{ ok: boolean; message: string }> {
	return ctx.core.transaction(async () => {
		const locked = await lockedProject(ctx.db, projectId);
		if (locked) return { ok: false, message: locked };
		if (await ctx.db.get(
			`SELECT 1 AS x FROM ${SL} WHERE booking_id = ? AND project_id = ?`, bookingId, projectId
		)) return { ok: false, message: 'Remove its services first (or move them to the project).' };
		const r = await ctx.db.run(`DELETE FROM ${J} WHERE project_id = ? AND booking_id = ?`, projectId, bookingId);
		if (!r.changes) return { ok: false, message: 'It isn’t a job of this project.' };
		await ctx.core.audit('project_job_removed', 'project', projectId, { booking: bookingId });
		return { ok: true, message: `Booking #${bookingId} is off the project. The booking itself is unchanged.` };
	});
}

/** A new booking made as a job of the project, through the core's own booking checks. */
export async function makeJob(
	ctx: Ctx, projectId: number,
	input: { name: string; borrowerId: number; pickupAt: Date; returnAt: Date; lines: Array<{ modelId?: number; kitModelId?: number; qty: number }> }
): Promise<{ ok: true; bookingId: number } | { ok: false; message: string }> {
	return ctx.core.transaction(async () => {
		const locked = await lockedProject(ctx.db, projectId);
		if (locked) return { ok: false as const, message: locked };
		const made = await ctx.core.createBooking({ borrowerId: input.borrowerId, pickupAt: input.pickupAt, returnAt: input.returnAt, lines: input.lines });
		if (!made.ok) return made;
		await ctx.db.run(`INSERT INTO ${J} (project_id, booking_id, name, created_at) VALUES (?, ?, ?, ?)`, projectId, made.id, input.name || 'Job', ctx.now.toISOString());
		await ctx.core.audit('project_job_added', 'project', projectId, { booking: made.id, made: true });
		return { ok: true as const, bookingId: made.id };
	});
}

export async function addServiceLine(
	ctx: Ctx, projectId: number, input: { serviceId: number; bookingId: number | null; qty: string }
): Promise<{ ok: true } | { ok: false; field: string; message: string }> {
	return ctx.core.transaction(async () => {
		const locked = await lockedProject(ctx.db, projectId);
		if (locked) return { ok: false as const, field: 'service', message: locked };
		const s = await ctx.db.get<Service>(`SELECT * FROM ${S} WHERE id = ? AND active = 1`, input.serviceId);
		if (!s) return { ok: false as const, field: 'service', message: 'Choose a service from the list.' };
		if (input.bookingId !== null
			&& !(await ctx.db.get(`SELECT 1 AS x FROM ${J} WHERE project_id = ? AND booking_id = ?`, projectId, input.bookingId))) return {
				ok: false as const, field: 'on', message: 'Choose one of this project’s jobs, or the project.'
			};
		const qty = parseQty(input.qty, s.unit);
		if (qty === null) return {
			ok: false as const, field: 'qty',
			message: s.unit === 'each' ? 'Write how many, a whole number from 1 to 999.' : `Write how many ${UNITS[s.unit as 'day'][1]}, like 2 or 1.5 (up to 999).`
		};
		await ctx.db.run(
			`INSERT INTO ${SL} (project_id, booking_id, service_id, name, unit, qty, rate_cents, cost_cents, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			projectId, input.bookingId, s.id, s.name, s.unit, qty, s.rate_cents, s.cost_cents, ctx.now.toISOString(), ctx.staffId
		);
		await ctx.core.audit('project_service_added', 'project', projectId, { service: s.id, booking: input.bookingId ?? 0 });
		return { ok: true as const };
	});
}

export async function addDelivery(
	ctx: Ctx,
	input: { bookingId: number; kind: string; address: string; start: Date | null; end: Date | null; driverId: number | null; costCents: number | null }
): Promise<{ ok: true } | { ok: false; field: string; message: string }> {
	if (!(input.kind in DELIVERY_KINDS)) return { ok: false, field: 'kind', message: 'Choose delivery or collection.' };
	if (!input.address) return { ok: false, field: 'address', message: 'Write the address the driver goes to.' };
	if (input.costCents === null) return { ok: false, field: 'cost', message: 'Write what it costs you, like 40.00 (0 if nothing).' };
	return ctx.core.transaction(async () => {
		const job = await jobOfBooking(ctx.db, input.bookingId);
		if (job?.locked_at) return { ok: false as const, field: 'kind', message: lockProblem(job)! };
		const b = await ctx.core.booking(input.bookingId);
		if (!b) return { ok: false as const, field: 'kind', message: 'That booking isn’t here.' };
		const p = deliveryProblem({ start: input.start, end: input.end, pickupAt: new Date(b.pickup_at), returnAt: new Date(b.return_at), bookingStatus: b.status });
		if (p) return { ok: false as const, ...p };
		if (await ctx.db.get(`SELECT 1 AS x FROM ${D} WHERE booking_id = ? AND kind = ? AND status <> 'cancelled'`, input.bookingId, input.kind)) return {
			ok: false as const, field: 'kind', message: `This booking already has a ${input.kind}. Remove that one to plan another.`
		};
		if (input.driverId !== null) {
			if (!(await ctx.core.staff()).some((s) => s.id === input.driverId)) return { ok: false as const, field: 'driver', message: 'Choose a driver from the list.' };
			const others = (await ctx.db.all<{ starts_at: string; ends_at: string; booking_id: number; kind: string }>(
				`SELECT starts_at, ends_at, booking_id, kind FROM ${D} WHERE driver_id = ? AND status = 'planned'`, input.driverId
			)).map((o) => ({ ...o, start: new Date(o.starts_at), end: new Date(o.ends_at) }));
			const clash = driverClash({ start: input.start!, end: input.end! }, others);
			if (clash) return {
				ok: false as const, field: 'driver',
				message: `That driver already has a ${clash.kind} for booking #${clash.booking_id} then (${span(clash.start, clash.end, ctx.zone)}). Choose another driver or time.`
			};
		}
		await ctx.db.run(
			`INSERT INTO ${D} (booking_id, kind, address, starts_at, ends_at, driver_id, cost_cents, status, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?)`,
			input.bookingId, input.kind, input.address, input.start!.toISOString(), input.end!.toISOString(), input.driverId, input.costCents,
			ctx.now.toISOString(), ctx.staffId
		);
		await ctx.core.audit('project_delivery_added', 'booking', input.bookingId, { kind: input.kind, driver: input.driverId ?? 0 });
		return { ok: true as const };
	});
}

export async function changeDelivery(ctx: Ctx, id: number, to: 'done' | 'cancelled'): Promise<{ ok: boolean; message: string }> {
	return ctx.core.transaction(async () => {
		const d = await ctx.db.get<{ booking_id: number; status: string; kind: string }>(`SELECT booking_id, status, kind FROM ${D} WHERE id = ?`, id);
		if (!d || d.status !== 'planned') return { ok: false, message: 'That one isn’t planned any more.' };
		const job = await jobOfBooking(ctx.db, d.booking_id);
		if (job?.locked_at) return { ok: false, message: lockProblem(job)! };
		await ctx.db.run(`UPDATE ${D} SET status = ?, done_at = ? WHERE id = ? AND status = 'planned'`, to, ctx.now.toISOString(), id);
		await ctx.core.audit(to === 'done' ? 'project_delivery_done' : 'project_delivery_removed', 'booking', d.booking_id, { delivery: id });
		return { ok: true, message: to === 'done' ? `${cap(d.kind, 'Delivery')} marked done.` : `${cap(d.kind, 'Delivery')} removed.` };
	});
}

/** Close and lock: the results frozen as they are now, the status the closed one, the jobs locked. */
export async function closeProject(ctx: Ctx, projectId: number): Promise<{ ok: boolean; message: string }> {
	return ctx.core.transaction(async () => {
		const p = await getProject(ctx.db, projectId);
		if (!p) return { ok: false, message: 'That project isn’t here any more.' };
		if (p.locked_at) return { ok: false, message: 'It’s already closed.' };
		const r = await liveResults(ctx, projectId);
		const closed = lifecycle(statuses(ctx.settings)).closed;
		await ctx.db.run(
			`UPDATE ${P} SET locked_at = ?, locked_by = ?, frozen = ?, status_before = status, status = ? WHERE id = ? AND locked_at IS NULL`,
			ctx.now.toISOString(), ctx.staffId, JSON.stringify({ ...r, pricing: undefined }), closed, projectId
		);
		await ctx.core.audit('project_closed', 'project', projectId, { jobs: (await jobsOf(ctx.db, projectId)).length });
		return { ok: true, message: 'Closed and locked. Its results are frozen, and its jobs’ gear and dates can’t change until an administrator reopens it.' };
	});
}

export async function reopenProject(ctx: Ctx & { staffRole: 'admin' | 'staff' }, projectId: number): Promise<{ ok: boolean; message: string }> {
	if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can reopen a closed project.' };
	return ctx.core.transaction(async () => {
		const p = await getProject(ctx.db, projectId);
		if (!p?.locked_at) return { ok: false, message: 'It isn’t closed.' };
		const l = lifecycle(statuses(ctx.settings));
		const back = p.status_before && p.status_before !== l.closed ? p.status_before : l.keys[Math.max(0, l.keys.length - 2)];
		await ctx.db.run(`UPDATE ${P} SET locked_at = NULL, locked_by = NULL, frozen = NULL, status = ?, status_before = NULL WHERE id = ?`, back, projectId);
		await ctx.core.audit('project_reopened', 'project', projectId, {});
		return { ok: true, message: `Reopened: back to “${l.labels[back] ?? back}”. Its results are worked out again from now on.` };
	});
}
