-- Postgres version of migrations/sqlite/044_email_queue.sql. Email that couldn't be sent waits and is tried again.
-- email_log keeps saying who and whether, never the words; the words are in email_outbox only while they are needed:
-- until it is sent, or two weeks after it was given up.
ALTER TABLE email_log DROP CONSTRAINT IF EXISTS email_log_status_check;
ALTER TABLE email_log ADD CONSTRAINT email_log_status_check CHECK (status IN ('sent', 'failed', 'waiting', 'unsure', 'stopped'));
ALTER TABLE email_log ADD COLUMN tries INTEGER NOT NULL DEFAULT 1;
CREATE INDEX email_log_booking ON email_log(booking_id);

CREATE TABLE email_outbox (
	log_id INTEGER PRIMARY KEY REFERENCES email_log(id) ON DELETE CASCADE,
	body TEXT NOT NULL,
	-- The body is encrypted with SECRET_KEY (whenever the server has one).
	sealed INTEGER NOT NULL DEFAULT 0,
	-- It holds a link that signs somebody in: gone as soon as it isn't waiting, never sent again by hand.
	secret INTEGER NOT NULL DEFAULT 0,
	files TEXT NOT NULL DEFAULT '[]',
	next_at TEXT,
	taken_at TEXT,
	until_at TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE INDEX email_outbox_next ON email_outbox(next_at);

-- Automatic emails (Settings → Email → Automatic emails): whether each one is on, and its words when an administrator
-- wrote their own. No row: as it comes.
CREATE TABLE auto_emails (
	id TEXT PRIMARY KEY,
	is_on INTEGER,
	subject TEXT,
	body TEXT,
	updated_at TEXT NOT NULL
);
-- What each was already said about, so nothing is said or sent twice: told_at is when the event was raised, queued_at
-- when its email was written (or a plugin took it over).
CREATE TABLE auto_email_runs (
	id TEXT NOT NULL,
	once_key TEXT NOT NULL,
	told_at TEXT NOT NULL,
	queued_at TEXT,
	PRIMARY KEY (id, once_key)
);
