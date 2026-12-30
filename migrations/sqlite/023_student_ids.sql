-- A student ID kept as a keyed hash (HMAC-SHA256 with a key made from SECRET_KEY), never readable: the same ID always
-- gives the same key, so a roster or a scanned card finds the person, and the hint is its last four characters to show.
ALTER TABLE borrowers ADD COLUMN student_key TEXT;
ALTER TABLE borrowers ADD COLUMN student_hint TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX borrowers_student_key ON borrowers (student_key);
