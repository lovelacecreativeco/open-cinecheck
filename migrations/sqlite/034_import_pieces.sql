-- How many of what a spreadsheet added are only counted, with no item of their own: "7 items and 10 counted pieces".
ALTER TABLE imports ADD COLUMN pieces INTEGER NOT NULL DEFAULT 0;
