// What can happen here, as other programs and a plugin's own automations name it. Each stands for one or more lines of the
// audit log, which is written with the change itself, so nothing is said to have happened that was undone. The names are
// promises: they are only added to (opencinecheck.com/docs/developers/extending). Plugins declare theirs (`events`). Pure.

/** One thing that can happen: its name for programs, its words for people, and the audit actions that are it. */
export interface CoreEvent {
	type: string; actions: string[]; label: string;
	/** The kind of record its audit line is about (`booking`, `item`, `kit`, `model`, `borrower`, `invoice`), when it is always the same. */
	about?: string;
	/** The wider event these actions belong to as well. Webhooks sends the wider one only, so nobody is told twice. */
	part?: string;
}

/** What can happen in the core, for webhooks, workflows and any plugin that listens (`ctx.core.events`). Names stay as they are. */
export const EVENTS: CoreEvent[] = [
	{ type: 'booking.created', actions: ['booking_created'], about: 'booking', label: 'A booking is made' },
	{
		type: 'booking.changed',
		actions: [
			'booking_return_changed', 'booking_pickup_changed', 'booking_line_set', 'booking_transferred', 'booking_part_given', 'booking_closed', 'booking_note',
			'booking_reopened', 'booking_dropped_off', 'booking_not_dropped_off'
		],
		about: 'booking', label: 'A booking’s gear, return time or borrower changes'
	},
	{ type: 'booking.cancelled', actions: ['booking_cancelled', 'booking_dropped_empty'], about: 'booking', label: 'A booking is cancelled' },
	{ type: 'booking.ready', actions: ['booking_ready'], about: 'booking', label: 'Everything on a booking is set aside for its pickup' },
	{ type: 'gear.out', actions: ['scan_out', 'count_out', 'scan_in_undone'], about: 'booking', label: 'Gear goes out' },
	{ type: 'gear.in', actions: ['scan_in', 'marked_back_by_hand', 'count_back'], about: 'booking', label: 'Gear comes back' },
	{ type: 'borrower.saved', actions: ['borrower_created', 'borrower_saved'], about: 'borrower', label: 'A borrower is added or changed' },
	{ type: 'borrower.email_came_back', actions: ['email_came_back'], about: 'borrower', label: 'An email to a borrower comes back' },
	{ type: 'borrower.details_removed', actions: ['person_forgotten'], about: 'borrower', label: 'Somebody’s details are taken off for good: take them out of your records too' },
	{
		type: 'catalog.changed',
		actions: [
			'items_added', 'item_saved', 'model_created', 'model_saved', 'models_combined', 'kit_models_combined', 'kit_created', 'kit_codes', 'kit_location',
			'code_added', 'code_removed', 'gear_imported', 'sheet_imported'
		],
		label: 'Gear is added or changed'
	},
	// The same, one thing at a time, and what the wider ones leave out.
	{ type: 'booking.return_changed', actions: ['booking_return_changed'], about: 'booking', label: 'A booking’s return time changes', part: 'booking.changed' },
	{ type: 'booking.pickup_changed', actions: ['booking_pickup_changed'], about: 'booking', label: 'A booking’s pickup time changes', part: 'booking.changed' },
	{ type: 'booking.gear_changed', actions: ['booking_line_set'], about: 'booking', label: 'Gear is added to a booking or taken off it', part: 'booking.changed' },
	{ type: 'booking.part_given_over', actions: ['booking_part_given'], about: 'booking', label: 'Some of a booking is handed to another borrower', part: 'booking.changed' },
	{ type: 'booking.given_over', actions: ['booking_transferred'], about: 'booking', label: 'A booking is handed to another borrower', part: 'booking.changed' },
	{ type: 'booking.finished', actions: ['booking_closed'], about: 'booking', label: 'A booking is over: everything is back', part: 'booking.changed' },
	{ type: 'booking.reopened', actions: ['booking_reopened'], about: 'booking', label: 'A finished or cancelled booking is opened again', part: 'booking.changed' },
	{ type: 'booking.noted', actions: ['booking_note'], about: 'booking', label: 'A booking’s note changes', part: 'booking.changed' },
	{ type: 'booking.dropped_off', actions: ['booking_dropped_off'], about: 'booking', label: 'A booking’s gear is dropped off, not yet checked in', part: 'booking.changed' },
	{ type: 'booking.short', actions: ['booking_short'], about: 'booking', label: 'A reserved booking becomes short of gear' },
	{ type: 'booking.short_soon', actions: ['booking_short_soon'], about: 'booking', label: 'A booking that is short of gear is picked up within a day' },
	{ type: 'booking.short_over', actions: ['booking_short_over'], about: 'booking', label: 'A booking that was short has enough gear again' },
	{ type: 'booking.refused', actions: ['booking_refused'], label: 'A booking is refused by a rule' },
	{ type: 'booking.allowed_once', actions: ['booking_allowed_once'], about: 'booking', label: 'A booking is let through although a rule says no' },
	{ type: 'gear.scanned_out', actions: ['scan_out'], about: 'booking', label: 'A labeled item or kit goes out', part: 'gear.out' },
	{ type: 'gear.counted_out', actions: ['count_out'], about: 'booking', label: 'Counted gear goes out', part: 'gear.out' },
	{ type: 'gear.scanned_in', actions: ['scan_in'], about: 'booking', label: 'A labeled item or kit comes back', part: 'gear.in' },
	{ type: 'gear.counted_in', actions: ['count_back'], about: 'booking', label: 'Counted gear comes back', part: 'gear.in' },
	{ type: 'gear.marked_back', actions: ['marked_back_by_hand', 'kit_back_unscanned'], about: 'booking', label: 'Gear is marked back without a scan', part: 'gear.in' },
	{ type: 'gear.set_aside', actions: ['gear_set_aside'], about: 'booking', label: 'Gear is set aside for a booking' },
	{ type: 'item.added', actions: ['items_added'], about: 'model', label: 'Items are added', part: 'catalog.changed' },
	{ type: 'item.changed', actions: ['item_saved'], about: 'item', label: 'An item changes: its status, place, note or details', part: 'catalog.changed' },
	{ type: 'item.replaced', actions: ['item_replaced'], about: 'item', label: 'An item is replaced by another' },
	{ type: 'item.moved', actions: ['items_moved'], about: 'model', label: 'Items move to another model or place' },
	{ type: 'item.retired', actions: ['items_retired'], label: 'Items are retired' },
	{ type: 'item.many_changed', actions: ['items_bulk', 'items_option_set'], label: 'Many items are changed at once' },
	{ type: 'item.deleted', actions: ['item_deleted'], label: 'An item put in by mistake is deleted' },
	{ type: 'model.deleted', actions: ['model_deleted'], label: 'A model put in by mistake is deleted' },
	{ type: 'borrower.deleted', actions: ['borrower_deleted'], label: 'A borrower without a history is deleted' },
	{ type: 'model.added', actions: ['model_created'], about: 'model', label: 'A model is added', part: 'catalog.changed' },
	{ type: 'model.changed', actions: ['model_saved'], about: 'model', label: 'A model’s details change', part: 'catalog.changed' },
	{ type: 'model.stock_changed', actions: ['stock_set', 'stock_added', 'model_counted'], about: 'model', label: 'How many there are of a counted model changes' },
	{ type: 'model.picture_added', actions: ['picture_added'], label: 'A picture is added' },
	{ type: 'kit.added', actions: ['kit_created'], about: 'kit', label: 'A kit is added', part: 'catalog.changed' },
	{ type: 'kit.status_changed', actions: ['kit_status'], about: 'kit', label: 'A kit is taken out of service, put back, retired or lost' },
	{ type: 'kit.moved', actions: ['kit_location'], about: 'kit', label: 'A kit is kept somewhere else', part: 'catalog.changed' },
	{ type: 'kit.item_added', actions: ['kit_item_added'], about: 'kit', label: 'An item is put in a kit' },
	{ type: 'kit.item_removed', actions: ['kit_item_removed'], about: 'kit', label: 'An item is taken out of a kit' },
	{ type: 'kit.broken_up', actions: ['kit_broken_up'], about: 'kit', label: 'A kit is broken up' },
	{ type: 'kit.contents_changed', actions: ['kit_contents'], label: 'What a kind of kit should hold changes' },
	{ type: 'code.added', actions: ['code_added'], label: 'A label, barcode or tag is put on an item or kit', part: 'catalog.changed' },
	{ type: 'code.removed', actions: ['code_removed'], label: 'A label, barcode or tag is taken off an item or kit', part: 'catalog.changed' },
	{ type: 'sheet.imported', actions: ['gear_imported', 'sheet_imported'], label: 'A spreadsheet is brought in', part: 'catalog.changed' },
	{ type: 'labels.printed', actions: ['labels_printed'], label: 'Labels are printed' },
	{ type: 'label_design.changed', actions: ['label_design_saved', 'label_design_removed'], label: 'A label design is made, changed or deleted' },
	{ type: 'location.changed', actions: ['location_added', 'location_renamed', 'location_removed'], label: 'A location is added, renamed or removed' },
	{ type: 'borrower.added', actions: ['borrower_created'], about: 'borrower', label: 'A borrower is added', part: 'borrower.saved' },
	{ type: 'borrower.changed', actions: ['borrower_saved'], about: 'borrower', label: 'A borrower’s details change', part: 'borrower.saved' },
	{ type: 'borrower.merged', actions: ['borrowers_merged'], about: 'borrower', label: 'Two records of the same person become one' },
	{ type: 'staff.added', actions: ['staff_added'], label: 'Somebody joins the staff' },
	{ type: 'staff.role_changed', actions: ['staff_role_changed'], label: 'Somebody’s role changes' },
	{ type: 'staff.removed', actions: ['staff_removed'], label: 'Somebody is taken off the staff' },
	{ type: 'rule.changed', actions: ['rule_set', 'rule_exception_removed'], label: 'A borrowing rule changes' },
	{ type: 'borrower.many_changed', actions: ['borrowers_bulk'], label: 'Many borrowers are changed at once' },
	{ type: 'borrower.group_changed', actions: ['group_added', 'group_renamed', 'group_removed'], label: 'A group of borrowers is added, renamed or removed' },
	{ type: 'model.many_changed', actions: ['models_bulk', 'kit_models_bulk'], label: 'Many models or kinds of kit are changed at once' },
	{ type: 'model.option_changed', actions: ['option_added', 'option_renamed', 'option_removed'], about: 'model', label: 'An option of a model is added, renamed or removed' },
	{ type: 'model.picture_removed', actions: ['picture_removed'], label: 'A picture is removed' },
	{ type: 'kit.renamed', actions: ['kit_renamed'], about: 'kit', label: 'A kit is renamed' },
	{ type: 'gear.set_aside_taken', actions: ['set_aside_taken'], about: 'booking', label: 'Gear set aside for a booking goes out on another one' },
	{ type: 'labels.queued', actions: ['labels_queued', 'labels_blank'], label: 'Labels are put on the print list, or blank ones are made' },
	{ type: 'field.changed', actions: ['custom_field_added', 'custom_field_changed', 'custom_field_removed'], label: 'One of your own fields is added, changed or removed' },
	{ type: 'rule.lent_only_changed', actions: ['lent_only_added', 'lent_only_removed'], label: 'Which groups may borrow some gear changes' },
	{ type: 'staff.password_changed', actions: ['password_changed'], label: 'Somebody’s password changes' },
	{ type: 'staff.second_step_changed', actions: ['second_step_added', 'second_step_removed', 'second_step_reset', 'backup_codes_made', 'backup_code_used'], label: 'Somebody’s second step at sign-in is added, used up or taken away' },
	{ type: 'role.second_step_changed', actions: ['second_step_rules'], label: 'Which roles need a second step at sign-in changes' },
	{ type: 'staff.signed_out_elsewhere', actions: ['signed_out_elsewhere'], label: 'Somebody on the staff is signed out of other devices' },
	{ type: 'staff.work_moved', actions: ['staff_work_moved'], label: 'The work of somebody who left goes to somebody else' },
	{ type: 'role.changed', actions: ['role_added', 'role_saved', 'role_removed'], label: 'What a role may do changes' },
	{ type: 'records.old_removed', actions: ['old_records_removed'], label: 'Old records are removed on their schedule' },
	{ type: 'plugin.changed', actions: ['plugin_on', 'plugin_off'], label: 'A plugin is installed or removed' },
	{ type: 'backup.made', actions: ['backup_made'], label: 'A backup is made' }
];
