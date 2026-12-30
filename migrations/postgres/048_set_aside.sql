-- Postgres version of migrations/sqlite/048_set_aside.sql.
-- Gear got ready before its pickup: the label is set aside for that booking, in the same list as a
-- scan that waits on a plugin, so one press hands everything over. `ready` tells the two apart. Counted stock has no
-- label on each piece: its line, option and number are kept instead.
ALTER TABLE held_scans ADD COLUMN ready INTEGER NOT NULL DEFAULT 0;
ALTER TABLE held_scans ADD COLUMN line_id INTEGER REFERENCES booking_lines(id) ON DELETE CASCADE;
ALTER TABLE held_scans ADD COLUMN option_id INTEGER;
ALTER TABLE held_scans ADD COLUMN qty INTEGER;
CREATE INDEX held_scans_code ON held_scans(code);
