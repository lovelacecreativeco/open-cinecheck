// Starter sets (Settings → Plugins, and the first run's "Start with" question): plugins that work well together for one
// kind of program, installed with one press. Each stays its own plugin: any can be uninstalled afterwards, and each
// works without the others (opencinecheck.com/docs/developers/notes/plugin-crossings).
/** `kind`: the kind of program it is for (src/lib/templates.ts audienceOf): Settings → Plugins puts that kind's sets
 *  first and folds the others away. `settings`: values a set chooses for a plugin it installs, applied only while that
 *  setting was never saved (the School set has the class's instructor approve productions, since it installs Class
 *  rosters with them). `next`: the first things to do once the set is on, shown after it installs; a step about one plugin (`plugin`) shows
 *  only when this press installed it, so a second set doesn't repeat steps already done. */
export interface PluginSet {
	id: string; name: string; line: string; plugins: string[]; kind: 'school' | 'rental'; settings?: Record<string, Record<string, string>>;
	next?: Array<{ label: string; href: string; plugin?: string }>
}

const SCHOOL = [
	'rosters', 'semesters', 'productions', 'certifications', 'user-agreement', 'checkout-agreement', 'holds', 'reminders', 'lab-checkin',
	'rooms', 'insights', 'dashboards', 'counter-screen'
];

const SCHOOL_SETTINGS = { productions: { approvers: 'instructor' } };
const SCHOOL_NEXT = [
	{ label: 'Import a class roster', href: '/admin/p/rosters', plugin: 'rosters' },
	{ label: 'Pick the production questions', href: '/admin/p/productions/form', plugin: 'productions' },
	{ label: 'Choose who approves productions', href: '/admin/settings/plugins/productions', plugin: 'productions' }
];

/** The starter sets offered at setup and on Settings → Plugins, each a list of plugins that work well together. */
export const PLUGIN_SETS: PluginSet[] = [
	{ id: 'school', name: 'School', line: 'Classes and terms, productions, training, agreements, labs and rooms.', plugins: SCHOOL, kind: 'school', settings: SCHOOL_SETTINGS, next: SCHOOL_NEXT },
	{
		id: 'school-staff', name: 'School with student staff',
		line: 'The School set, plus student workers, their hours and a staffing schedule.',
		plugins: [...SCHOOL, 'student-workers', 'time-tracking', 'staffing'], kind: 'school', settings: SCHOOL_SETTINGS, next: SCHOOL_NEXT
	},
	{
		id: 'rental', name: 'Rental house', line: 'Prices and invoices, customers and companies, a website, insurance, jobs and subrentals.',
		plugins: ['pricing', 'packages', 'crm', 'storefront', 'portal', 'insurance', 'projects', 'supply', 'reminders', 'calendar', 'waitlist', 'incidents', 'maintenance', 'insights', 'dashboards'],
		kind: 'rental'
	}
];

/** On a demo server (opencinecheck.com/docs/hosting/demo), what a sample program has on top of its set, so that a visitor sees more of what there is. */
export const DEMO_PLUGINS: Record<PluginSet['kind'], string[]> = {
	rental: ['profit', 'booking-time', 'vehicles', 'crew', 'tasks', 'counter-screen', 'kiosks', 'notify', 'workflows'],
	school: ['calendar', 'incidents', 'maintenance', 'kiosks', 'tasks', 'notify', 'workflows']
};
/** Choices of those plugins that a place would make in its first week. */
export const DEMO_SETTINGS: Record<string, Record<string, string>> = { 'booking-time': { guess_min: '45' } };
/** Of a set, what goes on once the sample's bookings are made: they ask for a signature before gear goes out. */
export const DEMO_LATER = ['checkout-agreement', 'user-agreement'];
/** Of those, what stays off: it would stop every booking until the borrower has signed, and a visitor came to book something. */
export const DEMO_WITHOUT = ['user-agreement'];
const LOOK = {
	today: { label: 'Home: what goes out, what is late', href: '/admin' }, labels: { label: 'Labels, and the designer', href: '/admin/labels' },
	all: { label: 'Everything that can be switched on or off', href: '/admin/settings/plugins' }
};
/** What a visitor is pointed to first. */
export const DEMO_TRY: Record<PluginSet['kind'], Array<{ label: string; href: string }>> = {
	rental: [
		LOOK.today, { label: 'Rentals: open one, scan its gear out by its number', href: '/admin/bookings' },
		{ label: 'What each rental earns', href: '/admin/p/profit' }, LOOK.labels, LOOK.all
	],
	school: [
		LOOK.today, { label: 'Bookings: open one, scan its gear out by its number', href: '/admin/bookings' },
		{ label: 'Students and their training', href: '/admin/borrowers' }, LOOK.labels, LOOK.all
	]
};
