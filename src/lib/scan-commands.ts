// Counter commands (src/lib/guides/counter.md): codes on a printed card that do something instead of naming gear, so
// somebody with a scanner in one hand never reaches for the screen. Letters only: every scanner types those the same,
// whatever keyboard it thinks it is. All start with GO and are longer than a label's code, so none is ever a label.

/** One code on the card. */
export interface ScanCommand { code: string; label: string; says: string; href: string }

/** Undo has no page of its own: the last check-in of whoever scans it. */
export const UNDO = 'GOUNDOLAST';
/** What a command's code looks like, a plugin's too. */
export const COMMAND_SHAPE = /^GO[A-Z]{5,18}$/;

/** The program's own commands. Plugins add theirs with `scanCommands`. */
export const COMMANDS: readonly ScanCommand[] = [
	{ code: 'GOCHECKIN', label: 'Check in', says: 'Opens Scan: what you scan next is checked in.', href: '/admin/scan' },
	{ code: 'GOLOOKUP', label: 'Just look it up', says: 'What you scan next opens its page. Nothing is checked in.', href: '/admin/scan?look=1' },
	{ code: UNDO, label: 'Undo the last check-in', says: 'Your last one, within 10 minutes: it wasn’t back after all.', href: '/admin/scan' },
	{ code: 'GONEWBOOKING', label: 'New booking', says: 'Opens the form for a new booking.', href: '/admin/bookings/new' },
	{ code: 'GOTODAY', label: 'Home', says: 'Opens Home.', href: '/admin' }
];
