-- The rows a sheet import left out (with problems), as a small CSV the administrator downloads to fix and import on
-- their own. Kept for a day like Undo, then emptied; the checked file itself is emptied once it is applied.
ALTER TABLE imports ADD COLUMN left_out TEXT NOT NULL DEFAULT '';
