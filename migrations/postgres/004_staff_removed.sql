-- Postgres version of migrations/sqlite/004_staff_removed.sql: same tables and rules. Ids are identity columns; names that
-- are unique regardless of case get a unique index on lower(name). Times stay ISO text, as in SQLite.
-- Staff who no longer run the counter: kept (their name stays on what they did), never able to sign in (F7).
ALTER TABLE staff ADD COLUMN removed_at TEXT;
