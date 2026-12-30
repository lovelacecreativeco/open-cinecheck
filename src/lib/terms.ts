// Wording is data: every word for people and places comes from here, filled from the template and Settings.

/**
 * The words the program uses for people, bookings and places, so a school reads "Student" and a rental house
 * "Customer".
 */
export interface Terms {
	borrower: string; // "Student"
	borrowers: string; // "Students"
	staff: string; // "Teacher"
	room: string; // "Media room"
	booking: string; // "Booking"
	bookings: string;
	/** What the program lends, as one word for all of it: "Gear", "Equipment", "Props", "Instruments". Used like
	 * "gear": a mass or plural noun, so sentences that use it never say "is" or "this" before it. */
	gear: string;
}

/** The words when nobody has chosen any. */
export const DEFAULT_TERMS: Terms = {
	borrower: 'Borrower',
	borrowers: 'Borrowers',
	staff: 'Staff',
	room: 'Equipment room',
	booking: 'Booking',
	bookings: 'Bookings',
	gear: 'Gear'
};

/** What each word stands for, as Settings asks for it. */
export const TERM_LABELS: Record<keyof Terms, string> = {
	borrower: 'A person who takes gear (one)',
	borrowers: 'People who take gear (more than one)',
	staff: 'The people who run the counter',
	room: 'Where the gear lives',
	booking: 'A booking (one)',
	bookings: 'Bookings (more than one)',
	gear: 'What you lend, as one word for all of it'
};

/** The program's words from a stored setting or a form, with the default for each one that is missing or empty. */
export function cleanTerms(raw: unknown): Terms {
	const t = { ...DEFAULT_TERMS };
	if (raw && typeof raw === 'object') {
		for (const k of Object.keys(DEFAULT_TERMS) as (keyof Terms)[]) {
			const v = (raw as Record<string, unknown>)[k];
			if (typeof v === 'string' && v.trim() && v.trim().length <= 40) t[k] = v.trim();
		}
	}
	return t;
}

/** Lower-case a term for use inside a sentence ("a student"), unless it looks like a name (all caps). */
export const lower = (s: string) => (s === s.toUpperCase() ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** A setting's label inside a sentence ("Needs its client ID"): names keep their capital ("its Slack webhook address", "its API key"). */
export const lowerLabel = (s: string) => (/^[A-Z][a-z]/.test(s) && !/^(Slack|Teams|Google|Microsoft|Stripe|PayPal|Postmark|Emailit)\b/.test(s) ? lower(s) : s);

/** Custody messages are written with "booking"; this puts the program's own word in (wording is data). */
export function sayTerms(message: string, t: Pick<Terms, 'booking' | 'bookings'> & Partial<Pick<Terms, 'gear'>>): string {
	const g = t.gear ?? 'Gear';
	return message
		.replace(/\bgear\b/g, lower(g))
		.replace(/\bGear\b/g, g)
		.replace(/\bbookings\b/g, lower(t.bookings))
		.replace(/\bbooking\b/g, lower(t.booking))
		.replace(/\bBookings\b/g, t.bookings)
		.replace(/\bBooking\b/g, t.booking);
}

/** Ready words for what a program lends (Settings suggests them; any word of up to 40 characters works). */
export const GEAR_WORDS = ['Gear', 'Equipment', 'Props', 'Instruments', 'Costumes', 'Supplies', 'Tools', 'Kits'];

/** Our own wording in the site's words: booking, borrower and gear (each case, one or many) become the program's
 *  terms, "a booking’s" included. Never used on what an administrator typed. Two words that come out the same
 *  ("customers and customers") are said once. */
export function siteWords(text: string, t: Partial<Record<keyof Terms, string>>): string {
	const w = (k: keyof Terms, d: string) => (typeof t[k] === 'string' && t[k] ? t[k] : d);
	// A word only, never part of a code or address ("booking.created", "/admin/bookings/12", "borrower_id").
	const word = (s: string) => new RegExp(`(?<![\\w./{-])${s}(?![\\w/}-]|[._]\\w)`, 'g');
	const swaps: Array<[RegExp, string]> = [];
	for (const [k, d] of [['borrowers', 'Borrowers'], ['borrower', 'Borrower'], ['bookings', 'Bookings'], ['booking', 'Booking'], ['gear', 'Gear']] as Array<[keyof Terms, string]>) {
		swaps.push([word(d), w(k, d)], [word(d.toLowerCase()), lower(w(k, d))]);
	}
	const out = swaps.reduce((s, [re, to]) => s.replace(re, to), text);
	if (out === text) return out;
	// Only our own words said twice: somebody's "goes on and on" stays as they wrote it.
	const ours = new Set(swaps.map(([, to]) => to.toLowerCase()));
	return out.replace(/\b([A-Za-z]+) (and|or) \1\b/gi, (all, one: string) => (ours.has(one.toLowerCase()) ? one : all));
}

/** A plugin's menu label may name the site's words in braces: "{borrower} portal" reads "Student portal" at a school. */
export const fillTerms = (s: string, t: Partial<Record<keyof Terms, string>>) =>
	s.replace(/\{(borrower|borrowers|booking|bookings|gear|room|staff)\}/g, (_, k: keyof Terms) => t[k] || DEFAULT_TERMS[k]);

/** The verb for taking gear: a rental house rents, everyone else borrows. */
export const takeVerb = (t: Partial<Record<keyof Terms, string>>) => (/^rental/i.test(t.booking ?? '') ? 'rent' : 'borrow');

/** The borrower's group field: a class at a school, a company at a rental house, a group anywhere else. */
export const groupLabel = (t: Partial<Record<keyof Terms, string>>) => (/^student/i.test(t.borrower ?? '') ? 'Class or group' : /^customer/i.test(t.borrower ?? '') ? 'Company or group' : 'Group');
