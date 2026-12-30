-- Staff who no longer run the counter: kept (their name stays on what they did), never able to sign in (F7).
ALTER TABLE staff ADD COLUMN removed_at TEXT;
