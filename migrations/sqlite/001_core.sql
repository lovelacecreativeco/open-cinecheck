-- CineCheck core on SQLite. Times are ISO 8601 UTC text; booleans are 0/1.

CREATE TABLE settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE staff (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	email TEXT NOT NULL UNIQUE COLLATE NOCASE,
	password_hash TEXT NOT NULL,
	role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
	created_at TEXT NOT NULL
);

CREATE TABLE sessions (
	id TEXT PRIMARY KEY,               -- sha256 of the cookie's token, never the token itself
	staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
	created_at TEXT NOT NULL,
	expires_at TEXT NOT NULL
);
CREATE INDEX sessions_staff ON sessions(staff_id);

CREATE TABLE categories (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE models (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE COLLATE NOCASE,
	category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
	description TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

-- A kit model is what a kit is ("Camera kit"); a kit is one labelled case of it.
CREATE TABLE kit_models (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE COLLATE NOCASE,
	created_at TEXT NOT NULL
);

CREATE TABLE kits (
	id INTEGER PRIMARY KEY,
	kit_model_id INTEGER NOT NULL REFERENCES kit_models(id),
	code TEXT NOT NULL UNIQUE,
	name TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'in_service' CHECK (status IN ('in_service', 'maintenance', 'retired')),
	created_at TEXT NOT NULL
);
CREATE INDEX kits_model ON kits(kit_model_id);

CREATE TABLE items (
	id INTEGER PRIMARY KEY,
	model_id INTEGER NOT NULL REFERENCES models(id),
	code TEXT NOT NULL UNIQUE,         -- six characters with a check character (item-code.ts)
	serial TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT 'in_service' CHECK (status IN ('in_service', 'maintenance', 'retired')),
	kit_id INTEGER REFERENCES kits(id) ON DELETE SET NULL,
	notes TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);
CREATE INDEX items_model ON items(model_id);
CREATE INDEX items_kit ON items(kit_id);

CREATE TABLE borrowers (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	email TEXT NOT NULL DEFAULT '',
	phone TEXT NOT NULL DEFAULT '',
	group_name TEXT NOT NULL DEFAULT '',   -- class, team or year, as the program uses it
	notes TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE bookings (
	id INTEGER PRIMARY KEY,
	borrower_id INTEGER NOT NULL REFERENCES borrowers(id),
	pickup_at TEXT NOT NULL,
	return_at TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('draft', 'reserved', 'out', 'returned', 'cancelled')),
	note TEXT NOT NULL DEFAULT '',
	created_by INTEGER REFERENCES staff(id),
	created_at TEXT NOT NULL,
	CHECK (return_at > pickup_at)
);
CREATE INDEX bookings_dates ON bookings(status, pickup_at, return_at);
CREATE INDEX bookings_borrower ON bookings(borrower_id);

-- A line asks for a quantity of one model, or of one kit model.
CREATE TABLE booking_lines (
	id INTEGER PRIMARY KEY,
	booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
	model_id INTEGER REFERENCES models(id),
	kit_model_id INTEGER REFERENCES kit_models(id),
	qty INTEGER NOT NULL CHECK (qty > 0),
	CHECK ((model_id IS NULL) <> (kit_model_id IS NULL))
);
CREATE INDEX booking_lines_booking ON booking_lines(booking_id);
CREATE INDEX booking_lines_model ON booking_lines(model_id);
CREATE INDEX booking_lines_kit_model ON booking_lines(kit_model_id);
CREATE UNIQUE INDEX booking_lines_one_model ON booking_lines(booking_id, model_id) WHERE model_id IS NOT NULL;
CREATE UNIQUE INDEX booking_lines_one_kit_model ON booking_lines(booking_id, kit_model_id) WHERE kit_model_id IS NOT NULL;

-- Custody. One row per item handed over. Open while in_at IS NULL.
CREATE TABLE assignments (
	id INTEGER PRIMARY KEY,
	booking_id INTEGER NOT NULL REFERENCES bookings(id),
	line_id INTEGER NOT NULL REFERENCES booking_lines(id),
	item_id INTEGER NOT NULL REFERENCES items(id),
	kit_id INTEGER REFERENCES kits(id),  -- set when the item went out inside a kit
	out_at TEXT NOT NULL,
	out_by INTEGER REFERENCES staff(id),
	in_at TEXT,
	in_by INTEGER REFERENCES staff(id),
	in_how TEXT CHECK (in_how IS NULL OR in_how IN ('scan', 'by_hand')),
	in_note TEXT NOT NULL DEFAULT '',
	CHECK (in_at IS NULL OR in_at >= out_at),
	CHECK ((in_at IS NULL) = (in_how IS NULL))
);
-- The invariant that matters most: an item is out on at most one booking.
CREATE UNIQUE INDEX assignments_one_open ON assignments(item_id) WHERE in_at IS NULL;
CREATE INDEX assignments_booking ON assignments(booking_id);
CREATE INDEX assignments_line ON assignments(line_id);

CREATE TABLE audit_log (
	id INTEGER PRIMARY KEY,
	at TEXT NOT NULL,
	staff_id INTEGER,
	action TEXT NOT NULL,
	entity TEXT NOT NULL,
	entity_id INTEGER,
	data TEXT NOT NULL DEFAULT '{}'   -- ids and counts only
);
CREATE INDEX audit_entity ON audit_log(entity, entity_id);
