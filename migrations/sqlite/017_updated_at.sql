-- When each catalog, borrower and booking row last changed (docs/api.md, "updated_since"). Kept by triggers, so every
-- write path (the core, sheets, imports, plugins) keeps it without remembering to: a row's own change, and a change to
-- what the API answers with it (a booking's lines and gear out or back; an item going out; a model's options and
-- items; a kit's items; a kit model's kits; a category's name). A writer that sets updated_at itself is left alone.
-- Deleted rows aren't reported (they have no row left to carry the time).
ALTER TABLE models ADD COLUMN updated_at TEXT;
UPDATE models SET updated_at = created_at;
ALTER TABLE kit_models ADD COLUMN updated_at TEXT;
UPDATE kit_models SET updated_at = created_at;
ALTER TABLE kits ADD COLUMN updated_at TEXT;
UPDATE kits SET updated_at = created_at;
ALTER TABLE items ADD COLUMN updated_at TEXT;
UPDATE items SET updated_at = created_at;
ALTER TABLE borrowers ADD COLUMN updated_at TEXT;
UPDATE borrowers SET updated_at = created_at;
ALTER TABLE bookings ADD COLUMN updated_at TEXT;
UPDATE bookings SET updated_at = created_at;
CREATE INDEX models_updated ON models(updated_at);
CREATE INDEX kit_models_updated ON kit_models(updated_at);
CREATE INDEX kits_updated ON kits(updated_at);
CREATE INDEX items_updated ON items(updated_at);
CREATE INDEX borrowers_updated ON borrowers(updated_at);
CREATE INDEX bookings_updated ON bookings(updated_at);
CREATE TRIGGER models_touch_insert AFTER INSERT ON models WHEN NEW.updated_at IS NULL BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER models_touch_update AFTER UPDATE ON models WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER kit_models_touch_insert AFTER INSERT ON kit_models WHEN NEW.updated_at IS NULL BEGIN UPDATE kit_models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER kit_models_touch_update AFTER UPDATE ON kit_models WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE kit_models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER kits_touch_insert AFTER INSERT ON kits WHEN NEW.updated_at IS NULL BEGIN UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER kits_touch_update AFTER UPDATE ON kits WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER items_touch_insert AFTER INSERT ON items WHEN NEW.updated_at IS NULL BEGIN UPDATE items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER items_touch_update AFTER UPDATE ON items WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER borrowers_touch_insert AFTER INSERT ON borrowers WHEN NEW.updated_at IS NULL BEGIN UPDATE borrowers SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER borrowers_touch_update AFTER UPDATE ON borrowers WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE borrowers SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER bookings_touch_insert AFTER INSERT ON bookings WHEN NEW.updated_at IS NULL BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER bookings_touch_update AFTER UPDATE ON bookings WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
CREATE TRIGGER booking_lines_touch_insert AFTER INSERT ON booking_lines BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.booking_id; END;
CREATE TRIGGER booking_lines_touch_update AFTER UPDATE ON booking_lines BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.booking_id; UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.booking_id; END;
CREATE TRIGGER booking_lines_touch_delete AFTER DELETE ON booking_lines BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.booking_id; END;
CREATE TRIGGER assignments_touch_insert AFTER INSERT ON assignments BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.booking_id; UPDATE items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.item_id; END;
CREATE TRIGGER assignments_touch_update AFTER UPDATE ON assignments BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.booking_id; UPDATE items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.item_id; UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.booking_id; UPDATE items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.item_id; END;
CREATE TRIGGER assignments_touch_delete AFTER DELETE ON assignments BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.booking_id; UPDATE items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.item_id; END;
CREATE TRIGGER bulk_moves_touch_insert AFTER INSERT ON bulk_moves BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.booking_id; END;
CREATE TRIGGER bulk_moves_touch_update AFTER UPDATE ON bulk_moves BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.booking_id; UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.booking_id; END;
CREATE TRIGGER bulk_moves_touch_delete AFTER DELETE ON bulk_moves BEGIN UPDATE bookings SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.booking_id; END;
CREATE TRIGGER model_options_touch_insert AFTER INSERT ON model_options BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.model_id; END;
CREATE TRIGGER model_options_touch_update AFTER UPDATE ON model_options BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.model_id; UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.model_id; END;
CREATE TRIGGER model_options_touch_delete AFTER DELETE ON model_options BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.model_id; END;
CREATE TRIGGER items_touch_parents_insert AFTER INSERT ON items BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.model_id; UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.kit_id; END;
CREATE TRIGGER items_touch_parents_update AFTER UPDATE ON items WHEN NEW.model_id IS NOT OLD.model_id OR NEW.kit_id IS NOT OLD.kit_id OR NEW.status IS NOT OLD.status OR NEW.option_id IS NOT OLD.option_id BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.model_id; UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.kit_id; UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.model_id; UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.kit_id; END;
CREATE TRIGGER items_touch_parents_delete AFTER DELETE ON items BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.model_id; UPDATE kits SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.kit_id; END;
CREATE TRIGGER kits_touch_parent_insert AFTER INSERT ON kits BEGIN UPDATE kit_models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.kit_model_id; END;
CREATE TRIGGER kits_touch_parent_update AFTER UPDATE ON kits WHEN NEW.kit_model_id IS NOT OLD.kit_model_id OR NEW.status IS NOT OLD.status BEGIN UPDATE kit_models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.kit_model_id; UPDATE kit_models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.kit_model_id; END;
CREATE TRIGGER kits_touch_parent_delete AFTER DELETE ON kits BEGIN UPDATE kit_models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.kit_model_id; END;
CREATE TRIGGER categories_touch_models AFTER UPDATE ON categories BEGIN UPDATE models SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE category_id = NEW.id; END;
