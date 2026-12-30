// Where this copy's source code is (the AGPL asks anyone who runs a changed copy on a network to offer it), and
// how its data is backed up, which depends on the database.

/** Where this program's source is, when the server doesn't name a copy of its own. */
export const DEFAULT_SOURCE_URL = 'https://github.com/lovelacecreativeco/open-cinecheck';

/** The source code's address: `SOURCE_URL` when it is a plain http(s) address (a fork's own), else the project's. */
export function sourceUrl(env: Record<string, string | undefined> = process.env): string {
	const v = env.SOURCE_URL?.trim();
	return v && /^https?:\/\/[^\s"'<>]+$/i.test(v) ? v.replace(/\/+$/, '') : DEFAULT_SOURCE_URL;
}

/** A page of the docs beside the source: on GitHub the file's page; elsewhere the source's own address. */
export function docsUrl(file: string, source = sourceUrl()): string {
	return /^https:\/\/github\.com\/[^/]+\/[^/]+$/i.test(source) ? `${source}/blob/main/docs/${file}` : source;
}

/** The line that backs up a Postgres database to one file. */
export const PG_DUMP = 'pg_dump -Fc "$DATABASE_URL" > cinecheck.dump';

/** How this server is backed up: a file to download on SQLite, or the commands for Postgres. */
export type BackupWay =
	| { kind: 'download' }
	| { kind: 'pg_dump'; backup: string; restore: string; docs: string };

/** SQLite keeps everything in one file that Settings can hand over; Postgres is backed up on the server with pg_dump. */
export function backupWay(dialect: string, source = sourceUrl()): BackupWay {
	if (dialect === 'sqlite') return { kind: 'download' };
	return {
		kind: 'pg_dump',
		backup: PG_DUMP,
		restore: 'pg_restore --clean -d "$DATABASE_URL" cinecheck.dump',
		docs: docsUrl('database.md', source)
	};
}
