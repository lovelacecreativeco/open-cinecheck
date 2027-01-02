// Incidents and repair tickets: opened, moved on, charged, with their notes and pictures, and what that does to the gear.
import type { PlainContext as Ctx } from '../../lib/types/plugin-context.ts';
import { createHash } from 'node:crypto';
import type { HookContext, PluginDb, ShortBooking } from '../../lib/plugin-api.ts';
import { sameApp } from '../../lib/addresses.ts';
import { sniffImage } from '../../lib/images.ts';
import {
	INCIDENT_STATUS, REPAIRERS, TICKET_STATUS, blocks, centsOf, chargeDefault, chargeProblem, dollars, moveProblem, orderLines, readTicket,
	serviceAfter, shortWords, ticketMoveProblem, ticketOpen, type IncidentKind, type IncidentStatus, type TicketStatus, PHOTO_LIMITS,
	readPhotos, type PhotoIn
} from './rules.ts';
import { owedOn } from './owed.ts';

export const ID = 'incidents';
export const T = 'p_incidents_incidents';
export const N = 'p_incidents_notes';
export const F = 'p_incidents_flags';
export const K = 'p_incidents_tickets';
export const P = 'p_incidents_photos';
export const BLOCKING = `('open', 'investigating', 'waiting_repair')`;
/** An item that came back within this many days links a report to that booking by itself. */
const RECENT_DAYS = 7;

/** The program's currency: Pricing's, else USD (costs printed "$" in a EUR program). */
export async function currencyOf(ctx: Pick<HookContext, 'core'>): Promise<string> {
	const r = await ctx.core.use<{ currency: string }>('pricing', 'rates', {}).catch(() => null);
	return r?.currency ?? 'USD';
}
export interface Incident {
	id: number; kind: IncidentKind; status: IncidentStatus; item_id: number | null; kit_id: number | null; model_id: number | null; option_id: number | null; qty: number;
	booking_id: number | null; borrower_id: number | null; summary: string; part: string; source: string; held: number; reported_at: string; reported_by: number | null; closed_at: string | null; assigned_to?: number | null;
}
export interface Ticket {
	id: number; incident_id: number; status: TicketStatus; repairer: keyof typeof REPAIRERS; repairer_name: string; estimate_cents: number | null; actual_cents: number | null; parts: string;
	due_on: string | null; opened_at: string; closed_at: string | null; invoice_id: number | null; order_ref: string;
}
type Answer = { ok: boolean; message: string; errors?: Record<string, string>; values?: Record<string, string>; redirect?: string; action?: { label: string; href: string } };

/** What an incident is about, in words: "Camera (A7Q3K9)", "Kit Audio kit 1 (K3…)", "3 × Sandbag (counted)". */
export async function unitWords(db: PluginDb, i: Pick<Incident, 'item_id' | 'kit_id' | 'model_id' | 'option_id' | 'qty'>): Promise<string> {
	if (i.item_id) {
		const r = await db.get<{ code: string; model: string }>(`SELECT i.code, m.name AS model FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = ?`, i.item_id);
		return r ? `${r.model} (${r.code})` : 'An item no longer in the catalog';
	}
	if (i.kit_id) {
		const r = await db.get<{ code: string; name: string }>(`SELECT code, name FROM kits WHERE id = ?`, i.kit_id);
		return r ? `Kit ${r.name} (${r.code})` : 'A kit no longer in the catalog';
	}
	if (i.model_id) {
		const r = await db.get<{ name: string; option: string | null }>(
			`SELECT m.name, o.name AS option FROM models m LEFT JOIN model_options o ON o.id = ? AND o.model_id = m.id WHERE m.id = ?`,
			i.option_id, i.model_id
		);
		return r ? `${i.qty} × ${r.name}${r.option ? ` (${r.option})` : ''} (counted)` : 'Counted stock no longer in the catalog';
	}
	return 'Gear no longer in the catalog';
}

/** Other incidents that still keep the same gear out of service: on the same item, the same kit, or (for a kit) any
 *  item in it. */
async function othersBlocking(db: PluginDb, i: Incident): Promise<number> {
	const n = (sql: string, ...p: unknown[]) => db.get<{ n: number }>(sql, ...p).then((r) => Number(r?.n ?? 0));
	if (i.item_id) return n(`SELECT count(*) AS n FROM ${T} WHERE id <> ? AND status IN ${BLOCKING} AND item_id = ?`, i.id, i.item_id);
	if (i.kit_id) return n(`SELECT count(*) AS n FROM ${T} WHERE id <> ? AND status IN ${BLOCKING} AND kit_id = ?`, i.id, i.kit_id);
	if (i.model_id) return 0; // counted pieces are each incident's own
	return 0;
}

/** Whether a kit may go back in service: nothing blocks it or anything in it. */
async function kitClear(db: PluginDb, kitId: number, except: number): Promise<boolean> {
	const r = await db.get<{ n: number }>(
		`SELECT count(*) AS n FROM ${T} t WHERE t.id <> ? AND t.status IN ${BLOCKING} AND (t.kit_id = ? OR t.item_id IN (SELECT id FROM items WHERE kit_id = ?))`,
		except, kitId, kitId
	);
	return Number(r?.n ?? 0) === 0;
}

const noCore = { ok: false as const, message: 'This copy of Open CineCheck can’t take gear out of service for a plugin. Update it, or set the status on the gear’s own page.', short: [] as ShortBooking[] };

/** Take the incident's gear out of service. An item in a kit takes its kit out too (a kit with a broken piece can't go
 *  out). Answers what is short now; with `force` false a shortage refuses and nothing changes. */
export async function takeOut(ctx: Ctx, i: Incident, force: boolean, already = false): Promise<{ ok: boolean; message: string; short: ShortBooking[]; out?: boolean }> {
	if (i.model_id) {
		if (already) return { ok: true, message: '', short: [] };
		if (!ctx.core.moveCounted) return noCore;
		const r = await ctx.core.moveCounted({ modelId: i.model_id, optionId: i.option_id, repair: i.qty });
		return { ok: r.ok, message: r.message, short: [] };
	}
	if (!ctx.core.setServiceStatus) return noCore;
	// Lost gear is lost, not in for repair: lists, labels and audits treat the two differently.
	const away = i.kind === 'loss' ? 'lost' : 'maintenance';
	if (i.kit_id) return ctx.core.setServiceStatus({ kitId: i.kit_id, to: away, force });
	if (!i.item_id) return { ok: false, message: 'That item isn’t in the catalog any more.', short: [] };
	// The kit first: once its only piece is lost the kit is empty, and an empty kit can't be weighed against its bookings.
	const kit = await ctx.db.get<{ kit_id: number | null }>(`SELECT kit_id FROM items WHERE id = ?`, i.item_id);
	const k = kit?.kit_id ? await ctx.core.setServiceStatus({ kitId: kit.kit_id, to: 'maintenance', force }) : null;
	if (k && !k.ok && !k.out) return k;
	const r = await ctx.core.setServiceStatus({ itemId: i.item_id, to: away, force });
	if (!r.ok) {
		if (k?.ok && k.changed) await ctx.core.setServiceStatus({ kitId: kit!.kit_id!, to: 'in_service' });
		return r;
	}
	return { ok: true, message: r.message, short: [...r.short, ...(k?.ok ? k.short : [])] };
}

/** Whether this incident put the gear where it is: lost by a loss, in maintenance by any. */
const itsDoing = (i: Incident, status: string | undefined) => status === 'maintenance' || (status === 'lost' && i.kind === 'loss');
/** Put the gear back in service (nothing else holds it). Counted pieces leave repair. */
async function putBack(ctx: Ctx, i: Incident): Promise<string> {
	if (!i.held) return '';
	if (i.model_id) {
		const r = await ctx.core.moveCounted?.({ modelId: i.model_id, optionId: i.option_id, repair: -i.qty });
		return r && !r.ok ? ` The pieces stay in repair: ${r.message}` : ` ${i.qty === 1 ? 'The piece is' : `The ${i.qty} pieces are`} back in service.`;
	}
	if (!ctx.core.setServiceStatus) return '';
	if (i.item_id) {
		const it = await ctx.db.get<{ status: string; kit_id: number | null }>(`SELECT status, kit_id FROM items WHERE id = ?`, i.item_id);
		if (!it || it.status === 'retired') return '';
		if (itsDoing(i, it.status)) await ctx.core.setServiceStatus({ itemId: i.item_id, to: 'in_service' });
		else if (it.status !== 'in_service') return ' It is marked lost, so it stays that way: found, set it back in service on its page.';
		if (it.kit_id && (await kitClear(ctx.db, it.kit_id, i.id))) {
			const k = await ctx.db.get<{ status: string }>(`SELECT status FROM kits WHERE id = ?`, it.kit_id);
			if (k?.status === 'maintenance') await ctx.core.setServiceStatus({ kitId: it.kit_id, to: 'in_service' });
		}
		return ' It is back in service and can be booked again.';
	}
	if (i.kit_id && (await kitClear(ctx.db, i.kit_id, i.id))) {
		const k = await ctx.db.get<{ status: string }>(`SELECT status FROM kits WHERE id = ?`, i.kit_id);
		if (itsDoing(i, k?.status)) await ctx.core.setServiceStatus({ kitId: i.kit_id, to: 'in_service' });
		return ' The kit is back in service and can be booked again.';
	}
	return '';
}

/** Written off: the gear leaves the catalog's stock for good (retired; counted pieces off what is on hand). */
async function retire(ctx: Ctx, i: Incident): Promise<string> {
	if (i.model_id) {
		const r = await ctx.core.moveCounted?.({ modelId: i.model_id, optionId: i.option_id, repair: i.held ? -i.qty : 0, gone: i.qty });
		return r && !r.ok ? ` The count wasn’t changed: ${r.message}` : ` ${i.qty} taken off what is on hand.`;
	}
	if (!ctx.core.setServiceStatus) return '';
	const r = i.item_id
		? await ctx.core.setServiceStatus({ itemId: i.item_id, to: 'retired', force: true })
		: i.kit_id ? await ctx.core.setServiceStatus({ kitId: i.kit_id, to: 'retired', force: true }) : null;
	return r ? (r.ok ? ' It is retired.' : ` It wasn’t retired: ${r.message}`) : '';
}

export async function flag(db: PluginDb, incidentId: number, short: ShortBooking[], now: Date) {
	for (const b of short)
		await db.run(
			`INSERT INTO ${F} (incident_id, booking_id, what, needs, free, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(incident_id, booking_id) DO UPDATE SET what = excluded.what, needs = excluded.needs, free = excluded.free, at = excluded.at`,
			incidentId, b.bookingId, b.what.slice(0, 200), b.needs, b.free, now.toISOString()
		);
}

/** A part as it is kept: one line, 80 characters at most. */
export const partText = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

export interface ReportInput {
	target: { itemId: number } | { kitId: number } | { modelId: number; optionId: number | null };
	kind: IncidentKind;
	summary: string;
	/** Which part of it is broken, in a word or two ("HDMI port"). */
	part?: string;
	qty?: number;
	bookingId?: number | null;
	source: 'staff' | 'return';
	/** Take it out of service even when bookings ahead are left short (they are flagged). */
	force?: boolean;
}

/** Report an incident. The gear goes out of service at once (or, while it is out with someone, when it comes back).
 *  One transaction: the incident, the custody change and the flags are written together or not at all. */
export async function openIncident(ctx: Ctx, input: ReportInput): Promise<{ ok: true; id: number; message: string; short: ShortBooking[] }
	| { ok: false; message: string; short: ShortBooking[]; field?: string }> {
	return ctx.core.transaction(async () => {
		const t = input.target;
		let itemId: number | null = null, kitId: number | null = null, modelId: number | null = null, optionId: number | null = null;
		const qty = 'modelId' in t ? Math.max(1, Math.round(input.qty ?? 1)) : 1;
		let lastBooking: number | null = null;
		if ('itemId' in t) {
			const it = await ctx.db.get<{ id: number; status: string }>(`SELECT id, status FROM items WHERE id = ?`, t.itemId);
			if (!it) return { ok: false as const, message: 'That item isn’t in the catalog.', short: [], field: 'what' };
			if (it.status === 'retired') return { ok: false as const, message: 'That item is retired already.', short: [], field: 'what' };
			itemId = it.id;
			const a = await ctx.db.get<{ booking_id: number; in_at: string | null }>(
				`SELECT booking_id, in_at FROM assignments WHERE item_id = ? ORDER BY coalesce(in_at, out_at) DESC, id DESC LIMIT 1`, it.id
			);
			if (a && (!a.in_at || ctx.now.getTime() - new Date(a.in_at).getTime() < RECENT_DAYS * 86_400_000)) lastBooking = a.booking_id;
		} else if ('kitId' in t) {
			const k = await ctx.db.get<{ id: number; status: string }>(`SELECT id, status FROM kits WHERE id = ?`, t.kitId);
			if (!k) return { ok: false as const, message: 'That kit isn’t in the catalog.', short: [], field: 'what' };
			if (k.status === 'retired') return { ok: false as const, message: 'That kit is retired already.', short: [], field: 'what' };
			kitId = k.id;
			const a = await ctx.db.get<{ booking_id: number; in_at: string | null }>(
				`SELECT booking_id, in_at FROM assignments WHERE kit_id = ? ORDER BY coalesce(in_at, out_at) DESC, id DESC LIMIT 1`, k.id
			);
			if (a && (!a.in_at || ctx.now.getTime() - new Date(a.in_at).getTime() < RECENT_DAYS * 86_400_000)) lastBooking = a.booking_id;
		} else {
			const m = await ctx.db.get<{ id: number; tracking: string }>(`SELECT id, tracking FROM models WHERE id = ?`, t.modelId);
			if (!m || m.tracking !== 'bulk') return { ok: false as const, message: 'Choose counted stock from the list.', short: [], field: 'counted' };
			if (t.optionId !== null
				&& !(await ctx.db.get(`SELECT 1 AS x FROM model_options WHERE id = ? AND model_id = ?`, t.optionId, m.id))) return {
					ok: false as const, message: 'That option isn’t one of this model’s.', short: [], field: 'counted'
				};
			modelId = m.id;
			optionId = t.optionId;
		}
		let bookingId = input.bookingId ?? null;
		if (bookingId !== null && !(await ctx.core.booking(bookingId))) return { ok: false as const, message: `There is no booking #${bookingId}.`, short: [], field: 'booking' };
		bookingId ??= lastBooking;
		const booking = bookingId ? await ctx.core.booking(bookingId) : undefined;
		// Counted pieces reported from their return were put in repair by the count back already (opencinecheck.com/docs/catalog/counted-stock).
		let already = false;
		if (modelId && input.source === 'return') {
			if (!bookingId) return { ok: false as const, message: 'Which booking did they come back on?', short: [] };
			const dmg = await ctx.db.get<{ n: number }>(
				`SELECT coalesce(sum(qty), 0) AS n FROM bulk_moves WHERE booking_id = ? AND model_id = ? AND kind = 'damaged' AND coalesce(option_id, 0) = ?`,
				bookingId, modelId, optionId ?? 0
			);
			const told = await ctx.db.get<{ n: number }>(
				`SELECT coalesce(sum(qty), 0) AS n FROM ${T} WHERE booking_id = ? AND model_id = ? AND coalesce(option_id, 0) = ? AND source = 'return'`,
				bookingId, modelId, optionId ?? 0
			);
			if (qty > Number(dmg?.n ?? 0) - Number(told?.n ?? 0)) return { ok: false as const, message: 'That is more than were counted back damaged and not reported yet.', short: [] };
			already = true;
		}
		// Reported again while one is open: say where it is instead of a second one.
		const dup = itemId
			? await ctx.db.get<{ id: number }>(`SELECT id FROM ${T} WHERE item_id = ? AND status IN ${BLOCKING} ORDER BY id LIMIT 1`, itemId)
			: kitId
				? await ctx.db.get<{ id: number }>(`SELECT id FROM ${T} WHERE kit_id = ? AND status IN ${BLOCKING} ORDER BY id LIMIT 1`, kitId)
				: undefined;
		if (dup) return { ok: false as const, message: `It already has an open incident, #${dup.id}. Add a note to that one instead.`, short: [], field: 'what' };
		const draft: Incident = {
			id: 0, kind: input.kind, status: 'open', item_id: itemId, kit_id: kitId, model_id: modelId, option_id: optionId, qty,
			booking_id: bookingId, borrower_id: booking?.borrower_id ?? null, summary: input.summary, part: partText(input.part), source: input.source, held: 0,
			reported_at: ctx.now.toISOString(), reported_by: ctx.staffId, closed_at: null
		};
		const out = await takeOut(ctx, draft, input.force === true, already);
		if (!out.ok && !out.out) return { ok: false as const, message: out.short.length ? `${out.message} ${shortWords(out.short)}` : out.message, short: out.short };
		const held = out.ok ? 1 : 0;
		const id = Number(
			(
				await ctx.db.run(
					`INSERT INTO ${T} (kind, status, item_id, kit_id, model_id, option_id, qty, booking_id, borrower_id, summary, part, source, held, reported_at, reported_by) VALUES (?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					input.kind, itemId, kitId, modelId, optionId, qty, bookingId, draft.borrower_id, input.summary.slice(0, 300), draft.part, input.source, held, draft.reported_at, ctx.staffId
				)
			).lastInsertRowid
		);
		await flag(ctx.db, id, out.short, ctx.now);
		await ctx.core.audit('incident_opened', 'incident', id, {
			kind: input.kind, source: input.source, unit: itemId ? 'item' : kitId ? 'kit' : 'counted', short: out.short.length,
			...(bookingId ? { booking: bookingId } : {})
		});
		const what = await unitWords(ctx.db, draft);
		const msg = held
			? `Incident #${id} opened. ${what} is ${input.kind === 'loss' && !modelId ? 'marked lost' : 'out of service'}: it can’t be booked or go out until the incident is resolved.${out.short.length ? ` ${shortWords(out.short)}` : ''}`
			: `Incident #${id} opened. ${what} is out with someone now; ${input.kind === 'loss' ? 'checked in after all, it is back and the incident closes' : 'it goes out of service when it is checked in'}.`;
		return { ok: true as const, id, message: msg, short: out.short };
	});
}

export async function getIncident(db: PluginDb, id: number): Promise<Incident | undefined> {
	return db.get<Incident>(`SELECT * FROM ${T} WHERE id = ?`, id);
}
const openTickets = (db: PluginDb, id: number) =>
	db.get<{ n: number }>(`SELECT count(*) AS n FROM ${K} WHERE incident_id = ? AND status IN ('open', 'in_progress', 'waiting_parts')`, id).then((r) => Number(r?.n ?? 0));

/** Move an incident to another status, and the gear with it: out of service, back, or retired. */
export async function setIncidentStatus(ctx: Ctx, id: number, to: IncidentStatus, opts: { internal?: boolean } = {}): Promise<{ ok: boolean; message: string }> {
	return ctx.core.transaction(async () => {
		const i = await getIncident(ctx.db, id);
		if (!i) return { ok: false, message: 'That incident isn’t here.' };
		if (!opts.internal) {
			const why = moveProblem(i.status, to, { openTickets: await openTickets(ctx.db, id) });
			if (why) return { ok: false, message: why };
		}
		const was = i.status;
		const others = await othersBlocking(ctx.db, i);
		const effect = blocks(was) === blocks(to) && to !== 'written_off' ? 'keep' : serviceAfter(to, others);
		let said = '';
		let held = i.held;
		if (effect === 'out') {
			// Opened again: the damage is a fact, so it goes out of service even when bookings ahead are left short.
			const r = await takeOut(ctx, i, true);
			if (r.ok) {
				held = 1;
				await flag(ctx.db, id, r.short, ctx.now);
				said = r.short.length ? ` It is out of service again. ${shortWords(r.short)}` : ' It is out of service again.';
			} else said = r.out ? ' It is out with someone; it goes out of service when it is checked in.' : ` ${r.message}`;
		} else if (effect === 'back') {
			said = await putBack(ctx, i);
			held = 0;
		} else if (effect === 'retire') {
			said = await retire(ctx, i);
			held = 0;
		} else if (effect === 'keep' && !blocks(to) && others > 0) {
			said = ' Another open incident still keeps the same gear out of service.';
			held = 0;
		}
		if (!blocks(to)) await ctx.db.run(`DELETE FROM ${F} WHERE incident_id = ?`, id);
		await ctx.db.run(`UPDATE ${T} SET status = ?, held = ?, closed_at = ? WHERE id = ?`, to, held, blocks(to) ? null : ctx.now.toISOString(), id);
		await ctx.core.audit('incident_status', 'incident', id, { from: was, to });
		return { ok: true, message: `Incident #${id} is ${INCIDENT_STATUS[to].toLowerCase()}.${said}` };
	});
}

export async function addNote(ctx: Ctx, id: number, text: string): Promise<{ ok: boolean; message: string }> {
	const t = text.replace(/\s+\n/g, '\n').trim();
	if (t.length < 2) return { ok: false, message: 'Write the note first.' };
	if (t.length > 2000) return { ok: false, message: 'Keep a note under 2,000 characters.' };
	if (!(await getIncident(ctx.db, id))) return { ok: false, message: 'That incident isn’t here.' };
	const me = (await ctx.core.staff()).find((s) => s.id === ctx.staffId);
	await ctx.db.run(`INSERT INTO ${N} (incident_id, at, staff_id, staff_name, text) VALUES (?, ?, ?, ?, ?)`, id, ctx.now.toISOString(), ctx.staffId, me?.name ?? 'Staff', t);
	await ctx.core.audit('incident_note_added', 'incident', id, {});
	return { ok: true, message: 'Note added.' };
}

export async function openTicket(ctx: Ctx, incidentId: number, get: (k: string) => string): Promise<Answer & { id?: number }> {
	const r = readTicket(get);
	if (!r.ok) return { ok: false, message: 'Not opened yet. Check the marked fields.', errors: r.errors };
	return ctx.core.transaction(async () => {
		const i = await getIncident(ctx.db, incidentId);
		if (!i) return { ok: false, message: 'That incident isn’t here.' };
		if (!blocks(i.status)) return { ok: false, message: `This incident is ${INCIDENT_STATUS[i.status].toLowerCase()}. Open it again before repairing anything.` };
		const v = r.value;
		const id = Number(
			(
				await ctx.db.run(
					`INSERT INTO ${K} (incident_id, status, repairer, repairer_name, estimate_cents, actual_cents, parts, due_on, opened_at, opened_by) VALUES (?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)`,
					incidentId, v.repairer, v.repairerName, v.estimateCents, v.actualCents, v.parts, v.dueOn, ctx.now.toISOString(), ctx.staffId
				)
			).lastInsertRowid
		);
		if (i.status !== 'waiting_repair') await ctx.db.run(`UPDATE ${T} SET status = 'waiting_repair' WHERE id = ?`, incidentId);
		await ctx.core.audit('repair_ticket_opened', 'incident', incidentId, { ticket: id, repairer: v.repairer });
		return { ok: true, id, message: `Repair ticket #${id} opened. The incident waits on the repair.` };
	});
}

export async function saveTicket(ctx: Ctx, ticketId: number, get: (k: string) => string): Promise<Answer> {
	const r = readTicket(get);
	if (!r.ok) return { ok: false, message: 'Not saved. Check the marked fields.', errors: r.errors };
	return ctx.core.transaction(async () => {
		const t = await ctx.db.get<Ticket>(`SELECT * FROM ${K} WHERE id = ?`, ticketId);
		if (!t) return { ok: false, message: 'That ticket isn’t here.' };
		if (!ticketOpen(t.status)) return { ok: false, message: `Ticket #${t.id} is ${TICKET_STATUS[t.status].toLowerCase()}, so it can’t be changed.` };
		const v = r.value;
		await ctx.db.run(
			`UPDATE ${K} SET repairer = ?, repairer_name = ?, estimate_cents = ?, actual_cents = ?, parts = ?, due_on = ? WHERE id = ?`,
			v.repairer, v.repairerName, v.estimateCents, v.actualCents, v.parts, v.dueOn, ticketId
		);
		await ctx.core.audit('repair_ticket_saved', 'incident', t.incident_id, { ticket: ticketId });
		return { ok: true, message: `Ticket #${ticketId} saved.` };
	});
}

/** Move a ticket. Done: the last open ticket of an incident resolves it, and the gear is back in service (with a repair
 *  in Maintenance's service log when that is installed). Cancelled: the incident goes back to being looked into. */
export async function moveTicket(ctx: Ctx, ticketId: number, to: TicketStatus): Promise<{ ok: boolean; message: string }> {
	return ctx.core.transaction(async () => {
		const t = await ctx.db.get<Ticket>(`SELECT * FROM ${K} WHERE id = ?`, ticketId);
		if (!t) return { ok: false, message: 'That ticket isn’t here.' };
		const why = ticketMoveProblem(t.status, to);
		if (why) return { ok: false, message: why };
		await ctx.db.run(`UPDATE ${K} SET status = ?, closed_at = ? WHERE id = ?`, to, ticketOpen(to) ? null : ctx.now.toISOString(), ticketId);
		await ctx.core.audit('repair_ticket_status', 'incident', t.incident_id, { ticket: ticketId, to });
		if (ticketOpen(to)) return { ok: true, message: `Ticket #${ticketId} is ${TICKET_STATUS[to].toLowerCase()}.` };
		if ((await openTickets(ctx.db, t.incident_id)) > 0) return { ok: true, message: `Ticket #${ticketId} is ${TICKET_STATUS[to].toLowerCase()}. The incident has another ticket still open.` };
		const i = (await getIncident(ctx.db, t.incident_id))!;
		if (to === 'cancelled') {
			if (i.status === 'waiting_repair') await setIncidentStatus(ctx, i.id, 'investigating', { internal: true });
			return { ok: true, message: `Ticket #${ticketId} cancelled. The incident is being looked into again and the gear stays out of service.` };
		}
		if (i.item_id && (await ctx.core.installed()).includes('maintenance')) await ctx.core.use('maintenance', 'logRepair', {
			itemId: i.item_id, note: `Repair ticket #${ticketId} (incident #${i.id})`
		});
		const r = i.status === 'resolved' || i.status === 'written_off' ? { message: '' } : await setIncidentStatus(ctx, i.id, 'resolved', { internal: true });
		return { ok: true, message: `Ticket #${ticketId} is done. ${r.message}`.trim() };
	});
}

/** Put a ticket's cost on the borrower's invoice through Pricing. Once per ticket. */
export async function chargeTicket(ctx: Ctx, ticketId: number, amountText: string): Promise<Answer> {
	return ctx.core.transaction(async () => {
		const t = await ctx.db.get<Ticket>(`SELECT * FROM ${K} WHERE id = ?`, ticketId);
		if (!t) return { ok: false, message: 'That ticket isn’t here.' };
		const i = (await getIncident(ctx.db, t.incident_id))!;
		// One debt an incident: what is written down there isn't billed a second time.
		if (await owedOn(ctx.db, i.id)) return { ok: false, message: 'What is owed for this is written down on the incident already, so it isn’t put on an invoice too.' };
		const amount = amountText.trim() ? centsOf(amountText) : chargeDefault(t);
		const pricing = (await ctx.core.installed()).includes('pricing');
		const why = chargeProblem({ bookingId: i.booking_id, chargedInvoice: t.invoice_id, amount, pricing });
		if (why) return { ok: false, message: why, errors: amount === 'bad' || amount === null ? { amount: 'Give an amount, like 120 or 85.50.' } : undefined };
		const what = await unitWords(ctx.db, i);
		const r = await ctx.core.use<{ ok: true; invoiceId: number; number: string | null; followUp: boolean; path: string } | { ok: false; message: string }>('pricing', 'chargeBooking', {
			bookingId: i.booking_id, kind: i.kind === 'loss' ? 'loss' : 'damage', label: `Repair of ${what} (incident #${i.id}, ticket #${t.id})`, amountCents: amount as number, itemId: i.item_id ?? undefined
		});
		if (!r) return { ok: false, message: 'Pricing didn’t answer, so nothing was charged. Bill the borrower another way; the ticket keeps its costs.' };
		if (!r.ok) return { ok: false, message: r.message };
		await ctx.db.run(`UPDATE ${K} SET invoice_id = ?, charged_cents = ? WHERE id = ?`, r.invoiceId, amount, ticketId);
		await ctx.core.audit('repair_charged', 'incident', i.id, { ticket: ticketId, invoice: r.invoiceId });
		return {
			ok: true,
			message: `Added ${dollars(amount as number, await currencyOf(ctx))} to ${r.followUp ? 'a second invoice' : 'the invoice'} for booking #${i.booking_id}. It is a draft until someone issues it.`,
			action: { label: 'Open the invoice', href: r.path }
		};
	});
}

/** Ask an installed purchasing plugin for a purchase order to the supplier (its `repairOrder` service, see
 *  src/lib/plugin-api.md). Without one, a plain answer: the ticket is the record. */
export async function orderRepair(ctx: Ctx, ticketId: number): Promise<Answer> {
	const t = await ctx.db.get<Ticket>(`SELECT * FROM ${K} WHERE id = ?`, ticketId);
	if (!t) return { ok: false, message: 'That ticket isn’t here.' };
	if (t.repairer !== 'supplier') return { ok: false, message: 'This repair is done in house, so there is no supplier to order from.' };
	if (t.order_ref) return { ok: true, message: `It was ordered already: ${t.order_ref}.` };
	const i = (await getIncident(ctx.db, t.incident_id))!;
	const what = await unitWords(ctx.db, i);
	for (const id of await ctx.core.installed()) {
		if (id === ID) continue;
		const r = await ctx.core.use<{ ok: boolean; number?: string; path?: string; message?: string }>(id, 'repairOrder', {
			supplier: t.repairer_name, lines: orderLines(t, what), ref: `incident-${i.id}-ticket-${t.id}`, dueOn: t.due_on
		});
		if (r === null) continue;
		if (!r.ok) return { ok: false, message: r.message ?? 'The purchase order wasn’t made.' };
		const ref = String(r.number ?? '').slice(0, 60) || 'ordered';
		await ctx.db.run(`UPDATE ${K} SET order_ref = ? WHERE id = ?`, ref, ticketId);
		await ctx.core.audit('repair_order_asked', 'incident', i.id, { ticket: ticketId });
		return { ok: true, message: `Purchase order ${ref} made for ${t.repairer_name}.`, action: sameApp(r.path) ? { label: 'Open the purchase order', href: r.path } : undefined };
	}
	return { ok: false, message: `No purchasing plugin is installed, so no purchase order was made. Order the repair from ${t.repairer_name} yourself; this ticket keeps the estimate and parts.` };
}

// ---- Damage photos -----------------------------------------------------------------------------------------------

/** The files in a form's photos field as bytes (a box left empty sends one empty file; readPhotos skips it). */
export async function filesOf(form: FormData, name = 'photos'): Promise<Array<{ bytes: Uint8Array }>> {
	const out: Array<{ bytes: Uint8Array }> = [];
	for (const v of form.getAll(name).slice(0, 50)) if (v && typeof v === 'object' && 'arrayBuffer' in v) out.push({ bytes: new Uint8Array(await (v as File).arrayBuffer()) });
	return out;
}
export const photoTotal = (db: PluginDb, incidentId: number) => db.get<{ n: number }>(`SELECT count(*) AS n FROM ${P} WHERE incident_id = ?`, incidentId).then((r) => Number(r?.n ?? 0));
/** A caption as typed: one line, at most 200 characters. */
export const captionOf = (f: FormData) => String(f.get('caption') ?? '').replace(/\s+/g, ' ').trim().slice(0, PHOTO_LIMITS.captionMax);

/** Keep photos already checked (readPhotos) on an incident, one caption for them all. Audited as the incident and how
 *  many, never the caption. */
export async function keepPhotos(ctx: Ctx, incidentId: number, photos: PhotoIn[], caption: string): Promise<{ ok: true; count: number } | { ok: false; message: string }> {
	if (!photos.length) return { ok: true, count: 0 };
	return ctx.core.transaction(async () => {
		// Counted again inside the write: two uploads at once never pass the most an incident keeps.
		if ((await photoTotal(ctx.db, incidentId)) + photos.length > PHOTO_LIMITS.perIncident) return {
			ok: false as const, message: `An incident keeps up to ${PHOTO_LIMITS.perIncident} photos. Remove some to add these.`
		};
		for (const ph of photos)
			await ctx.db.run(
				`INSERT INTO ${P} (incident_id, type, w, h, size, hash, b64, caption, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				incidentId, ph.type, ph.w, ph.h, ph.bytes.length, createHash('sha256').update(ph.bytes).digest('hex'), Buffer.from(ph.bytes).toString('base64'), caption, ctx.staffId, ctx.now.toISOString()
			);
		await ctx.core.audit('incident_photos_added', 'incident', incidentId, { photos: photos.length });
		return { ok: true as const, count: photos.length };
	});
}

/** Add photos to an incident from the files a form sent. Errors are for the photos field. */
export async function addPhotos(ctx: Ctx, incidentId: number, files: Array<{ bytes: Uint8Array }>, caption: string): Promise<Answer> {
	if (!(await getIncident(ctx.db, incidentId))) return { ok: false, message: 'That incident isn’t here.' };
	if (!files.some((f) => f.bytes.length)) return { ok: false, message: 'Choose a photo first.', errors: { photos: 'Choose one or more photos.' } };
	const r = readPhotos(files, await photoTotal(ctx.db, incidentId), sniffImage);
	if (!r.ok) return { ok: false, message: r.error, errors: { photos: r.error } };
	const k = await keepPhotos(ctx, incidentId, r.photos, caption);
	if (!k.ok) return { ok: false, message: k.message, errors: { photos: k.message } };
	return { ok: true, message: k.count === 1 ? '1 photo added.' : `${k.count} photos added.` };
}

/** Remove one photo: someone with the plugin's administrator permission, or the person who added it. */
export async function removePhoto(ctx: Ctx, photoId: number, admin: boolean): Promise<Answer> {
	const ph = await ctx.db.get<{ id: number; incident_id: number; staff_id: number | null }>(`SELECT id, incident_id, staff_id FROM ${P} WHERE id = ?`, photoId);
	if (!ph) return { ok: false, message: 'That photo was removed already.' };
	if (!admin && ph.staff_id !== ctx.staffId) return { ok: false, message: 'Only the person who added a photo, or an administrator, can remove it.' };
	await ctx.db.run(`DELETE FROM ${P} WHERE id = ?`, photoId);
	await ctx.core.audit('incident_photo_removed', 'incident', ph.incident_id, { photo: photoId });
	return { ok: true, message: 'Photo removed.' };
}
