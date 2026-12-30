// The second step at sign-in (src/lib/server/second-step.ts): with one on, a password alone opens nothing by any way in,
// no code or passkey answer works twice, and whoever runs the server can always let an administrator back in.
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { appAddress, appCode, newAppKey, stepAt, stepOfCode } from '../../src/lib/server/app-codes';
import { afterSignIn, askAgain, browsersOf, createSession, keptStep, letIn, staffForSession, whoWaits } from '../../src/lib/server/auth';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { askPasskey, newPasskey, passkeysWork, type PasskeyAnswer } from '../../src/lib/server/passkeys';
import {
	addApp, addPasskey, clearSteps, codeRight, dropStep, needsStep, offerApp, passkeyOf, PASSKEYS_MAX, remakeBackups, sameOffer, saveStepRules, stepsOf, waitsFor, whoHasStep
} from '../../src/lib/server/second-step';
import { assignRole, listRoles, makeReadyRoles, saveRole } from '../../src/lib/server/roles';
import { setPluginSource } from '../../src/lib/server/plugins';
import { mayOpen, pluginPermissions, CORE_PERMISSIONS } from '../../src/lib/permissions';
import { READY_ROLES, readyPermissions } from '../../src/lib/ready-roles';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere, onPostgres } from '../fresh-db';

process.env.SECRET_KEY = 'test-secret-key-0123456789';
let s: Store, where: string, n = 0;
const person = async (role: 'admin' | 'staff' = 'staff', roleId: number | null = null) =>
	(await run(sql`INSERT INTO staff (name, email, password_hash, role, role_id, created_at) VALUES (${`P${++n}`}, ${`p${n}@example.org`}, 'x', ${role}, ${roleId}, '2026-01-01T00:00:00Z')`, s)).lastInsertRowid;
const mail = (id: number) => ({ id, email: `p${id}@example.org` });
const rules = (x: Partial<Parameters<typeof saveStepRules>[0]>, by: number) => saveStepRules({ admin: false, staff: false, sso: false, roles: [], now: false, ...x }, by, s);
const T0 = new Date('2026-12-28T12:00:00Z'), later = (sec: number) => new Date(T0.getTime() + sec * 1000);

/** Gives this person an app, as their page does. Answers its key and their backup codes. */
async function withApp(id: number, now = T0, first = false) {
	const offer = await offerApp(mail(id), now, s);
	if ('problem' in offer) throw new Error(offer.problem);
	const key = offer.key.replace(/ /g, ''), r = await addApp(id, offer.held, appCode(key, stepAt(now)), first, now, s);
	return { key, held: offer.held, r, codes: r.ok ? r.codes : null };
}

beforeEach(async () => {
	where = await freshWhere();
	s = await openStore(where);
	useStore(s);
	setPluginSource(() => PLUGINS);
});

describe('an app’s codes', () => {
	it('are the ones the standard gives', () => {
		// RFC 6238, appendix B: the key "12345678901234567890", the last six of its eight digits.
		const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
		for (const [sec, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as const) expect(appCode(key, stepAt(new Date(sec * 1000)))).toBe(code);
	});
	it('count for one step before and one after, and never at or before the last one used', () => {
		const key = newAppKey(), at = stepAt(T0);
		expect(key).toMatch(/^[A-Z2-7]{32}$/);
		expect([-2, -1, 0, 1, 2].map((d) => stepOfCode(key, appCode(key, at + d), T0))).toEqual([null, at - 1, at, at + 1, null]);
		expect(stepOfCode(key, appCode(key, at), T0, at)).toBeNull();
		expect(stepOfCode(key, '', T0)).toBeNull();
		expect(stepOfCode(key, ` ${appCode(key, at).slice(0, 3)} ${appCode(key, at).slice(3)} `, T0)).toBe(at);
	});
	it('are for this program and this person in the app', () => {
		const u = new URL(appAddress('ABC', 'Film: Desk & Co', 'a+b@example.org'));
		expect(decodeURIComponent(u.pathname)).toContain('Film  Desk & Co:a+b@example.org');
		expect([u.searchParams.get('secret'), u.searchParams.get('issuer')]).toEqual(['ABC', 'Film  Desk & Co']);
	});
});

describe('a session that waits', () => {
	it('opens nothing until the second step is right, and then a new one takes its place', async () => {
		const id = await person(), { key } = await withApp(id);
		const first = await createSession(id, s);
		expect(first.waits).toBe('code');
		expect(first.expires.getTime() - Date.now()).toBeLessThan(16 * 60_000);
		expect(await staffForSession(first.token, s)).toBeNull();
		expect(await browsersOf(id, first.token, s)).toEqual([]);
		expect(await whoWaits(first.token, s)).toMatchObject({ id, waits: 'code' });
		expect((await codeRight(id, '000000', later(60), s)).ok).toBe(appCode(key, stepAt(later(60))) === '000000');
		expect((await codeRight(id, appCode(key, stepAt(later(60))), later(60), s)).ok).toBe(true);
		const on = await letIn(first.token, 'code', s);
		expect(on!.token).not.toBe(first.token);
		expect(await staffForSession(on!.token, s)).toMatchObject({ id });
		expect(await whoWaits(first.token, s)).toBeNull();
		expect(await letIn(first.token, 'code', s)).toBeNull();
	});
	it('never goes on from another step than the one it waits for', async () => {
		const admin = await person('admin');
		await rules({ staff: true }, admin);
		const id = await person(), x = await createSession(id, s);
		expect(x.waits).toBe('enroll');
		for (const from of ['code', 'kept'] as const) expect(await letIn(x.token, from, s)).toBeNull();
		await keptStep(x.token, s);
		expect(await letIn(x.token, 'enroll', s)).toBeNull();
		expect(await letIn(x.token, 'kept', s)).not.toBeNull();
	});
	it('is over after its quarter of an hour', async () => {
		const id = await person();
		await withApp(id);
		const x = await createSession(id, s);
		await run(sql`UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z'`, s);
		expect([await whoWaits(x.token, s), await letIn(x.token, 'code', s)]).toEqual([null, null]);
	});
	it('can be what a signed-in one becomes again, when a kiosk is unlocked by somebody who still owes a step', async () => {
		const id = await person(), x = await createSession(id, s);
		expect(x.waits).toBeNull();
		await askAgain(x.token, 'enroll', s);
		expect([await staffForSession(x.token, s), (await whoWaits(x.token, s))?.waits]).toEqual([null, 'enroll']);
	});
	it('goes to the page that asks, with where the person was going', () => {
		expect([afterSignIn(null, '/admin/x'), afterSignIn('code', '/admin'), afterSignIn('enroll', '/admin/x?a=1')])
			.toEqual(['/admin/x', '/admin/signin/second', '/admin/signin/second?next=%2Fadmin%2Fx%3Fa%3D1']);
	});
});

describe('who needs one', () => {
	it('is nobody until the people running it say so, administrators included', async () => {
		const admin = await person('admin'), staff = await person();
		expect([await waitsFor(admin, s), await waitsFor(staff, s)]).toEqual([null, null]);
		expect(await listRoles(s)).toEqual([]);
	});
	it('is what each role’s own switch says', async () => {
		const admin = await person('admin'), staff = await person();
		await makeReadyRoles(['counter', 'accounting'], admin, s);
		const [accounting, counter] = await listRoles(s);
		const a = await person('staff', accounting.id), c = await person('staff', counter.id), who = [admin, staff, a, c];
		const needs = async () => Promise.all(who.map((x) => needsStep(x, s)));
		await rules({ roles: [accounting.id] }, admin);
		expect(await needs()).toEqual([false, false, true, false]);
		await rules({ admin: true }, admin);
		expect(await needs()).toEqual([true, false, false, false]);
		await rules({ staff: true, roles: [counter.id] }, admin);
		expect(await needs()).toEqual([false, true, false, true]);
	});
	it('signs out only those who have none yet, and never whoever pressed it', async () => {
		const admin = await person('admin'), has = await person(), none = await person();
		await withApp(has);
		const mine = await createSession(admin, s), theirs = await createSession(has, s, '', true), gone = await createSession(none, s);
		expect(await rules({ admin: true, staff: true, now: true }, admin)).toEqual({ ok: true, ended: 1 });
		expect([await staffForSession(mine.token, s), await staffForSession(theirs.token, s), await staffForSession(gone.token, s)].map(Boolean)).toEqual([true, true, false]);
	});
	it('leaves those signed in whose role doesn’t need one', async () => {
		const admin = await person('admin');
		await makeReadyRoles(['counter', 'accounting'], admin, s);
		const [accounting, counter] = await listRoles(s);
		const a = await person('staff', accounting.id), c = await person('staff', counter.id);
		const gone = await createSession(a, s), stays = await createSession(c, s);
		expect(await rules({ roles: [accounting.id], now: true }, admin)).toEqual({ ok: true, ended: 1 });
		expect([await staffForSession(gone.token, s), await staffForSession(stays.token, s)].map(Boolean)).toEqual([false, true]);
	});
	it('can’t be switched on while the server has no key to keep an app’s secret with', async () => {
		const admin = await person('admin'), key = process.env.SECRET_KEY;
		process.env.SECRET_KEY = 'short';
		try {
			expect((await rules({ admin: true }, admin)).ok).toBe(false);
			expect(await needsStep(admin, s)).toBe(false);
			expect(await offerApp(mail(admin), T0, s)).toHaveProperty('problem');
		} finally { process.env.SECRET_KEY = key; }
	});
});

describe('codes', () => {
	it('work once each: the app’s and a backup one', async () => {
		const id = await person(), { key, codes } = await withApp(id), code = appCode(key, stepAt(later(30)));
		expect(codes).toHaveLength(10);
		expect([(await codeRight(id, code, later(30), s)).ok, (await codeRight(id, code, later(31), s)).ok]).toEqual([true, false]);
		expect([(await codeRight(id, codes![0].toLowerCase(), later(32), s)).ok, (await codeRight(id, codes![0], later(33), s)).ok]).toEqual([true, false]);
		expect((await stepsOf(id, s)).backups).toBe(9);
	});
	it.runIf(!onPostgres())('let one of two in that are sent at the same moment', async () => {
		const id = await person(), { codes } = await withApp(id);
		const both = await Promise.all([codeRight(id, codes![1], later(30), s), codeRight(id, codes![1], later(30), s)]);
		expect(both.filter((x) => x.ok)).toHaveLength(1);
	});
	it('are one person’s: nobody else’s open anything', async () => {
		const a = await person(), b = await person(), of = await withApp(a);
		await withApp(b);
		expect((await codeRight(b, appCode(of.key, stepAt(later(30))), later(30), s)).ok).toBe(false);
		expect((await codeRight(b, of.codes![0], later(31), s)).ok).toBe(false);
	});
	it('are refused after ten wrong ones, right or not, for a quarter of an hour', async () => {
		const id = await person(), { key } = await withApp(id);
		for (let i = 0; i < 10; i++) await codeRight(id, 'WRONGWRONG', later(60), s);
		expect(await codeRight(id, appCode(key, stepAt(later(60))), later(60), s)).toMatchObject({ ok: false, message: expect.stringContaining('15 minutes') });
		expect((await codeRight(id, appCode(key, stepAt(later(1000))), later(1000), s)).ok).toBe(true);
	});
	it('are kept so that a copy of the database holds none', async () => {
		const id = await person(), { key, codes } = await withApp(id), all1 = JSON.stringify(await all(sql`SELECT * FROM second_steps`, s));
		expect(all1).not.toContain(key);
		for (const c of codes!) expect(all1).not.toContain(c.replace('-', ''));
	});
	it('are new when asked, and the old ones stop', async () => {
		const id = await person();
		expect(await remakeBackups(id, T0, s)).toBeNull();
		const { codes } = await withApp(id), fresh = await remakeBackups(id, T0, s);
		expect(fresh).toHaveLength(10);
		expect((await codeRight(id, codes![2], later(30), s)).ok).toBe(false);
		expect((await codeRight(id, fresh![2], later(30), s)).ok).toBe(true);
	});
});

describe('setting an app up', () => {
	it('takes a code from it, for the person it was offered to, within half an hour', async () => {
		const id = await person(), other = await person(), offer = await offerApp(mail(id), T0, s);
		if ('problem' in offer) throw new Error();
		const code = (at: Date) => appCode(offer.key.replace(/ /g, ''), stepAt(at));
		expect((await addApp(id, offer.held, '12', false, T0, s)).ok).toBe(false);
		expect((await addApp(other, offer.held, code(T0), false, T0, s)).ok).toBe(false);
		expect((await addApp(id, offer.held, code(later(1860)), false, later(1860), s)).ok).toBe(false);
		expect((await addApp(id, 'nonsense', code(T0), false, T0, s)).ok).toBe(false);
		expect(await sameOffer(mail(other), offer.held, T0, s)).toBeNull();
		expect((await sameOffer(mail(id), offer.held, T0, s))?.key).toBe(offer.key);
		expect((await stepsOf(id, s)).app).toBeNull();
		expect((await addApp(id, offer.held, code(T0), false, T0, s)).ok).toBe(true);
	});
	it('at sign-in is refused to somebody who has a second step after all: whoever knows the password could be adding it', async () => {
		const id = await person();
		await withApp(id);
		expect((await withApp(id, later(60), true)).r.ok).toBe(false);
	});
	it('leaves one app: a new one takes the old one’s place and keeps the backup codes', async () => {
		const id = await person(), old = await withApp(id), next = await withApp(id, later(60));
		expect(next.codes).toBeNull();
		expect((await codeRight(id, appCode(old.key, stepAt(later(120))), later(120), s)).ok).toBe(false);
		expect((await codeRight(id, appCode(next.key, stepAt(later(120))), later(120), s)).ok).toBe(true);
	});
});

// A device as the standard describes it, in few lines.
const AT = { origin: 'https://gear.example.org', host: 'gear.example.org' };
interface Device { pub: KeyObject; key: KeyObject; id: Buffer; alg: 'sha256' | null }
const device = (kind: 'ec' | 'ed25519' = 'ec'): Device => {
	const p = kind === 'ec' ? generateKeyPairSync('ec', { namedCurve: 'P-256' }) : generateKeyPairSync('ed25519');
	return { pub: p.publicKey, key: p.privateKey, id: createHash('sha256').update(String(++n)).digest(), alg: kind === 'ec' ? 'sha256' : null };
};
interface Twist { origin?: string; host?: string; flags?: number; count?: number; type?: string; cross?: boolean }
function data(host: string, flags: number, count: number, more = Buffer.alloc(0)) {
	const c = Buffer.alloc(4);
	c.writeUInt32BE(count);
	return Buffer.concat([createHash('sha256').update(host).digest(), Buffer.from([flags]), c, more]);
}
const client = (type: string, challenge: string, t: Twist) => Buffer.from(JSON.stringify({ type: t.type ?? type, challenge, origin: t.origin ?? AT.origin, crossOrigin: t.cross ?? false }));
function made(d: Device, question: string, t: Twist = {}): PasskeyAnswer {
	const len = Buffer.alloc(2);
	len.writeUInt16BE(d.id.length);
	return {
		id: d.id.toString('base64url'), client: client('webauthn.create', question, t).toString('base64url'),
		device: data(t.host ?? AT.host, t.flags ?? 0x45, t.count ?? 0, Buffer.concat([Buffer.alloc(16), len, d.id, Buffer.from([0xa0])])).toString('base64url'),
		key: d.pub.export({ type: 'spki', format: 'der' }).toString('base64url')
	};
}
function signed(d: Device, question: string, t: Twist = {}): string {
	const c = client('webauthn.get', question, t), a = data(t.host ?? AT.host, t.flags ?? 5, t.count ?? 0);
	const over = Buffer.concat([a, createHash('sha256').update(c).digest()]);
	return JSON.stringify({ id: d.id.toString('base64url'), client: c.toString('base64url'), device: a.toString('base64url'), signature: sign(d.alg, over, d.key).toString('base64url') });
}
const withKey = async (id: number, d = device()) => { const r = await addPasskey(id, JSON.stringify(made(d, askPasskey(`add:${id}`, T0))), 'Phone', AT, false, T0, s); return { d, r }; };

describe('passkeys', () => {
	it.each(['ec', 'ed25519'] as const)('sign their person in (%s), and an answer works once', async (kind) => {
		const id = await person(), { d, r } = await withKey(id, device(kind));
		expect(r).toMatchObject({ ok: true });
		const answer = signed(d, askPasskey('in', T0));
		expect(await passkeyOf(answer, AT, T0, s)).toBe(id);
		expect(await passkeyOf(answer, AT, T0, s)).toBeNull();
		expect(await waitsFor(id, s)).toBe('code');
	});
	it.each([
		['another address', { origin: 'https://evil.example' }], ['another host', { host: 'evil.example' }], ['nobody checked who', { flags: 1 }], ['nobody there', { flags: 4 }],
		['a new passkey’s answer', { type: 'webauthn.create' }], ['inside another page', { cross: true }]
	] as Array<[string, Twist]>)('refuse an answer from %s', async (_n, t) => {
		const id = await person(), { d } = await withKey(id);
		expect(await passkeyOf(signed(d, askPasskey('in', T0), t), AT, T0, s)).toBeNull();
		const q = askPasskey(`add:${id}`, T0), was = t.type ? { type: 'webauthn.get' } : { ...t, ...(t.flags ? { flags: t.flags | 64 } : {}) };
		expect(newPasskey(made(device(), q, was), id, AT, T0)).toBeNull();
	});
	it('refuse a question that is made up, too old, or for something else', async () => {
		const id = await person(), other = await person(), { d } = await withKey(id);
		for (const q of ['AAAA', askPasskey('in', later(-301)), askPasskey(`add:${id}`, T0), askPasskey('in', T0).slice(0, -3) + 'AAA'])
			expect(await passkeyOf(signed(d, q), AT, T0, s)).toBeNull();
		for (const q of [askPasskey('in', T0), askPasskey(`add:${other}`, T0)]) expect(newPasskey(made(device(), q), id, AT, T0)).toBeNull();
	});
	it('refuse a signature by another key, and one that was changed', async () => {
		const id = await person(), { d } = await withKey(id), q = askPasskey('in', T0);
		expect(await passkeyOf(signed({ ...device(), id: d.id }, q), AT, T0, s)).toBeNull();
		const a = JSON.parse(signed(d, q)) as PasskeyAnswer;
		expect(await passkeyOf(JSON.stringify({ ...a, device: data(AT.host, 5, 9).toString('base64url') }), AT, T0, s)).toBeNull();
		for (const t of ['', '{}', '[]', 'null', JSON.stringify({ ...a, signature: '' })]) expect(await passkeyOf(t, AT, T0, s)).toBeNull();
		expect(await passkeyOf(JSON.stringify(a), AT, T0, s)).toBe(id);
	});
	it('refuse a copy: a device that counts never goes back', async () => {
		const id = await person(), { d } = await withKey(id), use = (count: number) => passkeyOf(signed(d, askPasskey('in', T0), { count }), AT, T0, s);
		expect([await use(5), await use(5), await use(4), await use(6)]).toEqual([id, null, null, id]);
	});
	it('refuse a weak key, one passkey twice, and more than ten', async () => {
		const id = await person(), weak = generateKeyPairSync('rsa', { modulusLength: 1024 });
		expect(newPasskey(made({ ...device(), pub: weak.publicKey }, askPasskey(`add:${id}`, T0)), id, AT, T0)).toBeNull();
		const { d } = await withKey(id), other = await person();
		expect((await withKey(other, d)).r.ok).toBe(false);
		for (let i = 1; i < PASSKEYS_MAX; i++) expect((await withKey(id)).r.ok).toBe(true);
		expect((await withKey(id)).r.ok).toBe(false);
	});
	it('stop with the person they belong to', async () => {
		const id = await person(), { d } = await withKey(id);
		await run(sql`UPDATE staff SET removed_at = '2026-01-02T00:00:00Z' WHERE id = ${id}`, s);
		expect(await passkeyOf(signed(d, askPasskey('in', T0)), AT, T0, s)).toBeNull();
	});
	it('are offered only where a browser can make one', () => {
		expect(['https://gear.example.org/x', 'http://localhost:3000', 'http://gear.example.org', 'http://192.168.1.4', 'https://192.168.1.4'].map((u) => passkeysWork(new URL(u)))).toEqual([true, true, false, false, false]);
	});
});

describe('the way back', () => {
	it('keeps the last one while the role needs it', async () => {
		const admin = await person('admin'), id = await person(), { d } = await withKey(id);
		await rules({ staff: true }, admin);
		const pk = (await stepsOf(id, s)).passkeys[0].id;
		expect((await dropStep(id, pk, s)).ok).toBe(false);
		await withApp(id);
		expect((await dropStep(id, pk, s)).ok).toBe(true);
		expect(await passkeyOf(signed(d, askPasskey('in', T0)), AT, T0, s)).toBeNull();
		expect((await dropStep(id, 'app', s)).ok).toBe(false);
		await rules({}, admin);
		expect((await dropStep(id, 'app', s)).ok).toBe(true);
		expect(await stepsOf(id, s)).toEqual({ app: null, passkeys: [], backups: 0 });
	});
	it('takes away only one’s own', async () => {
		const a = await person(), b = await person();
		await withKey(a);
		expect((await dropStep(b, (await stepsOf(a, s)).passkeys[0].id, s)).ok).toBe(false);
		expect((await stepsOf(a, s)).passkeys).toHaveLength(1);
	});
	it('through an administrator: everything goes, they are signed out, and set up a new one when their role needs it', async () => {
		const admin = await person('admin'), id = await person();
		await rules({ staff: true }, admin);
		await withApp(id);
		const x = await createSession(id, s, '', true);
		expect((await whoHasStep(s)).has(id)).toBe(true);
		expect([await clearSteps(id, admin, s), await clearSteps(id, admin, s)]).toEqual([true, false]);
		expect(await staffForSession(x.token, s)).toBeNull();
		expect((await createSession(id, s)).waits).toBe('enroll');
	});
	it.runIf(!onPostgres())('from the server, when nobody can sign in', async () => {
		const id = await person('admin');
		await withApp(id);
		await run(sql`UPDATE staff SET email = 'boss@example.org' WHERE id = ${id}`, s);
		const r = spawnSync(process.execPath, ['scripts/reset-admin.mjs', 'boss@example.org', 'a new password'], { env: { ...process.env, DATABASE_PATH: where, DATABASE_URL: '' }, encoding: 'utf8' });
		expect(r.stdout + r.stderr).toContain('no second step');
		expect((await stepsOf(id, s)).app).toBeNull();
	});
});

describe('ready-made roles', () => {
	const known = new Set([...CORE_PERMISSIONS, ...PLUGINS.flatMap(pluginPermissions)].map((p) => p.key));
	const plain = PLUGINS.flatMap(pluginPermissions).filter((p) => !p.admin).map((p) => p.key);
	it.each(READY_ROLES.map((x) => [x.name, x] as const))('%s gives only permissions there are, never settings or who has which role', (_n, x) => {
		const perms = readyPermissions(x, plain);
		expect(perms.filter((k) => !known.has(k))).toEqual([]);
		expect(perms.some((k) => k === 'settings' || k === 'staff')).toBe(false);
		expect(perms.length).toBeGreaterThan(0);
	});
	it('keep prices from those who don’t need them, and pay from all but three', () => {
		const who = (k: string) => READY_ROLES.filter((x) => readyPermissions(x, plain).includes(k)).map((x) => x.key);
		expect(who('pricing.use')).toEqual(['manager', 'rep', 'counter', 'accounting']);
		expect(who('booking-time.costs')).toEqual(['manager', 'accounting', 'hr']);
		expect(who('profit.use')).toEqual(['manager', 'accounting']);
	});
	it('are made once, keep what a plugin brings later, and take the switch they were given', async () => {
		const admin = await person('admin');
		expect(await makeReadyRoles(['accounting', 'counter', 'nonsense'], admin, s, ['accounting'])).toEqual(['Counter', 'Accounting']);
		expect(await makeReadyRoles(['accounting'], admin, s)).toEqual([]);
		const [a, c] = await listRoles(s), id = await person();
		expect([a.second, c.second]).toEqual([true, false]);
		expect(a.permissions).toContain('pricing.admin');
		expect((await assignRole(id, a.id, admin, s, { all: true, perms: [] })).ok).toBe(true);
		expect(await needsStep(id, s)).toBe(true);
		expect(await get(sql`SELECT count(*) AS n FROM roles`, s)).toMatchObject({ n: 2 });
	});
	it('leave out one that has the built-in role’s own word', async () => {
		await run(sql`INSERT INTO settings (key, value) VALUES ('terms', '{"staff":"Teacher"}')`, s);
		expect(await makeReadyRoles(['teacher', 'lab_tech'], await person('admin'), s)).toEqual(['Lab Tech']);
	});
});

describe('what an attacker and a bad day found', () => {
	it('a new role starts as the Staff role does, made by hand or ready-made', async () => {
		const admin = await person('admin'), all_ = { all: true, perms: [] };
		await saveRole({ name: 'Before', permissions: ['checkout'] }, admin, s, all_);
		await rules({ admin: true, staff: true }, admin);
		await saveRole({ name: 'After', permissions: ['checkout'] }, admin, s, all_);
		await makeReadyRoles(['counter'], admin, s);
		await makeReadyRoles(['prep'], admin, s, []);
		expect(Object.fromEntries((await listRoles(s)).map((r) => [r.name, r.second]))).toEqual({ Before: false, After: true, Counter: true, 'Prep Tech': false });
	});
	it('only an administrator moves somebody to a role that asks for less', async () => {
		const admin = await person('admin'), all_ = { all: true, perms: [] }, made = async (name: string) => { const r = await saveRole({ name, permissions: ['checkout'] }, admin, s, all_); return r.ok ? r.id : 0; };
		const [strict, loose, lead] = [await made('Strict'), await made('Loose'), await made('Lead')];
		await rules({ roles: [strict] }, admin);
		const id = await person('staff', strict), boss = await person('staff', lead), manager = { all: false, perms: ['staff', 'checkout'] };
		const no = await assignRole(id, loose, boss, s, manager);
		expect(no).toMatchObject({ ok: false, message: expect.stringMatching(/Only an administrator/) });
		expect(await get(sql`SELECT role_id FROM staff WHERE id = ${id}`, s)).toMatchObject({ role_id: strict });
		expect(await get(sql`SELECT count(*) AS n FROM audit_log WHERE action = 'staff_role_changed'`, s)).toMatchObject({ n: 0 });
		expect((await assignRole(id, loose, admin, s, all_)).ok).toBe(true);
		expect((await assignRole(id, strict, boss, s, manager)).ok).toBe(true); // asking for more is fine
	});
	it('after the server’s key changed, says so: the app is marked, its codes are explained, and it can be set up again', async () => {
		const id = await person(), { key, codes } = await withApp(id);
		expect((await stepsOf(id, s)).app?.lost).toBe(false);
		const was = process.env.SECRET_KEY;
		try {
			process.env.SECRET_KEY = 'another-secret-key-9876543210';
			expect((await stepsOf(id, s)).app?.lost).toBe(true);
			expect(await codeRight(id, appCode(key, stepAt(later(60))), later(60), s)).toMatchObject({ ok: false, message: expect.stringMatching(/new key/) });
			expect(await codeRight(id, codes![0], later(60), s)).toEqual({ ok: true });
			expect((await withApp(id, later(120))).r).toMatchObject({ ok: true, codes: null });
			expect((await stepsOf(id, s)).app?.lost).toBe(false);
		} finally { process.env.SECRET_KEY = was; }
	});
	it('somebody whose role needs one moves their app to a new phone, and only the new one works', async () => {
		const role = await saveRole({ name: 'Desk', permissions: ['checkout'] }, await person('admin'), s, { all: true, perms: [] }), id = await person('staff', role.ok ? role.id : 0);
		await rules({ roles: [role.ok ? role.id : 0] }, 1);
		const old = await withApp(id);
		expect(await dropStep(id, 'app', s)).toMatchObject({ ok: false, message: expect.stringMatching(/move the app/) });
		const now = await withApp(id, later(120));
		expect(now.r.ok).toBe(true);
		expect((await codeRight(id, appCode(old.key, stepAt(later(180))), later(180), s)).ok).toBe(false);
		expect((await codeRight(id, appCode(now.key, stepAt(later(180))), later(180), s)).ok).toBe(true);
	});
	it('whoever hands gear out can take the signature that has to come first', () => {
		for (const x of READY_ROLES.filter((y) => y.core.includes('checkout') && y.use !== 'all')) expect([x.key, x.use]).toEqual([x.key, expect.arrayContaining(['checkout-agreement', 'user-agreement'])]);
	});
	it('every switch is kept as it was set, single sign-on too, and an odd new passkey is refused', async () => {
		const by = await person('admin'), kept = async () => Object.fromEntries((await all<{ key: string; value: string }>(sql`SELECT key, value FROM settings WHERE key LIKE 'second_step_%'`, s)).map((r) => [r.key.slice(12), r.value]));
		await rules({ sso: true }, by);
		expect(await kept()).toMatchObject({ admin: '0', staff: '0', sso: '1' });
		await rules({ admin: true }, by);
		expect(await kept()).toMatchObject({ admin: '1', staff: '0', sso: '0' });
		// It says that it holds no new key: whatever follows isn't one.
		expect(newPasskey(made(device(), askPasskey(`add:${by}`, T0), { flags: 5 }), by, AT, T0)).toBeNull();
	});
	it('nobody is offered a page that refuses them', () => {
		const h = { all: false, perms: ['bookings', 'crm.use'] };
		expect(['/admin/bookings/new', '/admin/labels', '/admin/p/crm/company?id=1', '/admin/p/pricing/invoice?id=1', '/admin/sheets?sheet=items', '/admin/settings/plugins/pricing', '/admin/bookings'].map((x) => mayOpen(h, x))).toEqual([true, false, true, false, false, false, true]);
	});
});
