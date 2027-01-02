// The walk for items, one row a piece. A part of sheet-walk.ts.
import { sql } from 'kysely';
import { all, get, nowIso, run, type Store } from './db.ts';
import { queueLabels } from './label-queue.ts';
import { newCode } from './codes.ts';
import { allOtherCodes, codesText, otherCodesProblem, readCode, setOtherCodes } from './item-codes.ts';
import { outOfServiceProblem, removalProblem } from './custody.ts';
import { optionMoveProblem } from './stock.ts';
import { kitModelName } from '../csv.ts';
import { CLEAR, type SheetRow } from '../sheets.ts';
import { sheetLimits } from '../sheet-limits.ts';
import { low, key, rowOnModel, rowExtras, rowPictures, type Walk } from './sheet-rows.ts';
import {
	codesGiven, want, say, note, added, reprint, setCol, idsOf, ensureNamed, ensureCategory, ensureKitModel, ensureLocation, isOut,
	firstOnly, countRow
} from './sheet-walk-gear.ts';

const ensureModel = (w: Walk, name: string) => ensureNamed(w, 'models', 'model', name);

/** Make an item its kit's main item (yes), or stop it being the main one (no); the change in words. */
async function setKitMain(w: Walk, itemId: number, kitId: number | null, yes: boolean): Promise<string[]> {
	if (kitId === null) return [];
	const k = await get<{ main_item_id: number | null; name: string }>(sql`SELECT main_item_id, name FROM kits WHERE id = ${kitId}`, w.s);
	if (!k) return [];
	const from = k.main_item_id === null ? null : Number(k.main_item_id);
	const to = yes ? itemId : from === itemId ? null : from;
	if (to === from) return [];
	await setCol(w, 'kits', kitId, 'main_item_id', from, to);
	return [yes ? `the main item of ${k.name}` : `no longer the main item of ${k.name}`];
}

/** The kit a cell means, by its code or its name. A name nobody has makes a kit. */
async function kitFor(w: Walk, v: string): Promise<{ id: number; name: string }> {
	const byCode = await get<{ id: number; name: string }>(sql`SELECT id, name FROM kits WHERE upper(code) = ${v.toUpperCase()}`, w.s);
	if (byCode) return byCode;
	const byName = await all<{ id: number; name: string }>(sql`SELECT id, name FROM kits WHERE lower(name) = lower(${(v).trim()}) ORDER BY id`, w.s);
	if (byName.length) return byName[0];
	const km = await ensureKitModel(w, kitModelName(v));
	note(w, 'kit', v);
	const id = (await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at, import_id) VALUES (${km}, ${await newCode(w.s)}, ${v}, ${nowIso()}, ${w.imp})`, w.s)).lastInsertRowid;
	await added(w, 'kits', id);
	await queueLabels({ kits: [id], why: 'new' }, null, w.s);
	return { id, name: v };
}

/**
 * Reads the Items sheet. A row that names an item here, by its code or by model and serial number, changes it. Any
 * other adds one.
 * @param w The walk: who, when, and what it has found so far.
 * @param rows The sheet’s rows, as read.
 */
export async function walkItems(w: Walk, rows: SheetRow[]) {
	const once = firstOnly(w);
	type Had = {
		id: number; code: string; model_id: number; model: string; serial: string; status: string; kit_id: number | null; kit: string | null;
		notes: string; option_id: number | null; option: string | null; location_id: number | null; location: string | null
	};
	const pick = sql`SELECT i.id, i.code, i.model_id, m.name AS model, i.serial, i.status, i.kit_id, k.name AS kit, i.notes, i.option_id, o.name AS option, i.location_id, l.name AS location FROM items i JOIN models m ON m.id = i.model_id LEFT JOIN kits k ON k.id = i.kit_id LEFT JOIN model_options o ON o.id = i.option_id LEFT JOIN locations l ON l.id = i.location_id`;
	// A model's tracking and options by its name (opencinecheck.com/docs/catalog/counted-stock): counted stock has no items, and an option is the model's own.
	const modelFacts = async (name: string) => {
		const id = (await idsOf(w, 'models')).get(name.trim().toLowerCase());
		if (id === undefined) return { id: null, counted: false, onHand: 0, options: [] as Array<{ id: number; name: string }> };
		const m = await get<{ tracking: string; on_hand: number }>(sql`SELECT tracking, on_hand FROM models WHERE id = ${id}`, w.s);
		return {
			id, counted: m?.tracking === 'bulk', onHand: Number(m?.on_hand ?? 0),
			options: await all<{ id: number; name: string }>(sql`SELECT id, name FROM model_options WHERE model_id = ${id}`, w.s)
		};
	};
	const optionIn = (f: { options: Array<{ id: number; name: string }> }, v: string) => f.options.find((o) => low(o.name) === low(v));
	// Every item and kit code read once for the walk, not once per row (20,000 rows took a minute).
	// A row's own changes never alter another row's lookup: a code is on one row only (firstOnly).
	const every = await all<Had>(pick, w.s);
	const byCode = new Map(every.map((h) => [h.code.toUpperCase(), h]));
	// And by model and serial, for rows with no code (20,000 such rows took 21 seconds). Read as they
	// were before the walk: a serial this file changes on one row isn't matched by another row of the same file.
	const serialKey = (model: string, serial: string) => `${model.trim().toLowerCase()}\u0000${serial.trim().toLowerCase()}`;
	const bySerialKey = new Map<string, Had[]>();
	const calledNow = new Map(every.map((h) => [h.model_id, h.model]));
	const nameNow = async (name: string) => calledNow.get((await idsOf(w, 'models')).get(name.trim().toLowerCase()) ?? 0) ?? name;
	for (const h of every) if (h.serial) bySerialKey.set(serialKey(h.model, h.serial), [...(bySerialKey.get(serialKey(h.model, h.serial)) ?? []), h]);
	const kitCodes = new Set((await all<{ code: string }>(sql`SELECT code FROM kits`, w.s)).map((k) => k.code.toUpperCase()));
	// Other codes (a maker's barcode): read once, by code, to say whose a row's code is.
	const others = await allOtherCodes(w.s);
	const otherOwner = new Map<string, string>();
	for (const h of every) for (const c of others.get(h.id) ?? []) otherOwner.set(readCode(c).code, `item ${h.code}`);
	for (const k of await all<{ code: string; own: string }>(sql`SELECT x.code, k.code AS own FROM kit_codes x JOIN kits k ON k.id = x.kit_id`, w.s)) otherOwner.set(k.code, `kit ${k.own}`);
	// Models this file adds as counted stock (Kept as: counted), with the row that added each.
	const counting = new Map<string, { id: number; on: number; about: string[]; place: string }>();
	const newModels = new Set<number>();
	let several = 0;
	for (const r of rows) {
		const c = r.cells;
		const code = (c.code ?? '').trim();
		const qty = Number(c.quantity || 1);
		let had: Had | undefined;
		// One label or one serial number is one item: never guessed at.
		const single = code
			? `code ${code}`
			: c.serial && c.serial !== CLEAR
				? `serial number ${c.serial}`
				: (c.other_codes && c.other_codes !== CLEAR) || c.tag_codes ? 'its other codes' : c.kit_main === 'yes' ? 'being its kit’s main item' : '';
		if (qty > 1 && single) {
			say(w, r.line, `It asks for ${qty.toLocaleString('en-US')}, and ${single} can only be one item. Give each its own row, or leave quantity empty.`);
			continue;
		}
		if (code) {
			if (!once('c' + code.toUpperCase(), r.line, `Code ${code}`)) continue;
			had = byCode.get(code.toUpperCase());
			if (!had && kitCodes.has(code.toUpperCase())) {
				say(w, r.line, `Code ${code} is a kit’s label, not an item’s. Give the item another code, or leave it empty for a new one.`);
				continue;
			}
			if (!had && otherOwner.has(code.toUpperCase())) {
				say(
					w, r.line,
					`${code} is one of ${otherOwner.get(code.toUpperCase())}’s other codes. ${otherOwner.get(code.toUpperCase())!.startsWith('kit ') ? 'Give the item another code, or leave it empty for a new one.' : `To change that item, put ${otherOwner.get(code.toUpperCase())!.slice(5)} in the code column.`}`
				);
				continue;
			}
		} else if (c.serial && c.serial !== CLEAR && c.model) {
			if (!once('s' + key(c.model) + '\u0000' + key(c.serial), r.line, `${c.model} with serial ${c.serial}`)) continue;
			const bySerial = bySerialKey.get(serialKey(await nameNow(c.model), c.serial)) ?? [];
			if (bySerial.length > 1) {
				say(w, r.line, `${bySerial.length} ${c.model} items have serial ${c.serial}. Give this row the code of the one you mean.`);
				continue;
			}
			had = bySerial[0];
		}
		if (!had) {
			if (!c.model) {
				say(w, r.line, code ? `No item here has the code ${code}. To add it, give the row a model.` : 'A new item needs a model.');
				continue;
			}
			const facts = await modelFacts(c.model);
			const mkey = c.model.trim().toLowerCase();
			const mine = counting.get(mkey);
			if (c.kept === 'counted' ? facts.id === null || mine : mine && !c.kept) {
				await countRow(w, r, c.model, qty, single, counting);
				continue;
			}
			if (c.kept && facts.id !== null && facts.counted !== (c.kept === 'counted')) {
				say(
					w, r.line,
					mine || newModels.has(facts.id)
						? `${c.model} is kept as ${facts.counted ? 'counted' : 'items'} by an earlier row of this file. Say the same on both.`
						: `${c.model} is kept as ${facts.counted ? 'counted' : 'items'} here. Change how it is kept on its page: that checks its bookings first.`
				);
				continue;
			}
			if (facts.counted) {
				say(
					w, r.line,
					`${c.model} is counted stock: its pieces have no labels of their own. ${qty > 1 || c.quantity ? `${facts.onHand.toLocaleString('en-US')} on hand here. If this is ${qty.toLocaleString('en-US')} more, set ${(facts.onHand + qty).toLocaleString('en-US')} on its page; if it is all of them, set ${qty.toLocaleString('en-US')}.` : 'Set how many on the Models sheet or its page.'}`
				);
				continue;
			}
			const opt = c.option && c.option !== CLEAR ? optionIn(facts, c.option) : undefined;
			if (c.option && c.option !== CLEAR && !opt) {
				say(w, r.line, `${c.model} has no option called ${c.option}. Add it on the Models sheet (Options) first.`);
				continue;
			}
			// A category on the row goes to a model this import adds, never to one already here.
			if (qty > MAX_LABELED_ROW) {
				// Asked about with the others, so ticking it as only counted brings it in.
				const asked = facts.id === null || newModels.has(facts.id);
				if (asked) w.countable.set(mkey, { name: c.model.trim(), qty: (w.countable.get(mkey)?.qty ?? 0) + qty, counted: false });
				say(
					w, r.line,
					`${qty.toLocaleString('en-US')} × ${c.model} would each get a label, and one row adds at most ${MAX_LABELED_ROW}. ${asked ? 'Tick it under “Does each piece need its own label?” to only count them, or split the row.' : `${c.model} is here already with labels: split the row, or add a model of its own for the ones you only count.`}`
				);
				continue;
			}
			if (qty > 1 && several + qty > sheetLimits.labeled) {
				say(
					w, r.line,
					`Rows of several add at most ${sheetLimits.labeled.toLocaleString('en-US')} labeled items in one file, and this row’s ${qty.toLocaleString('en-US')} would pass that. Split the file, or tick what you only count.`
				);
				continue;
			}
			const isNew = !(await idsOf(w, 'models')).has(mkey);
			const model = await ensureModel(w, c.model);
			if (isNew) newModels.add(model);
			const onIt = await rowOnModel(w, r, model, c.model);
			if (isNew && c.category && c.category !== CLEAR) {
				await run(sql`UPDATE models SET category_id = ${await ensureCategory(w, c.category)} WHERE id = ${model}`, w.s);
				await reprint(w, 'models', model);
			}
			if (c.kit_main === 'yes' && !(c.kit && c.kit !== CLEAR)) {
				say(w, r.line, 'A main item needs a kit: name its kit in the kit column.');
				continue;
			}
			const newCodes = codesGiven(c, []);
			const codesWhy = newCodes.includes(code.toUpperCase()) ? `${code} is this item’s own code already.` : await otherCodesProblem(newCodes, null, w.s);
			if (codesWhy) {
				say(w, r.line, codesWhy);
				continue;
			}
			const kit = c.kit && c.kit !== CLEAR ? await kitFor(w, c.kit) : null;
			const row = {
				model_id: model, serial: want(c.serial, ''), status: c.status || 'in_service', kit_id: kit?.id ?? null,
				notes: qty > 1 && newModels.has(model) ? '' : want(c.notes, ''),
				location_id: c.location && c.location !== CLEAR ? await ensureLocation(w, c.location) : null
			};
			// A note on several is about them together ("2 need new windscreens"): it goes on the model, not on every one.
			if (qty > 1 && newModels.has(model) && want(c.notes, '')) {
				const about = (await get<{ d: string }>(sql`SELECT description AS d FROM models WHERE id = ${model}`, w.s))!.d;
				await run(sql`UPDATE models SET description = ${about ? `${about}\n${c.notes}` : c.notes} WHERE id = ${model}`, w.s);
				await reprint(w, 'models', model);
			}
			for (let k = 0; k < qty; k++) {
				const iid = (
					await run(
						sql`INSERT INTO items (model_id, code, serial, status, kit_id, notes, option_id, location_id, created_at, import_id)
						    VALUES (${row.model_id}, ${code || (await newCode(w.s))}, ${row.serial}, ${row.status}, ${row.kit_id}, ${row.notes}, ${opt?.id ?? null}, ${row.location_id}, ${nowIso()}, ${w.imp})`,
						w.s
					)
				).lastInsertRowid;
				await added(w, 'items', iid, row);
				// A code typed in the sheet is on its label already; one the program made isn't.
				if (!code) await queueLabels({ items: [iid], why: 'new' }, null, w.s);
				if (c.kit_main === 'yes') await setKitMain(w, iid, kit?.id ?? null, true);
				// Taken off with the item if the import is undone.
				if (newCodes.length) await setOtherCodes(iid, newCodes, w.s);
				await rowExtras(w, r, iid);
			}
			onIt.push(...(await rowPictures(w, r, { kind: 'model', id: model }, true)));
			if (qty > 1) several += qty;
			if (!code && !(c.serial && c.serial !== CLEAR)) w.noKey++;
			// Several with nothing to tell them apart, of a model new here: labeled, or only counted? The page asks.
			if (newModels.has(model) && !single && !c.kit && !c.option) {
				const seen = w.countable.get(mkey);
				w.countable.set(mkey, { name: seen?.name ?? c.model.trim(), qty: (seen?.qty ?? 0) + qty, counted: false });
			}
			w.rows.push({
				line: r.line, action: 'add', ...(qty > 1 ? { n: qty } : {}),
				what: `${qty > 1 ? `${qty.toLocaleString('en-US')} × ` : ''}${c.model}${opt ? ` (${opt.name})` : ''}${code ? ` ${code}` : ''}${c.serial && c.serial !== CLEAR ? `, serial ${c.serial}` : ''}`,
				...(onIt.length ? { changes: onIt } : {})
			});
			continue;
		}
		if (c.kept === 'counted') {
			say(w, r.line, `${had.model} ${had.code} is a labeled item here, so its model can’t be only counted from this sheet. Leave Kept as empty.`);
			continue;
		}
		const changes: string[] = [];
		const label = `${had.model} ${had.code}`;
		// An old name of the model it is on is no move.
		const modelMoves = !!c.model && low(c.model) !== low(had.model) && (await idsOf(w, 'models')).get(low(c.model)) !== had.model_id;
		const moves = modelMoves || (c.kit === CLEAR ? had.kit_id !== null : !!c.kit && !(await kitMatches(c.kit, had.kit_id, w.s)));
		if (moves) {
			if (await isOut({ item: had.id }, w.s)) {
				say(w, r.line, `${label} is out, so its model and kit can’t change now. Check it in first.`);
				continue;
			}
			const why = await removalProblem([had.id], w.s, w.now);
			if (why) {
				say(w, r.line, `${label}: ${why}`);
				continue;
			}
		}
		// The option (opencinecheck.com/docs/catalog/counted-stock): one of the item's model's own, after a move the new model's.
		const facts = modelMoves ? await modelFacts(c.model!) : await modelFacts(had.model);
		if (modelMoves && facts.counted) {
			say(w, r.line, `${label}: ${c.model} is counted stock, so it has no items. Retire this one, or keep it on its model.`);
			continue;
		}
		const optTo = c.option === CLEAR ? null : c.option ? optionIn(facts, c.option) : undefined;
		if (c.option && c.option !== CLEAR && !optTo) {
			say(w, r.line, `${label}: ${modelMoves ? c.model : had.model} has no option called ${c.option}. Add it on the Models sheet (Options) first.`);
			continue;
		}
		// A move to another model never keeps the old model's option.
		const optionTo: number | null = optTo === undefined ? (modelMoves ? null : had.option_id) : (optTo?.id ?? null);
		if (!modelMoves && optionTo !== had.option_id) {
			const why = await optionMoveProblem(had.id, optionTo, w.now, w.s);
			if (why) {
				say(w, r.line, `${label}: ${why}`);
				continue;
			}
		}
		if (c.kit_main === 'yes' && (c.kit === CLEAR || (!c.kit && had.kit_id === null))) {
			say(w, r.line, `${label} isn’t in a kit, so it can’t be a kit’s main item. Name its kit in the kit column.`);
			continue;
		}
		// The status refusal too comes before anything is written.
		const statusMoves = !!c.status && c.status !== had.status;
		if (statusMoves) {
			const why = await outOfServiceProblem({ itemId: had.id }, c.status!, w.s, w.now);
			if (why) {
				say(w, r.line, `${label}: ${why}`);
				continue;
			}
		}
		const codesHad = others.get(had.id) ?? [];
		const codesTo = codesGiven(c, codesHad);
		const codesMove = codesText(codesTo) !== codesText(codesHad);
		if (codesMove) {
			const why = await otherCodesProblem(codesTo, had.id, w.s);
			if (why) {
				say(w, r.line, `${label}: ${why}`);
				continue;
			}
		}
		if (modelMoves) {
			await setCol(w, 'items', had.id, 'model_id', had.model_id, await ensureModel(w, c.model!));
			changes.push(`model ${had.model} → ${c.model}`);
		}
		if (optionTo !== had.option_id) {
			await setCol(w, 'items', had.id, 'option_id', had.option_id, optionTo);
			changes.push(`option ${had.option ?? '(none)'} → ${optTo?.name ?? '(none)'}`);
		}
		let kitNow = had.kit_id;
		if (c.kit === CLEAR ? had.kit_id !== null : !!c.kit && !(await kitMatches(c.kit, had.kit_id, w.s))) {
			const to = c.kit === CLEAR ? null : await kitFor(w, c.kit);
			await setCol(w, 'items', had.id, 'kit_id', had.kit_id, to?.id ?? null);
			changes.push(`kit ${had.kit ?? '(none)'} → ${to?.name ?? '(none)'}`);
			kitNow = to?.id ?? null;
		}
		if (c.kit_main) changes.push(...(await setKitMain(w, had.id, kitNow, c.kit_main === 'yes')));
		const serial = want(c.serial, had.serial);
		if (serial !== had.serial) {
			await setCol(w, 'items', had.id, 'serial', had.serial, serial);
			changes.push(`serial ${had.serial || '(none)'} → ${serial || '(none)'}`);
		}
		if (statusMoves) {
			await setCol(w, 'items', had.id, 'status', had.status, c.status!);
			changes.push(`status ${had.status.replace('_', ' ')} → ${c.status!.replace('_', ' ')}`);
		}
		const notes = want(c.notes, had.notes);
		if (notes !== had.notes) {
			await setCol(w, 'items', had.id, 'notes', had.notes, notes);
			changes.push('notes');
		}
		if (c.location === CLEAR ? had.location_id !== null : !!c.location && low(c.location) !== low(had.location ?? '')) {
			const to = c.location === CLEAR ? null : await ensureLocation(w, c.location);
			await setCol(w, 'items', had.id, 'location_id', had.location_id, to);
			changes.push(`location ${had.location ?? '(none)'} → ${c.location === CLEAR ? '(none)' : c.location.trim()}`);
		}
		if (codesMove) {
			await setOtherCodes(had.id, codesTo, w.s);
			w.undo.push({ t: 'items', id: had.id, col: 'codes', from: codesText(codesHad) || null, to: codesText(codesTo) || null });
			changes.push(`other codes ${codesText(codesHad) || '(none)'} → ${codesText(codesTo) || '(none)'}`);
		}
		changes.push(...(await rowExtras(w, r, had.id)));
		const isOf = modelMoves ? (await idsOf(w, 'models')).get(low(c.model!))! : had.model_id;
		changes.push(...(await rowOnModel(w, r, isOf, modelMoves ? c.model! : had.model)), ...(await rowPictures(w, r, { kind: 'model', id: isOf }, true)));
		w.rows.push(changes.length ? { line: r.line, action: 'change', what: label, changes } : { line: r.line, action: 'same', what: label });
	}
}
async function kitMatches(v: string, kitId: number | null, s?: Store) {
	if (kitId === null) return false;
	const k = await get<{ code: string; name: string }>(sql`SELECT code, name FROM kits WHERE id = ${kitId}`, s);
	return !!k && (k.code.toUpperCase() === v.toUpperCase() || low(k.name) === low(v));
}
/** One row's most labeled items: nobody labels thousands of one thing, and each takes its own code. */
const MAX_LABELED_ROW = 500;
