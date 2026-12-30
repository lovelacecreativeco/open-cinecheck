// The tables of the Storefront. An applied one is never changed: a new one takes the next number.
import { O } from './guard.ts';
import { P, F, H, PL, CART, CL } from './carts.ts';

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
