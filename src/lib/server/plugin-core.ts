// What plugins may do to the core (CoreApi in plugin-api.ts), always through the core's own functions and checks.
import { sealStudentId, studentIdsProblem } from './student-ids.ts';
import { normalizeScan } from '../item-code.ts';
import { sql } from 'kysely';
import { seal, secretsProblem, unseal } from './secrets.ts';
import { emailReady, sendEmail } from './email.ts';
import { all, audit, causeNow, get, immediate, run, type Store } from './db.ts';
import { availableFor, cancelBooking, capsOf, changeReturn, countBack, countOut, countReady, createBooking, dropHeld, droppedOff, findByCode, getReady, handOverHeld, handOverSome, holdersOf, readyOn, Refusal, TO_GO, reopenBooking, scanIn, scanOut, setLine, setNote, stockDemands, transferBooking, type ScanResult } from './custody.ts';
import { readEarlier, type Earlier } from '../earlier.ts';
import { addCode, CODE_KINDS, codesOf, removeCode, type Owner } from './item-codes.ts';
import { tryScans } from './try-scans.ts';
import type { SheetRow } from './day-sheet.ts';
import { changeFits, stockFits } from '../stock.ts';
import { addItems as addCatalogItems } from './catalog.ts';
import { RECORD_KINDS } from '../plugin-api.ts';
import { shownText, startOf } from '../record-fields.ts';
import type { CoreApi, DocumentSpec } from '../plugin-api.ts';
import { checkBorrowerInput } from './borrowers.ts';
import { nowIso } from './db.ts';
import { GUIDE } from '../setup-guide.ts';
import { isSheetKey } from '../sheets.ts';

/** A scan's answer as a plugin gets it. */
const scanned = (r: ScanResult) => ({ ok: r.ok, message: r.message, ...(!r.ok && r.held ? { held: true } : {}), ...(!r.ok && r.action ? { action: r.action } : {}) });
/** "It came back earlier", checked as the check-in pages check it. */
const earlierOf = (e?: { at: Date; why: string }): { ok: true; earlier?: Earlier } | { ok: false; message: string } => (e ? readEarlier(e.at, String(e.why), new Date()) : { ok: true });

function readyOf(p: { ready(s: Record<string, unknown>): string | null }, settings: Record<string, unknown>): string | null {
	try {
		return p.ready(settings);
	} catch {
		return 'Its settings can’t be read.';
	}
}

/** Whose code it is: exactly one of the two, by a whole number. */
const ownerOf = (of: { itemId: number } | { kitId: number }): Owner => ('itemId' in of ? { itemId: Number(of.itemId) } : { kitId: Number(of.kitId) });

/**
 * The core as a plugin may use it. Every write goes through the same functions the pages use, so a plugin can't skip a
 * check or the audit log.
 * @param staffId Who is doing it, or null when nobody is signed in (a public page, a minute job).
 * @param s The transaction the hook runs in, if there is one.
 * @returns The calls a plugin finds as `ctx.core`.
 * @throws Only from `code()`, when nobody is signed in: a sign-in code belongs to one person.
 */
export function coreFor(staffId: number | null, s?: Store): CoreApi {
	const core: CoreApi = {
		borrowers: () => all(sql`SELECT id, name, group_name FROM borrowers WHERE forgotten_at IS NULL ORDER BY lower(name)`, s),
		staff: () => all(sql`SELECT id, name, role FROM staff WHERE removed_at IS NULL ORDER BY lower(name)`, s),
		booking: (id) =>
			get(
				sql`SELECT b.id, b.borrower_id, br.name AS borrower, b.status, b.pickup_at, b.return_at,
				           (SELECT count(DISTINCT coalesce(a.kit_id, -a.id)) FROM assignments a WHERE a.booking_id = b.id AND a.in_at IS NULL)
				             + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.booking_id = b.id) AS units_out,
				           (SELECT coalesce(sum(CASE WHEN ${TO_GO} > 0 THEN ${TO_GO} ELSE 0 END), 0) FROM booking_lines l WHERE l.booking_id = b.id) AS to_go
				    FROM bookings b JOIN borrowers br ON br.id = b.borrower_id WHERE b.id = ${id}`,
				s
			),
		createBooking: async (input) => {
			try {
				const lines = (input.lines ?? []).filter((l) => l.qty > 0 && (l.modelId || l.kitModelId)).map((l) =>
					({
						target: l.modelId ? { modelId: l.modelId, optionId: Number.isInteger(l.optionId) && (l.optionId as number) > 0 ? (l.optionId as number) : null } : { kitModelId: l.kitModelId! },
						qty: Math.min(999, Math.round(l.qty))
					}));
				const r = await createBooking(
					{
						borrowerId: input.borrowerId, pickupAt: input.pickupAt, returnAt: input.returnAt, note: input.note, lines,
						sets: (input.sets ?? []).map((x) => ({ id: Number(x.id), qty: Math.min(99, Math.max(0, Math.round(Number(x.qty) || 0))) })),
						staffId, byScan: input.byScan ?? !(input.lines || input.sets?.length)
					},
					s
				);
				return r.ok ? r : { ok: false, message: r.problems.map((p) => p.message).join(' ') };
			} catch (e) {
				if (e instanceof Refusal) return { ok: false, message: e.message };
				throw e;
			}
		},
		available: async ({ modelId, kitModelId, optionId, from, to, borrowerId, excludeBookingId }) => {
			const id = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
			const m = id(modelId), k = id(kitModelId), o = id(optionId);
			if ((m === null) === (k === null) || !(from instanceof Date) || !(to instanceof Date) || !(to.getTime() > from.getTime())) return 0;
			// An option of another model is no option of this one: nothing is free.
			if (o !== null && (m === null || !(await get(sql`SELECT 1 AS x FROM model_options WHERE id = ${o} AND model_id = ${m}`, s)))) return 0;
			return Math.max(
				0,
				await availableFor(m !== null ? { modelId: m, optionId: o } : { kitModelId: k! }, from, to, { borrowerId: id(borrowerId) ?? undefined, excludeBookingId: id(excludeBookingId) ?? undefined }, s)
			);
		},
		setBookingLine: async (bookingId, target, qty) => {
			const id = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
			const m = id(target?.modelId), k = id(target?.kitModelId);
			if ((m === null) === (k === null) || !Number.isInteger(qty) || qty < 0 || qty > 999) return { ok: false, message: 'Choose one model or kit and a number from 0 to 999.' };
			const r = await setLine(Number(bookingId), m !== null ? { modelId: m, optionId: id(target.optionId) } : { kitModelId: k! }, qty, staffId, s);
			return r.ok ? { ok: true, message: 'The booking’s gear is changed.' } : r;
		},
		addItems: async ({ modelId, optionId, count, serials, note, codes }) => {
			if (!Number.isInteger(count) || count < 1 || count > 200) return { ok: false as const, message: 'Add from 1 to 200 items at once.' };
			return immediate(async () => {
				const m = await get<{ tracking: string }>(sql`SELECT tracking FROM models WHERE id = ${Number(modelId)}`, s);
				if (!m) return { ok: false as const, message: 'That model doesn’t exist.' };
				if (m.tracking !== 'serial') return { ok: false as const, message: 'That model is counted, so it has no items: add to what is on hand instead.' };
				const o = optionId === null || optionId === undefined ? null : Number(optionId);
				if (o !== null
					&& !(await get(sql`SELECT 1 AS x FROM model_options WHERE id = ${o} AND model_id = ${Number(modelId)}`, s))) return { ok: false as const, message: 'That option isn’t one of this model’s.' };
				const sn = (Array.isArray(serials) ? serials : []).slice(0, count).map((x) => String(x).trim().slice(0, 100));
				const on = (Array.isArray(codes) ? codes : []).map((x) => normalizeScan(String(x)));
				if (on.length && on.length !== count) return { ok: false as const, message: 'Give one label for each item.' };
				const off = await (await import('./label-blanks.ts')).takeBlanks(on, s);
				if (off) return { ok: false as const, message: off };
				const ids = await addCatalogItems(Number(modelId), count, sn, null, s, o, on);
				const n = String(note ?? '').trim().slice(0, 300);
				if (n) for (const i of ids) await run(sql`UPDATE items SET notes = ${n} WHERE id = ${i}`, s);
				await audit('items_added', 'model', Number(modelId), { count, via: 'plugin' }, staffId, s);
				return { ok: true as const, ids };
			}, s);
		},
		addCountedStock: async ({ modelId, optionId, qty }) => {
			if (!Number.isInteger(qty) || qty < 1 || qty > 100_000) return { ok: false, message: 'Add from 1 to 100,000 pieces.' };
			return immediate(async () => {
				const m = await get<{ tracking: string }>(sql`SELECT tracking FROM models WHERE id = ${Number(modelId)}`, s);
				if (!m) return { ok: false, message: 'That model doesn’t exist.' };
				if (m.tracking !== 'bulk') return { ok: false, message: 'That model’s pieces each have a label: add items instead.' };
				const o = optionId === null || optionId === undefined ? null : Number(optionId);
				if (o !== null) {
					if ((await run(
						sql`UPDATE model_options SET on_hand = on_hand + ${qty} WHERE id = ${o} AND model_id = ${Number(modelId)}`, s
					)).changes !== 1) return { ok: false, message: 'That option isn’t one of this model’s.' };
				} else await run(sql`UPDATE models SET on_hand = on_hand + ${qty} WHERE id = ${Number(modelId)}`, s);
				await audit('stock_added', 'model', Number(modelId), { option: o ?? 0, qty, via: 'plugin' }, staffId, s);
				return { ok: true, message: `${qty} added to what is on hand.` };
			}, s);
		},
		retireItems: async (itemIds, note) => {
			const ids = [...new Set((Array.isArray(itemIds) ? itemIds : []).filter((x) => Number.isInteger(x) && x > 0))];
			if (!ids.length) return { ok: true, message: 'Nothing to retire.' };
			if (ids.length > 500) return { ok: false, message: 'Retire at most 500 items at once.' };
			return immediate(async () => {
				const rows = await all<{ id: number; model_id: number; status: string; notes: string; kit_id: number | null; code: string; out: number }>(
					sql`SELECT i.id, i.model_id, i.status, i.notes, i.kit_id, i.code, EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out FROM items i WHERE i.id IN (${sql.join(ids)})`,
					s
				);
				const live = rows.filter((r) => r.status !== 'retired');
				const out = live.filter((r) => Number(r.out));
				if (out.length) return { ok: false, message: `${out.map((r) => r.code).join(', ')} ${out.length === 1 ? 'is' : 'are'} out on a booking. Check ${out.length === 1 ? 'it' : 'them'} in first.` };
				const inKit = live.filter((r) => r.kit_id);
				if (inKit.length) return {
					ok: false,
					message: `${inKit.map((r) => r.code).join(', ')} ${inKit.length === 1 ? 'is' : 'are'} in a kit. Take ${inKit.length === 1 ? 'it' : 'them'} out of the kit first.`
				};
				const models = [...new Set(live.map((r) => r.model_id))];
				const now = new Date();
				const before = new Map<number, { caps: Awaited<ReturnType<typeof capsOf>>; demands: Awaited<ReturnType<typeof stockDemands>> }>();
				for (const m of models) before.set(m, { caps: await capsOf(m, s), demands: await stockDemands(m, s) });
				const add = String(note ?? '').trim().slice(0, 300);
				for (const r of live) await run(sql`UPDATE items SET status = 'retired', notes = ${add ? (r.notes ? `${r.notes} ${add}` : add) : r.notes} WHERE id = ${r.id}`, s);
				for (const m of models) {
					if (changeFits(before.get(m)!, { caps: await capsOf(m, s), demands: await stockDemands(m, s) }, now)) continue;
					// Put them back as they were: nothing changed.
					for (const r of live) await run(sql`UPDATE items SET status = ${r.status}, notes = ${r.notes} WHERE id = ${r.id}`, s);
					return { ok: false, message: `Without ${live.length === 1 ? 'it' : 'them'}, the bookings ahead would be short (${await holdersOf({ modelId: m }, now, s)}). Change those bookings first.` };
				}
				await audit('items_retired', 'items', null, { count: live.length, via: 'plugin' }, staffId, s);
				return { ok: true, message: `${live.length} ${live.length === 1 ? 'item' : 'items'} retired.` };
			}, s);
		},
		stockFits: async (modelId) => {
			const m = Number(modelId);
			const fits = stockFits(await capsOf(m, s), await stockDemands(m, s), new Date()) === 'yes';
			return { fits, holders: fits ? '' : await holdersOf({ modelId: m }, new Date(), s) };
		},
		transferBooking: (bookingId, to) => transferBooking(bookingId, to, staffId, s),
		handOverSome: (bookingId, to, codes) => handOverSome(bookingId, to, codes, staffId, new Date(), s),
		cancelBooking: (bookingId, o) => cancelBooking(bookingId, staffId, s, o?.told),
		reopenBooking: (bookingId) => reopenBooking(bookingId, staffId, new Date(), s),
		droppedOff: (bookingId, on = true) => droppedOff(bookingId, on, staffId, new Date(), s),
		changeReturn: (bookingId, at) => changeReturn(bookingId, at, staffId, new Date(), s),
		setBookingNote: (bookingId, note) => setNote(bookingId, note, staffId, s),
		bookingSteps: async (borrowerId) => (await import('./plugins.ts')).bookingSteps({ borrowerId: Number(borrowerId) }, s),
		installed: async () => (await all<{ id: string }>(sql`SELECT id FROM plugin_state WHERE enabled = 1 ORDER BY id`, s)).map((r) => r.id),
		transaction: (fn) => immediate(fn, s),
		seal,
		unseal,
		secretsProblem,
		sendEmail: (input) => sendEmail(input, s, staffId),
		emailReady: () => emailReady(s),
		autoEmail: async (id, input) => (await import('./auto-emails.ts')).autoEmail(id, input, staffId, s),
		autoEmails: async () => (await import('./auto-emails.ts')).autoEmails(s),
		activity: async (o) => (await import('./activity.ts')).activity({ kind: o.kind, staff: o.staff, record: o.record, before: o.before, people: o.people, may: o.may }, s),
		emailLog: async (o) => (await import('./email-queue.ts')).emailLog(o, s),
		sendEmailAgain: async (id) => (await import('./email-queue.ts')).sendAgain(id, staffId, s),
		stopEmail: async (id) => (await import('./email-queue.ts')).dontSend(id, staffId, s),
		emailCameBack: async (e) => (await import('./email-queue.ts')).emailCameBack(e, new Date(), s),
		autoEmailReady: async (id) => (await import('./auto-emails.ts')).autoEmailReady(id, s),
		changeAutoEmail: async (id, c) => (await import('./auto-emails.ts')).changeAutoEmail(id, c, staffId, s),
		contactLines: async () => (await import('./documents.ts')).letterheadLines(s),
		audit: (action, entity, entityId, data = {}) => audit(action, entity, entityId, data, staffId, s),
		payWays: async () => {
			const { enabledPlugins } = await import('./plugins.ts');
			return (await enabledPlugins(s)).filter((p) => p.plugin.payments).map((p) => ({ id: p.plugin.id, label: p.plugin.payments!.label, problem: readyOf(p.plugin.payments!, p.settings) }));
		},
		mayPay: async (invoiceId) => (await import('./plugins.ts')).mayPay(s, invoiceId),
		startPayment: async (id, req) => {
			const { enabledPlugins } = await import('./plugins.ts');
			const on = (await enabledPlugins(s)).find((p) => p.plugin.id === id && p.plugin.payments);
			if (!on) return { ok: false, error: 'That way to pay isn’t switched on.' };
			const not = readyOf(on.plugin.payments!, on.settings);
			if (not) return { ok: false, error: not };
			const may = await (await import('./plugins.ts')).mayPay(s, req.invoiceId);
			if (!may.ok) return may;
			try {
				return await on.plugin.payments!.start(
					{ settings: on.settings, fetch: (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(15_000) }), core: coreFor(staffId, s) },
					{ ...req, ...(may.until ? { until: may.until } : {}) }
				);
			} catch (e) {
				console.error(`[payments] ${id} failed:`, (e as Error).message);
				return { ok: false, error: `${on.plugin.payments!.label} couldn’t be reached. Try again in a minute.` };
			}
		},
		paymentReceived: async (e) => {
			const { paymentReceived } = await import('./plugins.ts');
			return await paymentReceived(s, e);
		},
		origin: () => (process.env.ORIGIN ?? '').replace(/\/+$/, ''),
		inboxes: async () => {
			const { enabledPlugins, pluginDb } = await import('./plugins.ts');
			const out: Array<{ id: string; label: string }> = [];
			for (const p of await enabledPlugins(s))
				if (p.plugin.inbox
					&& !(await p.plugin.inbox.ready({ settings: p.settings, db: pluginDb(s), core: coreFor(staffId, s) }).catch(() => 'unreadable'))) out.push({ id: p.plugin.id, label: p.plugin.inbox.label });
			return out;
		},
		ownMail: async () => (await (await import('./plugins.ts')).enabledPlugins(s)).filter((p) => p.plugin.ownMail).map(({ plugin, settings }) => {
			const o = plugin.ownMail!;
			let problem: string | null = 'Its settings can’t be read.';
			try { problem = secretsProblem() ?? o.ready(settings); } catch { /* said above */ }
			return { id: plugin.id, label: o.label, imap: { ...o.imap }, smtp: { ...o.smtp }, keepsSent: o.keepsSent, problem };
		}),
		ownMailToken: async (id, refresh) => {
			const on = (await (await import('./plugins.ts')).enabledPlugins(s)).find((p) => p.plugin.id === id && p.plugin.ownMail);
			// Off, or its settings emptied: the mailbox waits for it, its permission isn't gone.
			if (!on || on.plugin.ownMail!.ready(on.settings)) return { token: null, refused: false };
			return on.plugin.ownMail!.token({ settings: on.settings, fetch: (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(15_000) }) }, refresh);
		},
		readInbox: async (id, max) => {
			const { enabledPlugins, pluginDb } = await import('./plugins.ts');
			const on = (await enabledPlugins(s)).find((p) => p.plugin.id === id && p.plugin.inbox);
			if (!on) return { ok: false, error: 'That mailbox isn’t connected.' };
			const ctx = { settings: on.settings, db: pluginDb(s), core: coreFor(staffId, s) };
			const not = await on.plugin.inbox!.ready(ctx).catch(() => 'Its settings can’t be read.');
			if (not) return { ok: false, error: not };
			try {
				const messages = await on.plugin.inbox!.list({ ...ctx, fetch: (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(20_000) }) }, { max: Math.max(1, Math.min(50, Math.round(max))) });
				return { ok: true, messages };
			} catch (e) {
				console.error(`[inbox] ${id} failed:`, (e as Error).message);
				return { ok: false, error: `${on.plugin.inbox!.label} couldn’t be read. Try again in a minute, or connect the mailbox again.` };
			}
		},
		labelsPdf: async (what, format = 'sheet30', opts = {}) => {
			const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x) => Number.isInteger(x) && x > 0) : []);
			const items = ids(what.items), kits = ids(what.kits);
			if (items.length + kits.length > 1000) return { ok: false, message: 'More than 1,000 labels at once. Print them in parts.' };
			if (!items.length && !kits.length) return { ok: false, message: 'Nothing to print.' };
			const { labelsForIds } = await import('./label-data.ts');
			const { lossLines, planPrint, readChoice } = await import('./label-print.ts');
			const labels = await labelsForIds(items, kits, s);
			if (!labels.length) return { ok: false, message: 'Nothing to print: those are retired.' };
			const f = (await (await import('./label-formats.ts')).formatChoices(s)).formats.find((x) => x.id === (String(format ?? '').trim() || 'sheet30'));
			if (!f) return { ok: false, message: 'That label stock isn’t offered any more. Choose another under Labels.' };
			const { cleanTemplate, canScan } = await import('../label-template.ts'), { gridOf, sizeOf } = await import('./label-grids.ts');
			const once = opts.template === undefined ? null : cleanTemplate(opts.template, sizeOf(gridOf(f.id, f.stock)!));
			if (once && !canScan(once)) return { ok: false, message: 'A label needs its QR code, or stripes: without one nobody can scan it.' };
			const choice = once ? { design: { template: once }, fit: false } : readChoice(opts.design === undefined ? null : String(opts.design));
			const plan = choice && await planPrint(labels, f, { ...choice, fit: choice.fit || !!opts.fit }, (await (await import('./settings.ts')).readSettings(s)).name, s);
			if (!plan) return { ok: false, message: 'That label design was deleted, or is for labels of another size.' };
			if (plan.refused) return { ok: false, message: plan.refused };
			const pdf = await plan.file({ skip: opts.skip });
			if (!opts.peek) {
				await (await import('./label-queue.ts')).labelsPrinted(labels.map((l) => l.code), new Date(), s);
				await audit('labels_printed', 'labels', null, { labels: labels.length, format: f.id }, staffId, s);
			}
			return { ok: true, pdf, count: labels.length, lost: lossLines(plan.losses).map(({ code, words }) => ({ code, words })) };
		},
		labelQueue: async () => (await (await import('./label-queue.ts')).labelsWaiting(1000, s)).map(({ by: _by, ...l }) => l),
		queueLabels: async (what) => {
			const n = await (await import('./label-queue.ts')).queueLabels({ items: what.items, kits: what.kits }, staffId, s);
			if (n) await audit('labels_queued', 'labels', null, { labels: n }, staffId, s);
			return n;
		},
		blankLabels: async (count) => (await import('./label-blanks.ts')).makeBlanks(count, staffId, s),
		dropLabels: async (what) => (await import('./label-queue.ts')).dropLabels({ items: what.items, kits: what.kits }, staffId, s),
		labelsPrinted: async (codes) => {
			const n = await (await import('./label-queue.ts')).labelsPrinted(codes.slice(0, 1000).map((c) => String(c).trim().toUpperCase()), new Date(), s);
			if (n) await audit('labels_printed', 'labels', null, { labels: n, format: 'elsewhere' }, staffId, s);
			return n;
		},
		labelFormats: async () => (await (await import('./label-formats.ts')).formatChoices(s)).formats.map((f) => ({ id: f.id, label: f.label })),
		labelChoices: async () => {
			const { gridOf } = await import('./label-grids.ts'), { formats } = await (await import('./label-formats.ts')).formatChoices(s);
			return {
				formats: formats.map((f) => { const g = gridOf(f.id, f.stock)!; return { id: f.id, label: f.label, w: g.labelW, h: g.labelH, perPage: f.perPage, sheet: f.sheet, dpi: g.dpi ?? null }; }),
				fields: await (await import('./label-pieces.ts')).labelFields(s)
			};
		},
		labelDesigns: async () => (await import('./label-designs.ts')).designRows(s),
		saveLabelDesign: async (id, input) => (await import('./label-designs.ts')).saveDesign(id, input, staffId, s),
		removeLabelDesign: async (id) => (await import('./label-designs.ts')).removeDesign(id, staffId, s),
		labelTestPdf: async (format) => {
			const f = await (await import('./label-formats.ts')).resolveFormat(String(format ?? ''), s);
			if (!f) return { ok: false, message: 'That label stock isn’t offered: check its numbers.' };
			const id = String(format ?? '').trim() || 'sheet30', grid = (await import('./label-grids.ts')).gridOf(id, typeof f.format === 'object' ? f.format : null);
			const pdf = grid && await (await import('./label-print.ts')).testPage(id, grid, null, s);
			return pdf ? { ok: true, pdf } : { ok: false, message: 'That label stock failed its check.' };
		},
		itemValues: async (ids) => (await import('./plugins.ts')).itemValues(Array.isArray(ids) ? ids.map(Number) : [], s),
		modelValues: async (ids) => (await import('./plugins.ts')).modelValues(Array.isArray(ids) ? ids.map(Number) : [], s),
		gearPictures: async (of) => {
			const p = await import('./pictures.ts'), t = p.targetOf(of);
			if (!(await p.hasTarget(t, s))) return null;
			return (await p.picturesOf(t, s)).map((r) => ({ id: r.id, src: r.src, alt: r.alt, w: r.w, h: r.h, from: r.credit, from_url: r.credit_url }));
		},
		addGearPicture: async (of, picture, about) => {
			const p = await import('./pictures.ts'), t = p.targetOf(of);
			if (!(await p.hasTarget(t, s))) return { ok: false, field: 'picture', message: 'That isn’t in the catalog any more.' };
			const from = p.cameFrom(String(about?.from ?? ''));
			if (!from) return { ok: false, field: 'from', message: p.NOT_AN_ADDRESS };
			const r = await p.addPicture(t, picture, String(about?.shows ?? ''), staffId, s, new Date(), from);
			return r.ok ? r : { ok: false, field: r.field === 'alt' ? 'shows' : 'picture', message: r.error };
		},
		mainGearPicture: async (of, id) => (await import('./pictures.ts').then((p) => p.makeMain(p.targetOf(of), Number(id), s))),
		removeGearPicture: async (of, id) => (await import('./pictures.ts').then((p) => p.removePicture(p.targetOf(of), Number(id), staffId, s))),
		pictureSites: async () => (await import('./picture-links.ts')).pictureSites(s),
		setPictureSites: async (sites) => {
			const p = await import('./picture-links.ts'), r = await p.setPictureSites(Array.isArray(sites) ? sites.map(String) : [], staffId, s);
			return r.ok ? { ok: true, sites: r.sites } : r;
		},
		pictureLinks: async (q) => (await import('./picture-links.ts')).pictureLinks({ ...q, limit: Math.min(200, Math.max(1, Number(q?.limit ?? 50))) }, s),
		addPictureLink: async (of, url) => {
			const p = await import('./picture-links.ts'), pics = await import('./pictures.ts'), t = pics.targetOf(of);
			return immediate(async () => {
				if (!(await pics.hasTarget(t, s))) return { ok: false, message: 'That isn’t in the catalog any more.' };
				const q = await p.queueLinks(t, String(url ?? ''), { staffId, one: true }, s);
				if (q.left.length) return { ok: false, message: `That link ${q.left[0].why}.` };
				return { ok: true, link: q.ids[0] ?? null };
			}, s);
		},
		retryPictureLink: async (id) => (await (await import('./picture-links.ts')).retryLinks(Number(id), s)) > 0,
		forgetPictureLink: async (id) => (await (await import('./picture-links.ts')).forgetLinks({ id: Number(id) }, s)) > 0,
		modelPictures: async (e) =>
			(await import('./pictures.ts')).modelPictures(
				{ modelIds: Array.isArray(e?.modelIds) ? e.modelIds.map(Number) : [], kitModelIds: Array.isArray(e?.kitModelIds) ? e.kitModelIds.map(Number) : [] },
				s
			),
		extraCharges: async (bookingId) => (await import('./plugins.ts')).extraCharges(Number(bookingId), s),
		bookingCosts: async (ids) => (await import('./plugins.ts')).bookingCosts(Array.isArray(ids) ? ids.map(Number) : [], s),
		bookingResults: async (ids) => [...(await (await import('./booking-results.ts')).bookingResults(Array.isArray(ids) ? ids.map(Number) : [], s)).values()],
		bookingsBehind: async (records) => (await import('./booking-results.ts')).bookingsBehind(Array.isArray(records) ? records : [], s),
		billTo: async (kind, ref, borrowerId) => (await import('./plugins.ts')).billTo({ kind: String(kind), ref: Number(ref), borrowerId: Number(borrowerId) }, s),
		findByStudentId: async (id) => (await import('./student-ids.ts')).findByStudentId(String(id ?? ''), s),
		setStudentId: async (borrowerId, id) => (await import('./student-ids.ts')).setStudentId(Number(borrowerId), String(id ?? ''), staffId, s),
		sealStudentId: (id) => sealStudentId(String(id ?? '')),
		studentIdsProblem: () => studentIdsProblem(),
		findOrCreateBorrower: async (input) => {
			// A roster row with a student ID and no email: the ID is who they are.
			const id = typeof input?.studentId === 'string' && !String(input.email ?? '').trim() ? input.studentId : '';
			const c = checkBorrowerInput(id ? { ...input, email: 'none@example.invalid' } : input);
			if (!c.ok) return c;
			const v = id ? { ...c.values, email: '' } : c.values;
			const ids = await import('./student-ids.ts');
			if (id && !ids.studentIdReadable(id)) return { ok: false as const, field: 'email' as const, message: ids.studentIdsProblem() ?? 'A student ID is 3 to 40 letters and digits.' };
			return immediate(async () => {
				const known = id ? await ids.findByStudentId(id, s) : null;
				if (known) return { ok: true as const, id: known.id, created: false };
				const had = v.email ? await get<{ id: number }>(sql`SELECT id FROM borrowers WHERE lower(email) = ${v.email} ORDER BY id LIMIT 1`, s) : undefined;
				if (had) return { ok: true as const, id: Number(had.id), created: false };
				const r = await run(sql`INSERT INTO borrowers (name, email, phone, group_name, notes, created_at) VALUES (${v.name}, ${v.email}, ${v.phone}, ${v.group}, '', ${nowIso()})`, s);
				const made = Number(r.lastInsertRowid);
				if (v.group) await (await import('./rules.ts')).ensureGroup(v.group, s);
				await audit('borrower_created', 'borrower', made, { via: 'plugin' }, staffId, s);
				if (id) await ids.setStudentId(made, id, staffId, s);
				return { ok: true as const, id: made, created: true };
			}, s);
		},
		updateBorrower: async (id, input) => {
			const had = Number.isInteger(id) && id > 0
				? await get<{ name: string; email: string; phone: string; group_name: string }>(sql`SELECT name, email, phone, group_name FROM borrowers WHERE id = ${id} AND forgotten_at IS NULL`, s)
				: undefined;
			if (!had) return { ok: false as const, field: 'id' as const, message: 'That person isn’t on file any more.' };
			const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
			// Only what changes is checked: a phone somebody wrote their own way years ago is no reason to refuse a new group.
			const fresh = (v: unknown, was: string): v is string => typeof v === 'string' && v !== was;
			const c = checkBorrowerInput({
				name: fresh(o.name, had.name) ? o.name : 'Kept', email: fresh(o.email, had.email) ? o.email : 'kept@example.invalid',
				phone: fresh(o.phone, had.phone) ? o.phone : '', group: fresh(o.group, had.group_name) ? o.group : ''
			});
			if (!c.ok) return { ok: false as const, field: c.field, message: c.field === 'group' ? 'Keep the group under 80 characters.' : c.message };
			const next = {
				name: fresh(o.name, had.name) ? c.values.name : had.name, email: fresh(o.email, had.email) ? c.values.email : had.email,
				phone: fresh(o.phone, had.phone) ? c.values.phone : had.phone,
				group_name: fresh(o.group, had.group_name) ? c.values.group : had.group_name
			};
			const changed = (['name', 'email', 'phone', 'group_name'] as const).filter((k) => next[k] !== had[k]);
			if (!changed.length) return { ok: true as const, changed: [] };
			return immediate(async () => {
				if (changed.includes('email')) {
					const other = await get<{ id: number }>(sql`SELECT id FROM borrowers WHERE lower(email) = ${next.email} AND id <> ${id} LIMIT 1`, s);
					if (other) return { ok: false as const, field: 'email' as const, message: 'Another customer record already uses that email address.' };
				}
				await run(sql`UPDATE borrowers SET name = ${next.name}, email = ${next.email}, phone = ${next.phone}, group_name = ${next.group_name} WHERE id = ${id}`, s);
				if (changed.includes('group_name') && next.group_name) await (await import('./rules.ts')).ensureGroup(next.group_name, s);
				const words = changed.map((k) => (k === 'group_name' ? 'group' : k));
				await audit('borrower_saved', 'borrower', id, { via: 'plugin', fields: words.join(',') }, staffId, s);
				return { ok: true as const, changed: words };
			}, s);
		},
		removeDetails: async (id) => {
			const r = await (await import('./old-records.ts')).forgetPerson(Number(id), staffId, undefined, s);
			return r.ok ? r : { ok: false as const, message: (await import('./old-records.ts')).keptWords(r.why) };
		},
		use: async (pluginId, service, args) => (await import('./plugins.ts')).useService(String(pluginId), String(service), args, staffId, s) as Promise<never>,
		pluginEvents: async () => (await import('./plugins.ts')).pluginEvents(s),
		events: async () => (await import('./operate.ts')).eventsNow(s),
		pluginPages: async () => (await import('./plugins.ts')).pluginPages(s),
		recordPages: async () => (await import('./plugins.ts')).recordPages(s),
		recordNames: async (kind, ids) => (await import('./plugins.ts')).recordNames(String(kind), ids, s),
		operations: async () => (await import('./operate.ts')).operations(s),
		operate: async (op, args, who) => (await import('./operate.ts')).operate(String(op), args, Number(who), s),
		because: async (cause, fn) => (await import('./db.ts')).because(String(cause), fn),
		cause: () => causeNow(),
		staffMay: async (who, permission) => { const h = await (await import('./roles.ts')).holderOfStaff(Number(who), s); return !!h && (h.all || h.perms.includes(permission)); },
		reports: async (who, may) => (await import('./figures.ts')).staffReports(who === null ? null : Number(who), s, undefined, may),
		home: async (who) => (await import('./widgets.ts')).staffHome(Number(who), s),
		currency: async () => (await import('./gear-lists.ts')).currencyNow(s),
		kioskModes: async () => (await import('./plugins.ts')).kioskModes(staffId, s),
		placeLocation: async (id, place) => {
			const l = await import('./locations.ts');
			const at = (await l.locations(s)).findIndex((x) => x.id === Number(id)) + 1;
			return at > 0 && (at === Number(place) || (await l.placeLocation(Number(id), Number(place), staffId, s)));
		},
		changeItem: async (id, c) => (await import('./item-edit.ts')).changeItem(Number(id), c, staffId, s),
		scanOut: async (bookingId, code) => {
			try {
				const stop = await (await import('./plugins.ts')).scanStop('out', Number(bookingId), String(code), s);
				if (stop) return { ok: false, message: stop.message, ...(stop.list ? { action: stop.list } : {}) };
				const r = await scanOut(Number(bookingId), String(code), staffId, new Date(), s);
				const notes = r.ok && r.gear ? await (await import('./plugins.ts')).scanNotes({ way: 'out', bookingId: Number(bookingId), ...r.gear }, s) : [];
				return { ...scanned(r), ...(notes.length ? { notes } : {}) };
			} catch (e) {
				if (e instanceof Refusal) return { ok: false, message: e.message };
				throw e;
			}
		},
		scanIn: async (code, o = {}) => {
			const e = earlierOf(o.earlier);
			if (!e.ok) return e;
			const stop = await (await import('./plugins.ts')).scanStop('in', o.bookingId ? Number(o.bookingId) : null, String(code), s);
			if (stop) return { ok: false, message: stop.message };
			const r = await scanIn(String(code), staffId, { ...(o.bookingId ? { bookingId: Number(o.bookingId) } : {}), earlier: e.earlier }, s);
			const notes = r.ok && r.itemId && r.bookingId ? await (await import('./plugins.ts')).scanNotes({ way: 'in', bookingId: r.bookingId, itemIds: [r.itemId], kitId: null }, s) : [];
			return { ok: r.ok, message: r.message, bookingId: r.bookingId, ...(r.ok && r.itemId ? { itemId: r.itemId } : {}), ...(notes.length ? { notes } : {}) };
		},
		countOut: async (o) => {
			try {
				return scanned(await countOut(Number(o.bookingId), Number(o.lineId), Number(o.qty), o.optionId ?? null, staffId, new Date(), s));
			} catch (e) {
				if (e instanceof Refusal) return { ok: false, message: e.message };
				throw e;
			}
		},
		setAside: async (bookingId, what) => {
			const id = Number(bookingId);
			const stop = 'code' in what ? await (await import('./plugins.ts')).scanStop('out', id, String(what.code), s) : null;
			if (stop) return { ok: false, message: stop.message };
			const r = 'code' in what
				? await getReady(id, String(what.code), staffId, new Date(), s)
				: await countReady(id, Number(what.lineId), Number(what.qty), what.optionId ?? null, staffId, new Date(), s);
			const n = (await readyOn([id], s)).get(id);
			return { ok: r.ok, message: r.message, ...(n ? { ready: n.ready, toGo: n.toGo } : {}) };
		},
		putBack: (bookingId, id) => dropHeld(Number(bookingId), Number(id), s),
		handOver: (bookingId) => handOverHeld(Number(bookingId), staffId, new Date(), s),
		countIn: async (o) => {
			const e = earlierOf(o.earlier);
			if (!e.ok) return e;
			const r = await countBack(
				Number(o.bookingId), Number(o.lineId), o.optionId ?? null,
				{ back: Number(o.back), missing: Number(o.missing ?? 0), damaged: Number(o.damaged ?? 0), note: o.note, earlier: e.earlier },
				staffId, new Date(), s
			);
			return { ok: r.ok, message: r.message };
		},
		findByCode: (code) => findByCode(String(code ?? ''), s),
		codesOf: (of) => codesOf(ownerOf(of), s),
		addCode: async (of, code, kind = '') => {
			if (!CODE_KINDS.includes(kind)) return { ok: false, message: 'A code is a printed one, an NFC tag or an RFID tag.' };
			const r = await addCode(ownerOf(of), String(code ?? '').slice(0, 1000), kind, staffId, s);
			return r.ok ? r : { ok: false, message: r.message };
		},
		removeCode: (of, code) => removeCode(ownerOf(of), String(code ?? ''), staffId, s),
		tryScans: async (on, codes) => (await tryScans(on, codes.map(String), staffId, new Date(), s)).map((r, i) => ({ code: String(codes[i]), ...scanned(r) })),
		bookingList: async (id, kind, o) => {
			const lists = await import('./gear-lists.ts');
			const list = lists.LIST_KINDS.includes(kind) ? await lists.gearList(Number(id), kind, {}, s) : null;
			if (!list) return null;
			if (o?.people === false) list.booking = { ...list.booking, borrower: '', note: '' };
			const table = o?.table && list.groups.length ? { table: lists.listTable(list, await lists.currencyNow(s), { boxes: false }) } : {};
			const r = o?.pdf ? await lists.listPdf(list, {}, s) : null;
			return { ...list, ...table, ...(r?.ok ? { pdf: { filename: r.filename, bytes: r.pdf } } : {}) };
		},
		dayAtCounter: async (day) => {
			const { daySheet } = await import('./day-sheet.ts');
			const d = await daySheet(day, { phones: false }, s);
			const row = (r: SheetRow) => ({ id: r.id, borrower: r.borrower, pickup_at: r.pickup_at, return_at: r.return_at, gear: r.gear });
			return {
				pickups: d.pickups.map(row), back: d.back.map(row), late: d.late.map(row),
				dropped: d.dropped.map((r) => ({ ...row(r), dropped_at: r.dropped_at })),
				keep: await (await import('./turnaround.ts')).keepAtCounter(day, {}, s)
			};
		},
		fieldsOf: async (kind, id) =>
			(await (await import('./record-fields.ts')).fieldViews(kind, Number(id), 'staff', s)).map((f) => ({ key: f.name, label: f.label, group: f.pluginName, value: f.value, shown: f.shown })),
		fieldList: async (kind) => {
			const { fieldsOn } = await import('./record-fields.ts');
			return (await Promise.all((kind ? [kind] : RECORD_KINDS).map(async (on) =>
				(await fieldsOn(on, s)).map((l) => ({ key: l.name, on, label: l.label, group: l.pluginName, type: l.field.type, choices: (l.field.options ?? []).map((o) => o.value) }))))).flat();
		},
		fieldValues: async (kind, ids, keys) => {
			const { fieldsOn, valuesOf } = await import('./record-fields.ts');
			const want = (await fieldsOn(kind, s)).filter((l) => keys.includes(l.name));
			if (!want.length) return {};
			const asked = ids.slice(0, 2000).map(Number), kept = await valuesOf(kind, asked, s), starts = want.some((l) => startOf(l.field));
			return Object.fromEntries(asked.filter((id) => starts || kept.has(id)).map((id) =>
				[id, Object.fromEntries(want.map((l) => [l.name, shownText(l.field, kept.get(id)?.[l.name], l.unit).trim()]).filter(([, x]) => x))]));
		},
		setField: async (kind, id, field, value) =>
			(await import('./record-fields.ts')).setField(
				kind, Number(id), String(field), String(value),
				staffId === null ? 'admin' : (await (await import('./roles.ts')).holderOfStaff(staffId, s)) ?? 'staff', staffId, s
			),
		sheet: async (key, as) => {
			if (!isSheetKey(key)) return null;
			const f = await (await import('./sheet-file.ts')).sheetFile(key, as === 'xlsx' ? 'xlsx' : 'csv', staffId, s);
			return { filename: f.filename, bytes: f.body };
		},
		workbook: async (name, header, rows) => (await import('./xlsx.ts')).xlsx(name, header, rows),
		apps: {
			code: async () => {
				if (staffId === null) throw new Error('Nobody is signed in.');
				return (await import('./app-sign-in.ts')).makeAppCode(staffId, new Date(), s);
			},
			list: async (everyone) => (await import('./app-sign-in.ts')).connectedApps(everyone ? null : staffId ?? 0, new Date(), s),
			end: async (ref, everyone) => (await import('./app-sign-in.ts')).endApp(String(ref), everyone ? null : staffId ?? 0, staffId, s)
		},
		apiParts: async () => (await import('./plugins.ts')).apiParts(s),
		setupNow: async (plugin) => (await import('./setup-changes.ts')).setupNow(plugin, s),
		setupQuestions: () => GUIDE.map((q) => ({ id: q.id, ask: q.ask, hint: q.hint, many: !!q.many, options: q.options.map((o) => ({ value: o.value, label: o.label })) })),
		proposeSetup: async (input) => (await import('./setup-proposals.ts')).propose(input, staffId, s),
		setupProposal: async (id) => (await import('./setup-proposals.ts')).proposal(Number(id), s),
		freeByDay: async (x) => (await import('./free-days.ts')).freeDays(x.kitModelId ? { kitModelId: x.kitModelId } : { modelId: x.modelId ?? 0, optionId: x.optionId ?? undefined }, x.from, x.days, s),
		nextFree: async (x) =>
			(await import('./what-else.ts')).nextFree(x.kitModelId ? { kitModelId: x.kitModelId } : { modelId: x.modelId ?? 0, optionId: x.optionId ?? undefined }, x.qty, x.from, x.to, x.borrowerId, s),
		combinePreview: async (kind, keepId, fromId) => {
			const c = await import('./combine-gear.ts'), a = await c.sideOf(kind, keepId, s), b = await c.sideOf(kind, fromId, s);
			if (!a || !b) return null;
			const problem = c.combineProblem(kind, a, b);
			return { problem, moves: problem ? [] : await c.combinePreview(kind, fromId, (await import('./plugins.ts')).allPlugins(), s) };
		},
		combineGear: async (kind, keepId, fromId, name) => (await import('./combine-gear.ts')).combineGear(kind, keepId, fromId, name ?? null, staffId, (await import('./plugins.ts')).allPlugins(), s),
		replaceItem: async (x) => (await import('./gear-changes.ts')).replaceItem(x, staffId, s),
		addModel: async (x) => (await import('./gear-records.ts')).makeModel(x, staffId, s),
		changeModel: async (id, x) => (await import('./gear-records.ts')).changeModel(Number(id), x, staffId, s),
		addKit: async (x) => (await import('./gear-records.ts')).makeKit(x, staffId, s),
		changeKit: async (id, x) => (await import('./gear-records.ts')).changeKit(Number(id), x, staffId, s),
		setStock: async (id, x) => (await import('./stock.ts')).setStock(Number(id), x.optionId ?? null, x.onHand, x.inRepair, staffId, s),
		moveItems: async (x) => (await import('./gear-changes.ts')).moveToModel(x, staffId, s),
		putInKit: async (x) => (await import('./gear-changes.ts')).putInKit(x, staffId, s),
		takeOutOfKit: async (x) => (await import('./gear-changes.ts')).takeOutOfKit(x, staffId, s),
		breakUpKit: async (kitId) => (await import('./gear-changes.ts')).breakUpKit(kitId, staffId, s),
		combinedInto: async (kind, id, made) => (await import('./combined.ts')).combinedInto(kind, id, s, made),
		shortages: async (id) => (await import('./shortages.ts')).shortagesNow(new Date(), id ?? null, s),
		outNow: async () =>
			(await (await import('./who-has.ts')).whoHasWhat(s)).map((r) => ({
				bookingId: r.booking_id, borrowerId: r.borrower_id, borrower: r.borrower, group: r.group_name, itemId: r.item_id, code: r.item_code, serial: r.serial, modelId: r.model_id, name: r.model,
				categoryId: r.category_id, category: r.category, kit: r.kit_name, kitCode: r.kit_code, qty: r.qty, outAt: r.out_at, dueAt: r.return_at, droppedAt: r.dropped_at
			})).sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.bookingId - b.bookingId || a.name.localeCompare(b.name) || a.code.localeCompare(b.code)),
		waysOut: async (id) =>
			(await import('./shortages.ts')).waysOut(
				id,
				await (async () => { const h = staffId === null ? null : await (await import('./roles.ts')).holderOfStaff(staffId, s); return (p: string) => !h || h.all || h.perms.includes(p); })(),
				new Date(), s
			),
		shortWithout: async (id) => (await import('./service-status.ts')).shortWithout(id, new Date(), s),
		deleteRecord: async (kind, id) => (await import('./catalog.ts')).deleteRecord(kind, id, staffId, s),
		kitContents: async (kitModelId) => { const k = await import('./kit-contents.ts'); return { contents: await k.contentsOf(kitModelId, s), usual: (await k.usualContents(kitModelId, s)).contents }; },
		setKitContents: async (kitModelId, lines) => (await import('./kit-contents.ts')).setContents(kitModelId, lines, staffId, s),
		checkKits: async (kitIds) => (await import('./kit-contents.ts')).checkKits(kitIds, s),
		setServiceStatus: async (input) => (await import('./service-status.ts')).setServiceStatus(input, staffId, s),
		moveCounted: async (input) => (await import('./service-status.ts')).moveCounted(input, staffId, s),
		// Handed to the notifications plugin's `send` service; nothing happens while none is installed.
		notify: async (input) => {
			const r = (await (await import('./plugins.ts')).deliverNotice(input, staffId, s)) as { ok?: unknown; delivered?: unknown; message?: unknown } | null;
			if (!r) return { ok: false, delivered: 0, message: 'Notifications aren’t installed.' };
			return { ok: r.ok === true, delivered: Number.isInteger(r.delivered) ? (r.delivered as number) : 0, ...(typeof r.message === 'string' ? { message: r.message.slice(0, 300) } : {}) };
		},
		unprintable: async (texts) => (await import('./document-pdf.ts')).unprintable(texts.map((t) => String(t ?? '').slice(0, 2000)).slice(0, 200)),
		letterheadNow: async () => {
			const h = await (await import('./documents.ts')).letterhead(s);
			return { name: h.name, lines: [...h.lines] };
		},
		gearGroups: async (gear, on) => (await import('./gear-groups.ts')).gearGroups(gear.slice(0, 2000), s, on),
		documentSections: async (spec) => sectionsFor(spec, (await (await import('./documents.ts')).letterhead(s)).name, s),
		document: async (spec) => {
			const { renderDocument, rowsOf, DOC_MAX_ROWS } = await import('./document-pdf.ts');
			const { letterhead } = await import('./documents.ts');
			if (rowsOf(spec) > DOC_MAX_ROWS) return { ok: false, message: `This has more than ${DOC_MAX_ROWS} lines, which is more than one document can hold.` };
			const now = await letterhead(s);
			// A record that kept its letterhead when it was fixed prints that, whatever the program is called today.
			const k = spec.keptHead;
			const head = k && typeof k.name === 'string' && Array.isArray(k.lines) ? { ...now, name: k.name.slice(0, 200), lines: k.lines.filter((l) => typeof l === 'string').slice(0, 5) } : now;
			// A record that kept what other plugins printed on it when it was fixed prints that, installed or not.
			const extra = Array.isArray(spec.keptSections)
				? spec.keptSections.filter((x) => x && typeof x.text === 'string').map((x) => ({ ...(typeof x.heading === 'string' ? { heading: x.heading } : {}), text: x.text }))
				: await sectionsFor(spec, head.name, s);
			try {
				const pdf = await renderDocument({ ...spec, sections: [...(spec.sections ?? []), ...extra] }, head);
				return { ok: true, pdf };
			} catch (e) {
				console.error('[document] failed:', (e as Error).message);
				return { ok: false, message: 'The PDF couldn’t be made. Try again, and tell an administrator if it keeps failing.' };
			}
		},
		// Each is made as it would be alone (its own letterhead and "Page 1 of 1"), then its pages are put in one file.
		documents: async (specs) => {
			if (!specs.length) return { ok: false, message: 'There is nothing to print.' };
			if (specs.length > 200) return { ok: false, message: 'That is more than 200 documents. Print fewer at a time.' };
			const { PDFDocument } = await import('pdf-lib');
			const all = await PDFDocument.create();
			for (const spec of specs) {
				const one = await core.document(spec);
				if (!one.ok) return one;
				const from = await PDFDocument.load(one.pdf);
				for (const p of await all.copyPages(from, from.getPageIndices())) all.addPage(p);
			}
			return { ok: true, pdf: await all.save({ useObjectStreams: false }) };
		}
	};
	return core;
}

/** What installed plugins' `pdfSections` add to a document, with its words filled. A fixed record's {{date}} is the
 *  day it was fixed, so its terms read the same on every download. */
async function sectionsFor(spec: DocumentSpec, business: string, s?: Store): Promise<Array<{ heading?: string; text: string }>> {
	const { pdfSections } = await import('./plugins.ts');
	const prog = await (await import('./settings.ts')).readSettings(s);
	const fixed = spec.fixedAt && Number.isFinite(new Date(spec.fixedAt).getTime()) ? new Date(spec.fixedAt) : null;
	const fill: Record<string, string> = {
		business,
		date: (fixed ?? new Date()).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: prog.timeZone }),
		title: spec.title, number: spec.number ?? '', borrower: spec.parties?.[0]?.lines[0] ?? ''
	};
	for (const [k, v] of Object.entries(spec.fill ?? {})) if (/^[a-z_]{1,30}$/.test(k)) fill[k] = String(v).slice(0, 200);
	return pdfSections({ kind: String(spec.kind), ref: spec.ref ?? null, fill, fixedAt: fixed ? fixed.toISOString() : null }, s);
}
