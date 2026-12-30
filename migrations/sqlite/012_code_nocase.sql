-- Label codes are matched whatever their capitals (an old label "cam-003" scans as CAM-003): look them up by upper().
CREATE INDEX items_code_upper ON items (upper(code));
CREATE INDEX kits_code_upper ON kits (upper(code));
