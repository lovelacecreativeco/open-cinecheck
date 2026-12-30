-- Postgres version of migrations/sqlite/052_lent_only.sql.
-- Who may borrow what (docs/rules.md): a category or a model with rows here is lent only to the groups they name. None:
-- lent to everyone. A model with groups of its own goes by those, not by its category's.
CREATE TABLE lent_only (
	scope TEXT NOT NULL CHECK (scope IN ('category', 'model')),
	scope_id INTEGER NOT NULL,
	group_id INTEGER NOT NULL REFERENCES borrower_groups(id),
	created_at TEXT NOT NULL,
	PRIMARY KEY (scope, scope_id, group_id)
);
CREATE INDEX lent_only_group ON lent_only(group_id);
