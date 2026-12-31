// Settings → Activity: the audit log in words. Pure: what each recorded action is called, which heading it is under and
// where its record is. What the log keeps besides (numbers and keys) is never shown raw.
import { EARLIER_REASONS } from './earlier.ts';
import { whenText } from './format.ts';

/**
 * What Settings → Activity can be narrowed to, in the order the menu shows it. A kind stands for many actions, so a
 * new action only has to join one.
 */
export const KINDS = [
	{ key: 'scans', label: 'Gear out and back' },
	{ key: 'bookings', label: 'Bookings' },
	{ key: 'catalog', label: 'The catalog' },
	{ key: 'people', label: 'People and sign-ins' },
	{ key: 'settings', label: 'Settings and plugins' },
	{ key: 'other', label: 'Everything else' },
	{ key: 'all', label: 'Everything, sign-ins too' }
] as const;
/** One of the kinds above, as it stands in the page's address. */
export type KindKey = (typeof KINDS)[number]['key'];

const SCANS = ['scan_out', 'scan_in', 'scan_in_undone', 'count_out', 'count_back', 'marked_back_by_hand', 'kit_back_unscanned'] as const;
/** Which entities each heading holds; the scans above are their own heading whatever they are on. */
const ENTITIES: Record<Exclude<KindKey, 'scans' | 'other' | 'all'>, readonly string[]> = {
	bookings: ['booking', 'waitlist'],
	catalog: ['item', 'items', 'kit', 'kit_model', 'model', 'location', 'labels', 'label_design', 'sheet', 'import'],
	people: ['borrower', 'borrower_group', 'staff', 'role'],
	settings: ['settings', 'program', 'plugin', 'numbering', 'custom_field', 'rule', 'api_key', 'webhook', 'setup_proposal', 'kiosk', 'dashboard', 'auto_email', 'email']
};
/** The actions that move gear. Kept apart from the others because a scan is what an administrator looks for most. */
export const scanActions: readonly string[] = SCANS;
/**
 * The kinds of record a filter covers.
 * @param k The kind as it came from the address, so anything: an unknown one covers nothing.
 */
export const entitiesOf = (k: string): readonly string[] => (Object.hasOwn(ENTITIES, k) ? ENTITIES[k as keyof typeof ENTITIES] : []);
/** Every kind of record one of the filters names. "Everything else" is what is not in here. */
export const namedEntities: readonly string[] = Object.values(ENTITIES).flat();

const WORDS: Record<string, string> = {
	scan_out: 'Scanned an item out', scan_in: 'Scanned an item back', scan_in_undone: 'Undid a scan: the item is still out', count_out: 'Counted gear out', count_back: 'Counted gear back',
	marked_back_by_hand: 'Marked an item back by hand', kit_back_unscanned: 'Checked a whole kit in without scanning it', booking_dropped_off: 'Marked gear as dropped off, not scanned yet', long_loan_seen: 'Saw the gear of a long loan', long_loan_answered: 'Somebody answered “Still have it?”', booking_not_dropped_off: 'Said gear wasn’t dropped off after all',
	booking_created: 'Made a booking', booking_cancelled: 'Cancelled a booking', booking_reopened: 'Put a cancelled booking back', gear_set_aside: 'Set gear aside for a booking', set_aside_taken: 'Took gear that was set aside for another booking', booking_ready: 'Got everything on a booking ready', api_set_aside: 'Set gear aside for a booking (another program)', api_put_back: 'Took gear off what was set aside (another program)', booking_closed: 'Closed a booking', booking_line_set: 'Changed what is booked', booking_return_changed: 'Changed the return time', booking_note: 'Changed a booking’s note',
	booking_pickup_changed: 'Changed the pickup time', booking_allowed_once: 'Allowed a refused checkout once', booking_refused: 'A checkout was refused', booking_short: 'A checkout became short of gear', booking_short_soon: 'A checkout that is short of gear is picked up within a day',
	booking_short_over: 'A checkout that was short has enough gear again', booking_dropped_empty: 'An empty checkout was dropped',
	booking_transferred: 'Gear was handed to someone else', booking_part_given: 'Some of the gear was handed to someone else', booking_released_no_show: 'Let a booking go: nobody came',
	items_added: 'Added items', item_saved: 'Changed an item', items_bulk: 'Changed several items', items_retired: 'Retired items', item_replaced: 'Put a new item in place of an old one', items_moved: 'Moved items to another model', model_created: 'Added a model', model_saved: 'Changed a model', models_bulk: 'Changed several models',
	kit_created: 'Made a kit', kit_broken_up: 'Took a kit apart', kit_item_added: 'Put an item in a kit', kit_item_removed: 'Took an item out of a kit', kit_contents: 'Changed what a kit should hold', models_combined: 'Combined two models', kit_models_combined: 'Combined two kit models', kit_status: 'Changed a kit’s status', kit_location: 'Moved a kit to another location', kit_codes: 'Changed a kit’s other codes', code_added: 'Added a code or a tag', code_removed: 'Took off a code or a tag', stock_set: 'Set counted stock', stock_added: 'Added counted stock', gear_imported: 'Imported gear', sheet_imported: 'Imported a spreadsheet', sheet_exported: 'Exported a spreadsheet',
	sheet_import_undone: 'Undid an import', labels_printed: 'Printed labels', labels_blank: 'Made blank labels', labels_blank_dropped: 'Threw blank labels away', labels_reprinted: 'Printed labels again', keep_rules: 'Changed how long records are kept', picture_sites_changed: 'Changed which sites pictures may come from', person_forgotten: 'Took a person’s details off', old_records_removed: 'Removed old records', labels_queued: 'Put labels on the print list', label_design_saved: 'Saved a label design', label_design_removed: 'Deleted a label design', labels_dropped: 'Took labels off the print list', location_moved: 'Moved a location in the walking order', api_location_moved: 'An app or program moved a location',
	borrower_created: 'Added a person', borrower_saved: 'Changed a person’s details', borrowers_merged: 'Merged two records of one person', borrowers_bulk: 'Changed several people', student_id_set: 'Set a student ID', student_id_cleared: 'Removed a student ID',
	staff_work_moved: 'Gave on what somebody who left still held', signin: 'Signed in', password_link: 'Made a link to choose a password', password_chosen: 'Chose a password by link', signin_refused: 'A sign-in was refused', signed_out_elsewhere: 'Signed out other devices', app_connected: 'Connected a phone or app', app_signed_out: 'Signed out a phone or app', api_checked_out: 'An app or program checked gear out', api_checked_in: 'An app or program checked gear in', staff_added: 'Added someone to the counter', staff_removed: 'Removed someone from the counter', staff_renamed: 'Changed their own name', staff_role_changed: 'Changed someone’s role', password_changed: 'Changed a password', second_step_added: 'Added a second step to their sign-in', second_step_removed: 'Took away a second step of their own', second_step_reset: 'Took away someone’s second step', second_step_rules: 'Changed who needs a second step', backup_codes_made: 'Made new backup codes', backup_code_used: 'Signed in with a backup code',
	role_added: 'Made a role', role_saved: 'Changed a role', role_removed: 'Removed a role', settings_saved: 'Changed settings', lists_saved: 'Changed how gear is listed', home_page_saved: 'Changed the home page', home_first_saved: 'Chose the Home everybody starts from', home_first_reset: 'Put back the first Home', plugin_on: 'Installed a plugin', plugin_off: 'Uninstalled a plugin', plugin_settings: 'Changed a plugin’s settings',
	backup_downloaded: 'Downloaded a backup', backup_made: 'Made a copy of everything', backup_plan: 'Changed the nightly copy', server_key_new: 'Started a new server key', email_settings: 'Changed how email is sent', auto_email_on: 'Turned an automatic email on', auto_email_off: 'Turned an automatic email off', auto_email_words: 'Changed an automatic email’s words', auto_email_reset: 'Put an automatic email’s words back', email_sent_again: 'Sent an email again', checkout_agreement_link: 'Made a link to sign the checkout agreement', email_stopped: 'Stopped an email that was waiting', email_came_back: 'An email came back', email_came_back_other: 'An email came back', api_email_again: 'An app or program sent an email again', api_email_stopped: 'An app or program stopped an email', api_auto_email: 'An app or program changed an automatic email', setup: 'Set the program up', kiosk_locked: 'Locked a screen as a kiosk', kiosk_unlocked: 'Unlocked a kiosk'
};
/** What happened, in words: ours, or the recorded name read out ("invoice_issued": "Invoice issued"). */
export const readOut = (key: string): string => (key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ')).replace(/\b(crm|api|pdf|id)\b/gi, (w) => w.toUpperCase());
/**
 * An action from the audit log in words. One without words of its own (a plugin's, or one from an older version) is
 * read out from its name, so a line is never blank.
 */
export const actionWords = (action: string): string => WORDS[action] ?? (action.startsWith('due_') ? `Due: ${action.slice(4).replace(/_/g, ' ')}` : readOut(action));

const PAGES: Record<string, string> = {
	booking: '/admin/bookings/', item: '/admin/items/', model: '/admin/models/', kit: '/admin/kits/', kit_model: '/admin/kits/models/',
	borrower: '/admin/borrowers/'
};
/** The record's page, for the ones the core has. */
export const recordHref = (entity: string, id: number | null): string | null => (id && Object.hasOwn(PAGES, entity) ? `${PAGES[entity]}${id}` : null);

/** The gear or plugin a line is about, by the ids the log kept beside it. Anything else it kept stays there. */
export function subject(data: string): { item?: number; kit?: number; model?: number; plugin?: string } {
	try {
		const d = JSON.parse(data) as Record<string, unknown> | null;
		const id = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : undefined);
		return { item: id(d?.item), kit: id(d?.kit), model: id(d?.model), plugin: typeof d?.plugin === 'string' ? d.plugin : undefined };
	} catch {
		return {};
	}
}

/** Several changes in one line of the log, cut when there are very many: "Name: A → B. Logo: changed". */
export function changedWords(parts: readonly string[]): string {
	let out = '', n = 0;
	for (const p of parts) {
		if (out && out.length + p.length > 400) return `${out}. And ${parts.length - n} more`;
		out += `${out ? '. ' : ''}${p}`;
		n++;
	}
	return out;
}

/**
 * What a form of settings changed, for the audit log's data: only what is different now.
 * @param rows A name, what it was and what it is now. Without the last two said, only that it changed.
 */
export function whatChanged(rows: readonly (readonly [label: string, was: unknown, now: unknown, quiet?: boolean])[]): { changed?: string } {
	const short = (v: unknown) => (String(v ?? '').length > 60 ? `${String(v).slice(0, 59)}…` : String(v ?? '') || 'empty');
	const t = changedWords(
		rows.filter(([, a, b]) => String(a ?? '') !== String(b ?? '')).map(([l, a, b, quiet]) =>
			(quiet ? `${l}: changed` : typeof b === 'boolean' ? `${l}: ${b ? 'on' : 'off'}` : `${l}: ${short(a)} → ${short(b)}`))
	);
	return t ? { changed: t } : {};
}

/** The one detail worth a line: what a change of settings changed; a return that was dated earlier says when it really was and why; the home page, that it
 *  was turned off or on or got another photo. */
export function detail(data: string): string {
	try {
		const d = JSON.parse(data) as { came_back?: unknown; why?: unknown; home?: unknown; photo?: unknown; changed?: unknown };
		if (typeof d.changed === 'string') return d.changed;
		const home = [d.home === 'off' ? 'Turned off' : d.home === 'on' ? 'Turned on' : '', d.photo === 'new' ? 'New photo' : d.photo === 'removed' ? 'Photo removed' : ''].filter(Boolean);
		if (home.length) return home.join('. ');
		const at = typeof d.came_back === 'string' ? new Date(d.came_back) : null;
		if (!at || Number.isNaN(at.getTime())) return '';
		const why = EARLIER_REASONS.find((r) => r.key === d.why)?.label;
		return `Came back ${whenText(at)}${why ? `: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : ''}`;
	} catch {
		return '';
	}
}
