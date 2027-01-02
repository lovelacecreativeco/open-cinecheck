// Settings → People: who runs the counter, their roles, passwords, adding and removing them. Each action reads a
// permission, never a role's name (opencinecheck.com/docs/settings/roles); the hook checks these too.
import { requirePerm } from '$lib/server/roles';
import { error, fail } from '@sveltejs/kit';
import { sql } from 'kysely';
import { all, audit, get, nowIso, run } from '$lib/server/db';
import { readSettings } from '$lib/server/settings';
import { endOtherSessions, hashPassword, passwordProblem, SESSION_COOKIE, setPassword, verifyPassword } from '$lib/server/auth';
import { emailOk, int, text } from '$lib/server/forms';
import { givePasswordLink, linksWaiting, unknownPassword } from '$lib/server/password-links';
import { cut } from '$lib/server/more';
import { leftStaff, removeStaff } from '$lib/server/leaving';
import { autoEmailReady } from '$lib/server/auto-emails';
import { can, grantProblem, targetProblem } from '$lib/permissions';
import { clearSteps, whoHasStep } from '$lib/server/second-step';
import { assignRole, holderOfChoice, holderOfStaff, knownPermissions, listRoles, parseRoleChoice } from '$lib/server/roles';

const staffManager = (staff: App.Locals['staff']) => {
	if (!can(staff, 'staff')) error(403, 'Only an administrator can manage staff and their roles.');
};

/**
 * The staff, their roles, and which roles this person may give.
 * @throws error(403) without `settings.see`.
 */
export const load = async ({ locals, url }) => {
	requirePerm(locals, 'settings.see');
	const staff = await all<{ id: number; name: string; email: string; role: string; role_id: number | null; role_name: string | null }>(
		sql`SELECT st.id, st.name, st.email, st.role, st.role_id, r.name AS role_name FROM staff st LEFT JOIN roles r ON r.id = st.role_id AND r.removed_at IS NULL WHERE st.removed_at IS NULL ORDER BY lower(st.name)`
	);
	// What this person may do to each account and which roles they may give: only what is within their own
	// permissions. The actions check the same rules.
	const me = locals.staff!;
	const known = await knownPermissions();
	const roleList = await listRoles();
	const choices: Array<'admin' | 'staff' | number> = ['admin', 'staff', ...roleList.map((r) => r.id)];
	const grantable: string[] = [];
	if (can(me, 'staff')) for (const c of choices) if (!grantProblem(me, (await holderOfChoice(c))!, known)) grantable.push(typeof c === 'number' ? `r${c}` : c);
	const steps = can(me, 'staff') ? await whoHasStep() : new Set<number>();
	const staffList = [], waits = can(me, 'staff') ? await linksWaiting() : new Map<number, string>();
	for (const p of staff) staffList.push({ ...p, second: steps.has(p.id), linkUntil: waits.get(p.id) ?? null, manage: can(me, 'staff') && !targetProblem(me, (await holderOfStaff(p.id)) ?? { all: true, perms: [] }, known) });
	const gone = cut(url, can(me, 'staff') ? await leftStaff() : [], 'left', 10);
	return {
		left: gone.rows, leftMore: gone.more, emailsLinks: can(me, 'staff') && (await autoEmailReady('core.choose_password')),
		staffWord: (await readSettings()).terms.staff, meId: me.id, staffList, grantable, canStaff: can(me, 'staff'),
		roles: roleList.map((r) => ({ id: r.id, name: r.name }))
	};
};

/** The forms of this page. opencinecheck.com/docs/developers/code/pages-and-forms has each one’s fields and answers. */
export const actions = {
	/**
	 * Adds a staff account. Nobody can give a role that allows more than their own. With no password, they get a link to
	 * choose their own.
	 * @returns fail(400) with what to put right, when it was refused.
	 * @throws error(403) when this person may not.
	 */
	staff: async ({ request, locals, url }) => {
		staffManager(locals.staff);
		const f = await request.formData();
		const choice = parseRoleChoice(text(f, 'srole', 12)) ?? 'staff';
		const values = { name: text(f, 'sname', 80), email: text(f, 'semail', 120).toLowerCase(), role: choice === 'admin' ? 'admin' : 'staff', srole: typeof choice === 'number' ? `r${choice}` : choice };
		const pw = String(f.get('spassword') ?? '');
		const errors: Record<string, string> = {};
		if (!values.name) errors.sname = 'Enter their name.';
		if (!emailOk(values.email)) errors.semail = 'Enter an email address.';
		else if (await get(sql`SELECT 1 AS x FROM staff WHERE email = ${values.email}`)) errors.semail = 'Someone already signs in with that email.';
		const pp = pw ? passwordProblem(pw) : null;
		if (pp) errors.spassword = pp;
		if (typeof choice === 'number' && !(await listRoles()).some((r) => r.id === choice)) errors.srole = 'Choose a role from the list.';
		else {
			const gp = grantProblem(locals.staff!, (await holderOfChoice(choice))!, await knownPermissions());
			if (gp) errors.srole = gp;
		}
		if (Object.keys(errors).length) return fail(400, { which: 'staff', errors, values });
		const roleId = typeof choice === 'number' ? choice : null;
		const id = (await run(
			sql`INSERT INTO staff (name, email, password_hash, role, role_id, created_at) VALUES (${values.name}, ${values.email}, ${pw ? await hashPassword(pw) : await unknownPassword()}, ${values.role}, ${roleId}, ${nowIso()})`
		)).lastInsertRowid;
		await audit('staff_added', 'staff', id, { role: values.role, role_id: roleId ?? 0 }, locals.staff!.id);
		return { which: 'staff', saved: true, given: pw ? null : await givePasswordLink(Number(id), locals.staff!.id, url.origin) };
	},
	// Change a password: your own (with the current one), or an administrator for anyone. Ends that person's
	// other sessions.
	/**
	 * Changes a password: your own, or that of someone you manage. Their other sessions end.
	 * @returns fail(400 or 403 or 404) with what to put right, when it was refused.
	 * @throws error(403) when this person may not.
	 */
	password: async ({ request, locals, cookies }) => {
		const f = await request.formData();
		const me = locals.staff!;
		const who = int(f, 'who') ?? me.id;
		const own = who === me.id;
		if (!own) staffManager(me);
		const pw = String(f.get('new_password') ?? '');
		const errors: Record<string, string> = {};
		const target = await get<{ id: number; password_hash: string }>(sql`SELECT id, password_hash FROM staff WHERE id = ${who} AND removed_at IS NULL`);
		if (!target) return fail(404, { which: 'password', who, errors: { new_password: 'That person isn’t here.' } });
		if (!own) {
			const tp = targetProblem(me, (await holderOfStaff(who))!, await knownPermissions());
			if (tp) return fail(403, { which: 'password', who, errors: { new_password: tp } });
		}
		if (own && !(await verifyPassword(String(f.get('current_password') ?? ''), target.password_hash))) errors.current_password = 'That isn’t your current password.';
		const np = passwordProblem(pw);
		if (np) errors.new_password = np;
		if (Object.keys(errors).length) return fail(400, { which: 'password', who, errors });
		await setPassword(who, pw, own ? cookies.get(SESSION_COOKIE) : undefined);
		await audit('password_changed', 'staff', who, { own }, me.id);
		return { which: 'password', who, saved: true };
	},
	/**
	 * Gives someone you manage a link to choose their own password: shown once, and emailed when that is on. It works once,
	 * for three days, and takes the place of any they had. Their password stays as it is until they choose.
	 * @returns fail(400 or 403 or 404) with what to put right, when it was refused.
	 * @throws error(403) when this person may not.
	 */
	passwordLink: async ({ request, locals, url }) => {
		staffManager(locals.staff);
		const who = int(await request.formData(), 'who');
		if (who === locals.staff!.id) return fail(400, { which: 'link', who, message: 'Change your own password here instead.' });
		const holder = who ? await holderOfStaff(who) : null;
		const tp = holder && targetProblem(locals.staff!, holder, await knownPermissions());
		if (tp) return fail(403, { which: 'link', who, message: tp });
		const given = holder && who ? await givePasswordLink(who, locals.staff!.id, url.origin) : null;
		return given ? { which: 'link', who, saved: true, given } : fail(404, { which: 'link', who, message: 'That person isn’t here.' });
	},
	// Sign out other devices: your own (this one stays), or everywhere for someone you manage (a lost phone, a shared
	// computer left open). Their password stays as it is.
	/**
	 * Signs you out on your other devices, or someone you manage everywhere.
	 * @returns fail(403 or 404) with what to put right, when it was refused.
	 * @throws error(403) when this person may not.
	 */
	signOutOthers: async ({ request, locals, cookies }) => {
		const me = locals.staff!;
		const who = int(await request.formData(), 'who') ?? me.id;
		const own = who === me.id;
		if (!own) staffManager(me);
		if (!(await get(sql`SELECT 1 AS x FROM staff WHERE id = ${who} AND removed_at IS NULL`))) return fail(404, { which: 'devices', who, saved: false, message: 'That person isn’t here.' });
		const tp = own ? null : targetProblem(me, (await holderOfStaff(who))!, await knownPermissions());
		if (tp) return fail(403, { which: 'devices', who, saved: false, message: tp });
		const n = await endOtherSessions(who, own ? cookies.get(SESSION_COOKIE) : undefined);
		await audit('signed_out_elsewhere', 'staff', who, { own, sessions: n }, me.id);
		return {
			which: 'devices', who, saved: true,
			message: n ? `Signed out of ${n} ${n === 1 ? 'device' : 'devices'}.` : own ? 'You aren’t signed in anywhere else.' : 'They weren’t signed in anywhere.'
		};
	},
	// Give someone a role: Administrator, Staff, or one an administrator made (opencinecheck.com/docs/settings/roles). The last administrator
	// stays one, so nobody can lock everyone out of Settings.
	/**
	 * Gives someone a role. The last administrator stays one.
	 * @returns fail(400 or 409) with what to put right, when it was refused.
	 * @throws error(403) when this person may not.
	 */
	role: async ({ request, locals }) => {
		staffManager(locals.staff);
		const f = await request.formData();
		const who = int(f, 'who');
		const to = parseRoleChoice(text(f, 'role', 12));
		if (!who || to === null) return fail(400, { which: 'role', who, message: 'Choose a role from the list.' });
		const r = await assignRole(who, to, locals.staff!.id, undefined, locals.staff!);
		return r.ok ? { which: 'role', who, saved: true, message: r.message } : fail(409, { which: 'role', who, message: r.message });
	},
	/**
	 * Takes somebody's second step away, for a lost phone, and signs them out everywhere. They set up a new one at their next
	 * sign-in when their role needs it. Not for yourself: that is on Your account.
	 * @returns fail(400 or 403 or 409) with what to put right, when it was refused.
	 * @throws error(403) when this person may not.
	 */
	resetStep: async ({ request, locals }) => {
		staffManager(locals.staff);
		const f = await request.formData(), who = int(f, 'who') ?? 0, me = locals.staff!;
		if (f.get('sure') !== 'yes') return fail(400, { which: 'step', who, message: 'Tick “Yes, take it away” first.' });
		if (who === me.id) return fail(400, { which: 'step', who, message: 'Your own is on Your account.' });
		const target = await holderOfStaff(who);
		if (!target) return fail(409, { which: 'step', who, message: 'That person isn’t here.' });
		const tp = targetProblem(me, target, await knownPermissions());
		if (tp) return fail(403, { which: 'step', who, message: tp });
		return (await clearSteps(who, me.id))
			? { which: 'step', who, saved: true, message: 'Taken away, and they are signed out everywhere.' }
			: fail(409, { which: 'step', who, message: 'They have no second step.' });
	},
	// Remove someone who no longer runs the counter: they can't sign in and their sessions end. Never the last
	// administrator. What they did keeps their name.
	/**
	 * Removes a staff account and ends its sessions. What they did keeps their name. Never the last administrator. What
	 * they still hold stays in their name: the page `[id]/remove` lists it and gives it on in the same step.
	 * @returns fail(400 or 403 or 404 or 409) with what to put right, when it was refused.
	 * @throws error(403) when this person may not.
	 */
	removeStaff: async ({ request, locals }) => {
		staffManager(locals.staff);
		const rf = await request.formData();
		if (rf.get('sure') !== 'yes') return fail(400, { which: 'remove', message: 'Tick “Yes, remove” first, then press Remove.' });
		const who = int(rf, 'who');
		const r = await removeStaff(who ?? 0, locals.staff!);
		if (!r.ok) {
			const no = { which: 'remove', message: r.message };
			return r.status === 403 ? fail(403, no) : r.status === 404 ? fail(404, no) : fail(409, no);
		}
		return { which: 'remove', saved: true, message: who === locals.staff!.id ? 'You were removed and signed out.' : 'Removed. They are signed out everywhere.' };
	}
};
