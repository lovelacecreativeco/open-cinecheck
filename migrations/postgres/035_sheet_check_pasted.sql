-- A kept check's file as it was given, once the answers on the page have changed the kept one: the same list given again
-- is then known to be in already.
ALTER TABLE sheet_checks ADD COLUMN pasted TEXT;
