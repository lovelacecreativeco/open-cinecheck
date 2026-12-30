-- A return recorded at its real earlier time (the app was down, gear was dropped off): in_at / at says when it came back,
-- recorded_at when it was typed in. Empty when both are the same moment.
ALTER TABLE assignments ADD COLUMN in_recorded_at TEXT;
ALTER TABLE bulk_moves ADD COLUMN recorded_at TEXT;
-- What the minute jobs last did, one row a job: when it last worked, and since when and why it is failing.
CREATE TABLE job_runs (
	job TEXT PRIMARY KEY,
	ok_at TEXT,
	failed_at TEXT,
	failing_since TEXT,
	error TEXT NOT NULL DEFAULT ''
);
