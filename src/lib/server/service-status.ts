// Taking gear out of service for a plugin (core.setServiceStatus, core.moveCounted): the same checks as the item,
// kit and model pages, plus the bookings a change leaves short, named, so a caller that must take damaged gear out
// anyway (Incidents and repairs) never overbooks silently. Everything runs in one write transaction.
import { sql } from 'kysely';
import { all, audit, get, immediate, run, type Store } from './db.ts';
import { availableFor, outOfServiceProblem, type Target } from './custody.ts';
import { setStock } from './stock.ts';
import type { ServiceStatusAnswer, ShortBooking } from '../plugin-api.ts';

const posInt = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);
const STATUSES = ['in_service', 'maintenance', 'retired', 'lost'] as const;

/**
 * Live bookings of a target (reserved or out, not yet due back) that can't be filled with what is in service now.
 * @param t The model or kit model.
 * @param less Units counted as in service that can't go out (a kit with a piece in maintenance).
 * @returns By pickup, each with who it is for and how much is free.
 */
export async function shortBookings(t: Target, now: Date, s?: Store, less = 0): Promise<ShortBooking[]> {
	const col = 'modelId' in t ? sql`l.model_id = ${t.modelId}` : sql`l.kit_model_id = ${t.kitModelId}`;
	const rows = await all<{ id: number; borrower: string; qty: number; option_id: number | null; pickup_at: string; return_at: string; what: string }>(
		sql`SELECT b.id, br.name AS borrower, l.qty, l.option_id, b.pickup_at, b.return_at,
		           coalesce(m.name || CASE WHEN o.name IS NOT NULL THEN ' (' || o.name || ')' ELSE '' END, km.name) AS what
		    FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN borrowers br ON br.id = b.borrower_id
		    LEFT JOIN models m ON m.id = l.model_id LEFT JOIN kit_models km ON km.id = l.kit_model_id LEFT JOIN model_options o ON o.id = l.option_id
		    WHERE ${col} AND l.qty > 0 AND b.status IN ('reserved', 'out') AND b.return_at > ${now.toISOString()}
		    ORDER BY b.pickup_at, b.id`,
		s
	);
	const out: ShortBooking[] = [];
	for (const r of rows) {
		const target: Target = 'modelId' in t ? { modelId: t.modelId, optionId: r.option_id } : t;
		const free = (await availableFor(target, new Date(r.pickup_at), new Date(r.return_at), { excludeBookingId: r.id, now, gap: 0 }, s)) - less;
		if (free < r.qty) out.push({ bookingId: Number(r.id), borrower: r.borrower, what: r.what, needs: Number(r.qty), free: Math.max(0, free), pickupAt: r.pickup_at, returnAt: r.return_at });
	}
	return out;
}

/** The live bookings that would be short without one item: of its model, or of its kit's kind. Nobody is told and nothing changes. */
export async function shortWithout(itemId: number, now: Date, s?: Store): Promise<ShortBooking[]> {
	const i = await get<{ model_id: number; kit_id: number | null; status: string; kind: number | null; kit_status: string | null }>(
		sql`SELECT i.model_id, i.kit_id, i.status, k.kit_model_id AS kind, k.status AS kit_status FROM items i LEFT JOIN kits k ON k.id = i.kit_id WHERE i.id = ${itemId}`, s
	);
	// One that isn't in service is missing already.
	if (!i || i.status !== 'in_service' || (i.kit_id !== null && i.kit_status !== 'in_service')) return [];
	return shortBookings(i.kind === null ? { modelId: Number(i.model_id) } : { kitModelId: Number(i.kind) }, now, s, 1);
}

/**
 * What keeps a kit on the shelf although it is in service itself: pieces of it in maintenance. The counter refuses such
 * a kit, so its pages say so beforehand, with the bookings that count on it.
 * @param kitId The kit.
 * @returns Null when nothing does, or it isn't in service, or it is out.
 */
export async function kitWaits(kitId: number, now = new Date(), s?: Store): Promise<{ kit: string; pieces: Array<{ id: number; code: string; model: string }>; short: ShortBooking[] } | null> {
	const kit = await get<{ name: string; kit_model_id: number }>(
		sql`SELECT name, kit_model_id FROM kits WHERE id = ${kitId} AND status = 'in_service' AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.kit_id = kits.id AND a.in_at IS NULL)`,
		s
	);
	if (!kit) return null;
	const pieces = await all<{ id: number; code: string; model: string }>(
		sql`SELECT i.id, i.code, m.name AS model FROM items i JOIN models m ON m.id = i.model_id WHERE i.kit_id = ${kitId} AND i.status = 'maintenance' ORDER BY m.name, i.code`,
		s
	);
	if (!pieces.length) return null;
	const held = Number((await get<{ n: number }>(
		sql`SELECT count(DISTINCT k.id) AS n FROM kits k JOIN items i ON i.kit_id = k.id AND i.status = 'maintenance' WHERE k.kit_model_id = ${kit.kit_model_id} AND k.status = 'in_service'`,
		s
	))?.n ?? 0);
	return { kit: kit.name, pieces, short: await shortBookings({ kitModelId: Number(kit.kit_model_id) }, now, s, held) };
}

const STATUS_WORDS: Record<string, string> = { in_service: 'in service', maintenance: 'out of service for maintenance', retired: 'retired', lost: 'lost' };

/**
 * Puts an item or a kit in or out of service, for plugins and the API.
 * @param input What was sent, so anything: it is checked here.
 * @returns Also the bookings that are now short of gear.
 */
export async function setServiceStatus(input: unknown, staffId: number | null, s?: Store, now = new Date()): Promise<ServiceStatusAnswer> {
	const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
	const itemId = posInt(o.itemId), kitId = posInt(o.kitId);
	const to = STATUSES.find((x) => x === o.to);
	if (!to) return { ok: false, message: 'Say whether it goes in service, out for maintenance, is retired or is lost.', short: [] };
	if ((itemId === null) === (kitId === null)) return { ok: false, message: 'Name one item or one kit.', short: [] };
	return immediate(async () => {
		const row = itemId
			? await get<{ status: string; code: string; kit_id: number | null; model_id: number; option_id: number | null; out: number }>(
					sql`SELECT i.status, i.code, i.kit_id, i.model_id, i.option_id, EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out FROM items i WHERE i.id = ${itemId}`,
					s
				)
			: await get<{ status: string; code: string; kit_id: number | null; model_id: number; option_id: number | null; out: number }>(
					sql`SELECT k.status, k.code, NULL AS kit_id, k.kit_model_id AS model_id, NULL AS option_id, EXISTS (SELECT 1 FROM assignments a WHERE a.kit_id = k.id AND a.in_at IS NULL) AS out FROM kits k WHERE k.id = ${kitId}`,
					s
				);
		if (!row) return { ok: false as const, message: itemId ? 'That item isn’t here any more.' : 'That kit isn’t here any more.', short: [] };
		const noun = itemId ? 'item' : 'kit';
		// The bookings that count this unit: a loose item its model (its option), a kit its kit type. An item inside a
		// kit counts toward nothing by itself (its kit does).
		const target: Target | null = itemId ? (row.kit_id === null ? { modelId: row.model_id, optionId: row.option_id } : null) : { kitModelId: row.model_id };
		const shortNow = async () => (target ? await shortBookings(target, now, s) : []);
		if (row.status === to) return { ok: true as const, changed: false, message: `${row.code} is already ${STATUS_WORDS[to]}.`, short: to === 'in_service' ? [] : await shortNow() };
		if (row.status === 'retired') return { ok: false as const, message: `${row.code} is retired. A retired ${noun} doesn’t come back from here: change it on its own page.`, short: [] };
		if (to !== 'in_service' && Number(row.out)) return { ok: false as const, out: true, message: `${row.code} is out now. It is taken out of service when it is checked in.`, short: [] };
		const problem = await outOfServiceProblem(itemId ? { itemId } : { kitId: kitId! }, to, s, now);
		const write = (status: string) => (itemId ? run(sql`UPDATE items SET status = ${status} WHERE id = ${itemId}`, s) : run(sql`UPDATE kits SET status = ${status} WHERE id = ${kitId}`, s));
		const was = row.status;
		// Bookings already short before this change (another repair) aren't this change's doing.
		const before = new Set(to === 'in_service' ? [] : (await shortNow()).map((b) => b.bookingId));
		await write(to);
		const short = to === 'in_service' ? [] : await shortNow();
		const newly = short.filter((b) => !before.has(b.bookingId));
		if ((problem || newly.length) && o.force !== true) {
			await write(was);
			return { ok: false as const, message: problem ?? `Taking ${row.code} out of service would leave bookings ahead short.`, short };
		}
		if (itemId) await audit('item_saved', 'item', itemId, { status: to, via: 'plugin' }, staffId, s);
		else await audit('kit_status', 'kit', kitId!, { status: to, via: 'plugin' }, staffId, s);
		// A piece of a kit leaves its kit on the shelf: the bookings that count on the kit are named.
		const waits = itemId && row.kit_id !== null && to === 'maintenance' ? await kitWaits(Number(row.kit_id), now, s) : null;
		return {
			ok: true as const, changed: true,
			message: `${row.code} is ${STATUS_WORDS[to]}.${waits ? ` ${waits.kit} can’t go out until it is back in service.` : ''}`,
			short: waits ? waits.short : short
		};
	}, s);
}

/**
 * Moves counted gear into repair, back again, or off the count.
 * @param input `modelId`, `optionId` if it has options, `repair` (more in repair; below 0 is back from it) and `gone`
 *   (off the count).
 * @returns What to say.
 */
export async function moveCounted(input: unknown, staffId: number | null, s?: Store, now = new Date()): Promise<{ ok: boolean; message: string }> {
	const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
	const modelId = posInt(o.modelId), optionId = posInt(o.optionId);
	const repair = Number.isInteger(o.repair) ? (o.repair as number) : 0;
	const gone = Number.isInteger(o.gone) ? (o.gone as number) : 0;
	if (!modelId) return { ok: false, message: 'Which model?' };
	if (gone < 0 || Math.abs(repair) > 100_000 || gone > 100_000) return { ok: false, message: 'Those numbers can’t be right.' };
	if (!repair && !gone) return { ok: true, message: 'Nothing to change.' };
	return immediate(async () => {
		const row = optionId
			? await get<{ on_hand: number; in_repair: number }>(sql`SELECT on_hand, in_repair FROM model_options WHERE id = ${optionId} AND model_id = ${modelId}`, s)
			: await get<{ on_hand: number; in_repair: number }>(sql`SELECT on_hand, in_repair FROM models WHERE id = ${modelId} AND tracking = 'bulk'`, s);
		if (!row) return { ok: false, message: 'That isn’t counted stock.' };
		const inRepair = Number(row.in_repair) + repair, onHand = Number(row.on_hand) - gone;
		if (inRepair < 0) return { ok: false, message: `Only ${row.in_repair} ${Number(row.in_repair) === 1 ? 'is' : 'are'} in repair now.` };
		return setStock(modelId, optionId, onHand, inRepair, staffId, s, now);
	}, s);
}
