-- Label designs with names: as many as you like for each size of label, and at most one that prints by itself for each
-- kind of gear. Before this there was one per size, kept as the setting label_design:<size>. Those are carried over as
-- "Our label" and print as they did. The settings stay for one release, unread, so an older version still prints them.
CREATE TABLE label_designs (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	format TEXT NOT NULL,
	kind TEXT NOT NULL DEFAULT 'any' CHECK (kind IN ('any', 'item', 'kit', 'counted', 'blank')),
	template TEXT NOT NULL,
	is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
	made_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX label_designs_name ON label_designs(format, lower(name));
CREATE UNIQUE INDEX label_designs_one_default ON label_designs(format, kind) WHERE is_default = 1;
INSERT INTO label_designs (name, format, kind, template, is_default, made_at, updated_at)
	SELECT 'Our label', substr(key, 14), 'any', value, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
	FROM settings WHERE key LIKE 'label\_design:%' ESCAPE '\';
