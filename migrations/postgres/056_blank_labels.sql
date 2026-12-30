-- Postgres version of migrations/sqlite/056_blank_labels.sql.
-- Labels printed before there is gear for them: each code is kept here, so nothing else is given it, until it goes on an
-- item or a kit. Then its row goes.
CREATE TABLE label_blanks (
	code TEXT PRIMARY KEY,
	made_at TEXT NOT NULL,
	staff_id INTEGER REFERENCES staff(id)
);
CREATE INDEX label_blanks_made ON label_blanks(made_at);
