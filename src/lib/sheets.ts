// Spreadsheets for every table, the pure half (opencinecheck.com/docs/reference/spreadsheet-columns is written from SHEETS by the unit test).
// A sheet is a list of columns with their rules; the same list makes the template, the export's header, the spec
// shown in the app and the reader. Nothing here touches the database.
import { parseCsvFull } from './csv.ts';
import { isEmailAddress } from './email-address.ts';
import { MAX_SHEET_BYTES, MAX_SHEET_ROWS, sheetLimits } from './sheet-limits.ts';
import { tagBytes } from './tag-number.ts';

/**
 * The seven sheets, in the order they have to be brought in: a model before its items, people before their bookings.
 */
export const SHEET_KEYS = ['categories', 'models', 'kit_models', 'kits', 'items', 'borrowers', 'bookings'] as const;
/** One of the seven sheets. */
export type SheetKey = (typeof SHEET_KEYS)[number];
/** Is this one of the sheets? It comes from an address or a form. */
export const isSheetKey = (x: unknown): x is SheetKey => SHEET_KEYS.includes(x as SheetKey);

/** The ones with people's details in them: only administrators export these. */
export const PEOPLE_SHEETS: readonly SheetKey[] = ['borrowers', 'bookings'];

/** What a cell of the column has to hold. */
export type ColumnKind = 'text' | 'long' | 'status' | 'when' | 'email' | 'qty' | 'id';
/** One column of a sheet: what it is called, what it takes, and what it says about itself on the page. */
export interface Column {
	key: string;
	label: string;
	kind: ColumnKind;
	/** Needed on a row that adds something. */
	required?: boolean;
	/** The format in a few words (shown in the spec). */
	format: string;
	/** What it means, one sentence. */
	about: string;
	/** Other headings read as this column (a heading is read case and space blind). */
	aliases?: string[];
	max?: number;
	/** For kind status: the values allowed. */
	values?: readonly string[];
	/** A dash (-) in this column empties it. */
	clearable?: boolean;
	/** Read on the way in only: an export leaves it out (each item is its own row there). */
	importOnly?: boolean;
	/** Gives its names up to a field of the same name: a column added to a sheet later never takes over somebody's own field. */
	yields?: boolean;
}
/** One sheet: its columns, and the words the page uses for it. */
export interface Sheet {
	key: SheetKey;
	title: string;
	/** "item", "items" */
	one: string;
	many: string;
	about: string;
	/** How a row finds the record it is about. */
	match: string;
	/** What a sheet never does here. */
	never?: string;
	columns: Column[];
	/** Made-up example rows for the template. `{next}` and `{past}` are filled with real dates when it is made. */
	examples: Array<Record<string, string>>;
}

/** The states an item can have in a sheet. */
export const ITEM_STATUSES = ['in_service', 'maintenance', 'retired', 'lost'] as const;
/** What other systems call a gear status, where only one of ours can be meant. "Checked out" isn't here: a file can't
 *  hand gear out, so the check asks. */
export const STATUS_WORDS: Record<string, string> = Object.fromEntries(
	Object.entries({
		in_service: ['available', 'in stock', 'active', 'ready', 'checked in', 'operational', 'working'],
		maintenance: ['in repair', 'repair', 'under repair', 'being repaired', 'out for repair', 'needs repair', 'in maintenance', 'under maintenance', 'out of service'],
		retired: ['sold', 'disposed', 'disposed of', 'decommissioned', 'archived', 'written off'],
		lost: ['missing', 'stolen']
	}).flatMap(([to, words]) => words.map((w) => [w, to]))
);
/** Every state a booking can have in an export. */
export const BOOKING_STATUSES = ['draft', 'reserved', 'out', 'returned', 'cancelled'] as const;
/** One limit for a note or description, on a sheet and on its page's box. */
export const NOTE_MAX = 2000;
/** The most of one thing on a line. */
export const MAX_LINE_QTY = 9999;
/** How a model is kept, as a sheet writes it (opencinecheck.com/docs/catalog/counted-stock): each piece labeled, or counted. */
export const KEPT = ['items', 'counted'] as const;
/** What a yes/no column takes. */
export const YES_NO = ['yes', 'no'] as const;
/** The most a counted model (or one of its options) holds, as on its page. */
export const MAX_COUNTED = 100000;
/** A count cell: a whole number from 0, or null when it isn't one. */
export const countOf = (v: string | undefined): number | null => (v && /^\d+$/.test(v) && +v <= MAX_COUNTED ? +v : null);
/**
 * A model's options as one cell: "Mount: PL, EF", or for counted stock "Mount: PL = 10, EF = 5" (on hand each).
 * The part before the colon is what the options are of; with no colon it is "Option". Null when it can't be read.
 * @param v The cell.
 * @returns `count` is null where none was given.
 */
export function readOptions(v: string): { label: string; options: Array<{ name: string; count: number | null }> } | null {
	const at = v.indexOf(':');
	const label = at >= 0 ? v.slice(0, at).trim() : '';
	const rest = at >= 0 ? v.slice(at + 1) : v;
	const options: Array<{ name: string; count: number | null }> = [];
	for (const part of rest.split(/[,;]/)) {
		const t = part.trim();
		if (!t) continue;
		const m = /^(.*?)\s*=\s*(\d+)$/.exec(t);
		const name = (m ? m[1] : t).trim();
		if (!name || name.length > 40) return null;
		if (options.some((o) => o.name.toLowerCase() === name.toLowerCase())) return null;
		options.push({ name, count: m ? Number(m[2]) : null });
	}
	if (label.length > 40 || options.length > 20) return null;
	return { label, options };
}
/**
 * A model's options as one cell: "Length: 10 ft = 4, 25 ft = 2". It reads back the same.
 * @param label What the options are ("Length"), or empty.
 */
export function optionsCell(label: string, options: Array<{ name: string; count?: number | null }>): string {
	if (!options.length) return '';
	const list = options.map((o) => (o.count === undefined || o.count === null ? o.name : `${o.name} = ${o.count}`)).join(', ');
	return label.trim() ? `${label.trim()}: ${list}` : list;
}
/** What a sheet writes to empty a cell. */
export const DASH = '-';
/** A cell that asked to be emptied, once read (never a value anyone types: a stored lone dash exports as '-). */
export const CLEAR = '\u0000clear';

const status = (values: readonly string[]) => ({ kind: 'status' as const, values, format: values.map((v) => v.replace(/_/g, ' ')).join(', ').replace(/, ([^,]*)$/, ' or $1') });

/** Links to pictures, on the three sheets that name a model or a kit model. */
const pictureLink = (about: string): Column => ({
	key: 'picture_link', label: 'Picture link', kind: 'text', format: 'A web address that starts with https://, of the picture itself. Several with a space or comma between',
	about: `${about} Only from sites an administrator allowed (Settings → Pictures from links); a link to another one waits until it is.`,
	aliases: [
		'picture url', 'picture links', 'picture urls', 'image url', 'image urls', 'image link', 'image links', 'image src', 'photo url', 'photo urls', 'photo link', 'photo links',
		'thumbnail url', 'picture', 'pictures', 'image', 'images', 'photo', 'photos'
	],
	yields: true
});

/** The sheets themselves. opencinecheck.com/docs/reference/spreadsheet-columns, the samples, the export and the import are all made from this list. */
export const SHEETS: Sheet[] = [
	{
		key: 'categories',
		title: 'Categories',
		one: 'category',
		many: 'categories',
		about: 'The groups models are sorted into (Cameras, Audio, Lighting).',
		match: 'By name, ignoring capitals. A new name is added. A name that is here is left as it is.',
		columns: [{ key: 'name', label: 'Name', kind: 'text', required: true, format: 'Text, up to 60 characters', about: 'The category’s name.', aliases: ['category', 'category name'], max: 60 }],
		examples: [{ name: 'Cameras' }, { name: 'Audio' }, { name: 'Lighting' }]
	},
	{
		key: 'models',
		title: 'Models',
		one: 'model',
		many: 'models',
		about: 'What a piece of gear is (“Field recorder”). Each item is one labeled unit of a model.',
		match: 'By name, ignoring capitals. A new name adds a model. A name that is here changes that model where the row differs.',
		columns: [
			{
				key: 'name', label: 'Name', kind: 'text', required: true, format: 'Text, up to 120 characters',
				about: 'The model’s name, as people ask for it.', aliases: ['model', 'model name', 'equipment', 'item name'], max: 120
			},
			{ key: 'category', label: 'Category', kind: 'text', format: 'A category’s name', about: 'Its category. A new name adds the category.', aliases: ['type', 'group'], max: 60, clearable: true },
			{
				key: 'description', label: 'Description', kind: 'long', format: 'Text, up to 2,000 characters',
				about: 'Anything people should know before they book it.', aliases: ['notes', 'details'], max: 2000, clearable: true
			},
			{
				key: 'kept', label: 'Kept as', ...status(KEPT),
				about: 'Items: each piece has its own label (the Items sheet). Counted: pieces have no labels of their own and are counted (sandbags, cables). Empty means items for a new model and no change for one that is here: change it on the model’s page.',
				aliases: ['tracking']
			},
			{
				key: 'on_hand', label: 'On hand', kind: 'text',
				format: `For counted stock, a whole number from 0 to ${MAX_COUNTED.toLocaleString('en-US')}`,
				about: 'How many a counted model has on the shelf, with no option. Read for a model this row adds; a model that is here is counted on its page.',
				aliases: ['stock', 'on hand qty'], max: 7
			},
			{
				key: 'in_repair', label: 'In repair', kind: 'text', format: 'For counted stock, a whole number from 0',
				about: 'How many of those on hand are in repair, so not bookable.', aliases: ['repair'], max: 7
			},
			{
				key: 'options', label: 'Options', kind: 'text',
				format: 'What they are, a colon, then the options: “Mount: PL, EF”. Counted: “Color: Red = 10, Blue = 5”',
				about: 'The one choice a booking makes for this model. Options the row names that the model doesn’t have yet are added; none is ever taken away (do that on its page).',
				aliases: ['variants', 'option'], max: 1000
			},
			{
				// Not plain “location”: people may have made a field of their own by that name, and it keeps its column.
				key: 'stock_location', label: 'Stock location', kind: 'text', format: 'A location’s name, up to 80 characters',
				about: 'Where counted stock is kept. A new name adds the location. Left out for a model whose pieces have labels: each has its own, on the Items sheet.',
				aliases: ['storage location'], max: 80, clearable: true
			},
			pictureLink('Its pictures, fetched in the background after the import, up to 8. They come after the ones it has. One it has from that link already is left as it is.')
		],
		examples: [
			{ name: 'Mirrorless camera body', category: 'Cameras', description: 'Battery and one memory card included.', kept: 'items', on_hand: '', in_repair: '', options: '', stock_location: '', picture_link: '' },
			{ name: 'Field recorder', category: 'Audio', description: '', kept: 'items', on_hand: '', in_repair: '', options: '', stock_location: '', picture_link: '' },
			{ name: 'Tripod', category: 'Cameras', description: 'Fluid head, 75 mm bowl.', kept: 'items', on_hand: '', in_repair: '', options: '', stock_location: '', picture_link: '' },
			{ name: 'Prime lens', category: 'Cameras', description: '', kept: 'items', on_hand: '', in_repair: '', options: 'Mount: PL, EF', stock_location: '', picture_link: '' },
			{ name: 'Sandbag', category: 'Grip', description: '25 lb.', kept: 'counted', on_hand: '40', in_repair: '0', options: '', stock_location: 'Cage A', picture_link: '' }
		]
	},
	{
		key: 'kit_models',
		title: 'Kit models',
		one: 'kit model',
		many: 'kit models',
		about: 'What a kit is (“Interview audio kit”). Each kit is one labeled case of a kit model.',
		match: 'By name, ignoring capitals. A new name adds a kit model. A name that is here changes its main model where the row differs.',
		columns: [
			{ key: 'name', label: 'Name', kind: 'text', required: true, format: 'Text, up to 120 characters', about: 'The kit model’s name.', aliases: ['kit model', 'kit type'], max: 120 },
			{
				key: 'main_model', label: 'Main model', kind: 'text', format: 'A model’s name',
				about: 'The model that stands for this kind of kit (the lamp head of a light kit): the kit model and its kits show its category, and its picture when they have none of their own. Import the Models sheet first.',
				aliases: ['main item model', 'lead model'], max: 120, clearable: true
			},
			pictureLink('Its pictures, fetched in the background after the import, up to 8.')
		],
		examples: [{ name: 'Interview audio kit', main_model: 'Field recorder', picture_link: '' }, { name: 'Camera kit', main_model: 'Mirrorless camera body', picture_link: '' }]
	},
	{
		key: 'kits',
		title: 'Kits',
		one: 'kit',
		many: 'kits',
		about: 'Labeled cases that go out as one. The items inside are listed on the Items sheet (its kit column).',
		match: 'By code. A new code adds a kit that keeps it, so your old labels still scan. With no code, the row matches the kit with exactly that name, or adds a kit with a new code. A file with a code column needs no name or kit model column to change kits it finds.',
		columns: [
			{
				key: 'code', label: 'Code', kind: 'id', format: 'The label code, up to 40 characters. Empty for a new one',
				about: 'What its label holds.', aliases: ['label', 'barcode', 'kit code', 'tag'], max: 40
			},
			{ key: 'name', label: 'Name', kind: 'text', required: true, format: 'Text, up to 80 characters', about: 'Its name (“Audio kit 2”).', aliases: ['kit', 'kit name'], max: 80 },
			{
				key: 'kit_model', label: 'Kit model', kind: 'text', required: true, format: 'A kit model’s name',
				about: 'What it is. A new name adds the kit model.', aliases: ['kit model', 'type', 'model'], max: 120
			},
			{ key: 'status', label: 'Status', ...status(ITEM_STATUSES), about: 'In service is bookable. Empty means in service for a new kit and no change for one that is here.' },
			{
				key: 'other_codes', label: 'Other codes', kind: 'text', format: 'Codes separated by commas',
				about: 'Codes the case also scans as besides its label (an old label, the number of a tag on it). They replace the ones it has. A column headed rfid, epc or nfc adds tags and replaces nothing.',
				aliases: ['other code', 'also scans as', 'old code', 'old label', 'nfc', 'nfc tag', 'rfid', 'rfid tag', 'epc'], max: 1000,
				clearable: true
			}
		],
		examples: [
			{ code: '', name: 'Interview audio kit 1', kit_model: 'Interview audio kit', status: 'in_service' },
			{ code: '', name: 'Interview audio kit 2', kit_model: 'Interview audio kit', status: 'in_service' }
		]
	},
	{
		key: 'items',
		title: 'Items',
		one: 'item',
		many: 'items',
		about: 'Every labeled unit of gear. An export has one row each; a list that says how many on one row (“Tripod, 8”) comes in as eight. A plain list pasted with no headings works too: one thing on a line, like “8 tripods”. Inch marks are part of the name. A price at the end of a line (“C-stand $8/day”) is the model’s day rate where there is one; a price that doesn’t say “a day” is asked about, or kept in the notes. A line like “GRIP” or “Cameras” above others is asked about: as a heading, it is the category of the new gear under it.',
		match: 'By code. A new code adds an item that keeps it, so your old labels still scan. With no code, the row matches the item of that model with that serial number. Otherwise it adds an item with a new code. A file with a code column needs no model column to change items it finds (a stocktake of code and status).',
		never: 'Gear that is out can’t change model, kit or go out of service from a sheet: check it in first.',
		columns: [
			{
				key: 'code', label: 'Code', kind: 'id', format: 'The label code, up to 40 characters. Empty for a new one',
				about: 'What its label holds.', aliases: ['label', 'barcode', 'asset tag', 'tag', 'asset id'], max: 40
			},
			{
				key: 'model', label: 'Model', kind: 'text', required: true, format: 'A model’s name',
				about: 'What it is. A new name adds the model.',
				aliases: ['name', 'item', 'item name', 'asset name', 'asset', 'product', 'product name', 'title', 'model name', 'equipment', 'description'],
				max: 120
			},
			{
				key: 'category', label: 'Category', kind: 'text', format: 'A category’s name',
				about: 'The category of a model this row adds (a new name adds the category). A model that is already here keeps its own: change it on the Models sheet.',
				aliases: ['type', 'item type', 'asset type'], max: 60
			},
			{
				key: 'quantity', label: 'Quantity', kind: 'qty', importOnly: true,
				format: `A whole number from 1 to ${MAX_LINE_QTY}; empty means 1`,
				about: 'How many new ones this row is: 8 adds eight items, each with its own code, or eight on hand when Kept as is counted (at most 500 labeled items on one row, and 5,000 from such rows in one file). A row with a code or a serial number is one item.',
				aliases: ['qty', 'how many', 'number of items', 'number of units'], max: 6
			},
			{
				key: 'kept', label: 'Kept as', ...status(KEPT), importOnly: true,
				about: 'For a model this file adds. Items: each piece gets its own label. Counted: pieces have no labels and are only counted (sandbags, cables). Empty means items.'
			},
			{
				key: 'serial', label: 'Serial number', kind: 'text', format: 'Text, up to 80 characters', about: 'The maker’s serial number.',
				aliases: ['serial number', 'serial no', 'sn', 's/n'], max: 80, clearable: true
			},
			{
				key: 'status', label: 'Status', ...status(ITEM_STATUSES),
				about: 'In service is bookable. Empty means in service for a new item and no change for one that is here. Available, In stock, In repair, Sold and Missing are read too; the check asks about other words.'
			},
			{
				key: 'option', label: 'Option', kind: 'text', format: 'One of its model’s options, by name',
				about: 'Which option this item is (“PL”), when its model has options.', aliases: ['variant'], max: 40, clearable: true
			},
			{
				key: 'kit', label: 'Kit', kind: 'text', format: 'A kit’s code or name',
				about: 'The kit it lives in. A name that isn’t a kit yet adds one (its kit model is the name without a number at the end).',
				aliases: ['kit code', 'kit name', 'case'], max: 80, clearable: true
			},
			{
				key: 'kit_main', label: 'Main item of its kit', ...status(YES_NO),
				about: 'Yes makes it the main item of its kit (the lamp head of a light kit): the kit shows its picture and category. No stops it being the main one. Empty leaves it.',
				aliases: ['main item', 'main', 'kit main item']
			},
			{
				key: 'location', label: 'Location', kind: 'text', format: 'A location’s name, up to 80 characters',
				about: 'Where it lives (a cage, a shelf, a room). A new name adds the location.',
				aliases: ['place', 'room', 'storage', 'storage location', 'shelf', 'bin', 'home'], max: 80, clearable: true
			},
			{
				key: 'other_codes', label: 'Other codes', kind: 'text', format: 'Codes separated by commas',
				about: 'Codes it also scans as besides its label (a maker’s barcode, an old label). They replace the ones it has. A column headed rfid, epc or nfc adds tags and replaces nothing.',
				aliases: [
					'other code', 'also scans as', 'old code', 'old label', 'old barcode', 'upc', 'ean', 'maker barcode', 'manufacturer barcode',
					'second barcode', 'nfc', 'nfc tag', 'rfid', 'rfid tag', 'epc'
				],
				max: 1000, clearable: true
			},
			{ key: 'notes', label: 'Notes', kind: 'long', format: 'Text, up to 2,000 characters', about: 'Notes for staff.', aliases: ['note', 'comments'], max: 2000, clearable: true },
			{ ...pictureLink('A picture for the row’s model, fetched in the background after the import. A model that has a picture keeps what it has.'), importOnly: true }
		],
		examples: [
			{ code: '', model: 'Mirrorless camera body', category: 'Cameras', serial: 'MC-1001', status: 'in_service', option: '', kit: '', kit_main: '', location: 'Cage A', notes: '' },
			{ code: '', model: 'Tripod', category: 'Support', quantity: '2', serial: '', status: 'in_service', option: '', kit: '', kit_main: '', location: 'Cage B', notes: '' },
			{ code: '', model: 'Tripod', category: 'Support', serial: '', status: 'in_service', option: '', kit: '', kit_main: '', location: 'Cage B', notes: 'Leg lock sticks a little.' },
			{ code: '', model: 'Field recorder', category: 'Audio', serial: 'FR-0042', status: 'in_service', option: '', kit: 'Interview audio kit 1', kit_main: 'yes', location: '', notes: '' }
		]
	},
	{
		key: 'borrowers',
		title: 'Borrowers',
		one: 'borrower',
		many: 'borrowers',
		about: 'The people who borrow gear.',
		match: 'By id (the export writes it), then by email. With neither, the row matches the one borrower with exactly that name and no email. Otherwise it adds a borrower.',
		columns: [
			{ key: 'id', label: 'Id', kind: 'id', format: 'A number the export writes; empty for a new one', about: 'This program’s number for them. Leave it as exported.', max: 12 },
			{
				key: 'name', label: 'Name', kind: 'text', required: true, format: 'Text, up to 120 characters',
				about: 'Their name. A file with First Name and Last Name columns instead is read as one name.',
				aliases: ['full name', 'student', 'person', 'borrower'], max: 120
			},
			{ key: 'email', label: 'Email', kind: 'email', format: 'An email address', about: 'Their email address.', aliases: ['email address', 'e-mail'], max: 200, clearable: true },
			{ key: 'phone', label: 'Phone', kind: 'text', format: 'Text, up to 40 characters', about: 'A phone number.', aliases: ['phone number', 'mobile'], max: 40, clearable: true },
			{
				key: 'group', label: 'Group', kind: 'text', format: 'Text, up to 80 characters', about: 'Their class, team or year.',
				aliases: ['class', 'team', 'year', 'group name', 'company', 'organization', 'company name'], max: 80, clearable: true
			},
			{ key: 'notes', label: 'Notes', kind: 'long', format: 'Text, up to 2,000 characters', about: 'Notes for staff.', aliases: ['note'], max: 2000, clearable: true }
		],
		examples: [
			{ id: '', name: 'Avery Example', email: 'avery@example.org', phone: '', group: 'Intro to Video', notes: '' },
			{ id: '', name: 'Jordan Sample', email: 'jordan@example.org', phone: '555-0100', group: 'Documentary', notes: '' }
		]
	},
	{
		key: 'bookings',
		title: 'Bookings',
		one: 'booking',
		many: 'bookings',
		about: 'Bookings with what they ask for: one row per line (a model or a kit model and how many). Rows with the same booking value are one booking.',
		match: 'By the booking column: the export writes each booking’s number, which matches it. Any other value (“new-1”) adds a booking, and rows sharing it are its lines.',
		never: 'A sheet adds bookings. It never changes one that is here: change that on its page. A booking can’t come in as out, because gear goes out by scanning.',
		columns: [
			{
				key: 'booking', label: 'Booking', kind: 'id', required: true, format: 'The number from an export, or any word for a new one',
				about: 'Which booking the row belongs to.', aliases: ['booking id', 'booking number', 'reservation', 'order'], max: 40
			},
			{
				key: 'borrower', label: 'Borrower', kind: 'text', required: true, format: 'Their email, or their name, or # and their id',
				about: 'Who it is for. They must be on the Borrowers sheet already.', aliases: ['borrower email', 'email', 'name', 'student'],
				max: 200
			},
			{
				key: 'pickup', label: 'Pickup', kind: 'when', required: true,
				format: 'YYYY-MM-DD HH:MM in the program’s time zone (Excel’s 3/14/2027 9:30 AM is read when month and day can’t be swapped)',
				about: 'When it is picked up. In Excel, format the pickup and return columns as text before saving, or Excel rewrites them.',
				aliases: ['pickup at', 'start', 'from', 'out'], max: 40
			},
			{
				key: 'return', label: 'Return', kind: 'when', required: true, format: 'YYYY-MM-DD HH:MM in the program’s time zone, like pickup',
				about: 'When it comes back. After the pickup.', aliases: ['return at', 'due', 'end', 'to', 'in'], max: 40
			},
			{
				key: 'status', label: 'Status', kind: 'status', values: BOOKING_STATUSES,
				format: 'reserved, returned, cancelled or draft (out only on a booking already here, as exported)',
				about: 'Reserved holds the gear (checked against what is free). Returned and cancelled are history and hold nothing. Empty means reserved.'
			},
			{ key: 'note', label: 'Note', kind: 'long', format: 'Text, up to 2,000 characters', about: 'A note on the booking (the first row of the booking that has one).', aliases: ['notes'], max: 2000 },
			{ key: 'model', label: 'Model', kind: 'text', format: 'A model’s name', about: 'A model this line asks for. Fill model or kit model, not both.', aliases: ['item', 'equipment'], max: 120 },
			{ key: 'kit_model', label: 'Kit model', kind: 'text', format: 'A kit model’s name', about: 'A kit model this line asks for.', aliases: ['kit', 'kit model name'], max: 120 },
			{
				key: 'option', label: 'Option', kind: 'text', format: 'One of the model’s options by name, or any',
				about: 'For a model with options: which one the line asks for. Empty or “any” takes whichever is free.', aliases: ['variant'],
				max: 40
			},
			{ key: 'qty', label: 'Quantity', kind: 'qty', format: `A whole number from 1 to ${MAX_LINE_QTY}; empty means 1`, about: 'How many.', aliases: ['quantity', 'count', 'how many'], max: 6 }
		],
		examples: [
			{
				booking: 'new-1', borrower: 'avery@example.org', pickup: '{next} 10:00', return: '{next+2} 16:00', status: 'reserved',
				note: 'Weekend shoot', model: 'Tripod', kit_model: '', option: '', qty: '1'
			},
			{
				booking: 'new-1', borrower: 'avery@example.org', pickup: '{next} 10:00', return: '{next+2} 16:00', status: 'reserved', note: '',
				model: '', kit_model: 'Interview audio kit', option: '', qty: '1'
			},
			{
				booking: 'new-2', borrower: 'jordan@example.org', pickup: '{past} 09:00', return: '{past+1} 17:00', status: 'returned',
				note: 'Moved over from the old sheet', model: 'Mirrorless camera body', kit_model: '', option: '', qty: '1'
			}
		]
	}
];

/** The sheet with this key. */
export const sheetFor = (k: SheetKey): Sheet => SHEETS.find((s) => s.key === k)!;

/** One cell for a CSV file: quoted when it has to be, and a leading = + - @ made inert for spreadsheet apps. A lone
 *  dash (the "empty it" mark) stays as it is. */
export function csvCell(v: string | number | null | undefined): string {
	let s = v === null || v === undefined ? '' : String(v);
	// Guarded: what a spreadsheet would run (= + @ tab, a dash not starting a number), a lone dash (it would read back as
	// "empty this"), and text that already starts with a guard quote, so reading it back takes off only ours.
	// A dash is let through only as a whole number (-12, -3.5): "-1+HYPERLINK(…)" starts with a digit too and would run.
	if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) || /^'[=+\-@\t\r']/.test(s)) s = `'${s}`;
	return /[",\r\n;\t]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}
/** A cell read back: the guard quote taken off. */
export const uncell = (s: string) => (/^'[=+\-@\t\r']/.test(s) ? s.slice(1) : s);

/** A CSV file's text, with Windows line ends. Cells that a spreadsheet would run as a formula are made harmless. */
export function toCsv(header: string[], rows: string[][]): string {
	return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** The template: the header and made-up rows. Bookings get dates around `now` so the reserved one is still ahead. */
export function templateCsv(k: SheetKey, now = new Date()): string {
	const s = sheetFor(k);
	const day = (n: number) => ymd(new Date(now.getTime() + n * 86_400_000));
	const fill = (v: string) => v.replace('{next+2}', day(9)).replace('{next}', day(7)).replace('{past+1}', day(-29)).replace('{past}', day(-30));
	return toCsv(s.columns.map((c) => c.key), s.examples.map((e) => s.columns.map((c) => fill(e[c.key] ?? ''))));
}

/** Characters no cell should hold (a stray byte from another program): taken out. Tabs and line breaks stay. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** A file as text: UTF-8, or (when that leaves broken characters, as Excel's Windows “CSV” does) Windows-1252. */
export function decodeSheet(bytes: Uint8Array): string {
	const utf8 = new TextDecoder('utf-8').decode(bytes);
	if (!utf8.includes('\uFFFD')) return utf8;
	// Our own table: Node's built-in decoder (without full ICU) reads 0x80–0x9F as control characters, not ’ “ – €.
	let out = '';
	for (const b of bytes) out += b >= 0x80 && b <= 0x9f ? CP1252[b - 0x80] : String.fromCharCode(b);
	return out;
}
/** Windows-1252's 0x80–0x9F; the five it leaves out stay as the same code points. */
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';

const headKey = (h: string) => h.trim().toLowerCase().replace(/[_\s]+/g, ' ').replace(/[:*.?!]+$/, '').trim();
/** What a heading was matched to. Matches kept before "Qty." read as "qty" still hold. */
const matchedTo = (m: SheetMatch, h: string): string | undefined => m.headings[headKey(h)] ?? m.headings[h.trim().toLowerCase().replace(/[_\s]+/g, ' ').replace(/[:*]$/, '').trim()];
/** Headings that often hold how many of a thing there are, on a list with one row per kind of gear. */
const COUNT_LIKE = /^(count|counts|units?|pieces|pcs|amount|number|number of .*|no|nos|#|stock|in stock|on hand|total|total (count|number|items|units)|owned|have|.*\b(quantity|qty|on hand|in stock|how many)\b.*)$/;
/** Where a column is in a sheet's header row, read the way readSheet reads it (-1 when it isn't there). */
export function columnAt(k: SheetKey, header: string[], key: string): number {
	const c = sheetFor(k).columns.find((x) => x.key === key);
	if (!c) return -1;
	const names = new Set([c.key, c.label, ...(c.aliases ?? [])].map(headKey));
	return header.findIndex((h) => names.has(headKey(h)));
}

/**
 * A file checked on the wrong tab: the sheet whose columns its header fits, when that is clearly another one (it
 * has every column that sheet needs to add a row, and more of its columns than this sheet). Null when it fits here
 * or nothing fits better.
 * @param k The sheet it was checked as.
 * @param text The file.
 * @returns The other sheet, or null.
 */
export function sheetLooksLike(k: SheetKey, text: string): SheetKey | null {
	const head = parseCsvFull(text.slice(0, 20_000)).rows[0] ?? [];
	const keys = new Set(head.map(headKey).filter(Boolean));
	const fit = (x: SheetKey) => {
		const cols = sheetFor(x).columns;
		// Aliases count too, as the reader takes them (a gear list's Asset Tag and Serial Number read as
		// Items columns, but were only seen by their aliases, so its Item Name sent it to Models).
		const hit = cols.filter((c) => [c.key, c.label, ...(c.aliases ?? [])].some((a) => keys.has(headKey(a))));
		return { hit: hit.length, whole: cols.filter((c) => c.required).every((c) => hit.includes(c)) };
	};
	const here = fit(k);
	let best: { k: SheetKey; hit: number } | null = null;
	for (const sh of SHEETS) {
		if (sh.key === k) continue;
		const f = fit(sh.key);
		if (f.whole && f.hit > here.hit && f.hit >= 2 && (!best || f.hit > best.hit)) best = { k: sh.key, hit: f.hit };
	}
	return best && (!here.whole || best.hit >= here.hit + 2) ? best.k : null;
}

/** One line that was read: its number, and its cells by column key. */
export interface SheetRow { line: number; cells: Record<string, string> }
/** Something wrong on a line. Line 1 is about the whole file. */
export interface Problem { line: number; message: string }
/** A sheet as it was read, before anything is compared with the records there are. */
export interface ReadSheet {
	rows: SheetRow[]; problems: Problem[];
	columns: {
		read: string[]; ignored: string[]; counts?: string[];
		guessed?: Array<{ said: string; key: string; /** Matched by an administrator in an earlier file. */ kept?: boolean }>
	};
	unknown?: Record<string, string[]>
}

/** Read a sheet: map the header to columns, check each cell's shape. Rows with a problem are left out. */
/** `extra`: columns plugins add to this sheet (a day rate on Models), read like the sheet's own. */
export const FIRST_NAME = ['first name', 'first', 'firstname', 'given name', 'given', 'forename', 'first names'];
/** The headings other systems use for a last name of its own, so it can be joined to the first. */
export const LAST_NAME = ['last name', 'last', 'lastname', 'surname', 'family name', 'family'];
/** The columns of a first and a last name that no column of the sheet claimed, first then last; null without both. */
function nameParts(head: string[], claimed: Array<Column | null>): number[] | null {
	const at = (words: string[]) => head.findIndex((h, i) => !claimed[i] && words.includes(h.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')));
	const a = at(FIRST_NAME);
	const b = at(LAST_NAME);
	return a >= 0 && b >= 0 ? [a, b] : null;
}

/** What an administrator matched in an earlier file from the same place (the matching step): a heading the sheet
 *  doesn't know read as one of its columns (`col:<key>`), added to notes, or left out quietly; a status word read as
 *  one of the column's own. Headings and words are kept as headKey and lower case. */
export interface SheetMatch {
	headings: Record<string, string>;
	words: Record<string, Record<string, string>>;
}
/** A heading or word as it is compared: without case, spaces and marks. */
export const matchKey = headKey;

/**
 * The same Items file with these models kept as said ("counted" or "items"): its Kept as column is filled in, or added.
 * Rows keep their numbers, so a problem still names the row in the person's own file.
 * @param text The file.
 * @param kept What to write, by the model's name in small letters.
 * @param extra Columns that plugins and custom fields add.
 * @param match What the person said a heading or word stands for.
 * @returns The file as it was when it can't be read.
 */
export function keepAs(text: string, kept: Record<string, 'items' | 'counted'>, extra: Column[] = [], match?: SheetMatch): string {
	const { rows, numbers, unclosed } = parseCsvFull(text);
	if (unclosed !== null || rows.length < 2) return text;
	const read = readSheet('items', text, extra, match);
	const by = new Map(read.rows.map((r) => [r.line, kept[(r.cells.model ?? '').trim().toLowerCase()]]));
	const head = rows[0].map(uncell);
	const at = columnAt('items', head, 'kept');
	const width = head.length + (at < 0 ? 1 : 0);
	const out: string[][] = [];
	for (let i = 1; i < rows.length; i++) {
		// The blank rows between, so row 14 stays row 14.
		while (out.length + 2 < numbers[i]) out.push([]);
		const cells = rows[i].map(uncell);
		const to = by.get(numbers[i]);
		if (to) {
			while (cells.length < width) cells.push('');
			cells[at < 0 ? head.length : at] = to;
		}
		out.push(cells);
	}
	return toCsv(at < 0 ? [...head, 'kept'] : head, out);
}

/** The heading row a plain list is given (plainList). The colons, which the reader drops, are how it is known again. */
const LIST_HEAD = ['Model:', 'Quantity:'];
/** After a number these say a size, not how many: "50 ft XLR" is one cable. */
const SIZE = /^(ft|foot|feet|in|inch|inches|mm|cm|m|meters?|metres?|yards?|yd|k|kw|w|watts?|v|volts?|a|amps?|tons?|lbs?|pounds?|oz|kg|g|gb|tb|mb|ways?|ch|channels?|steps?|holes?|pins?|points?|stops?|hz|min|gal|gallons?|degrees?|x|×|by|and|or|of|to)$/i;
/**
 * "12 C-stands", "12x C-stand", "C-stand x12", "C-stand (12)", "C-stand - 12": how many of what. No count is one.
 * @param line One line of a list.
 * @returns The name without the number.
 */
export function countLine(line: string): { name: string; qty: number } {
	const s = line.trim();
	const inBrackets = /^\(\s*[x×]?\s*(\d{1,4})\s*[x×]?\s*\)\s*(\S.*)$/i.exec(s) ?? /^(\d{1,4})\s*(?:ea|each|pcs?|pieces?|units?)\.?\s+(?:of\s+)?(\S.*)$/i.exec(s);
	if (inBrackets) return { name: inBrackets[2].trim(), qty: +inBrackets[1] };
	// "Softbox 12 ea": the word after the number says it is a count.
	const ea = /^(.*[^\s\-–:])[\s\-–:]+(\d{1,4})\s*(?:ea|each|pcs?|pieces?|units?)\.?$/i.exec(s);
	if (ea && +ea[2] > 0 && /\p{L}/u.test(ea[1])) return { name: ea[1], qty: +ea[2] };
	const times = /^(\d{1,4})\s*[x×]\s+(\S.*)$/i.exec(s) ?? /^(\d{1,4})[x×](?=[a-z])(\S.*)$/i.exec(s);
	// "4 x 4 floppy" is a size; "12 x 4x4 floppy" is twelve.
	if (times && !/^\d+(\s|$)/.test(times[2])) return { name: times[2].trim(), qty: +times[1] };
	const qty = /^(.*[^\s\-–:,(])[\s\-–:,(]+(?:qty|quantity|count)\.?\s*[:=]?\s*[x×]?\s*(\d{1,4})\)?$/i.exec(s);
	if (qty && +qty[2] > 0 && /\p{L}/u.test(qty[1])) return { name: qty[1], qty: +qty[2] };
	// '10 5/8" baby pins' is ten of a 5/8" pin; '3 1/2" pipe' and '1 1/8" pin' are one size.
	const inches = /^(\d{1,4})\s+(\d+\/\d+\s*["″”].*\p{L}.*)$/u.exec(s);
	if (inches && (+inches[1] > 3 || (+inches[1] > 1 && inches[2].startsWith('5/8')))) return { name: inches[2].trim(), qty: +inches[1] };
	const lead = /^(\d{1,4})\s+(?:[-–:•]\s*)?(\S+)(.*)$/.exec(s);
	if (lead
		&& !SIZE.test(lead[2])
		&& !/^[\d.,/]+$/.test(lead[2])
		&& !/^\d+\//.test(lead[2])
		&& /[a-z\u00c0-\uffff]/i.test(lead[2] + lead[3])) return { name: (lead[2] + lead[3]).trim(), qty: +lead[1] };
	const tail = /^(.*\S)(?:\s+[x×]\s*(\d{1,4})|\s*\(\s*[x×]?\s*(\d{1,4})\s*\)|\s+[-–]\s*(\d{1,4})|\s*:\s*(\d{1,4}))$/i.exec(s);
	// "Apple boxes (full) 4": nothing but a count comes after the brackets.
	const after = /^(.*\p{L}.*\))\s+(\d{1,4})$/u.exec(s);
	if (after && +after[2] > 0) return { name: after[1], qty: +after[2] };
	if (tail && !/(^|\s)\d+$/.test(tail[1])) return { name: tail[1].trim(), qty: +(tail[2] ?? tail[3] ?? tail[4] ?? tail[5]) };
	return { name: s, qty: 1 };
}
/** "C-stand $8/day", "2 Tripods @ $12.50": a line and the price written at the end of it, with its currency sign. `day` when it
 *  says it is for a day. */
export function priceIn(line: string): { rest: string; said: string; amount: string; day: boolean } | null {
	const m = /^(.*[^\s\-–:@,(])[\s\-–:@,(]+((?:US)?[$€£]\s?(\d[\d,]*(?:\.\d{1,2})?)\s*((?:\/|per|a)\s*(?:day|d)\b\.?|daily|ea\.?|each)?)\)?$/iu.exec(line.trim());
	if (!m || !/\p{L}/u.test(m[1])) return null;
	return { rest: m[1], said: m[2].trim(), amount: m[3].replace(/,/g, ''), day: /d/i.test(m[4] ?? '') };
}
/** "serial 88121", "S/N: 88121": a part of a line that is one piece's serial number. */
const SERIAL = /^(?:serial(?:\s*(?:number|no\.?|#))?|s\/n|sn)\s*[:#]?\s*(\S.*)$/i;
/**
 * A gear list the way people write one, with no heading row: a thing on each line, with how many before or after it, or
 * in a second column, and a serial number after a comma where it has one. Given back as a sheet with a heading row,
 * each line one row lower than it was; null when any line is more than that, or the first row names columns. `knows`:
 * whether a heading is one of the sheet's.
 * @param text What was pasted.
 * @param knows Answers with a column's key for a heading that is one, else null.
 * @returns The sheet as CSV.
 */
export function plainList(text: string, knows: (heading: string) => string | null): string | null {
	// Where nothing separates cells, a quote mark is part of what is said ('"Baby" pin'), unless it wraps the whole line.
	text = text.replace(/([$€£]\s?\d{1,3}),(?=\d{3}(?!\d))/g, '$1'); // $1,150 is one price, not two cells.
	const said = /[,;\t]/.test(text) ? text : text.replace(/^[ ]*".*".*$/gm, (l) => (/^\s*"(?:[^"]|"")*"\s*$/.test(l) ? l : `"${l.trim().replace(/"/g, '""')}"`));
	const { rows, numbers, unclosed } = parseCsvFull(said);
	if (unclosed !== null || !rows.length || rows.length > sheetLimits.rows || isPlainList(text)) return null;
	const head = rows[0].map((h) => h.trim()).filter(Boolean);
	// One column under its own name ("Item") with counts written into the lines is a list too.
	const named = head.length === 1 && knows(head[0]) === 'model';
	if (!named && head.some((h) => knows(h))) return null;
	const body = rows.slice(named ? 1 : 0);
	const numbered = body.length > 1 && body.every((r, i) => new RegExp(`^\\s*${i + 1}[.)]\\s`).test(r[0]));
	const rated = !!knows('Day rate');
	const read: Array<{ name: string; qty: string; serial: string; rate: string; note: string } | null> = [];
	let counted = false;
	// "10 apple boxes, full": a comma in a name, where at least as many lines have none at all. A file with tabs or semicolons is a table.
	let commas = 0, alone = 0;
	const loose = !/[;\t]/.test(text);
	for (let i = 0; i < body.length; i++) {
		const all = body[i].map((c) => uncell(c.replace(CONTROL, '').trim())).filter(Boolean);
		const sn = all.findIndex((c, k) => k > 0 && SERIAL.test(c));
		const serial = sn > 0 ? SERIAL.exec(all[sn])![1] : '';
		// A price in a cell of its own, or at the end of the line: never part of the name.
		const own = all.findIndex((c, k) => k > 0 && k !== sn && priceIn(`x ${c}`)?.rest === 'x');
		const priced = all.map((c, k) => (k === sn || (own > 0 && k !== own) ? null : priceIn(k === own ? `x ${c}` : c)));
		const price = priced.find((p) => p) ?? null;
		if (all.length === 1) alone++;
		let cells = all.map((c, k) => (priced[k] === price && price ? price.rest : c)).filter((_, k) => k !== sn && k !== own);
		const count = (v: string) => /^(?:x\s*)?(\d{1,4})\s*(?:x|ea|each|pcs?|pieces?|units?)?\.?$/i.exec(v)?.[1];
		if (cells.length > 2 || (cells.length === 2 && !count(cells[0]) && !count(cells[1]))) {
			if (!loose) return null;
			commas++;
			const end = cells.length > 2 && count(cells.at(-1)!) ? 1 : 0;
			cells = [cells.slice(0, cells.length - end).join(', '), ...cells.slice(cells.length - end)];
		}
		const bare = cells[0].replace(numbered ? /^\d+[.)]\s+/ : /^[-*•–]\s+/, '');
		const at = cells.length === 2 ? (count(cells[1]) ? 1 : count(cells[0]) ? 0 : -1) : -1;
		const one = at < 0 ? countLine(bare) : { name: at ? bare : cells[1], qty: +count(cells[at])! };
		if (!/[a-z\u00c0-\uffff]/i.test(one.name) || one.qty < 1) return null;
		if (at >= 0 || one.qty > 1 || serial || price) counted = true;
		while (read.length + 1 < numbers[i + (named ? 1 : 0)]) read.push(null);
		// A line that gives no count keeps the cell empty (one of it): a heading among the lines looks like that.
		// A price for a day is the model's day rate, where there is one; any other is kept in the notes, for a person to place.
		const rate = price?.day && rated ? price.amount : '';
		read.push({ name: one.name, qty: at < 0 && one.name === bare.trim() && !price ? '' : String(one.qty), serial, rate, note: price && !rate ? `Price on the list: ${price.said}` : '' });
	}
	if (!read.length || commas > alone || (named && !counted)) return null;
	const more = ([['Serial', 'serial'], ['Day rate', 'rate'], ['Notes', 'note']] as const).filter(([, k]) => read.some((r) => r?.[k]));
	return toCsv([...LIST_HEAD, ...more.map(([h]) => h)], read.map((r) => (r ? [r.name, r.qty, ...more.map(([, k]) => r[k])] : [])));
}
/** Was this made from a pasted list ("4 Tripods")? Then its lines were read by listRows, not by headings. */
export const isPlainList = (text: string) => text.replace(/^\uFEFF/, '').startsWith(LIST_HEAD.join(','));
/** A plain list's lines: name, count, serial and price. (Those columns are there only where a line had one: the page's ticks add a Kept as column.) */
function listRows(text: string): string[][] {
	const { rows } = parseCsvFull(text);
	const at = (h: string) => (rows[0] ?? []).findIndex((c, i) => i > 1 && uncell(c).trim() === h);
	const [serial, rate, note] = [at('Serial'), at('Day rate'), at('Notes')];
	return rows.slice(1).map((r) => [r[0] ?? '', r[1] ?? '', r[serial] ?? '', r[rate] ? `day rate ${uncell(r[rate])}` : uncell(r[note] ?? '').replace('Price on the list: ', '')]);
}
/** What a plain list was read as, for the page to show. */
export const listLines = (text: string) => listRows(text).map((r) => ({ name: uncell(r[0]) + (r[2] ? `, serial ${uncell(r[2])}` : '') + (r[3] ? `, ${r[3]}` : ''), qty: Number(r[1]) || 1 }));
/** A plain list's lines whose price didn't say it is for a day: it is in their notes, and the page asks what it is. */
export function listPrices(text: string): Array<{ name: string; said: string }> {
	const seen = new Set<string>();
	return listRows(text).flatMap((r) => {
		const name = uncell(r[0]);
		if (!name || !r[3] || r[3].startsWith('day rate ') || seen.has(name.toLowerCase())) return [];
		seen.add(name.toLowerCase());
		return [{ name, said: r[3] }];
	});
}
/**
 * The same list with these lines' prices read as day rates, not kept in the notes.
 * @param text The list, as `plainList` gave it.
 * @param names The names of the lines.
 * @returns The list again.
 */
export function pricesToRates(text: string, names: string[]): string {
	const { rows, numbers } = parseCsvFull(text);
	const said = new Set(names.map((x) => x.toLowerCase()));
	const head = rows[0].map(uncell);
	const note = head.indexOf('Notes');
	if (note < 0) return text;
	if (!head.includes('Day rate')) head.push('Day rate');
	const at = head.indexOf('Day rate');
	const out: string[][] = [];
	for (let i = 1; i < rows.length; i++) {
		while (out.length + 2 < numbers[i]) out.push([]);
		const cells = rows[i].map(uncell);
		const price = said.has((cells[0] ?? '').toLowerCase()) ? /^Price on the list: .*?(\d[\d,]*(?:\.\d{1,2})?)/.exec(cells[note] ?? '') : null;
		if (price) {
			while (cells.length <= at) cells.push('');
			cells[at] = price[1].replace(/,/g, '');
			cells[note] = '';
		}
		out.push(cells);
	}
	return toCsv(head, out);
}
/** Which lines of a plain list look like headings, not gear, by their place in it: no count and no digit, and ending in a
 *  colon, or in capitals among lines that aren't, or the name of a category here (`cats`), or after a blank line and
 *  right above a line with a count, or first above lines that mostly have a count ("Gear list"). A heading has something
 *  under it. */
function titleLines(text: string, cats: string[] = [], sure = false): number[] {
	const { numbers } = parseCsvFull(text);
	const said = listRows(text).map((r) => ({ name: uncell(r[0] ?? ''), counted: !!(r[1] || r[2]) }));
	const here = new Set(cats.map(nameKey));
	// "Cameras / 2 Sony FX9 / (blank) / Grip / 12 C-stand": blocks with a name on top, the first one too.
	const tops = said.flatMap((l, i) => (!l.counted && said[i + 1]?.counted && (i === 0 || numbers[i + 1] - numbers[i] > 1) ? [i] : []));
	const top = (i: number) => tops.includes(i) && tops.some((x) => x > 0);
	const caps = (v: string) => /\p{L}{2}/u.test(v) && v === v.toUpperCase() && v !== v.toLowerCase();
	const mixed = said.some((l) => !caps(l.name));
	const mostly = said.length > 1 && said.slice(1).filter((l) => l.counted).length * 2 >= said.length - 1;
	const at = said.flatMap((l, i) =>
		(!l.counted
			&& !/\d/.test(l.name)
			&& (l.name.endsWith(':')
				|| (mixed && caps(l.name))
				|| top(i)
				|| here.has(nameKey(l.name.replace(/[\s:]+$/, '')))
				|| (!sure && i === 0 && mostly)
				|| (i === 0 && said.length > 1 && !titleCategory(l.name)))
			? [i]
			: []));
	const last = said.findLastIndex((l, i) => l.name && !at.includes(i));
	return at.filter((i) => i < last);
}
/**
 * The lines of a pasted list that look like headings and not gear, so the page can ask.
 * @param cats The categories there are: a line that is one of them is a heading.
 */
export const listTitles = (text: string, cats: string[] = []) => { const rows = listRows(text); return [...new Set(titleLines(text, cats).map((i) => uncell(rows[i][0])))]; };
/** The headings that are only a guess: a first line with no count ("Dolly" above lines that have one) may be gear, so the
 *  page asks with the tick off. */
export function maybeTitles(text: string, cats: string[] = []): string[] {
	const rows = listRows(text), sure = new Set(titleLines(text, cats, true).map((i) => uncell(rows[i][0])));
	return listTitles(text, cats).filter((x) => !sure.has(x));
}
/** The category a heading names: "GRIP:" is Grip, "LED LIGHTS" is LED Lights. "Gear list" names the list, so none. */
export function titleCategory(name: string): string {
	const said = name.replace(/[\s:]+$/, '').trim().slice(0, 60);
	if (/\b(list|inventory|gear|equipment|catalog(ue)?|items)\b/i.test(said)) return '';
	if (said !== said.toUpperCase()) return said;
	return said.replace(/\p{L}+/gu, (w) => (/^(AND|OR|OF|THE|FOR)$/.test(w) ? w.toLowerCase() : w.length > 3 ? w[0] + w.slice(1).toLowerCase() : w));
}
/**
 * The same list with these headings (all of them, when not said) read as headings: they are no gear, and name the
 * category of the lines under them. The others keep their line numbers.
 * @param text The list, as `plainList` gave it.
 * @param names The headings, by name.
 * @param cats The categories on file, so that a heading is written as one of them is.
 * @returns The list again.
 */
export function untitled(text: string, names?: string[], cats: string[] = []): string {
	const { rows, numbers } = parseCsvFull(text);
	const said = new Set((names ?? listTitles(text, cats)).map((x) => x.toLowerCase()));
	const gone = new Set(titleLines(text, cats).map((i) => i + 1).filter((i) => said.has(uncell(rows[i][0]).toLowerCase())));
	const head = rows[0].map(uncell);
	const had = head.indexOf('Category');
	const at = had < 0 ? head.length : had;
	let under = '';
	const out: string[][] = [];
	for (let i = 1; i < rows.length; i++) {
		if (gone.has(i)) {
			under = titleCategory(uncell(rows[i][0]));
			continue;
		}
		while (out.length + 2 < numbers[i]) out.push([]);
		const cells = rows[i].map(uncell);
		if (under) {
			while (cells.length < at) cells.push('');
			cells[at] = under;
		}
		out.push(cells);
	}
	return toCsv(had < 0 && out.some((r) => r[at]) ? [...head, 'Category'] : head, out);
}

/** A name as the same thing written another way would have it: "C-stands", "c stand" and "C-Stand" are one. */
export function nameKey(name: string): string {
	const last = name.trim().split(/\s+/).pop() ?? '';
	// Between digits a space or dot counts: a 1.4 is no 14.
	const s = name.toLowerCase().trim().replace(/(\d)[\s\-_.]+(?=\d)/g, '$1~').replace(/[\s\-_.]+/g, '');
	// The s of a model number is part of it: a 5DS is no 5D, an A7S no A7, an XS no X.
	if (/\d/.test(last) || /^[A-Z]{1,3}$/.test(last) || s.length < 4) return s;
	return s.replace(/ies$/, 'y').replace(/(s|x|z|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
}
/** "C-stand 6" on a line of its own: a name and a number after it, which may be how many. Null when it isn't that. */
export function tailCount(name: string): { name: string; qty: number } | null {
	const m = /^(.*\S)\s+(\d{1,3})$/.exec(name.trim());
	return m && +m[2] > 0 && /\p{L}/u.test(m[1]) ? { name: m[1], qty: +m[2] } : null;
}
/** The lines of a plain list that gave no count and no serial, by their names in small letters. */
export function uncountedLines(text: string): Set<string> {
	if (!isPlainList(text)) return new Set();
	return new Set(listRows(text).flatMap((r) => (r[0] && !r[1] && !r[2] ? [uncell(r[0]).trim().toLowerCase()] : [])));
}
/**
 * An Items file with some of its model names written as others (`to`, by name in small letters). `qty`: for a plain
 * list, how many a line renamed is ("C-stand 6" is 6 of C-stand).
 * @param text The file.
 * @param to The new names.
 * @param qty How many, by the line's old name.
 * @returns The file again.
 */
export function renameModels(text: string, to: Record<string, string>, qty: Record<string, number> = {}): string {
	const { rows, numbers, unclosed } = parseCsvFull(text);
	const at = unclosed === null && rows.length > 1 ? columnAt('items', rows[0].map(uncell), 'model') : -1;
	if (at < 0) return text;
	const none = uncountedLines(text);
	const serial = unclosed === null && rows.length > 1 ? columnAt('items', rows[0].map(uncell), 'serial') : -1;
	const out: string[][] = [];
	for (let i = 1; i < rows.length; i++) {
		while (out.length + 2 < numbers[i]) out.push([]);
		const cells = rows[i].map(uncell);
		const said = (cells[at] ?? '').trim().toLowerCase();
		if (to[said]) cells[at] = to[said];
		if (to[said] && qty[said] && none.has(said) && !cells[1] && !(serial > 0 && cells[serial])) cells[1] = String(qty[said]);
		out.push(cells);
	}
	return toCsv(rows[0].map(uncell), out);
}

/**
 * Reads a sheet's text against its columns. It checks each cell alone; whether a name exists is checked later, against
 * the database.
 * @param k Which sheet.
 * @param text The file, or what was pasted.
 * @param extra Columns that plugins and custom fields add.
 * @param match What the person said a heading or word stands for.
 * @returns The rows by column, which headings were read and which not, and the problems by line.
 */
export function readSheet(k: SheetKey, text: string, extra: Column[] = [], match: SheetMatch = { headings: {}, words: {} }): ReadSheet {
	const cols = [...sheetFor(k).columns, ...extra];
	const none = { read: [], ignored: [] };
	const unknown: Record<string, string[]> = {};
	if (text.startsWith('PK') || /\u0000/.test(text.slice(0, 200)))
		return { rows: [], columns: none, problems: [{ line: 1, message: 'This file isn’t saved as CSV (UTF-8). In Excel choose File → Save As → CSV; in Google Sheets File → Download → CSV.' }] };
	const { rows: grid, unclosed, numbers } = parseCsvFull(text);
	if (unclosed !== null && grid.length > 1) grid.pop();
	const problems: Problem[] = [];
	if (!grid.length) return { rows: [], columns: none, problems: [{ line: 1, message: 'The file is empty.' }] };
	if (unclosed !== null) problems.push({
		line: unclosed,
		message: 'A quote mark (") opened here is never closed, so the rest of the file was read as one cell. This row and the ones after it were left out.'
	});
	const names = new Map<string, Column>();
	for (const c of [...cols.filter((x) => !x.yields), ...cols.filter((x) => x.yields)]) for (const a of [c.key, c.label, ...(c.aliases ?? [])]) if (!names.has(headKey(a))) names.set(headKey(a), c);
	// When two headings mean one column, the one with values wins, then the column's own name over a nickname, then the
	// first: "name,model" on Items reads model from "model", not from "name".
	const filled = (i: number) => grid.slice(1).some((row) => (row[i] ?? '').trim() !== '');
	const own = (h: string, c: Column) => headKey(h) === headKey(c.key) || headKey(h) === headKey(c.label);
	// A heading this sheet doesn't know, matched before to one of its columns, reads as that column.
	const matched = (h: string) => {
		const to = matchedTo(match, h);
		return to?.startsWith('col:') ? (cols.find((c) => c.key === to.slice(4)) ?? null) : null;
	};
	// What an administrator matched wins over the sheet's own names: a column added to the sheet later never changes how
	// a file they already matched is read.
	const seen = grid[0].map((h) => {
		const to = matchedTo(match, h);
		return matched(h) ?? (to === 'skip' || (to === 'notes' && cols.some((c) => c.key === 'notes')) ? null : names.get(headKey(h)));
	});
	// Headings matched to notes, and ones matched to be left out (they aren't listed as left out again).
	const hasNotes = cols.some((c) => c.key === 'notes');
	const toNotes = grid[0].flatMap((h, i) => (!seen[i] && hasNotes && matchedTo(match, h) === 'notes' ? [i] : []));
	const quiet = new Set(grid[0].flatMap((h, i) => (!seen[i] && matchedTo(match, h) === 'skip' ? [i] : [])));
	// A column of tags (rfid, epc, nfc) is read beside Other codes, never in its place.
	const tagsAt = seen.map((c, i) => c?.key === 'other_codes' && !!tagHead(grid[0][i]));
	const header = seen.map((c, i) => {
		if (!c) return null;
		if (tagsAt[i]) return c;
		const rivals = seen.flatMap((x, j) => (x?.key === c.key && !tagsAt[j] ? [j] : []));
		const score = (j: number) => (filled(j) ? 0 : 2) + (own(grid[0][j], c) ? 0 : 1);
		const best = rivals.reduce((a, j) => (score(j) < score(a) ? j : a), rivals[0]);
		return best === i ? c : null;
	});
	// A roster's "First Name, Last Name" is the name, put together: only on the Borrowers sheet, and only
	// when the file has no name column of its own.
	const parts = k === 'borrowers' && !header.some((h) => h?.key === 'name') ? nameParts(grid[0], header) : null;
	const columns = {
		read: [
			...grid[0].flatMap((h, i) => (header[i] ? [header[i]!.key === headKey(h).replace(/ /g, '_') ? header[i]!.key : `${h.trim()} as ${header[i]!.key}`] : [])),
			...(parts ? [`${parts.map((i) => grid[0][i].trim()).join(' + ')} as name`] : []),
			...(toNotes.length ? [`${toNotes.map((i) => grid[0][i].trim()).join(' + ')} into notes`] : [])
		],
		ignored: grid[0].flatMap((h, i) => (!header[i] && h.trim() && !parts?.includes(i) && !toNotes.includes(i) && !quiet.has(i) ? [h.trim()] : []))
	};
	const guessed = grid[0].flatMap((h, i) => {
		const to = h.trim() ? matchedTo(match, h) : undefined;
		if (header[i]) return !own(h, header[i]!) || to ? [{ said: h.trim(), key: header[i]!.key, ...(to ? { kept: true } : {}) }] : [];
		return to === 'notes' || to === 'skip' ? [{ said: h.trim(), key: to, kept: true }] : [];
	});
	if (guessed.length) Object.assign(columns, { guessed });
	if (k === 'items' && !header.some((h) => h?.key === 'quantity')) {
		const at = (key: string) => header.findIndex((h) => h?.key === key);
		const [code, serial] = [at('code'), at('serial')];
		const cell = (row: string[], i: number) => (i < 0 ? '' : (row[i] ?? '').trim());
		const counts = grid[0].flatMap((h, i) => {
			if (!columns.ignored.includes(h.trim()) || !COUNT_LIKE.test(headKey(h))) return [];
			// "12", "x12" or "12 ea"; not a price (1299.00) and not the row's own number (1, 2, 3).
			const said = grid.slice(1).map((row) =>
				({ n: Number(/^(?:x\s*)?(\d{1,6})\s*(?:x|ea|each|pcs?|pieces?|units?)?\.?$/i.exec(cell(row, i))?.[1] ?? NaN), alone: !cell(row, code) && !cell(row, serial) }));
			if (/^(number|no|nos|#)$/.test(headKey(h)) && said.every((x, j) => x.n === j + 1)) return [];
			return said.some((x) => x.n > 1 && x.alone) ? [h.trim()] : [];
		});
		if (counts.length) Object.assign(columns, { counts });
	}
	// A file of codes (Items or Kits) changes records it finds by code, so it needs no model or name column: a row
	// that would add one says so on its own (a code-and-status file for a stocktake was refused whole).
	const byCode = (k === 'items' || k === 'kits') && header.some((h) => h?.key === 'code');
	const missing = cols.filter((c) => c.required && !header.some((h) => h?.key === c.key) && !(c.key === 'name' && parts) && !byCode);
	// No heading here is one of the sheet's, and the first row holds a number: that row is gear, not headings. Offering it
	// as columns to match would lose it without a word.
	if (missing.length && !header.some(Boolean) && !toNotes.length && grid[0].some((h) => /^(x\s*)?\d+([.,]\d+)?$/i.test(h.trim())))
		return {
			rows: [], columns: { read: [], ignored: [] },
			problems: [
				...problems,
				{
					line: 1,
					message: `The first line (${grid[0].map((h) => h.trim()).filter(Boolean).slice(0, 6).join(', ')}) reads as ${k === 'borrowers' ? 'a person' : 'a record'}, not as headings. Put a line on top that names each column, like “${cols.filter((c) => c.required || c.key === 'quantity' || c.key === 'serial').slice(0, 3).map((c) => c.label).join('”, “')}”, and check it again.`
				}
			]
		};
	if (missing.length)
		return {
			rows: [],
			columns,
			problems: [
				...problems,
				{
					line: 1,
					message: `The first row must name the columns. This sheet needs ${missing.map((c) => `“${c.key}”${c.aliases?.length ? ` (or ${c.aliases.slice(0, 6).map((x) => `“${x}”`).join(', ')})` : ''}`).join(', ')}; its first row reads: ${grid[0].map((h) => h.trim()).filter(Boolean).slice(0, 8).join(', ') || '(empty)'}.`
				}
			]
		};
	if (grid.length - 1 > sheetLimits.rows) return { rows: [], columns, problems: [{ line: 1, message: `The file has more than ${sheetLimits.rows} rows. Split it into smaller files.` }] };
	const rows: SheetRow[] = [];
	for (let r = 1; r < grid.length; r++) {
		const line = numbers[r];
		const cells: Record<string, string> = {};
		const bad: string[] = [];
		// A row with more filled cells than the header has columns: a comma or semicolon inside an unquoted name split it.
		const extra = grid[r].slice(grid[0].length).filter((v) => v.trim()).length;
		if (extra) bad.push(
			`this row has ${grid[0].length + extra} cells but the header names ${grid[0].length} column${grid[0].length === 1 ? '' : 's'}: put a name that holds a comma or semicolon in quotes`
		);
		header.forEach((c, i) => {
			if (!c) return;
			const raw = (grid[r][i] ?? '').replace(CONTROL, '').trim();
			if (raw === DASH) {
				if (tagsAt[i]) bad.push(`${grid[0][i].trim()} adds tags, so a dash means nothing there: take one off in other_codes`);
				else if (c.clearable) cells[c.key] = CLEAR;
				else bad.push(`${c.key} can’t be emptied with a dash`);
				return;
			}
			let v = uncell(raw);
			if (c.max && v.length > c.max && c.kind !== 'qty') bad.push(`${c.key} is longer than ${c.max} characters`);
			if (v && v !== CLEAR) {
				if (c.kind === 'status') {
					const said = match.words[c.key]?.[v.toLowerCase()];
					const plain = v.toLowerCase().replace(/[\s_-]+/g, ' ');
					const own = v.toLowerCase().replace(/[\s-]+/g, '_');
					const s = said ?? (!c.values!.includes(own) && c.values!.includes(ITEM_STATUSES[1]) && c.values!.includes(STATUS_WORDS[plain]) ? STATUS_WORDS[plain] : own);
					if (!c.values!.includes(s)) {
						bad.push(`${c.key} “${v}” must be ${c.format}`);
						const seen = (unknown[c.key] ??= []);
						if (seen.length < 20 && !seen.some((x) => x.toLowerCase() === v.toLowerCase())) seen.push(v);
					}
					v = s;
				} else if (c.kind === 'email' && !isEmailAddress(v)) bad.push(`“${v}” isn’t an email address`);
				else if (c.kind === 'when' && !readWhen(v))
					bad.push(/^\d{1,2}\/\d{1,2}\//.test(v) ? `${c.key} “${v}” could be either month first or day first: ${isoBoth(v)}` : `${c.key} “${v}” must be a date and time like 2027-03-14 09:30`);
				else if (c.kind === 'qty' && /^x\s*\d+$|^\d+\s*(x|ea|each|pcs?|pieces?|units?)\.?$/i.test(v)) v = v.replace(/\D/g, '');
				else if (c.kind === 'qty' && !(/^\d+$/.test(v) && +v >= 1 && +v <= MAX_LINE_QTY)) bad.push(`${c.key} “${v}” must be a whole number from 1 to ${MAX_LINE_QTY}`);
			}
			if (tagsAt[i]) {
				if (v) cells.tag_codes = [cells.tag_codes, asTags(grid[0][i], v)].filter(Boolean).join(', ');
			} else cells[c.key] = v;
		});
		if (parts) {
			const whole = parts.map((i) => uncell((grid[r][i] ?? '').replace(CONTROL, '').trim())).filter((x) => x && x !== DASH).join(' ');
			const name = cols.find((c) => c.key === 'name');
			if (name?.max && whole.length > name.max) bad.push(`name is longer than ${name.max} characters`);
			if (whole) cells.name = whole;
		}
		// Matched to notes: "Heading: value" lines after the row's own notes.
		if (toNotes.length) {
			const more = toNotes.flatMap((i) => {
				const v = uncell((grid[r][i] ?? '').replace(CONTROL, '').trim());
				return v && v !== DASH ? [`${grid[0][i].trim()}: ${v}`] : [];
			});
			if (more.length && cells.notes !== CLEAR) {
				const all = [cells.notes, ...more].filter(Boolean).join('\n');
				const max = cols.find((c) => c.key === 'notes')?.max ?? 2000;
				if (all.length > max) bad.push(`notes with the matched columns added are longer than ${max} characters`);
				cells.notes = all;
			}
		}
		if (bad.length) {
			problems.push({ line, message: sentence(bad) });
			continue;
		}
		rows.push({ line, cells });
	}
	return { rows, problems, columns, unknown };
}

const tagHead = (heading: string) => (/^(rfid|epc)\b/.test(headKey(heading)) ? 'rfid' : /^nfc\b/.test(headKey(heading)) ? 'nfc' : '');
/** Under a heading that says what the numbers are (rfid, epc, nfc), each tag's number says so too: `rfid:0000…`. The row
 *  carries them as `tag_codes`: they are added to the codes it has, or to the ones its own Other codes column gives it. */
function asTags(heading: string, cell: string): string {
	const kind = tagHead(heading);
	const say = (x: string) => (tagBytes(x) ? `${kind}:${x.trim()}` : null);
	return cell.split(/[,;\n]+/).map((part) => say(part) ?? part.trim().split(/\s+/).map((x) => say(x) ?? x).join(' ')).join(', ');
}

const sentence = (parts: string[]) => {
	const s = parts.join('; ');
	return s.charAt(0).toUpperCase() + s.slice(1) + '.';
};

/** Both readings of an ambiguous date, written the way that can't be misread ("write 2027-03-04 for March 4, or 2027-04-03 for April 3"). */
function isoBoth(v: string): string {
	const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(.*)$/.exec(v.trim());
	if (!m) return 'write it as 2027-03-14 09:30';
	const y = m[3].length === 2 ? `20${m[3]}` : m[3];
	const t = m[4].trim() ? ` ${m[4].trim()}` : '';
	const p2 = (x: string) => x.padStart(2, '0');
	const name = (mo: string, d: string) => `${new Date(Date.UTC(2000, Number(mo) - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ${Number(d)}`;
	return `write ${y}-${p2(m[1])}-${p2(m[2])}${t} for ${name(m[1], m[2])}, or ${y}-${p2(m[2])}-${p2(m[1])}${t} for ${name(m[2], m[1])}`;
}

/**
 * "2027-03-14 09:30" (or with a T, or with seconds) as wall-clock parts. An ISO time with Z or an offset is an
 * instant and comes back as `at`.
 * @param v The cell.
 * @returns Null when it is neither.
 */
export function readWhen(v: string): { y: number; mo: number; d: number; h: number; mi: number } | { at: Date } | null {
	const t = v.trim();
	if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(t)) {
		const at = new Date(t);
		return Number.isNaN(at.getTime()) ? null : { at };
	}
	let y: number, mo: number, d: number, h: number, mi: number;
	const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?)?$/.exec(t);
	const xl = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?)?$/.exec(t);
	if (m) [y, mo, d, h, mi] = [+m[1], +m[2], +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0];
	else if (xl) {
		// What Excel writes: month first (3/14/2027) or day first (14/03/2027), read only when the two can't be swapped.
		const [a, b] = [+xl[1], +xl[2]];
		if (a <= 12 && b <= 12 && a !== b) return null;
		[mo, d] = a > 12 ? [b, a] : [a, b];
		y = xl[3].length === 2 ? 2000 + +xl[3] : +xl[3];
		[h, mi] = [xl[4] ? +xl[4] : 0, xl[5] ? +xl[5] : 0];
	} else return null;
	const ampm = (m ?? xl)![6];
	if (ampm) {
		if (h < 1 || h > 12) return null;
		h = (h % 12) + (/p/i.test(ampm) ? 12 : 0);
	}
	if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59) return null;
	return { y, mo, d, h, mi };
}

/**
 * The written spec of every sheet, as Markdown (opencinecheck.com/docs/reference/spreadsheet-columns).
 * @returns The whole document.
 */
export function specMarkdown(): string {
	const out = [
		'# Spreadsheets',
		'',
		'Every table can be exported and imported as CSV from **Spreadsheets** (in the menu under Resources). This page is',
		'written from the same column lists the app uses (`src/lib/sheets.ts`); `npm test` fails when it is out of date.',
		'',
		'## Rules for every sheet',
		'',
		'- The first row names the columns. Columns can come in any order, headings ignore capitals, and a few other',
		'  headings are read too (listed under each column). Columns this page doesn’t name are left out, and the check says so.',
		'- **Check first.** Uploading a file shows what it would add and change, with the row number of each problem, and',
		'  writes nothing. **Apply** writes it all at once, or nothing if the data changed since the check.',
		'- **An empty cell leaves a value as it is** on a row that matches something already here. A dash (`-`) empties it',
		'  (only where a column says so).',
		'- **An export imports back as no changes.** Export, edit in a spreadsheet app, import: only what you edited changes.',
		'- Nothing is deleted by a sheet. **Undo** (for 24 hours) takes off what an import added, if nothing has used it since,',
		'  and puts back what it changed, if nobody has changed it again.',
		'- **An Excel file** is beside each CSV: **Excel** on the sheet’s line. It holds the same rows. Import takes CSV, so save it as CSV first.',
		'- Files are CSV (comma, semicolon or tab separated), UTF-8 (a Windows “CSV” file from Excel is read too), up to '
			+ MAX_SHEET_BYTES / 1_000_000
			+ ' MB and '
			+ MAX_SHEET_ROWS.toLocaleString('en-US')
			+ ' rows. A table longer than that exports whole, but comes back in parts.',
		'- How long it takes: measured on a laptop with SQLite (an Apple M1, Node 25), a 20,000-row file takes about 3 seconds to check, about 5 to apply and about 15 to undo (more with plugins that watch changes, such as Pricing and Webhooks). While it works the button says how many rows it is checking.',
		'- Cells that start with `=`, `+`, `-` or `@` are exported with a leading `\'` so spreadsheet apps don’t run them; the',
		'  import takes it off again.',
		'- Import in this order when moving in: categories, models, kit models, kits, items, borrowers, bookings.',
		'- **Brand, value and purchase columns.** Models have a `brand`; models and kit models a `value` (what replacing one costs); items their',
		'  own `value` when it differs, `purchased` (a date), `purchase_price` and `purchase_ref` (an order or invoice number).',
		'- **Plugins add columns.** A plugin that puts a value on models, kit models, items or borrowers (Pricing’s day rate)',
		'  adds it to that sheet as a column of its own, with the same rules: empty leaves it, `-` empties it. An Items file may',
		'  carry a model’s own columns too (a gear list with a day rate): they go on a model that has none, and a model that has',
		'  another keeps it, said on the check.',
		'- **Custom fields add columns too.** Each field an administrator adds under Settings → Custom fields (a brand, a',
		'  purchase date) is a column of its sheet, named by its key (shown there): text, a whole number, an amount, a date',
		'  like 2026-07-29 or 7/29/2026, yes or no, or one of its choices.',
		'- **Columns and words a sheet doesn’t know can be matched.** After a check, an administrator says where each goes:',
		'  read as one of the sheet’s columns, added to notes, made a new custom field, or left out; and what each status word',
		'  means (Lost read as retired). The matches are kept for that sheet, so the next file from the same place needs no',
		'  choices. “Matched before” on the sheet lists them, and Forget them starts over.',
		''
	];
	for (const s of SHEETS) {
		out.push(`## ${s.title} (\`${s.key}\`)`, '', s.about, '', `**Matching:** ${s.match}`, '');
		if (s.never) out.push(`**Never:** ${s.never}`, '');
		// Two columns, so the page reads on a phone: the name, then all there is to say about it.
		out.push('| Column | What goes in it |', '| --- | --- |');
		for (const c of s.columns)
			out.push(
				`| \`${c.key}\` | ${c.required ? '**Needed to add.** ' : ''}${c.about}<br>${c.format}${c.clearable ? '; `-` empties it' : ''}.${c.aliases?.length ? `<br>Also read as: ${c.aliases.join(', ')}` : ''} |`
			);
		out.push('', 'Example:', '', '```csv', templateCsv(s.key, new Date('2027-01-04T12:00:00Z')).trim().replace(/\r\n/g, '\n'), '```', '');
	}
	return out.join('\n');
}
