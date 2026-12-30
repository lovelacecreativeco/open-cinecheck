-- The kiosk lock lives on the session (review round 1, F3): deleting a cookie can't unlock the screen.
ALTER TABLE sessions ADD COLUMN kiosk TEXT;
