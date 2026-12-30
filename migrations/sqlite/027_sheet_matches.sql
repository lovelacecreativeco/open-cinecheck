-- The import's matching step (docs/core-and-plugins.md): what an administrator matched in a file, kept per sheet so
-- the next file from the same place reads the same way. kind 'column': a heading (said) read as a column (col:<key>),
-- added to notes (notes) or left out quietly (skip). kind 'word': a status word (said) in column col read as target.
CREATE TABLE sheet_matches (
	sheet TEXT NOT NULL,
	kind TEXT NOT NULL CHECK (kind IN ('column', 'word')),
	col TEXT NOT NULL DEFAULT '',
	said TEXT NOT NULL,
	target TEXT NOT NULL,
	created_at TEXT NOT NULL,
	PRIMARY KEY (sheet, kind, col, said)
);