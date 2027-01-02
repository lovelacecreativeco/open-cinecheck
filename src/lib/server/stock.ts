// Counted stock and options, the catalog side (opencinecheck.com/docs/catalog/counted-stock): a model's options, what is counted on hand and in
// repair, and changing how a model is tracked. Custody (out, back, availability) is in custody.ts; the pure rules
// are in ../stock.ts. Every write here is one transaction, and anything that takes stock away is checked against
// the live bookings first (custody.ts stockLossProblem), so no booking is left short by an edit.
import type { Answer } from '../types/answers.ts';
import { sql } from 'kysely';
import { all, audit, get, immediate, nowIso, run, type Store } from './db.ts';
import { queueLabels } from './label-queue.ts';
import { newCode } from './codes.ts';
import { bulkOutNow, capsOf, holdersOf, stockDemands, stockLossProblem } from './custody.ts';
import { changeFits, decideConvert, decideStock, NO_OPTION, optionWords } from '../stock.ts';
export type { Answer };

/** The most options one model can have. */
export const MAX_OPTIONS = 20;
/** The most characters in an option's name. */
export const OPTION_NAME_MAX = 40;
/** Done, or why not, in words. */
const no = (message: string): Answer => ({ ok: false, message });

/** An option and its numbers: how many there are, in repair, out and booked. */
export interface OptionRow { id: number; name: string; on_hand: number; in_repair: number; code: string | null; items: number; in_service: number; out: number; booked: number }
/** A model's stock, as its page shows it. */
export interface StockView {
	tracking: 'serial' | 'bulk';
	label: string;
	code: string | null;
	/** Counted stock with no option (or the model's only stock when it has no options). */
	onHand: number;
	inRepair: number;
	out: number;
	options: OptionRow[];
	/** Items of a labeled model with no option set, when the model has options. */
	unset: number;
}

/**
 * How a model's stock stands, for its page.
 * @param modelId The model.
 * @returns Its count, its options and how many of each are out. Undefined for a model that isn't there.
 */
export async function stockView(modelId: number, s?: Store): Promise<StockView | undefined> {
	const m = await get<{ tracking: 'serial' | 'bulk'; option_label: string; code: string | null; on_hand: number; in_repair: number }>(
		sql`SELECT tracking, option_label, code, on_hand, in_repair FROM models WHERE id = ${modelId}`,
		s
	);
	if (!m) return undefined;
	const options = await all<OptionRow>(
		sql`SELECT o.id, o.name, o.on_hand, o.in_repair, o.code,
		           (SELECT count(*) FROM items i WHERE i.option_id = o.id AND i.status NOT IN ('retired', 'lost')) AS items,
		           (SELECT count(*) FROM items i WHERE i.option_id = o.id AND i.status = 'in_service' AND i.kit_id IS NULL) AS in_service,
		           (SELECT count(*) FROM assignments a JOIN items i ON i.id = a.item_id WHERE i.option_id = o.id AND a.in_at IS NULL)
		             + (SELECT coalesce(sum(CASE WHEN bm.kind = 'out' THEN bm.qty ELSE -bm.qty END), 0) FROM bulk_moves bm WHERE bm.option_id = o.id) AS out,
		           (SELECT count(*) FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE l.option_id = o.id AND b.status IN ('reserved', 'out')) AS booked
		    FROM model_options o WHERE o.model_id = ${modelId} ORDER BY lower(o.name)`,
		s
	);
	const unset = m.tracking === 'serial' && options.length
		? Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM items WHERE model_id = ${modelId} AND option_id IS NULL AND status NOT IN ('retired', 'lost')`, s))?.n ?? 0)
		: 0;
	return {
		tracking: m.tracking,
		label: m.option_label,
		code: m.code,
		onHand: m.on_hand,
		inRepair: m.in_repair,
		out: m.tracking === 'bulk' ? await bulkOutNow(modelId, NO_OPTION, s) : 0,
		options: options.map((o) => ({ ...o, items: Number(o.items), in_service: Number(o.in_service), out: Number(o.out), booked: Number(o.booked) })),
		unset
	};
}

/** The name of a model's options group ("Mount"). */
export async function setOptionLabel(modelId: number, label: string, staffId: number | null, s?: Store): Promise<Answer> {
	const l = label.trim().slice(0, 30);
	await run(sql`UPDATE models SET option_label = ${l} WHERE id = ${modelId}`, s);
	await audit('option_label_set', 'model', modelId, {}, staffId, s);
	return { ok: true, message: l ? `Options are called “${l}”.` : 'Options have no group name.' };
}

const nameProblem = (n: string) => (!n ? 'Enter a name for the option.' : n.length > OPTION_NAME_MAX ? `Keep it to ${OPTION_NAME_MAX} characters.` : null);

/**
 * Adds an option to a model ("25 ft").
 * @param modelId The model.
 * @param name What the option is called.
 * @returns What to say, and the new option's id.
 */
export async function addOption(modelId: number, name: string, staffId: number | null, s?: Store): Promise<Answer & { id?: number }> {
	const n = name.trim().replace(/\s+/g, ' ');
	const bad = nameProblem(n);
	if (bad) return no(bad);
	return await immediate(async () => {
		const m = await get<{ tracking: string }>(sql`SELECT tracking FROM models WHERE id = ${modelId}`, s);
		if (!m) return no('That model doesn’t exist.');
		const count = Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM model_options WHERE model_id = ${modelId}`, s))?.n ?? 0);
		if (count >= MAX_OPTIONS) return no(`A model can have up to ${MAX_OPTIONS} options.`);
		if (await get(sql`SELECT 1 AS x FROM model_options WHERE model_id = ${modelId} AND lower(name) = lower(${n})`, s)) return no(`It already has the option ${n}.`);
		const code = m.tracking === 'bulk' ? await newCode(s) : null;
		const id = (await run(sql`INSERT INTO model_options (model_id, name, code, created_at) VALUES (${modelId}, ${n}, ${code}, ${nowIso()})`, s)).lastInsertRowid;
		await audit('option_added', 'model', modelId, { option: id }, staffId, s);
		return { ok: true as const, message: `Added the option ${n}.`, id };
	}, s);
}

/** Renames an option. Its gear and its bookings keep it. */
export async function renameOption(optionId: number, name: string, staffId: number | null, s?: Store): Promise<Answer> {
	const n = name.trim().replace(/\s+/g, ' ');
	const bad = nameProblem(n);
	if (bad) return no(bad);
	return await immediate(async () => {
		const o = await get<{ model_id: number }>(sql`SELECT model_id FROM model_options WHERE id = ${optionId}`, s);
		if (!o) return no('That option doesn’t exist.');
		if (await get(sql`SELECT 1 AS x FROM model_options WHERE model_id = ${o.model_id} AND lower(name) = lower(${n}) AND id <> ${optionId}`, s)) return no(`It already has the option ${n}.`);
		await run(sql`UPDATE model_options SET name = ${n} WHERE id = ${optionId}`, s);
		await audit('option_renamed', 'model', o.model_id, { option: optionId }, staffId, s);
		return { ok: true as const, message: `Renamed to ${n}.` };
	}, s);
}

/**
 * An option goes only when nothing was ever of it: no items, nothing counted, never booked or moved.
 * @param optionId The option.
 * @returns What to say, or why it stays.
 */
export async function removeOption(optionId: number, staffId: number | null, s?: Store): Promise<Answer> {
	return await immediate(async () => {
		const o = await get<{ model_id: number; name: string; on_hand: number; items: number; lines: number; moves: number }>(
			sql`SELECT model_id, name, on_hand, (SELECT count(*) FROM items WHERE option_id = ${optionId}) AS items,
			           (SELECT count(*) FROM booking_lines WHERE option_id = ${optionId}) AS lines, (SELECT count(*) FROM bulk_moves WHERE option_id = ${optionId}) AS moves
			    FROM model_options WHERE id = ${optionId}`,
			s
		);
		if (!o) return no('That option doesn’t exist.');
		if (Number(o.items)) return no(`${o.items} ${Number(o.items) === 1 ? 'item is' : 'items are'} ${o.name}. Give ${Number(o.items) === 1 ? 'it' : 'them'} another option first.`);
		if (o.on_hand) return no(`${o.on_hand} ${o.name} ${o.on_hand === 1 ? 'is' : 'are'} counted on hand. Set it to 0 first.`);
		if (Number(o.lines) || Number(o.moves)) return no(`${o.name} has been booked, so it stays for the history.`);
		await run(sql`DELETE FROM model_options WHERE id = ${optionId}`, s);
		await audit('option_removed', 'model', o.model_id, { option: optionId }, staffId, s);
		return { ok: true as const, message: `Removed the option ${o.name}.` };
	}, s);
}

/**
 * Give items an option (or none). Moving an in-service item between options takes it from its old option's
 * stock, so the bookings of that option are checked; an item out now can't change.
 * @param itemIds Items of one model.
 * @param optionId One of that model's options, or null for none.
 * @returns What to say.
 */
export async function setItemsOption(itemIds: number[], optionId: number | null, staffId: number | null, s?: Store, now = new Date()): Promise<Answer> {
	if (!itemIds.length) return no('Tick the items first.');
	return await immediate(async () => {
		const items = await all<{ id: number; model_id: number; model: string; option_id: number | null; status: string; kit_id: number | null; out: number }>(
			sql`SELECT i.id, i.model_id, m.name AS model, i.option_id, i.status, i.kit_id, EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out
			    FROM items i JOIN models m ON m.id = i.model_id WHERE i.id IN (${sql.join(itemIds)})`,
			s
		);
		if (items.length !== itemIds.length) return no('Some of those items don’t exist.');
		const models = new Set(items.map((i) => i.model_id));
		if (models.size !== 1) return no('Choose items of one model at a time.');
		const modelId = items[0].model_id;
		if (optionId !== null && !(await get(sql`SELECT 1 AS x FROM model_options WHERE id = ${optionId} AND model_id = ${modelId}`, s))) return no('That option isn’t one of this model’s.');
		const out = items.find((i) => i.out);
		if (out) return no('An item that is out keeps its option until it is back.');
		const loss: Record<number, number> = {};
		let n = 0;
		const moving = items.filter((i) => (i.option_id ?? null) !== optionId);
		for (const i of moving)
			if (i.status === 'in_service' && i.kit_id === null) {
				loss[i.option_id ?? NO_OPTION] = (loss[i.option_id ?? NO_OPTION] ?? 0) + 1;
				n++;
			}
		if (n) {
			const why = await moveProblem(modelId, loss, optionId ?? NO_OPTION, n, items[0].model, now, s);
			if (why) return no(why);
		}
		await run(sql`UPDATE items SET option_id = ${optionId} WHERE id IN (${sql.join(moving.map((i) => i.id).concat([-1]))})`, s);
		await audit('items_option_set', 'model', modelId, { items: moving.length, option: optionId ?? 0 }, staffId, s);
		return { ok: true as const, message: moving.length ? `${moving.length} ${moving.length === 1 ? 'item' : 'items'} changed.` : 'Nothing to change.' };
	}, s);
}

/** Why one item can't move to another option now (a spreadsheet's Option column, its Undo), or null. */
export async function optionMoveProblem(itemId: number, optionId: number | null, now = new Date(), s?: Store): Promise<string | null> {
	const i = await get<{ model_id: number; model: string; option_id: number | null; status: string; kit_id: number | null; out: number }>(
		sql`SELECT i.model_id, m.name AS model, i.option_id, i.status, i.kit_id, EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out FROM items i JOIN models m ON m.id = i.model_id WHERE i.id = ${itemId}`,
		s
	);
	if (!i) return 'That item doesn’t exist.';
	if ((i.option_id ?? null) === optionId) return null;
	if (Number(i.out)) return 'It is out, so it keeps its option until it is back.';
	if (i.status !== 'in_service' || i.kit_id !== null) return null;
	return moveProblem(i.model_id, { [i.option_id ?? NO_OPTION]: 1 }, optionId ?? NO_OPTION, 1, i.model, now, s);
}

/** Why these units can't become another option, or null: the bookings ahead have to fit afterward too. */
async function moveProblem(modelId: number, loss: Record<number, number>, to: number, n: number, name: string, now: Date, s?: Store): Promise<string | null> {
	// The same check as stockLossProblem, with the moved units added to their new bucket.
	const caps = await capsOf(modelId, s);
	const demands = await stockDemands(modelId, s);
	const after = { ...caps };
	for (const [b, x] of Object.entries(loss)) after[Number(b)] = Math.max(0, (after[Number(b)] ?? 0) - x);
	after[to] = (after[to] ?? 0) + n;
	if (changeFits({ caps, demands }, { caps: after, demands }, now)) return null;
	return `${name}: moving ${n === 1 ? 'this one' : `these ${n}`} would leave bookings ahead short (${await holdersOf({ modelId }, now, s)}). Change those bookings first.`;
}

/**
 * Set what is counted on hand and in repair (a stocktake, a repair done), for counted stock with no option
 * (`optionId` null) or one option. Never below what is out now, and never so low a booking ahead is short.
 * @param modelId A counted model.
 * @param optionId One of its options, or null.
 * @param onHand How many there are, those in repair and those out included.
 * @param inRepair How many of them can't be used now.
 * @returns What to say.
 */
export async function setStock(modelId: number, optionId: number | null, onHand: number, inRepair: number, staffId: number | null, s?: Store, now = new Date()): Promise<Answer> {
	const d = decideStock({ onHand, inRepair });
	if (!d.ok) return d;
	return await immediate(async () => {
		const m = await get<{ name: string; tracking: string; on_hand: number; in_repair: number; label: string }>(
			sql`SELECT name, tracking, on_hand, in_repair, option_label AS label FROM models WHERE id = ${modelId}`, s
		);
		if (!m) return no('That model doesn’t exist.');
		if (m.tracking !== 'bulk') return no('This model’s items each have a label: add or retire items instead.');
		const o = optionId === null
			? null
			: await get<{ name: string; on_hand: number; in_repair: number }>(sql`SELECT name, on_hand, in_repair FROM model_options WHERE id = ${optionId} AND model_id = ${modelId}`, s);
		if (optionId !== null && !o) return no('That option isn’t one of this model’s.');
		const name = o ? `${m.name} (${optionWords(m.label, o.name)})` : m.name;
		const was = o ?? m;
		const out = await bulkOutNow(modelId, optionId ?? NO_OPTION, s);
		if (onHand < out) return no(`${out} ${name} ${out === 1 ? 'is' : 'are'} out now, so on hand can’t be less than that.`);
		if (onHand - inRepair < out) return no(`${out} ${name} ${out === 1 ? 'is' : 'are'} out now: on hand less in repair can’t be less than that.`);
		const before = was.on_hand - was.in_repair;
		const after = onHand - inRepair;
		if (after < before) {
			const why = await stockLossProblem(modelId, { [optionId ?? NO_OPTION]: before - after }, name, now, s);
			if (why) return no(why);
		}
		if (optionId !== null) await run(sql`UPDATE model_options SET on_hand = ${onHand}, in_repair = ${inRepair} WHERE id = ${optionId}`, s);
		else await run(sql`UPDATE models SET on_hand = ${onHand}, in_repair = ${inRepair} WHERE id = ${modelId}`, s);
		await audit('stock_set', 'model', modelId, { option: optionId ?? 0, on_hand: onHand, in_repair: inRepair }, staffId, s);
		return { ok: true as const, message: `${name}: ${onHand} on hand${inRepair ? `, ${inRepair} in repair` : ''}.` };
	}, s);
}

/**
 * Change how a model is tracked. Never while it is booked ahead or out. Labeled → counted: each in-service or
 * in-maintenance loose item is counted on hand in its option (maintenance as in repair) and the items are retired,
 * kept for their history with a note saying so; the model gets one label (and each option one). Counted → labeled:
 * a new item with its own label for each piece on hand (pieces in repair as in maintenance), and the counts go to 0.
 * @param modelId The model.
 * @param to A label for each piece (`serial`), or a count (`bulk`).
 * @returns What to say, or why it can't be changed now.
 */
export async function convertModel(modelId: number, to: 'serial' | 'bulk', staffId: number | null, s?: Store): Promise<Answer> {
	return await immediate(async () => {
		const m = await get<{ name: string; tracking: 'serial' | 'bulk'; on_hand: number }>(sql`SELECT name, tracking, on_hand FROM models WHERE id = ${modelId}`, s);
		if (!m) return no('That model doesn’t exist.');
		const f = await get<{ lines: number; out: number; in_kits: number; options_on_hand: number }>(
			sql`SELECT (SELECT count(DISTINCT l.booking_id) FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE l.model_id = ${modelId} AND b.status IN ('reserved', 'out')) AS lines,
			           (SELECT count(*) FROM assignments a JOIN items i ON i.id = a.item_id WHERE i.model_id = ${modelId} AND a.in_at IS NULL)
			             + (SELECT coalesce(sum(CASE WHEN kind = 'out' THEN qty ELSE -qty END), 0) FROM bulk_moves WHERE model_id = ${modelId}) AS out,
			           (SELECT count(*) FROM items WHERE model_id = ${modelId} AND kit_id IS NOT NULL AND status NOT IN ('retired', 'lost')) AS in_kits,
			           (SELECT coalesce(sum(on_hand), 0) FROM model_options WHERE model_id = ${modelId}) AS options_on_hand`,
			s
		);
		const d = decideConvert({ from: m.tracking, to, liveLines: Number(f!.lines), out: Number(f!.out), inKits: Number(f!.in_kits), onHand: m.on_hand + Number(f!.options_on_hand) });
		if (!d.ok) return d;
		const today = nowIso().slice(0, 10);
		if (to === 'bulk') {
			const rows = await all<{ b: number; status: string; n: number }>(
				sql`SELECT coalesce(option_id, 0) AS b, status, count(*) AS n FROM items WHERE model_id = ${modelId} AND kit_id IS NULL AND status IN ('in_service', 'maintenance') GROUP BY coalesce(option_id, 0), status`,
				s
			);
			const count: Record<number, { hand: number; repair: number }> = {};
			let retired = 0;
			for (const r of rows) {
				const c = (count[Number(r.b)] ??= { hand: 0, repair: 0 });
				c.hand += Number(r.n);
				if (r.status === 'maintenance') c.repair += Number(r.n);
				retired += Number(r.n);
			}
			// It is kept where most of its pieces were; of a tie, where the oldest was.
			const at = (await get<{ id: number }>(
				sql`SELECT location_id AS id FROM items WHERE model_id = ${modelId} AND kit_id IS NULL AND status IN ('in_service', 'maintenance') AND location_id IS NOT NULL
				    GROUP BY location_id ORDER BY count(*) DESC, min(id) LIMIT 1`, s
			))?.id ?? null;
			const note = `Counted stock from ${today}: this item's label no longer counts.`;
			await run(
				sql`UPDATE items SET status = 'retired', notes = CASE WHEN notes = '' THEN ${note} ELSE notes || ' ' || ${note} END WHERE model_id = ${modelId} AND kit_id IS NULL AND status IN ('in_service', 'maintenance')`,
				s
			);
			const own = count[NO_OPTION] ?? { hand: 0, repair: 0 };
			await run(sql`UPDATE models SET tracking = 'bulk', on_hand = ${own.hand}, in_repair = ${own.repair}, code = coalesce(code, ${await newCode(s)}), location_id = ${at} WHERE id = ${modelId}`, s);
			for (const o of await all<{ id: number; code: string | null }>(sql`SELECT id, code FROM model_options WHERE model_id = ${modelId}`, s)) {
				const c = count[o.id] ?? { hand: 0, repair: 0 };
				await run(sql`UPDATE model_options SET on_hand = ${c.hand}, in_repair = ${c.repair}, code = ${o.code ?? (await newCode(s))} WHERE id = ${o.id}`, s);
			}
			await audit('model_counted', 'model', modelId, { retired }, staffId, s);
			return {
				ok: true as const,
				message: `${m.name} is counted now: ${retired} on hand. Its ${retired} ${retired === 1 ? 'item was' : 'items were'} retired and kept for the history; their labels no longer scan. Print its one label.`
			};
		}
		const buckets: Array<{ option: number | null; hand: number; repair: number }> = [{
			option: null, hand: m.on_hand, repair: (await get<{ n: number }>(sql`SELECT in_repair AS n FROM models WHERE id = ${modelId}`, s))!.n
		}];
		for (const o of await all<{ id: number; on_hand: number; in_repair: number }>(
			sql`SELECT id, on_hand, in_repair FROM model_options WHERE model_id = ${modelId}`, s
		)) buckets.push({ option: o.id, hand: o.on_hand, repair: o.in_repair });
		let made = 0;
		const fresh: number[] = [];
		const at = (await get<{ id: number | null }>(sql`SELECT location_id AS id FROM models WHERE id = ${modelId}`, s))!.id;
		for (const b of buckets)
			for (let i = 0; i < b.hand; i++) {
				fresh.push((await run(
					sql`INSERT INTO items (model_id, code, serial, status, created_at, option_id, location_id)
					    VALUES (${modelId}, ${await newCode(s)}, '', ${i < b.repair ? 'maintenance' : 'in_service'}, ${nowIso()}, ${b.option}, ${at})`,
					s
				)).lastInsertRowid);
				made++;
			}
		await queueLabels({ items: fresh, why: 'new' }, staffId, s);
		await run(sql`UPDATE models SET tracking = 'serial', on_hand = 0, in_repair = 0, code = NULL, location_id = NULL WHERE id = ${modelId}`, s);
		await run(sql`UPDATE model_options SET on_hand = 0, in_repair = 0, code = NULL WHERE model_id = ${modelId}`, s);
		await audit('model_labeled', 'model', modelId, { items: made }, staffId, s);
		return { ok: true as const, message: `${m.name} has a label per piece now: ${made} ${made === 1 ? 'item was' : 'items were'} made. Print their labels and stick one on each.` };
	}, s);
}
