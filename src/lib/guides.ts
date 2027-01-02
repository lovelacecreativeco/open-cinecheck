// The guides of src/lib/guides, read inside the app under Education: which there are, and which plugin brings one in.

/** A guide: its file in src/lib/guides, its name in the menu, and what somebody finds there. */
export interface Guide { id: string; label: string; icon: string; about: string }
/** Every guide, in reading order. A test checks that each file is there and none is left out. */
export const GUIDES: readonly Guide[] = [
	{ id: 'getting-started', label: 'Getting started', icon: 'star', about: 'From an empty program to the first item scanned out.' },
	{ id: 'counter', label: 'The counter', icon: 'scan', about: 'Booking ahead, handing over, taking gear back, late gear.' },
	{ id: 'catalog', label: 'The catalog', icon: 'gear', about: 'Models, items, kits, counted stock, labels and spreadsheets.' },
	{ id: 'people', label: 'People', icon: 'people', about: 'Who borrows, what they may take, holds and agreements.' },
	{ id: 'care', label: 'Looking after gear', icon: 'safety', about: 'Maintenance, damage, service, audits and what is owed.' },
	{ id: 'rental', label: 'Rental houses', icon: 'receipt', about: 'Prices, quotes, invoices, contracts, subrentals.' },
	{ id: 'school', label: 'Schools', icon: 'book', about: 'Classes, productions, training, labs and student workers.' },
	{ id: 'website', label: 'Your website', icon: 'home', about: 'The home page, the shop and customers’ own accounts.' },
	{ id: 'team', label: 'Your team', icon: 'who', about: 'Staff, roles, shifts, the time clock and notes between shifts.' },
	{ id: 'workflows', label: 'Workflows', icon: 'flow', about: 'When something happens, do something: your first one, one of your own.' },
	{ id: 'reports', label: 'Reports', icon: 'chart', about: 'What the numbers say, dashboards and what to send by email.' },
	{ id: 'settings', label: 'Settings', icon: 'settings', about: 'Your name, colors, words, rules, email and backups.' },
	{ id: 'connections', label: 'Connections', icon: 'plug', about: 'Email, sign-in, chat, calendars, payments and the API.' },
	{ id: 'plugins', label: 'Every plugin', icon: 'bolt', about: 'One line on each, and what it adds.' }
];
