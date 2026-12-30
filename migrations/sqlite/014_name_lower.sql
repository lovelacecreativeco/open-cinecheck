-- Names and emails are matched whatever their capitals (a spreadsheet's "sony fx3" is the model Sony FX3): look them
-- up by lower(). Without these a 20,000-row file naming new models or borrowers scanned the table once a row.
CREATE INDEX models_name_lower ON models (lower(name));
CREATE INDEX categories_name_lower ON categories (lower(name));
CREATE INDEX kit_models_name_lower ON kit_models (lower(name));
CREATE INDEX kits_name_lower ON kits (lower(name));
CREATE INDEX borrowers_email_lower ON borrowers (lower(email));
CREATE INDEX borrowers_name_lower ON borrowers (lower(name));
