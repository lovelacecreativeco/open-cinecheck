-- One tag, one way of keeping its number (docs/tags.md). A number written with 0x in front in Other codes was kept with
-- it, so the same tag read another way was not found; and RFID labels numbered in a row (0000…1234) were kept as plain
-- codes. A number that is on something else without its 0x is left as it is: a person has to say whose the tag is.
UPDATE item_codes SET code = substr(code, 3), kind = CASE WHEN length(code) >= 26 OR (length(code) = 18 AND code NOT GLOB '0XE0*' AND code NOT GLOB '*E0') THEN 'rfid' ELSE 'nfc' END
 WHERE code GLOB '0X*' AND substr(code, 3) NOT GLOB '*[^0-9A-F]*' AND length(code) % 2 = 0 AND length(code) BETWEEN 10 AND 66
   AND substr(code, 3) NOT IN (SELECT code FROM item_codes UNION SELECT code FROM kit_codes UNION SELECT upper(code) FROM items UNION SELECT upper(code) FROM kits);
UPDATE kit_codes SET code = substr(code, 3), kind = CASE WHEN length(code) >= 26 OR (length(code) = 18 AND code NOT GLOB '0XE0*' AND code NOT GLOB '*E0') THEN 'rfid' ELSE 'nfc' END
 WHERE code GLOB '0X*' AND substr(code, 3) NOT GLOB '*[^0-9A-F]*' AND length(code) % 2 = 0 AND length(code) BETWEEN 10 AND 66
   AND substr(code, 3) NOT IN (SELECT code FROM item_codes UNION SELECT code FROM kit_codes UNION SELECT upper(code) FROM items UNION SELECT upper(code) FROM kits);
UPDATE item_codes SET kind = 'rfid' WHERE kind = '' AND code GLOB '0000*' AND code NOT GLOB '*[^0-9]*' AND length(code) IN (24, 32);
UPDATE kit_codes SET kind = 'rfid' WHERE kind = '' AND code GLOB '0000*' AND code NOT GLOB '*[^0-9]*' AND length(code) IN (24, 32);
