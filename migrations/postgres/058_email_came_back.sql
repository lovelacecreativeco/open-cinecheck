-- Postgres version of migrations/sqlite/058_email_came_back.sql.
-- An email the service took and couldn't deliver, or that somebody marked as spam: the service says so afterwards.
-- '' for the rest, 'bounced' or 'spam'. The reason is in error.
ALTER TABLE email_log ADD COLUMN came_back TEXT NOT NULL DEFAULT '';
