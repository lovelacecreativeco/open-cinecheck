-- A kit model's main model (the 1200X lamp head for "Light kit"): the kit model takes that model's category, and its
-- main picture when it has none of its own; every kit of it does too until the kit has a main item of its own
-- (kitLooks and kitModelLooks in src/lib/server/pictures.ts).
ALTER TABLE kit_models ADD COLUMN main_model_id INTEGER REFERENCES models(id) ON DELETE SET NULL;
