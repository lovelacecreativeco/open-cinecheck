-- Lost (docs/core-and-plugins.md): an item or kit nobody can find. It leaves stock like Retired, but it can come back:
-- found, it goes in service again. SQLite can't change a CHECK in place, and rebuilding items or kits would set the
-- links to them (a kit's main item, an item's kit) to NULL, so the status column is swapped for one that allows it.
-- The touch triggers are taken off while the values are copied (so no updated_at moves), with the two that read status.
DROP TRIGGER items_touch_update;
DROP TRIGGER kits_touch_update;
DROP TRIGGER items_touch_parents_update;
DROP TRIGGER kits_touch_parent_update;
ALTER TABLE items ADD COLUMN status_now TEXT NOT NULL DEFAULT 'in_service' CHECK (status_now IN ('in_service', 'maintenance', 'retired', 'lost'));
UPDATE items SET status_now = status;
ALTER TABLE items DROP COLUMN status;
ALTER TABLE items RENAME COLUMN status_now TO status;
ALTER TABLE kits ADD COLUMN status_now TEXT NOT NULL DEFAULT 'in_service' CHECK (status_now IN ('in_service', 'maintenance', 'retired', 'lost'));
UPDATE kits SET status_now = status;
ALTER TABLE kits DROP COLUMN status;
ALTER TABLE kits RENAME COLUMN status_now TO status;
CREATE TRIGGER kits_touch_update AFTER UPDATE ON kits WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER items_touch_update AFTER UPDATE ON items WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER items_touch_parents_update AFTER UPDATE ON items WHEN NEW.model_id IS NOT OLD.model_id OR NEW.kit_id IS NOT OLD.kit_id OR NEW.status IS NOT OLD.status OR NEW.option_id IS NOT OLD.option_id BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.model_id; UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.kit_id; UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.model_id; UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.kit_id; END;
CREATE TRIGGER kits_touch_parent_update AFTER UPDATE ON kits WHEN NEW.kit_model_id IS NOT OLD.kit_model_id OR NEW.status IS NOT OLD.status BEGIN UPDATE kit_models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.kit_model_id; UPDATE kit_models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.kit_model_id; END;
