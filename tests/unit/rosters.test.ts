// Class rosters: the header row is checked first, every row is checked with its line number before anything is saved,
// people are matched by email, and importing adds students once, puts them in their classes and sets their group.
// Importing the same file again changes nothing. A student ID decides who a row is before the email does, and is never
// kept readable anywhere (opencinecheck.com/docs/hosting/student-ids).
process.env.SECRET_KEY ??= 'unit-secret-key-0123456789';
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { all, get, openStore, run, useStore, type Store } from '../../src/lib/server/db';
import { pluginDb, setEnabled, setPluginSource } from '../../src/lib/server/plugins';
import { coreFor } from '../../src/lib/server/plugin-core';
import { answerAsks, applyRoster, planRoster, readHeader, rosters, sealSheet } from '../../src/plugins/rosters/index';
import { checkStudentKey, sealStudentId, setStudentId, studentHint, studentIdOk, studentKey } from '../../src/lib/server/student-ids';
import { freshWhere } from '../fresh-db';

const CSV = readFileSync(new URL('../fixtures/class-roster.csv', import.meta.url), 'utf8');
let s: Store;
const ctx = (settings: Record<string, unknown> = {}) => ({ db: pluginDb(s), core: coreFor(1, s), settings, now: new Date(), staffId: 1, zone: 'UTC', terms: {}, program: 'Northside' });

beforeEach(async () => {
	s = await openStore(await freshWhere('cc-rosters'));
	useStore(s);
	setPluginSource(() => [rosters]);
	await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Admin', 'a@example.org', 'x', 'admin', ${new Date().toISOString()})`, s);
	await setEnabled('rosters', true, 1, s);
});

describe('roster header', () => {
	it('finds columns by any usual name, says which needed ones are missing and which are ignored', () => {
		expect(readHeader(['Course', 'Teacher', 'Semester', 'Full name', 'Email address'])).toMatchObject({ missing: [], ignored: [], at: { class: 0, instructor: 1, term: 2, name: 3, email: 4 } });
		expect(readHeader(['Class', 'Name', 'Advisor'])).toMatchObject({ missing: ['Student email'], ignored: ['Advisor'] });
		expect(readHeader(['Class', 'Name', 'Email', 'email'])).toMatchObject({ twice: ['email'] });
	});
});

describe('roster import', () => {
	it('checks every row with its line before saving, matching people by email', async () => {
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ben Ortiz', 'ben.ortiz@example.edu', ${new Date().toISOString()})`, s);
		const plan = await planRoster(pluginDb(s), CSV);
		expect(plan.header.ignored).toEqual(['Advisor']);
		expect(plan.problems.map((p) => p.line)).toEqual([7, 8, 10]);
		expect(plan.problems[0].message).toMatch(/Line 7: “not-an-email” isn’t an email address/);
		expect(plan.problems[1].message).toMatch(/Line 8: no student name/);
		expect(plan.problems[2].message).toMatch(/Line 10: the same student is in Audio for Film on line 9 too/);
		expect(plan.classes.map((c) => [c.name, c.students, c.isNew])).toEqual([['Audio for Film', 2, true], ['Video Production 1', 3, true]]);
		// Ada (twice, any case), Cy to add; Ben on file.
		expect([plan.onFile, plan.toAdd]).toEqual([1, 2]);
		// Nothing saved by checking.
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM borrowers`, s))!.n)).toBe(1);
	});

	it('imports: students added once, put in each class, group set to the class; again changes nothing', async () => {
		await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES ('Ben Ortiz', 'ben.ortiz@example.edu', 'Old group', ${new Date().toISOString()})`, s);
		const r = await applyRoster(ctx(), await planRoster(pluginDb(s), CSV));
		expect(r).toMatchObject({ classes: 2, added: 2, failed: [] });
		const people = await all<{ name: string; group_name: string }>(sql`SELECT name, group_name FROM borrowers ORDER BY name`, s);
		expect(people.map((p) => p.name)).toEqual(['Ada Park', 'Ben Ortiz', 'Cy Lee']);
		// The last class imported wins the group; Ben's old group is replaced and a group record exists for rules.
		expect(people.find((p) => p.name === 'Ben Ortiz')!.group_name).toBe('Audio for Film');
		expect((await all<{ name: string }>(sql`SELECT name FROM borrower_groups ORDER BY name`, s)).map((g) => g.name)).toEqual(expect.arrayContaining(['Audio for Film', 'Video Production 1']));
		const members = await all<{ c: string; n: number }>(sql`SELECT c.name AS c, count(*) AS n FROM p_rosters_members m JOIN p_rosters_classes c ON c.id = m.class_id GROUP BY c.name ORDER BY c.name`, s);
		expect(members.map((m) => [m.c, Number(m.n)])).toEqual([['Audio for Film', 2], ['Video Production 1', 3]]);
		const again = await applyRoster(ctx(), await planRoster(pluginDb(s), CSV));
		expect(again).toMatchObject({ classes: 0, added: 0, grouped: 0 });
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_rosters_members`, s))!.n)).toBe(5);
	});

	it('leaves groups alone when the setting is off', async () => {
		await run(sql`INSERT INTO borrowers (name, email, group_name, created_at) VALUES ('Ben Ortiz', 'ben.ortiz@example.edu', 'Old group', ${new Date().toISOString()})`, s);
		await applyRoster(ctx({ groupFromClass: false }), await planRoster(pluginDb(s), CSV));
		expect((await get<{ g: string }>(sql`SELECT group_name AS g FROM borrowers WHERE email = 'ben.ortiz@example.edu'`, s))!.g).toBe('Old group');
		expect((await get<{ g: string }>(sql`SELECT group_name AS g FROM borrowers WHERE email = 'cy.lee@example.edu'`, s))!.g).toBe('');
	});

	it('a header without the needed columns imports nothing and says which', async () => {
		const plan = await planRoster(pluginDb(s), 'Class,Name\nVideo 1,Ada Park\n');
		expect(plan.header.missing).toEqual(['Student email']);
		expect(plan.rows).toEqual([]);
	});

	it('a class’s table keeps the email under the name, so it stays a table on a tablet', async () => {
		await applyRoster(ctx(), await planRoster(pluginDb(s), CSV));
		const c = (await get<{ id: number }>(sql`SELECT id FROM p_rosters_classes WHERE name = 'Video Production 1'`, s))!.id;
		const r = (await rosters.pages![''].load!({ ...ctx(), url: new URL(`http://x/p/rosters?class=${c}`), staffRole: 'admin', can: () => true } as never)) as { blocks: Array<{ type: string; columns?: string[]; rows?: Array<{ cells: unknown[] }> }> };
		const table = r.blocks.find((b) => b.type === 'table')!;
		expect(table.columns).toEqual(['Name', 'Student ID', 'Gear out']);
		expect(table.rows![0].cells[0]).toEqual({ text: 'Ada Park', href: expect.stringMatching(/^\/borrowers\/\d+$/), note: 'ada.park@example.edu' });
	});

	it('a student’s page says which classes they are in', async () => {
		await applyRoster(ctx(), await planRoster(pluginDb(s), CSV));
		const ada = (await get<{ id: number }>(sql`SELECT id FROM borrowers WHERE email = 'ada.park@example.edu'`, s))!.id;
		const n = await rosters.hooks!.borrowerNotices!(ctx(), { borrowerId: Number(ada) });
		expect(n).toEqual([expect.objectContaining({ title: 'In 2 classes', text: 'Audio for Film, Video Production 1' })]);
	});

});

describe('student IDs', () => {
	const opts = { needId: true, find: async (id: string) => (await coreFor(1, s).findByStudentId(id))?.id ?? null };
	const sealed = (csv: string) => sealSheet(csv, sealStudentId);
	/** Every value in every table, as text: where a readable ID would show up. */
	const everything = async () => {
		const tables = process.env.TEST_PG
			? await all<{ name: string }>(sql`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`, s)
			: await all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table'`, s);
		const out: string[] = [];
		for (const t of tables) for (const r of await all<Record<string, unknown>>(sql.raw(`SELECT * FROM "${t.name}"`), s)) out.push(JSON.stringify(r));
		return out.join('\n');
	};

	it('a roster that needs IDs refuses a row without one; a file with no ID column at all is matched by email, and says so', async () => {
		const plan = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ada Park,ada@example.edu,S-1001\nVideo 1,Ben Ortiz,ben@example.edu,\nVideo 1,Cy Lee,cy@example.edu,!!\n'), opts);
		expect(plan.rows.map((r) => r.name)).toEqual(['Ada Park']);
		expect(plan.problems.map((p) => p.message)).toEqual(['Line 3: no student ID.', 'Line 4: its student ID isn’t 3 to 40 letters and digits.']);
		expect((await planRoster(pluginDb(s), 'Class,Student name,Student email\nVideo 1,Ada Park,ada@example.edu\n', opts))).toMatchObject({ byEmail: true, toAdd: 1, problems: [], header: { missing: [] } });
		expect((await planRoster(pluginDb(s), 'Class,Student name\nVideo 1,Ada Park\n', opts)).header.missing).toEqual(['Student email']);
		// The same ID with another email on another line is a mistake in the sheet.
		const twice = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ada Park,ada@example.edu,1001\nAudio,Ada P,other@example.edu,1001\n'), opts);
		expect(twice.problems.map((p) => p.message)).toEqual(['Line 3: its student ID is on line 2 too, with another email.']);
	});

	it('the ID decides who a row is: a new email joins the same person, and an email on file with another ID is refused', async () => {
		const first = await applyRoster(ctx(), await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ada Park,ada@example.edu,S-1001\n'), opts));
		expect(first).toMatchObject({ added: 1, ids: 1, failed: [] });
		const ada = (await get<{ id: number; student_hint: string }>(sql`SELECT id, student_hint FROM borrowers WHERE email = 'ada@example.edu'`, s))!;
		// Five characters: too short to show any of it.
		expect(ada.student_hint).toBe('');
		// Next term the school gives her a new email: the ID still finds her, nobody is added.
		const plan = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nAudio for Film,Ada Park,ada.park@new.example.edu,s1001\n'), opts);
		expect([plan.byId, plan.onFile, plan.toAdd]).toEqual([1, 1, 0]);
		// The check lists the new email, and the import writes it, so reminders go to the address the school uses now.
		expect(plan.changes).toEqual([expect.objectContaining({ line: 2, name: 'Ada Park', email: { from: 'ada@example.edu', to: 'ada.park@new.example.edu' } })]);
		expect(await applyRoster(ctx(), plan)).toMatchObject({ added: 0, ids: 0, updated: 1, failed: [] });
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM borrowers`, s))!.n)).toBe(1);
		expect((await get<{ email: string }>(sql`SELECT email FROM borrowers WHERE id = ${ada.id}`, s))!.email).toBe('ada.park@new.example.edu');
		await run(sql`UPDATE borrowers SET email = 'ada@example.edu' WHERE id = ${ada.id}`, s);
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_rosters_members WHERE borrower_id = ${ada.id}`, s))!.n)).toBe(2);
		// A different ID with her email: not her, and not quietly given to her.
		// The check says so before anything is saved, and leaves the row out of the import.
		const clash = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 2,Ada Park,ada@example.edu,S-2002\n'), opts);
		expect(clash.problems.map((f) => f.message)).toEqual(['Line 2: ada@example.edu is on file with another student ID.']);
		expect([clash.rows.length, clash.onFile, clash.toAdd]).toEqual([0, 0, 0]);
		const other = await applyRoster(ctx(), clash);
		expect(other.failed).toEqual([]);
		expect((await coreFor(1, s).findByStudentId('S2002'))).toBeNull();
		expect((await coreFor(1, s).findByStudentId('s 1001'))?.id).toBe(Number(ada.id));
	});

	it('a row whose ID is one person’s and whose email is another’s is left out, naming both', async () => {
		await applyRoster(ctx(), await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ada Park,ada@example.edu,73519401\nVideo 1,Dee Kim,dee@example.edu,73519404\n'), opts));
		const plan = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 2,Dee Kim,dee@example.edu,73519401\n'), opts);
		expect(plan.problems.map((p) => p.message)).toEqual(['Line 2: that student ID is Ada Park’s, and the email is Dee Kim’s.']);
		expect([plan.rows.length, plan.onFile, plan.byId, plan.changes]).toEqual([0, 0, 0, []]);
		const r = await applyRoster(ctx(), plan);
		expect(r).toMatchObject({ joined: 0, grouped: 0, updated: 0 });
		expect((await get<{ g: string }>(sql`SELECT group_name AS g FROM borrowers WHERE email = 'ada@example.edu'`, s))!.g).toBe('Video 1');
	});

	it('a student found by ID with a new name is listed and renamed; the same name in another order is not a change', async () => {
		await applyRoster(ctx(), await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ben Ortiz,ben@example.edu,55500009\n'), opts));
		const same = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,"Ortiz, Ben",ben@example.edu,55500009\n'), opts);
		expect(same.changes).toEqual([]);
		const plan = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ben Ortiz-Vega,ben.ov@example.edu,55500009\nAudio,Ben Ortiz-Vega,ben.ov@example.edu,55500009\n'), opts);
		expect(plan.changes).toEqual([expect.objectContaining({ line: 2, email: { from: 'ben@example.edu', to: 'ben.ov@example.edu' }, newName: { from: 'Ben Ortiz', to: 'Ben Ortiz-Vega' } })]);
		expect(await applyRoster(ctx(), plan)).toMatchObject({ updated: 1, failed: [] });
		expect(await get(sql`SELECT name, email FROM borrowers WHERE email = 'ben.ov@example.edu'`, s)).toEqual({ name: 'Ben Ortiz-Vega', email: 'ben.ov@example.edu' });
	});

	it('a new email someone else uses is not taken: the import keeps the old one and says so', async () => {
		await applyRoster(ctx(), await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ben Ortiz,ben@example.edu,55500009\n'), opts));
		const plan = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ben Ortiz,ben.new@example.edu,55500009\n'), opts);
		// Between the check and Import, someone else is added with that email.
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Other', 'ben.new@example.edu', ${new Date().toISOString()})`, s);
		const r = await applyRoster(ctx(), plan);
		expect(r.failed.map((f) => f.message)).toEqual(['Line 2: Ben Ortiz’s email stays ben@example.edu, because ben.new@example.edu is someone else’s.']);
		expect((await get<{ n: number }>(sql`SELECT count(*) AS n FROM borrowers WHERE email = 'ben@example.edu'`, s))!.n).toBe(1);
	});

	it('one email with two IDs in one sheet is a problem the check lists, not a second person', async () => {
		const plan = await planRoster(pluginDb(s), sealed('Class,Student name,Student email,Student ID\nVideo 1,Ivy Tran,ivy@example.edu,55500001\nAudio,Ivy Tran,ivy@example.edu,55500002\n'), opts);
		expect(plan.problems.map((p) => p.message)).toEqual(['Line 3: its email is on line 2 too, with another student ID.']);
		expect([plan.rows.length, plan.toAdd]).toEqual([1, 1]);
		expect(await applyRoster(ctx(), plan)).toMatchObject({ added: 1, failed: [] });
	});

	it('a school export with first and last names and no email column: each student once, by ID; again changes nothing', async () => {
		const text = 'Course,First Name,Last Name,Student ID\nVideo 1,Ada,Park,100231\nAudio,Ada,Park,100231\nVideo 1,Ben,Ortiz,100232\nVideo 1,No,Body,\n';
		const c = ctx({ matchBy: 'id' });
		const sheet = () => sealSheet(text, (id) => c.core.sealStudentId(id));
		const opts = { needId: true, find: async (id: string) => (await c.core.findByStudentId(id))?.id ?? null };
		expect(JSON.stringify(sheet())).not.toContain('100231');
		const plan = await planRoster(c.db, sheet(), opts);
		expect(plan).toMatchObject({ toAdd: 2, onFile: 0, header: { missing: [], ignored: [] }, problems: [{ line: 5, message: expect.stringContaining('no student ID') }] });
		expect(await applyRoster(c, plan)).toMatchObject({ added: 2, joined: 3, ids: 2, failed: [] });
		expect(await all(sql`SELECT name, email, student_hint FROM borrowers ORDER BY name`, s)).toMatchObject([{ name: 'Ada Park', email: '' }, { name: 'Ben Ortiz', email: '' }]);
		expect(await applyRoster(c, await planRoster(c.db, sheet(), opts))).toMatchObject({ added: 0, joined: 0, ids: 0, updated: 0, failed: [] });
		// The next sheet has their email: the same person gets it.
		const later = await planRoster(c.db, sealSheet('Class,Name,Email,Student ID\nVideo 1,Ada Park,ada@example.edu,100231\n', (id) => c.core.sealStudentId(id)), opts);
		expect(later.changes).toMatchObject([{ email: { from: '', to: 'ada@example.edu' } }]);
		expect(await applyRoster(c, later)).toMatchObject({ added: 0, updated: 1, failed: [] });
		// And a sheet without it again takes nothing away.
		await applyRoster(c, await planRoster(c.db, sheet(), opts));
		expect(await get(sql`SELECT email FROM borrowers WHERE name = 'Ada Park'`, s)).toEqual({ email: 'ada@example.edu' });
	});

	it('no email, and somebody of that name is on file without an ID: asked, never added twice', async () => {
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Park, Ada', 'ada@example.edu', ${new Date().toISOString()})`, s);
		const c = ctx();
		const find = async (id: string) => (await c.core.findByStudentId(id))?.id ?? null;
		const plan = await planRoster(c.db, sealSheet('Class,Name,Student ID\nVideo 1,Ada Park,100231\nVideo 1,Cy Lee,100245\n', (id) => c.core.sealStudentId(id)), { find });
		expect(plan).toMatchObject({ problems: [], toAdd: 1, onFile: 0 });
		// Her email on file differs from none here: who it is isn't guessed, and unanswered she isn't added.
		expect(plan.asks).toMatchObject([{ line: 2, name: 'Ada Park', likely: undefined, people: [{ name: 'Park, Ada', email: 'ada@example.edu' }] }]);
		expect(await applyRoster(c, plan)).toMatchObject({ added: 1, failed: [{ line: 2 }] });
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM borrowers`, s))!.n)).toBe(2);
		// One row with the email, one without: the same person.
		const two = await planRoster(c.db, sealSheet('Class,Name,Email,Student ID\nAudio,Ada Park,,100231\nVideo 1,Ada Park,ada@example.edu,100231\n', (id) => c.core.sealStudentId(id)), { find });
		expect(two.asks).toEqual([]);
		expect(two).toMatchObject({ onFile: 1, toAdd: 0, problems: [] });
		expect(two.rows).toHaveLength(2);
		// Neither: left out.
		expect((await planRoster(c.db, 'Class,Name,Email\nAudio,Di Wu,\n')).problems[0].message).toMatch(/no email\./);
	});

	it('a row with an email, and somebody of that name on file without one (added at the counter): asked, then one person', async () => {
		const at = new Date().toISOString();
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', '', ${at}), ('Ben Ortiz', '', ${at}), ('Cy Lee', 'cy@home.example', ${at})`, s);
		const c = ctx({ matchBy: 'id' });
		const opts = { needId: true, find: async (id: string) => (await c.core.findByStudentId(id))?.id ?? null };
		const csv = 'Student ID,Last Name,First Name,Email,Course\n100231,Park,Ada,ada@example.edu,CINE 205\n100231,Park,Ada,ada@example.edu,CINE 210\n100232,Ortiz,Ben,ben@example.edu,CINE 205\n100245,Lee,Cy,cy@example.edu,CINE 205\n100250,Kim,Di,di@example.edu,CINE 205\n';
		const check = () => planRoster(c.db, sealSheet(csv, (id) => c.core.sealStudentId(id)), opts);
		const plan = await check();
		const id = async (name: string) => Number((await get<{ id: number }>(sql`SELECT id FROM borrowers WHERE name = ${name}`, s))!.id);
		// Asked once each, whatever number of classes; likely only where nothing on file says otherwise.
		expect(plan.asks.map((a) => [a.line, a.name, a.likely])).toEqual([[2, 'Ada Park', await id('Ada Park')], [4, 'Ben Ortiz', await id('Ben Ortiz')], [5, 'Cy Lee', undefined]]);
		expect(plan).toMatchObject({ toAdd: 1, onFile: 0, problems: [] });
		const said: Record<number, string> = { 2: String(await id('Ada Park')), 4: 'new' };
		expect(answerAsks(plan, (l) => said[l] ?? '')).toEqual(['Cy Lee']);
		said[5] = String(await id('Cy Lee'));
		expect(answerAsks(plan, (l) => said[l] ?? '')).toEqual([]);
		expect(await applyRoster(c, plan)).toMatchObject({ added: 2, updated: 2, failed: [] });
		const rows = await all<{ name: string; email: string; n: number }>(sql`SELECT name, email, CASE WHEN student_key IS NULL THEN 0 ELSE 1 END AS n FROM borrowers ORDER BY name, id`, s);
		expect(rows.map((r) => [r.name, r.email, Number(r.n)])).toEqual([['Ada Park', 'ada@example.edu', 1], ['Ben Ortiz', '', 0], ['Ben Ortiz', 'ben@example.edu', 1], ['Cy Lee', 'cy@example.edu', 1], ['Di Kim', 'di@example.edu', 1]]);
		// The same file again asks nothing and adds nobody.
		const again = await check();
		expect(again).toMatchObject({ asks: [], toAdd: 0, onFile: 4 });
		expect(await applyRoster(c, again)).toMatchObject({ added: 0, joined: 0, failed: [] });
	});

	it('Import refuses a roster while a name already here is unanswered, and saves nothing', async () => {
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', 'home@example.org', ${new Date().toISOString()})`, s);
		await run(sql`INSERT INTO p_rosters_drafts (token, text, created_at) VALUES ('abc123', ${'Class,Name,Email\nVideo 1,Ada Park,ada@example.edu\n'}, ${new Date().toISOString()})`, s);
		const act = (v: Record<string, string>) => { const form = new FormData(); for (const [k, x] of Object.entries({ draft: 'abc123', ...v })) form.set(k, x); return rosters.pages![''].actions!.import({ ...ctx({ matchBy: 'email' }), staffRole: 'admin', url: new URL('http://x/p/rosters'), form } as never); };
		expect(await act({})).toMatchObject({ ok: false, errors: { who_2: expect.any(String) } });
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM p_rosters_classes`, s))!.n)).toBe(0);
		expect(await act({ who_2: '999' })).toMatchObject({ ok: false });
		const her = (await get<{ id: number }>(sql`SELECT id FROM borrowers`, s))!.id;
		expect(await act({ who_2: String(her) })).toMatchObject({ ok: true });
		expect(await all(sql`SELECT name, email FROM borrowers`, s)).toEqual([{ name: 'Ada Park', email: 'ada@example.edu' }]);
	});

	it('after a new key, the same roster gives people without an email their ID back, only where the class says who they are', async () => {
		const c = ctx({ matchBy: 'id' });
		const opts = { needId: true, find: async (id: string) => (await c.core.findByStudentId(id))?.id ?? null };
		const sheet = (text: string) => sealSheet(text, (id) => c.core.sealStudentId(id));
		const text = 'Class,Name,Student ID\nVideo 1,Ada Park,100231\nAudio,Ada Park,100231\nVideo 1,Ben Ortiz,100232\nVideo 1,Cy Lee,100245\n';
		await applyRoster(c, await planRoster(c.db, sheet(text), opts));
		await run(sql`UPDATE borrowers SET student_key = NULL`, s);
		const back = await planRoster(c.db, sheet(text), opts);
		expect(back).toMatchObject({ problems: [], toAdd: 0, onFile: 3 });
		expect(await applyRoster(c, back)).toMatchObject({ added: 0, ids: 3, failed: [] });
		expect(Number((await get<{ n: number }>(sql`SELECT count(*) AS n FROM borrowers`, s))!.n)).toBe(3);
		expect((await c.core.findByStudentId('100231'))?.id).toBeTruthy();
		// Another class, two IDs for one name, or two people of that name: nobody is guessed.
		await run(sql`UPDATE borrowers SET student_key = NULL`, s);
		expect((await planRoster(c.db, sheet('Class,Name,Student ID\nLighting,Ada Park,100231\n'), opts)).asks).toHaveLength(1);
		expect((await planRoster(c.db, sheet('Class,Name,Student ID\nVideo 1,Ada Park,100231\nVideo 1,Ada Park,100299\n'), opts)).asks.map((a) => a.likely)).toEqual([undefined, undefined]);
		await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Ada Park', '', ${new Date().toISOString()})`, s);
		expect((await planRoster(c.db, sheet('Class,Name,Student ID\nVideo 1,Ada Park,100231\n'), opts)).asks.map((a) => [a.people.length, a.likely])).toEqual([[2, undefined]]);
	});

	it('lists instructors no staff account matches by name or email', async () => {
		await run(sql`INSERT INTO staff (name, email, password_hash, role, created_at) VALUES ('Rosa Diaz', 'rdiaz@example.edu', 'x', 'staff', ${new Date().toISOString()})`, s);
		const plan = await planRoster(pluginDb(s), sealed('Class,Instructor,Student name,Student email,Student ID\nVideo 1,Rosa Diaz,Ada Park,ada@example.edu,1001\nAudio,rdiaz@example.edu,Ada Park,ada@example.edu,1001\nDocumentary,"Rivera, S.",Ada Park,ada@example.edu,1001\n'), opts);
		expect(plan.noStaff).toEqual([{ instructor: 'Rivera, S.', class: 'Documentary' }]);
	});

	it('no table holds a readable ID: not the person, not the class, not a roster waiting to be imported', async () => {
		const csv = 'Class,Student name,Student email,Student ID\nVideo 1,Ada Park,ada@example.edu,S-7310042\n';
		const check = await rosters.pages![''].actions!.check({ ...ctx(), url: new URL('http://x/'), staffRole: 'admin', form: (() => { const f = new FormData(); f.set('text', csv); return f; })() } as never);
		expect(check).toMatchObject({ ok: true });
		expect(await everything()).not.toMatch(/7310042/);
		await applyRoster(ctx(), await planRoster(pluginDb(s), sealed(csv), opts));
		const dump = await everything();
		expect(dump).not.toMatch(/7310042/);
		// What is kept instead: the keyed hash and the last four.
		expect(dump).toContain(studentKey('S7310042')!);
		expect(dump).toContain('0042');
	});

	it('IDs an older version kept on a class membership are moved to the person and wiped', async () => {
		await applyRoster(ctx({ matchBy: 'email' }), await planRoster(pluginDb(s), 'Class,Student name,Student email\nVideo 1,Ada Park,ada@example.edu\n'));
		await run(sql`UPDATE p_rosters_members SET student_id = '100231'`, s);
		await rosters.hooks!.tick!(ctx());
		expect(await everything()).not.toMatch(/100231/);
		expect((await coreFor(1, s).findByStudentId('100231'))?.name).toBe('Ada Park');
	});

	it('a waiting roster keeps only the columns it reads: an unread SID or Notes column, or a refused header, keeps nothing readable', async () => {
		const notes = sealed('Class,Student name,Student email,Student ID,Notes\nFilm 101,Una Known,una@example.edu,5550123,old ID 7770009\n');
		expect(JSON.stringify(notes)).not.toMatch(/5550123|7770009/);
		expect(notes.ignored).toEqual(['Notes']);
		const sid = sealed('Class,Student name,Student email,SID\nFilm 101,Una Known,una@example.edu,5550123\n');
		expect(JSON.stringify(sid)).not.toContain('5550123');
		expect(sid.ignored).toEqual(['SID']);
		expect(await planRoster(pluginDb(s), sid, opts)).toMatchObject({ byEmail: true, toAdd: 1 });
	});

	it('"ID" is not the Student ID column, and two Student ID columns stop the import naming both', async () => {
		expect(readHeader(['ID', 'Class', 'Student name', 'Student email', 'Student ID']).at.student_id).toBe(4);
		const two = sealed('Class,Student name,Student email,Student ID,Student number\nFilm 101,Wes Twice,wes@example.edu,9990001,9990002\n');
		expect(two.idClash).toEqual(['Student ID', 'Student number']);
		expect(JSON.stringify(two)).not.toMatch(/999000/);
		const plan = await planRoster(pluginDb(s), two, opts);
		expect([plan.rows.length, plan.header.idClash]).toEqual([0, ['Student ID', 'Student number']]);
	});

	it('a short ID shows little or nothing of itself, and one over 40 characters is refused, not cut', () => {
		expect([studentHint('4471'), studentHint('77312'), studentHint('773124'), studentHint('7731245'), studentHint('77312456')]).toEqual(['', '', '24', '45', '2456']);
		expect(studentIdOk('1234567890123456789012345678901234567890')).toBe(true);
		expect(studentIdOk('1234567890123456789012345678901234567890XY')).toBe(false);
		expect(sealStudentId('1234567890123456789012345678901234567890XY')).toBeNull();
	});

	it('a changed SECRET_KEY clears the IDs it can no longer match, once, and says how many', async () => {
		const saved = process.env.SECRET_KEY;
		try {
			expect(await checkStudentKey(s)).toBe(0); // the first start keeps the fingerprint
			const b = Number((await run(sql`INSERT INTO borrowers (name, email, created_at) VALUES ('Key Change', 'kc@example.edu', ${new Date().toISOString()})`, s)).lastInsertRowid);
			expect((await setStudentId(b, '88776655', null, s)).ok).toBe(true);
			expect(await checkStudentKey(s)).toBe(0); // same key: nothing happens
			process.env.SECRET_KEY = 'another-secret-key-9876543210';
			expect(await checkStudentKey(s)).toBe(1);
			expect((await get<{ k: string | null }>(sql`SELECT student_key AS k FROM borrowers WHERE id = ${b}`, s))!.k).toBeNull();
			expect(await checkStudentKey(s)).toBe(0); // once
			// The person can be given their ID again.
			expect((await setStudentId(b, '88776655', null, s)).ok).toBe(true);
		} finally {
			process.env.SECRET_KEY = saved;
		}
	});
});

describe('class lists as schools export them', () => {
	const page = rosters.pages![''];
	const load = async (check: string) => (await page.load!({ ...ctx(), url: new URL(`http://x/p/rosters?check=${check}`), staffRole: 'admin', can: () => true } as never)) as { blocks: unknown[] };
	const act = async (name: string, v: Record<string, string>) => {
		const form = new FormData();
		for (const [k, x] of Object.entries(v)) form.set(k, x);
		return page.actions![name]({ ...ctx(), url: new URL('http://x/p/rosters'), staffRole: 'admin', form } as never);
	};
	const token = (r: { redirect?: string }) => /check=([a-f0-9]+)/.exec(String(r.redirect))![1];
	const classes = async () => (await all<{ c: string; b: string }>(sql`SELECT c.name AS c, b.name AS b FROM p_rosters_members m JOIN p_rosters_classes c ON c.id = m.class_id JOIN borrowers b ON b.id = m.borrower_id ORDER BY c.name, b.name`, s)).map((r) => `${r.c}: ${r.b}`);

	it('reads Section, SIS User ID, an email login and “Lopez, Ana”', async () => {
		const r = await act('check', { text: 'Student,ID,SIS User ID,SIS Login ID,Section\n"Lopez, Ana",55,100231,ana@example.edu,Video 1\n"Park, Ada",56,100232,ada@example.edu,Video 1\n' });
		const t = token(r);
		expect((await get<{ text: string }>(sql`SELECT text FROM p_rosters_drafts WHERE token = ${t}`, s))!.text).not.toMatch(/10023/);
		expect(await act('import', { draft: t })).toMatchObject({ ok: true });
		expect(await classes()).toEqual(['Video 1: Ada Park', 'Video 1: Ana Lopez']);
	});
	it('Period is the class where no column is, and a course column wins over a section', () => {
		expect(readHeader(['Period', 'Name', 'Email'])).toMatchObject({ missing: [], at: { class: 0 } });
		expect(sealSheet('Period,Name,Email\n3,Ada Park,ada@example.edu\n', sealStudentId).rows[1][0]).toBe('Period 3');
		expect(readHeader(['Section', 'Course', 'Name', 'Email'])).toMatchObject({ ignored: ['Section'], at: { class: 1 } });
	});
	it('a list with no class column asks which class it is', async () => {
		const t = token(await act('check', { text: 'Name,Email\nAda Park,ada@example.edu\nBen Ortiz,ben@example.edu\n' }));
		expect(JSON.stringify((await load(t)).blocks)).toContain('Which class is this list?');
		expect(await act('nameClass', { draft: t, class: ' ' })).toMatchObject({ ok: false });
		expect(await act('nameClass', { draft: t, class: 'Audio for Film' })).toMatchObject({ ok: true });
		expect(await act('nameClass', { draft: t, class: 'Other' })).toMatchObject({ ok: true }); // Sent twice: the first name stays.
		expect(await act('import', { draft: t })).toMatchObject({ ok: true });
		expect(await classes()).toEqual(['Audio for Film: Ada Park', 'Audio for Film: Ben Ortiz']);
	});
	it('a heading it doesn’t know can be said once, is remembered, and can be forgotten; nothing under it is kept', async () => {
		const text = 'Sec,Learner,Mail\nVideo 1,Ada Park,ada@example.edu\n';
		const t = token(await act('check', { text }));
		const asks = JSON.stringify((await load(t)).blocks);
		expect(asks).toContain('Read “Sec” as');
		expect((await get<{ text: string }>(sql`SELECT text FROM p_rosters_drafts WHERE token = ${t}`, s))!.text).not.toContain('ada@example.edu');
		const again = token(await act('match', { head_0: 'Sec', as_0: 'class', head_1: 'Learner', as_1: 'name', head_2: 'Mail', as_2: 'email', text }));
		expect(await act('import', { draft: again })).toMatchObject({ ok: true });
		expect(await classes()).toEqual(['Video 1: Ada Park']);
		expect(JSON.stringify((await load(token(await act('check', { text })))).blocks)).toContain('“Sec” as Class');
		await act('forget', {});
		expect(JSON.stringify((await load(token(await act('check', { text })))).blocks)).toContain('missing columns');
	});
});
