// When somebody leaves the staff: what still names them is found in every plugin, given to one person or stopped as
// ticked, checked where it goes, and a plugin that fails keeps nobody signed in and changes nothing of its own.
import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { handOn, heldBy, leaverOf, leftStaff, removeStaff } from '../../src/lib/server/leaving';
import { actions, load } from '../../src/routes/admin/settings/people/[id]/remove/+page.server';
import type { Plugin } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { freshWhere } from '../fresh-db';

let s: Store;
const AT = '2027-03-01T17:00:00.000Z', ADMIN = 1, JO = 2, KIT = 3;
const BOSS = { id: ADMIN, name: 'Admin', role: 'admin', all: true, perms: [] as string[] };
const ON = ['staffing', 'projects', 'rosters', 'productions', 'dashboards', 'calendar', 'api', 'time-tracking'];
const held = async (id = JO) => heldBy((await leaverOf(id, s))!, ADMIN, s);
const ids = async (id = JO) => (await held(id)).map((h) => h.id).sort();
const post = (id: number, f: Array<[string, string]>, as: object = BOSS) => {
	const d = new FormData();
	for (const [k, v] of f) d.append(k, v);
	return { params: { id: String(id) }, request: new Request('http://x/', { method: 'POST', body: d }), locals: { staff: as } } as never;
};
const shift = (who: number, day: number, from: number, to: number) => run(sql`INSERT INTO p_staffing_shifts (staff_id, place, weekday, start_min, end_min, published, created_at) VALUES (${who}, 'counter', ${day}, ${from}, ${to}, 1, ${AT})`, s);
const drive = async (who: number, from: string, to: string) => {
	const b = (await run(sql`INSERT INTO bookings (borrower_id, status, pickup_at, return_at, created_at) VALUES (1, 'reserved', ${from}, ${to}, ${AT})`, s)).lastInsertRowid;
	await run(sql`INSERT INTO p_projects_deliveries (booking_id, kind, address, starts_at, ends_at, driver_id, status, created_at) VALUES (${b}, 'delivery', 'A street', ${from}, ${to}, ${who}, 'planned', ${AT})`, s);
};

beforeEach(async () => {
	s = await openStore(await freshWhere('leaving'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	for (const [n, role] of [['Admin', 'admin'], ['Jo Reed', 'staff'], ['Kit Park', 'staff']]) await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${n}, ${n.toLowerCase().replace(' ', '.') + '@example.org'}, 'x', ${role}, ${AT})`, s);
	await run(sql`INSERT INTO sessions (id, staff_id, created_at, expires_at) VALUES ('t2', 2, ${AT}, '2099-01-01T00:00:00.000Z')`, s);
	await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ada', ${AT})`, s);
	for (const p of ON) await setEnabled(p, true, null, s);
});

/** Everything somebody can hold, held by Jo. */
async function fill() {
	await shift(JO, 1, 540, 720);
	await shift(JO, 2, 540, 720);
	await shift(KIT, 2, 600, 780);
	await drive(JO, '2027-04-01T17:00:00.000Z', '2027-04-01T19:00:00.000Z');
	await drive(JO, '2027-04-02T17:00:00.000Z', '2027-04-02T19:00:00.000Z');
	await drive(KIT, '2027-04-02T18:00:00.000Z', '2027-04-02T20:00:00.000Z');
	for (const [n, who, term] of [['Old class', 'Jo Reed', 'Spring'], ['Video 1', 'jo reed', 'Fall'], ['Video 2', 'jo.reed@example.org', 'Fall'], ['Audio', 'Kit Park', 'Fall']]) await run(sql`INSERT INTO p_rosters_classes (name, instructor, term, created_at) VALUES (${n}, ${who}, ${term}, ${AT})`, s);
	await run(sql`INSERT INTO p_productions_drafts (created_by, data, created_at) VALUES (${JO}, '{}', ${AT})`, s);
	await run(sql`INSERT INTO p_productions_items (title, borrower_id, status, created_by, created_at) VALUES ('Short film', 1, 'returned', ${JO}, ${AT})`, s);
	for (const [t, to] of [['Only Jo', '2'], ['Both', '3,2'], ['Not Jo', '1,3']]) await run(sql`INSERT INTO p_dashboards_schedules (report, title, days, freq, hour, weekday, recipients, active, created_at) VALUES ('x:y', ${t}, 7, 'daily', 8, 1, ${to}, 1, ${AT})`, s);
	for (const [n, who] of [['a', JO], ['b', ADMIN]]) await run(sql`INSERT INTO p_calendar_feeds (token_hash, label, created_at, created_by) VALUES (${n}, ${n}, ${AT}, ${who})`, s);
	await run(sql`INSERT INTO p_api_keys (kid, secret_hash, name, scopes, created_by, created_at) VALUES ('k', 'h', 'Site', '[]', ${JO}, ${AT})`, s);
	await run(sql`INSERT INTO p_time_tracking_shifts (staff_id, in_at) VALUES (${JO}, ${new Date(Date.now() - 3600_000).toISOString()})`, s);
}
const ALL = ['api.keys', 'calendar.feeds', 'dashboards.reports', 'productions.drafts', 'productions.returned', 'projects.drives', 'rosters.classes-1', 'rosters.classes-2', 'staffing.shifts', 'time-tracking.open'];

describe('what they still hold', () => {
	it('is found in every plugin, only theirs, and is empty for somebody with nothing', async () => {
		expect(await held()).toEqual([]);
		await fill();
		expect(await ids()).toEqual(ALL);
		const h = Object.fromEntries((await held()).map((x) => [x.id, x]));
		expect(h['staffing.shifts']).toMatchObject({ label: '2 shifts a week, 6 h', then: 'give', from: 'Staffing schedule', href: '/admin/p/staffing/schedule' });
		expect(h['rosters.classes-2']).toMatchObject({ count: 2, label: '2 classes to teach, Fall', ticked: true });
		// Last term's classes, links others may use and a program's key are not ticked by themselves.
		expect(['rosters.classes-1', 'calendar.feeds', 'api.keys'].map((k) => h[k].ticked)).toEqual([false, false, false]);
		expect(h['dashboards.reports'].hint).toBe('Nobody else gets one of them: it is paused if you choose nobody.');
		expect(await ids(ADMIN)).toEqual(['calendar.feeds', 'dashboards.reports']);
	});
	it('somebody else with the same name: their classes are not ticked, and the page says why', async () => {
		await fill();
		await run(sql`UPDATE staff SET name = 'JO REED' WHERE id = 3`, s);
		const h = (await held()).find((x) => x.id === 'rosters.classes-2')!;
		expect(h).toMatchObject({ ticked: false, hint: expect.stringContaining('called Jo Reed too') });
	});
	it('a plugin that is off says nothing; one that fails is something to look at', async () => {
		await fill();
		await setEnabled('api', false, null, s);
		expect(await ids()).not.toContain('api.keys');
		setPluginSource(() => PLUGINS.map((p): Plugin => (p.id === 'rosters' ? { ...p, hooks: { ...p.hooks, staffHolds: () => { throw new Error('down'); } } } : p)));
		expect((await held()).find((x) => x.plugin === 'rosters')).toMatchObject({ then: 'look', label: 'Class rosters couldn’t say what they hold' });
	});
});

describe('removing, with everything given to one person', () => {
	it('moves what fits, says what doesn’t, stops what was ticked, and leaves other people’s alone', async () => {
		await fill();
		const r = await actions.default(post(JO, [['sure', 'yes'], ['to', String(KIT)], ...ALL.filter((x) => x !== 'rosters.classes-1' && x !== 'productions.returned').map((x): [string, string] => ['held', x])])) as { saved: boolean; message: string; notes: string[]; failed: string[] };
		expect(r).toMatchObject({ saved: true, message: 'Jo Reed is removed and signed out everywhere.', failed: [] });
		expect(await all(sql`SELECT id FROM sessions WHERE staff_id = 2`, s)).toEqual([]);
		// Monday fits; Tuesday overlaps a shift Kit has.
		expect((await all<{ staff_id: number; weekday: number; published: number }>(sql`SELECT staff_id, weekday, published FROM p_staffing_shifts ORDER BY weekday`, s)).map((x) => [x.staff_id, x.weekday, x.published])).toEqual([[KIT, 1, 0], [KIT, 2, 1]]);
		expect(r.notes.join(' ')).toMatch(/1 shift is Kit Park’s now\. Publish the week.* 1 shift has nobody: Tue 9.* to .*The counter\./);
		// The second drive overlaps one of Kit's.
		expect((await all<{ driver_id: number | null }>(sql`SELECT driver_id FROM p_projects_deliveries ORDER BY id`, s)).map((x) => x.driver_id)).toEqual([KIT, null, KIT]);
		expect(r.notes.join(' ')).toMatch(/Kit Park drives 1 more\. No driver: booking #2,/);
		expect((await all<{ instructor: string }>(sql`SELECT instructor FROM p_rosters_classes ORDER BY id`, s)).map((x) => x.instructor)).toEqual(['Jo Reed', 'Kit Park', 'Kit Park', 'Kit Park']);
		expect((await all<{ recipients: string; active: number }>(sql`SELECT recipients, active FROM p_dashboards_schedules ORDER BY id`, s)).map((x) => [x.recipients, x.active])).toEqual([['3', 1], ['3', 1], ['1,3', 1]]);
		expect((await all<{ revoked_at: string | null }>(sql`SELECT revoked_at FROM p_calendar_feeds ORDER BY id`, s)).map((x) => !!x.revoked_at)).toEqual([true, false]);
		expect((await get<{ revoked_at: string | null }>(sql`SELECT revoked_at FROM p_api_keys`, s))!.revoked_at).toBeTruthy();
		expect((await get<{ created_by: number }>(sql`SELECT created_by FROM p_productions_drafts`, s))!.created_by).toBe(KIT);
		// Who sent a production is a record: it never changes hands.
		expect((await get<{ created_by: number }>(sql`SELECT created_by FROM p_productions_items`, s))!.created_by).toBe(JO);
		expect((await get<{ out_at: string | null }>(sql`SELECT out_at FROM p_time_tracking_shifts`, s))!.out_at).toBeTruthy();
		// What is left is still on their page, and can go later.
		expect(await ids()).toEqual(['productions.returned', 'rosters.classes-1']);
		expect((await held()).find((x) => x.id === 'rosters.classes-1')).toMatchObject({ ticked: false });
		expect((await leftStaff(s)).map((x) => x.name)).toEqual(['Jo Reed']);
		expect(await actions.default(post(JO, [['to', String(ADMIN)], ['held', 'rosters.classes-1']]))).toMatchObject({ saved: true, message: 'Done.', notes: ['Admin is the instructor of 1 class now.'] });
		expect(await ids()).toEqual(['productions.returned']);
	});
	it('given to nobody: shifts and drives are open, a report only they got is paused, classes and drafts stay theirs', async () => {
		await fill();
		const r = await actions.default(post(JO, [['sure', 'yes'], ...ALL.map((x): [string, string] => ['held', x])])) as { notes: string[] };
		expect((await all(sql`SELECT 1 FROM p_staffing_shifts WHERE staff_id = 2`, s)).length).toBe(0);
		expect((await all(sql`SELECT 1 FROM p_projects_deliveries WHERE driver_id = 2`, s)).length).toBe(0);
		expect((await all<{ recipients: string; active: number }>(sql`SELECT recipients, active FROM p_dashboards_schedules ORDER BY id`, s)).map((x) => [x.recipients, x.active])).toEqual([['', 0], ['3', 1], ['1,3', 1]]);
		expect(r.notes.join(' ')).toMatch(/1 scheduled report is paused/);
		expect(await ids()).toEqual(['productions.drafts', 'productions.returned', 'rosters.classes-1', 'rosters.classes-2']);
	});
	it('nothing ticked changes nothing but the account, and a shift of somebody who left covers nothing', async () => {
		await fill();
		await actions.default(post(JO, [['sure', 'yes'], ['to', String(KIT)]]));
		expect(await ids()).toEqual(ALL);
		const page = JSON.stringify(await PLUGINS.find((p) => p.id === 'staffing')!.pages!.schedule.load!({ ...(await import('../../src/lib/server/plugins').then(async (m) => ({ db: m.pluginDb(s) }))), core: (await import('../../src/lib/server/plugin-core')).coreFor(1, s), settings: { days: 'mon-fri', defaultMax: 20 }, now: new Date(AT), zone: 'UTC', terms: {}, staffId: 1, staffRole: 'admin', url: new URL('http://x/') } as never));
		expect(page).not.toContain('Jo Reed');
	});
	it('a plugin that fails is named, changes nothing of its own, stops no other, and the account is gone all the same', async () => {
		await fill();
		setPluginSource(() => PLUGINS.map((p): Plugin => (p.id === 'rosters' ? { ...p, hooks: { ...p.hooks, staffLeaves: async (ctx) => { await ctx.db.run(`UPDATE p_rosters_classes SET instructor = 'half done'`); throw new Error('down'); } } } : p)));
		const r = await actions.default(post(JO, [['sure', 'yes'], ['to', String(KIT)], ['held', 'rosters.classes-2'], ['held', 'productions.drafts']])) as { failed: string[] };
		expect(r).toMatchObject({ saved: true, failed: ['Class rosters'] });
		expect((await all(sql`SELECT 1 FROM p_rosters_classes WHERE instructor = 'half done'`, s)).length).toBe(0);
		expect((await get<{ created_by: number }>(sql`SELECT created_by FROM p_productions_drafts`, s))!.created_by).toBe(KIT);
		expect((await leaverOf(JO, s))!.removed_at).toBeTruthy();
	});
});

describe('who may, and what is refused', () => {
	it('asks first, never gives to the leaver or to somebody who left, and refuses before it changes anything', async () => {
		await fill();
		expect(await actions.default(post(JO, [['to', '3'], ['held', 'staffing.shifts']]))).toMatchObject({ status: 400, data: { values: { to: 3, held: ['staffing.shifts'] } } });
		for (const to of ['2', '99']) expect(await actions.default(post(JO, [['sure', 'yes'], ['to', to]]))).toMatchObject({ status: 400 });
		expect(await ids()).toEqual(ALL);
		expect((await leaverOf(JO, s))!.removed_at).toBeNull();
	});
	it('needs the permission, reaches nobody who can do more, and keeps the last administrator', async () => {
		const worker = { id: KIT, name: 'Kit Park', role: 'staff', all: false, perms: ['settings.see'] }, manager = { ...worker, perms: ['staff'] };
		for (const f of [() => load(post(JO, [], worker)), () => actions.default(post(JO, [['sure', 'yes']], worker))]) await expect(f()).rejects.toMatchObject({ status: 403 });
		await expect(load(post(ADMIN, [], manager))).rejects.toMatchObject({ status: 403 });
		expect(await actions.default(post(ADMIN, [['sure', 'yes']], manager))).toMatchObject({ status: 403 });
		expect(await actions.default(post(ADMIN, [['sure', 'yes']]))).toMatchObject({ status: 409 });
		await expect(load(post(99, []))).rejects.toMatchObject({ status: 404 });
		expect(await removeStaff(99, BOSS as never, s)).toMatchObject({ ok: false, status: 404 });
	});
	it('a made-up tick moves nothing', async () => {
		await fill();
		expect(await handOn((await leaverOf(JO, s))!, { id: KIT, name: 'Kit Park' }, ['rosters.classes-4', 'nowhere.x', 'productions.returned'], ADMIN, s)).toEqual({ notes: [], failed: [] });
		expect((await get<{ instructor: string }>(sql`SELECT instructor FROM p_rosters_classes WHERE id = 4`, s))!.instructor).toBe('Kit Park');
	});
});
