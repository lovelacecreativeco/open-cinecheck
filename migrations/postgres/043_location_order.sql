-- The order to walk the locations in (Settings → Locations), so a pull list goes shelf by shelf. 0 until somebody sets
-- one: then they go by name, as before.
ALTER TABLE locations ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
