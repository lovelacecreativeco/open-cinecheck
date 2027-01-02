// Custom fields an administrator adds to models, kit models, items and borrowers (opencinecheck.com/docs/developers/core-and-plugins). Each is
// a record field like a plugin's, under the plugin name `custom`, so record-fields.ts shows it on the record's page,
// in its list's bulk edit and list columns, and as a spreadsheet column, with no code of its own.
import { sql } from 'kysely';
import type { RecordField, RecordKind } from '../plugin-api.ts';
import { RECORD_KINDS } from '../plugin-api.ts';
import { FIELD_TYPES, KIND_WORD } from '../record-fields.ts';
import { all, audit, get, immediate, run, type Store } from './db.ts';

/** The plugin name custom fields are kept under (plugin-uploads.ts refuses it as a plugin id). */
export const CUSTOM = 'custom';
/** What the record's page calls the group of custom fields. */
export const CUSTOM_NAME = 'More details';
/** The most fields an administrator can add. */
export const MAX_CUSTOM_FIELDS = 40;
/** The most choices in a list field. */
export const MAX_CHOICES = 40;
/** The kinds of field as the page names them. */
export const TYPE_WORD: Record<RecordField['type'], string> = { text: 'Text', number: 'Whole number', money: 'Amount of money', date: 'Date', yesno: 'Yes or no', select: 'One of a list' };

/** A field an administrator added. */
export interface CustomField {
	id: number; entity: RecordKind; key: string; label: string; type: RecordField['type']; options: Array<{ value: string; label: string }>;
	hint: string; listColumn: boolean
}

type Row = { id: number; entity: string; key: string; label: string; type: string; options: string; hint: string; list_column: number };
/** A row as the field it describes. Choices that can't be read count as none, so one bad row doesn't stop a page. */
const toField = (r: Row): CustomField => ({
	id: Number(r.id),
	entity: r.entity as RecordKind,
	key: r.key,
	label: r.label,
	type: r.type as RecordField['type'],
	options: (() => {
		try {
			const o = JSON.parse(r.options);
			return Array.isArray(o) ? o.filter((x) => x && typeof x.value === 'string' && typeof x.label === 'string') : [];
		} catch {
			return [];
		}
	})(),
	hint: r.hint,
	listColumn: !!Number(r.list_column)
});

/** Every custom field, or one kind's, in the order they were added. */
export async function customFields(kind?: RecordKind, s?: Store): Promise<CustomField[]> {
	const rows = kind
		? await all<Row>(sql`SELECT id, entity, key, label, type, options, hint, list_column FROM custom_fields WHERE entity = ${kind} ORDER BY sort, id`, s)
		: await all<Row>(sql`SELECT id, entity, key, label, type, options, hint, list_column FROM custom_fields ORDER BY sort, id`, s);
	return rows.map(toField);
}

/** A custom field as the record field the core draws. */
export const asRecordField = (f: CustomField): RecordField =>
	({ key: f.key, on: [f.entity], label: f.label, type: f.type, options: f.type === 'select' ? f.options : undefined, hint: f.hint || undefined, column: f.listColumn });

/** A key from a label: "Purchase order #" → purchase_order. */
export function keyFrom(label: string): string {
	const k = label
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '')
		.slice(0, 36);
	return /^[a-z]/.test(k) ? k : `f_${k}`.slice(0, 36);
}

/** A pick list typed one per line (or split by commas): trimmed, each once, at most MAX_CHOICES. */
export function choicesFrom(text: string): Array<{ value: string; label: string }> {
	const seen = new Set<string>();
	const out: Array<{ value: string; label: string }> = [];
	for (const part of text.split(/\r?\n|,/)) {
		const t = part.trim().slice(0, 60);
		if (!t || seen.has(t.toLowerCase())) continue;
		seen.add(t.toLowerCase());
		out.push({ value: t, label: t });
	}
	return out.slice(0, MAX_CHOICES);
}

/** A field as its form sends it. */
export interface FieldInput { entity: string; label: string; type: string; choices: string; hint: string; listColumn: boolean }
type Answer = { ok: true; id: number; key: string } | { ok: false; errors: Record<string, string> };

/** What is wrong with a field's form, by the name of the input. */
function problems(x: FieldInput, isNew: boolean): Record<string, string> {
	const errors: Record<string, string> = {};
	if (isNew && !RECORD_KINDS.includes(x.entity as RecordKind)) errors.entity = 'Choose what it is kept on.';
	if (!x.label.trim()) errors.label = 'Name the field, like “Lab” or “Warranty ends”.';
	else if (x.label.trim().length > 60) errors.label = 'Keep the name to 60 characters.';
	if (isNew && !FIELD_TYPES.includes(x.type as RecordField['type'])) errors.type = 'Choose what kind of answer it takes.';
	if (x.type === 'select' && !choicesFrom(x.choices).length) errors.choices = 'List the choices, one per line.';
	if (x.hint.length > 200) errors.hint = 'Keep the hint to 200 characters.';
	return errors;
}

/**
 * Add a field. Its key comes from its name and never changes, so a renamed field keeps its values and column.
 * @param x What was typed.
 * @returns The new field's id and key, or an error for each box.
 */
export async function addCustomField(x: FieldInput, staffId: number | null, s?: Store): Promise<Answer> {
	const errors = problems(x, true);
	if (Object.keys(errors).length) return { ok: false, errors };
	return immediate(async () => {
		const kind = x.entity as RecordKind;
		const have = await customFields(kind, s);
		if (have.length >= MAX_CUSTOM_FIELDS) return { ok: false as const, errors: { label: `A ${KIND_WORD[kind]} has room for ${MAX_CUSTOM_FIELDS} custom fields.` } };
		const label = x.label.trim();
		if (have.some((f) => f.label.toLowerCase() === label.toLowerCase())) return { ok: false as const, errors: { label: `There is a ${KIND_WORD[kind]} field called ${label} already.` } };
		const base = keyFrom(label);
		let key = base;
		for (let n = 2; have.some((f) => f.key === key); n++) key = `${base}_${n}`;
		const top = Number((await get<{ n: number | null }>(sql`SELECT max(sort) AS n FROM custom_fields`, s))?.n ?? 0);
		const id = (
			await run(
				sql`INSERT INTO custom_fields (entity, key, label, type, options, hint, list_column, sort, created_at)
				    VALUES (${kind}, ${key}, ${label}, ${x.type}, ${JSON.stringify(x.type === 'select' ? choicesFrom(x.choices) : [])}, ${x.hint.trim()}, ${x.listColumn ? 1 : 0}, ${top + 1}, ${new Date().toISOString()})`,
				s
			)
		).lastInsertRowid;
		await audit('custom_field_added', 'custom_field', id, { on: kind, type: x.type }, staffId, s);
		return { ok: true as const, id, key };
	}, s);
}

/**
 * Rename a field, change its hint, its list column or its choices (a choice still in use can't be taken away).
 * @param id The field.
 * @param x What was typed. What it belongs to and its type stay as they are.
 * @returns The field's id and key, or an error for each box.
 */
export async function changeCustomField(id: number, x: Omit<FieldInput, 'entity' | 'type'>, staffId: number | null, s?: Store): Promise<Answer> {
	return immediate(async () => {
		const had = (await customFields(undefined, s)).find((f) => f.id === id);
		if (!had) return { ok: false as const, errors: { label: 'That field has been removed.' } };
		const errors = problems({ ...x, entity: had.entity, type: had.type }, false);
		const label = x.label.trim();
		if (!errors.label
			&& (await customFields(had.entity, s)).some((f) =>
				f.id !== id && f.label.toLowerCase() === label.toLowerCase())) errors.label = `There is a ${KIND_WORD[had.entity]} field called ${label} already.`;
		let options = had.options;
		if (had.type === 'select' && !errors.choices) {
			options = choicesFrom(x.choices);
			const kept = new Set(options.map((o) => o.value));
			const used = await all<{ value: string; n: number }>(
				sql`SELECT value, count(*) AS n FROM record_fields WHERE plugin = ${CUSTOM} AND field = ${had.key} AND entity = ${had.entity} GROUP BY value`,
				s
			);
			const gone = used.filter((u) => !kept.has(u.value));
			if (gone.length) errors.choices = `Still in use, so keep ${gone.map((g) => `${g.value} (${g.n})`).join(', ')}: change those records first.`;
		}
		if (Object.keys(errors).length) return { ok: false as const, errors };
		await run(sql`UPDATE custom_fields SET label = ${label}, hint = ${x.hint.trim()}, list_column = ${x.listColumn ? 1 : 0}, options = ${JSON.stringify(options)} WHERE id = ${id}`, s);
		await audit('custom_field_changed', 'custom_field', id, {}, staffId, s);
		return { ok: true as const, id, key: had.key };
	}, s);
}

/** Remove a field and every value kept in it. Returns how many values went, or null when it was gone already. */
export async function removeCustomField(id: number, staffId: number | null, s?: Store): Promise<number | null> {
	return immediate(async () => {
		const had = (await customFields(undefined, s)).find((f) => f.id === id);
		if (!had) return null;
		const gone = (await run(sql`DELETE FROM record_fields WHERE plugin = ${CUSTOM} AND field = ${had.key} AND entity = ${had.entity}`, s)).changes;
		await run(sql`DELETE FROM custom_fields WHERE id = ${id}`, s);
		await audit('custom_field_removed', 'custom_field', id, { on: had.entity, values: gone }, staffId, s);
		return gone;
	}, s);
}

/** How many records have a value in each custom field, by id. */
export async function customFieldUse(s?: Store): Promise<Record<number, number>> {
	const rows = await all<{ id: number; n: number }>(
		sql`SELECT c.id, count(f.value) AS n FROM custom_fields c LEFT JOIN record_fields f ON f.plugin = ${CUSTOM} AND f.field = c.key AND f.entity = c.entity GROUP BY c.id`,
		s
	);
	return Object.fromEntries(rows.map((r) => [Number(r.id), Number(r.n)]));
}
