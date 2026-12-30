-- Each spreadsheet import is a row, and what it made points at it, so an import can be undone while nothing it
-- made has any history (F6).
CREATE TABLE imports (
	id INTEGER PRIMARY KEY,
	staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
	items INTEGER NOT NULL DEFAULT 0,
	models INTEGER NOT NULL DEFAULT 0,
	kits INTEGER NOT NULL DEFAULT 0,
	skipped INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	undone_at TEXT
);
ALTER TABLE items ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
ALTER TABLE models ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
ALTER TABLE kits ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
ALTER TABLE kit_models ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
CREATE INDEX items_import ON items(import_id);
