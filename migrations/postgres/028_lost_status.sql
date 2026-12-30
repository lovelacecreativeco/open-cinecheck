-- Lost (docs/core-and-plugins.md): an item or kit nobody can find. It leaves stock like Retired, but it can come back:
-- found, it goes in service again.
ALTER TABLE items DROP CONSTRAINT items_status_check;
ALTER TABLE items ADD CONSTRAINT items_status_check CHECK (status IN ('in_service', 'maintenance', 'retired', 'lost'));
ALTER TABLE kits DROP CONSTRAINT kits_status_check;
ALTER TABLE kits ADD CONSTRAINT kits_status_check CHECK (status IN ('in_service', 'maintenance', 'retired', 'lost'));