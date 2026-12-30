-- Which plugin asked a scan to wait, so uninstalling that plugin releases its waits (a plugin that is off never
-- holds checkout). Holds from before this column have none and stay until handed over or removed.
ALTER TABLE held_scans ADD COLUMN plugin TEXT;
