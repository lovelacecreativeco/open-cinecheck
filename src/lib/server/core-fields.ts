// The fields every install keeps (opencinecheck.com/docs/developers/core-and-plugins, steps 5 and 6): who makes it, what gear is worth and how it
// was bought. They are
// record fields like a plugin's, under the name `core`, so the record's page, its list's Change several at once and
// its spreadsheet carry them with no code of their own. Fixed: an administrator can't rename or remove them.
// The value moved here from Pricing (migration 030); Pricing's loss charges and Insurance read it from here.
import type { RecordField, RecordKind } from '../plugin-api.ts';

/** The plugin name core fields are kept under (plugin-uploads.ts refuses it as a plugin id). */
export const CORE = 'core';
/** What the record's page calls the group. */
export const CORE_NAME = 'Basics';

/** The fields themselves. `admin` ones can only be changed by an administrator. */
export const CORE_FIELDS: RecordField[] = [
	{ key: 'brand', on: ['model'], label: 'Brand', type: 'text', column: true, hint: 'Who makes it.' },
	{
		key: 'value', on: ['model', 'kit_model'], label: 'Value', type: 'money', column: true,
		hint: 'What replacing one costs. A loss charge starts at this, and insurance compares with it.', admin: true
	},
	{ key: 'value', on: ['item'], label: 'Value', type: 'money', hint: 'Only when this one is worth something other than its model’s value.', admin: true },
	{ key: 'purchased', on: ['item'], label: 'Purchase date', type: 'date' },
	{ key: 'purchase_price', on: ['item'], label: 'Purchase price', type: 'money' },
	{ key: 'purchase_ref', on: ['item'], label: 'Purchase reference', type: 'text', hint: 'An order or invoice number.' }
];

/** Other headings a file may use for a core field's column (an older export's Pricing column among them). */
export const CORE_ALIASES: Record<string, string[]> = {
	brand: ['make', 'maker', 'manufacturer', 'mfr', 'mfg'],
	value: ['replacement_value', 'value if lost', 'replacement value', 'replacement cost', 'value (replacement)'],
	purchased: ['purchase date', 'date purchased', 'bought', 'purchased on', 'acquired'],
	purchase_price: ['price paid', 'cost', 'purchase cost', 'paid'],
	purchase_ref: ['po', 'po number', 'purchase order', 'invoice', 'invoice number', 'order number']
};

/** The fields one kind of record has. */
export const coreFieldsOn = (kind: RecordKind) => CORE_FIELDS.filter((f) => f.on.includes(kind));
