-- A kit's main item (the lamp head in a light kit): the kit shows that item's model's main picture and category.
-- Counted only while the item is still in the kit (kitLooks in src/lib/server/pictures.ts checks), so an item moved
-- out by any route stops being the main one without anything else to clear.
ALTER TABLE kits ADD COLUMN main_item_id INTEGER REFERENCES items(id) ON DELETE SET NULL;
