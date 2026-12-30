-- Postgres version of migrations/sqlite/002_plugins.sql: same tables and rules. Ids are identity columns; names that
-- are unique regardless of case get a unique index on lower(name). Times stay ISO text, as in SQLite.
-- Which plugins are switched on (docs/plugins.md). A plugin's own tables come from its own migrations folder.
CREATE TABLE plugin_state (
	id TEXT PRIMARY KEY,
	enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
	settings TEXT NOT NULL DEFAULT '{}',
	migrated TEXT NOT NULL DEFAULT '[]',   -- names of the plugin's migrations that have run
	updated_at TEXT NOT NULL
);
