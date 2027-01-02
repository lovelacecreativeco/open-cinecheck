import { requirePerm } from '$lib/server/roles';
import { can } from '$lib/permissions';
import { error } from '@sveltejs/kit';
import { createReadStream, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audit, db } from '$lib/server/db';
import { copyPath } from '$lib/server/backups';
import { PG_DUMP } from '$lib/server/source';

// Download a backup: SQLite's own backup API writes one consistent file, WAL and all, while the app runs.
// On Postgres the database is backed up with pg_dump instead (opencinecheck.com/docs/developers/database), and this says so.
// Administrators only. The copy is made in a private temporary folder and removed once it has been read.
/**
 * A copy of the whole database, made while the program runs. It is one file and can be put back as it is. The
 * audit log keeps that it was downloaded. With `?copy=` it is one of the copies made at night instead.
 * @throws error(403) without `settings`; error(400) for a request that makes no sense; error(404) for a copy that isn't there.
 */
export const GET = async ({ locals, url }) => {
	requirePerm(locals, 'settings');
	if (!can(locals.staff, 'settings')) error(403, 'Only an administrator can download a backup.');
	const copy = url.searchParams.get('copy');
	if (copy !== null) {
		const at = await copyPath(copy);
		if (!at) error(404, 'That copy isn’t there any more.');
		const bytes = statSync(at).size;
		await audit('backup_downloaded', 'settings', null, { bytes, copy }, locals.staff!.id);
		return new Response(Readable.toWeb(createReadStream(at)) as ReadableStream, {
			headers: { 'content-type': 'application/vnd.sqlite3', 'content-length': String(bytes), 'content-disposition': `attachment; filename="${copy}"`, 'cache-control': 'no-store' }
		});
	}
	const dir = mkdtempSync(join(tmpdir(), 'cinecheck-backup-'));
	const file = join(dir, 'backup.db');
	try {
		const s = await db();
		// Settings offers no download on Postgres; an old bookmark gets the same advice the Backup card shows.
		if (s.dialect !== 'sqlite') error(400, `This program keeps its data in Postgres, so there is no file to download. Back it up on the server with: ${PG_DUMP} (Settings → Backup says more).`);
		await s.backup(file);
		const bytes = readFileSync(file);
		await audit('backup_downloaded', 'settings', null, { bytes: bytes.length }, locals.staff!.id);
		const day = new Date().toISOString().slice(0, 10);
		return new Response(bytes, {
			headers: {
				'content-type': 'application/vnd.sqlite3',
				'content-disposition': `attachment; filename="cinecheck-backup-${day}.db"`,
				'cache-control': 'no-store'
			}
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};
