// Class rosters: a school's classes (name, instructor, term) and who is in each, brought in from a spreadsheet. The
// import is structured: the header row is checked first (the columns it needs, the ones it will ignore), then every
// row is checked and shown before anything is saved: which classes are new, which students are already on file
// (matched by student ID, then by email) and which will be added, with each row's problem in words and its line number. Importing again
// changes only what changed. A student added from a roster is an ordinary borrower (core.findOrCreateBorrower); with
// the setting on, their group becomes their class, so the booking form's "Ada Park (Video 1)" and group rules follow
// the roster. Removing a class or a student from it never deletes the person. A student ID is never kept readable: the
// file is sealed as it is checked (core.sealStudentId), so even a roster waiting to be imported holds only the keyed
// hash and the last four characters (opencinecheck.com/docs/hosting/student-ids).
import type { PageContext, Plugin, PluginDb } from '../../lib/plugin-api.ts';
import { csvCell, day, intOf, mig, str, keptBy } from '../kit.ts';
import {
	C, M, COLUMNS, type Key, type Headings, norm, clean, readHeader, sealSheet, planRoster, answerable, answerAsks, applyRoster
} from './plan.ts';
import { classColumns } from './columns.ts';
import { ID, D, page, planOpts, sheetOf } from './page.ts';
export {
	COLUMNS, joinNames, readHeader, normId, sealSheet, planRoster, answerAsks, applyRoster, type Headings, type HeaderCheck,
	type RosterRow, type Plan, type Ask, type Sheet, type PlanOptions
} from './plan.ts';

const H = 'p_rosters_headings';

const TEMPLATE = [
	'Class,Instructor,Term,Student name,Student email,Student ID',
	'Video Production 1,Rosa Diaz,Fall 2026,Ada Park,ada.park@example.edu,100231',
	'Video Production 1,Rosa Diaz,Fall 2026,Ben Ortiz,ben.ortiz@example.edu,100232',
	'Audio for Film,Sam Lee,Fall 2026,Cy Lee,cy.lee@example.edu,100245'
].join('\r\n')
	+ '\r\n';

async function readUpload(ctx: PageContext & { form: FormData }): Promise<string> {
	const f = ctx.form.get('file');
	if (f && typeof f === 'object' && 'size' in f && f.size > 0) {
		if (f.size > 2_000_000) return '\u0000big';
		return await (f as File).text();
	}
	return String(ctx.form.get('text') ?? '');
}

const headings = async (db: PluginDb): Promise<Headings> =>
	Object.fromEntries((await db.all<{ heading: string; reads_as: Key }>(`SELECT heading, reads_as FROM ${H}`)).map((r) => [r.heading, r.reads_as]));

/** Check a chosen or pasted file, and keep it for Import. */
async function checkFile(ctx: PageContext & { form: FormData }): Promise<{ ok: boolean; message: string; errors?: Record<string, string>; redirect?: string }> {
	if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can import a roster.' };
	const text = await readUpload(ctx);
	if (text === '\u0000big') return { ok: false, message: 'That file is over 2 MB. Split the roster, or save it as CSV without pictures.' };
	if (!text.trim()) return { ok: false, message: 'Choose a CSV file, or paste the roster, first.', errors: { file: 'Choose a file or paste the roster.' } };
	// Student IDs are sealed now, before the file is kept: nothing readable waits for Import.
	const sheet = sealSheet(text, (id) => ctx.core.sealStudentId(id), await headings(ctx.db));
	const problem = ctx.core.studentIdsProblem();
	const first = sheet.rows.find((r) => r.some((c) => c.trim()));
	if (problem && first && readHeader(first).at.student_id !== undefined) return { ok: false, message: `${problem} Or leave the Student ID column out: students are then matched by email.` };
	// Kept for a day under a random token: the check page shows it and Import reads it back.
	const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
	await ctx.db.run(`DELETE FROM ${D} WHERE created_at < ?`, new Date(ctx.now.getTime() - 86_400_000).toISOString());
	await ctx.db.run(`INSERT INTO ${D} (token, text, created_at) VALUES (?, ?, ?)`, token, JSON.stringify({ v: 2, ...sheet }), ctx.now.toISOString());
	return { ok: true, message: 'Checked. See what would change below.', redirect: `/p/${ID}?check=${token}#check` };
}

export const rosters: Plugin = {
	id: ID,
	name: 'Class rosters',
	description: 'Bring in your classes and who is in each from a spreadsheet: checked column by column and row by row before anything is saved. New students are added, everyone joins their class, and their group follows it.',
	version: 1,
	category: 'People',
	bestFor: ['education', 'high-school', 'higher-ed'],
	worksWith: [
		{ id: 'productions', line: 'a production names its class, its students fill the crew, and its instructor can approve it' },
		{ id: 'semesters', line: 'a term can take only students in one of its classes' },
		{ id: 'certifications', line: 'grant a certification to a whole class after a training, and see who holds what' },
		{ id: 'lab-checkin', line: 'a lab can be for one class: only its students check in' }
	],
	icon: 'people',
	adds: [
		'A Class rosters page: each class with its instructor, term and students',
		'Roster import from CSV: the header checked, every row shown with its problem before saving',
		'A name already here is asked about, so nobody is added twice', 'Students added from a roster, and their group set to their class',
		'On a student’s page, the classes they are in'
	],
	settings: [
		{
			key: 'matchBy', label: 'Match students by', type: 'text', default: 'id',
			options: [{ value: 'id', label: 'Student ID (or email, for a file with no IDs)' }, { value: 'email', label: 'Email only' }],
			hint: 'A student ID ties a person to their classes even when their email changes. It is kept scrambled; staff see only the end of it.'
		},
		{
			key: 'groupFromClass', label: 'Set each student’s group to their class', type: 'boolean', default: true,
			hint: 'Their group shows beside their name on each booking, and group rules (Settings → Rules) follow it. A student in two classes takes the last one imported.'
		}
	],
	events: [
		{ type: 'class_removed', label: 'A class is removed (Class rosters plugin)', actions: ['roster_class_removed'] },
		{ type: 'imported', label: 'A class roster is brought in (Class rosters plugin)', actions: ['roster_imported'] }
	],
	migrations: [
		mig(
			'001_rosters',
			`CREATE TABLE ${C} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, instructor TEXT NOT NULL DEFAULT '', term TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
			 CREATE UNIQUE INDEX ${C}_name ON ${C}(lower(name));
			 CREATE TABLE ${M} (class_id INTEGER NOT NULL REFERENCES ${C}(id) ON DELETE CASCADE, borrower_id INTEGER NOT NULL, student_id TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL, PRIMARY KEY (class_id, borrower_id));
			 CREATE INDEX ${M}_borrower ON ${M}(borrower_id);
			 CREATE TABLE ${D} (token TEXT PRIMARY KEY, text TEXT NOT NULL, created_at TEXT NOT NULL);`
		),
		mig('002_headings', `CREATE TABLE ${H} (heading TEXT PRIMARY KEY, reads_as TEXT NOT NULL);`)
	],
	// Other plugins ask about classes: Productions picks a class and its crew, Semesters reads a class's term.
	provides: {
		classes: async (ctx) =>
			(await ctx.db.all<{ id: number; name: string; instructor: string; term: string }>(
				`SELECT id, name, instructor, term FROM ${C} ORDER BY lower(term) DESC, lower(name)`
			)).map((c) => ({ id: Number(c.id), name: c.name, instructor: c.instructor, term: c.term })),
		students: async (ctx, args) => {
			const classId = Number((args as { classId?: unknown })?.classId);
			if (!Number.isInteger(classId) || classId < 1) return [];
			return (await ctx.db.all<{ id: number; name: string }>(
				`SELECT b.id, b.name FROM ${M} m JOIN borrowers b ON b.id = m.borrower_id WHERE m.class_id = ? ORDER BY lower(b.name)`, classId
			)).map((b) => ({ id: Number(b.id), name: b.name }));
		},
		classesOf: async (ctx, args) => {
			const borrowerId = Number((args as { borrowerId?: unknown })?.borrowerId);
			if (!Number.isInteger(borrowerId) || borrowerId < 1) return [];
			return (await ctx.db.all<{ id: number; name: string; instructor: string; term: string }>(
				`SELECT c.id, c.name, c.instructor, c.term FROM ${M} m JOIN ${C} c ON c.id = m.class_id WHERE m.borrower_id = ? ORDER BY lower(c.name)`,
				borrowerId
			)).map((c) => ({ id: Number(c.id), name: c.name, instructor: c.instructor, term: c.term }));
		}
	},
	hooks: {
		bookingColumns: classColumns,
		// A class says no last day, so being put in one lately counts as being here.
		keepsPerson: (ctx, e) => (e.before ? keptBy(ctx.db, e.borrowerIds, (q) => `SELECT borrower_id FROM ${M} WHERE borrower_id IN (${q}) AND added_at >= ?`, 'in a class', e.before) : []),
		async forgetPerson(ctx, e) {
			await ctx.db.run(`DELETE FROM ${M} WHERE borrower_id = ?`, e.borrowerId);
		},
		// A class names its instructor in words (from the roster), so a class is theirs by name or email, as Productions
		// reads it. One line a term: last year's classes were taught by whoever taught them.
		async staffHolds(ctx, e) {
			const twin = await ctx.db.get(`SELECT 1 AS x FROM staff WHERE removed_at IS NULL AND id <> ? AND lower(name) = lower(?)`, e.staffId, e.name);
			const terms = await ctx.db.all<{ first: number; last: number; term: string; n: number }>(
				`SELECT min(id) AS first, max(id) AS last, term, count(*) AS n FROM ${C} WHERE lower(instructor) IN (lower(?), lower(?)) GROUP BY term ORDER BY max(id) DESC`,
				e.name, e.email
			);
			const newest = (await ctx.db.get<{ term: string }>(`SELECT term FROM ${C} ORDER BY id DESC LIMIT 1`))?.term;
			return terms.map((t) => ({
				key: `classes-${t.first}`, count: Number(t.n), label: `${t.n} ${Number(t.n) === 1 ? 'class' : 'classes'} to teach${t.term ? `, ${t.term}` : ''}`, then: 'give' as const, href: '/p/rosters' as const,
				ticked: t.term === newest && !twin, hint: twin
					? `Somebody else here is called ${e.name} too: look whose ${Number(t.n) === 1 ? 'it is' : 'they are'} first.`
					: t.term !== newest ? 'Taught already? Leave it: the record keeps who taught it.' : undefined
			}));
		},
		async staffLeaves(ctx, e) {
			if (!e.to) return;
			let n = 0;
			for (const k of e.keys) {
				const c = await ctx.db.get<{ term: string }>(`SELECT term FROM ${C} WHERE id = ?`, Number(k.replace('classes-', '')) || 0);
				if (c) n += (await ctx.db.run(`UPDATE ${C} SET instructor = ? WHERE term = ? AND lower(instructor) IN (lower(?), lower(?))`, e.to.name, c.term, e.name, e.email)).changes;
			}
			return n ? [`${e.to.name} is the instructor of ${n} ${n === 1 ? 'class' : 'classes'} now.`] : [];
		},
		// Student IDs an older version kept readable on each membership: given to the person (sealed), then wiped.
		async tick(ctx) {
			// A check nobody imported is gone after a day.
			await ctx.db.run(`DELETE FROM ${D} WHERE created_at < ?`, new Date(ctx.now.getTime() - 86_400_000).toISOString());
			const old = await ctx.db.all<{ class_id: number; borrower_id: number; student_id: string }>(`SELECT class_id, borrower_id, student_id FROM ${M} WHERE student_id <> '' LIMIT 200`);
			if (!old.length || ctx.core.studentIdsProblem()) return;
			for (const m of old) {
				const has = await ctx.db.get<{ x: number }>(`SELECT 1 AS x FROM borrowers WHERE id = ? AND student_key IS NOT NULL`, m.borrower_id);
				if (!has && !(await ctx.core.findByStudentId(m.student_id))) await ctx.core.setStudentId(Number(m.borrower_id), m.student_id);
				await ctx.db.run(`UPDATE ${M} SET student_id = '' WHERE class_id = ? AND borrower_id = ?`, m.class_id, m.borrower_id);
			}
		},
		async borrowerNotices(ctx, e) {
			const rows = await ctx.db.all<{ id: number; name: string }>(`SELECT c.id, c.name FROM ${M} m JOIN ${C} c ON c.id = m.class_id WHERE m.borrower_id = ? ORDER BY lower(c.name)`, e.borrowerId);
			if (!rows.length) return [];
			return [{
				tone: 'info', title: rows.length === 1 ? `In ${rows[0].name}` : `In ${rows.length} classes`,
				text: rows.length === 1 ? undefined : rows.map((r) => r.name).join(', '),
				action: { label: rows.length === 1 ? 'Open the class' : 'Open class rosters', href: rows.length === 1 ? `/p/${ID}?class=${rows[0].id}` : `/p/${ID}` }
			}];
		}
	},
	menu: [{ label: 'Class rosters', href: `/p/${ID}`, group: 'people', icon: 'list' }],
	files: {
		'template.csv': { make: () => ({ filename: 'class-roster-template.csv', type: 'text/csv', body: TEMPLATE }) },
		'roster.csv': {
			async make(ctx) {
				const id = intOf(ctx.url.searchParams, 'class');
				const c = id ? await ctx.db.get<{ name: string; instructor: string; term: string }>(`SELECT name, instructor, term FROM ${C} WHERE id = ?`, id) : undefined;
				if (!c) return { filename: 'roster.csv', type: 'text/csv', body: 'Class,Instructor,Term,Student name,Student email,Student ID\r\n' };
				// The ID is never readable: the end of it only (four characters, fewer of a short ID).
				const rows = await ctx.db.all<{ name: string; email: string; student_hint: string }>(
					`SELECT b.name, b.email, b.student_hint FROM ${M} m JOIN borrowers b ON b.id = m.borrower_id WHERE m.class_id = ? ORDER BY lower(b.name)`,
					id
				);
				const body = [
					'Class,Instructor,Term,Student name,Student email,Student ID (end of it)',
					...rows.map((r) => [c.name, c.instructor, c.term, r.name, r.email, r.student_hint].map(csvCell).join(','))
				].join('\r\n')
					+ '\r\n';
				return { filename: `${c.name.replace(/[^\w-]+/g, '-').toLowerCase() || 'roster'}.csv`, type: 'text/csv', body };
			}
		}
	},
	pages: {
		'': {
			load: page,
			actions: {
				check: checkFile,
				// What a heading is, said once and remembered; then the file is checked with it.
				async match(ctx) {
					if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can import a roster.' };
					for (let i = 0; i < 20; i++) {
						const heading = norm(str(ctx.form, `head_${i}`, 120)), as = str(ctx.form, `as_${i}`, 20);
						if (heading && COLUMNS.some((c) => c.key === as)) await ctx.db.run(
							`INSERT INTO ${H} (heading, reads_as) VALUES (?, ?) ON CONFLICT (heading) DO UPDATE SET reads_as = excluded.reads_as`,
							heading, as
						);
					}
					return checkFile(ctx);
				},
				async forget(ctx) {
					if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can import a roster.' };
					await ctx.db.run(`DELETE FROM ${H}`);
					return { ok: true, message: 'Forgotten. Choose the roster file again to say what its columns are.', redirect: `/p/${ID}#import` };
				},
				async nameClass(ctx) {
					if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can import a roster.' };
					const token = str(ctx.form, 'draft', 40).replace(/[^a-f0-9]/g, '');
					const name = clean(str(ctx.form, 'class', 200), 80);
					if (!name) return { ok: false, message: 'Say which class this list is.', errors: { class: 'Name the class.' } };
					const d = token ? await ctx.db.get<{ text: string }>(`SELECT text FROM ${D} WHERE token = ?`, token) : undefined;
					const sheet = d?.text ? sheetOf(d.text) : null;
					if (!sheet || typeof sheet === 'string') return { ok: false, message: 'That check has expired. Choose the roster file again.' };
					if (readHeader(sheet.rows[0] ?? []).at.class === undefined) await ctx.db.run(
						`UPDATE ${D} SET text = ? WHERE token = ?`,
						JSON.stringify({ v: 2, ...sheet, rows: sheet.rows.map((r, i) => [i ? name : COLUMNS[0].label, ...r]) }), token
					);
					return { ok: true, message: 'Checked. See what would change below.', redirect: `/p/${ID}?check=${token}#check` };
				},
				async import(ctx) {
					if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can import a roster.' };
					const token = str(ctx.form, 'draft', 40).replace(/[^a-f0-9]/g, '');
					const d = token ? await ctx.db.get<{ text: string }>(`SELECT text FROM ${D} WHERE token = ?`, token) : undefined;
					if (!d) return { ok: false, message: 'That check has expired. Choose the roster file again.' };
					if (!d.text) return { ok: false, message: 'That roster is already imported.' };
					const plan = await planRoster(ctx.db, sheetOf(d.text), planOpts(ctx));
					if (!plan.rows.length) return { ok: false, message: 'Nothing in that roster can be imported. Check it again.' };
					const errors: Record<string, string> = {};
					for (const a of plan.asks) if (!answerable(a, str(ctx.form, `who_${a.line}`, 20))) errors[`who_${a.line}`] = 'Choose the person, or someone new.';
					if (Object.keys(errors).length) return { ok: false, message: 'Nothing is imported yet. Say who each of these people is.', errors };
					answerAsks(plan, (line) => str(ctx.form, `who_${line}`, 20));
					const r = await ctx.core.transaction(() =>
						applyRoster({ db: ctx.db, core: ctx.core, settings: ctx.settings, now: ctx.now, staffId: ctx.staffId, zone: ctx.zone, terms: ctx.terms, program: ctx.program }, plan));
					await ctx.db.run(`UPDATE ${D} SET text = '' WHERE token = ?`, token);
					const parts = [
						`${plan.classes.length} ${plan.classes.length === 1 ? 'class' : 'classes'} (${r.classes} new)`,
						`${r.added} ${r.added === 1 ? 'person' : 'people'} added`, `${r.joined} put in a class`
					];
					if (r.grouped) parts.push(`${r.grouped} moved to their class’s group`);
					if (r.ids) parts.push(`${r.ids} given their student ID`);
					if (r.updated) parts.push(`${r.updated} with a new email or name`);
					return {
						ok: !r.failed.length,
						message: `Imported: ${parts.join(', ')}.${r.failed.length ? ` Not imported: ${r.failed.map((f) => f.message).join(' ')}` : ''}${plan.problems.length ? ` ${plan.problems.length} ${plan.problems.length === 1 ? 'row was' : 'rows were'} left out.` : ''}`
					};
				},
				async grantClass(ctx) {
					const id = intOf(ctx.form, 'class') ?? 0;
					const c = await ctx.db.get<{ id: number; name: string; term: string }>(`SELECT id, name, term FROM ${C} WHERE id = ?`, id);
					if (!c) return { ok: false, message: 'That class is already gone.' };
					const ids = (await ctx.db.all<{ borrower_id: number }>(`SELECT borrower_id FROM ${M} WHERE class_id = ?`, id)).map((r) => Number(r.borrower_id));
					const term = ctx.form.get('term') === 'yes' && c.term ? await ctx.core.use<{ lastDay: string }>('semesters', 'termNamed', { name: c.term }) : null;
					const r = await ctx.core.use<{ ok: true; granted: number; held: number; name: string; expires: string | null } | { ok: false; message: string }>('certifications', 'grantMany', {
						certId: intOf(ctx.form, 'cert'), borrowerIds: ids, on: str(ctx.form, 'on', 10), until: term?.lastDay,
						note: `Granted to ${c.name}`, staffId: ctx.staffId
					});
					if (!r) return { ok: false, message: 'Training and certifications isn’t installed.' };
					if (!r.ok) return { ok: false, message: r.message, errors: { cert: r.message } };
					return { ok: true, message: `${r.name}: granted to ${r.granted}${r.held ? `; ${r.held} already held it` : ''}${r.expires ? `. Valid until ${day(r.expires + 'T12:00:00Z', 'UTC')}` : ''}.` };
				},
				async removeMember(ctx) {
					if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can change a roster.' };
					const r = await ctx.db.run(`DELETE FROM ${M} WHERE class_id = ? AND borrower_id = ?`, intOf(ctx.form, 'class'), intOf(ctx.form, 'borrower'));
					return r.changes ? { ok: true, message: 'Removed from the class. They stay on file.' } : { ok: false, message: 'They weren’t in that class.' };
				},
				async removeClass(ctx) {
					if (ctx.staffRole !== 'admin') return { ok: false, message: 'Only an administrator can remove a class.' };
					if (ctx.form.get('sure') == null) return { ok: false, message: 'Tick the box to remove the class.', errors: { sure: 'Tick to confirm.' } };
					const id = intOf(ctx.form, 'class');
					await ctx.db.run(`DELETE FROM ${M} WHERE class_id = ?`, id);
					const r = await ctx.db.run(`DELETE FROM ${C} WHERE id = ?`, id);
					await ctx.core.audit('roster_class_removed', 'plugin', null, { class: Number(id) });
					return r.changes ? { ok: true, message: 'The class is removed. Its students stay on file.', redirect: `/p/${ID}` } : { ok: false, message: 'That class is already gone.' };
				}
			}
		}
	}
};
