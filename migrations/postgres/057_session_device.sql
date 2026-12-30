-- Postgres version of migrations/sqlite/057_session_device.sql.
-- What a sign-in was made on ("Chrome on Windows"), so its person can tell their devices apart and sign one out. seen_at,
-- which apps already use, says when a browser's was last used.
ALTER TABLE sessions ADD COLUMN device TEXT;
