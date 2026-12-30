// First-run templates: words, starter categories and a few starter models. Plain data.
import type { Terms } from './terms.ts';

/** What a new program starts with for one kind of place: its words, its categories and a few models. */
export interface Template {
	key: 'high_school' | 'college' | 'theater' | 'music' | 'rental' | 'library' | 'empty';
	label: string;
	hint: string;
	terms: Terms;
	categories: string[];
	models: Array<{ name: string; category: string }>;
}

/** The kinds of place offered at setup. */
export const TEMPLATES: Template[] = [
	{
		key: 'high_school',
		label: 'High school media program',
		hint: 'Students borrow, teachers run the media room. Starts with cameras, audio, lighting and grip.',
		terms: { borrower: 'Student', borrowers: 'Students', staff: 'Teacher', room: 'Media room', booking: 'Checkout', bookings: 'Checkouts', gear: 'Gear' },
		categories: ['Cameras', 'Audio', 'Lighting', 'Grip', 'Accessories'],
		models: [
			{ name: 'Camcorder', category: 'Cameras' },
			{ name: 'Tripod', category: 'Grip' },
			{ name: 'Shotgun microphone', category: 'Audio' },
			{ name: 'Wireless lavalier kit', category: 'Audio' },
			{ name: 'LED light panel', category: 'Lighting' }
		]
	},
	{
		key: 'college',
		label: 'College or university program',
		hint: 'Students borrow, staff run the equipment room. Starts with cameras, lenses, audio, lighting and grip.',
		terms: { borrower: 'Student', borrowers: 'Students', staff: 'Staff', room: 'Equipment room', booking: 'Booking', bookings: 'Bookings', gear: 'Gear' },
		categories: ['Cameras', 'Lenses', 'Audio', 'Lighting', 'Grip', 'Accessories'],
		models: [
			{ name: 'Cinema camera', category: 'Cameras' },
			{ name: 'Zoom lens', category: 'Lenses' },
			{ name: 'Field recorder', category: 'Audio' },
			{ name: 'Boom pole', category: 'Audio' },
			{ name: 'C-stand', category: 'Grip' }
		]
	},
	{
		key: 'theater',
		label: 'Theater props and costumes',
		hint: 'Students and crews borrow props and costumes from the prop room for rehearsals and shows.',
		terms: { borrower: 'Student', borrowers: 'Students', staff: 'Staff', room: 'Prop room', booking: 'Pull', bookings: 'Pulls', gear: 'Props' },
		categories: ['Hand props', 'Furniture', 'Costumes', 'Hats and wigs', 'Set dressing'],
		models: [
			{ name: 'Rotary telephone', category: 'Hand props' },
			{ name: 'Oil lantern', category: 'Hand props' },
			{ name: 'Wooden chair', category: 'Furniture' },
			{ name: '1940s suit jacket', category: 'Costumes' },
			{ name: 'Bowler hat', category: 'Hats and wigs' }
		]
	},
	{
		key: 'music',
		label: 'Music program',
		hint: 'Students take instruments home to practice and to concerts. Starts with strings, brass, woodwinds and percussion.',
		terms: { borrower: 'Student', borrowers: 'Students', staff: 'Director', room: 'Instrument room', booking: 'Loan', bookings: 'Loans', gear: 'Instruments' },
		categories: ['Strings', 'Brass', 'Woodwinds', 'Percussion', 'Cases and stands'],
		models: [
			{ name: 'Violin 4/4', category: 'Strings' },
			{ name: 'Trumpet', category: 'Brass' },
			{ name: 'Clarinet', category: 'Woodwinds' },
			{ name: 'Snare drum kit', category: 'Percussion' },
			{ name: 'Music stand', category: 'Cases and stands' }
		]
	},
	{
		key: 'rental',
		label: 'Rental house',
		hint: 'Customers rent gear by the day from your shop. Starts with cameras, lenses, lighting and grip; add day rates with the Pricing plugin.',
		terms: { borrower: 'Customer', borrowers: 'Customers', staff: 'Staff', room: 'Shop', booking: 'Rental', bookings: 'Rentals', gear: 'Gear' },
		categories: ['Cameras', 'Lenses', 'Lighting', 'Grip', 'Audio', 'Power'],
		models: [
			{ name: 'Cinema camera body', category: 'Cameras' },
			{ name: 'Prime lens set', category: 'Lenses' },
			{ name: 'LED panel kit', category: 'Lighting' },
			{ name: 'C-stand', category: 'Grip' },
			{ name: 'V-mount battery', category: 'Power' }
		]
	},
	{
		key: 'library',
		label: 'Library or community program',
		hint: 'Members borrow from the library’s collection of things: cameras, tools, games and more.',
		terms: { borrower: 'Member', borrowers: 'Members', staff: 'Staff', room: 'Library', booking: 'Loan', bookings: 'Loans', gear: 'Items' },
		categories: ['Cameras and audio', 'Tools', 'Games', 'Technology', 'Outdoors'],
		models: [
			{ name: 'Digital camera', category: 'Cameras and audio' },
			{ name: 'Cordless drill', category: 'Tools' },
			{ name: 'Board game', category: 'Games' },
			{ name: 'Laptop', category: 'Technology' },
			{ name: 'Camping tent', category: 'Outdoors' }
		]
	},
	{
		key: 'empty',
		label: 'Start empty',
		hint: 'Neutral words (Borrower, Staff, Equipment room, Equipment) and nothing in the catalog yet. Change anything later in Settings.',
		terms: { borrower: 'Borrower', borrowers: 'Borrowers', staff: 'Staff', room: 'Equipment room', booking: 'Booking', bookings: 'Bookings', gear: 'Equipment' },
		categories: [],
		models: []
	}
];

/** The kind of place with this key, or undefined. */
export const templateFor = (key: string) => TEMPLATES.find((t) => t.key === key);

/** Who the program is for, from its first-run template: a school, a rental house, or other (a library, an empty
 *  start). Plugins' starter sets and the words some pages use follow it. */
export type Audience = 'school' | 'rental' | 'other';
/** School, rental house or other: which plugins and examples to show first. */
export const audienceOf = (template: string): Audience => (['high_school', 'college', 'theater', 'music'].includes(template) ? 'school' : template === 'rental' ? 'rental' : 'other');

/** First-run "What do you want to do?" ticks: each turns on one or two plugins once the program is made, so the menu
 *  starts with what this program came for. `for` says which kinds see it without opening the fold; every one stays a
 *  plugin that can be uninstalled from Settings → Plugins. `menu` is what it adds to the menu, for the preview. */
export interface Goal { id: string; label: string; hint: string; plugins: string[]; for: Audience[]; menu: string[] }
/** What a new program can tick under "What do you need?", and the plugins each one turns on. */
export const GOALS: Goal[] = [
	{
		id: 'classes', label: 'Classes and terms', hint: 'Import class rosters; a class’s students can borrow for it.',
		plugins: ['rosters', 'semesters'], for: ['school'], menu: ['Class rosters', 'Semesters']
	},
	{
		id: 'productions', label: 'Student productions', hint: 'Students send in a production; an instructor approves it before gear goes out.',
		plugins: ['productions'], for: ['school'], menu: ['Productions']
	},
	{ id: 'training', label: 'Training before borrowing', hint: 'Some gear goes out only to people trained on it.', plugins: ['certifications'], for: ['school'], menu: ['Certifications'] },
	{
		id: 'agreements', label: 'Signed agreements', hint: 'A borrowing agreement once a term, and a signature at the counter.',
		plugins: ['user-agreement', 'checkout-agreement'], for: ['school'], menu: []
	},
	{ id: 'rooms', label: 'Rooms and studios', hint: 'People book a studio or an edit suite like gear.', plugins: ['rooms'], for: ['school', 'other'], menu: ['Rooms'] },
	{ id: 'labs', label: 'Lab check-in', hint: 'People sign in and out of a computer lab at a screen by the door.', plugins: ['lab-checkin'], for: ['school', 'other'], menu: ['Labs'] },
	{ id: 'pricing', label: 'Prices and invoices', hint: 'Day rates, quotes and invoices, and your customers’ companies.', plugins: ['pricing', 'crm'], for: ['rental'], menu: ['Invoices', 'CRM'] },
	{ id: 'website', label: 'A website to rent from', hint: 'Customers see your gear and ask for it online.', plugins: ['storefront'], for: ['rental'], menu: ['Storefront'] },
	{
		id: 'repairs', label: 'Repairs and damage', hint: 'Log damage when gear comes back, and track repairs.',
		plugins: ['maintenance', 'incidents'], for: ['school', 'rental'], menu: ['Maintenance', 'Incidents']
	},
	{ id: 'reminders', label: 'Return reminders', hint: 'A note the day before something is due back.', plugins: ['reminders'], for: ['school', 'rental', 'other'], menu: [] }
];
/** What a template usually wants: shown first in the first run, the rest folded. Nothing is ticked for anyone. */
export const goalsFor = (template: string): string[] => GOALS.filter((g) => g.for.includes(audienceOf(template))).map((g) => g.id);
