// Printing labels and looking after their designs: the work behind the addresses in label-routes.ts, by the same rules
// as the Labels page and the designer.
import { Bad, fault, fields, intField, isId, notFound, ok, oneOf, textField } from '../api-kit.ts';
import { isDesignKind } from '../label-kinds.ts';
import { cleanChoice, CODE_SIZES, isLook, LOOKS, PLACES, startOf, switchesOf, type LookChoice, type LookId, type Switch } from '../label-looks.ts';
import type { LabelDesignInput, LabelDesignRow } from '../plugin-api.ts';
import type { Answer, Call, Handler } from './handlers.ts';
import type { LABEL_ROUTES } from './label-routes.ts';

const flag = (v: Record<string, unknown>, k: string): boolean | undefined => {
	if (v[k] !== undefined && typeof v[k] !== 'boolean') throw new Bad(`\`${k}\` must be true or false.`, k);
	return v[k] as boolean | undefined;
};
const among = (v: Record<string, unknown>, k: string, of: object): string | undefined => {
	if (v[k] !== undefined && !(typeof v[k] === 'string' && Object.hasOwn(of, v[k]))) throw new Bad(`\`${k}\` must be one of ${Object.keys(of).join(', ')}.`, k);
	return v[k] as string | undefined;
};

/** The look a body asks for, or undefined when it names none. */
function lookOf(v: Record<string, unknown>): LookChoice | undefined {
	const look = among(v, 'look', LOOKS), words = among(v, 'words', PLACES), size = among(v, 'code_size', CODE_SIZES);
	if (!isLook(look)) {
		for (const k of ['shows', 'words', 'code_size']) if (v[k] !== undefined) throw new Bad(`\`${k}\` goes with a \`look\`: name one too.`, k);
		return undefined;
	}
	if (v.template !== undefined) throw new Bad('Send `look` or `template`, not both.', 'template');
	const start = startOf(look), can = switchesOf(look);
	if (v.shows !== undefined) {
		if (!Array.isArray(v.shows) || !v.shows.every((x) => can.includes(x as Switch))) throw new Bad(`\`shows\` must be a list out of ${can.join(', ')} for this look.`, 'shows');
		for (const k of can) start.on[k] = v.shows.includes(k);
	}
	return cleanChoice({ ...start, ...(words ? { words } : {}), ...(size ? { size } : {}) })!;
}
const CHANGES = ['name', 'kind', 'is_default', 'look', 'shows', 'words', 'code_size', 'template'] as const;
function inputOf(v: Record<string, unknown>): LabelDesignInput {
	if (v.kind !== undefined && !isDesignKind(v.kind)) throw new Bad('`kind` must be any, item, kit, counted or blank.', 'kind');
	if (v.template !== undefined && (!v.template || typeof v.template !== 'object' || Array.isArray(v.template))) throw new Bad('`template` must be an object with `elements`.', 'template');
	return { name: textField(v, 'name', 200), kind: v.kind as string | undefined, isDefault: flag(v, 'is_default'), look: lookOf(v), template: v.template };
}
const out = (d: LabelDesignRow) => ({ id: d.id, name: d.name, format: d.format, kind: d.kind, is_default: d.isDefault, updated_at: d.updatedAt, look: d.look, template: d.template, warnings: d.warnings });

async function saved(c: Call, id: number | null, input: LabelDesignInput & { format?: string }, status: number): Promise<Answer> {
	const r = await c.ctx.core.saveLabelDesign!(id, input);
	if (!r.ok) return r.field === 'id' ? notFound('label design') : fault(r.field === 'name' && /already|the most/.test(r.message) ? 409 : 422, r.field === 'name' && /already|the most/.test(r.message) ? 'refused' : 'invalid', r.message, r.field === 'isDefault' ? 'is_default' : r.field);
	const d = (await c.ctx.core.labelDesigns!()).find((x) => x.id === r.id);
	return d ? ok(out(d), status) : notFound('label design');
}

async function pdf(c: Call, what: { items?: number[]; kits?: number[] }, format: string | undefined, opts: { design?: string; template?: unknown; fit?: boolean; peek?: boolean; skip?: number }): Promise<Answer> {
	const r = await c.ctx.core.labelsPdf(what, format, opts);
	if (!r.ok) return fault(422, 'invalid', r.message);
	return ok({ count: r.count, lost: r.lost ?? [], filename: 'labels.pdf', base64: Buffer.from(r.pdf).toString('base64') });
}
async function oneLabel(c: Call, kind: 'item' | 'kit'): Promise<Answer> {
	const fit = oneOf(c.query, 'fit', ['true', 'false']);
	if (!(await c.ctx.db.get(`SELECT 1 AS x FROM ${kind}s WHERE id = ?`, c.id!))) return notFound(kind);
	return pdf(c, kind === 'item' ? { items: [c.id!] } : { kits: [c.id!] }, c.query.get('format') ?? undefined, { design: c.query.get('design') ?? undefined, fit: fit === 'true', peek: true });
}

/**
 * What each of them does.
 * @throws {Bad} A field that is missing or can't be, with its name.
 */
export const LABEL_HANDLERS: Record<(typeof LABEL_ROUTES)[number]['op'], Handler> = {
	async getLabelChoices({ ctx }) {
		const { formats, fields: f } = await ctx.core.labelChoices!();
		return ok({
			formats: formats.map((x) => ({ id: x.id, name: x.label, width_in: x.w, height_in: x.h, per_page: x.perPage, sheet: x.sheet, dpi: x.dpi })),
			looks: (Object.keys(LOOKS) as LookId[]).map((l) => ({ id: `look:${l}`, name: LOOKS[l].name, about: LOOKS[l].about, shows: switchesOf(l).filter((k) => startOf(l).on[k]), can_show: switchesOf(l) })),
			fields: f.map(({ key, label, group }) => ({ key, label, group }))
		});
	},
	async printLabels(c) {
		const v = fields(c.body, ['item_ids', 'kit_ids', 'waiting', 'format', 'design', 'template', 'fit', 'skip', 'try']);
		const ids = (k: 'item_ids' | 'kit_ids') => {
			const list = v[k] ?? [];
			if (!Array.isArray(list) || list.length > 1000 || !list.every(isId)) throw new Bad(`\`${k}\` must be a list of at most 1,000 ids.`, k);
			return list as number[];
		};
		let items = ids('item_ids'), kits = ids('kit_ids');
		const waiting = flag(v, 'waiting');
		if (waiting ? items.length + kits.length : !items.length && !kits.length) throw new Bad('Send `item_ids` or `kit_ids`, or `waiting` alone.', 'item_ids');
		if (waiting) {
			const list = await c.ctx.core.labelQueue!();
			if (!list.length) return fault(409, 'refused', 'No labels are waiting to be printed.');
			[items, kits] = [list.filter((l) => l.kind === 'item').map((l) => l.id), list.filter((l) => l.kind === 'kit').map((l) => l.id)];
		}
		if (v.template !== undefined && v.design !== undefined) throw new Bad('Send `design` or `template`, not both.', 'template');
		return pdf(c, { items, kits }, textField(v, 'format', 90), { design: textField(v, 'design', 40), template: inputOf({ template: v.template }).template, fit: flag(v, 'fit'), peek: flag(v, 'try'), skip: intField(v, 'skip', 0, 299, 0) });
	},
	getItemLabel: (c) => oneLabel(c, 'item'),
	getKitLabel: (c) => oneLabel(c, 'kit'),
	async listLabelDesigns({ ctx }) {
		return ok({ designs: (await ctx.core.labelDesigns!()).map(out) });
	},
	async addLabelDesign(c) {
		const v = fields(c.body, ['format', ...CHANGES]), input = inputOf(v);
		if (!input.name) throw new Bad('`name` is needed.', 'name');
		if (!input.look && !input.template) throw new Bad('Send a `look` or a `template`.', 'look');
		return saved(c, null, { ...input, format: textField(v, 'format', 90) ?? 'sheet30' }, 201);
	},
	async changeLabelDesign(c) {
		const v = fields(c.body, CHANGES);
		if (!Object.keys(v).length) throw new Bad('Send at least one thing to change.', 'name');
		return saved(c, c.id, inputOf(v), 200);
	},
	async deleteLabelDesign({ ctx, id }) {
		const r = await ctx.core.removeLabelDesign!(id!);
		return r ? ok({ deleted: true, id, instead: r.instead }) : notFound('label design');
	}
};
