-- Fields a plugin adds to a core record (a day rate on a model): one row per plugin, field and record. `made` is the
-- record's created_at, so a value never passes to a later record that is given the same id.
CREATE TABLE record_fields (
	plugin TEXT NOT NULL,
	field TEXT NOT NULL,
	entity TEXT NOT NULL CHECK (entity IN ('model', 'kit_model', 'item', 'borrower')),
	entity_id INTEGER NOT NULL,
	made TEXT NOT NULL,
	value TEXT NOT NULL,
	PRIMARY KEY (plugin, field, entity, entity_id)
);
CREATE INDEX record_fields_entity ON record_fields (entity, entity_id);
