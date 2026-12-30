-- NFC and RFID tags (docs/tags.md): a tag is another code of the item or kit it is on. `kind` says which of the other
-- codes are tags ('nfc', 'rfid'; '' is a printed code), and kits get other codes as items have them, so one tag can
-- stand for a whole case. A code is one item's or one kit's, never both (src/lib/server/item-codes.ts checks).
ALTER TABLE item_codes ADD COLUMN kind TEXT NOT NULL DEFAULT '';
ALTER TABLE item_codes ADD COLUMN added_at TEXT;
CREATE TABLE kit_codes (
	code TEXT PRIMARY KEY,
	kit_id INTEGER NOT NULL REFERENCES kits(id) ON DELETE CASCADE,
	pos INTEGER NOT NULL DEFAULT 0,
	kind TEXT NOT NULL DEFAULT '',
	added_at TEXT
);
CREATE INDEX kit_codes_kit ON kit_codes(kit_id);
