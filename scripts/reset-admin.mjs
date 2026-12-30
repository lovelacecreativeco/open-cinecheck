// Reset an administrator's password from the command line, for when nobody can sign in.
//   node scripts/reset-admin.mjs <email> <new password>   (DATABASE_URL for Postgres, else DATABASE_PATH, default data/cinecheck.db)
//   docker compose exec cinecheck node scripts/reset-admin.mjs <email> <new password>
// The account is made an administrator again if it wasn't, put back if it was removed, and signed out everywhere. Its second
// step is taken away too, for a lost phone, and administrators don't need one until somebody ticks it again under Settings,
// Roles: on a server that lost its key, nobody could set a new one up.
import { randomBytes, scryptSync } from 'node:crypto';
import { existsSync } from 'node:fs';

const [email, pw] = process.argv.slice(2);
if (!email || !pw) {
	console.error('Usage: node scripts/reset-admin.mjs <email> <new password>');
	process.exit(2);
}
if (pw.length < 10 || pw.length > 1000) {
	console.error('Use a password of 10 to 1,000 characters.');
	process.exit(2);
}
// The same format as src/lib/server/auth.ts hashPassword.
const cost = { N: 16384, r: 8, p: 5 };
const salt = randomBytes(16);
const hash = `scrypt$${cost.N}:${cost.r}:${cost.p}$${salt.toString('base64')}$${scryptSync(pw, salt, 64, cost).toString('base64')}`;
const now = new Date().toISOString();
const url = process.env.DATABASE_URL || '';
/** Administrators needed a second step until now. */
let freed = false;
const nobody = (list) => {
	console.error(`Nobody signs in with ${email}. Administrators: ${list.join(', ') || 'none'}.`);
	process.exit(1);
};

if (/^postgres(ql)?:\/\//.test(url)) {
	const { default: postgres } = await import('postgres');
	const pg = postgres(url, { max: 1, onnotice: () => {} });
	const [st] = await pg`SELECT id FROM staff WHERE lower(email) = ${email.toLowerCase()}`;
	if (!st) {
		const list = (await pg`SELECT email FROM staff WHERE role = 'admin'`).map((r) => r.email);
		await pg.end();
		nobody(list);
	}
	await pg.begin(async (t) => {
		await t`UPDATE staff SET password_hash = ${hash}, role = 'admin', removed_at = NULL WHERE id = ${st.id}`;
		await t`DELETE FROM sessions WHERE staff_id = ${st.id}`;
		const [has] = await t`SELECT to_regclass('second_steps') AS x`;
		if (has.x) await t`DELETE FROM second_steps WHERE staff_id = ${st.id}`;
		freed = (await t`UPDATE settings SET value = '0' WHERE key = 'second_step_admin' AND value = '1'`).count > 0;
		await t`INSERT INTO audit_log (at, staff_id, action, entity, entity_id, data) VALUES (${now}, NULL, 'admin_reset_from_command_line', 'staff', ${st.id}, '{}')`;
	});
	await pg.end();
} else {
	const path = process.env.DATABASE_PATH || 'data/cinecheck.db';
	if (!existsSync(path)) {
		console.error(`No database at ${path}. Set DATABASE_PATH to the file (or DATABASE_URL for Postgres).`);
		process.exit(1);
	}
	const { default: Database } = await import('better-sqlite3');
	const db = new Database(path);
	db.pragma('busy_timeout = 5000');
	const st = db.prepare('SELECT id FROM staff WHERE lower(email) = ?').get(email.toLowerCase());
	if (!st) nobody(db.prepare("SELECT email FROM staff WHERE role = 'admin'").all().map((r) => r.email));
	const hasRemoved = db.prepare("SELECT 1 FROM pragma_table_info('staff') WHERE name = 'removed_at'").get();
	db.transaction(() => {
		db.prepare(`UPDATE staff SET password_hash = ?, role = 'admin'${hasRemoved ? ', removed_at = NULL' : ''} WHERE id = ?`).run(hash, st.id);
		db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(st.id);
		if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'second_steps'").get()) db.prepare('DELETE FROM second_steps WHERE staff_id = ?').run(st.id);
		freed = db.prepare("UPDATE settings SET value = '0' WHERE key = 'second_step_admin' AND value = '1'").run().changes > 0;
		db.prepare('INSERT INTO audit_log (at, staff_id, action, entity, entity_id, data) VALUES (?, NULL, ?, ?, ?, ?)').run(now, 'admin_reset_from_command_line', 'staff', st.id, '{}');
	})();
	db.close();
}
console.log(`Done. ${email} is an administrator with the new password and no second step, signed out everywhere.`);
if (freed) console.log('Administrators needed a second step. They don’t now: tick it again under Settings, Roles, once you are in.');
