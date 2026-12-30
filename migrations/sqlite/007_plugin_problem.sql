-- Why an installed plugin was switched off when its update's migration failed (review round 2, F1).
ALTER TABLE plugin_state ADD COLUMN problem TEXT;
