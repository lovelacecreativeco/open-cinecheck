// What an API key can be allowed to do, and what a person needs for the same. Pure.
import type { ApiPerson, ApiRoute, ApiScope } from '../plugin-api.ts';

// `permission`: what a person signed in from an app needs for the same (opencinecheck.com/docs/settings/roles); without one, any staff member
// may, as they may open the page that shows it.
/** What a key can be ticked for in the core. */
export const SCOPES = [
	{ key: 'catalog:read', label: 'Read the catalog', hint: 'Models, items, kits, kit models and what is free for given dates.' },
	{ key: 'catalog:write', label: 'Add and change gear', hint: 'Models, items, kits, their labels and pictures. Not deleting.', permission: 'catalog' },
	{ key: 'catalog:remove', label: 'Delete gear', hint: 'Put in by mistake: only what never went out or was never booked.', permission: 'catalog' },
	{ key: 'details:read', label: 'Read value, purchase and other details', hint: 'What is kept on a model or item beyond the basics: value, purchase, your own fields and plugins’ fields.' },
	{ key: 'details:write', label: 'Set details', hint: 'Your own fields and plugins’ fields, on models, kit models and items. Value too: a lower one lowers a loss charge.', permission: 'catalog' },
	{ key: 'sheets:read', label: 'Export the catalog’s spreadsheets', hint: 'Categories, models, kits and items, everything at once.', permission: 'reports' },
	{ key: 'sheets:people', label: 'Export borrowers and bookings as spreadsheets', hint: 'Names, email addresses, phones and notes of everybody at once.', permission: 'settings' },
	{ key: 'bookings:read', label: 'Read bookings', hint: 'Bookings, their status, times and gear, and each day’s pickups and returns. Names and notes come only with “Read borrowers”.' },
	{ key: 'bookings:write', label: 'Make, change and cancel bookings', hint: 'Through the same checks as the booking page: availability and every plugin’s rules.', permission: 'bookings' },
	{ key: 'custody:write', label: 'Check gear out and in', hint: 'By label code, as the scan pages do: signatures, holds and training still apply.', permission: 'checkout' },
	{
		key: 'custody:backdate', label: 'Record a return at its earlier time',
		hint: 'For a program that kept scans while it was offline: up to 48 hours back, with a reason. It can undo a late return.',
		permission: 'backdate'
	},
	{ key: 'borrowers:read', label: 'Read borrowers', hint: 'Name, email, phone and group: what the borrowers list shows.', permission: 'borrowers' },
	{ key: 'borrowers:write', label: 'Add and change borrowers', hint: 'Name, email, phone and group.', permission: 'borrowers' },
	{
		key: 'borrowers:remove', label: 'Remove borrowers’ details',
		hint: 'For good: for a program that answers somebody who asks to be forgotten. Their bookings stay, without the name.',
		permission: 'settings'
	},
	{ key: 'pictures:sites', label: 'Choose the sites pictures may come from', hint: 'The list this server fetches pictures from when it is given a link to one.', permission: 'settings' },
	{ key: 'emails:read', label: 'Read the email log', hint: 'Who was emailed, the subject and whether it went, never the words. And the automatic emails, with their words.', permission: 'settings' },
	{ key: 'emails:write', label: 'Change automatic emails', hint: 'Turn each on or off and change its words. Send a failed email again, or stop one that is waiting.', permission: 'settings' },
	{ key: 'activity:read', label: 'Read the activity record', hint: 'Who did what and when, in words. Borrowers’ names come only with “Read borrowers”.', permission: 'settings' },
	{ key: 'staff:read', label: 'Read who is on the staff', hint: 'Names and roles, to choose somebody by. Never an email address.' },
	{
		key: 'setup:suggest', label: 'Suggest settings',
		hint: 'Read how the program is set up (never a password or key) and suggest changes. Nothing changes until you apply it under Settings → Set-up guide.',
		permission: 'settings'
	}
] as const satisfies readonly ApiScope[];
/** One of them. */
export type Scope = (typeof SCOPES)[number]['key'];

/**
 * What a member of staff may do through an operation: what their role gives, by the same rules as on the pages.
 * @param person Who.
 * @param scopes Every scope there is now.
 * @returns `may` for one scope inside an operation, `mayUse` for a whole one.
 */
export function rightsOf(person: ApiPerson, scopes: readonly ApiScope[]): { may(scope: string): boolean; mayUse(r: Pick<ApiRoute, 'scope' | 'permission' | 'visitor'>): boolean } {
	const may = (scope: string) => { const s = scopes.find((x) => x.key === scope); return !!s && (s.permission === undefined || person.can(s.permission)); };
	return { may, mayUse: (r) => r.visitor !== 'only' && (r.permission !== undefined ? person.can(r.permission) : r.scope === null || r.scope === 'any' || may(r.scope)) };
}
