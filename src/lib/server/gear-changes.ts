// Changes to gear that took several forms before: a new piece in an old one's place, a kit taken apart, pieces moved to
// another model. Each is one step that is done whole or not at all, by the same rules as the forms: nothing that is out
// changes, and no booking ahead is left short.
import { sql } from 'kysely';
import { sayTerms } from '../terms';
import { addItems, serialProblem } from './catalog';
import { availableFor, outOfServiceProblem, removalProblem, setAsideFor } from './custody';
import { all, audit, get, immediate, run, type Store } from './db';
import { readSettings } from './settings';

/** Why the old piece goes: it is worn out or broken, or nobody can find it. */
export const REPLACE_WHY = { retired: 'It is worn out or broken', lost: 'It is lost' } as const;
/** What a change to gear answers: a sentence for the page, and which box it is about when it was refused. */
export type GearChange<T = object> = ({ ok: true; message: string } & T) | { ok: false; message: string; field?: string };

const say = async (m: string, s?: Store) => sayTerms(m, (await readSettings(s)).terms);
/** Why a piece or kit that waits for somebody stays as it is, or null: they would come for it and find it changed. */
async function asideProblem(code: string, s?: Store): Promise<string | null> {
	const a = await setAsideFor(code, 0, s);
	return a ? say(`${code} is set aside for ${a.borrower}, booking #${a.booking_id}. Put it back first.`, s) : null;
}

/**
 * Puts a new piece in an old one's place: the same model, option, location and kit. The old one is retired or lost and
 * keeps its history; each says in its notes which the other is. The new one has a label of its own to print.
 * @param o `itemId`, the old piece; `why` it goes; the new one's `serial`, if it has one.
 * @param staffId Who does it, for the activity log.
 * @returns The new piece, or why not.
 */
export async function replaceItem(o: { itemId: number; why: keyof typeof REPLACE_WHY; serial?: string }, staffId: number | null, s?: Store): Promise<GearChange<{ id: number; code: string }>> {
	return immediate(async () => {
		const it = await get<{
			id: number; code: string; status: string; model_id: number; option_id: number | null; location_id: number | null;
			kit_id: number | null; main: number; notes: string; out: number
		}>(
			sql`SELECT i.id, i.code, i.status, i.model_id, i.option_id, i.location_id, i.kit_id, i.notes, EXISTS (SELECT 1 FROM kits k WHERE k.main_item_id = i.id) AS main,
			           EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out FROM items i WHERE i.id = ${o.itemId}`,
			s
		);
		if (!it) return { ok: false as const, message: 'That item isn’t here any more.' };
		if (Number(it.out)) return { ok: false as const, message: `${it.code} is out. Check it in first, or mark it lost on its booking.` };
		if (it.kit_id
			&& (await get(sql`SELECT 1 AS x FROM assignments WHERE kit_id = ${it.kit_id} AND in_at IS NULL`, s))) return {
				ok: false as const, message: 'Its kit is out. Change what is in it once it is back.'
			};
		const aside = await asideProblem(it.code, s);
		if (aside) return { ok: false as const, message: aside };
		const serial = (o.serial ?? '').trim(), taken = serial ? await serialProblem(it.model_id, [serial], null, s) : null;
		if (taken) return { ok: false as const, message: taken, field: 'serial' };
		// The new one first, so the count never drops and no booking is short in between.
		const [id] = await addItems(it.model_id, 1, [serial], it.kit_id, s, it.option_id);
		const { code } = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!;
		await run(sql`UPDATE items SET location_id = ${it.location_id}, notes = ${`In place of ${it.code}.`} WHERE id = ${id}`, s);
		if (Number(it.main)) await run(sql`UPDATE kits SET main_item_id = ${id} WHERE main_item_id = ${it.id}`, s);
		const notes = `${it.notes ? `${it.notes}\n` : ''}${code} took its place.`.slice(0, 2000);
		await run(sql`UPDATE items SET status = ${o.why}, notes = ${notes}, kit_id = NULL WHERE id = ${it.id}`, s);
		await audit('item_replaced', 'item', it.id, { by: id, why: o.why }, staffId, s);
		return { ok: true as const, id, code, message: `${code} is in place of ${it.code}. Print its label.` };
	}, s);
}

/**
 * Takes a kit apart: every piece is a loose item again, and the kit is retired. Refused while it is out or set aside, and
 * while bookings ahead need it.
 * @param kitId The kit.
 * @param staffId Who does it, for the activity log.
 * @returns How many pieces are loose now, or why not.
 */
export async function breakUpKit(kitId: number, staffId: number | null, s?: Store): Promise<GearChange<{ pieces: number }>> {
	return immediate(async () => {
		const k = await get<{ id: number; code: string; name: string; out: number }>(
			sql`SELECT k.id, k.code, k.name, EXISTS (SELECT 1 FROM assignments a WHERE a.kit_id = k.id AND a.in_at IS NULL) AS out FROM kits k WHERE k.id = ${kitId}`,
			s
		);
		if (!k) return { ok: false as const, message: 'That kit isn’t here any more.' };
		if (Number(k.out)) return { ok: false as const, message: 'This kit is out. Break it up once it is back.' };
		const aside = await asideProblem(k.code, s);
		if (aside) return { ok: false as const, message: aside };
		const why = await outOfServiceProblem({ kitId }, 'retired', s);
		if (why) return { ok: false as const, message: await say(why, s) };
		const pieces = (await run(sql`UPDATE items SET kit_id = NULL WHERE kit_id = ${kitId}`, s)).changes;
		await run(sql`UPDATE kits SET status = 'retired', main_item_id = NULL WHERE id = ${kitId}`, s);
		await audit('kit_broken_up', 'kit', kitId, { pieces }, staffId, s);
		return { ok: true as const, pieces, message: `${k.name} is broken up. ${pieces === 1 ? 'Its 1 piece is a loose item' : `Its ${pieces} pieces are loose items`} again, each with its own label.` };
	}, s);
}

/**
 * Puts a piece in a kit, out of the kit it is in when `move` says so. Refused while either kit or the piece is out, and
 * when bookings ahead need the piece loose, or need the kit it would leave empty.
 * @param o The kit, the piece, and `move`: take it out of another kit first.
 * @param staffId Who does it, for the activity log.
 * @returns What to say. `inKit`: it is in this other kit, so ask before moving it.
 */
export async function putInKit(
	o: { kitId: number; itemId: number; move?: boolean }, staffId: number | null, s?: Store
): Promise<GearChange | { ok: false; message: string; inKit: { id: number; name: string } }> {
	return immediate(async () => {
		const it = await get<{ id: number; code: string; kit_id: number | null; kit: string | null; model: string; model_id: number; status: string }>(
			sql`SELECT i.id, i.code, i.kit_id, k.name AS kit, i.model_id, i.status, m.name AS model FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id WHERE i.id = ${o.itemId}`,
			s
		);
		if (!it) return { ok: false as const, message: 'That item isn’t here any more.' };
		const what = `${it.model} (${it.code})`;
		const out = async (kit: number) => !!(await get(sql`SELECT 1 AS x FROM assignments WHERE kit_id = ${kit} AND in_at IS NULL`, s));
		if (await out(o.kitId)) return { ok: false as const, message: 'This kit is out. Change what is in it once it is back.' };
		if (it.kit_id === o.kitId) return { ok: false as const, message: `${what} is already in this kit.` };
		if (await get(sql`SELECT 1 AS x FROM assignments WHERE item_id = ${it.id} AND in_at IS NULL`, s)) return { ok: false as const, message: `${what} is out. Check it in first.` };
		const aside = await asideProblem(it.code, s);
		if (aside) return { ok: false as const, message: aside };
		if (it.kit_id) {
			if (!o.move) return { ok: false as const, message: `${what} is in ${it.kit}.`, inKit: { id: Number(it.kit_id), name: it.kit! } };
			if (await out(Number(it.kit_id))) return { ok: false as const, message: `${it.kit} is out. Move it once that kit is back.` };
			const why = await removalProblem([it.id], s);
			if (why) return { ok: false as const, message: await say(`It is the last thing in ${it.kit}. ${why}`, s) };
			await run(sql`UPDATE kits SET main_item_id = NULL WHERE id = ${it.kit_id} AND main_item_id = ${it.id}`, s);
			await audit('kit_item_removed', 'kit', Number(it.kit_id), { item: it.id }, staffId, s);
		} else {
			// Loose stock drops by one: never leave a booking of the model short.
			const now = new Date();
			if (it.status === 'in_service' && (await availableFor({ modelId: it.model_id }, now, new Date(now.getTime() + 5 * 365 * 86_400_000), { gap: 0 }, s)) < 1)
				return { ok: false as const, message: await say(`Every loose ${it.model} is needed for bookings ahead, so this one can’t go into a kit now.`, s) };
		}
		await run(sql`UPDATE items SET kit_id = ${o.kitId} WHERE id = ${it.id}`, s);
		await audit('kit_item_added', 'kit', o.kitId, { item: it.id }, staffId, s);
		return { ok: true as const, message: it.kit_id ? `Moved ${what} here from ${it.kit}.` : `Added ${what}.` };
	}, s);
}

/**
 * Takes a piece out of its kit: it is a loose item again. Refused while the kit is out, and when it is the last thing in a
 * kit that bookings ahead need.
 * @param o The kit, and the piece in it.
 * @param staffId Who does it, for the activity log.
 * @returns What to say. A piece that isn't in the kit is out of it already.
 */
export async function takeOutOfKit(o: { kitId: number; itemId: number }, staffId: number | null, s?: Store): Promise<GearChange> {
	return immediate(async () => {
		if (await get(sql`SELECT 1 AS x FROM assignments WHERE kit_id = ${o.kitId} AND in_at IS NULL`, s)) return { ok: false as const, message: 'This kit is out. Change what is in it once it is back.' };
		const inKit = await get<{ id: number }>(sql`SELECT id FROM items WHERE id = ${o.itemId} AND kit_id = ${o.kitId}`, s);
		const why = inKit ? await removalProblem([inKit.id], s) : null;
		if (why) return { ok: false as const, message: await say(`This is the last thing in the kit. ${why}`, s) };
		if (inKit) {
			await run(sql`UPDATE items SET kit_id = NULL WHERE id = ${o.itemId}`, s);
			await run(sql`UPDATE kits SET main_item_id = NULL WHERE id = ${o.kitId} AND main_item_id = ${o.itemId}`, s);
			await audit('kit_item_removed', 'kit', o.kitId, { item: o.itemId }, staffId, s);
		}
		return { ok: true as const, message: 'Taken out of the kit. It is now a loose item.' };
	}, s);
}

/**
 * Moves pieces to another model, for gear that was put in under the wrong name. Codes, labels, history and kit stay. An
 * option comes along when the other model has one of the same name. All of them or none.
 * @param o The pieces, and the model they really are.
 * @param staffId Who does it, for the activity log.
 * @returns How many moved, or why none did.
 */
export async function moveToModel(o: { itemIds: number[]; modelId: number }, staffId: number | null, s?: Store): Promise<GearChange<{ moved: number }>> {
	return immediate(async () => {
		const to = await get<{ id: number; name: string; tracking: string }>(sql`SELECT id, name, tracking FROM models WHERE id = ${o.modelId}`, s);
		if (!to) return { ok: false as const, message: 'Choose a model from the list.', field: 'model' };
		if (to.tracking === 'bulk') return { ok: false as const, message: `${to.name} is counted, so it has no items of its own.`, field: 'model' };
		const ids = [...new Set(o.itemIds)];
		const rows = ids.length ? await all<{ id: number; code: string; serial: string; model_id: number; kit_id: number | null; option: string | null; out: number }>(
			sql`SELECT i.id, i.code, i.serial, i.model_id, i.kit_id, x.name AS option, EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.in_at IS NULL) AS out
			    FROM items i LEFT JOIN model_options x ON x.id = i.option_id WHERE i.id IN (${sql.join(ids)}) ORDER BY i.id`, s) : [];
		const moving = rows.filter((r) => Number(r.model_id) !== to.id);
		if (!moving.length) return {
			ok: false as const,
			message: rows.length ? `${rows.length === 1 ? 'It is' : 'They are all'} ${to.name} already.` : 'Those items aren’t here any more.',
			field: 'model'
		};
		const out = moving.filter((r) => Number(r.out));
		if (out.length) return {
			ok: false as const,
			message: `${out.slice(0, 5).map((r) => r.code).join(', ')} ${out.length === 1 ? 'is' : 'are'} out. Move ${out.length === 1 ? 'it' : 'them'} once ${out.length === 1 ? 'it is' : 'they are'} back.`
		};
		for (const r of moving) {
			const aside = await asideProblem(r.code, s);
			if (aside) return { ok: false as const, message: aside };
		}
		const twice = await serialProblem(to.id, moving.map((r) => r.serial).filter(Boolean), null, s);
		if (twice) return { ok: false as const, message: twice };
		// Bookings of the old model count on its loose pieces. One in a kit counts with its kit, which it stays in.
		const why = await removalProblem(moving.filter((r) => r.kit_id === null).map((r) => Number(r.id)), s);
		if (why) return { ok: false as const, message: await say(why, s) };
		const options = new Map((await all<{ id: number; name: string }>(sql`SELECT id, name FROM model_options WHERE model_id = ${to.id}`, s)).map((x) => [x.name.toLowerCase(), Number(x.id)]));
		for (const r of moving) await run(sql`UPDATE items SET model_id = ${to.id}, option_id = ${options.get((r.option ?? '').toLowerCase()) ?? null} WHERE id = ${r.id}`, s);
		await audit('items_moved', 'model', to.id, { items: moving.length }, staffId, s);
		const unset = options.size ? moving.filter((r) => !options.has((r.option ?? '').toLowerCase())).length : 0;
		return {
			ok: true as const, moved: moving.length,
			message: `Moved ${moving.length} ${moving.length === 1 ? 'item' : 'items'} to ${to.name}.${unset ? ` ${unset === 1 ? 'One has' : `${unset} have`} no option yet: choose it on ${unset === 1 ? 'its page' : 'each page'}.` : ''}`
		};
	}, s);
}
