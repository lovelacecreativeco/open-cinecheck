-- Postgres version of migrations/sqlite/054_home_layouts.sql.
-- Each person's Home (src/lib/widgets.ts): which widgets, in what order and size, and their shortcuts, as JSON. No row while
-- they never changed it.
CREATE TABLE home_layouts (
	staff_id INTEGER PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
	layout TEXT NOT NULL,
	changed_at TEXT NOT NULL
);
