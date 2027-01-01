// The addresses that print labels and look after their designs (opencinecheck.com/docs/developers/api). Part of `ROUTES`; the work behind them is
// in label-handlers.ts. Pure.
import { listOf, nullable, S, shape } from '../api-kit.ts';
import { CODE_SIZES, LOOKS, PLACES, SWITCHES } from '../label-looks.ts';
import { DESIGN_KINDS, DESIGN_NAME_MAX } from '../label-kinds.ts';
import type { Route } from './routes.ts';

const FORMAT = 'The label stock, from `/label-formats`. `sheet30` when left out.';
const DESIGN = '`usual` (what prints by itself), a design’s number, or a ready-made look like `look:classic`.';
const ONE_LABEL = [
	{ name: 'format', type: 'string', description: FORMAT }, { name: 'design', type: 'string', description: `${DESIGN} \`usual\` when left out.` },
	{ name: 'fit', type: 'string', values: ['true', 'false'], description: 'Smaller letters where something would be cut.' }
] as const;
/** The rows. */
export const LABEL_ROUTES = [
	{
		op: 'getLabelChoices', method: 'GET', path: '/label-formats', scope: 'catalog:read', permission: 'labels', summary: 'What labels can be printed on, and how',
		description: 'The label stocks, the ready-made looks with their switches, and every field a design’s words can hold, your own fields and the plugins’ among them.',
		ok: { status: 200, schema: 'LabelChoices' }
	},
	{
		op: 'printLabels', method: 'POST', path: '/labels', scope: 'catalog:write', permission: 'labels', writes: true, summary: 'Print labels as a PDF',
		description: 'For items and kits, or everything on the print list. `lost` names each label that loses something and what: look at it before you print. With `try` nothing comes off the print list and nothing is logged.',
		body: 'PrintLabels', ok: { status: 200, schema: 'LabelsPdf' }
	},
	{
		op: 'getItemLabel', method: 'GET', path: '/items/{id}/label', scope: 'catalog:read', permission: 'labels', summary: 'An item’s label as a PDF',
		description: 'Only to look at or to send on: it stays on the print list.', idOf: 'The item.', query: ONE_LABEL, ok: { status: 200, schema: 'LabelsPdf' }
	},
	{
		op: 'getKitLabel', method: 'GET', path: '/kits/{id}/label', scope: 'catalog:read', permission: 'labels', summary: 'A kit’s label as a PDF',
		description: 'Only to look at or to send on: it stays on the print list. The look `look:case` lists what is in the kit.', idOf: 'The kit.', query: ONE_LABEL, ok: { status: 200, schema: 'LabelsPdf' }
	},
	{
		op: 'listLabelDesigns', method: 'GET', path: '/label-designs', scope: 'catalog:read', permission: 'labels', summary: 'List label designs',
		description: 'The ones made here, for every size of label. `is_default`: it prints by itself for its kind of gear.', ok: { status: 200, schema: 'LabelDesigns' }
	},
	{
		op: 'addLabelDesign', method: 'POST', path: '/label-designs', scope: 'catalog:write', permission: 'settings', writes: true, summary: 'Make a label design',
		description: 'From a ready-made `look` and its switches, or drawn piece by piece in `template`. It needs a QR code or stripes. As the default it takes the place of the one before it.',
		body: 'NewLabelDesign', ok: { status: 201, schema: 'LabelDesign' }
	},
	{
		op: 'changeLabelDesign', method: 'PATCH', path: '/label-designs/{id}', scope: 'catalog:write', permission: 'settings', writes: true, undoes: true, summary: 'Change a label design',
		description: 'Only what you send changes. Its size of label stays.', idOf: 'The design.', body: 'LabelDesignChanges', ok: { status: 200, schema: 'LabelDesign' }
	},
	{
		op: 'deleteLabelDesign', method: 'DELETE', path: '/label-designs/{id}', scope: 'catalog:write', permission: 'settings', writes: true, undoes: true, summary: 'Delete a label design',
		description: 'Labels already on gear keep scanning. `instead` says what prints now where it printed by itself.', idOf: 'The design.', ok: { status: 200, schema: 'LabelDesignGone' }
	}
] as const satisfies readonly Route[];

const LOOK = { type: 'string', enum: Object.keys(LOOKS), description: 'A ready-made look. Laid out for the size of label.' };
const SHOWS = { type: 'array', items: { type: 'string', enum: Object.keys(SWITCHES) }, description: 'What the look shows. Its own choice when left out.' };
const WORDS = { type: 'string', enum: Object.keys(PLACES), description: 'Where a look’s words go.' }, CODE = { type: 'string', enum: Object.keys(CODE_SIZES), description: 'How big a look’s code to scan is.' };
const TEMPLATE = {
	type: 'object', description: 'What is drawn, back to front: `elements`, each with its `type` (qr, stripes, text, box, image, items) and its place in inches. Text holds fields like `{{name}}`. What doesn’t fit the label is moved onto it.',
	properties: { elements: { type: 'array', maxItems: 40, items: { type: 'object' } }, from: { type: 'object', description: 'The ready-made look it came from, with its switches. Left out for one drawn from nothing.' } }
};
const KIND = { type: 'string', enum: Object.keys(DESIGN_KINDS), description: 'The labels it is for. any: every label.' };
const NAME = { type: 'string', maxLength: DESIGN_NAME_MAX }, DEFAULT = { type: 'boolean', description: 'Whether it prints by itself for that kind.' };
const IDS = { type: 'array', maxItems: 1000, items: { type: 'integer' } };
/** Their shapes. */
export const LABEL_SCHEMAS = {
	LabelChoices: {
		type: 'object', properties: {
			formats: listOf({ type: 'object', properties: { id: S.str, name: S.str, width_in: { type: 'number' }, height_in: { type: 'number' }, per_page: S.int, sheet: { type: 'boolean' }, dpi: nullable({ type: 'integer', description: 'Its printer’s dots per inch, when known.' }) } }),
			looks: listOf({ type: 'object', properties: { id: S.str, name: S.str, about: S.str, shows: listOf(S.str), can_show: listOf(S.str) } }),
			fields: listOf({ type: 'object', properties: { key: { type: 'string', description: 'In a design’s words, between double braces.' }, label: S.str, group: S.str } })
		}
	},
	PrintLabels: {
		type: 'object', properties: {
			item_ids: IDS, kit_ids: IDS, waiting: { type: 'boolean', description: 'Everything on the print list, in place of ids.' }, format: { type: 'string', description: FORMAT },
			design: { type: 'string', description: `${DESIGN} \`usual\` when left out.` }, template: { ...TEMPLATE, description: 'A drawing to use this once, in place of `design`. As in `/label-designs`.' },
			fit: { type: 'boolean', description: 'Smaller letters where something would be cut.' }, skip: { type: 'integer', minimum: 0, maximum: 299, description: 'Labels already used on the first sheet or row.' }, try: { type: 'boolean', description: 'Only to see: what is lost, and the PDF.' }
		}
	},
	LabelsPdf: {
		type: 'object', properties: {
			count: S.int, lost: listOf({ type: 'object', properties: { code: S.str, words: { type: 'string', description: 'What the label loses, like “its serial number”.' } } }),
			filename: S.str, base64: { type: 'string', description: 'The PDF.' }
		}
	},
	LabelDesign: {
		type: 'object', properties: {
			id: S.id, name: S.str, format: S.str, kind: KIND, is_default: { type: 'boolean' }, updated_at: S.time,
			look: nullable({ type: 'string', description: 'The ready-made look it came from.' }), template: nullable({ ...TEMPLATE, description: 'What is drawn. Null when it can’t be read any more: the built-in layout prints.' }),
			warnings: listOf({ type: 'string', description: 'What may not scan or print well.' })
		}
	},
	LabelDesigns: { type: 'object', properties: { designs: listOf(shape('LabelDesign')) } },
	NewLabelDesign: {
		type: 'object', required: ['name'], properties: { name: NAME, format: { type: 'string', description: FORMAT }, kind: KIND, is_default: DEFAULT, look: LOOK, shows: SHOWS, words: WORDS, code_size: CODE, template: TEMPLATE }
	},
	LabelDesignChanges: { type: 'object', properties: { name: NAME, kind: KIND, is_default: DEFAULT, look: LOOK, shows: SHOWS, words: WORDS, code_size: CODE, template: TEMPLATE } },
	LabelDesignGone: { type: 'object', properties: { deleted: { type: 'boolean', enum: [true] }, id: S.id, instead: nullable({ type: 'string', description: 'What prints in its place. Null when it printed nothing by itself.' }) } }
};
