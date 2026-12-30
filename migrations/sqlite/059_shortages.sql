-- Reserved bookings that can't be filled as things stand (gear lost, in maintenance or not back yet), with how much is
-- missing and since when. Worked out again every few minutes; a row goes when there is enough again.
CREATE TABLE booking_shortages (
	id INTEGER PRIMARY KEY,
	booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
	line_id INTEGER NOT NULL UNIQUE REFERENCES booking_lines(id) ON DELETE CASCADE,
	needs INTEGER NOT NULL,
	free INTEGER NOT NULL,
	since TEXT NOT NULL,
	soon INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX booking_shortages_booking ON booking_shortages(booking_id);
