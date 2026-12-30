-- Borrower groups as records (a class, year, team or customer type), matched to borrowers by name: a borrower's
-- group_name stays the text plugins read, and renaming a group renames it on its borrowers. Made from the names
-- already in use.
CREATE TABLE borrower_groups (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX borrower_groups_name ON borrower_groups(lower(name));
INSERT INTO borrower_groups (name, created_at)
	SELECT min(trim(group_name)), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM borrowers WHERE trim(group_name) <> '' GROUP BY lower(trim(group_name));

-- Checkout rules an administrator sets (docs/rules.md): one row is the default for everyone (scope 'all'), the rest
-- are exceptions for a group, a category or a model. value is the number (days, hours, items), 1/0 for an on/off
-- rule, or NULL for no limit.
CREATE TABLE rules (
	id INTEGER PRIMARY KEY,
	rule TEXT NOT NULL,
	scope TEXT NOT NULL CHECK (scope IN ('all', 'group', 'category', 'model')),
	scope_id INTEGER,
	value INTEGER,
	created_at TEXT NOT NULL,
	CHECK ((scope = 'all') = (scope_id IS NULL))
);
CREATE UNIQUE INDEX rules_one ON rules(rule, scope, coalesce(scope_id, 0));
