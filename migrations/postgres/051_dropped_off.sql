-- Postgres version of migrations/sqlite/051_dropped_off.sql.
-- Gear left at the counter or in a drop box, not scanned yet: from then on the booking isn't late, and what is scanned
-- in afterwards is recorded as back at that time. Taken off again when something turns out not to have been there.
ALTER TABLE bookings ADD COLUMN dropped_at TEXT;
