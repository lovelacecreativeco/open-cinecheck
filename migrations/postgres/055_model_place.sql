-- Postgres version of migrations/sqlite/055_model_place.sql.
-- Where counted stock is kept (src/lib/server/locations.ts). A model whose pieces have labels leaves it empty: each of
-- those pieces has a location of its own.
ALTER TABLE models ADD COLUMN location_id INTEGER REFERENCES locations(id);
