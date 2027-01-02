import { describe, expect, it, beforeEach } from 'vitest';
import { sql } from 'kysely';
import { openStore, run, get, all, type Store } from '../../src/lib/server/db';
import { addItems, kitModelId, modelId } from '../../src/lib/server/catalog';
import { changeReturn, createBooking, scanIn, scanOut, scanOutAdding, verifyLedger } from '../../src/lib/server/custody';
import { catchUpMigrations, pluginDb, pluginList, setEnabled, setPluginSource, saveSettings, waitingFor } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { PLUGINS } from '../../src/plugins/registry';
import { when } from '../../src/plugins/kit';
import { approveRequest, renameRoom, requestRoom } from '../../src/plugins/rooms/index';
import { approveProduction, newNumber, productions, takeBackApproval, withdrawProduction } from '../../src/plugins/productions/index';
import { checkIn, checkOut, editLab, editRule, toggleLab } from '../../src/plugins/lab-checkin/index';
import { clock, removedIn, removeShift, timeTracking, unchecked } from '../../src/plugins/time-tracking/index';
import { hoursOf, hoursText, csvCell, tooShort } from '../../src/plugins/time-tracking/hours';
import { CARDS } from '../../src/plugins/insights/index';
import { returnChoices, startQuick, unitsOut } from '../../src/plugins/quick-checkout/index';
import { walkInReturn } from '../../src/plugins/walk-in/index';
import { decideHandoff, handOver, handoff, requestHandoff } from '../../src/plugins/handoff/index';
import { checkoutAgreement, stateOf } from '../../src/plugins/checkout-agreement/index';
import { uploadProblems } from '../../src/lib/server/plugin-uploads';
import type { PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

let s: Store;
const H = 3600_000;
const at = (h: number) => new Date(Date.now() + h * H);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

beforeEach(async () => {
	s = await openStore(await freshWhere('dp'));
	setPluginSource(() => PLUGINS);
	for (const [name, role] of [['Admin One', 'admin'], ['Admin Two', 'admin'], ['Worker', 'staff']] as const)
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES (${name}, ${name.replace(' ', '.') + '@example.org'}, 'x', ${role}, ${new Date().toISOString()})`, s);
});

function form(v: Record<string, string | number>) {
	const f = new FormData();
	for (const [k, x] of Object.entries(v)) f.set(k, String(x));
	return f;
}
/** A page context as staff member `id` (1 and 2 are administrators, 3 is a student worker). */
const ctx = (id = 1, extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: id, staffRole: id === 3 ? 'staff' : 'admin', terms: { borrower: 'student', booking: 'checkout', bookings: 'checkouts', room: 'room', gear: 'gear' }, zone: 'UTC', now: new Date(), core: coreFor(id, s), ...extra });
const borrower = async (name: string) => (await run(sql`INSERT INTO borrowers (name, created_at) VALUES (${name}, ${new Date().toISOString()})`, s)).lastInsertRowid as number;
const returnOf = async (id: number) => (await get<{ r: string }>(sql`SELECT return_at AS r FROM bookings WHERE id = ${id}`, s))!.r;
const codeOf = async (id: number) => (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${id}`, s))!.code;

describe('the catalog of plugins', () => {
	it('every plugin installs on a fresh database, uninstalls, and installs again with its data kept', async () => {
		for (const p of PLUGINS) {
			expect(await setEnabled(p.id, true, 1, s)).toBe(true);
			expect(p.category && p.icon && p.adds?.length).toBeTruthy();
		}
		const room = (await pluginDb(s).run(`INSERT INTO p_rooms_rooms (name, created_at) VALUES ('Studio', ?)`, new Date().toISOString())).lastInsertRowid;
		for (const p of PLUGINS) await setEnabled(p.id, false, 1, s);
		for (const p of PLUGINS) await setEnabled(p.id, true, 1, s);
		expect(await get(sql`SELECT name FROM p_rooms_rooms WHERE id = ${room}`, s)).toEqual({ name: 'Studio' });
		expect(await verifyLedger(s)).toEqual([]);
	});
});

describe('room bookings', () => {
	async function setup() {
		await setEnabled('rooms', true, 1, s);
		const room = (await pluginDb(s).run(`INSERT INTO p_rooms_rooms (name, created_at) VALUES ('Studio A', ?)`, new Date().toISOString())).lastInsertRowid;
		return { room, ada: await borrower('Ada Park') };
	}
	it('a staff request waits, an administrator approves, and an overlapping one is refused', async () => {
		const { room, ada } = await setup();
		const a = await requestRoom(ctx(3), { roomId: room, borrowerId: ada, who: 'Ada Park', purpose: 'Shoot', start: at(24), end: at(27) });
		expect(a).toMatchObject({ ok: true, status: 'pending' });
		const b = await requestRoom(ctx(3), { roomId: room, borrowerId: null, who: 'Film club', purpose: '', start: at(25), end: at(26) });
		expect(b.ok).toBe(true); // both wait: nothing is approved yet
		if (!a.ok || !b.ok) throw new Error();
		expect(await approveRequest(ctx(3), a.id)).toMatchObject({ ok: false }); // only through the page's admin check; the function refuses its own maker
		expect((await approveRequest(ctx(1), a.id)).ok).toBe(true);
		const r = await approveRequest(ctx(1), b.id);
		expect(r.ok).toBe(false);
		expect(r.message).toMatch(/already booked then, for Ada Park/);
		// Back to back is fine.
		expect(await requestRoom(ctx(1), { roomId: room, borrowerId: null, who: 'Teacher', purpose: '', start: at(27), end: at(28) })).toMatchObject({ ok: true, status: 'approved' });
		expect(await requestRoom(ctx(1), { roomId: room, borrowerId: null, who: 'Teacher', purpose: '', start: at(26), end: at(28) })).toMatchObject({ ok: false });
	});
	it('two approvals at once never leave two approved bookings overlapping', async () => {
		const { room } = await setup();
		const ids: number[] = [];
		for (let i = 0; i < 6; i++) {
			const r = await requestRoom(ctx(3), { roomId: room, borrowerId: null, who: `Group ${i}`, purpose: '', start: at(48 + i * 0.5), end: at(50 + i * 0.5) });
			if (r.ok) ids.push(r.id);
		}
		const results = await Promise.all(ids.map((id, i) => approveRequest(ctx(i % 2 ? 1 : 2), id)));
		expect(results.filter((r) => r.ok).length).toBeGreaterThan(0);
		const ok = await all<{ start_at: string; end_at: string }>(sql`SELECT start_at, end_at FROM p_rooms_requests WHERE status = 'approved' ORDER BY start_at`, s);
		for (let i = 1; i < ok.length; i++) expect(ok[i].start_at >= ok[i - 1].end_at).toBe(true);
	});
});

describe('production numbers', () => {
	it('numbers are never in sequence and never repeat', async () => {
		await setEnabled('productions', true, 1, s);
		const seen = new Set<string>();
		for (let i = 0; i < 40; i++) {
			const n = await newNumber(pluginDb(s), 'P', new Date('2026-12-05T00:00:00Z'));
			expect(n).toMatch(/^P-26-\d{4}$/);
			await pluginDb(s).run(`INSERT INTO p_productions_items (title, borrower_id, status, number, created_at) VALUES ('x', ?, 'approved', ?, ?)`, await borrower(`B${i}`), n, new Date().toISOString());
			seen.add(n);
		}
		expect(seen.size).toBe(40);
	});
	it('with the setting on, nothing goes out until an approved production is linked, and nobody approves their own', async () => {
		// The production's days run around today, so the test doesn't age out.
		const day = (n: number) => new Date(Date.now() + n * 24 * H).toISOString().slice(0, 10);
		await setEnabled('productions', true, 1, s);
		await saveSettings('productions', form({ require: 'yes', prefix: 'P' }), 1, s);
		const m = await modelId('Camcorder', 'Cameras', s);
		const [item] = await addItems(m, 1, [], null, s);
		const ada = await borrower('Ada Park');
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error();
		const refused = await scanOut(b.id, await codeOf(item), null, new Date(), s);
		expect(refused.ok).toBe(false);
		expect(refused.message).toMatch(/needs an approved production linked/);
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM assignments`, s))!.n).toBe(0);
		const page = productions.pages!;
		const made = await page[''].actions!.create({ ...ctx(3, { settings: { require: true, prefix: 'P' } }), form: form({ title: 'Night Bus', borrower: ada, starts_on: day(-1), ends_on: day(2), about: '' }) });
		const pid = Number(String(made.redirect).match(/id=(\d+)/)![1]);
		expect((await approveProduction(ctx(3, { settings: { prefix: 'P' } }), pid)).ok).toBe(false); // its own maker
		const ok = await approveProduction(ctx(1, { settings: { prefix: 'P' } }), pid);
		expect(ok.ok).toBe(true);
		expect(ok.number).toMatch(/^P-\d{2}-\d{4}$/);
		await page.link.actions!.link({ ...ctx(1), form: form({ booking: b.id, production: pid }) });
		expect((await scanOut(b.id, await codeOf(item), null, new Date(), s)).ok).toBe(true);
	});
});

describe('lab check in and out', () => {
	it('one open visit per person, the rules must be agreed, and out closes it', async () => {
		await setEnabled('lab-checkin', true, 1, s);
		const db = pluginDb(s);
		const lab = (await db.run(`INSERT INTO p_lab_checkin_labs (name, created_at) VALUES ('Edit lab', ?)`, new Date().toISOString())).lastInsertRowid;
		const lab2 = (await db.run(`INSERT INTO p_lab_checkin_labs (name, created_at) VALUES ('Sound lab', ?)`, new Date().toISOString())).lastInsertRowid;
		const ada = await borrower('Ada Park');
		const c = ctx(3, { settings: { autoOutHours: 12 } });
		expect(await checkIn(c, lab, ada, false)).toMatchObject({ ok: false, field: 'agree' });
		expect((await checkIn(c, lab, ada, true)).ok).toBe(true);
		expect((await checkIn(c, lab2, ada, true)).message).toMatch(/checked in to Edit lab/);
		expect((await checkOut(c, { borrower: ada })).ok).toBe(true);
		expect((await checkIn(c, lab2, ada, true)).ok).toBe(true);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_lab_checkin_visits WHERE out_at IS NULL`, s))!.n)).toBe(1);
	});
});

describe('time tracking', () => {
	it('sums closed shifts only, clipped to the dates, by hand', () => {
		const from = new Date('2026-12-01T00:00:00Z'), to = new Date('2026-12-08T00:00:00Z');
		const shifts = [
			{ staff_id: 3, in_at: '2026-12-01T09:00:00Z', out_at: '2026-12-01T12:30:00Z' }, // 3.5
			{ staff_id: 3, in_at: '2026-12-02T13:00:00Z', out_at: '2026-12-02T17:15:00Z' }, // 4.25
			{ staff_id: 3, in_at: '2026-11-30T22:00:00Z', out_at: '2026-12-01T02:00:00Z' }, // 2 inside the dates
			{ staff_id: 3, in_at: '2026-12-07T10:00:00Z', out_at: null }, // open: nothing
			{ staff_id: 2, in_at: '2026-12-03T08:00:00Z', out_at: '2026-12-03T08:45:00Z' } // 0.75
		];
		const h = hoursOf(shifts, from, to);
		expect(h.get(3)).toBe(9.75);
		expect(h.get(2)).toBe(0.75);
		expect(hoursText(9.75)).toBe('9 h 45 min');
		expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
	});
	it('one open shift per person', async () => {
		await setEnabled('time-tracking', true, 1, s);
		expect((await clock(ctx(3), 'in')).ok).toBe(true);
		expect((await clock(ctx(3), 'in')).ok).toBe(false);
		const both = await Promise.all([clock(ctx(2), 'in'), clock(ctx(2), 'in')]);
		expect(both.filter((r) => r.ok).length).toBe(1);
		expect((await clock(ctx(3), 'out')).ok).toBe(true);
		expect((await clock(ctx(3), 'out')).ok).toBe(false);
	});
	it('a forgotten clock-out is said and marked on the hours and in the CSV until it is fixed', async () => {
		await setEnabled('time-tracking', true, 1, s);
		const start = new Date(Date.now() - 73 * 3_600_000);
		expect((await clock(ctx(3, { now: start }), 'in')).ok).toBe(true);
		const out = await clock(ctx(3), 'out');
		expect(out.message).toMatch(/over 16 hours: if you forgot to clock out/);
		const range = `from=${new Date(start.getTime() - 86_400_000).toISOString().slice(0, 10)}&to=${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}`;
		const hours = await timeTracking.pages!.hours.load!(ctx(1, { url: new URL(`http://x/p/time-tracking/hours?${range}`) })) as { blocks: Array<{ type: string; title?: string }> };
		expect(hours.blocks.some((b) => b.type === 'notice' && /over 16 hours/.test(b.title ?? ''))).toBe(true);
		const csv = await timeTracking.files!.hours.make(ctx(1, { url: new URL(`http://x/p/time-tracking/files/hours?${range}`) })) as { body: string };
		expect(csv.body).toMatch(/over 16 hours, check it/);
		expect(unchecked({ in_at: start.toISOString(), out_at: new Date().toISOString(), edit_reason: 'they stayed for the shoot' })).toBe(false);
	});
});

describe('insights', () => {
	it('a count matches a hand count, and no card names a person', async () => {
		const m = await modelId('Tripod', 'Grip', s);
		await addItems(m, 3, [], null, s);
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		for (const who of [ada, ben, ada]) {
			const b = await createBooking({ borrowerId: who, pickupAt: at(2), returnAt: at(5), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
			expect(b.ok).toBe(true);
		}
		const c = ctx(1);
		const r = { from: at(-1), to: at(1) };
		expect(await CARDS.find((x) => x.key === 'bookings')!.value(c, r)).toMatchObject({ value: 3 });
		for (const card of CARDS.filter((x) => !x.needs)) expect(JSON.stringify(await card.value(c, r))).not.toMatch(/Ada|Ben/);
	});
});

describe('quick checkout and walk-in', () => {
	it('a quick checkout never has more units out than its limit, a kit counting as one', async () => {
		await setEnabled('quick-checkout', true, 1, s);
		const m = await modelId('Light', 'Lighting', s);
		const items = await addItems(m, 4, [], null, s);
		const km = await kitModelId('Audio kit', s);
		const ada = await borrower('Ada Park');
		const settings = { maxItems: 2, maxDays: 1, returnHour: 23 };
		const q = await startQuick(ctx(3, { settings, now: new Date() }), ada, returnChoices(new Date(), 'UTC', settings).at(-1)!.value, '');
		expect(q.ok).toBe(true);
		if (!q.ok) throw new Error();
		expect((await scanOutAdding(q.id, await codeOf(items[0]), null, new Date(), s)).ok).toBe(true);
		expect((await scanOutAdding(q.id, await codeOf(items[1]), null, new Date(), s)).ok).toBe(true);
		const third = await scanOutAdding(q.id, await codeOf(items[2]), null, new Date(), s);
		expect(third.ok).toBe(false);
		expect(third.message).toMatch(/at most 2 items/);
		expect(await unitsOut(pluginDb(s), q.id)).toBe(2);
		expect(await verifyLedger(s)).toEqual([]);
		expect(km).toBeGreaterThan(0);
		expect(returnChoices(new Date('2026-12-05T10:00:00Z'), 'UTC', { maxDays: 2, returnHour: 17 }).map((c) => c.value)).toEqual(['0', '1', '2']);
		expect(returnChoices(new Date('2026-12-05T16:45:00Z'), 'UTC', { maxDays: 0, returnHour: 17 })).toEqual([]);
	});
	it('a walk-in is due back the next day at the set hour', () => {
		expect(walkInReturn(new Date('2026-12-05T10:00:00Z'), 'UTC', { returnDays: 1, returnHour: 15 }).toISOString()).toBe('2026-12-06T15:00:00.000Z');
		expect(walkInReturn(new Date('2026-12-05T14:30:00Z'), 'UTC', { returnDays: 0, returnHour: 15 }).toISOString()).toBe('2026-12-06T15:00:00.000Z');
	});
});

describe('equipment handoff', () => {
	it('after an approved handoff the booking is the new borrower’s, one audit row says so, and the signature is stale', async () => {
		await setEnabled('handoff', true, 1, s);
		await setEnabled('checkout-agreement', true, 1, s);
		const m = await modelId('Camcorder', 'Cameras', s);
		const [item] = await addItems(m, 1, [], null, s);
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error();
		const sign = await checkoutAgreement.pages!.sign.load!(ctx(1, { url: new URL(`http://x/p/checkout-agreement/sign?booking=${b.id}`) })) as { print: string; text: { version: number }; sections: unknown[] };
		const f: Record<string, string> = { booking: String(b.id), print: sign.print, version: String(sign.text.version), name: 'Ada Park', drawing: PNG };
		sign.sections.forEach((_, i) => (f[`agree_${i}`] = 'yes'));
		expect(await checkoutAgreement.pages!.sign.actions!.sign({ ...ctx(1), form: form(f) })).toMatchObject({ ok: true });
		expect((await scanOut(b.id, await codeOf(item), null, new Date(), s)).ok).toBe(true);
		expect((await stateOf(pluginDb(s), b.id)).status).toBe('signed');

		const asked = await requestHandoff(ctx(3), { bookingId: b.id, to: ben, planned: at(1), note: '' });
		expect(asked.ok).toBe(true);
		if (!asked.ok) throw new Error();
		expect((await requestHandoff(ctx(3), { bookingId: b.id, to: ben, planned: at(1), note: '' })).ok).toBe(false); // one at a time
		expect((await handOver(ctx(3), asked.id)).ok).toBe(false); // not approved yet
		expect((await decideHandoff(ctx(3), asked.id, true)).ok).toBe(false); // not their own
		expect((await decideHandoff(ctx(1), asked.id, true)).ok).toBe(true);
		const done = await Promise.all([handOver(ctx(3), asked.id), handOver(ctx(2), asked.id)]);
		expect(done.filter((r) => r.ok).length).toBe(1);
		expect((await get<{ borrower_id: number }>(sql`SELECT borrower_id FROM bookings WHERE id = ${b.id}`, s))!.borrower_id).toBe(ben);
		expect(await all(sql`SELECT data FROM audit_log WHERE action = 'booking_transferred'`, s)).toEqual([{ data: JSON.stringify({ from: ada, to: ben }) }]);
		expect((await stateOf(pluginDb(s), b.id)).status).toBe('stale');
		expect(await verifyLedger(s)).toEqual([]);
	});
});

describe('uploaded plugins', () => {
	it('are refused when they break the rules', () => {
		expect(uploadProblems(null, [])).toHaveLength(1);
		expect(uploadProblems({ id: 'rooms', name: 'x', description: '', migrations: [] }, ['rooms']).join(' ')).toMatch(/comes with Open CineCheck/);
		expect(uploadProblems({ id: 'board', name: 'x', description: '', migrations: [{ name: 'a', sql: 'DROP TABLE bookings' }] }, []).join(' ')).toMatch(/touches bookings/);
		expect(uploadProblems({ id: 'board', name: 'x', description: '', migrations: [{ name: 'a', sql: 'CREATE TABLE p_board_x (id INTEGER); CREATE INDEX p_board_i ON p_board_x(id)' }], menu: [{ label: 'x', href: '/settings' }] }, []).join(' ')).toMatch(/own pages/);
		expect(uploadProblems({ id: 'board', name: 'Board', description: 'A board.', migrations: [{ name: 'a', sql: 'CREATE TABLE p_board_x (id INTEGER)' }], menu: [{ label: 'Board', href: '/p/board' }] }, [])).toEqual([]);
		// Shapes the host reads on every load of the Plugins page are refused at upload.
		const base = { id: 'board', name: 'Board', description: 'A board.', migrations: [] };
		for (const bad of [{ settings: 5 }, { settings: [{ key: 'x' }] }, { adds: 'text' }, { adds: [1] }, { menu: 'x' }, { menu: [7] }, { pages: [] }, { files: { csv: {} } }, { hooks: { beforeCheckout: 1 } }, { version: '1' }])
			expect(uploadProblems({ ...base, ...bad }, []).length, JSON.stringify(bad)).toBeGreaterThan(0);
		expect(uploadProblems({ ...base, settings: [{ key: 'size', label: 'Size', type: 'number', default: 3 }], adds: ['A board'] }, [])).toEqual([]);
	});
});

describe('what a plugin page may return, and who may change what', () => {
	it('a fixed shift may not overlap another of the same person, or start in the future', async () => {
		await setEnabled('time-tracking', true, 1, s);
		const db = pluginDb(s);
		const a = (await db.run(`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (3, '2026-12-01T09:00:00.000Z', '2026-12-01T12:00:00.000Z')`)).lastInsertRowid;
		const b = (await db.run(`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (3, '2026-12-01T14:00:00.000Z', '2026-12-01T16:00:00.000Z')`)).lastInsertRowid;
		const save = timeTracking.pages!.edit.actions!.save;
		const fix = (id: number, i: string, o: string) => save({ ...ctx(1), form: form({ id, in_at: i, out_at: o, reason: 'forgot' }) });
		expect(await fix(b, '2026-12-01T10:00', '2026-12-01T13:00')).toMatchObject({ ok: false, errors: { in_at: expect.any(String) } });
		expect(await fix(b, '2026-12-01T12:00', '2026-12-01T13:00')).toMatchObject({ redirect: '/p/time-tracking/hours' }); // touching is fine
		expect(await fix(a, '2031-01-01T09:00', '')).toMatchObject({ ok: false, errors: { in_at: expect.any(String) } });
		const rows = await db.all<{ in_at: string; out_at: string }>(`SELECT in_at, out_at FROM p_time_tracking_shifts WHERE staff_id = 3 ORDER BY in_at`);
		for (let i = 1; i < rows.length; i++) expect(rows[i].in_at >= rows[i - 1].out_at).toBe(true);
	});
	it('a lone administrator fixes their own shift; with another administrator they can’t', async () => {
		await setEnabled('time-tracking', true, 1, s);
		const db = pluginDb(s);
		const id = (await db.run(`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (1, '2026-12-01T09:00:00.000Z', '2026-12-01T12:00:00.000Z')`)).lastInsertRowid;
		const save = () => timeTracking.pages!.edit.actions!.save({ ...ctx(1), form: form({ id, in_at: '2026-12-01T09:00', out_at: '2026-12-01T11:00', reason: 'left early' }) });
		expect(await save()).toMatchObject({ ok: false });
		await run(sql`UPDATE staff SET removed_at = ${new Date().toISOString()} WHERE id = 2`, s);
		expect(await save()).toMatchObject({ redirect: '/p/time-tracking/hours' });
	});
	it('an administrator’s own production is approved at once; a student worker’s waits', async () => {
		await setEnabled('productions', true, 1, s);
		const ada = await borrower('Ada Park');
		const create = productions.pages![''].actions!.create;
		const mine = await create({ ...ctx(1), form: form({ title: 'Mine', borrower: ada }) });
		expect(mine.redirect).toMatch(/approved=1/);
		await create({ ...ctx(3), form: form({ title: 'Theirs', borrower: ada }) });
		expect(await pluginDb(s).all(`SELECT title, status FROM p_productions_items ORDER BY id`)).toEqual([{ title: 'Mine', status: 'approved' }, { title: 'Theirs', status: 'submitted' }]);
	});
	it('production options: required details and extra questions, who is told, and a role that approves', async () => {
		await setEnabled('productions', true, 1, s);
		const ada = await borrower('Ada Park');
		const settings = { prefix: 'P', needDates: true, needAbout: true, questions: 'Course *\nLocations', notify: 'approvals@example.org, not-an-email', tellSender: true };
		const create = productions.pages![''].actions!.create;
		const sentTo: string[] = [];
		const withMail = (id: number) => ({ ...coreFor(id, s), autoEmail: async (_id: string, i: { to: string | string[]; kind?: string }) => (sentTo.push(...[i.to].flat().map((to) => `${i.kind}:${to}`)), { did: 'queued' as const, first: true }) });
		const worker = (f: Record<string, string | number>) => create({ ...ctx(3, { settings, core: withMail(3) }), form: form(f) });
		expect(await worker({ title: 'Short', borrower: ada })).toMatchObject({ ok: false, errors: { starts_on: expect.any(String) } });
		expect(await worker({ title: 'Short', borrower: ada, starts_on: '2026-03-01', ends_on: '2026-03-02' })).toMatchObject({ ok: false, errors: { about: expect.any(String) } });
		expect(await worker({ title: 'Short', borrower: ada, starts_on: '2026-03-01', ends_on: '2026-03-02', about: 'A night shoot' })).toMatchObject({ ok: false, message: 'Answer “Course”.', errors: { q1: expect.any(String) } });
		const sent = await worker({ title: 'Short', borrower: ada, starts_on: '2026-03-01', ends_on: '2026-03-02', about: 'A night shoot', q1: 'Video 2', q2: '' });
		expect(sent.redirect).toMatch(/sent=1/);
		const pid = Number(String(sent.redirect).match(/id=(\d+)/)![1]);
		// The older setting's lines came in as questions; answers are kept by question, with the questions as asked.
		const kept = (await pluginDb(s).get<{ answers: string; form: string }>(`SELECT answers, form FROM p_productions_items WHERE id = ?`, pid))!;
		const course = (JSON.parse(kept.form) as Array<{ id: number; label: string }>).find((q) => q.label === 'Course')!;
		expect(JSON.parse(kept.answers)).toEqual({ [course.id]: 'Video 2' });
		// The approvers' inbox is told (the bad address is skipped).
		expect(sentTo).toEqual(['production_sent:approvals@example.org']);
		// A staff member without the permission can't approve; with it (a role's “Approve productions”) they can.
		expect((await approveProduction(ctx(2, { settings, staffRole: 'staff', can: () => false, core: withMail(2) }), pid)).ok).toBe(false);
		expect((await approveProduction(ctx(2, { settings, staffRole: 'staff', can: (p) => p === 'productions.approve', core: withMail(2) }), pid)).ok).toBe(true);
		// The sender hears it was approved.
		const sender = (await get<{ email: string }>(sql`SELECT email FROM staff WHERE id = 3`, s))!.email;
		expect(sentTo.at(-1)).toBe(`production_approved:${sender}`);
		// The answers show on the production.
		const view = await productions.pages!.view.load!({ ...ctx(1, { settings }), url: new URL(`http://x/p/productions/view?id=${pid}`) });
		expect(JSON.stringify(view)).toContain('"label":"Course","value":"Video 2"');
	});
	it('with “own approved” off, an approver’s own production waits for someone else', async () => {
		await setEnabled('productions', true, 1, s);
		const ada = await borrower('Ada Park');
		const r = await productions.pages![''].actions!.create({ ...ctx(1, { settings: { prefix: 'P', ownApproved: false } }), form: form({ title: 'Mine', borrower: ada }) });
		expect(r.redirect).toMatch(/sent=1/);
		expect(await pluginDb(s).get(`SELECT status FROM p_productions_items`)).toEqual({ status: 'submitted' });
	});
	it('a quick checkout can’t be moved past its limit, and a second Start reuses the empty one', async () => {
		await setEnabled('quick-checkout', true, 1, s);
		const ada = await borrower('Ada Park');
		const settings = { maxItems: 2, maxDays: 1, returnHour: 23 };
		const c = ctx(3, { settings });
		const pick = returnChoices(new Date(), 'UTC', settings).at(-1)!.value;
		const [a, b] = [await startQuick(c, ada, pick, ''), await startQuick(c, ada, pick, '')];
		if (!a.ok || !b.ok) throw new Error();
		expect(b.id).toBe(a.id);
		expect((await changeReturn(a.id, at(24 * 20), 3, new Date(), s)).ok).toBe(false);
		expect((await changeReturn(a.id, at(2), 3, new Date(), s)).ok).toBe(true);
	});
	it('some of it goes on a booking of its own: back from the first now, out to the second, due when it was', async () => {
		await setEnabled('handoff', true, 1, s);
		const m = await modelId('Camcorder', 'Cameras', s), items = await addItems(m, 3, [], null, s);
		const kind = await kitModelId('Light kit', s), lamps = await addItems(await modelId('Lamp', 'Lights', s), 2, [], null, s);
		const kit = (await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${kind}, 'KITAA1', 'Light kit 1', ${new Date().toISOString()})`, s)).lastInsertRowid;
		await run(sql`UPDATE items SET kit_id = ${kit} WHERE id IN (${sql.join(lamps)})`, s);
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		const b = await createBooking({
			borrowerId: ada, pickupAt: at(-1), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 3 }, { target: { kitModelId: Number(kind) }, qty: 1 }], staffId: null
		}, s);
		if (!b.ok) throw new Error();
		const codes = await Promise.all(items.map(codeOf));
		for (const c of [...codes, 'KITAA1']) expect((await scanOut(b.id, c, null, new Date(), s)).ok).toBe(true);
		// The form: a tick for each piece and one for the kit. Nothing ticked is all of it, which its button says.
		const page = (await handoff.pages!.new.load!(ctx(1, { url: new URL(`http://x/p/handoff/new?booking=${b.id}`) }))) as { blocks: Array<{ type: string; fields?: Array<{ name: string }> }> };
		expect(page.blocks.find((x) => x.type === 'form')!.fields!.filter((f) => f.name.startsWith('take_')).map((f) => f.name).sort()).toEqual([...codes, 'KITAA1'].map((c) => `take_${c}`).sort());
		const ask = handoff.pages!.new.actions!.ask, base = { booking: b.id, borrower: ben, planned: at(1).toISOString().slice(0, 16), note: '' };
		expect(await ask({ ...ctx(1), form: form({ ...base, take_NOPE: 'yes' }) })).toMatchObject({ ok: false });
		const r = (await ask({ ...ctx(1), form: form({ ...base, [`take_${codes[0]}`]: 'yes', take_KITAA1: 'yes' }) })) as { redirect: string };
		const id = Number(/id=(\d+)/.exec(r.redirect)![1]);
		const done = await handOver(ctx(1), id);
		expect(done).toMatchObject({ ok: true, message: expect.stringMatching(/^Handed over: 3 items, on booking #\d+ for Ben Ode\.$/) });
		const next = (await get<{ n: number }>(sql`SELECT new_booking AS n FROM p_handoff_requests WHERE id = ${id}`, s))!.n;
		expect(await all(sql`SELECT borrower_id, status, return_at FROM bookings ORDER BY id`, s)).toEqual([
			{ borrower_id: ada, status: 'out', return_at: await returnOf(b.id) }, { borrower_id: ben, status: 'out', return_at: await returnOf(b.id) }
		]);
		expect(await get(sql`SELECT count(*) AS n FROM assignments WHERE booking_id = ${b.id} AND in_at IS NULL`, s)).toEqual({ n: 2 });
		expect(await get(sql`SELECT count(*) AS n FROM assignments WHERE booking_id = ${next} AND in_at IS NULL`, s)).toEqual({ n: 3 });
		expect(await verifyLedger(s)).toEqual([]);
		// The rest goes the same way, and the first booking is over.
		const asked = await requestHandoff(ctx(1), { bookingId: b.id, to: ben, planned: at(1), note: '', labels: codes.slice(1) });
		if (!asked.ok) throw new Error(asked.message);
		expect(await handOver(ctx(1), asked.id)).toMatchObject({ ok: true });
		expect(await get(sql`SELECT status FROM bookings WHERE id = ${b.id}`, s)).toEqual({ status: 'returned' });
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('some of it: refused whole when the other person may not have it, or a kit is short, or it is late', async () => {
		await setEnabled('handoff', true, 1, s);
		await setEnabled('holds', true, 1, s);
		const m = await modelId('Camcorder', 'Cameras', s), codes = await Promise.all((await addItems(m, 2, [], null, s)).map(codeOf));
		const lamps = await addItems(await modelId('Lamp', 'Lights', s), 2, [], null, s), kind = Number(await kitModelId('Light kit', s));
		const kit = (await run(sql`INSERT INTO kits (kit_model_id, code, name, created_at) VALUES (${kind}, 'KITAA1', 'Light kit 1', ${new Date().toISOString()})`, s)).lastInsertRowid;
		await run(sql`UPDATE items SET kit_id = ${kit} WHERE id IN (${sql.join(lamps)})`, s);
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 2 }, { target: { kitModelId: kind }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error();
		for (const c of [...codes, 'KITAA1']) await scanOut(b.id, c, null, new Date(), s);
		const give = coreFor(1, s).handOverSome!;
		const still = async () => {
			expect(await get(sql`SELECT count(*) AS n FROM assignments WHERE booking_id = ${b.id} AND in_at IS NULL`, s)).toEqual({ n: 4 });
			expect(await get(sql`SELECT count(*) AS n FROM bookings`, s)).toEqual({ n: 1 });
		};
		await pluginDb(s).run('INSERT INTO p_holds_holds (borrower_id, until, note, auto, created_at) VALUES (?, NULL, ?, 0, ?)', ben, '', new Date().toISOString());
		expect(await give(b.id, ben, [codes[0]])).toMatchObject({ ok: false });
		await still();
		await pluginDb(s).run('DELETE FROM p_holds_holds');
		// One good, one that isn't there: neither goes.
		expect(await give(b.id, ben, [codes[0], 'NOPE'])).toMatchObject({ ok: false, message: expect.stringMatching(/NOPE/) });
		// A piece of a kit has no way of its own.
		expect(await give(b.id, ben, [await codeOf(lamps[0])])).toMatchObject({ ok: false });
		expect(await give(b.id, ada, [codes[0]])).toMatchObject({ ok: false });
		expect(await give(b.id, ben, [])).toMatchObject({ ok: false });
		await still();
		await scanIn(await codeOf(lamps[0]), null, {}, s);
		expect(await give(b.id, ben, ['KITAA1'])).toMatchObject({ ok: false, message: expect.stringMatching(/isn’t out with it/) });
		await run(sql`UPDATE bookings SET return_at = ${at(-0.5).toISOString()} WHERE id = ${b.id}`, s);
		expect(await give(b.id, ben, [codes[0]])).toMatchObject({ ok: false, message: expect.stringMatching(/was due back/) });
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('some of it, with the checkout agreement on: it waits on the new booking until they have signed', async () => {
		const m = await modelId('Camcorder', 'Cameras', s), codes = await Promise.all((await addItems(m, 2, [], null, s)).map(codeOf));
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 2 }], staffId: null }, s);
		if (!b.ok) throw new Error();
		for (const c of codes) await scanOut(b.id, c, null, new Date(), s);
		await setEnabled('checkout-agreement', true, 1, s);
		const r = await coreFor(1, s).handOverSome!(b.id, ben, [codes[0]]);
		expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/wait on #/) });
		expect(await get(sql`SELECT count(*) AS n FROM held_scans WHERE booking_id = ${r.bookingId!}`, s)).toEqual({ n: 1 });
		expect(await get(sql`SELECT count(*) AS n FROM assignments WHERE in_at IS NULL`, s)).toEqual({ n: 1 });
		expect(await verifyLedger(s)).toEqual([]);
	});

	it('only an administrator or the asker cancels a handoff', async () => {
		await setEnabled('handoff', true, 1, s);
		const m = await modelId('Camcorder', 'Cameras', s);
		await addItems(m, 1, [], null, s);
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		const bk = await createBooking({ borrowerId: ada, pickupAt: at(2), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!bk.ok) throw new Error();
		const asked = await requestHandoff(ctx(1), { bookingId: bk.id, to: ben, planned: at(3), note: '' });
		if (!asked.ok) throw new Error();
		const cancel = handoff.pages![''].actions!.cancel;
		expect(await cancel({ ...ctx(3), form: form({ id: asked.id }) })).toMatchObject({ ok: false });
		expect(await cancel({ ...ctx(2), form: form({ id: asked.id }) })).toMatchObject({ ok: true });
	});
	it('a forgotten lab visit is closed at check-in plus the hours, not when the page is next opened', async () => {
		await setEnabled('lab-checkin', true, 1, s);
		const db = pluginDb(s);
		const lab = (await db.run(`INSERT INTO p_lab_checkin_labs (name, created_at) VALUES ('Edit lab', ?)`, new Date().toISOString())).lastInsertRowid;
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		const friday = new Date('2026-12-04T17:00:00Z');
		expect((await checkIn(ctx(3, { settings: { autoOutHours: 12 }, now: friday }), lab, ada, true)).ok).toBe(true);
		expect((await checkIn(ctx(3, { settings: { autoOutHours: 12 }, now: new Date('2026-12-07T09:00:00Z') }), lab, ben, true)).ok).toBe(true);
		const v = await db.get<{ out_at: string }>(`SELECT out_at FROM p_lab_checkin_visits WHERE borrower_id = ?`, ada);
		expect(v!.out_at).toBe('2026-12-05T05:00:00.000Z');
	});
	it('a number setting outside its range is refused', async () => {
		const r = await saveSettings('quick-checkout', form({ maxItems: 5, maxDays: 1e9, returnHour: 17 }), 1, s);
		expect(r).toMatchObject({ ok: false });
		expect((await saveSettings('quick-checkout', form({ maxItems: 5, maxDays: 30, returnHour: 17 }), 1, s)).ok).toBe(true);
	});
});

describe('kiosks, rooms and productions', () => {
	it('an installed plugin gets its new migrations after an update; one that fails is switched off with why', async () => {
		const base = PLUGINS.find((p) => p.id === 'rooms')!;
		const v1 = { ...base, migrations: base.migrations.slice(0, 1) };
		setPluginSource(() => [v1]);
		await setEnabled('rooms', true, 1, s);
		const v2 = { ...base, migrations: [...base.migrations.slice(0, 1), { name: '900_note', sql: 'ALTER TABLE p_rooms_rooms ADD COLUMN extra TEXT' }] };
		setPluginSource(() => [v2]);
		expect(await catchUpMigrations(s)).toEqual([]);
		await pluginDb(s).run(`UPDATE p_rooms_rooms SET extra = 'x'`); // the column is there
		const v3 = { ...base, migrations: [...v2.migrations, { name: '901_bad', sql: 'ALTER TABLE nowhere ADD COLUMN y TEXT' }] };
		setPluginSource(() => [v3]);
		expect(await catchUpMigrations(s)).toEqual(['rooms']);
		const card = (await pluginList(s)).find((p) => p.id === 'rooms')!;
		expect(card.enabled).toBe(false);
		expect(card.problem).toMatch(/couldn’t be applied/);
		setPluginSource(() => PLUGINS);
	});
	it('what waits for an administrator is counted, never their own, never for a student worker', async () => {
		await setEnabled('rooms', true, 1, s);
		const room = (await pluginDb(s).run(`INSERT INTO p_rooms_rooms (name, created_at) VALUES ('Studio A', ?)`, new Date().toISOString())).lastInsertRowid;
		expect((await requestRoom(ctx(3), { roomId: room, borrowerId: null, who: 'Club', purpose: '', start: at(24), end: at(25) })).ok).toBe(true);
		expect(await waitingFor({ id: 1, role: 'admin' }, s)).toEqual([{ count: 1, label: 'room request to decide', href: '/admin/p/rooms', plugin: 'rooms' }]);
		expect(await waitingFor({ id: 3, role: 'staff' }, s)).toEqual([]);
	});
});

describe('time shifts, rooms and handoffs', () => {
	it('an administrator adds a missed shift with the same checks, and a very long one needs the tick', async () => {
		await setEnabled('time-tracking', true, 1, s);
		const add = timeTracking.pages!.hours.actions!.add;
		const fix = timeTracking.pages!.edit.actions!.save;
		const day = (h: number) => new Date(Date.now() - 3 * 86_400_000 + h * 3_600_000);
		const wall = (d: Date) => d.toISOString().slice(0, 16);
		const post = (v: Record<string, string | number>) => add({ ...ctx(1), form: form(v) });
		expect(await post({ who: 3, in_at: wall(day(9)), out_at: wall(day(12)), reason: 'forgot' })).toMatchObject({ redirect: '/p/time-tracking/hours' });
		expect(await post({ who: 3, in_at: wall(day(11)), out_at: wall(day(13)), reason: 'forgot' })).toMatchObject({ ok: false, errors: { in_at: expect.any(String) } });
		expect(await post({ who: 3, in_at: wall(day(13)), out_at: wall(day(13 + 40)), reason: 'forgot' })).toMatchObject({ ok: false, errors: { long: expect.any(String) } });
		expect(await post({ who: 3, in_at: wall(day(13)), out_at: wall(day(13 + 40)), reason: 'forgot', long: 'yes' })).toMatchObject({ redirect: '/p/time-tracking/hours' });
		expect(await post({ who: 3, in_at: wall(new Date(Date.now() + 3_600_000)), out_at: wall(new Date(Date.now() + 7_200_000)), reason: 'x' })).toMatchObject({ ok: false });
		expect(await post({ who: 99, in_at: wall(day(1)), out_at: wall(day(2)), reason: 'x' })).toMatchObject({ ok: false, errors: { who: expect.any(String) } });
		const first = await pluginDb(s).get<{ id: number }>(`SELECT id FROM p_time_tracking_shifts WHERE staff_id = 3 ORDER BY in_at LIMIT 1`);
		expect(await fix({ ...ctx(1), form: form({ id: first!.id, in_at: wall(day(-10)), out_at: wall(day(12)), reason: 'x' }) })).toMatchObject({ ok: false, errors: { long: expect.any(String) } });
		const rows = await pluginDb(s).all<{ in_at: string; out_at: string }>(`SELECT in_at, out_at FROM p_time_tracking_shifts WHERE staff_id = 3 ORDER BY in_at`);
		expect(rows).toHaveLength(2);
		expect(rows[1].in_at >= rows[0].out_at).toBe(true);
	});
	it('a handoff can’t be planned more than a day in the past', async () => {
		await setEnabled('handoff', true, 1, s);
		const m = await modelId('Camcorder', 'Cameras', s);
		await addItems(m, 1, [], null, s);
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		const bk = await createBooking({ borrowerId: ada, pickupAt: at(2), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!bk.ok) throw new Error();
		expect(await requestHandoff(ctx(1), { bookingId: bk.id, to: ben, planned: new Date('2025-01-01T10:00:00Z'), note: '' })).toMatchObject({ ok: false, message: 'That time has already passed.' });
		expect((await requestHandoff(ctx(1), { bookingId: bk.id, to: ben, planned: at(3), note: '' })).ok).toBe(true);
	});
	it('a shift under a minute is kept but not counted', () => {
		const from = new Date('2026-12-01T00:00:00.000Z'), to = new Date('2026-12-02T00:00:00.000Z');
		const quick = { staff_id: 1, in_at: '2026-12-01T10:00:00.000Z', out_at: '2026-12-01T10:00:30.000Z' };
		const real = { staff_id: 1, in_at: '2026-12-01T11:00:00.000Z', out_at: '2026-12-01T12:00:00.000Z' };
		expect(tooShort(quick)).toBe(true);
		expect(tooShort(real)).toBe(false);
		expect(hoursOf([quick, real], from, to).get(1)).toBe(1);
	});
});

describe('handoffs, hours and settings', () => {
	it('an administrator removes a wrong shift with a reason; not their own while another administrator exists', async () => {
		await setEnabled('time-tracking', true, 1, s);
		const ins = async (who: number) => (await pluginDb(s).run(`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (?, ?, ?)`, who, at(-5).toISOString(), at(-4).toISOString())).lastInsertRowid;
		const a = await ins(3), mine = await ins(1);
		expect(await removeShift(ctx(1), a, '')).toMatchObject({ ok: false, errors: { reason: expect.any(String) } });
		expect(await removeShift(ctx(1), a, 'wrong person')).toMatchObject({ redirect: '/p/time-tracking/hours' });
		expect(await removeShift(ctx(1), mine, 'x')).toMatchObject({ ok: false });
		expect(await removeShift(ctx(2), mine, 'x')).toMatchObject({ redirect: '/p/time-tracking/hours' });
		// Removed shifts are kept and marked, never deleted.
		expect(await pluginDb(s).all(`SELECT id FROM p_time_tracking_shifts WHERE removed_at IS NULL`)).toHaveLength(0);
		expect(timeTracking.pages!.edit.adminActions).toContain('remove');
	});
	it('a room is renamed in place, and a name another room has is refused; labs and rules too', async () => {
		await setEnabled('rooms', true, 1, s);
		const mk = async (n: string) => (await pluginDb(s).run(`INSERT INTO p_rooms_rooms (name, created_at) VALUES (?, ?)`, n, new Date().toISOString())).lastInsertRowid;
		const a = await mk('Studoi A'), b = await mk('Studio B');
		expect(await renameRoom(ctx(1), a, 'studio b')).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
		expect(await renameRoom(ctx(1), a, '  ')).toMatchObject({ ok: false });
		expect((await renameRoom(ctx(1), a, 'Studio A')).ok).toBe(true);
		expect((await renameRoom(ctx(1), b, 'Studio B', 'Seats 12')).ok).toBe(true);
		expect(await pluginDb(s).all(`SELECT name, notes FROM p_rooms_rooms ORDER BY id`)).toEqual([{ name: 'Studio A', notes: '' }, { name: 'Studio B', notes: 'Seats 12' }]);
		await setEnabled('lab-checkin', true, 1, s);
		const lab = (await pluginDb(s).run(`INSERT INTO p_lab_checkin_labs (name, intro, created_at) VALUES ('Edti lab', '', ?)`, new Date().toISOString())).lastInsertRowid;
		const rule = (await pluginDb(s).run(`INSERT INTO p_lab_checkin_rules (lab_id, icon, title, text, sort) VALUES (?, 'info', 'No fod', '', 1)`, lab)).lastInsertRowid;
		expect((await editLab(ctx(1), lab, 'Edit lab', 'Room 2')).ok).toBe(true);
		expect(await editRule(ctx(1), rule, '', 'x')).toMatchObject({ ok: false });
		expect((await editRule(ctx(1), rule, 'No food', 'Drinks with lids only.')).ok).toBe(true);
		expect(await pluginDb(s).get(`SELECT title, text FROM p_lab_checkin_rules WHERE id = ?`, rule)).toEqual({ title: 'No food', text: 'Drinks with lids only.' });
	});
	it('a handoff records when it was handed over, and the list shows that time', async () => {
		await setEnabled('handoff', true, 1, s);
		const m = await modelId('Camcorder', 'Cameras', s);
		await addItems(m, 1, [], null, s);
		const ada = await borrower('Ada Park'), ben = await borrower('Ben Ode');
		const bk = await createBooking({ borrowerId: ada, pickupAt: at(2), returnAt: at(48), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!bk.ok) throw new Error();
		const r = await requestHandoff(ctx(1), { bookingId: bk.id, to: ben, planned: at(10), note: '' });
		if (!r.ok) throw new Error(r.message);
		expect((await handOver(ctx(2), r.id)).ok).toBe(true);
		const row = await pluginDb(s).get<{ done_at: string | null; planned_at: string }>(`SELECT done_at, planned_at FROM p_handoff_requests WHERE id = ?`, r.id);
		expect(row!.done_at).toBeTruthy();
		expect(row!.done_at).not.toBe(row!.planned_at);
		const page = await handoff.pages![''].load!({ ...ctx(1), url: new URL('http://x/p/handoff') } as PageContext);
		const fold = (page as { blocks: Array<{ type: string; title?: string; blocks?: Array<{ columns: string[] }> }> }).blocks.find((b) => b.title === 'Handed over lately')!;
		expect(fold.blocks![0].columns).toContain('Handed over');
	});
});

describe('removed shifts, productions and settings', () => {
	it('a removed shift is kept with who and why, and counted nowhere (hours, page, CSV)', async () => {
		await setEnabled('time-tracking', true, 1, s);
		const id = (await pluginDb(s).run(`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (3, ?, ?)`, at(-5).toISOString(), at(-4).toISOString())).lastInsertRowid;
		const keep = (await pluginDb(s).run(`INSERT INTO p_time_tracking_shifts (staff_id, in_at, out_at) VALUES (3, ?, ?)`, at(-3).toISOString(), at(-1).toISOString())).lastInsertRowid;
		expect(await removeShift(ctx(1), id, 'Added for the wrong person')).toMatchObject({ redirect: '/p/time-tracking/hours' });
		expect(await removeShift(ctx(1), id, 'again')).toMatchObject({ ok: false });
		const row = await pluginDb(s).get<{ removed_at: string | null; removed_by: number; removed_reason: string }>(`SELECT removed_at, removed_by, removed_reason FROM p_time_tracking_shifts WHERE id = ?`, id);
		expect(row).toMatchObject({ removed_by: 1, removed_reason: 'Added for the wrong person' });
		expect(row!.removed_at).toBeTruthy();
		const gone = await removedIn(ctx(1), at(-48), at(1));
		expect(gone.map((g) => g.id)).toEqual([id]);
		const hours = await timeTracking.pages!.hours.load!(ctx(1)) as { blocks: Array<{ caption?: string; title?: string; rows?: Array<{ cells: unknown[] }> }> };
		const table = hours.blocks.find((b) => b.caption?.startsWith('Hours,'))!;
		expect(table.rows![0].cells[1]).toBe(1); // one shift, the kept one
		expect(hours.blocks.some((b) => b.title === 'Removed shifts')).toBe(true);
		const csv = await timeTracking.files!.hours.make(ctx(1)) as { body: string };
		expect(csv.body.trim().split('\r\n')).toHaveLength(2);
		expect(keep).toBeTruthy();
	});
	it('a room request whose time is over is not counted as waiting', async () => {
		await setEnabled('rooms', true, 1, s);
		const room = (await pluginDb(s).run(`INSERT INTO p_rooms_rooms (name, created_at) VALUES ('Studio A', ?)`, new Date().toISOString())).lastInsertRowid;
		await pluginDb(s).run(`INSERT INTO p_rooms_requests (room_id, who, start_at, end_at, status, created_by, created_at) VALUES (?, 'Old', ?, ?, 'pending', 3, ?)`, room, at(-100).toISOString(), at(-99).toISOString(), new Date().toISOString());
		expect(await waitingFor({ id: 1, role: 'admin' }, s)).toEqual([]);
		expect((await requestRoom(ctx(3), { roomId: room, borrowerId: null, who: 'Club', purpose: '', start: at(24), end: at(25) })).ok).toBe(true);
		expect((await waitingFor({ id: 1, role: 'admin' }, s))[0].count).toBe(1);
		// The year 9999 is refused, and a date in another year says its year.
		const far = new Date('9999-01-01T10:00:00Z');
		expect(await requestRoom(ctx(3), { roomId: room, borrowerId: null, who: 'Club', purpose: '', start: far, end: new Date(far.getTime() + 3_600_000) })).toMatchObject({ ok: false, field: 'start' });
		expect(when('2031-01-03T10:00:00Z', 'UTC')).toContain('2031');
		expect(when(new Date(), 'UTC')).not.toContain(String(new Date().getUTCFullYear()));
	});
	it('an approval taken back no longer opens a checkout; the sender withdraws a waiting one', async () => {
		await setEnabled('productions', true, 1, s);
		await saveSettings('productions', form({ require: 'yes', prefix: 'P' }), 1, s);
		const m = await modelId('Camcorder', 'Cameras', s);
		const [item] = await addItems(m, 1, [], null, s);
		const ada = await borrower('Ada Park');
		const b = await createBooking({ borrowerId: ada, pickupAt: at(-1), returnAt: at(24), lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s);
		if (!b.ok) throw new Error();
		const page = productions.pages!;
		const mk = async (title: string) => Number(String((await page[''].actions!.create({ ...ctx(3, { settings: { prefix: 'P' } }), form: form({ title, borrower: ada, starts_on: '', ends_on: '', about: '' }) })).redirect).match(/id=(\d+)/)![1]);
		const pid = await mk('Night Bus');
		expect((await approveProduction(ctx(1, { settings: { prefix: 'P' } }), pid)).ok).toBe(true);
		await page.link.actions!.link({ ...ctx(1), form: form({ booking: b.id, production: pid }) });
		expect(await takeBackApproval(ctx(3), pid, 'slip')).toMatchObject({ ok: false });
		expect(await takeBackApproval(ctx(1), pid, '')).toMatchObject({ ok: false });
		expect((await takeBackApproval(ctx(1), pid, 'Approved by mistake')).ok).toBe(true);
		const r = await scanOut(b.id, await codeOf(item), null, new Date(), s);
		expect(r.ok).toBe(false);
		expect(r.message).toMatch(/isn’t approved/);
		// The notice is a warning only while the setting holds the gear.
		const note = async (require: boolean) => (await productions.hooks!.bookingNotices!(ctx(1, { settings: { prefix: 'P', require } }), { bookingId: b.id, borrowerId: ada, status: 'reserved' }))[0];
		expect(await note(true)).toMatchObject({ tone: 'warn', title: 'Its production isn’t approved' });
		expect(await note(false)).toMatchObject({ tone: 'info', text: expect.stringMatching(/Gear can still go out/) });
		const waiting = await mk('Day Shoot');
		expect((await withdrawProduction(ctx(2), waiting)).ok).toBe(true); // an administrator may
		const other = await mk('Third');
		expect((await withdrawProduction({ ...ctx(3), staffId: 99, staffRole: 'staff' }, other)).ok).toBe(false);
		expect((await withdrawProduction(ctx(3), other)).ok).toBe(true);
		expect(await pluginDb(s).all(`SELECT status FROM p_productions_items WHERE id IN (?, ?) ORDER BY id`, waiting, other)).toEqual([{ status: 'withdrawn' }, { status: 'withdrawn' }]);

		// A withdrawn production can be sent again, by its sender or an administrator only,
		// and the sender stays the sender; an approval taken back keeps its number when it is approved again.
		const resend = (c: ReturnType<typeof ctx>, id: number, title: string) => page.view.actions!.resend({ ...c, form: form({ id, title, borrower: ada, starts_on: '', ends_on: '', about: '' }) });
		expect(await resend({ ...ctx(3), staffId: 99, staffRole: 'staff' }, other, 'Hijack')).toMatchObject({ ok: false });
		expect(await resend(ctx(3), other, 'Third, again')).toMatchObject({ ok: true });
		expect(await pluginDb(s).get(`SELECT status, created_by, title FROM p_productions_items WHERE id = ?`, other)).toEqual({ status: 'submitted', created_by: 3, title: 'Third, again' });
		const before = (await pluginDb(s).get<{ number: string }>(`SELECT number FROM p_productions_items WHERE id = ?`, pid))!.number;
		expect(await resend(ctx(3), pid, 'Night Bus')).toMatchObject({ ok: true });
		expect((await approveProduction(ctx(1, { settings: { prefix: 'P' } }), pid)).number).toBe(before);
	});
	it('closing a lab checks out whoever is in it', async () => {
		await setEnabled('lab-checkin', true, 1, s);
		const lab = (await pluginDb(s).run(`INSERT INTO p_lab_checkin_labs (name, created_at) VALUES ('Edit lab', ?)`, new Date().toISOString())).lastInsertRowid;
		const ada = await borrower('Ada Park');
		expect((await checkIn(ctx(3), lab, ada, true)).ok).toBe(true);
		const r = await toggleLab(ctx(1), lab);
		expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/1 person was checked out/) });
		expect(await pluginDb(s).all(`SELECT 1 AS x FROM p_lab_checkin_visits WHERE out_at IS NULL`)).toEqual([]);
	});
});
