-- A checkout started by scanning ("Start scanning instead", Quick checkout, Walk-in) keeps that mode on the booking
-- itself: each label scanned is added and goes out, even after a signature page or any other page links back to it.
ALTER TABLE bookings ADD COLUMN scan_adds INTEGER NOT NULL DEFAULT 0;
