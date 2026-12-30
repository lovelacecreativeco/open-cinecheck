-- Custom fields an administrator adds to models, kit models, items or borrowers (docs/core-and-plugins.md). Their
-- values live in record_fields beside plugins' fields, under the plugin name 'custom' (no plugin may take it), so pages, lists, bulk edit and
-- spreadsheets treat both alike (src/lib/server/record-fields.ts).
CREATE TABLE custom_fields (
	id INTEGER PRIMARY KEY,
	entity TEXT NOT NULL CHECK (entity IN ('model', 'kit_model', 'item', 'borrower')),
	key TEXT NOT NULL,
	label TEXT NOT NULL,
	type TEXT NOT NULL CHECK (type IN ('text', 'number', 'money', 'date', 'yesno', 'select')),
	options TEXT NOT NULL DEFAULT '[]',
	hint TEXT NOT NULL DEFAULT '',
	list_column INTEGER NOT NULL DEFAULT 0,
	sort INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX custom_fields_key ON custom_fields(entity, key);
