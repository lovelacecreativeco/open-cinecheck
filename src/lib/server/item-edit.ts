// Saving part of an item. Its page shows the facts in sections, each with its own Edit; a section's form carries only
// that section's boxes, so only those are written and the rest of the record stays as it was. Everything is checked
// before anything is written.
import { sql } from 'kysely';
import { audit, get, immediate, run, type Store } from './db.ts';
import { outOfServiceProblem } from './custody.ts';
import { serialProblem } from './catalog.ts';
import { text } from './forms.ts';
import { NOTE_MAX } from '../sheets.ts';
import { fieldsOn, saveFields, type RoleLike } from './record-fields.ts';
import { locationId, locationProblem } from './locations.ts';
import { codesOf, otherCodesProblem, parseCodes, setOtherCodes, writeCode } from './item-codes.ts';

/** The states an item can be given. */
export const ITEM_STATUSES = ['in_service', 'maintenance', 'retired', 'lost'];

/** The parts of an item to change. What is left out stays as it is. */
export interface ItemChange { status?: string; serial?: string; location?: string; codes?: string; notes?: string }

/**
 * Change the facts given and leave the rest: everything is checked before anything is written. Returns what is wrong by
 * name; empty when it was saved.
 * @param id The item.
 * @param c The facts to change.
 * @returns Errors by the fact's name.
 */
export async function changeItem(id: number, c: ItemChange, staffId: number | null, s?: Store): Promise<Record<string, string>> {
	return await immediate(async () => {
		const item = await get<{
			id: number; model_id: number; serial: string; status: string; notes: string; location_id: number | null
		}>(sql`SELECT id, model_id, serial, status, notes, location_id FROM items WHERE id = ${id}`, s);
		if (!item) return { id: 'No item has that id.' };
		const errors: Record<string, string> = {};
		if (c.status !== undefined) {
			const problem = ITEM_STATUSES.includes(c.status) ? await outOfServiceProblem({ itemId: id }, c.status, s) : 'Choose a status.';
			if (problem) errors.status = problem;
		}
		if (c.serial !== undefined) {
			const dup = await serialProblem(item.model_id, [c.serial], id, s);
			if (dup) errors.serial = dup;
		}
		const placeWhy = c.location?.trim() ? locationProblem(c.location) : null;
		if (placeWhy) errors.location = placeWhy;
		// Its other codes (a maker's barcode, an old label): each one scans as this item.
		const codes = c.codes === undefined ? null : parseCodes(c.codes, (await codesOf({ itemId: id }, s)).map(writeCode));
		const codesWhy = codes && (await otherCodesProblem(codes, id, s));
		if (codesWhy) errors.codes = codesWhy;
		if (Object.keys(errors).length) return errors;
		const status = c.status ?? item.status;
		await run(
			sql`UPDATE items SET serial = ${c.serial ?? item.serial}, status = ${status}, notes = ${c.notes ?? item.notes}, location_id = ${c.location === undefined ? item.location_id : await locationId(c.location, staffId, s)} WHERE id = ${id}`,
			s
		);
		if (codes) await setOtherCodes(id, codes, s);
		await audit('item_saved', 'item', id, Object.keys(c).join() === 'notes' ? { part: 'notes' } : { status, ...(codes ? { codes: codes.join(', ') } : {}) }, staffId, s);
		return {};
	}, s);
}

/** Save one section: `details`, `notes`, or `fields:<plugin>` (the fields the core, a plugin or an administrator added).
 *  Returns what is wrong by box; empty when it was saved. */
export async function saveItemSection(item: { id: number }, section: string, f: FormData, role: RoleLike, staffId: number | null, s?: Store): Promise<Record<string, string>> {
	if (section === 'details') return await changeItem(
		item.id,
		{ status: text(f, 'status', 20), serial: text(f, 'serial', 80), location: text(f, 'location', 200), codes: text(f, 'codes', 1000) },
		staffId, s
	);
	if (section === 'notes') return await changeItem(item.id, { notes: text(f, 'notes', NOTE_MAX) }, staffId, s);
	// A plugin switched off while the form was open: nothing would be written, so nothing is said to be saved.
	if (section.startsWith('fields:')
		&& (await fieldsOn('item', s)).some((l) => l.plugin === section.slice(7))) return (await immediate(() => saveFields('item', item.id, f, role, staffId, s, section.slice(7)), s)).errors;
	return { section: 'That part of the item isn’t there any more. Open the page again.' };
}
