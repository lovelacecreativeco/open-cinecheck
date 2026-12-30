-- What a kit of each kind should hold, so a kit's page and the counter can say what is short or extra. It is a list to
-- compare with: changing it moves no gear, and a kind with no list is never compared.
CREATE TABLE kit_contents (
	kit_model_id INTEGER NOT NULL REFERENCES kit_models(id) ON DELETE CASCADE,
	model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
	qty INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 999),
	PRIMARY KEY (kit_model_id, model_id)
);
CREATE INDEX kit_contents_model ON kit_contents(model_id);
