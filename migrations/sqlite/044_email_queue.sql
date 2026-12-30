-- Email that couldn't be sent waits and is tried again. email_log keeps saying who and whether, never the words; the
-- words are in email_outbox only while they are needed: until it is sent, or two weeks after it was given up.
-- 'unsure': the connection dropped after the message was handed over, so it may have gone; never tried again by itself.
-- 'stopped': a person said not to send it.
CREATE TABLE email_log_new (
	id INTEGER PRIMARY KEY,
	at TEXT NOT NULL,
	kind TEXT NOT NULL,
	to_email TEXT NOT NULL,
	subject TEXT NOT NULL,
	via TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'waiting', 'unsure', 'stopped')),
	error TEXT NOT NULL DEFAULT '',
	provider_id TEXT NOT NULL DEFAULT '',
	booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
	tries INTEGER NOT NULL DEFAULT 1
);
INSERT INTO email_log_new (id, at, kind, to_email, subject, via, status, error, provider_id, booking_id)
	SELECT id, at, kind, to_email, subject, via, status, error, provider_id, booking_id FROM email_log;
DROP TABLE email_log;
ALTER TABLE email_log_new RENAME TO email_log;
CREATE INDEX email_log_at ON email_log(at);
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
