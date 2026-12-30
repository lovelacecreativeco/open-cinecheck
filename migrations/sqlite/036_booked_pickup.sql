-- The pickup that was booked, kept when a booking is handed over early (its pickup moves to that moment): a price counts
-- from here, so early gear is no extra day. Empty when the pickup is as booked.
ALTER TABLE bookings ADD COLUMN booked_pickup_at TEXT;
