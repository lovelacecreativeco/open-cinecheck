-- A picture found on the web keeps its credit (title, creator, license) and where it came from, shown beside it, as
-- openly licensed pictures ask. Empty for pictures uploaded or drawn.
ALTER TABLE model_pictures ADD COLUMN credit TEXT NOT NULL DEFAULT '';
ALTER TABLE model_pictures ADD COLUMN credit_url TEXT NOT NULL DEFAULT '';
