// A link to choose your own password: works once, for the right person, only while whoever made it may still manage them,
// and never tells a copy of the database, the log or a second reader anything.
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingEmail, Plugin } from '../../src/lib/plugin-api';
import { createSession, hashPassword, setPassword, staffForSession, verifyPassword } from '../../src/lib/server/auth';
import { changeAutoEmail } from '../../src/lib/server/auto-emails';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { sendWaiting } from '../../src/lib/server/email-queue';
import { choosePassword, givePasswordLink, LINK_HOURS, linksWaiting, personOfLink } from '../../src/lib/server/password-links';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { freshWhere } from '../fresh-db';

let s: Store, boss = 0, jo = 0;
const outbox: OutgoingEmail[] = [], HERE = 'https://gear.example.org', NEW = 'four words in a row';
const mailer: Plugin = { id: 'mailer', name: 'Mailer', description: 'x', version: 1, migrations: [], email: { label: 'Test', ready: () => null, async send(_c, e) { outbox.push(e); return { ok: true, id: 'x' }; } } };
const staff = async (name: string, role: string) => (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${`${name.toLowerCase()}@example.org`}, ${await hashPassword('the old password')}, ${role}, ${new Date().toISOString()})`, s)).lastInsertRowid as number;
const give = async (who = jo, by = boss) => { const g = (await givePasswordLink(who, by, HERE, new Date(), s))!; return { ...g, token: g.link.split('/').pop()! }; };
const works = async (token: string, now?: Date) => !!(await personOfLink(token, now, s));
const has = async (id: number, pw: string) => verifyPassword(pw, (await get<{ password_hash: string }>(sql`SELECT password_hash FROM staff WHERE id = ${id}`, s))!.password_hash);

beforeEach(async () => {
	process.env.SECRET_KEY ??= 'unit-test-secret-key-0123456789';
	s = await openStore(await freshWhere('cc-links'));
	useStore(s);
	outbox.length = 0;
	setPluginSource(() => [mailer]);
	boss = await staff('Boss', 'admin');
	jo = await staff('Jo', 'staff');
});

describe('a link to choose a password', () => {
	it('sets it once, signs them out everywhere, and is used up', async () => {
		const g = await give(), session = await createSession(jo, s);
		expect(g.link).toMatch(/^https:\/\/gear\.example\.org\/admin\/signin\/password\/[\w-]{43}$/);
		expect(await personOfLink(g.token, undefined, s)).toEqual({ id: jo, name: 'Jo', email: 'jo@example.org' });
		expect(await personOfLink(g.token, undefined, s)).toBeTruthy(); // looking uses nothing up
		expect(await choosePassword(g.token, 'short', undefined, s)).toMatchObject({ ok: false, gone: false });
		expect([...(await linksWaiting(new Date(), s)).keys()]).toEqual([jo]);
		expect(await choosePassword(g.token, NEW, undefined, s)).toEqual({ ok: true, id: jo, email: 'jo@example.org' });
		expect(await has(jo, NEW)).toBe(true);
		expect(await staffForSession(session.token, s)).toBeNull();
		expect(await choosePassword(g.token, 'another long one', undefined, s)).toMatchObject({ ok: false, gone: true });
		expect(await has(jo, NEW)).toBe(true);
		expect((await linksWaiting(new Date(), s)).size).toBe(0);
	});
	it('two presses at once set one password', async () => {
		const g = await give();
		const both = await Promise.all([choosePassword(g.token, 'the first of the two', undefined, s), choosePassword(g.token, 'the second of the two', undefined, s)]);
		expect(both.filter((r) => r.ok)).toHaveLength(1);
	});
	it('stops when it is old, when there is a newer one, and when the password changed another way', async () => {
		const a = await give(), b = await give();
		expect([await works(a.token), await works(b.token)]).toEqual([false, true]);
		const later = (h: number) => new Date(Date.now() + h * 3600_000);
		expect([await works(b.token, later(LINK_HOURS - 1)), await works(b.token, later(LINK_HOURS + 1))]).toEqual([true, false]);
		await setPassword(jo, 'set by an administrator', undefined, s);
		expect(await works(b.token)).toBe(false);
	});
	it('stops when either of them leaves, or whoever made it may no longer manage that person', async () => {
		const g = await give(), kept = await staff('Lead', 'staff');
		await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Lead', '["staff","settings.see"]', ${new Date().toISOString()})`, s);
		await run(sql`UPDATE staff SET role_id = (SELECT max(id) FROM roles) WHERE id = ${kept}`, s);
		await run(sql`INSERT INTO roles (name, permissions, created_at) VALUES ('Desk', '["settings.see"]', ${new Date().toISOString()})`, s);
		await run(sql`UPDATE staff SET role_id = (SELECT max(id) FROM roles) WHERE id = ${jo}`, s);
		const l = await give(jo, kept);
		expect([await works(g.token), await works(l.token)]).toEqual([false, true]);
		// Jo becomes an administrator before using it: a link made by somebody below them is no way in.
		await run(sql`UPDATE staff SET role = 'admin' WHERE id = ${jo}`, s);
		expect(await works(l.token)).toBe(false);
		await run(sql`UPDATE staff SET role = 'staff' WHERE id = ${jo}`, s);
		expect(await works(l.token)).toBe(true);
		await run(sql`UPDATE staff SET removed_at = 'x' WHERE id = ${kept}`, s);
		expect(await works(l.token)).toBe(false);
		const last = await give();
		await run(sql`UPDATE staff SET removed_at = 'x' WHERE id = ${jo}`, s);
		expect(await works(last.token)).toBe(false);
		expect(await givePasswordLink(jo, boss, HERE, new Date(), s)).toBeNull();
	});
	it('nothing kept opens it: not the table, the log or the email log; wrong tokens open nothing', async () => {
		await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>')`, s);
		await setEnabled('mailer', true, null, s);
		const g = await give();
		expect(g.did).toBe('queued');
		const kept = JSON.stringify([await all(sql`SELECT * FROM password_links`, s), await all(sql`SELECT * FROM audit_log`, s), await all(sql`SELECT * FROM email_log`, s), await all(sql`SELECT * FROM email_outbox`, s)]);
		expect(kept).not.toContain(g.token);
		await sendWaiting(s);
		expect(outbox).toHaveLength(1);
		expect(outbox[0]).toMatchObject({ to: 'jo@example.org' });
		expect(outbox[0].text).toContain(g.link);
		expect(await all(sql`SELECT * FROM email_outbox`, s)).toEqual([]);
		for (const bad of ['', 'x', g.token.slice(1), `${g.token}x`, g.token.toLowerCase() === g.token ? 'a' : g.token.toLowerCase(), '../'.repeat(20)]) expect(await works(bad), bad).toBe(false);
	});
	it('with its email turned off, the link is still made and nothing is sent', async () => {
		await run(sql`INSERT INTO settings (key, value) VALUES ('email_via', 'plugin:mailer'), ('email_from', 'Gear Room <gear@example.org>')`, s);
		await setEnabled('mailer', true, null, s);
		await changeAutoEmail('core.choose_password', { on: false }, null, s);
		const g = await give();
		expect(g.did).toBe('off');
		expect(await works(g.token)).toBe(true);
		await sendWaiting(s);
		expect(outbox).toEqual([]);
	});
});
