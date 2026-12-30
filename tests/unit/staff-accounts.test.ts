// Settings → People, through its own actions: your own password needs the one you have now, someone else's needs the
// permission and nothing above your own, a new password or a removal signs that person out, and the last administrator stays.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { hashPassword, verifyPassword } from '../../src/lib/server/auth';
import { actions } from '../../src/routes/admin/settings/people/+page.server';
import { freshWhere } from '../fresh-db';

const ADMIN = 1, MANAGER = 2, WORKER = 3;
let s: Store;
beforeEach(async () => {
	s = await openStore(await freshWhere('cc-accounts'));
	useStore(s);
	const at = new Date().toISOString();
	for (const [n, role] of [['Admin', 'admin'], ['Manager', 'staff'], ['Worker', 'staff']])
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${n}, ${`${n.toLowerCase()}@example.org`}, ${await hashPassword('the old password')}, ${role}, ${at})`, s);
	for (const id of [ADMIN, MANAGER, WORKER]) await run(sql`INSERT INTO sessions (id, staff_id, created_at, expires_at) VALUES (${`t${id}`}, ${id}, ${at}, ${new Date(Date.now() + 3600_000).toISOString()})`, s);
});

// The manager may manage staff but holds nothing else; the worker holds nothing here.
const who = {
	admin: { id: ADMIN, name: 'Admin', role: 'admin', all: true, perms: ['settings', 'staff'] },
	manager: { id: MANAGER, name: 'Manager', role: 'staff', all: false, perms: ['staff', 'settings.see'] },
	worker: { id: WORKER, name: 'Worker', role: 'staff', all: false, perms: ['settings.see'] }
};
const post = (as: keyof typeof who, form: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(form)) f.set(k, v);
	return { request: new Request('http://x/', { method: 'POST', body: f }), locals: { staff: who[as] }, cookies: { get: () => undefined } } as never;
};
const opens = async (id: number, pw: string) => verifyPassword(pw, (await get<{ password_hash: string }>(sql`SELECT password_hash FROM staff WHERE id = ${id}`, s))!.password_hash);
const sessions = async () => (await all<{ staff_id: number }>(sql`SELECT staff_id FROM sessions ORDER BY staff_id`, s)).map((r) => Number(r.staff_id));

describe('a password', () => {
	it('of your own changes only with the one you have now', async () => {
		expect(await actions.password(post('worker', { current_password: 'a wrong one', new_password: 'a brand new one' }))).toMatchObject({ status: 400 });
		expect(await opens(WORKER, 'the old password')).toBe(true);
		expect(await actions.password(post('worker', { current_password: 'the old password', new_password: 'a brand new one' }))).toMatchObject({ saved: true });
		expect(await opens(WORKER, 'a brand new one')).toBe(true);
	});

	it('of someone else needs the permission, and never someone who can do more than you', async () => {
		const to = (id: number) => ({ who: String(id), new_password: 'taken over now' });
		await expect(actions.password(post('worker', to(MANAGER)))).rejects.toMatchObject({ status: 403 });
		expect(await actions.password(post('manager', to(ADMIN)))).toMatchObject({ status: 403 });
		for (const id of [ADMIN, MANAGER]) expect(await opens(id, 'the old password')).toBe(true);
		expect(await actions.password(post('admin', to(WORKER)))).toMatchObject({ saved: true });
		expect(await opens(WORKER, 'taken over now')).toBe(true);
		// Whoever was signed in with the old one is signed out.
		expect(await sessions()).toEqual([ADMIN, MANAGER]);
	});
});

describe('signing out elsewhere and removing', () => {
	it('reach nobody who can do more than you', async () => {
		await expect(actions.signOutOthers(post('worker', { who: String(MANAGER) }))).rejects.toMatchObject({ status: 403 });
		expect(await actions.signOutOthers(post('manager', { who: String(ADMIN) }))).toMatchObject({ status: 403 });
		await expect(actions.removeStaff(post('worker', { who: String(MANAGER), sure: 'yes' }))).rejects.toMatchObject({ status: 403 });
		expect(await actions.removeStaff(post('manager', { who: String(ADMIN), sure: 'yes' }))).toMatchObject({ status: 403 });
		expect(await sessions()).toEqual([ADMIN, MANAGER, WORKER]);
	});

	it('ends their sessions, asks first, and keeps the last administrator', async () => {
		expect(await actions.removeStaff(post('admin', { who: String(WORKER) }))).toMatchObject({ status: 400 });
		expect(await actions.removeStaff(post('admin', { who: String(ADMIN), sure: 'yes' }))).toMatchObject({ status: 409 });
		expect(await actions.removeStaff(post('admin', { who: String(WORKER), sure: 'yes' }))).toMatchObject({ saved: true });
		expect(await sessions()).toEqual([ADMIN, MANAGER]);
		expect((await all(sql`SELECT id FROM staff WHERE removed_at IS NULL`, s)).length).toBe(2);
	});
});
