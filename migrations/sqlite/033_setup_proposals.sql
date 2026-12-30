-- Suggested changes to how the program is set up (docs/setup-guide.md): from the set-up guide's answers, or from a
-- program connected over the API. Nothing changes until someone who may change Settings applies one.
CREATE TABLE setup_proposals (
	id INTEGER PRIMARY KEY,
	source TEXT NOT NULL,
	summary TEXT NOT NULL DEFAULT '',
	changes TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'dismissed')),
	result TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL,
	decided_at TEXT,
	decided_by INTEGER REFERENCES staff(id)
);
CREATE INDEX setup_proposals_status ON setup_proposals(status, id);
