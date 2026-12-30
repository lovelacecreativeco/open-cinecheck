-- Roles an administrator makes from permissions (docs/roles.md). Administrator and Staff stay built in (staff.role);
-- an account with a role_id holds that role's permissions instead of Staff's. `permissions` is a JSON list of keys.
CREATE TABLE roles (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	permissions TEXT NOT NULL DEFAULT '[]',
	created_at TEXT NOT NULL,
	removed_at TEXT
);
CREATE UNIQUE INDEX roles_name ON roles (lower(name)) WHERE removed_at IS NULL;
ALTER TABLE staff ADD COLUMN role_id INTEGER REFERENCES roles(id);
