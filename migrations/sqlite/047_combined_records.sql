-- Two records of the same thing made one (a model typed two ways, two kinds of kit that are one kind, a person here
-- twice). What the record that went was called and which one stands for it now, so an old link, an old spreadsheet and a program that kept its
-- id still find it; and the labels of counted gear that went with it, which are still on the bin.
CREATE TABLE combined_records (
	id INTEGER PRIMARY KEY,
	kind TEXT NOT NULL CHECK (kind IN ('model', 'kit_model', 'option', 'borrower')),
	old_id INTEGER NOT NULL,
	new_id INTEGER NOT NULL,
	name TEXT NOT NULL,
	combined_at TEXT NOT NULL
);
CREATE INDEX combined_records_old ON combined_records(kind, old_id);
CREATE TABLE model_codes (
	code TEXT PRIMARY KEY,
	model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
	option_id INTEGER REFERENCES model_options(id) ON DELETE CASCADE
);
CREATE INDEX model_codes_model ON model_codes(model_id);
