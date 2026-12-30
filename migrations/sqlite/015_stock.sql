-- Counted (bulk) stock and options (docs/stock.md).
-- A model is tracked one of two ways: 'serial' (every piece is an item with its own label, as before) or 'bulk' (the
-- model is counted: cables, sandbags; no items, a number on hand and a number in repair, one label for the lot).
-- A model may have options in one group ("Mount": PL, EF): each item, or each counted piece, belongs to one option; a
-- booking line names one option, or none for "any option". Stock with no option (items from before the options were
-- added, or counted stock not yet given one) is only taken by "any" lines.
ALTER TABLE models ADD COLUMN tracking TEXT NOT NULL DEFAULT 'serial' CHECK (tracking IN ('serial', 'bulk'));
ALTER TABLE models ADD COLUMN on_hand INTEGER NOT NULL DEFAULT 0 CHECK (on_hand >= 0);
ALTER TABLE models ADD COLUMN in_repair INTEGER NOT NULL DEFAULT 0 CHECK (in_repair >= 0);
ALTER TABLE models ADD COLUMN code TEXT;
ALTER TABLE models ADD COLUMN option_label TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX models_code ON models (upper(code)) WHERE code IS NOT NULL;

CREATE TABLE model_options (
	id INTEGER PRIMARY KEY,
	model_id INTEGER NOT NULL REFERENCES models(id),
	name TEXT NOT NULL,
	on_hand INTEGER NOT NULL DEFAULT 0 CHECK (on_hand >= 0),   -- counted models only
	in_repair INTEGER NOT NULL DEFAULT 0 CHECK (in_repair >= 0),
	code TEXT,                                                  -- counted models only: this option's own label
	created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX model_options_name ON model_options (model_id, lower(name));
CREATE UNIQUE INDEX model_options_code ON model_options (upper(code)) WHERE code IS NOT NULL;
CREATE INDEX model_options_model ON model_options (model_id);

ALTER TABLE items ADD COLUMN option_id INTEGER REFERENCES model_options(id);
CREATE INDEX items_option ON items (option_id);

-- A line names an option, or none ("any option"). One line per booking, model and option (or any).
ALTER TABLE booking_lines ADD COLUMN option_id INTEGER REFERENCES model_options(id);
DROP INDEX booking_lines_one_model;
CREATE UNIQUE INDEX booking_lines_one_model ON booking_lines (booking_id, model_id, coalesce(option_id, 0)) WHERE model_id IS NOT NULL;

-- Custody of counted stock: a ledger of moves per line. What is out on a line in one option is the sum of its 'out'
-- moves less its 'back', 'missing' and 'damaged' moves; never below zero (checked in custody.ts and verifyLedger).
-- option_id NULL is stock with no option.
CREATE TABLE bulk_moves (
	id INTEGER PRIMARY KEY,
	booking_id INTEGER NOT NULL REFERENCES bookings(id),
	line_id INTEGER NOT NULL REFERENCES booking_lines(id),
	model_id INTEGER NOT NULL REFERENCES models(id),
	option_id INTEGER REFERENCES model_options(id),
	kind TEXT NOT NULL CHECK (kind IN ('out', 'back', 'missing', 'damaged')),
	qty INTEGER NOT NULL CHECK (qty > 0),
	at TEXT NOT NULL,
	staff_id INTEGER REFERENCES staff(id),
	note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX bulk_moves_booking ON bulk_moves (booking_id);
CREATE INDEX bulk_moves_line ON bulk_moves (line_id);
CREATE INDEX bulk_moves_model ON bulk_moves (model_id);
