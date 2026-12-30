// The core’s automatic emails as an administrator sees them: when each goes, to whom, and its first wording.
// What sends one is elsewhere (auto-emails.ts, booking-emails.ts, password-links.ts, trouble-email.ts).
import type { AutoEmail } from '../plugin-api.ts';

const HOLES: AutoEmail['placeholders'] = [
	{ key: 'borrower', label: 'their name' }, { key: 'booking', label: 'its number' }, { key: 'pickup', label: 'the pick-up time' }, { key: 'return', label: 'the return time' }, {
		key: 'items', label: 'what is booked, a line each'
	}
];
/** The core's emails about a booking that changed. */
const BOOKING_EMAILS: AutoEmail[] = [
	{
		key: 'booking_changed', label: 'Booking changed', when: 'A booking’s times or gear are changed before it is picked up, or its return time after', to: 'The borrower', on: false, event: 'booking.changed',
		subject: 'Booking #{{booking}} has changed', body: 'Hi {{borrower}},\n\nYour booking #{{booking}} was changed. This is how it is now:\n\nPick up: {{pickup}}\nReturn by: {{return}}\n\n{{items}}\n\nIf anything is wrong, reply to this email.', placeholders: HOLES
	},
	{
		key: 'booking_cancelled', label: 'Booking cancelled', when: 'A booking is cancelled', to: 'The borrower', on: false, event: 'booking.cancelled',
		subject: 'Booking #{{booking}} is cancelled', body: 'Hi {{borrower}},\n\nYour booking #{{booking}} for {{pickup}} is cancelled, so nothing is kept for you.\n\n{{items}}\n\nIf you still need it, reply to this email.', placeholders: HOLES
	},
	{
		key: 'booking_passed_on', label: 'Booking passed to someone', when: 'A booking is passed to another borrower', to: 'The borrower who has it now', on: false, event: 'booking.changed',
		subject: 'Booking #{{booking}} is yours now', body: 'Hi {{borrower}},\n\nBooking #{{booking}} was passed to you. You look after this gear and bring it back:\n\n{{items}}\n\nPick up: {{pickup}}\nReturn by: {{return}}\n\nIf this isn’t right, reply to this email.', placeholders: HOLES
	},
	{
		key: 'booking_ready', label: 'Ready to pick up', when: 'All of a booking’s gear is set aside before its pickup', to: 'The borrower', on: false, event: 'booking.ready',
		subject: 'Your gear is ready: booking #{{booking}}', body: 'Hi {{borrower}},\n\nEverything on your booking #{{booking}} is ready for you.\n\n{{items}}\n\nPick up: {{pickup}}\nReturn by: {{return}}', placeholders: HOLES
	}
];
/** The email with the link in it (Settings → Email → Automatic emails). */
const PASSWORD_EMAIL: AutoEmail = {
	key: 'choose_password', group: 'Staff', label: 'Choose a password', when: 'Someone on the staff is given a link to choose their password', to: 'That person',
	subject: 'Choose your password for {{business}}',
	body: 'Hi {{name}},\n\nChoose your password for {{business}} here:\n{{link}}\n\nThe link works once, until {{until}}. After that, ask for a new one.\n\nIf you don’t work there, ignore this email.',
	placeholders: [{ key: 'link', label: 'the link (leave it in: without it the email is no use)' }, { key: 'name', label: 'their name' }, { key: 'until', label: 'when it stops working' }]
};

/** Somebody's second step changed: they hear of it, in case it wasn't them. */
const STEP_EMAIL: AutoEmail = {
	key: 'second_step', group: 'Staff', label: 'Second step changed', when: 'Somebody on the staff adds or loses a passkey or an authenticator app', to: 'That person', event: 'staff.second_step_changed',
	subject: 'How you sign in to {{business}} has changed',
	body: 'Hi {{name}},\n\n{{what}}.\n\nIf that was you, there is nothing to do. If it wasn’t, change your password now and tell an administrator.',
	placeholders: [{ key: 'name', label: 'their name' }, { key: 'what', label: 'what changed' }]
};

/** The core's own. Their ids start with `core.`; a plugin's with the plugin's id. */
export const CORE_EMAILS: AutoEmail[] = [
	{
		key: 'booking_made', label: 'Booking made', when: 'A booking is made for someone', to: 'The borrower', on: false, setting: 'email_booking_notice', event: 'booking.created',
		subject: 'Booking #{{booking}}: {{pickup}}',
		body: 'Hi {{borrower}},\n\nYour booking #{{booking}} is made.\n\nPick up: {{pickup}}\nReturn by: {{return}}\n\n{{items}}\n\nIf anything is wrong, reply to this email.',
		placeholders: [
			{ key: 'borrower', label: 'their name' }, { key: 'booking', label: 'its number' }, { key: 'pickup', label: 'the pick-up time' },
			{ key: 'return', label: 'the return time' }, { key: 'items', label: 'what is booked, a line each' }
		]
	},
	...BOOKING_EMAILS,
	PASSWORD_EMAIL,
	STEP_EMAIL,
	{
		// Sent by trouble-email.ts.
		key: 'system_trouble', group: 'Staff', label: 'Something stopped working', when: 'A part of the program (a backup, a background job) has been failing for 15 minutes', to: 'Every administrator', on: false,
		subject: '{{business}}: {{what}} isn’t working',
		body: '{{what}} has not been working since {{since}}.\n\n{{says}}\n\nSystem status says what to do: {{link}}\n\nYou get one email each time something stops, not one a day.',
		placeholders: [
			{ key: 'what', label: 'which part' }, { key: 'says', label: 'what System status says about it' },
			{ key: 'since', label: 'since when' }, { key: 'link', label: 'the address of System status' }
		]
	}
];
