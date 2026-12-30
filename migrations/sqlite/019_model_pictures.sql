-- Pictures of gear: up to 8 for each model or kit model, the lowest sort first (the main one, used for thumbnails).
-- Kept as uploaded (JPEG, PNG or WebP, checked by their bytes), as base64 text so both databases hold them the same.
CREATE TABLE model_pictures (
	id INTEGER PRIMARY KEY,
	model_id INTEGER REFERENCES models(id) ON DELETE CASCADE,
	kit_model_id INTEGER REFERENCES kit_models(id) ON DELETE CASCADE,
	sort INTEGER NOT NULL DEFAULT 0,
	type TEXT NOT NULL,
	data TEXT NOT NULL,
	hash TEXT NOT NULL,
	w INTEGER NOT NULL,
	h INTEGER NOT NULL,
	size INTEGER NOT NULL,
	alt TEXT NOT NULL,
	staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
	created_at TEXT NOT NULL,
	CHECK ((model_id IS NULL) <> (kit_model_id IS NULL))
);
CREATE INDEX model_pictures_model ON model_pictures(model_id, sort, id);
CREATE INDEX model_pictures_kit_model ON model_pictures(kit_model_id, sort, id);
