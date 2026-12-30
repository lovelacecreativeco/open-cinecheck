-- Postgres version of migrations/sqlite/050_old_records.sql.
-- Somebody whose details were taken off: the row stays, because bookings point at it, and holds nothing about them. Their
-- group stays, so counts by class or team still add up.
ALTER TABLE borrowers ADD COLUMN forgotten_at TEXT;
