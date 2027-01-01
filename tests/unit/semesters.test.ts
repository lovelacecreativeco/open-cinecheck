// Semesters: a term's dates bound the checkouts that start in it. Each rule is refused in words under the box it is
// about; between terms nothing is limited; a return change is held to the term; one reminder per person; and each
// partner (Opening hours, Class rosters, Holds and strikes) adds its part when on and is not needed when off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { get, openStore, run, type Store } from '../../src/lib/server/db';
import { addItems, modelId } from '../../src/lib/server/catalog';
import { changeReturn, createBooking, Refusal } from '../../src/lib/server/custody';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { PLUGINS } from '../../src/plugins/registry';
import { checkTerm, semesters, termProblem, type Term } from '../../src/plugins/semesters/index';
import type { HookContext, PageContext } from '../../src/lib/plugin-api';
import { freshWhere } from '../fresh-db';

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const plus = (n: number, h = 10) => { const t = new Date(); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + n, h)); };

describe('term rules (pure)', () => {
	// A date says its year when that isn't this one, so this is read in the year it is about.
	beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-01T17:00:00Z') }));
	afterEach(() => void vi.useRealTimers());
	const t: Term = { id: 1, name: 'Fall 2026', first_day: '2026-08-24', last_day: '2026-12-11', last_out: '2026-12-04', return_by: '2026-12-11', longest_days: 7, enrolled_only: 0 };
	const breaks = [{ id: 1, term_id: 1, name: 'Thanksgiving break', first_day: '2026-11-25', last_day: '2026-11-29' }];
	it('says what is wrong, with the box it is about', () => {
		expect(termProblem(t, breaks, '2026-12-07', '2026-12-08')).toEqual({ field: 'pickup', reason: 'The last day gear goes out in Fall 2026 is Fri, Dec 4.' });
		expect(termProblem(t, breaks, '2026-12-04', '2026-12-14')).toEqual({ field: 'return', reason: 'In Fall 2026 everything is due back by Fri, Dec 11. Choose that day or earlier.' });
		expect(termProblem(t, breaks, '2026-10-01', '2026-10-12')).toEqual({ field: 'return', reason: 'In Fall 2026 a checkout lasts at most 7 days: bring it back by Thu, Oct 8.' });
		expect(termProblem(t, breaks, '2026-11-20', '2026-11-26')).toMatchObject({ field: 'return', reason: expect.stringContaining('is in Thanksgiving break') });
		expect(termProblem(t, breaks, '2026-11-20', '2026-11-26', { breaksElsewhere: true })).toBeNull();
		expect(termProblem(t, breaks, '2026-10-01', '2026-10-08')).toBeNull();
	});
	it('checks a term as typed', () => {
		const v = { name: 'Fall 2026', first_day: '2026-08-24', last_day: '2026-12-11', last_out: '', return_by: '2026-12-11', longest: '' };
		expect(checkTerm(v)).toBeNull();
		expect(checkTerm({ ...v, name: '' })).toMatchObject({ field: 'name' });
		expect(checkTerm({ ...v, last_day: '2026-08-01' })).toMatchObject({ field: 'last_day' });
		expect(checkTerm({ ...v, last_out: '2027-01-01' })).toMatchObject({ field: 'last_out' });
		expect(checkTerm({ ...v, last_out: '2026-12-05', return_by: '2026-12-01' })).toMatchObject({ field: 'return_by' });
		expect(checkTerm({ ...v, longest: 'a week' })).toMatchObject({ field: 'longest' });
	});
});

describe('semesters (plugin)', () => {
	let s: Store, m: number, ada: number;
	beforeEach(async () => {
		s = await openStore(await freshWhere('sem'));
		setPluginSource(() => PLUGINS);
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'admin@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
		m = await modelId('Camcorder', 'Cameras', s);
		await addItems(m, 4, [], null, s);
		ada = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'ada@example.edu', ${new Date().toISOString()})`, s)).lastInsertRowid);
		await setEnabled('semesters', true, 1, s);
	});
	const ctx = (extra: Partial<PageContext> = {}): PageContext => ({ db: pluginDb(s), url: new URL('http://x/'), settings: {}, staffId: 1, staffRole: 'admin', terms: {}, zone: 'UTC', now: new Date(), core: coreFor(1, s), ...extra });
	const form = (v: Record<string, string | number>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, String(x)); return f; };
	const book = (p: Date, r: Date, who = ada) => createBooking({ borrowerId: who, pickupAt: p, returnAt: r, lines: [{ target: { modelId: m }, qty: 1 }], staffId: null }, s).then((b) => b, (e: unknown) => e);
	// A term from yesterday to 40 days on: last out at 30, everything back at 32, at most 7 days, a break at 10 to 12.
	const addTerm = async (more: Record<string, string> = {}) => {
		const r = await semesters.pages![''].actions!.add({ ...ctx(), form: form({ name: 'Fall 2026', first_day: dayOf(plus(-1)), last_day: dayOf(plus(40)), last_out: dayOf(plus(30)), return_by: dayOf(plus(32)), longest: '7', ...more }) });
		const id = Number(String((r as { redirect: string }).redirect).match(/id=(\d+)/)![1]);
		await semesters.pages!.term.actions!.addBreak({ ...ctx(), form: form({ id, name: 'Fall break', first_day: dayOf(plus(10)), last_day: dayOf(plus(12)) }) });
		return id;
	};

	it('refuses a checkout past the term, too long, in a break or after the last day out, each under its box; a booking between terms is not limited', async () => {
		await addTerm();
		const long = await book(plus(1), plus(9));
		expect(long).toBeInstanceOf(Refusal);
		expect((long as Refusal).field).toBe('return');
		expect((long as Refusal).message).toMatch(/^In Fall 2026 a checkout lasts at most 7 days/);
		expect(((await book(plus(8), plus(11))) as Refusal).message).toMatch(/is in Fall break/);
		expect(((await book(plus(31), plus(33))) as Refusal).field).toBe('pickup');
		// Starts in the term, comes back after its back-by day, within the longest: refused on the return.
		expect(((await book(plus(29), plus(34))) as Refusal).message).toMatch(/^In Fall 2026 everything is due back by/);
		expect(await book(plus(1), plus(5))).toMatchObject({ ok: true });
		// After the term, nothing is limited.
		expect(await book(plus(45), plus(70))).toMatchObject({ ok: true });
	});

	it('a checkout that starts the day before a term still comes back by that term’s day', async () => {
		await semesters.pages![''].actions!.add({ ...ctx(), form: form({ name: 'Spring 2027', first_day: dayOf(plus(40)), last_day: dayOf(plus(90)), return_by: dayOf(plus(85)) }) });
		const r = await book(plus(39), plus(88));
		expect(r).toBeInstanceOf(Refusal);
		expect((r as Refusal).field).toBe('return');
		expect((r as Refusal).message).toMatch(/^This runs into Spring 2027, when everything is due back by .+\. Choose that day or earlier\.$/);
		expect(await book(plus(39), plus(80))).toMatchObject({ ok: true });
	});

	it('holds a later return change to the term, and the checkout page says the back-by day', async () => {
		await addTerm();
		const b = (await book(plus(27), plus(30))) as { id: number };
		const r = await changeReturn(b.id, plus(36), null, new Date(), s);
		expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/^In Fall 2026 /) });
		expect((await get<{ return_at: string }>(sql`SELECT return_at FROM bookings WHERE id = ${b.id}`, s))!.return_at).toBe(plus(30).toISOString());
		const hc = { db: pluginDb(s), core: coreFor(1, s), settings: {}, now: new Date(), staffId: 1, zone: 'UTC' } as HookContext;
		expect(await semesters.hooks!.bookingNotices!(hc, { bookingId: b.id, borrowerId: ada, status: 'reserved' })).toEqual([expect.objectContaining({ title: expect.stringMatching(/^Fall 2026: everything back by /) })]);
	});

	it('reminds each person with gear out once, a few days before; after the term it can hold them (Holds and strikes on), and does nothing without it', async () => {
		await addTerm();
		const b = (await book(plus(1), plus(5))) as { id: number };
		await run(sql`UPDATE bookings SET status = 'out' WHERE id = ${b.id}`, s);
		const hc = (now: Date, settings: Record<string, unknown> = {}) => ({ db: pluginDb(s), core: coreFor(null, s), settings, now, staffId: null, zone: 'UTC' }) as HookContext;
		await semesters.hooks!.tick!(hc(plus(20)));
		const told = () => get<{ n: number }>(sql`SELECT count(*) AS n FROM auto_email_runs WHERE id = 'semesters.back_by'`, s).then((r) => Number(r!.n));
		expect(await told()).toBe(0);
		await semesters.hooks!.tick!(hc(plus(30)));
		await semesters.hooks!.tick!(hc(plus(31)));
		expect(await told()).toBe(1);
		// After the term, holdAfter on: without Holds and strikes nothing is held and nothing breaks.
		await semesters.hooks!.tick!(hc(plus(33), { holdAfter: true }));
		await setEnabled('holds', true, 1, s);
		await run(sql`DELETE FROM p_semesters_told WHERE kind = 'hold'`, s);
		await semesters.hooks!.tick!(hc(plus(33), { holdAfter: true }));
		await semesters.hooks!.tick!(hc(plus(34), { holdAfter: true }));
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_holds_holds WHERE borrower_id = ${ada}`, s))!.n)).toBe(1);
	});

	it('with Class rosters a term can take only its students; with it off, everyone', async () => {
		await addTerm({ enrolled: 'yes' });
		const ben = Number((await run(sql`INSERT INTO borrowers (name, created_at) VALUES ('Ben Ortiz', ${new Date().toISOString()})`, s)).lastInsertRowid);
		expect(await book(plus(1), plus(3), ben)).toMatchObject({ ok: true });
		await setEnabled('rosters', true, 1, s);
		const cls = Number((await pluginDb(s).run(`INSERT INTO p_rosters_classes (name, instructor, term, created_at) VALUES ('Video 1', '', 'fall 2026', ?)`, new Date().toISOString())).lastInsertRowid);
		await pluginDb(s).run(`INSERT INTO p_rosters_members (class_id, borrower_id, added_at) VALUES (?, ?, ?)`, cls, ada, new Date().toISOString());
		expect(((await book(plus(1), plus(3), ben)) as Refusal).message).toBe('In Fall 2026 only students in one of its classes can book. They aren’t in a Fall 2026 class (Class rosters).');
		expect(await book(plus(1), plus(3))).toMatchObject({ ok: true });
	});

	it('with Opening hours, one press closes the room on every break day, and the break is then refused by Opening hours', async () => {
		const id = await addTerm();
		expect(await semesters.pages!.term.actions!.closeBreaks({ ...ctx(), form: form({ id }) })).toMatchObject({ ok: false, message: expect.stringContaining('Opening hours isn’t on') });
		await setEnabled('hours', true, 1, s);
		expect(await semesters.pages!.term.actions!.closeBreaks({ ...ctx(), form: form({ id }) })).toMatchObject({ ok: true, message: '3 days closed in Opening hours.' });
		// Pressing again adds none.
		expect(await semesters.pages!.term.actions!.closeBreaks({ ...ctx(), form: form({ id }) })).toMatchObject({ ok: true, message: '0 days closed in Opening hours.' });
	});

	it('near the end its page lists what is left to close, with what other plugins still have open, and Today counts it once everything was due', async () => {
		const id = await addTerm(), url = new URL(`http://x/?id=${id}`);
		const out = (await book(plus(1), plus(5))) as { id: number }, missed = (await book(plus(2), plus(6))) as { id: number }, late = (await book(plus(29), plus(32))) as { id: number }, fine = (await book(plus(28), plus(31))) as { id: number };
		await run(sql`UPDATE bookings SET status = 'out' WHERE id = ${out.id}`, s);
		// Made before the term was typed in: it comes back after everything is due.
		await run(sql`UPDATE bookings SET return_at = ${plus(36).toISOString()} WHERE id = ${late.id}`, s);
		type T = { type: string; caption?: string; rows: Array<{ cells: Array<string | { text: string; href?: string; tone?: string }> }> };
		const see = async (d: number) => ((await semesters.pages!.term.load!({ ...ctx(), url, now: plus(d) })) as { blocks: T[] }).blocks.filter((b) => b.type === 'table');
		const rows = (t: T[]) => t.find((x) => x.caption === 'Closing the term')?.rows.map((r) => r.cells.map((c) => (typeof c === 'string' ? c : c.text)));
		expect(rows(await see(17))).toBeUndefined();
		expect(rows(await see(83))).toBeUndefined();
		expect(rows(await see(18))).toEqual([['Gear still out, listed below', '1 left'], ['Bookings nobody collected, listed below', '1 left'], [expect.stringMatching(/^Bookings due back after .+, listed below$/), '1 left'], ['The next term', 'Not added yet']]);
		const settle = (await see(18)).find((x) => x.caption === 'Bookings to settle')!;
		expect(settle.rows.map((r) => (r.cells[1] as { text: string }).text)).toEqual([`#${missed.id}`, `#${late.id}`]);
		expect(settle.rows.map((r) => r.cells[2])).toEqual([expect.stringMatching(/^Nobody collected it on /), expect.stringMatching(/^Due back /)]);
		expect(fine.id).toBeGreaterThan(0);
		// Partners add their own lines, only while something is open; a term after this one is named.
		for (const p of ['audits', 'incidents', 'maintenance', 'staffing', 'student-workers', 'time-tracking']) await setEnabled(p, true, 1, s);
		const db = pluginDb(s);
		await db.run(`INSERT INTO p_staffing_shifts (staff_id, place, weekday, start_min, end_min, published, created_at) VALUES (1, 'Counter', 1, 600, 720, 1, ?), (1, 'Counter', 2, 600, 720, 0, ?)`, 'x', 'x');
		await db.run(`INSERT INTO p_student_workers_people (staff_id, end_on, updated_at) VALUES (1, ?, 'x')`, dayOf(plus(40)));
		await semesters.pages![''].actions!.add({ ...ctx(), form: form({ name: 'Spring 2027', first_day: dayOf(plus(50)), last_day: dayOf(plus(90)), return_by: dayOf(plus(85)) }) });
		expect(rows(await see(20))!.slice(3)).toEqual([['Nothing was counted this term: start an audit', '1 left'], ['Shifts a week that go on after the term', '1 left'], ['Student workers whose last day is by then', '1 left'], ['The next term', 'Spring 2027']]);
		await db.run(`INSERT INTO p_audits_runs (scope, scope_name, status, created_at, closed_at) VALUES ('all', 'Everything', 'closed', ?, ?)`, plus(15).toISOString(), plus(16).toISOString());
		expect(rows(await see(20))!.map((r) => r[0])).not.toContain('Nothing was counted this term: start an audit');
		const hc = (d: number) => ({ db, core: coreFor(1, s), settings: {}, now: plus(d), staffId: 1, zone: 'UTC', staffRole: 'staff' }) as never;
		expect(await semesters.hooks!.waiting!(hc(32))).toBeNull();
		expect(await semesters.hooks!.waiting!(hc(33))).toEqual({ count: 4, label: 'to settle from Fall 2026', href: `/p/semesters/term?id=${id}` });
		await run(sql`UPDATE bookings SET status = 'returned'`, s);
		expect(await semesters.hooks!.waiting!(hc(33))).toBeNull();
		expect(rows(await see(33))!.slice(0, 3).map((r) => r[1])).toEqual(['Done', 'Done', 'Done']);
	});

	it('refuses two terms that overlap, and a break outside its term', async () => {
		const id = await addTerm();
		expect(await semesters.pages![''].actions!.add({ ...ctx(), form: form({ name: 'Winter', first_day: dayOf(plus(39)), last_day: dayOf(plus(60)), return_by: dayOf(plus(60)) }) })).toMatchObject({ ok: false, message: expect.stringMatching(/^It overlaps Fall 2026/) });
		expect(await semesters.pages!.term.actions!.addBreak({ ...ctx(), form: form({ id, name: 'Late', first_day: dayOf(plus(39)), last_day: dayOf(plus(45)) }) })).toMatchObject({ ok: false, errors: { last_day: expect.any(String) } });
	});
});
