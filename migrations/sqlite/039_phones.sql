-- Phones and apps (docs/api.md): a person's sign-in from an app is a session like a browser's, so removing them, changing
-- their password or signing them out everywhere ends it. `app` names the device (null: a browser's own session).
ALTER TABLE sessions ADD COLUMN app TEXT;
ALTER TABLE sessions ADD COLUMN seen_at TEXT;
-- A code typed or scanned into an app once, within ten minutes, to sign it in as the person who asked for the code.
CREATE TABLE app_codes (
	code_hash TEXT PRIMARY KEY,        -- sha256 of the code, never the code itself
	staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
	expires_at TEXT NOT NULL
);
CREATE INDEX app_codes_staff ON app_codes(staff_id);
-- What was deleted, for a program that keeps a copy (GET /api/v1/deleted): which kind of record, its id and when. Kept by
-- triggers, so every way of deleting is in it. Nothing else about the record is kept.
CREATE TABLE deleted_records (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	kind TEXT NOT NULL,
	record_id INTEGER NOT NULL,
	deleted_at TEXT NOT NULL
);
CREATE INDEX deleted_records_at ON deleted_records(deleted_at);
CREATE TRIGGER models_deleted AFTER DELETE ON models BEGIN INSERT INTO deleted_records (kind, record_id, deleted_at) VALUES ('model', OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER kit_models_deleted AFTER DELETE ON kit_models BEGIN INSERT INTO deleted_records (kind, record_id, deleted_at) VALUES ('kit_model', OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER kits_deleted AFTER DELETE ON kits BEGIN INSERT INTO deleted_records (kind, record_id, deleted_at) VALUES ('kit', OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER items_deleted AFTER DELETE ON items BEGIN INSERT INTO deleted_records (kind, record_id, deleted_at) VALUES ('item', OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER borrowers_deleted AFTER DELETE ON borrowers BEGIN INSERT INTO deleted_records (kind, record_id, deleted_at) VALUES ('borrower', OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE TRIGGER bookings_deleted AFTER DELETE ON bookings BEGIN INSERT INTO deleted_records (kind, record_id, deleted_at) VALUES ('booking', OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
