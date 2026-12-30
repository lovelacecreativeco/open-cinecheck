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
CREATE FUNCTION cc_touch_row() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.updated_at IS NULL THEN NEW.updated_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'); END IF;
	ELSIF NEW.updated_at IS NOT DISTINCT FROM OLD.updated_at THEN
		NEW.updated_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
	END IF;
	RETURN NEW;
END $fn$;
CREATE TRIGGER models_touch BEFORE INSERT OR UPDATE ON models FOR EACH ROW EXECUTE FUNCTION cc_touch_row();
CREATE TRIGGER kit_models_touch BEFORE INSERT OR UPDATE ON kit_models FOR EACH ROW EXECUTE FUNCTION cc_touch_row();
CREATE TRIGGER kits_touch BEFORE INSERT OR UPDATE ON kits FOR EACH ROW EXECUTE FUNCTION cc_touch_row();
CREATE TRIGGER items_touch BEFORE INSERT OR UPDATE ON items FOR EACH ROW EXECUTE FUNCTION cc_touch_row();
CREATE TRIGGER borrowers_touch BEFORE INSERT OR UPDATE ON borrowers FOR EACH ROW EXECUTE FUNCTION cc_touch_row();
CREATE TRIGGER bookings_touch BEFORE INSERT OR UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION cc_touch_row();
CREATE FUNCTION booking_lines_touch() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		UPDATE bookings SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = NEW.booking_id;
	END IF;
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		UPDATE bookings SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = OLD.booking_id;
	END IF;
	RETURN NULL;
END $fn$;
CREATE TRIGGER booking_lines_touch AFTER INSERT OR UPDATE OR DELETE ON booking_lines FOR EACH ROW EXECUTE FUNCTION booking_lines_touch();
CREATE FUNCTION assignments_touch() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		UPDATE bookings SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = NEW.booking_id;
		UPDATE items SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = NEW.item_id;
	END IF;
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		UPDATE bookings SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = OLD.booking_id;
		UPDATE items SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = OLD.item_id;
	END IF;
	RETURN NULL;
END $fn$;
CREATE TRIGGER assignments_touch AFTER INSERT OR UPDATE OR DELETE ON assignments FOR EACH ROW EXECUTE FUNCTION assignments_touch();
CREATE FUNCTION bulk_moves_touch() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		UPDATE bookings SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = NEW.booking_id;
	END IF;
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		UPDATE bookings SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = OLD.booking_id;
	END IF;
	RETURN NULL;
END $fn$;
CREATE TRIGGER bulk_moves_touch AFTER INSERT OR UPDATE OR DELETE ON bulk_moves FOR EACH ROW EXECUTE FUNCTION bulk_moves_touch();
CREATE FUNCTION model_options_touch() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		UPDATE models SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = NEW.model_id;
	END IF;
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		UPDATE models SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = OLD.model_id;
	END IF;
	RETURN NULL;
END $fn$;
CREATE TRIGGER model_options_touch AFTER INSERT OR UPDATE OR DELETE ON model_options FOR EACH ROW EXECUTE FUNCTION model_options_touch();
CREATE FUNCTION items_touch_parents() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		UPDATE models SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = NEW.model_id;
		UPDATE kits SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = NEW.kit_id;
	END IF;
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		UPDATE models SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = OLD.model_id;
		UPDATE kits SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = OLD.kit_id;
	END IF;
	RETURN NULL;
END $fn$;
CREATE TRIGGER items_touch_parents AFTER INSERT OR DELETE ON items FOR EACH ROW EXECUTE FUNCTION items_touch_parents();
CREATE TRIGGER items_touch_parents_update AFTER UPDATE ON items FOR EACH ROW WHEN (NEW.model_id IS DISTINCT FROM OLD.model_id OR NEW.kit_id IS DISTINCT FROM OLD.kit_id OR NEW.status IS DISTINCT FROM OLD.status OR NEW.option_id IS DISTINCT FROM OLD.option_id) EXECUTE FUNCTION items_touch_parents();
CREATE FUNCTION kits_touch_parent() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		UPDATE kit_models SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = NEW.kit_model_id;
	END IF;
	IF TG_OP IN ('UPDATE', 'DELETE') THEN
		UPDATE kit_models SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE id = OLD.kit_model_id;
	END IF;
	RETURN NULL;
END $fn$;
CREATE TRIGGER kits_touch_parent AFTER INSERT OR DELETE ON kits FOR EACH ROW EXECUTE FUNCTION kits_touch_parent();
CREATE TRIGGER kits_touch_parent_update AFTER UPDATE ON kits FOR EACH ROW WHEN (NEW.kit_model_id IS DISTINCT FROM OLD.kit_model_id OR NEW.status IS DISTINCT FROM OLD.status) EXECUTE FUNCTION kits_touch_parent();
CREATE FUNCTION categories_touch_models() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
	UPDATE models SET updated_at = to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE category_id = NEW.id;
	RETURN NULL;
END $fn$;
CREATE TRIGGER categories_touch_models AFTER UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION categories_touch_models();
