// What is kept, and for how long: nothing goes until it is asked for, never in the first week, never while something is
// open; what stays is said with why; and somebody's details go everywhere at once or not at all.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { createBooking, scanIn, scanOut } from '../../src/lib/server/custody';
import { dueNow, forgetPerson, keepRules, keptWords, lastRun, monthsBefore, oldPeople, oldRecords, removeOld, saveKeepRules, shorter, whyKept, wouldGo } from '../../src/lib/server/old-records';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { mergeCandidates, personForMerge } from '../../src/lib/server/merge-people';
import type { Plugin } from '../../src/lib/plugin-api';
import { PLUGINS } from '../../src/plugins/registry';
import { setSetting } from '../../src/lib/server/settings';
import { actions as keepPage, load as keepLoad } from '../../src/routes/admin/settings/keep/+page.server';
import { actions as personPage, load as personLoad } from '../../src/routes/admin/borrowers/[id]/+page.server';
import { load as peopleLoad } from '../../src/routes/admin/borrowers/+page.server';
import { allTables, freshWhere } from '../fresh-db';

let s: Store;
const NOW = new Date('2026-12-10T17:00:00Z'), DAY = 86400_000, ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString(), later = (days: number) => new Date(NOW.getTime() + days * DAY);
const NONE = { emails: 0, activity: 0, people: 0 };
const staff = { id: 1, name: 'A', role: 'admin', all: true, perms: [] };
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: NOW });
	s = await openStore(await freshWhere('cc-old'));
	useStore(s);
	setPluginSource(() => PLUGINS);
	await setSetting('timezone', 'UTC', s);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${ago(2000)})`, s);
});
const person = async (name: string, days: number, email = `${name.toLowerCase()}@example.org`) => Number((await run(sql`INSERT INTO borrowers (name, email, phone, notes, group_name, created_at) VALUES (${name}, ${email}, '555-0100', 'owes a lens', 'Video 1', ${ago(days)})`, s)).lastInsertRowid);
const email = (to: string, days: number, booking: number | null = null, status = 'sent') => run(sql`INSERT INTO email_log (at, via, to_email, subject, kind, status, booking_id) VALUES (${ago(days)}, 'smtp', ${to}, 'Hello', 'test', ${status}, ${booking})`, s);
/** Somebody who had a camera out that many days ago and brought it back. */
async function past(name: string, days: number): Promise<{ who: number; booking: number; code: string }> {
	const who = await person(name, days), [item] = await addItems(await modelId('Camera', 'Camera', s), 1, [], null, s), code = (await get<{ code: string }>(sql`SELECT code FROM items WHERE id = ${item}`, s))!.code;
	const b = await createBooking({ borrowerId: who, pickupAt: NOW, returnAt: later(1), lines: [{ target: { modelId: (await get<{ m: number }>(sql`SELECT model_id AS m FROM items WHERE id = ${item}`, s))!.m }, qty: 1 }], staffId: 1 }, s);
	if (!b.ok) throw new Error('no booking');
	await scanOut(b.id, code, 1, NOW, s);
	await scanIn(code, 1, { now: NOW }, s);
	await run(sql`UPDATE bookings SET pickup_at = ${ago(days + 1)}, return_at = ${ago(days)}, created_at = ${ago(days + 1)}, note = 'call Mum' WHERE id = ${b.id}`, s);
	await run(sql`UPDATE assignments SET out_at = ${ago(days)}, in_at = ${ago(days)} WHERE booking_id = ${b.id}`, s);
	return { who, booking: b.id, code };
}
const row = (id: number) => get<Record<string, unknown>>(sql`SELECT * FROM borrowers WHERE id = ${id}`, s);

describe('how long things are kept', () => {
	it('everything stays until it is asked for, and a new or shorter time waits a week', async () => {
		expect(await keepRules(s)).toEqual({ ...NONE, from: null });
		await email('x@example.org', 4000);
		await oldRecords(later(30), s);
		expect(await lastRun(s)).toBeNull();
		expect(await saveKeepRules({ emails: 45, activity: 0, people: 0 }, 1, NOW, s)).toMatch(/list/);
		expect(await saveKeepRules({ ...NONE, emails: 90 }, 1, NOW, s)).toBeNull();
		expect((await keepRules(s)).from).toBe(later(7).toISOString());
		// A longer time starts nothing new, so it doesn't wait again; a shorter one does.
		await saveKeepRules({ ...NONE, emails: 180 }, 1, later(3), s);
		expect((await keepRules(s)).from).toBe(later(7).toISOString());
		await saveKeepRules({ ...NONE, emails: 30 }, 1, later(3), s);
		expect((await keepRules(s)).from).toBe(later(10).toISOString());
		await saveKeepRules(NONE, 1, later(4), s);
		expect((await keepRules(s)).from).toBeNull();
		expect((await all<{ data: string }>(sql`SELECT data FROM audit_log WHERE action = 'keep_rules' ORDER BY id`, s)).map((r) => JSON.parse(r.data).emails_days)).toEqual([90, 180, 30, 0]);
		expect([shorter({ ...NONE, people: 24 }, NONE), shorter({ ...NONE, people: 24 }, { ...NONE, people: 36 }), shorter({ ...NONE, people: 36 }, { ...NONE, people: 24 }), shorter(NONE, { ...NONE, people: 24 })]).toEqual([true, true, false, false]);
	});
	it('months are the calendar’s, and the run is once a night after three', () => {
		expect(monthsBefore(new Date('2026-03-31T10:00:00Z'), 13).toISOString()).toBe('2025-02-28T10:00:00.000Z');
		expect(monthsBefore(new Date('2028-02-29T10:00:00Z'), 12).toISOString()).toBe('2027-02-28T10:00:00.000Z');
		const at = (t: string) => new Date(t);
		expect(dueNow(null, null, NOW, 'UTC')).toBe(false);
		expect(dueNow('2026-12-11T00:00:00.000Z', null, NOW, 'UTC')).toBe(false);
		expect(dueNow('2026-12-01T00:00:00.000Z', null, at('2026-12-10T02:59:00Z'), 'UTC')).toBe(false);
		expect(dueNow('2026-12-01T00:00:00.000Z', null, at('2026-12-10T03:00:00Z'), 'UTC')).toBe(true);
		expect(dueNow('2026-12-01T00:00:00.000Z', '2026-12-10T03:00:30.000Z', at('2026-12-10T23:00:00Z'), 'UTC')).toBe(false);
		expect(dueNow('2026-12-01T00:00:00.000Z', '2026-12-09T03:00:30.000Z', at('2026-12-10T10:59:00Z'), 'America/Los_Angeles')).toBe(false);
		expect(dueNow('2026-12-01T00:00:00.000Z', '2026-12-09T12:00:30.000Z', at('2026-12-10T11:00:00Z'), 'America/Los_Angeles')).toBe(true);
	});
	it('a night takes what is older, never what waits to be sent nor the newest line of Activity, and writes down what went', async () => {
		await email('a@example.org', 100); await email('b@example.org', 100, null, 'waiting'); await email('c@example.org', 80);
		await run(sql`DELETE FROM audit_log`, s);
		await run(sql`INSERT INTO audit_log (at, action, entity, data) VALUES (${ago(800)}, 'old_one', 'x', '{}'), (${ago(790)}, 'old_two', 'x', '{}')`, s);
		await run(sql`INSERT INTO settings (key, value) VALUES ('keep_rules', ${JSON.stringify({ emails: 90, activity: 24, people: 0, from: ago(1) })})`, s);
		expect(await removeOld(NOW, s)).toBe(true);
		expect((await all<{ e: string }>(sql`SELECT to_email AS e FROM email_log ORDER BY e`, s)).map((r) => r.e)).toEqual(['b@example.org', 'c@example.org']);
		expect((await all<{ a: string }>(sql`SELECT action AS a FROM audit_log ORDER BY id`, s)).map((r) => r.a)).toEqual(['old_two', 'old_records_removed']);
		expect(await lastRun(s)).toEqual({ at: NOW.toISOString(), emails: 1, activity: 1, people: 0 });
		expect(await removeOld(NOW, s)).toBeNull();
	});
	it('people go by their last time here; what is open, and what a plugin still needs, keeps them, and one that fails stays whole', async () => {
		await setEnabled('holds', true, 1, s);
		const gone = await past('Gone', 900), here = await past('Here', 100), held = await past('Held', 900), never = await person('Never', 900), open = await past('Open', 900);
		await run(sql`UPDATE bookings SET status = 'reserved' WHERE id = ${open.booking}`, s);
		await pluginDb(s).run(`INSERT INTO p_holds_holds (borrower_id, note, created_at) VALUES (?, 'x', ?)`, held.who, ago(3));
		const old = await oldPeople(monthsBefore(NOW, 24), 0, 100, s);
		expect(old.map((p) => [p.id, !!p.why])).toEqual([[gone.who, false], [held.who, true], [never, false]]);
		const w = await wouldGo({ ...NONE, people: 24 }, NOW, s);
		expect([w.people.map((p) => p.name), w.kept.map((p) => p.name)]).toEqual([['Gone', 'Never'], ['Held']]);
		await run(sql`INSERT INTO settings (key, value) VALUES ('keep_rules', ${JSON.stringify({ ...NONE, people: 24, from: ago(1) })})`, s);
		expect(await removeOld(NOW, s)).toBe(true);
		expect((await all<{ name: string }>(sql`SELECT name FROM borrowers ORDER BY id`, s)).map((r) => r.name)).toEqual([`Removed person ${gone.who}`, 'Here', 'Held', `Removed person ${never}`, 'Open']);
		expect((await lastRun(s))!.people).toBe(2);
		expect(here.who).toBeGreaterThan(0);
	});
	it('a plugin that fails keeps everyone it was asked about, and holds up nobody else’s removal', async () => {
		const bad = ({ id: 'bad', name: 'Bad', description: 'x', version: 1, migrations: [], hooks: { keepsPerson: () => { throw new Error('no'); } } } as unknown as Plugin);
		setPluginSource(() => [bad]);
		await setEnabled('bad', true, 1, s);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const p = await person('Gone', 900);
		expect((await oldPeople(monthsBefore(NOW, 24), 0, 10, s))[0].why).toBeTruthy();
		expect((await forgetPerson(p, 1, undefined, s)).ok).toBe(false);
		expect((await row(p))!.name).toBe('Gone');
	});
	it('when a plugin can’t clear its part, nothing of that person goes, the next one does, and the night counts as failed', async () => {
		let stuck = 0;
		const sticky = ({ id: 'sticky', name: 'Sticky', description: 'x', version: 1, migrations: [], hooks: { forgetPerson: (_c: unknown, e: { borrowerId: number }) => { if (e.borrowerId === stuck) throw new Error('locked'); } } } as unknown as Plugin);
		setPluginSource(() => [sticky]);
		await setEnabled('sticky', true, 1, s);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		stuck = await person('Stuck', 900);
		const next = await person('Next', 900);
		await run(sql`INSERT INTO settings (key, value) VALUES ('keep_rules', ${JSON.stringify({ ...NONE, people: 24, from: ago(1) })})`, s);
		await expect(removeOld(NOW, s)).rejects.toThrow(/1 person/);
		expect([(await row(stuck))!.name, (await row(stuck))!.phone, (await row(next))!.name]).toEqual(['Stuck', '555-0100', `Removed person ${next}`]);
	});
});

describe('one person’s details', () => {
	it('go from everywhere at once, and what they had stays without the name', async () => {
		const p = await past('Ada', 10), other = await person('Twin', 10, 'shared@example.org');
		await run(sql`UPDATE borrowers SET student_key = 'k', student_hint = '42' WHERE id = ${p.who}`, s);
		await run(sql`INSERT INTO record_fields (plugin, field, entity, entity_id, made, value) VALUES ('custom', 'x', 'borrower', ${p.who}, 'x', 'secret')`, s);
		await email('ada@example.org', 5); await email('shared@example.org', 5); await email('someone@example.org', 5, p.booking); await email('ada@example.org', 0, null, 'waiting');
		const scans = await all(sql`SELECT * FROM assignments WHERE booking_id = ${p.booking}`, s);
		expect(await forgetPerson(p.who, 1, undefined, s)).toEqual({ ok: true });
		expect(await row(p.who)).toMatchObject({ name: `Removed person ${p.who}`, email: '', phone: '', notes: '', student_key: null, student_hint: '', forgotten_at: NOW.toISOString() });
		expect((await all<{ e: string }>(sql`SELECT to_email AS e FROM email_log`, s)).map((r) => r.e)).toEqual(['shared@example.org']);
		expect(await all(sql`SELECT * FROM record_fields WHERE entity = 'borrower'`, s)).toEqual([]);
		expect(await get(sql`SELECT borrower_id, note, status FROM bookings WHERE id = ${p.booking}`, s)).toEqual({ borrower_id: p.who, note: '', status: 'returned' });
		expect(await all(sql`SELECT * FROM assignments WHERE booking_id = ${p.booking}`, s)).toEqual(scans);
		// Nowhere in the database is Ada still named: Activity and the emails too.
		const tables = await allTables(s);
		for (const t of tables) for (const r of await all(sql`SELECT * FROM ${sql.ref(t)}`, s)) expect(JSON.stringify(r), t).not.toMatch(/\bAda\b|ada@example|call Mum|owes a lens.*Removed|Removed.*owes a lens/);
		expect(await forgetPerson(p.who, 1, undefined, s)).toEqual({ ok: false, why: ['they are gone already'] });
		expect((await row(other))!.name).toBe('Twin');
	});
	it('stay while something is open, with every reason in one sentence', async () => {
		const p = await past('Ada', 10);
		await run(sql`UPDATE bookings SET status = 'reserved' WHERE id = ${p.booking}`, s);
		expect(await whyKept(p.who, undefined, s)).toEqual(['1 open booking']);
		expect(await forgetPerson(p.who, 1, undefined, s)).toEqual({ ok: false, why: ['1 open booking'] });
		expect(keptWords(['An unpaid invoice', '2 open bookings'])).toBe('Their details can’t be taken off yet: an unpaid invoice; 2 open bookings. Nothing was changed.');
	});
	it('nobody can pick them, book for them, change them or merge with them after', async () => {
		const p = await past('Ada', 10), who = p.who;
		await forgetPerson(who, 1, undefined, s);
		const core = coreFor(1, s), m = Number((await get<{ id: number }>(sql`SELECT id FROM models`, s))!.id);
		expect((await core.borrowers()).map((b) => b.id)).not.toContain(who);
		await expect(createBooking({ borrowerId: who, pickupAt: later(1), returnAt: later(2), lines: [{ target: { modelId: m }, qty: 1 }], staffId: 1 }, s)).rejects.toThrow(/isn’t in the list/);
		expect(await core.updateBorrower(who, { name: 'Back' })).toMatchObject({ ok: false });
		expect(await core.removeDetails!(who)).toMatchObject({ ok: false, message: expect.stringContaining('gone already') });
		expect(await personForMerge(who, s)).toBeUndefined();
		expect(await mergeCandidates('removed', 9999, s)).toEqual([]);
		const people = (await peopleLoad({ url: new URL('http://x/admin/borrowers?q=removed'), locals: { staff }, cookies: { get: () => undefined } } as never)) as unknown as { list: { rows: unknown[] } };
		expect(people.list.rows).toEqual([]);
		// The same email comes back as somebody new, never as the old record.
		const back = await core.findOrCreateBorrower({ name: 'Ada', email: 'ada@example.org' });
		expect(back).toMatchObject({ ok: true, created: true });
	});
});

describe('the pages', () => {
	const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
	const ev = (o: Record<string, string>, params = {}, who: object = staff) => ({ params, request: { formData: async () => form(o) }, locals: { staff: who } }) as never;
	it('looking changes nothing; a new time needs the tick, turning one off doesn’t', async () => {
		const p = await person('Gone', 900);
		const look = (await keepLoad({ url: new URL('http://x/admin/settings/keep?look=1&emails=90&activity=7&people=24'), locals: { staff } } as never)) as { asked: object; would: { people: Array<{ id: number }>; sooner: boolean } };
		expect(look.asked).toEqual({ emails: 90, activity: 0, people: 24 });
		expect(look.would).toMatchObject({ sooner: true, people: [{ id: p }] });
		expect((await keepRules(s)).people).toBe(0);
		expect(await keepPage.save(ev({ people: '24' }))).toMatchObject({ status: 400, data: { message: expect.stringContaining('Tick') } });
		expect(await keepPage.save(ev({ people: '24', sure: 'yes' }))).toEqual({ saved: true });
		expect(await keepPage.save(ev({ people: '36' }))).toEqual({ saved: true });
		expect(await keepPage.save(ev({}))).toEqual({ saved: true });
		expect(await keepRules(s)).toEqual({ ...NONE, from: null });
		await expect(keepPage.save(ev({}, {}, { ...staff, all: false, role: 'staff', perms: ['settings.see'] }))).rejects.toMatchObject({ status: 403 });
		await expect(keepLoad({ url: new URL('http://x/'), locals: { staff: { ...staff, all: false, role: 'staff', perms: ['settings.see'] } } } as never)).rejects.toMatchObject({ status: 403 });
	});
	it('the person’s page says what is in the way, asks for the tick, and has nothing to change after', async () => {
		const p = await past('Ada', 10), params = { id: String(p.who) };
		const see = async (who: object = staff) => (await personLoad({ params, url: new URL(`http://x/admin/borrowers/${p.who}`), locals: { staff: who } } as never)) as { stays: string[] | null };
		expect((await see()).stays).toEqual([]);
		expect((await see({ ...staff, all: false, role: 'staff', perms: ['borrowers'] })).stays).toBeNull();
		await run(sql`UPDATE bookings SET status = 'out' WHERE id = ${p.booking}`, s);
		expect((await see()).stays).toEqual(['1 open booking']);
		expect(await personPage.forget(ev({ sure: 'yes' }, params))).toMatchObject({ status: 409, data: { forgetError: expect.stringContaining('1 open booking') } });
		await run(sql`UPDATE bookings SET status = 'returned' WHERE id = ${p.booking}`, s);
		expect(await personPage.forget(ev({}, params))).toMatchObject({ status: 400 });
		await expect(personPage.forget(ev({ sure: 'yes' }, params, { ...staff, all: false, role: 'staff', perms: ['borrowers'] }))).rejects.toMatchObject({ status: 403 });
		expect(await personPage.forget(ev({ sure: 'yes' }, params))).toEqual({ forgotten: true });
		for (const [name, f] of [['save', { name: 'Back' }], ['studentId', { student_id: 'A1234' }], ['delete', { sure: 'yes' }]] as const) expect(await personPage[name](ev(f, params)), name).toMatchObject({ status: 409 });
		expect((await see()).stays).toBeNull();
	});
});
