-- A second step at sign-in. Which roles need one is the program's own choice (Settings → Roles); anybody may add one for
-- themselves. `waits` on a session: the password was right and something is still to come ('code': their second step,
-- 'enroll': they have none yet and their role needs one, 'kept': it is set up and their backup codes are on the screen).
-- Such a session opens nothing.
ALTER TABLE sessions ADD COLUMN waits TEXT;
ALTER TABLE roles ADD COLUMN second_step INTEGER NOT NULL DEFAULT 0;
-- app: the key of an authenticator app, sealed. passkey: its public key, by its credential's id. backup: the hash of a
-- code that works once, deleted when it is used. `counter`: the last app code's time step, or the passkey's own count.
CREATE TABLE second_steps (
	id INTEGER PRIMARY KEY,
	staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('app', 'passkey', 'backup')),
	name TEXT NOT NULL DEFAULT '',
	secret TEXT NOT NULL,
	credential TEXT UNIQUE,
	counter INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	used_at TEXT
);
CREATE INDEX second_steps_staff ON second_steps(staff_id);
-- One app for each person: two confirmed at the same moment leave one.
CREATE UNIQUE INDEX second_steps_app ON second_steps(staff_id) WHERE kind = 'app';
-- A passkey's question that was answered, so that no answer works twice.
CREATE TABLE used_questions (hash TEXT PRIMARY KEY, until_at TEXT NOT NULL);
