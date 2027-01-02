// Every database step exists for both databases, with the same file name (opencinecheck.com/docs/developers/database).
import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';

const list = (d: string) => readdirSync(`migrations/${d}`).filter((f) => f.endsWith('.sql')).sort();

describe('migrations', () => {
	it('each SQLite step has a Postgres file of the same name, and nothing more', () => {
		expect(list('postgres')).toEqual(list('sqlite'));
	});
});
