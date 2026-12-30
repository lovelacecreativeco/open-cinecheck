-- Postgres version of migrations/sqlite/053_no_end.sql.
-- A loan with no end date (src/lib/no-end.ts): its return_at is a time further off than any real one while it is open, and
-- the time everything was back once it closes. This column remembers that it was made so, for a check-in taken back.
ALTER TABLE bookings ADD COLUMN no_end INTEGER NOT NULL DEFAULT 0;
