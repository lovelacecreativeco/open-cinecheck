// Incidents and repairs (opencinecheck.com/docs/developers/notes/compared, section 7). Report damage, a loss or a problem on an item, a kit or
// counted stock, linked to the booking and borrower when known; follow it up (statuses, staff-only notes); open repair
// tickets (in house or a supplier, estimated and actual costs, parts, due date); charge a repair to the borrower on
// an invoice (Pricing) or ask a purchasing plugin for a purchase order to the supplier.
//
// Why a plugin of its own, beside Maintenance: Maintenance flags only stop a checkout; an incident takes the gear out
// of service in the core (items.status, a kit's status, counted stock's in-repair count) through core.setServiceStatus
// and core.moveCounted, so it can't be booked either, by the same count every booking uses. Closing a repair (or
// resolving the incident) puts it back the same way, and logs a repair in Maintenance's service log when that is
// installed (Maintenance's `logRepair` service). When bookings ahead would be left short, the report says so and names
// them; staff may take it out anyway, and those bookings are flagged (a warning on each) until the repair is over.
//
// Damage photos (p_incidents_photos): JPEG, PNG or WebP checked by their bytes, added with the report, from a return
// or later on the incident, shown to signed-in staff only through `files` (/p/incidents/files/photo?id=N), never a
// public address.
//
// The audit log gets ids, statuses and counts only: never a summary, a note, a caption, a cost or a charge.
import type { CoreApi, Plugin } from '../../lib/plugin-api.ts';
import { inSiteWords, intOf, mig, str, keptBy, namedBy } from '../kit.ts';
import { sniffImage } from '../../lib/images.ts';
import {
	INCIDENT_KINDS, INCIDENT_STATUS, blocks, isKind, isStatus, isTicketStatus, readReport, type IncidentKind, type IncidentStatus,
	photoCount, readPhotos
} from './rules.ts';
import { followActions, followHooks, followMigration, repairPaper } from './follow.ts';
import { mayTell, photoWords, tell, toldMigration, type Told } from './told.ts';
import {
	backNotes, owedActions, owedEmails, owedEvents, owedMigration, owedPage, owedRoutes, owedSchemas, owedScopes, personNotices, receipt,
	remind, standsInTheWay
} from './owed.ts';
import { withPageApi } from '../../lib/page-api.ts';
import { pageApi } from './page-api.ts';
import { homeWidgets } from './home.ts';
import { behindIncidents, owedIncome, repairCosts } from './costs.ts';
import { dimensions, figures, reports } from './figures.ts';
import {
	ID, T, N, F, K, P, BLOCKING, takeOut, flag, partText, type ReportInput, openIncident, getIncident, setIncidentStatus, addNote,
	openTicket, saveTicket, moveTicket, chargeTicket, orderRepair, filesOf, captionOf, keepPhotos, addPhotos, removePhoto
} from './record.ts';
import { gearPart } from './on-gear.ts';
import { isAdmin, listPage, boardPage, incidentPage, returnedPage, signoffIssues } from './pages.ts';
export {
	currencyOf, unitWords, openIncident, getIncident, setIncidentStatus, addNote, openTicket, saveTicket, moveTicket, chargeTicket,
	orderRepair, filesOf, photoTotal, captionOf, keepPhotos, addPhotos, removePhoto, type Incident, type Ticket, type ReportInput
} from './record.ts';

const OWED = 'p_incidents_owed';

async function resolveCode(core: CoreApi, code: string): Promise<{ itemId: number } | { kitId: number } | null> {
	const f = await core.findByCode!(code.trim().slice(0, 200));
	return f?.kind === 'item' ? { itemId: f.id } : f?.kind === 'kit' ? { kitId: f.id } : null;
}

const valuesOf = (f: FormData, keys: string[]) => Object.fromEntries(keys.map((k) => [k, String(f.get(k) ?? '')]));

export const incidents: Plugin = withPageApi({
	id: ID,
	name: 'Incidents and repairs',
	description: 'Report damage, a loss or a problem with gear, follow it up and repair it. While an incident is open the gear can’t be booked or go out.',
	version: 1,
	category: 'Gear care',
	bestFor: ['everyone'],
	worksWith: [{ id: 'maintenance', line: 'closing a repair writes the gear’s service log' }, { id: 'pricing', line: 'charge the damage to the booking’s invoice' }],
	icon: 'alert',
	adds: [
		'Incidents: damage, losses and problems on items, kits and counted stock, linked to the booking and borrower',
		'What is wrong with an item, a kit or a model, and what was before, on its own page, with a form to report more',
		'A list and a board by status, with staff-only follow-up notes',
		'Gear with an open incident is out of service: it can’t be booked, and bookings it leaves short are named and flagged',
		'Repair tickets (in house or a supplier) with costs and parts; closing one puts the gear back in service',
		'Damage at a return opens an incident with one press; a repair can go on the borrower’s invoice (Pricing)',
		'Photos of the damage on each incident, up to 24, seen by staff only',
		'What is owed for lost and damaged gear: who pays, by when, part payments, receipts, and how it was settled'
	],
	// A damage photo, for signed-in staff only (the core's files route): /p/incidents/files/photo?id=N.
	files: {
		photo: {
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'id');
				const ph = id ? await ctx.db.get<{ id: number; incident_id: number; type: string; b64: string }>(`SELECT id, incident_id, type, b64 FROM ${P} WHERE id = ?`, id) : undefined;
				if (!ph) return { filename: 'missing.txt', type: 'text/plain', body: '', missing: 'That photo isn’t here. It may have been removed.' };
				const ext = ph.type === 'image/png' ? 'png' : ph.type === 'image/webp' ? 'webp' : 'jpg';
				return { filename: `incident-${ph.incident_id}-photo-${ph.id}.${ext}`, type: ph.type, body: new Uint8Array(Buffer.from(ph.b64, 'base64')), cache: 'private' as const };
			}
		},
		'repair.pdf': { make: repairPaper },
		receipt: { make: (ctx) => receipt(ctx, intOf(ctx.url.searchParams, 'id') ?? 0) }
	},
	settings: [{
		key: 'owed_blocks', label: 'Someone with a late payment for lost or damaged gear can’t book', type: 'boolean', default: false,
		hint: 'From the day after it is due until it is settled.'
	},
		{
			key: 'borrower_reports', label: 'Let people report a problem while the gear is with them', type: 'boolean', default: false,
			hint: 'From their account, with the Customer portal. It opens an incident here; the gear goes out of service when it is checked in.'
		}],
	autoEmails: owedEmails,
	apiScopes: owedScopes,
	apiSchemas: owedSchemas,
	apiRoutes: owedRoutes,
	events: [
		{ type: 'owed_changed', label: 'What is owed for gear changes, or is open again (Incidents and repairs plugin)', actions: ['owed_changed', 'owed_reopened'], about: 'incident' },
		...owedEvents,
		{ type: 'opened', label: 'An incident is reported (Incidents and repairs plugin)', actions: ['incident_opened'], about: 'incident' },
		{ type: 'status', label: 'An incident’s status changes (Incidents and repairs plugin)', actions: ['incident_status'], about: 'incident' },
		{ type: 'noted', label: 'A note is added to an incident (Incidents and repairs plugin)', actions: ['incident_note_added'], about: 'incident' },
		{ type: 'pictured', label: 'Pictures are added to an incident (Incidents and repairs plugin)', actions: ['incident_photos_added'], about: 'incident' },
		{ type: 'repair_opened', label: 'A repair ticket is opened (Incidents and repairs plugin)', actions: ['repair_ticket_opened'], about: 'incident' },
		{ type: 'repair_status', label: 'A repair ticket’s status changes (Incidents and repairs plugin)', actions: ['repair_ticket_status'], about: 'incident' },
		{ type: 'repair_changed', label: 'A repair ticket’s details change (Incidents and repairs plugin)', actions: ['repair_ticket_saved'], about: 'incident' },
		{ type: 'assigned', label: 'An incident is given to somebody to follow up (Incidents and repairs plugin)', actions: ['incident_assigned'], about: 'incident' },
		{ type: 'part_named', label: 'The part an incident is about is named (Incidents and repairs plugin)', actions: ['incident_part'], about: 'incident' },
		{ type: 'linked', label: 'An incident is put on a booking (Incidents and repairs plugin)', actions: ['incident_linked'], about: 'incident' },
		{ type: 'unlinked', label: 'An incident is taken off its booking (Incidents and repairs plugin)', actions: ['incident_unlinked'], about: 'incident' },
		{ type: 'deleted', label: 'An incident opened by mistake is deleted (Incidents and repairs plugin)', actions: ['incident_deleted'] },
		{ type: 'repair_quoted', label: 'A quote is made from a repair ticket (Incidents and repairs plugin)', actions: ['repair_quoted'], about: 'incident' },
		{ type: 'repair_ordered', label: 'A purchase order is made from a repair ticket (Incidents and repairs plugin)', actions: ['repair_order_asked'], about: 'incident' },
		{ type: 'repair_charged', label: 'A repair is put on an invoice (Incidents and repairs plugin)', actions: ['repair_charged'], about: 'incident' }
	],
	migrations: [
		mig(
			'001_incidents',
			`CREATE TABLE ${T} (
				id INTEGER PRIMARY KEY,
				kind TEXT NOT NULL CHECK (kind IN ('damage', 'loss', 'problem')),
				status TEXT NOT NULL CHECK (status IN ('open', 'investigating', 'waiting_repair', 'resolved', 'written_off')),
				item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
				kit_id INTEGER REFERENCES kits(id) ON DELETE SET NULL,
				model_id INTEGER REFERENCES models(id) ON DELETE SET NULL,
				option_id INTEGER,
				qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
				booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
				borrower_id INTEGER REFERENCES borrowers(id) ON DELETE SET NULL,
				summary TEXT NOT NULL DEFAULT '',
				source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'return')),
				held INTEGER NOT NULL DEFAULT 0,
				reported_at TEXT NOT NULL,
				reported_by INTEGER,
				closed_at TEXT
			);
			CREATE INDEX ${T}_status ON ${T}(status, reported_at);
			CREATE INDEX ${T}_item ON ${T}(item_id, status);
			CREATE INDEX ${T}_kit ON ${T}(kit_id, status);
			CREATE INDEX ${T}_booking ON ${T}(booking_id);
			CREATE TABLE ${N} (
				id INTEGER PRIMARY KEY,
				incident_id INTEGER NOT NULL REFERENCES ${T}(id) ON DELETE CASCADE,
				at TEXT NOT NULL,
				staff_id INTEGER,
				staff_name TEXT NOT NULL,
				text TEXT NOT NULL
			);
			CREATE INDEX ${N}_incident ON ${N}(incident_id, at);
			CREATE TABLE ${F} (
				incident_id INTEGER NOT NULL REFERENCES ${T}(id) ON DELETE CASCADE,
				booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
				what TEXT NOT NULL,
				needs INTEGER NOT NULL,
				free INTEGER NOT NULL,
				at TEXT NOT NULL,
				PRIMARY KEY (incident_id, booking_id)
			);
			CREATE INDEX ${F}_booking ON ${F}(booking_id);
			CREATE TABLE ${K} (
				id INTEGER PRIMARY KEY,
				incident_id INTEGER NOT NULL REFERENCES ${T}(id) ON DELETE CASCADE,
				status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'waiting_parts', 'done', 'cancelled')),
				repairer TEXT NOT NULL CHECK (repairer IN ('in_house', 'supplier')),
				repairer_name TEXT NOT NULL DEFAULT '',
				estimate_cents INTEGER,
				actual_cents INTEGER,
				parts TEXT NOT NULL DEFAULT '',
				due_on TEXT,
				opened_at TEXT NOT NULL,
				opened_by INTEGER,
				closed_at TEXT,
				invoice_id INTEGER,
				charged_cents INTEGER,
				order_ref TEXT NOT NULL DEFAULT ''
			);
			CREATE INDEX ${K}_incident ON ${K}(incident_id, status);`
		),
		// Damage photos: the picture's bytes as base64 text (both databases), its type and size from its bytes.
		mig(
			'002_photos',
			`CREATE TABLE ${P} (
				id INTEGER PRIMARY KEY,
				incident_id INTEGER NOT NULL REFERENCES ${T}(id) ON DELETE CASCADE,
				type TEXT NOT NULL CHECK (type IN ('image/jpeg', 'image/png', 'image/webp')),
				w INTEGER NOT NULL,
				h INTEGER NOT NULL,
				size INTEGER NOT NULL,
				hash TEXT NOT NULL,
				b64 TEXT NOT NULL,
				caption TEXT NOT NULL DEFAULT '',
				staff_id INTEGER,
				created_at TEXT NOT NULL
			);
			CREATE INDEX ${P}_incident ON ${P}(incident_id, id);`
		),
		owedMigration,
		toldMigration,
		// Which part broke, so a report can say what breaks most.
		mig('005_part', `ALTER TABLE ${T} ADD COLUMN part TEXT NOT NULL DEFAULT ''`),
		followMigration
	],
	menu: [
		{
			label: 'Incidents', href: `/p/${ID}`, group: 'care', icon: 'alert',
			sub: [
				{ label: 'Board by status', href: `/p/${ID}/board` },
				{ label: INCIDENT_STATUS.waiting_repair, href: `/p/${ID}?show=waiting_repair` },
				{ label: INCIDENT_STATUS.resolved, href: `/p/${ID}?show=resolved` }, { label: 'All', href: `/p/${ID}?show=all` }
			]
		},
		{
			label: 'Owed for {gear}', href: `/p/${ID}/owed`, group: 'finances', place: 'last', icon: 'receipt',
			sub: [{ label: 'Late', href: `/p/${ID}/owed?show=late` }, { label: 'Settled', href: `/p/${ID}/owed?show=settled` }, { label: 'All', href: `/p/${ID}/owed?show=all` }]
		}
	],
	// For a purchasing plugin: the repairs a supplier does, with what they cost, and a way to say they were ordered.
	provides: {
		/** Semesters' list at the end of a term: what is still open. */
		async endOfTerm(ctx) {
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${T} WHERE status IN ${BLOCKING}`))?.n ?? 0);
			return [{ count: n, label: 'Lost and damaged gear still open', href: `/p/${ID}` }];
		},
		/** The Customer portal: what somebody may report about gear they have out, by booking. Null while it is off. */
		async mayTell(ctx, args) {
			const list = await mayTell(ctx, Number((args as { borrowerId?: unknown })?.borrowerId) || 0);
			return list && { bookings: list, photo: photoWords() };
		},
		tell: (ctx, args) => tell(ctx, (args ?? {}) as Told, openIncident, (c, id, files) => addPhotos(c, id, files, '')),
		async supplierRepairs(ctx) {
			return ctx.db.all<{ id: number; incident_id: number; supplier: string; status: string; estimate_cents: number | null; actual_cents: number | null; due_on: string | null; order_ref: string }>(
				`SELECT id, incident_id, repairer_name AS supplier, status, estimate_cents, actual_cents, due_on, order_ref FROM ${K} WHERE repairer = 'supplier' AND status IN ('open', 'in_progress', 'waiting_parts') ORDER BY id`
			);
		},
		async noteOrder(ctx, args) {
			const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
			const ticket = Number.isInteger(a.ticketId) ? (a.ticketId as number) : 0;
			const ref = String(a.orderRef ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
			if (!ref) return { ok: false };
			const r = await ctx.db.run(`UPDATE ${K} SET order_ref = ? WHERE id = ? AND repairer = 'supplier'`, ref, ticket);
			return { ok: r.changes > 0 };
		}
	},
	homeWidgets,
	dimensions, figures, reports,
	hooks: {
		recordParts: gearPart,
		...followHooks,
		bookingCosts: repairCosts,
		bookingIncome: owedIncome,
		bookingsBehind: (ctx, e) => behindIncidents(ctx, e.records),
		keepsPerson: async (ctx, e) => [
			...(await keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${OWED} WHERE settled IS NULL AND borrower_id IN (${q})`, 'money owed for lost or damaged gear')),
			...(await keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${T} WHERE status NOT IN ('resolved', 'written_off') AND borrower_id IN (${q})`, 'an open incident'))
		],
		async beforeBooking(ctx, e) {
			const reason = await standsInTheWay(ctx, e.borrowerId);
			return reason ? { ok: false, reason } : { ok: true };
		},
		borrowerNotices: (ctx, e) => personNotices(ctx, e.borrowerId),
		async bookingSteps(ctx, e) {
			const reason = await standsInTheWay(ctx, e.borrowerId);
			return reason ? [{ done: false, label: 'Settle what you owe for gear', text: reason }] : [];
		},
		tick: remind,
		async beforeCheckout(ctx, e) {
			if (!e.itemId) return { ok: true };
			const i = await ctx.db.get<{ id: number; kind: IncidentKind }>(
				`SELECT id, kind FROM ${T} WHERE status IN ${BLOCKING} AND (item_id = ? OR (kit_id IS NOT NULL AND kit_id = ?)) ORDER BY id LIMIT 1`,
				e.itemId, e.kitId ?? 0
			);
			if (!i) return { ok: true };
			return {
				ok: false,
				reason: `${e.itemCode} has an open incident (#${i.id}, ${INCIDENT_KINDS[i.kind].toLowerCase()}). It can’t go out until the incident is resolved.`,
				action: { label: `Open incident #${i.id}`, href: `/p/${ID}/incident?id=${i.id}` }
			};
		},
		// Reported while it was out: it goes out of service now it is back.
		async afterCheckin(ctx, e) {
			if (!e.itemId) return;
			const ids = await ctx.db.all<{ id: number }>(
				`SELECT id FROM ${T} WHERE status IN ${BLOCKING} AND held = 0 AND (item_id = ? OR kit_id = (SELECT kit_id FROM items WHERE id = ?)) ORDER BY id`,
				e.itemId, e.itemId
			);
			for (const { id } of ids) {
				const i = (await getIncident(ctx.db, id))!;
				if (i.kit_id && (await ctx.db.get(`SELECT 1 AS x FROM assignments WHERE kit_id = ? AND in_at IS NULL`, i.kit_id))) continue;
				// Reported lost while it was out, and here it is: nothing is wrong with it any more.
				if (i.kind === 'loss') {
					await setIncidentStatus(ctx, id, 'resolved', { internal: true });
					continue;
				}
				const r = await takeOut(ctx, i, true);
				if (!r.ok) continue;
				await ctx.db.run(`UPDATE ${T} SET held = 1 WHERE id = ?`, id);
				await flag(ctx.db, id, r.short, ctx.now);
			}
			// The last piece of a kit with a broken piece is back: the kit goes out of service too (it couldn't while out).
			const kit = await ctx.db.get<{ kit_id: number | null; status: string | null }>(`SELECT i.kit_id, k.status FROM items i LEFT JOIN kits k ON k.id = i.kit_id WHERE i.id = ?`, e.itemId);
			if (!kit?.kit_id || kit.status !== 'in_service' || (await ctx.db.get(`SELECT 1 AS x FROM assignments WHERE kit_id = ? AND in_at IS NULL`, kit.kit_id))) return;
			const holder = await ctx.db.get<{ id: number }>(
				`SELECT id FROM ${T} WHERE status IN ${BLOCKING} AND held = 1 AND (kit_id = ? OR item_id IN (SELECT id FROM items WHERE kit_id = ?)) ORDER BY id LIMIT 1`,
				kit.kit_id, kit.kit_id
			);
			if (!holder || !ctx.core.setServiceStatus) return;
			const k = await ctx.core.setServiceStatus({ kitId: kit.kit_id, to: 'maintenance', force: true });
			if (k.ok) await flag(ctx.db, holder.id, k.short, ctx.now);
		},
		// It was given up for lost, and somebody pays or paid for it: said to whoever holds it now.
		scanNotes: backNotes,
		async scanLinks(ctx, e) {
			if (!e.found || !e.id || !e.may(`${ID}.use`)) return [];
			const i = await ctx.db.get<{ id: number }>(`SELECT id FROM ${T} WHERE kind = 'loss' AND status IN ${BLOCKING} AND ${e.found === 'item' ? 'item_id' : 'kit_id'} = ? ORDER BY id LIMIT 1`, e.id);
			return i ? [{ label: `It turned up: incident #${i.id}`, href: `/p/${ID}/incident?id=${i.id}#status` }] : [];
		},
		async bookingNotices(ctx, e) {
			const out: Array<{ tone: 'ok' | 'info' | 'warn' | 'error'; title: string; text?: string; action?: { label: string; href: string } }> = [];
			const flags = await ctx.db.all<{ incident_id: number; what: string; needs: number; free: number }>(
				`SELECT f.incident_id, f.what, f.needs, f.free FROM ${F} f JOIN ${T} t ON t.id = f.incident_id WHERE f.booking_id = ? AND t.status IN ${BLOCKING} ORDER BY f.incident_id`,
				e.bookingId
			);
			// While the booking is short its page says so already, with a link to these (notFree).
			if (flags.length && (e.status === 'out' || (e.status === 'reserved' && !(await ctx.core.shortages?.(e.bookingId))?.length)))
				out.push({
					tone: 'warn', title: 'This booking is short: gear it needs is out of service for repair',
					text: `${flags.map((f) => `${f.what}: needs ${f.needs}, ${f.free} free (incident #${f.incident_id})`).join('; ')}. Swap in another model or other times, or finish the repair before pickup.`,
					action: { label: `Open incident #${flags[0].incident_id}`, href: `/p/${ID}/incident?id=${flags[0].incident_id}` }
				});
			const mine = await ctx.db.all<{ id: number; status: IncidentStatus; kind: IncidentKind; photos: number }>(
				`SELECT t.id, t.status, t.kind, (SELECT count(*) FROM ${P} p WHERE p.incident_id = t.id) AS photos FROM ${T} t WHERE t.booking_id = ? ORDER BY t.id`,
				e.bookingId
			);
			const note = mine.length ? null : await signoffIssues(ctx, e.bookingId);
			if (note) out.push({
				tone: 'warn', title: 'The return was signed off with issues',
				text: `${note} Open an incident so it is followed up and kept out of service until it is fixed.`,
				action: { label: 'Report the damage', href: `/p/${ID}/returned?booking=${e.bookingId}` }
			});
			for (const m of mine.slice(0, 5)) out.push({
				tone: blocks(m.status) ? 'info' : 'ok',
				title: `Incident #${m.id}: ${INCIDENT_KINDS[m.kind].toLowerCase()}, ${INCIDENT_STATUS[m.status].toLowerCase()}${Number(m.photos) ? ` — ${photoCount(Number(m.photos))}` : ''}`,
				action: { label: `Open incident #${m.id}`, href: `/p/${ID}/incident?id=${m.id}` }
			});
			return out;
		},
		async notFree(ctx, e) {
			if (!e.bookingId || !e.may(`${ID}.use`)) return [];
			const flags = await ctx.db.all<{ id: number; what: string }>(
				`SELECT DISTINCT f.incident_id AS id, f.what FROM ${F} f JOIN ${T} t ON t.id = f.incident_id WHERE f.booking_id = ? AND t.status IN ${BLOCKING} ORDER BY f.incident_id`, e.bookingId
			);
			return flags.map((f) => ({ label: `Repair: ${f.what}, incident #${f.id}`, href: `/p/${ID}/incident?id=${f.id}` }));
		},
		problemLink: (_ctx, e) =>
			({ label: 'Open an incident for it', href: `/p/${ID}?report=1&item=${encodeURIComponent(e.itemCode)}&kind=damage${e.bookingId ? `&booking=${e.bookingId}` : ''}#report-fold` }),
		async bookingLinks(ctx, e) {
			const back = await ctx.db.get(
				`SELECT 1 AS x FROM assignments WHERE booking_id = ? AND in_at IS NOT NULL UNION SELECT 1 AS x FROM bulk_moves WHERE booking_id = ? AND kind = 'damaged'`,
				e.bookingId, e.bookingId
			);
			return [{
				label: back ? 'Report damage on returned gear' : 'Report damage or a problem',
				href: back ? `/p/${ID}/returned?booking=${e.bookingId}` : `/p/${ID}?report=1&booking=${e.bookingId}#report-fold`
			}];
		},
		async waiting(ctx) {
			const n = Number((await ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${T} WHERE status = 'open'`))?.n ?? 0);
			return n ? { count: n, label: n === 1 ? 'incident to look into' : 'incidents to look into', href: `/p/${ID}` } : null;
		}
	},
	async beforeUninstall({ db }) {
		const n = Number((await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${T} WHERE status IN ${BLOCKING} AND held = 1`))?.n ?? 0);
		return n
			? `${n} open ${n === 1 ? 'incident keeps its gear' : 'incidents keep their gear'} out of service. Uninstalled, that gear stays out of service until someone puts it back on its own page.`
			: null;
	},
	// Its own words in the site's words; what staff typed (what is wrong, notes, parts) is in facts and cells, kept.
	pages: inSiteWords({
		'': {
			load: listPage,
			actions: {
				async report(ctx) {
					const f = ctx.form;
					const vals = valuesOf(f, ['what', 'counted', 'qty', 'kind', 'summary', 'part', 'booking']);
					const countedV = str(f, 'counted', 20);
					const r = readReport({ kind: str(f, 'kind', 20), summary: String(f.get('summary') ?? ''), qty: str(f, 'qty', 10), counted: !!countedV });
					if (!r.ok) return { ok: false, message: 'Not opened yet. Check the marked fields.', errors: r.errors, values: vals };
					let target: ReportInput['target'] | null = null;
					const code = str(f, 'what', 60);
					if (code) {
						target = await resolveCode(ctx.core, code);
						if (!target) return { ok: false, message: `Nothing has the code ${code.toUpperCase()}.`, errors: { what: 'Scan again, or check the code.' }, values: vals };
					} else if (countedV) {
						const m = /^([mo]):(\d{1,9})$/.exec(countedV);
						if (!m) return { ok: false, message: 'Choose counted stock from the list.', errors: { counted: 'Choose from the list.' }, values: vals };
						if (m[1] === 'o') {
							const o = await ctx.db.get<{ model_id: number }>(`SELECT model_id FROM model_options WHERE id = ?`, Number(m[2]));
							if (!o) return { ok: false, message: 'Choose counted stock from the list.', errors: { counted: 'Choose from the list.' }, values: vals };
							target = { modelId: o.model_id, optionId: Number(m[2]) };
						} else target = { modelId: Number(m[2]), optionId: null };
					}
					if (!target) return { ok: false, message: 'Scan the item or kit, or choose counted stock.', errors: { what: 'Scan or type a code.' }, values: vals };
					const bookingText = str(f, 'booking', 12);
					const bookingId = bookingText ? intOf(f, 'booking') : null;
					if (bookingText && !bookingId) return { ok: false, message: 'A booking number is digits only.', errors: { booking: 'Digits only, like 12.' }, values: vals };
					// Photos are checked before anything is opened, so a bad one never leaves a report without them.
					const ph = readPhotos(await filesOf(f), 0, sniffImage);
					if (!ph.ok) return { ok: false, message: ph.error, errors: { photos: ph.error }, values: { ...vals, caption: captionOf(f) } };
					const o = await openIncident(ctx, {
						target, kind: r.kind, summary: r.summary, part: str(f, 'part', 80), qty: r.qty, bookingId, source: 'staff',
						force: f.get('force') === 'on' || f.get('force') === 'yes' || f.get('force') === 'true'
					});
					if (!o.ok) return {
						ok: false, message: o.message,
						errors: o.field ? { [o.field]: o.message } : o.short.length ? { force: 'Tick this to take it out anyway; those bookings are flagged.' } : undefined,
						values: { ...vals, caption: captionOf(f) }
					};
					await keepPhotos(ctx, o.id, ph.photos, captionOf(f));
					// Reported on the gear's own page: they stay there, with the incident one press away.
					if (ctx.record) return { ok: true, message: o.message, action: { label: 'Add photos or a note', href: `/p/${ID}/incident?id=${o.id}` } };
					return { ok: true, message: o.message, redirect: `/p/${ID}/incident?id=${o.id}&opened=1` };
				}
			}
		},
		board: { load: boardPage },
		owed: {
			load: owedPage,
			actions: {
				// Gear marked as not back at the counter: the incident that says who pays.
				async lost(ctx) {
					const item = intOf(ctx.form, 'item') ?? 0;
					const o = await openIncident(ctx, { target: { itemId: item }, kind: 'loss', summary: 'Marked lost.', bookingId: intOf(ctx.form, 'booking'), source: 'staff', force: true });
					return o.ok ? { ok: true, message: o.message, redirect: `/p/${ID}/incident?id=${o.id}&opened=1#owed` } : { ok: false, message: o.message };
				}
			}
		},
		incident: {
			record: { kind: 'incident', name: 'An incident', named: namedBy('p_incidents_incidents', "'Incident #' || id") },
			load: incidentPage,
			adminActions: ['remove'],
			actions: {
				...owedActions(isAdmin),
				...followActions(isAdmin),
				async status(ctx) {
					const to = str(ctx.form, 'to', 30);
					if (!isStatus(to)) return { ok: false, message: 'Choose a status.', errors: { to: 'Choose a status.' } };
					return setIncidentStatus(ctx, intOf(ctx.form, 'id') ?? 0, to);
				},
				async part(ctx) {
					const id = intOf(ctx.form, 'id') ?? 0, i = await getIncident(ctx.db, id), part = partText(ctx.form.get('part'));
					if (!i) return { ok: false, message: 'That incident isn’t here.' };
					if (part !== i.part) {
						await ctx.db.run(`UPDATE ${T} SET part = ? WHERE id = ?`, part, id);
						await ctx.core.audit('incident_part', 'incident', id, { named: !!part });
					}
					return { ok: true, message: part ? `Saved: ${part}.` : 'No part is named now.' };
				},
				async note(ctx) {
					const r = await addNote(ctx, intOf(ctx.form, 'id') ?? 0, String(ctx.form.get('text') ?? '').slice(0, 4000));
					return r.ok ? r : { ...r, errors: { text: r.message }, values: { text: String(ctx.form.get('text') ?? '').slice(0, 2000) } };
				},
				async ticket(ctx) {
					const g = (k: string) => String(ctx.form.get(k) ?? '');
					const r = await openTicket(ctx, intOf(ctx.form, 'id') ?? 0, g);
					return r.ok ? r : { ...r, values: valuesOf(ctx.form, ['repairer', 'repairer_name', 'estimate', 'actual', 'parts', 'due']) };
				},
				async saveTicket(ctx) {
					const g = (k: string) => String(ctx.form.get(k) ?? '');
					const r = await saveTicket(ctx, intOf(ctx.form, 'ticket') ?? 0, g);
					return r.ok ? r : { ...r, values: valuesOf(ctx.form, ['repairer', 'repairer_name', 'estimate', 'actual', 'parts', 'due']) };
				},
				async ticketStatus(ctx) {
					const to = str(ctx.form, 'to', 30);
					if (!isTicketStatus(to)) return { ok: false, message: 'Choose a status.' };
					return moveTicket(ctx, intOf(ctx.form, 'ticket') ?? 0, to);
				},
				async charge(ctx) {
					const r = await chargeTicket(ctx, intOf(ctx.form, 'ticket') ?? 0, str(ctx.form, 'amount', 20));
					return r.ok ? r : { ...r, values: { amount: str(ctx.form, 'amount', 20) } };
				},
				async order(ctx) {
					return orderRepair(ctx, intOf(ctx.form, 'ticket') ?? 0);
				},
				async addPhotos(ctx) {
					const r = await addPhotos(ctx, intOf(ctx.form, 'id') ?? 0, await filesOf(ctx.form), captionOf(ctx.form));
					return r.ok ? r : { ...r, values: { caption: captionOf(ctx.form) } };
				},
				async removePhoto(ctx) {
					return removePhoto(ctx, intOf(ctx.form, 'photo') ?? 0, isAdmin(ctx));
				}
			}
		},
		returned: {
			load: returnedPage,
			actions: {
				// One press from the returned page: the sign-off's note (if any) says what is wrong. Taken out of service
				// even when bookings ahead are left short: they are named and flagged on the incident.
				async fromReturn(ctx) {
					const bookingId = intOf(ctx.form, 'booking');
					const kind = str(ctx.form, 'kind', 20);
					if (!bookingId || !isKind(kind)) return { ok: false, message: 'Press the button again from the booking’s list.' };
					const note = await signoffIssues(ctx, bookingId);
					const summary = (note ?? (kind === 'damage' ? 'Damaged when it came back.' : 'A problem found when it came back.')).slice(0, 300);
					const item = intOf(ctx.form, 'item'), model = intOf(ctx.form, 'model');
					let target: ReportInput['target'];
					if (item) {
						if (!(await ctx.db.get(
							`SELECT 1 AS x FROM assignments WHERE booking_id = ? AND item_id = ? AND in_at IS NOT NULL`, bookingId, item
						))) return { ok: false, message: 'That item didn’t come back on this booking.' };
						target = { itemId: item };
					} else if (model) target = { modelId: model, optionId: intOf(ctx.form, 'option') || null };
					else return { ok: false, message: 'Press the button again from the booking’s list.' };
					const o = await openIncident(ctx, { target, kind, summary, qty: intOf(ctx.form, 'qty') ?? 1, bookingId, source: 'return', force: true });
					if (!o.ok) return { ok: false, message: o.message };
					return { ok: true, message: o.message, redirect: `/p/${ID}/incident?id=${o.id}&opened=1` };
				},
				// The returned page's form: one item that came back, what is wrong in words, and photos of it.
				async reportReturned(ctx) {
					const f = ctx.form;
					const vals = { item: str(f, 'item', 12), kind: str(f, 'kind', 20), summary: String(f.get('summary') ?? '').slice(0, 300), part: str(f, 'part', 80), caption: captionOf(f) };
					const bookingId = intOf(f, 'booking');
					if (!bookingId) return { ok: false, message: 'Open this page again from the booking.' };
					const item = intOf(f, 'item');
					const r = readReport({ kind: vals.kind, summary: vals.summary, qty: '', counted: false });
					const errors: Record<string, string> = r.ok ? {} : { ...r.errors };
					if (!item) errors.item = 'Choose the item.';
					const ph = readPhotos(await filesOf(f), 0, sniffImage);
					if (!ph.ok) errors.photos = ph.error;
					if (!r.ok || !item || !ph.ok) return { ok: false, message: 'Not opened yet. Check the marked fields.', errors, values: vals };
					if (!(await ctx.db.get(`SELECT 1 AS x FROM assignments WHERE booking_id = ? AND item_id = ? AND in_at IS NOT NULL`, bookingId, item))) return {
						ok: false, message: 'That item didn’t come back on this booking.', errors: { item: 'Choose an item from the list.' },
						values: vals
					};
					const o = await openIncident(ctx, { target: { itemId: item }, kind: r.kind, summary: r.summary, part: vals.part, bookingId, source: 'return', force: true });
					if (!o.ok) return { ok: false, message: o.message, values: vals };
					await keepPhotos(ctx, o.id, ph.photos, vals.caption);
					return { ok: true, message: o.message, redirect: `/p/${ID}/incident?id=${o.id}&opened=1` };
				}
			}
		}
	})
}, pageApi);
