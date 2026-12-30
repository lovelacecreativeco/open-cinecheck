// For the browser tests on Postgres (E2E_PG=postgres://… address of a server the tests may create databases on):
// makes a fresh, empty database and prints its address. playwright.config.ts starts the app on it.
import postgres from 'postgres';

const admin = process.env.E2E_PG;
const name = 'cinecheck_e2e';
const pg = postgres(admin, { max: 1, onnotice: () => {} });
await pg.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
await pg.unsafe(`CREATE DATABASE ${name}`);
await pg.end();
const u = new URL(admin);
u.pathname = `/${name}`;
process.stdout.write(u.toString());
