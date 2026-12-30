-- A tag's number typed in Other codes, or brought in by a sheet, before the program kept which codes are tags
-- (040_gear_tags): long ones are RFID tags', 7 and 10 bytes NFC tags' (tagKindOf in src/lib/tag-number.ts).
UPDATE item_codes SET kind = CASE WHEN length(code) >= 24 THEN 'rfid' ELSE 'nfc' END
 WHERE kind = '' AND code NOT GLOB '*[^0-9A-F]*' AND code GLOB '*[A-F]*' AND length(code) % 2 = 0 AND (length(code) IN (14, 20) OR length(code) BETWEEN 24 AND 64);
UPDATE kit_codes SET kind = CASE WHEN length(code) >= 24 THEN 'rfid' ELSE 'nfc' END
 WHERE kind = '' AND code NOT GLOB '*[^0-9A-F]*' AND code GLOB '*[A-F]*' AND length(code) % 2 = 0 AND (length(code) IN (14, 20) OR length(code) BETWEEN 24 AND 64);
