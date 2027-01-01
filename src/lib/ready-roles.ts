// Ready-made roles to start from: offered at setup and under Settings → Roles. Once made, one is a role like any other, to
// change or remove. Plain data; what each permission means is in permissions.ts, and a test checks that each one exists.
import type { Audience } from './templates.ts';

/** A role to start from. `use` and `admin` name plugins; `all` is every plugin's own pages. */
export interface ReadyRole {
	key: string; name: string; line: string; for: Audience[];
	/** Counts as a manager when setup asks who needs a second step. */
	manages?: boolean;
	core: string[]; use: string[] | 'all'; admin?: string[];
	/** Permissions a plugin names itself. */
	more?: string[];
}

/** For everybody who works on bookings: their own day, and the timer on a booking. */
const DAILY = ['tasks', 'shift-notes', 'notify', 'time-tracking', 'staffing', 'booking-time', 'crew'];
/** What borrowers sign before gear goes out: whoever hands gear out has these. */
const SIGNED = ['checkout-agreement', 'user-agreement'];
const COUNTER = ['quick-checkout', 'walk-in', 'calendar', 'waitlist', 'handoff', 'counter-screen', 'tags', 'packages', 'holds', 'hours', 'morning-list', ...SIGNED, 'reminders', 'keywords'];
const FLOOR = ['maintenance', 'audits', 'incidents', 'vehicles', 'label-stocks', 'supply', 'rooms', 'kiosks', 'picture-search', 'long-loans'];
const RUNS = ['bookings', 'allow_once', 'checkout', 'checkin', 'backdate', 'catalog', 'labels', 'borrowers', 'reports', 'settings.see'];
const RENTAL: Audience[] = ['rental'], SCHOOL: Audience[] = ['school'], EVERYONE: Audience[] = ['rental', 'school', 'other'];

/** All of them, in the order they are offered. */
export const READY_ROLES: ReadyRole[] = [
	{
		key: 'manager', name: 'Manager', line: 'Runs the place day to day, and sees margins and pay. Everything but settings and who has which role.', for: EVERYONE, manages: true, core: RUNS, use: 'all',
		admin: ['pricing', 'crm', 'projects', 'staffing', 'time-tracking', 'supply', 'incidents', 'maintenance', 'audits', 'vehicles', 'tasks', 'certifications', 'crew'],
		more: ['profit.use', 'booking-time.costs', 'crew.costs', 'productions.approve']
	},
	{
		key: 'warehouse', name: 'Warehouse Manager', line: 'The gear and the people who handle it: stock, prep, returns, repairs, vehicles and the schedule. No prices.', for: RENTAL, manages: true,
		core: RUNS, use: [...DAILY, ...COUNTER, ...FLOOR, 'projects', 'insights', 'dashboards', 'certifications'], admin: ['maintenance', 'audits', 'incidents', 'vehicles', 'label-stocks', 'staffing', 'time-tracking', 'tags', 'crew']
	},
	{
		key: 'rep', name: 'Business Rep', line: 'Customers and what they ask for: quotes, deals, emails and bookings. Doesn’t scan gear.', for: RENTAL,
		core: ['bookings', 'borrowers', 'reports'], use: ['crm', 'mailbox', 'group-email', 'pricing', 'packages', 'projects', 'calendar', 'waitlist', 'insurance', 'storefront', 'portal', 'assistant', 'keywords', 'tasks', 'notify', 'dashboards']
	},
	{
		key: 'counter', name: 'Counter', line: 'Books, hands gear out, takes it back and takes payments.', for: ['rental', 'other'],
		core: ['bookings', 'checkout', 'checkin', 'labels', 'borrowers'], use: [...DAILY, ...COUNTER, 'pricing', 'insurance', 'incidents']
	},
	{
		key: 'prep', name: 'Prep Tech', line: 'Pulls, checks and packs what goes out, and puts back what comes in.', for: RENTAL,
		core: ['checkout', 'checkin', 'labels'], use: [...DAILY, ...SIGNED, 'calendar', 'handoff', 'morning-list', 'tags', 'packages', 'projects', 'vehicles', 'incidents', 'maintenance']
	},
	{
		key: 'maintenance', name: 'Maintenance Tech', line: 'Repairs: takes gear out of service, writes down what was done and puts it back.', for: RENTAL,
		core: ['checkin', 'catalog', 'labels'], use: [...DAILY, 'maintenance', 'incidents', 'supply', 'audits', 'tags'], admin: ['maintenance', 'incidents']
	},
	{
		key: 'qa', name: 'QA Tech', line: 'Checks gear as it comes back, reports damage and counts the shelves.', for: RENTAL,
		core: ['checkin', 'labels'], use: [...DAILY, 'maintenance', 'incidents', 'audits', 'tags', 'morning-list']
	},
	{
		key: 'driver', name: 'Driver', line: 'Deliveries and pickups: the vehicles, the day’s list, and scanning gear in and out on the way.', for: RENTAL,
		core: ['checkout', 'checkin'], use: [...DAILY, ...SIGNED, 'calendar', 'handoff', 'vehicles', 'projects']
	},
	{
		key: 'purchasing', name: 'Purchasing', line: 'Suppliers, purchase orders and their bills, and adding what was bought.', for: RENTAL,
		core: ['catalog', 'labels', 'reports'], use: ['supply', 'maintenance', 'tasks', 'notify', 'dashboards'], admin: ['supply']
	},
	{
		key: 'accounting', name: 'Accounting', line: 'Invoices, payments, bills, hours, pay and what each booking earns. Doesn’t touch gear.', for: RENTAL,
		core: ['borrowers', 'reports'], use: ['pricing', 'supply', 'insurance', 'stripe', 'paypal', 'crm', 'projects', 'time-tracking', 'booking-time', 'tasks', 'notify', 'dashboards', 'insights'],
		admin: ['pricing', 'supply', 'time-tracking'], more: ['profit.use', 'booking-time.costs']
	},
	{
		key: 'marketing', name: 'Marketing', line: 'The gear on the shop, its pictures and words, and emails to customers.', for: RENTAL,
		core: ['catalog', 'borrowers', 'reports'], use: ['storefront', 'group-email', 'crm', 'picture-search', 'packages', 'keywords', 'tasks', 'notify', 'dashboards', 'insights'], admin: ['storefront', 'group-email']
	},
	{
		key: 'hr', name: 'Human Resources', line: 'The team’s schedule, hours, time off, training and pay. Changes no gear and no customers.', for: RENTAL,
		core: [], use: ['staffing', 'time-tracking', 'certifications', 'booking-time', 'tasks', 'notify'], admin: ['staffing', 'time-tracking', 'certifications'], more: ['booking-time.costs']
	},
	{
		key: 'teacher', name: 'Teacher', line: 'Books for a class, sees their students and approves what productions ask for.', for: SCHOOL,
		core: ['bookings', 'borrowers', 'reports'], use: ['calendar', 'rosters', 'semesters', 'productions', 'packages', 'certifications', 'waitlist', 'rooms', 'assistant', 'tasks', 'notify'], more: ['productions.approve']
	},
	{
		key: 'lab_tech', name: 'Lab Tech', line: 'Runs the equipment room: gear, bookings, repairs, labels and the people behind the counter.', for: SCHOOL, manages: true,
		core: RUNS, use: [...DAILY, ...COUNTER, ...FLOOR, 'lab-checkin', 'student-workers', 'rosters', 'semesters', 'productions', 'certifications', 'insights', 'dashboards'], admin: ['maintenance', 'audits', 'incidents', 'student-workers', 'lab-checkin', 'staffing', 'time-tracking']
	},
	{
		key: 'student_worker', name: 'Student Worker', line: 'Hands gear out and takes it back. No settings, and no editing the catalog.', for: SCHOOL,
		core: ['checkout', 'checkin', 'labels'], use: [...DAILY, ...SIGNED, 'quick-checkout', 'walk-in', 'lab-checkin', 'student-workers', 'calendar', 'handoff', 'tags', 'counter-screen', 'morning-list']
	},
	{ key: 'view', name: 'View only', line: 'Looks things up and reads reports. Changes nothing in bookings or gear.', for: EVERYONE, core: ['reports'], use: ['calendar', 'dashboards', 'insights'] }
];

/** The ready-made roles for this kind of place first, then the others. */
export const readyRolesFor = (kind: Audience): { first: ReadyRole[]; rest: ReadyRole[] } =>
	({ first: READY_ROLES.filter((x) => x.for.includes(kind)), rest: READY_ROLES.filter((x) => !x.for.includes(kind)) });

/**
 * Every permission a ready-made role gives, of plugins that aren't installed too: installing one later brings its pages.
 * @param plain What each plugin gives the built-in Staff role (`<id>.use` and the like), for a role that has them all.
 */
export const readyPermissions = (x: ReadyRole, plain: readonly string[]): string[] =>
	[...new Set([...x.core, ...(x.use === 'all' ? plain : x.use.map((p) => `${p}.use`)), ...(x.admin ?? []).map((p) => `${p}.admin`), ...(x.more ?? [])])];
