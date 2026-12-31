-- Pictures asked for by their address (a spreadsheet's Picture link column, or the API): each waits here until it is
-- fetched, in the background, and only while its site is one an administrator allowed (settings, picture_sites). `site`
-- is the site it needs next: its own, or the one its address led to. A picture taken off leaves its row, so an import
-- that names it again brings it back.
CREATE TABLE picture_links (
	id INTEGER PRIMARY KEY,
	model_id INTEGER REFERENCES models(id) ON DELETE CASCADE,
	kit_model_id INTEGER REFERENCES kit_models(id) ON DELETE CASCADE,
	url TEXT NOT NULL,
	site TEXT NOT NULL,
	state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'done', 'failed')),
	why TEXT NOT NULL DEFAULT '',
	tries INTEGER NOT NULL DEFAULT 0,
	next_at TEXT NOT NULL,
	import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL,
	staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
	picture_id INTEGER REFERENCES model_pictures(id) ON DELETE SET NULL,
	created_at TEXT NOT NULL,
	CHECK ((model_id IS NULL) <> (kit_model_id IS NULL))
);
CREATE INDEX picture_links_model ON picture_links(model_id);
CREATE INDEX picture_links_kit_model ON picture_links(kit_model_id);
CREATE INDEX picture_links_picture ON picture_links(picture_id);
CREATE INDEX picture_links_import ON picture_links(import_id);
CREATE INDEX picture_links_waiting ON picture_links(state, next_at);
