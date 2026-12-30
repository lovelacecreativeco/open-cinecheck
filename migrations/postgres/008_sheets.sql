-- Postgres version of migrations/sqlite/008_sheets.sql. Spreadsheets for every table (docs/spreadsheets.md). An import says which sheet it was and keeps what it changed,
-- so Undo can take off what it added and put back what it changed.
ALTER TABLE imports ADD COLUMN sheet TEXT NOT NULL DEFAULT 'gear';
ALTER TABLE imports ADD COLUMN added INTEGER NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN changed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN undo TEXT NOT NULL DEFAULT '[]';
ALTER TABLE categories ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
ALTER TABLE borrowers ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
ALTER TABLE bookings ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
CREATE INDEX bookings_import ON bookings(import_id);
CREATE INDEX borrowers_import ON borrowers(import_id);
