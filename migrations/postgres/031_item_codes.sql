-- Other codes (docs/core-and-plugins.md, step 6): codes an item also scans as besides its own label (a maker's barcode,
-- an old label, a shelf QR). Kept in upper case, as a scan is read; each is one item's only.
CREATE TABLE item_codes (
	code TEXT PRIMARY KEY,
	item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
	pos INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX item_codes_item ON item_codes(item_id);
