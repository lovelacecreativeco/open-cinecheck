// Roles and permissions (opencinecheck.com/docs/settings/roles): the guard, the built-in roles, the route table, and the writes that can
// never leave the program without an administrator.
import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all, type Store } from '../../src/lib/server/db';
import { setPluginSource, setEnabled } from '../../src/lib/server/plugins';
import { assignRole, holderFor, holderOfStaff, knownPermissions, removeRole, saveRole, parseRoleChoice } from '../../src/lib/server/roles';
import { actionOf, can, cleanPermissions, CORE_PERMISSIONS, grantFor, grantProblem, lacking, roleEditProblem, targetProblem, pluginPagePermission, pluginPermissions, pluginRole, roleChangeProblem, roleNameProblem, routePermission } from '../../src/lib/permissions';
import type { Plugin } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

// A tiny seeded random source, so a failure can be run again.
function rng(seed: number) {
	let x = seed >>> 0 || 1;
	return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const known = [...CORE_PERMISSIONS, ...pluginPermissions({ id: 'rooms', name: 'Room bookings', permissions: [{ key: 'rooms.approve', label: 'Approve', admin: true }] })];

describe('the guard', () => {
	it('property: for random roles, a request is allowed exactly when the role holds the permission', () => {
		const r = rng(20261209);
		const keys = known.map((p) => p.key).concat(['made.up', 'settings.secret', '']);
		for (let run = 0; run < 2000; run++) {
			const role = keys.filter(() => r() < 0.4);
			const holder = grantFor('staff', role, known);
			for (const perm of keys) {
				const listed = role.includes(perm) && known.some((p) => p.key === perm);
				expect(can(holder, perm)).toBe(listed);
			}
		}
	});

	it('Administrator holds everything, even a permission nobody declared; nobody holds anything signed out', () => {
		const admin = grantFor('admin', null, known);
		for (const p of [...known.map((k) => k.key), 'made.up']) expect(can(admin, p)).toBe(true);
		expect(can(null, 'bookings')).toBe(false);
		expect(can(undefined, 'checkout')).toBe(false);
		// A role's list can't name administrator powers it isn't given: a forged "all" is only honoured as true.
		expect(can({ all: false, perms: [] }, 'settings')).toBe(false);
	});

	it('Staff holds every permission not marked for administrators, as before roles existed', () => {
		const staff = grantFor('staff', null, known);
		expect(can(staff, 'checkout')).toBe(true);
		expect(can(staff, 'settings.see')).toBe(true);
		expect(can(staff, 'rooms.use')).toBe(true);
		expect(can(staff, 'settings')).toBe(false);
		expect(can(staff, 'staff')).toBe(false);
		expect(can(staff, 'rooms.admin')).toBe(false);
		expect(can(staff, 'rooms.approve')).toBe(false);
		expect(pluginRole(staff, 'rooms')).toBe('staff');
		expect(pluginRole(grantFor('admin', null, known), 'rooms')).toBe('admin');
	});

	it('a plugin declares only its own permissions', () => {
		const p = pluginPermissions({ id: 'demo', name: 'Demo', permissions: [{ key: 'demo.x', label: 'X' }, { key: 'other.y', label: 'Y' }, { key: 'demo.use', label: 'again' }, { key: 'demo.BAD KEY', label: 'Z' }] });
		expect(p.map((x) => x.key)).toEqual(['demo.use', 'demo.admin', 'demo.x']);
		expect(pluginPagePermission('demo', {})).toBe('demo.use');
		expect(pluginPagePermission('demo', { admin: true })).toBe('demo.admin');
		expect(pluginPagePermission('demo', { permission: 'demo.x' })).toBe('demo.x');
		expect(pluginPagePermission('demo', { permission: 'settings' })).toBe('demo.use');
	});

	it('cleans posted permissions and names', () => {
		expect(cleanPermissions(['checkin', 'nope', 'checkout', 'checkin'], known)).toEqual(['checkout', 'checkin']);
		expect(roleNameProblem('')).toMatch(/name/);
		expect(roleNameProblem('Administrator')).toMatch(/built-in/);
		expect(roleNameProblem('Counter only')).toBeNull();
		expect(parseRoleChoice('r12')).toBe(12);
		expect(parseRoleChoice('admin')).toBe('admin');
		expect(parseRoleChoice('r-1')).toBeNull();
	});
});

describe('which permission a core address needs', () => {
	const q = (s: string) => actionOf(new URLSearchParams(s));
	it('maps pages and actions', () => {
		expect(routePermission('/bookings/12', 'POST', q('/scan'))).toBe('checkout');
		expect(routePermission('/bookings/12', 'POST', q('/checkin'))).toBe('checkin');
		expect(routePermission('/bookings/12', 'POST', q('/cancel'))).toBe('bookings');
		// Every spelling the page reads as booking 12.
		for (const id of ['12 ', '12.0', '+12', '0xc', '1.2e1', '12\t']) expect(routePermission(`/bookings/${id}`, 'POST', q('/cancel')), id).toBe('bookings');
		expect(routePermission('/bookings/12', 'POST', q('/constructor'))).toBe('bookings');
		expect(routePermission('/bookings/12', 'GET', 'default')).toBeNull();
		expect(routePermission('/bookings/new', 'GET', 'default')).toBe('bookings');
		expect(routePermission('/checkin', 'POST', 'default')).toBe('checkin');
		expect(routePermission('/checkin', 'GET', 'default')).toBe('checkin');
		expect(routePermission('/settings', 'GET', 'default')).toBe('settings.see');
		expect(routePermission('/settings/general', 'POST', q('/scheme'))).toBeNull();
		expect(routePermission('/settings/general', 'POST', q('/program'))).toBe('settings');
		expect(routePermission('/settings/general', 'POST', q('/role'))).toBe('staff');
		expect(routePermission('/settings/general', 'POST', q('/unknown'))).toBe('settings');
		expect(routePermission('/settings/colors', 'POST', q('/colors'))).toBe('settings');
		expect(routePermission('/settings', 'POST', q('/scheme'))).toBe('settings');
		expect(routePermission('/settings/roles', 'GET', 'default')).toBe('staff');
		expect(routePermission('/settings/plugins', 'GET', 'default')).toBe('settings.see');
		expect(routePermission('/settings/plugins', 'POST', q('/install'))).toBe('settings');
		expect(routePermission('/settings/backup', 'GET', 'default')).toBe('settings');
		expect(routePermission('/models/3', 'POST', q('/save'))).toBe('catalog');
		expect(routePermission('/models/3', 'GET', 'default')).toBeNull();
		expect(routePermission('/borrowers', 'GET', 'default')).toBe('borrowers');
		expect(routePermission('/who', 'GET', 'default')).toBe('reports');
		expect(routePermission('/who.csv', 'GET', 'default')).toBe('reports');
		expect(routePermission('/bookings.csv', 'GET', 'default')).toBe('reports');
		expect(routePermission('/labels.pdf', 'GET', 'default')).toBe('labels');
		expect(routePermission('/', 'GET', 'default')).toBeNull();
	});
});

describe('the last administrator', () => {
	it('refuses a change that would leave no administrator', () => {
		expect(roleChangeProblem({ role: 'admin' }, 'staff', 1)).toMatch(/only administrator/);
		expect(roleChangeProblem({ role: 'admin' }, 7, 1)).toMatch(/only administrator/);
		expect(roleChangeProblem({ role: 'admin' }, 'admin', 1)).toBeNull();
		expect(roleChangeProblem({ role: 'admin' }, 'staff', 2)).toBeNull();
		expect(roleChangeProblem({ role: 'staff' }, 'staff', 0)).toBeNull();
	});
});

describe('roles in the database', () => {
	let s: Store;
	const extra: Plugin = { id: 'extra', name: 'Extra', description: 'x', version: 1, migrations: [], permissions: [{ key: 'extra.approve', label: 'Approve extras', admin: true }] };
	beforeEach(async () => {
		s = await openStore(await freshWhere('roles'));
		setPluginSource(() => [extra]);
	});
	const person = async (role: 'admin' | 'staff', email: string) => (await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('P', ${email}, 'x', ${role}, ${new Date().toISOString()})`, s)).lastInsertRowid;

	it('makes, assigns, changes and removes a role; the last administrator keeps every permission; changes are audited with ids', async () => {
		const admin = await person('admin', 'a@example.org');
		const worker = await person('staff', 'w@example.org');
		expect((await saveRole({ name: '', permissions: [] }, admin, s)).ok).toBe(false);
		const made = await saveRole({ name: 'Counter only', permissions: ['checkout', 'checkin', 'settings.bogus'] }, admin, s);
		expect(made.ok).toBe(true);
		const id = made.ok ? made.id : 0;
		expect((await saveRole({ name: 'counter ONLY', permissions: ['checkout'] }, admin, s)).ok).toBe(false);

		expect((await assignRole(worker, id, admin, s)).ok).toBe(true);
		const row = (await get<{ role: 'admin' | 'staff'; role_id: number; role_perms: string }>(sql`SELECT st.role, st.role_id, r.permissions AS role_perms FROM staff st JOIN roles r ON r.id = st.role_id WHERE st.id = ${worker}`, s))!;
		const held = await holderFor(row, s);
		expect(held.perms).toEqual(['checkout', 'checkin']);
		expect(can(held, 'settings.see')).toBe(false);

		// The only administrator can't take another role, not even themselves.
		const lock = await assignRole(admin, 'staff', admin, s);
		expect(lock.ok).toBe(false);
		expect(lock.message).toMatch(/only administrator/);
		expect((await assignRole(admin, id, admin, s)).ok).toBe(false);
		expect(can(await holderFor({ role: 'admin' }, s), 'staff')).toBe(true);
		// With a second administrator, the first may step down.
		expect((await assignRole(worker, 'admin', admin, s)).ok).toBe(true);
		expect((await get<{ role_id: number | null }>(sql`SELECT role_id FROM staff WHERE id = ${worker}`, s))!.role_id).toBeNull();
		expect((await assignRole(admin, 'staff', worker, s)).ok).toBe(true);

		// A role in use can't be removed; an unused one can.
		await assignRole(admin, id, worker, s);
		expect((await removeRole(id, worker, s)).ok).toBe(false);
		await assignRole(admin, 'staff', worker, s);
		expect((await removeRole(id, worker, s)).ok).toBe(true);
		expect((await assignRole(admin, id, worker, s)).ok).toBe(false);

		const log = await all<{ action: string; data: string }>(sql`SELECT action, data FROM audit_log WHERE action IN ('role_added', 'staff_role_changed', 'role_removed') ORDER BY id`, s);
		expect(log.map((l) => l.action)).toContain('staff_role_changed');
		for (const l of log) for (const v of Object.values(JSON.parse(l.data))) expect(typeof v === 'number' || typeof v === 'string').toBe(true);
		expect(log.some((l) => l.data.includes('Counter'))).toBe(false);
	});

	it('lists an installed plugin’s declared permissions and keeps a switched-off plugin’s on the role', async () => {
		const admin = await person('admin', 'a2@example.org');
		expect((await knownPermissions(s)).some((p) => p.key === 'extra.approve')).toBe(false);
		await setEnabled('extra', true, admin, s);
		const keys = (await knownPermissions(s)).map((p) => p.key);
		expect(keys).toEqual(expect.arrayContaining(['extra.use', 'extra.admin', 'extra.approve']));
		const made = await saveRole({ name: 'Approver', permissions: ['extra.approve'] }, admin, s);
		const id = made.ok ? made.id : 0;
		await setEnabled('extra', false, admin, s);
		await saveRole({ id, name: 'Approver', permissions: ['checkin'] }, admin, s);
		const kept = JSON.parse((await get<{ permissions: string }>(sql`SELECT permissions FROM roles WHERE id = ${id}`, s))!.permissions);
		expect(kept).toEqual(['checkin', 'extra.approve']);
	});
});

describe('nobody hands out more than they hold', () => {
	const admin = grantFor('admin', null, known);
	const manager = grantFor('staff', ['staff', 'settings.see', 'checkin'], known);
	const staffRole = grantFor('staff', null, known);

	it('a people manager can’t give Administrator, Staff, or a role with Backup or a plugin’s administration', () => {
		expect(grantProblem(manager, admin, known)).toMatch(/Only an administrator can make someone an administrator/);
		expect(grantProblem(manager, staffRole, known)).toMatch(/can do things you can’t/);
		expect(grantProblem(manager, grantFor('staff', ['settings'], known), known)).toMatch(/“Change settings”/);
		expect(grantProblem(manager, grantFor('staff', ['rooms.admin'], known), known)).toMatch(/Manage Room bookings/);
		expect(grantProblem(manager, grantFor('staff', ['checkin', 'settings.see'], known), known)).toBeNull();
		expect(grantProblem(manager, manager, known)).toBeNull();
	});

	it('an administrator can give anything', () => {
		for (const g of [admin, staffRole, manager, grantFor('staff', ['settings', 'rooms.admin'], known)]) expect(grantProblem(admin, g, known)).toBeNull();
		expect(targetProblem(admin, admin, known)).toBeNull();
	});

	it('only an administrator touches an administrator; others only someone within their own permissions', () => {
		expect(targetProblem(manager, admin, known)).toMatch(/Only an administrator can change an administrator’s password/);
		expect(targetProblem(manager, staffRole, known)).toMatch(/They can do things you can’t/);
		expect(targetProblem(manager, grantFor('staff', ['checkin'], known), known)).toBeNull();
	});

	it('a role is saved only with what the saver holds, and one holding more is an administrator’s to change', () => {
		expect(roleEditProblem(manager, ['checkin', 'settings'], null, known)).toMatch(/Untick “Change settings”/);
		expect(roleEditProblem(manager, ['checkin'], null, known)).toBeNull();
		expect(roleEditProblem(manager, ['checkin'], ['checkin', 'settings'], known)).toMatch(/Only an administrator can change it/);
		expect(roleEditProblem(admin, ['settings', 'staff'], ['checkin'], known)).toBeNull();
	});

	it('property: whatever a non-administrator may give is within what they hold', () => {
		const r = rng(20261210);
		const keys = known.map((p) => p.key);
		for (let i = 0; i < 1000; i++) {
			const actor = grantFor('staff', keys.filter(() => r() < 0.5), known);
			const want = grantFor('staff', keys.filter(() => r() < 0.3), known);
			const ok = grantProblem(actor, want, known) === null;
			expect(ok).toBe(want.perms.every((k) => actor.perms.includes(k)));
			expect(lacking(actor, want).length === 0).toBe(ok);
		}
	});
});

describe('giving roles in the database', () => {
	let s: Store;
	beforeEach(async () => {
		s = await openStore(await freshWhere('roles-grant'));
		setPluginSource(() => []);
	});
	const person = async (role: 'admin' | 'staff', email: string, roleId: number | null = null) => (await run(sql`INSERT INTO staff (name, email, password_hash, role, role_id, created_at) VALUES ('P', ${email}, 'x', ${role}, ${roleId}, ${new Date().toISOString()})`, s)).lastInsertRowid;

	it('a people manager can’t make themselves or anyone an administrator, change their own role, or move the administrator', async () => {
		const admin = await person('admin', 'a@example.org');
		const made = await saveRole({ name: 'People manager', permissions: ['staff', 'settings.see', 'checkin'] }, admin, s);
		const mgrRole = made.ok ? made.id : 0;
		const backup = await saveRole({ name: 'Backup keeper', permissions: ['settings', 'settings.see'] }, admin, s);
		const backupRole = backup.ok ? backup.id : 0;
		const mgr = await person('staff', 'm@example.org', mgrRole);
		const other = await person('staff', 'o@example.org');
		const me = (await holderOfStaff(mgr, s))!;
		expect(me.perms).toEqual(['checkin', 'settings.see', 'staff']);

		expect((await assignRole(mgr, 'admin', mgr, s, me)).message).toMatch(/your own role/);
		expect((await assignRole(other, 'admin', mgr, s, me)).message).toMatch(/They can do things you can’t/);
		expect((await assignRole(admin, mgrRole, mgr, s, me)).message).toMatch(/Only an administrator can change an administrator/);
		// The other person is plain Staff, which can do more than the manager: theirs to leave alone.
		expect((await assignRole(other, backupRole, mgr, s, me)).ok).toBe(false);
		const counter = await saveRole({ name: 'Counter only', permissions: ['checkin'] }, admin, s);
		const counterRole = counter.ok ? counter.id : 0;
		await assignRole(other, counterRole, admin, s, (await holderOfStaff(admin, s))!);
		expect((await assignRole(other, 'admin', mgr, s, me)).message).toMatch(/Only an administrator can make/);
		expect((await assignRole(other, backupRole, mgr, s, me)).message).toMatch(/That role can do things you can’t/);
		expect((await assignRole(other, mgrRole, mgr, s, me)).ok).toBe(true);
		expect((await get<{ role: string }>(sql`SELECT role FROM staff WHERE id = ${mgr}`, s))!.role).toBe('staff');
		expect((await get<{ role: string }>(sql`SELECT role FROM staff WHERE id = ${admin}`, s))!.role).toBe('admin');

		// Roles: the manager can't add a permission they lack, nor change or remove a role that holds one.
		const edit = await saveRole({ id: mgrRole, name: 'People manager', permissions: ['staff', 'settings.see', 'checkin', 'settings'] }, mgr, s, me);
		expect(edit.ok).toBe(false);
		expect((await saveRole({ name: 'Sneaky', permissions: ['settings'] }, mgr, s, me)).ok).toBe(false);
		expect((await saveRole({ id: backupRole, name: 'Backup keeper', permissions: ['settings.see'] }, mgr, s, me)).ok).toBe(false);
		expect((await removeRole(backupRole, mgr, s, me)).ok).toBe(false);
		expect((await saveRole({ name: 'Check in only', permissions: ['checkin'] }, mgr, s, me)).ok).toBe(true);
		// An administrator still can.
		expect((await assignRole(other, 'admin', admin, s, (await holderOfStaff(admin, s))!)).ok).toBe(true);
	});
});
