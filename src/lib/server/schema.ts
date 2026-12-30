// Kysely's view of the tables in migrations/sqlite. Kept by hand beside the SQL.
import type { BookingStatus } from '../types/booking.ts';

/** The tables and their columns, so a query with a wrong name doesn't compile. */
export interface DB {
	settings: { key: string; value: string };
	staff: { id: number; name: string; email: string; password_hash: string; role: 'admin' | 'staff'; created_at: string; role_id: number | null };
	roles: { id: number; name: string; permissions: string; created_at: string; removed_at: string | null };
	sessions: { id: string; staff_id: number; created_at: string; expires_at: string; kiosk: string | null; app: string | null; seen_at: string | null; device: string | null };
	app_codes: { code_hash: string; staff_id: number; expires_at: string };
	deleted_records: { id: number; kind: string; record_id: number; deleted_at: string };
	categories: { id: number; name: string };
	models: {
		id: number; name: string; category_id: number | null; description: string; created_at: string; tracking: 'serial' | 'bulk';
		on_hand: number; in_repair: number; code: string | null; option_label: string; updated_at: string | null; location_id: number | null
	};
	model_options: { id: number; model_id: number; name: string; on_hand: number; in_repair: number; code: string | null; created_at: string };
	kit_models: { id: number; name: string; created_at: string; updated_at: string | null; main_model_id: number | null };
	kit_contents: { kit_model_id: number; model_id: number; qty: number };
	model_pictures: {
		id: number; model_id: number | null; kit_model_id: number | null; sort: number; type: string; data: string; hash: string; w: number;
		h: number; size: number; alt: string; staff_id: number | null; created_at: string; credit: string; credit_url: string
	};
	borrower_groups: { id: number; name: string; note: string; created_at: string };
	custom_fields: { id: number; entity: string; key: string; label: string; type: string; options: string; hint: string; list_column: number; sort: number; created_at: string };
	sheet_matches: { sheet: string; kind: 'column' | 'word'; col: string; said: string; target: string; created_at: string };
	rules: { id: number; rule: string; scope: 'all' | 'group' | 'category' | 'model'; scope_id: number | null; value: number | null; created_at: string };
	kits: { id: number; kit_model_id: number; code: string; name: string; status: ItemStatus; created_at: string; updated_at: string | null; main_item_id: number | null };
	items: {
		id: number; model_id: number; code: string; serial: string; status: ItemStatus; kit_id: number | null; notes: string;
		created_at: string; option_id: number | null; updated_at: string | null; location_id: number | null
	};
	locations: { id: number; name: string; import_id: number | null };
	label_designs: { id: number; name: string; format: string; kind: string; template: string; is_default: number; made_at: string; updated_at: string };
	label_blanks: { code: string; made_at: string; staff_id: number | null };
	item_codes: { code: string; item_id: number; pos: number; kind: string; added_at: string | null };
	model_codes: { code: string; model_id: number; option_id: number | null };
	combined_records: { id: number; kind: 'model' | 'kit_model' | 'option' | 'borrower'; old_id: number; new_id: number; name: string; combined_at: string };
	kit_codes: { code: string; kit_id: number; pos: number; kind: string; added_at: string | null };
	borrowers: { id: number; name: string; email: string; phone: string; group_name: string; notes: string; created_at: string; updated_at: string | null };
	bookings: {
		id: number; borrower_id: number; pickup_at: string; return_at: string; status: BookingStatus; note: string; created_by: number | null;
		created_at: string; updated_at: string | null; scan_adds: number; booked_pickup_at: string | null; no_end: number
	};
	booking_lines: { id: number; booking_id: number; model_id: number | null; kit_model_id: number | null; qty: number; option_id: number | null };
	assignments: {
		id: number; booking_id: number; line_id: number; item_id: number; kit_id: number | null;
		out_at: string; out_by: number | null; in_at: string | null; in_by: number | null; in_how: 'scan' | 'by_hand' | null; in_note: string; in_recorded_at: string | null;
	};
	bulk_moves: {
		id: number; booking_id: number; line_id: number; model_id: number; option_id: number | null;
		kind: 'out' | 'back' | 'missing' | 'damaged'; qty: number; at: string; staff_id: number | null; note: string; recorded_at: string | null
	};
	audit_log: { id: number; at: string; staff_id: number | null; action: string; entity: string; entity_id: number | null; data: string };
	job_runs: { job: string; ok_at: string | null; failed_at: string | null; failing_since: string | null; error: string };
	_migrations: { name: string; applied_at: string };
}

/** The states an item can have. */
export type ItemStatus = 'in_service' | 'maintenance' | 'retired' | 'lost';
