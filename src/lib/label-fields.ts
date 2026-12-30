// What a label's words can pull from the gear, written `{{name}}` in a design: the five every design has, the ones the
// program knows besides, your own fields and what plugins offer. Pure: the server fills them in, the designer shows them.

/** What a text box can pull from the item, written `{{name}}` in its words. */
export const ITEM_FIELDS = { name: 'Item name', code: 'Label code', serial: 'Serial number', kit: 'Kit it lives in', program: 'Program name' } as const;
/** One of the five fields every label has. */
export type ItemField = keyof typeof ITEM_FIELDS;

/** The headings the fields are listed under, in this order; a plugin's come after, under the plugin's own name. */
export const FIELD_GROUPS = ['This piece', 'Its model', 'Its kit', 'Where it lives', 'The program'] as const;
/** A field as the designer offers it. */
export interface LabelField {
	key: string;
	label: string;
	group: string;
}
/** The fields the program fills in by itself. Your own fields and the plugins' are added on the server. */
export const CORE_LABEL_FIELDS: readonly LabelField[] = [
	{ key: 'name', label: ITEM_FIELDS.name, group: 'This piece' },
	{ key: 'code', label: ITEM_FIELDS.code, group: 'This piece' },
	{ key: 'serial', label: ITEM_FIELDS.serial, group: 'This piece' },
	{ key: 'option', label: 'Its option (a size, a color)', group: 'This piece' },
	{ key: 'added', label: 'The day it was added', group: 'This piece' },
	{ key: 'model', label: 'Model, without its option', group: 'Its model' },
	{ key: 'category', label: 'Category', group: 'Its model' },
	{ key: 'kit', label: ITEM_FIELDS.kit, group: 'Its kit' },
	{ key: 'kitcode', label: 'That kit’s label code', group: 'Its kit' },
	{ key: 'pieces', label: 'How many pieces are in the kit', group: 'Its kit' },
	{ key: 'location', label: 'Location', group: 'Where it lives' },
	{ key: 'program', label: ITEM_FIELDS.program, group: 'The program' },
	{ key: 'printed', label: 'The day it is printed', group: 'The program' }
];
const CORE_KEYS = new Set(CORE_LABEL_FIELDS.map((f) => f.key));

/** What the words of a label are filled from: the five, and the rest by their keys. */
export interface FieldValues extends Record<ItemField, string> {
	more?: Record<string, string>;
}

const FIELD = /\{\{\s*([a-zA-Z][\w.-]*)\s*\}\}/g;
/** A field's key as it is kept: the program's own in small letters, a plugin's as the plugin wrote it. */
const keyOf = (written: string): string | null => {
	const low = written.toLowerCase();
	return CORE_KEYS.has(low) ? low : written.includes('.') ? written : null;
};
const isItemField = (k: string): k is ItemField => Object.hasOwn(ITEM_FIELDS, k);

/** The fields a text box uses, each once. What isn't a field is left out. */
export const piecesIn = (text: string): string[] => [...new Set([...text.matchAll(FIELD)].map((m) => keyOf(m[1])).filter((k): k is string => k !== null))];
/** What stands in braces and is no field here: misspelled, or of a plugin that is off. */
export const unknownIn = (text: string, fields: readonly LabelField[]): string[] =>
	[...new Set([...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]).filter((k) => { const key = keyOf(k); return key === null || !(isItemField(key) || fields.some((f) => f.key === key)); }))];
/** The ones of the five that a text box uses. */
export const fieldsIn = (text: string): ItemField[] => piecesIn(text).filter(isItemField);

/** What one field says for this gear. Empty when it has nothing there. */
export const fieldValue = (key: string, item: FieldValues): string => (isItemField(key) ? item[key] : item.more?.[key]) ?? '';

/**
 * A text box's words for one item. Unknown `{{things}}` are dropped. A box whose every field is blank for this item
 * prints nothing, so "Serial # {{serial}}" doesn't leave "Serial #" on an item without one.
 */
export function fillText(text: string, item: FieldValues): string {
	const used = piecesIn(text);
	if (used.length && used.every((k) => !fieldValue(k, item).trim())) return '';
	return text.replace(FIELD, (_, k: string) => { const key = keyOf(k); return key ? fieldValue(key, item) : ''; }).replace(/\s+/g, ' ').trim();
}

/** The words of a text box with each field's name in place of its key: “Serial # ‹Serial number›”. */
export const withNames = (text: string, fields: readonly LabelField[]): string =>
	text.replace(FIELD, (_, k: string) => { const key = keyOf(k); return key ? `‹${fields.find((f) => f.key === key)?.label ?? 'a field that is gone'}›` : ''; });
