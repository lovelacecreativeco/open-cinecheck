-- The charts and counts ask when gear went out and came back, and an item's page asks for its own history: each of these
-- read every hand-over ever made. With these they read only the days, or the item, asked for.
CREATE INDEX assignments_out_at ON assignments (out_at, booking_id);
CREATE INDEX assignments_in_at ON assignments (in_at);
CREATE INDEX assignments_item ON assignments (item_id, out_at);
CREATE INDEX bulk_moves_at ON bulk_moves (at);
