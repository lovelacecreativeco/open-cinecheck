// The one database module (opencinecheck.com/docs/developers/database). Two databases behind one async interface:
//   - SQLite (the default: one file, no server). better-sqlite3 is synchronous; writes and transactions use one write
//     connection behind an in-process queue and start with BEGIN IMMEDIATE (so other processes on the file wait too);
//     plain reads use a second, read-only connection, so a request never sees another's half-done transaction.
//   - Postgres (DATABASE_URL=postgres://…). Every transaction first takes one advisory lock: the same "one writer at a
//     time" SQLite gives, so an availability check and its write can't interleave across connections or processes.
// Queries are Kysely `sql` templates (parameters always bound), compiled for the store's dialect. Inside `immediate`,
// every helper call on that store runs inside the transaction without being handed the transaction (AsyncLocalStorage).
import type { Dialect } from '../types/store.ts';
import Database from 'better-sqlite3';
import postgres from 'postgres';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler, type CompiledQuery, type QueryExecutorProvider } from 'kysely';
import { mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { DB } from './schema.ts';
import { breathe } from './breathe.ts';
import { demoOn, placeNow } from './place.ts';
export type { Dialect };

/** Which database this server runs on. */
/** What a write did. `lastInsertRowid` is the new row's id on Postgres too. */
export interface RunResult { changes: number; lastInsertRowid: number }

/** What a store can do; a transaction handle is a store too. */
export interface Store {
	dialect: Dialect;
	k: Kysely<DB>;
	/** Text with `?` placeholders (plugins, bookkeeping). */
	query<T>(text: string, params?: unknown[]): Promise<T[]>;
	exec(text: string, params?: unknown[]): Promise<RunResult>;
	/** Several statements at once (migrations). */
	script(text: string): Promise<void>;
	/** Run fn in one transaction holding the write lock. Inside a transaction, runs inside it. */
	transaction<T>(fn: (t: Store) => Promise<T>): Promise<T>;
	/** A consistent copy of a SQLite database to a file; Postgres says to use pg_dump. */
	backup(file: string): Promise<void>;
	close(): Promise<void>;
	readonly inTransaction: boolean;
}

const compilers = {
	sqlite: new Kysely<DB>({
		dialect: {
			createAdapter: () => new SqliteAdapter(), createDriver: () => new DummyDriver(), createIntrospector: (k) => new SqliteIntrospector(k),
			createQueryCompiler: () => new SqliteQueryCompiler()
		}
	}),
	postgres: new Kysely<DB>({
		dialect: {
			createAdapter: () => new PostgresAdapter(), createDriver: () => new DummyDriver(),
			createIntrospector: (k) => new PostgresIntrospector(k), createQueryCompiler: () => new PostgresQueryCompiler()
		}
	})
};

/**
 * `?` placeholders to `$1, $2…`, outside quoted text.
 * @param text A statement as SQLite takes it.
 * @returns The same one as Postgres takes it.
 */
export function dollarize(text: string): string {
	let n = 0;
	let out = '';
	let q: string | null = null;
	for (const ch of text) {
		if (q) {
			if (ch === q) q = null;
			out += ch;
			continue;
		}
		if (ch === "'" || ch === '"') {
			q = ch;
			out += ch;
			continue;
		}
		out += ch === '?' ? `$${++n}` : ch;
	}
	return out;
}

/** A database error in one shape for both databases. */
export function dbErrorKind(e: unknown): 'foreign_key' | 'unique' | 'check' | 'other' {
	const c = String((e as { code?: string })?.code ?? '');
	if (c === 'SQLITE_CONSTRAINT_FOREIGNKEY' || c === '23503') return 'foreign_key';
	if (c === 'SQLITE_CONSTRAINT_UNIQUE' || c === 'SQLITE_CONSTRAINT_PRIMARYKEY' || c === '23505') return 'unique';
	if (c === 'SQLITE_CONSTRAINT_CHECK' || c === '23514') return 'check';
	return 'other';
}

/** One write or transaction at a time on SQLite's write connection, within this process. */
class Queue {
	private tail: Promise<unknown> = Promise.resolve();
	run<T>(fn: () => Promise<T>): Promise<T> {
		const next = this.tail.then(fn, fn);
		this.tail = next.catch(() => undefined);
		return next;
	}
}

/**
 * SQLite, with two connections to one file: one writes, in a queue, so transactions never mix; the other only
 * reads, so a page doesn't wait for a write.
 * @param most For a demo visitor's copy, which is thrown away: the most bytes it may grow to. It asks less of the memory
 *   and the disk than a program that keeps real records.
 */
function sqliteStore(path: string, most = 0): Store {
	if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
	const w = new Database(path);
	w.pragma('journal_mode = WAL');
	w.pragma('foreign_keys = ON');
	w.pragma('busy_timeout = 5000');
	// Freed pages are zeroed, so a deleted row (a roster check, a wiped ID) doesn't linger in the file.
	w.pragma('secure_delete = ON');
	w.pragma(`synchronous = ${most ? 'OFF' : 'FULL'}`); // custody over speed: every commit reaches the disk before it is answered
	const small = (c: Database.Database) => { if (most) c.pragma('cache_size = -512'); };
	small(w);
	if (most) w.pragma(`max_page_count = ${Math.floor(most / Number(w.pragma('page_size', { simple: true })))}`);
	const queue = new Queue();
	let r: Database.Database | null = null;
	const reader = () => {
		if (path === ':memory:') return w;
		if (!r) {
			r = new Database(path, { readonly: true });
			r.pragma('busy_timeout = 5000');
			small(r);
		}
		return r;
	};
	const rows = (c: Database.Database, text: string, params: unknown[]): unknown[] => {
		const st = c.prepare(text);
		if (st.reader) return st.all(...params);
		st.run(...params);
		return [];
	};
	const change = (text: string, params: unknown[]): RunResult => {
		const st = w.prepare(text);
		if (st.reader) {
			const out = st.all(...params) as Array<{ id?: number }>;
			return { changes: out.length, lastInsertRowid: Number(out[0]?.id ?? 0) };
		}
		const x = st.run(...params);
		return { changes: x.changes, lastInsertRowid: Number(x.lastInsertRowid) };
	};
	const isRead = (text: string) => /^\s*(SELECT|WITH)\b/i.test(text);
	const make = (tx: boolean): Store => ({
		dialect: 'sqlite',
		k: compilers.sqlite,
		inTransaction: tx,
		query: async <T>(text: string, params: unknown[] = []) => {
			if (most) await breathe();
			return (tx ? rows(w, text, params) : isRead(text) ? rows(reader(), text, params) : await queue.run(async () => rows(w, text, params))) as T[];
		},
		exec: async (text, params = []) => {
			if (most) await breathe();
			return tx ? change(text, params) : queue.run(async () => change(text, params));
		},
		script: async (text) => {
			if (tx) w.exec(text);
			else await queue.run(async () => void w.exec(text));
		},
		transaction: async <T>(fn: (t: Store) => Promise<T>): Promise<T> => {
			if (tx) return fn(inner);
			return queue.run(async () => {
				w.exec('BEGIN IMMEDIATE');
				try {
					const out = await fn(inner);
					w.exec('COMMIT');
					return out;
				} catch (e) {
					if (w.inTransaction) w.exec('ROLLBACK');
					throw e;
				}
			});
		},
		backup: async (file) => {
			await w.backup(file);
		},
		close: async () => {
			r?.close();
			w.close();
		}
	});
	const inner = make(true);
	return make(false);
}

// Counts and sums come back from Postgres as bigint text; school-sized numbers fit a JS number.
const PG_TYPES = { bigint: { to: 20, from: [20], serialize: (x: number) => String(x), parse: (x: string) => Number(x) } };
/** The one advisory lock every write transaction takes: this app's "write lock" on Postgres. */
const WRITE_LOCK = 4242;

/** A missing value is NULL, as SQLite binds it (postgres.js refuses undefined). */
const nulls = (params: unknown[]) => params.map((p) => (p === undefined ? null : p)) as never[];

/**
 * Postgres, made to answer as SQLite does. Every transaction takes the same lock first, so writes come one after
 * another and a count that was read is still true when it is used.
 */
function pgStore(url: string): Store {
	const pg = postgres(url, { max: Number(process.env.PG_POOL_MAX) || 10, idle_timeout: 30, types: PG_TYPES, onnotice: () => undefined });
	const wrap = (c: postgres.Sql | postgres.TransactionSql, tx: boolean): Store => {
		const store: Store = {
			dialect: 'postgres',
			k: compilers.postgres,
			inTransaction: tx,
			query: async <T>(text: string, params: unknown[] = []) => (await c.unsafe(dollarize(text), nulls(params))) as unknown as T[],
			exec: async (text, params = []) => {
				let t = dollarize(text);
				// An INSERT says which row it made, as SQLite's lastInsertRowid does.
				if (/^\s*INSERT\b/i.test(t) && !/\bRETURNING\b/i.test(t)) t += ' RETURNING *';
				const out = await c.unsafe(t, nulls(params));
				const first = (out as unknown as Array<{ id?: number }>)[0];
				return { changes: out.count ?? 0, lastInsertRowid: Number(first?.id ?? 0) };
			},
			script: async (text) => {
				await c.unsafe(text).simple();
			},
			transaction: async <T>(fn: (t: Store) => Promise<T>): Promise<T> => {
				if (tx) return fn(store);
				return (await pg.begin(async (t) => {
					await t.unsafe(`SELECT pg_advisory_xact_lock(${WRITE_LOCK})`);
					return fn(wrap(t, true));
				})) as T;
			},
			backup: async () => {
				throw new Error('Back up a Postgres database with pg_dump (see opencinecheck.com/docs/developers/database).');
			},
			close: async () => {
				await pg.end({ timeout: 5 });
			}
		};
		return store;
	};
	return wrap(pg, false);
}

let store: Store | null = null;
let opening: Promise<Store> | null = null;

/** Open a store and bring its schema up to date: a `postgres://` address opens Postgres, anything else a SQLite file. */
export async function openStore(where: string): Promise<Store> {
	const s = /^postgres(ql)?:\/\//.test(where) ? pgStore(where) : sqliteStore(where);
	await runMigrations(s);
	return s;
}
/** Opens one visitor's copy on a demo server: a SQLite file made a moment ago by this program, so its schema is right. */
export const openCopy = async (path: string, most: number): Promise<Store> => sqliteStore(path, most);

/**
 * The app's store: DATABASE_URL (Postgres) or DATABASE_PATH (a SQLite file). On a demo server, the database of the visitor
 * this work is for, and never another.
 * @throws On a demo server, when the work is for nobody.
 */
export async function db(): Promise<Store> {
	const place = placeNow();
	if (place) return place.open();
	if (demoOn()) throw new Error('A demo server has no database of its own, and this work isn’t for any visitor.');
	if (store) return store;
	opening ??= openStore(process.env.DATABASE_URL || process.env.DATABASE_PATH || 'data/cinecheck.db').then((s) => (store = s));
	return opening;
}

/** Tests swap in their own store. */
export function useStore(s: Store | null) {
	store = s;
	opening = s ? Promise.resolve(s) : null;
}

function migrationsDir(d: Dialect): string {
	const sub = d === 'postgres' ? 'migrations/postgres' : 'migrations/sqlite';
	const candidates = [d === 'sqlite' ? process.env.MIGRATIONS_DIR : process.env.PG_MIGRATIONS_DIR, sub, join(process.cwd(), sub)].filter(Boolean) as string[];
	for (const c of candidates) if (existsSync(c)) return c;
	throw new Error(`${sub} not found`);
}

/**
 * Runs each migration file that hasn't run yet, in the order of their names, each in a transaction of its own. A
 * server never starts on tables it doesn't know.
 * @throws When a migration fails. The server then doesn't start, and that migration left nothing behind.
 */
export async function runMigrations(s: Store) {
	await s.script('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
	const dir = migrationsDir(s.dialect);
	for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
		const sqlText = readFileSync(join(dir, f), 'utf8');
		await s.transaction(async (t) => {
			// Checked under the write lock, so two processes starting at once run each migration once.
			if ((await t.query('SELECT 1 FROM _migrations WHERE name = ?', [f])).length) return;
			await t.script(sqlText);
			await t.exec('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)', [f, new Date().toISOString()]);
		});
	}
}

/** A query built with Kysely or the sql`…` template, or one compiled already. */
type Q = { compile(provider: QueryExecutorProvider): CompiledQuery } | CompiledQuery;
const compiled = (q: Q, s: Store): CompiledQuery => ('compile' in q ? q.compile(s.k) : q);
// Kysely's Postgres text uses $n; query() and exec() take `?` and number them again.
const qmarks = (c: CompiledQuery, d: Dialect) => (d === 'postgres' ? c.sql.replace(/\$\d+/g, '?') : c.sql);

// Inside `immediate`, helpers called with the same store use the open transaction.
const current = new AsyncLocalStorage<{ base: Store; t: Store; after: Array<() => Promise<void>> }>();
async function pick(s?: Store): Promise<Store> {
	const base = s ?? (await db());
	const c = current.getStore();
	return c && c.base === base ? c.t : base;
}

/**
 * Every row of a query. Values always go in through the sql`…` template, never into the text.
 * @param s The transaction to read in; without it, the database.
 */
export async function all<T>(q: Q, s?: Store): Promise<T[]> {
	const st = await pick(s);
	const c = compiled(q, st);
	return st.query<T>(qmarks(c, st.dialect), c.parameters as unknown[]);
}
/** The first row of a query, or undefined. */
export async function get<T>(q: Q, s?: Store): Promise<T | undefined> {
	return (await all<T>(q, s))[0];
}
/** Writes. */
export async function run(q: Q, s?: Store): Promise<RunResult> {
	const st = await pick(s);
	const c = compiled(q, st);
	return st.exec(qmarks(c, st.dialect), c.parameters as unknown[]);
}

/** Check-then-write under the write lock: one transaction; everything inside it sees and writes the same state. */
export async function immediate<T>(fn: () => Promise<T> | T, s?: Store): Promise<T> {
	const base = s ?? (await db());
	const c = current.getStore();
	if (c && (c.base === base || c.t === base)) return fn();
	if (base.inTransaction) return fn();
	const after: Array<() => Promise<void>> = [];
	const out = await base.transaction((t) => current.run({ base, t, after }, async () => fn()));
	// Committed: now what waited for it (plugins' after* hooks). Never inside the transaction, never after a rollback.
	for (const f of after) await f();
	return out;
}

/** Run `fn` once the transaction this code is in commits (at once outside one). A failure is logged, never thrown:
 *  what committed stays committed. */
export async function onCommit(fn: () => Promise<void>): Promise<void> {
	const safe = async () => {
		try {
			await fn();
		} catch (e) {
			console.error('[after commit] failed:', (e as Error).message);
		}
	};
	const c = current.getStore();
	if (c) c.after.push(safe);
	else await safe();
}

/** Is this code inside a transaction on this store already? */
export async function inTransaction(s?: Store): Promise<boolean> {
	const base = s ?? (await db());
	const c = current.getStore();
	return base.inTransaction || (!!c && (c.base === base || c.t === base));
}

const why = new AsyncLocalStorage<string>();
/** Every audit line `fn` writes says it was `cause` that did it ("workflows:12"). */
export const because = <T>(cause: string, fn: () => Promise<T>): Promise<T> => why.run(cause.slice(0, 60), fn);

/** What `because` said, inside what it does; null outside. */
export const causeNow = (): string | null => why.getStore() ?? null;

/** The store helpers use right now: the open transaction inside `immediate`, else the app's. */
export const here = (s?: Store) => pick(s);

/** The time now, as every time is stored: UTC, as ISO text, so it sorts as it reads. */
export const nowIso = () => new Date().toISOString();

/**
 * Writes a line of the audit log. Called in the same transaction as the change, so there is no change without its
 * line.
 * @param action A short name like `item_changed`; activity.ts has its words.
 * @param data What is worth knowing later. Never a password, a key or a token.
 */
export async function audit(action: string, entity: string, entityId: number | null, data: Record<string, number | string | boolean> = {}, staffId: number | null = null, s?: Store) {
	const st = await pick(s), cause = why.getStore();
	if (cause) data = { ...data, cause };
	await st.exec('INSERT INTO audit_log (at, staff_id, action, entity, entity_id, data) VALUES (?, ?, ?, ?, ?, ?)', [nowIso(), staffId, action, entity, entityId, JSON.stringify(data)]);
}

/** Map with an async function, one at a time (inside a transaction the queries must not interleave). */
export async function each<T, U>(xs: readonly T[], f: (x: T, i: number) => Promise<U>): Promise<U[]> {
	const out: U[] = [];
	for (let i = 0; i < xs.length; i++) out.push(await f(xs[i], i));
	return out;
}

/**
 * Tables whose rows would stop a delete of `table` row `id` (a foreign key with no ON DELETE action), read from the
 * database's own catalog, so plugin tables count too. Asked before deleting: on Postgres a failed
 * DELETE aborts the whole transaction, so the refusal has to come before the statement.
 * @param table The row's table.
 * @param id The row.
 * @returns The tables' names. Empty when nothing stands in the way.
 */
export async function blockingRefs(table: string, id: number, s?: Store): Promise<string[]> {
	const st = await pick(s);
	const refs =
		st.dialect === 'postgres'
			? await st.query<{ tbl: string; col: string }>(
					`SELECT c.conrelid::regclass::text AS tbl, a.attname AS col FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
					 WHERE c.contype = 'f' AND c.confrelid = ?::regclass AND c.confdeltype IN ('a', 'r') AND array_length(c.conkey, 1) = 1`,
					[table]
				)
			: await st.query<{ tbl: string; col: string }>(
					`SELECT m.name AS tbl, f."from" AS col FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
					 WHERE m.type = 'table' AND f."table" = ? AND upper(f.on_delete) IN ('NO ACTION', 'RESTRICT')`,
					[table]
				);
	const out: string[] = [];
	for (const r of refs) {
		if (!/^[a-z_][a-z0-9_]*$/i.test(r.tbl) || !/^[a-z_][a-z0-9_]*$/i.test(r.col)) continue;
		if ((await st.query(`SELECT 1 AS x FROM "${r.tbl}" WHERE "${r.col}" = ? LIMIT 1`, [id])).length) out.push(r.tbl);
	}
	return [...new Set(out)];
}
