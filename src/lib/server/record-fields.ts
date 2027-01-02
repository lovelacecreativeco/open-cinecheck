// Fields plugins add to models, kit models, items and borrowers: which apply now, their values, and saving one record
// (its page) or many (a list's bulk bar). Values live in `record_fields`, tied to the record's created_at.
import { sql } from 'kysely';
import type { Plugin, RecordField, RecordKind } from '../plugin-api.ts';
import { emptied, formName, inputText, labelWithUnit, readValue, shownText, startOf, textMax, usableField, type FieldView } from '../record-fields.ts';
import { all, audit, get, run, type Store } from './db.ts';
import { currencyOf, enabledPlugins } from './plugins.ts';
import { ctxFor } from './plugin-state.ts';
import { asRecordField, CUSTOM, CUSTOM_NAME, customFields } from './custom-fields.ts';
import { CORE, CORE_NAME, coreFieldsOn } from './core-fields.ts';
import { can, type Holder } from '../permissions.ts';

/** Who is changing fields: a built-in role's name (tests, older callers) or what a person holds (opencinecheck.com/docs/settings/roles).
 *  A field marked `admin` needs `<plugin>.admin` (a core field: `settings`). */
export type RoleLike = 'admin' | 'staff' | Holder;
/** Who may see a field that only some may: nobody, when it isn't said who is looking. */
const maySee = (r: RoleLike | undefined, permission: string) => r !== undefined && (typeof r === 'string' ? r === 'admin' : can(r, permission));
// The core's own (the Value) needs whoever changes Settings: a lower value lowers a loss charge.
const mayAdmin = (r: RoleLike, plugin: string) => (typeof r === 'string' ? r === 'admin' : can(r, plugin === CORE ? 'settings' : `${plugin}.admin`));

/** The table each kind of record is in. */
export const TABLE: Record<RecordKind, string> = { model: 'models', kit_model: 'kit_models', item: 'items', borrower: 'borrowers' };

/** A field that applies now, with its name in forms and sheets. */
export interface LiveField {
	plugin: string; pluginName: string; field: RecordField; unit: string; name: string; label: string; sign?: string
}

/** The fields a plugin works out now. One that fails adds none: a record's page never goes with it. */
async function liveFields(plugin: Plugin, settings: Record<string, unknown>, s?: Store): Promise<RecordField[]> {
	if (!plugin.hooks?.recordFields) return [];
	try {
		const fixed = new Set((plugin.fields ?? []).map((f) => f.key));
		return ((await plugin.hooks.recordFields(await ctxFor(s, settings, null))) ?? []).filter((f) => !fixed.has(f.key)).slice(0, 60);
	} catch (err) {
		console.error(`plugin ${plugin.id} recordFields failed:`, (err as Error).name);
		return [];
	}
}
/** Tells a plugin that a field of its own is about to change, inside the change. */
export async function fieldChanging(l: { plugin: string; field: { key: string } }, kind: RecordKind, id: number, from: string | null, to: string | null, staffId: number | null, s?: Store): Promise<void> {
	if (l.plugin === CORE || l.plugin === CUSTOM) return;
	const on = (await enabledPlugins(s)).find((p) => p.plugin.id === l.plugin);
	await on?.plugin.hooks?.fieldChanging?.(await ctxFor(s, on.settings, staffId), { kind, id, field: l.field.key, from, to });
}

/**
 * The fields on this kind of record: the core's own (value, purchase), the custom fields an administrator added, then
 * those of the plugins switched on now, in plugin then declaration order.
 * @param kind A model, an item, or another kind that has fields.
 * @param role Who is looking. Left out, a field that only some may see isn't in the answer.
 * @returns Each with its name in a form.
 */
export async function fieldsOn(kind: RecordKind, s?: Store, role?: RoleLike): Promise<LiveField[]> {
	const on = await enabledPlugins(s);
	const sign = currencyOf(on);
	const out: LiveField[] = coreFieldsOn(kind).map((field) =>
		({ ...(sign ? { sign } : {}), plugin: CORE, pluginName: CORE_NAME, field, unit: '', name: formName(CORE, field.key), label: field.label }));
	for (const c of await customFields(kind, s)) {
		const field = asRecordField(c);
		out.push({ plugin: CUSTOM, pluginName: CUSTOM_NAME, field, unit: '', name: formName(CUSTOM, c.key), label: c.label });
	}
	for (const { plugin, settings } of on) {
		for (const f of [...((plugin as Plugin).fields ?? []), ...(await liveFields(plugin, settings, s))]) {
			if (!usableField(f) || !f.on.includes(kind) || (f.permission && !maySee(role, f.permission))) continue;
			const secret = (plugin.settings ?? []).find((x) => x.key === f.unitSetting)?.type === 'secret';
			const unit = f.unitSetting && !secret ? String(settings[f.unitSetting] ?? '').slice(0, 12) : '';
			out.push({ ...(f.type === 'money' && !unit && sign ? { sign } : {}), plugin: plugin.id, pluginName: plugin.name, field: f, unit, name: formName(plugin.id, f.key), label: labelWithUnit(f, unit) });
		}
	}
	return out;
}

/**
 * Stored values for these records: id → form name → value. A value made for an earlier record with the same id
 * (its created_at differs) is never read.
 * @param kind The kind of record.
 * @param ids The records.
 * @returns A record without values isn't there.
 */
export async function valuesOf(kind: RecordKind, ids: number[], s?: Store): Promise<Map<number, Record<string, string>>> {
	const out = new Map<number, Record<string, string>>();
	if (!ids.length) return out;
	for (let i = 0; i < ids.length; i += 500) {
		const part = ids.slice(i, i + 500);
		// The table name is this file's fixed list; ids are parameters.
		const rows = await all<{ plugin: string; field: string; entity_id: number; value: string }>(
			sql`SELECT f.plugin, f.field, f.entity_id, f.value FROM record_fields f JOIN ${sql.table(TABLE[kind])} r ON r.id = f.entity_id AND r.created_at = f.made
			    WHERE f.entity = ${kind} AND f.entity_id IN (${sql.join(part)})`,
			s
		);
		for (const r of rows) out.set(r.entity_id, { ...(out.get(r.entity_id) ?? {}), [formName(r.plugin, r.field)]: r.value });
	}
	return out;
}

/**
 * The fields for one record's page, with its values.
 * @param kind The kind of record.
 * @param id The record.
 * @param role Who is looking. A field only administrators change is shown to others but not editable.
 * @returns What a page needs to draw each one.
 */
export async function fieldViews(kind: RecordKind, id: number, role: RoleLike, s?: Store): Promise<FieldView[]> {
	const fields = await fieldsOn(kind, s, role);
	const vals = (await valuesOf(kind, [id], s)).get(id) ?? {};
	return fields.map((l) => ({
		name: l.name,
		label: l.label,
		type: l.field.type,
		options: l.field.options,
		hint: l.field.hint,
		...(l.field.long ? { long: true, max: textMax(l.field) } : {}),
		value: inputText(l.field, vals[l.name]),
		shown: shownText(l.field, vals[l.name], l.sign ?? l.unit),
		locked: !!l.field.admin && !mayAdmin(role, l.plugin),
		plugin: l.plugin,
		pluginName: l.pluginName
	}));
}

/** Columns for a list: the fields that ask to be one, with each row's value as shown. */
export async function listColumns(kind: RecordKind, ids: number[], role: RoleLike, s?: Store) {
	const cols = (await fieldsOn(kind, s, role)).filter((l) => l.field.column);
	if (!cols.length) return { cols: [] as Array<{ name: string; label: string; money: boolean }>, cells: {} as Record<number, Record<string, string>> };
	const vals = await valuesOf(kind, ids, s);
	const cells: Record<number, Record<string, string>> = {};
	for (const id of ids) cells[id] = Object.fromEntries(cols.map((c) => [c.name, shownText(c.field, vals.get(id)?.[c.name], c.sign ?? c.unit)]));
	return { cols: cols.map((c) => ({ name: c.name, label: c.label, money: c.field.type === 'money' || c.field.type === 'number' })), cells };
}

type Plan = { errors: Record<string, string>; writes: Array<{ l: LiveField; to: string | null }> };

/**
 * Read the fields out of a form. On a record's page an empty box empties it; in a bulk bar an empty box leaves it,
 * and its Clear tick (`<name>__clear`) empties it. `only`: just this plugin's fields, for a form that shows just them (an
 * unticked tick sends nothing, so the others' ticks would read as unticked). Fields only administrators change are
 * skipped for anyone else.
 * @param kind The kind of record.
 * @param f The posted form.
 * @param role Who posted it.
 * @param bulk It is the bar that changes many records.
 * @param only A plugin's id.
 * @returns What to write, and errors by the field's name in the form. Nothing is written yet.
 */
export async function readFields(kind: RecordKind, f: FormData, role: RoleLike, bulk: boolean, s?: Store, only?: string): Promise<Plan> {
	const plan: Plan = { errors: {}, writes: [] };
	for (const l of await fieldsOn(kind, s, role)) {
		if (only !== undefined && l.plugin !== only) continue;
		if (l.field.admin && !mayAdmin(role, l.plugin)) continue;
		if (bulk && f.get(`${l.name}__clear`) === 'yes') {
			plan.writes.push({ l, to: emptied(l.field) });
			continue;
		}
		if (!f.has(l.name) && !(l.field.type === 'yesno' && !bulk)) continue;
		const raw = l.field.type === 'yesno' && !bulk ? (f.get(l.name) === 'yes' ? 'yes' : '') : String(f.get(l.name) ?? '');
		const r = readValue(l.field, raw, !bulk);
		if ('error' in r) plan.errors[l.name] = r.error.replace(l.field.label, l.label);
		else if ('set' in r) plan.writes.push({ l, to: r.set });
		else if ('clear' in r) plan.writes.push({ l, to: emptied(l.field) });
	}
	return plan;
}

/**
 * Write a plan's values to these records (inside the caller's transaction). Returns how many values changed.
 * @param kind The kind of record.
 * @param ids The records.
 * @param plan What `readFields` answered.
 * @param staffId Who changes them, for the plugins that are told.
 * @returns How many changed.
 */
export async function writeFields(kind: RecordKind, ids: number[], plan: Plan, s?: Store, staffId: number | null = null): Promise<number> {
	if (!plan.writes.length || !ids.length) return 0;
	const made = new Map(
		(await all<{ id: number; created_at: string }>(sql`SELECT id, created_at FROM ${sql.table(TABLE[kind])} WHERE id IN (${sql.join(ids)})`, s)).map((r) => [r.id, r.created_at])
	);
	const now = await valuesOf(kind, ids, s);
	let changed = 0;
	for (const id of ids) {
		const at = made.get(id);
		if (!at) continue;
		for (const { l, to } of plan.writes) {
			const was = now.get(id)?.[l.name];
			if ((was ?? startOf(l.field) ?? null) === to) continue;
			changed++;
			await fieldChanging(l, kind, id, was ?? null, to, staffId, s);
			await run(sql`DELETE FROM record_fields WHERE plugin = ${l.plugin} AND field = ${l.field.key} AND entity = ${kind} AND entity_id = ${id}`, s);
			if (to !== null) await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES (${l.plugin}, ${l.field.key}, ${kind}, ${id}, ${at}, ${to})`, s);
		}
	}
	return changed;
}

/** One record's page saved its fields: check, write, audit (counts only, never a value). */
export async function saveFields(
	kind: RecordKind, id: number, f: FormData, role: RoleLike, staffId: number | null, s?: Store, only?: string
): Promise<{ errors: Record<string, string>; changed: number }> {
	const plan = await readFields(kind, f, role, false, s, only);
	if (Object.keys(plan.errors).length) return { errors: plan.errors, changed: 0 };
	const changed = await writeFields(kind, [id], plan, s, staffId);
	if (changed) await audit('fields_saved', kind, id, { values: changed }, staffId, s);
	return { errors: {}, changed };
}


/**
 * One field of one record, set by a program: named by its key or by what it is called, the value as a person types it.
 * @param kind The kind of record.
 * @param id The record.
 * @param field The field's key (`custom__brand`) or its name (“Brand”), in any case.
 * @param value What it becomes; empty empties it.
 * @param role Whose rights: a field only administrators change is refused to others.
 * @returns Whether it was done, or why not and which of the two is wrong.
 */
export async function setField(
	kind: RecordKind, id: number, field: string, value: string, role: RoleLike, staffId: number | null, s?: Store
): Promise<{ ok: true } | { ok: false; message: string; field: 'field' | 'value' | 'id' }> {
	const all_ = await fieldsOn(kind, s, role), said = field.trim().toLowerCase(), l = all_.find((x) => x.name.toLowerCase() === said) ?? all_.find((x) => x.label.toLowerCase() === said);
	if (!l) return { ok: false, field: 'field', message: `There is no detail called ${field.trim().slice(0, 60) || 'that'} here.` };
	if (l.field.admin && !mayAdmin(role, l.plugin)) return { ok: false, field: 'field', message: `Only an administrator changes ${l.label}.` };
	if (!(await get(sql`SELECT 1 AS x FROM ${sql.table(TABLE[kind])} WHERE id = ${id}`, s))) return { ok: false, field: 'id', message: 'There is no such record.' };
	const typed = l.field.type === 'yesno' ? (/^(yes|true|1)$/i.test(value.trim()) ? 'yes' : /^(no|false|0|)$/i.test(value.trim()) ? '' : null) : value;
	if (typed === null) return { ok: false, field: 'value', message: `${l.label} takes yes or no.` };
	const r = readValue(l.field, typed, true);
	if ('error' in r) return { ok: false, field: 'value', message: r.error.replace(l.field.label, l.label) };
	const changed = await writeFields(kind, [id], { errors: {}, writes: [{ l, to: 'set' in r ? r.set : emptied(l.field) }] }, s, staffId);
	if (changed) await audit('fields_saved', kind, id, { values: changed }, staffId, s);
	return { ok: true };
}

/** The most rows one bulk change takes. */
export const BULK_MAX = 500;
/** The ticked rows of a bulk post that exist: numbers only, each once, at most BULK_MAX. */
export async function tickedIds(kind: RecordKind, f: FormData, s?: Store): Promise<number[]> {
	const want = [...new Set(f.getAll('ids').map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))].slice(0, BULK_MAX);
	if (!want.length) return [];
	return (await all<{ id: number }>(sql`SELECT id FROM ${sql.table(TABLE[kind])} WHERE id IN (${sql.join(want)}) ORDER BY id`, s)).map((r) => r.id);
}

/** The plugin fields a bulk bar offers this person (an administrator's fields only to administrators). */
export async function bulkFields(kind: RecordKind, role: RoleLike, s?: Store) {
	return (await fieldsOn(kind, s, role))
		.filter((l) => !l.field.admin || mayAdmin(role, l.plugin))
		.map((l) => ({ name: l.name, label: l.label, type: l.field.type === 'text' ? ('text' as const) : l.field.type, options: l.field.options, hint: l.field.hint, clearable: true }));
}
