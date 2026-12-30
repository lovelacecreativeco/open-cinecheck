-- A link that lets somebody choose their own password, once (Settings → People). One for each person: a new one takes
-- the old one's place. Only a hash of it is kept, so a copy of the database opens nothing. It stops working when the
-- password changes any other way (was_hash), and when whoever made it may no longer manage that person.
CREATE TABLE password_links (
	staff_id INTEGER PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
	token_hash TEXT NOT NULL UNIQUE,
	was_hash TEXT NOT NULL,
	made_by INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
	created_at TEXT NOT NULL,
	expires_at TEXT NOT NULL
);
