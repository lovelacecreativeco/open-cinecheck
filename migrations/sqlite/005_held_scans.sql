-- A scan a plugin asked to wait (a signature, a form): the label is kept on the booking so staff can hand
-- everything over in one press once the wait is over. Holding reserves nothing beyond the booking's own lines.
CREATE TABLE held_scans (
	id INTEGER PRIMARY KEY,
	booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
	code TEXT NOT NULL,
	label TEXT NOT NULL,
	held_at TEXT NOT NULL,
	held_by INTEGER REFERENCES staff(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX held_scans_one ON held_scans(booking_id, code);
