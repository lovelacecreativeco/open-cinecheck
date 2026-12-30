-- The print list: labels waiting to be printed. New gear joins it when the program made its code, and anything whose label
-- is worn or gone. Printing a label, from anywhere, marks it printed; it can be put back for a while (the sheet jammed).
CREATE TABLE label_queue (
	id INTEGER PRIMARY KEY,
	item_id INTEGER UNIQUE REFERENCES items(id) ON DELETE CASCADE,
	kit_id INTEGER UNIQUE REFERENCES kits(id) ON DELETE CASCADE,
	why TEXT NOT NULL CHECK (why IN ('new', 'worn')),
	added_at TEXT NOT NULL,
	staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
	printed_at TEXT,
	CHECK ((item_id IS NULL) <> (kit_id IS NULL))
);
CREATE INDEX label_queue_printed ON label_queue(printed_at);
