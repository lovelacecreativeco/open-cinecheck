-- A spreadsheet check kept on the server until it is applied (once) or a day old. Apply sends only the id, so a big
-- file is posted once, the text Apply imports is the text the check read, and the same check can't import twice.
CREATE TABLE sheet_checks (
	id INTEGER PRIMARY KEY,
	sheet TEXT NOT NULL,
	staff_id INTEGER REFERENCES staff(id) ON DELETE CASCADE,
	body TEXT NOT NULL,
	print TEXT NOT NULL,
	created_at TEXT NOT NULL,
	used_at TEXT
);
CREATE INDEX sheet_checks_created ON sheet_checks(created_at);
