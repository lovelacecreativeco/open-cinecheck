-- Locations (docs/core-and-plugins.md): one flat list of where gear lives (a cage, a shelf, a room). An item has one or
-- none; removing a location leaves its items with none. Made by name, as categories are, on an item's page or a sheet.
CREATE TABLE locations (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE COLLATE NOCASE,
	import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL
);
ALTER TABLE items ADD COLUMN location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL;
CREATE INDEX items_location ON items(location_id);