// Label designs with names: made in the designer (Labels → Design labels), kept for one size of label and one kind of
// gear, and checked again with `cleanTemplate` on every read. At most one for each size and kind prints by itself (the
// default); the database holds that. A label with no design prints the built-in layout.
import { sql } from 'kysely';
import { DESIGN_KINDS, DESIGN_NAME_MAX, isDesignKind, type DesignKind } from '../label-kinds.ts';
import type { LabelStock } from '../label-grid.ts';
import { buildLook, type LookChoice } from '../label-looks.ts';
import { canScan, cleanTemplate, templateWarnings, type Template } from '../label-template.ts';
import { all, audit, dbErrorKind, get, immediate, nowIso, run, type Store } from './db.ts';
import { formatChoices } from './label-formats.ts';
import { gridOf, sizeOf } from './label-grids.ts';

/** The most designs one size of label can have. */
export const MAX_DESIGNS = 50;
/** A design as it is kept. `template` is null when it can't be used: damaged, or without a code to scan. */
export interface LabelDesign {
	id: number; name: string; format: string; kind: DesignKind; isDefault: boolean; updatedAt: string; template: Template | null
}
type Row = { id: number; name: string; format: string; kind: string; template: string; is_default: number; updated_at: string };
const COLS = sql.raw('id, name, format, kind, template, is_default, updated_at');

function read(r: Row, g: LabelStock | null): LabelDesign {
	let template: Template | null = null;
	try {
		const t = g ? cleanTemplate(JSON.parse(r.template), sizeOf(g)) : null;
		template = t && canScan(t) ? t : null;
	} catch {
		/* damaged: the built-in layout prints */
	}
	return { id: Number(r.id), name: r.name, format: r.format, kind: r.kind as DesignKind, isDefault: Number(r.is_default) === 1, updatedAt: r.updated_at, template };
}

/** The designs for one size of label, the ones that print by themselves first. */
export async function designsFor(format: string, g: LabelStock, s?: Store): Promise<LabelDesign[]> {
	return (await all<Row>(sql`SELECT ${COLS} FROM label_designs WHERE format = ${format} ORDER BY is_default DESC, lower(name), id`, s)).map((r) => read(r, g));
}
/** Every design's name and what it is for, without what is drawn on it. */
export async function designNames(s?: Store): Promise<Array<Omit<LabelDesign, 'template'>>> {
	return (await all<Row>(sql`SELECT ${COLS} FROM label_designs ORDER BY format, is_default DESC, lower(name), id`, s)).map((r) => { const { template: _t, ...d } = read(r, null); return d; });
}
/** Which size of label a design is for, or null when there is no such design. */
export const formatOfDesign = async (id: number, s?: Store): Promise<string | null> => (await get<{ format: string }>(sql`SELECT format FROM label_designs WHERE id = ${id}`, s))?.format ?? null;
/** One design. */
export async function designById(id: number, g: LabelStock, s?: Store): Promise<LabelDesign | null> {
	const r = await get<Row>(sql`SELECT ${COLS} FROM label_designs WHERE id = ${id}`, s);
	return r ? read(r, g) : null;
}

/** What is asked for when a design is made or changed. What is left out stays as it was. */
export interface DesignInput { name?: string; kind?: string; template?: unknown; isDefault?: boolean }
/** The design as it is now, or which part of the ask was wrong and why. */
export type Saved = { ok: true; id: number } | { ok: false; field: 'id' | 'name' | 'kind' | 'template' | 'is_default'; message: string };
const no = (field: Exclude<Saved, { ok: true }>['field'], message: string): Saved => ({ ok: false, field, message });

/** One default for each size and kind: the one before gives way. */
async function onlyDefault(id: number, format: string, kind: string, s?: Store) {
	await run(sql`UPDATE label_designs SET is_default = 0 WHERE format = ${format} AND kind = ${kind} AND is_default = 1 AND id <> ${id}`, s);
	await run(sql`UPDATE label_designs SET is_default = 1 WHERE id = ${id}`, s);
}

/** Checks what was sent, and gives it as it will be kept. */
function checked(input: DesignInput, g: LabelStock): { name?: string; kind?: DesignKind; template?: Template } | Extract<Saved, { ok: false }> {
	const out: { name?: string; kind?: DesignKind; template?: Template } = {};
	if (input.name !== undefined) {
		out.name = input.name.replace(/\s+/g, ' ').trim();
		if (!out.name) return { ok: false, field: 'name', message: 'Give the design a name.' };
		if (out.name.length > DESIGN_NAME_MAX) return { ok: false, field: 'name', message: `A design’s name can be at most ${DESIGN_NAME_MAX} letters.` };
	}
	if (input.kind !== undefined) {
		if (!isDesignKind(input.kind)) return { ok: false, field: 'kind', message: `Choose what it is for: ${Object.keys(DESIGN_KINDS).join(', ')}.` };
		out.kind = input.kind;
	}
	if (input.template !== undefined) {
		out.template = cleanTemplate(input.template, sizeOf(g));
		if (!canScan(out.template)) return { ok: false, field: 'template', message: 'A label needs its QR code, or stripes: without one nobody can scan it. Add one, then save.' };
	}
	return out;
}
/** Two people at once: the database lets one through, and the other is told. */
async function told(work: () => Promise<Saved>, s?: Store): Promise<Saved> {
	for (let again = 0; ; again++) {
		try {
			return await immediate(work, s);
		} catch (e) {
			if (dbErrorKind(e) !== 'unique') throw e;
			// Somebody else made another design the default in the same moment: the last one asked for wins.
			if (again >= 2) return no('name', 'Another design for these labels has that name. Choose another.');
		}
	}
}
const taken = async (format: string, name: string, but: number, s?: Store) => !!(await get(sql`SELECT 1 AS x FROM label_designs WHERE format = ${format} AND lower(name) = ${name.toLowerCase()} AND id <> ${but}`, s));

/**
 * Makes a design.
 * @param format The size of label it is for.
 * @param g That size as a grid.
 * @param input Its name, kind and drawing; `isDefault` makes it print by itself.
 * @param staffId Who made it, for the activity log.
 * @returns Its id, or what was wrong.
 */
export async function makeDesign(format: string, g: LabelStock, input: DesignInput & { name: string; template: unknown }, staffId: number | null, s?: Store): Promise<Saved> {
	const c = checked({ ...input, kind: input.kind ?? 'any' }, g);
	if ('ok' in c) return c;
	return told(async () => {
		if (await taken(format, c.name!, 0, s)) return no('name', `There is a design called ${c.name} for these labels already. Choose another name.`);
		if (Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM label_designs WHERE format = ${format}`, s))?.n) >= MAX_DESIGNS) return no('name', `These labels have ${MAX_DESIGNS} designs, the most there can be. Delete one first.`);
		const now = nowIso();
		const id = (await run(sql`INSERT INTO label_designs (name, format, kind, template, is_default, made_at, updated_at) VALUES (${c.name}, ${format}, ${c.kind}, ${JSON.stringify(c.template)}, 0, ${now}, ${now})`, s)).lastInsertRowid;
		if (input.isDefault) await onlyDefault(id, format, c.kind!, s);
		await audit('label_design_saved', 'label_design', id, { name: c.name!, format, kind: c.kind!, is_default: !!input.isDefault }, staffId, s);
		return { ok: true, id };
	}, s);
}

/**
 * Changes a design: its name, what it is for, its drawing, or whether it prints by itself.
 * @param id The design.
 * @param g The grid of the size it is for.
 * @param input What to change. What is left out stays.
 * @param staffId Who did it, for the activity log.
 * @returns Its id, or what was wrong.
 */
export async function changeDesign(id: number, g: LabelStock, input: DesignInput, staffId: number | null, s?: Store): Promise<Saved> {
	const c = checked(input, g);
	if ('ok' in c) return c;
	return told(async () => {
		const was = await get<Row>(sql`SELECT ${COLS} FROM label_designs WHERE id = ${id}`, s);
		if (!was) return no('id', 'That design was deleted.');
		const name = c.name ?? was.name, kind = c.kind ?? (was.kind as DesignKind), def = input.isDefault ?? Number(was.is_default) === 1;
		if (await taken(was.format, name, id, s)) return no('name', `There is a design called ${name} for these labels already. Choose another name.`);
		await run(sql`UPDATE label_designs SET name = ${name}, kind = ${kind}, template = ${c.template ? JSON.stringify(c.template) : was.template}, is_default = 0, updated_at = ${nowIso()} WHERE id = ${id}`, s);
		if (def) await onlyDefault(id, was.format, kind, s);
		await audit('label_design_saved', 'label_design', id, { name, format: was.format, kind, is_default: def }, staffId, s);
		return { ok: true, id };
	}, s);
}

/**
 * Deletes a design.
 * @returns Its name and what prints now where it printed by itself; null when it was gone already.
 */
export async function removeDesign(id: number, staffId: number | null, s?: Store): Promise<{ name: string; kind: DesignKind; format: string; instead: string | null } | null> {
	return immediate(async () => {
		const was = await get<Row>(sql`SELECT ${COLS} FROM label_designs WHERE id = ${id}`, s);
		if (!was) return null;
		await run(sql`DELETE FROM label_designs WHERE id = ${id}`, s);
		await audit('label_design_removed', 'label_design', id, { name: was.name, format: was.format, kind: was.kind }, staffId, s);
		const any = Number(was.is_default) === 1 && was.kind !== 'any' ? await get<{ name: string }>(sql`SELECT name FROM label_designs WHERE format = ${was.format} AND kind = 'any' AND is_default = 1`, s) : undefined;
		return { name: was.name, kind: was.kind as DesignKind, format: was.format, instead: Number(was.is_default) === 1 ? any?.name ?? 'the built-in layout' : null };
	}, s);
}

/** Every design with its drawing and what may go wrong with it, for the API and plugins. One for a stock that isn't offered now has no drawing. */
export async function designRows(s?: Store): Promise<Array<LabelDesign & { look: string | null; warnings: string[] }>> {
	const grids = new Map((await formatChoices(s)).formats.map((f) => [f.id, gridOf(f.id, f.stock)]));
	return (await all<Row>(sql`SELECT ${COLS} FROM label_designs ORDER BY format, is_default DESC, lower(name), id`, s)).map((r) => {
		const g = grids.get(r.format) ?? null, d = read(r, g);
		return { ...d, look: d.template?.from?.look ?? null, warnings: d.template && g ? templateWarnings(d.template, sizeOf(g)) : [] };
	});
}

/**
 * Makes or changes a design from outside the designer: a look with its switches, or a drawing.
 * @param id The design to change; null makes one for `format`.
 * @param input What to make or change.
 * @param staffId Who did it, for the activity log.
 * @returns Its id, or what was wrong.
 */
export async function saveDesign(id: number | null, input: Omit<DesignInput, 'template'> & { format?: string; look?: LookChoice; template?: unknown }, staffId: number | null, s?: Store): Promise<Saved | { ok: false; field: 'format'; message: string }> {
	const { format, look, ...rest } = input, of = id === null ? format ?? 'sheet30' : await formatOfDesign(id, s);
	if (of === null) return no('id', 'That design was deleted.');
	const f = (await formatChoices(s)).formats.find((x) => x.id === of), g = f && gridOf(f.id, f.stock);
	if (!g) return { ok: false, field: 'format', message: 'That label stock isn’t offered any more. Choose another under Labels.' };
	const drawn = look ? buildLook(sizeOf(g), look).template : rest.template;
	return id === null ? makeDesign(of, g, { ...rest, name: rest.name ?? '', template: drawn }, staffId, s) : changeDesign(id, g, { ...rest, template: drawn }, staffId, s);
}
