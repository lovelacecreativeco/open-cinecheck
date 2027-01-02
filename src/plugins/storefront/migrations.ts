// The tables of the Storefront. An applied one is never changed: a new one takes the next number.
import { O } from './guard.ts';
import { ID, P, PX, F, H, PL, CART, CL } from './carts.ts';

const WORDS = 'shop_description';
const gear = (kind: 'model' | 'kit_model') => (kind === 'model' ? { letter: 'm', table: 'models' } : { letter: 'k', table: 'kit_models' });
const moveWords = (kind: 'model' | 'kit_model') => `INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
	SELECT '${ID}', '${WORDS}', '${kind}', g.id, g.created_at, p.blurb FROM ${P} p JOIN ${gear(kind).table} g ON p.target = '${gear(kind).letter}' || CAST(g.id AS TEXT) WHERE p.blurb <> '';`;
const said = (kind: 'model' | 'kit_model', and = '') => `SELECT '${gear(kind).letter}' || CAST(f.entity_id AS TEXT) AS target, CASE WHEN f.field = '${WORDS}' THEN f.value ELSE '' END AS blurb
	FROM record_fields f JOIN ${gear(kind).table} g ON g.id = f.entity_id AND g.created_at = f.made WHERE f.plugin = '${ID}' AND f.entity = '${kind}' AND f.field IN ('online', '${WORDS}')${and}`;
/** The words for customers move onto the models and kit models (the core's record fields); a picture of the shop's own
 *  keeps a table. The old table becomes a view of both, so whoever read it reads it still. */
export const onRecords = `CREATE TABLE ${PX} (id INTEGER PRIMARY KEY, target TEXT NOT NULL UNIQUE, photo_id INTEGER NOT NULL);
INSERT INTO ${PX} (target, photo_id) SELECT target, photo_id FROM ${P} WHERE photo_id IS NOT NULL;
${moveWords('model')}
${moveWords('kit_model')}
DROP TABLE ${P};
CREATE VIEW ${P} AS
	SELECT CAST(substr(w.target, 2) AS INTEGER) * 2 + CASE WHEN w.target LIKE 'k%' THEN 1 ELSE 0 END AS id, w.target, w.blurb, x.photo_id
	FROM (SELECT u.target, max(u.blurb) AS blurb FROM (${said('model')} UNION ALL ${said('kit_model')} UNION ALL SELECT target, '' FROM ${PX}) u GROUP BY u.target) w
	LEFT JOIN ${PX} x ON x.target = w.target;`;

const keepOff = (kind: 'model' | 'kit_model') => `INSERT INTO record_fields (plugin, field, entity, entity_id, made, value)
	SELECT '${ID}', 'online', '${kind}', g.id, g.created_at, '0' FROM ${gear(kind).table} g
	WHERE EXISTS (SELECT 1 FROM plugin_state p WHERE p.id = '${ID}')
	  AND NOT EXISTS (SELECT 1 FROM record_fields f WHERE f.plugin = '${ID}' AND f.field = 'online' AND f.entity = '${kind}' AND f.entity_id = g.id AND f.made = g.created_at)
	ON CONFLICT (plugin, field, entity, entity_id) DO UPDATE SET made = excluded.made, value = excluded.value;`;
/** On the shop starts on. A program that had the shop before keeps what it chose: gear it hadn't put there is off, also where a
 *  deleted record of the same number left its answer behind. (Installed
 *  for the first time, the plugin has no row in plugin_state yet.) The view of what the shop says leaves out what is off and
 *  has no words. */
export const onUntilOff = `${keepOff('model')}
${keepOff('kit_model')}
DROP VIEW ${P};
CREATE VIEW ${P} AS
	SELECT CAST(substr(w.target, 2) AS INTEGER) * 2 + CASE WHEN w.target LIKE 'k%' THEN 1 ELSE 0 END AS id, w.target, w.blurb, x.photo_id
	FROM (SELECT u.target, max(u.blurb) AS blurb FROM (${said('model', " AND (f.field <> 'online' OR f.value = '1')")} UNION ALL ${said('kit_model', " AND (f.field <> 'online' OR f.value = '1')")} UNION ALL SELECT target, '' FROM ${PX}) u GROUP BY u.target) w
	LEFT JOIN ${PX} x ON x.target = w.target;`;

export const migration = `CREATE TABLE ${F} (
	id INTEGER PRIMARY KEY,
	type TEXT NOT NULL,
	b64 TEXT NOT NULL,
	hash TEXT NOT NULL,
	w INTEGER NOT NULL,
	h INTEGER NOT NULL,
	alt TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE TABLE ${P} (
	id INTEGER PRIMARY KEY,
	target TEXT NOT NULL UNIQUE,
	blurb TEXT NOT NULL DEFAULT '',
	photo_id INTEGER,
	sort INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL
);
CREATE TABLE ${H} (
	id INTEGER PRIMARY KEY,
	kind TEXT NOT NULL,
	name TEXT NOT NULL,
	role TEXT NOT NULL DEFAULT '',
	bio TEXT NOT NULL DEFAULT '',
	photo_id INTEGER,
	sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE ${PL} (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL DEFAULT '',
	street TEXT NOT NULL,
	city TEXT NOT NULL,
	region TEXT NOT NULL DEFAULT '',
	postal TEXT NOT NULL DEFAULT '',
	country TEXT NOT NULL DEFAULT '',
	phone TEXT NOT NULL DEFAULT '',
	hours TEXT NOT NULL DEFAULT '',
	lat REAL,
	lng REAL,
	sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE ${CART} (
	id INTEGER PRIMARY KEY,
	token_hash TEXT NOT NULL UNIQUE,
	from_day TEXT,
	to_day TEXT,
	tries INTEGER NOT NULL DEFAULT 0,
	tries_at TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);
CREATE TABLE ${CL} (
	cart_id INTEGER NOT NULL,
	target TEXT NOT NULL,
	qty INTEGER NOT NULL,
	added_at TEXT NOT NULL,
	PRIMARY KEY (cart_id, target)
);
CREATE TABLE ${O} (
	id INTEGER PRIMARY KEY,
	token_hash TEXT NOT NULL UNIQUE,
	booking_id INTEGER NOT NULL,
	invoice_id INTEGER,
	status TEXT NOT NULL,
	insurance TEXT NOT NULL,
	created_at TEXT NOT NULL,
	decided_at TEXT
);
CREATE INDEX ${O}_booking ON ${O}(booking_id);
CREATE INDEX ${CART}_updated ON ${CART}(updated_at);`;
