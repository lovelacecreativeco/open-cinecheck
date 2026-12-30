-- Email the program sends (Settings → Email). One row per message: who it went to and whether the provider took it.
-- Never the body; the subject is the program's own wording.
CREATE TABLE email_log (
	id INTEGER PRIMARY KEY,
	at TEXT NOT NULL,
	kind TEXT NOT NULL,
	to_email TEXT NOT NULL,
	subject TEXT NOT NULL,
	via TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
	error TEXT NOT NULL DEFAULT '',
	provider_id TEXT NOT NULL DEFAULT '',
	booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL
);
CREATE INDEX email_log_at ON email_log(at);
