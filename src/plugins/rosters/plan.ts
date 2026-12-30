// A class list’s file: its headings, what each row would do, what has to be asked first, and doing it.
import type { HookContext, PluginDb } from '../../lib/plugin-api.ts';
import { parseCsvFull } from '../../lib/csv.ts';
import { isEmailAddress } from '../../lib/email-address.ts';
import { FIRST_NAME, LAST_NAME } from '../../lib/sheets.ts';
import { normalizeStudentId, studentIdOk } from '../../lib/student-id-rules.ts';

export const C = 'p_rosters_classes';
export const M = 'p_rosters_members';
const MAX_ROWS = 5000;

/** The columns a roster spreadsheet may have, and the names a header may give each (any case, spaces or not). */
export const COLUMNS = [
	{ key: 'class', label: 'Class', required: true, names: ['class', 'class name', 'course', 'course name', 'section name'] },
	{ key: 'name', label: 'Student name', required: true, names: ['student name', 'name', 'student', 'full name'] },
	{ key: 'email', label: 'Student email', required: true, names: ['student email', 'email', 'email address', 'school email'] },
	{ key: 'instructor', label: 'Instructor', required: false, names: ['instructor', 'teacher', 'professor', 'instructor name'] },
	{ key: 'term', label: 'Term', required: false, names: ['term', 'semester', 'session', 'year'] },
	// Not plain "ID": a sheet often has a row number or another ID under it, which would become every student's ID.
	{
		key: 'student_id', label: 'Student ID', required: false,
		names: ['student id', 'student id number', 'student number', 'student no', 'sis id', 'sis user id', 'id number', 'pupil id', 'pupil number']
	}
] as const;
export type Key = (typeof COLUMNS)[number]['key'];
/** Headings that name the class only when no column is headed Class or Course (a sheet may have both). */
const ALSO_CLASS = ['section', 'sections', 'course section', 'period', 'class period'];
/** Headings that hold an email in some school systems and a plain login in others: read as the email when all of it is. */
const LOGIN = ['sis login id', 'login id', 'login', 'username', 'user name'];
/** What an administrator said a heading is, kept for the next file (heading, small letters → the column it is read as). */
export type Headings = Record<string, Key>;
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** A name's words in any order and case, so a sheet's "Park, Ada" matches "Ada Park". */
const nameWords = (n: string) => n.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ');

/** "Lopez, Ana", as school systems write it, is Ana Lopez. "Ana Lopez, Jr." is left alone. */
const plainName = (n: string) => {
	const m = /^([^,]+),\s*([^,]+)$/.exec(n);
	return m && !/^(jr|sr|i{2,3}|iv|md|phd|esq)\.?$/i.test(m[2].trim()) ? `${m[2].trim()} ${m[1].trim()}` : n;
};

/** A login column that is all emails, in a sheet with no email column, is the email. */
function loginEmails(rows: string[][]): string[][] {
	const first = rows.findIndex((r) => r.some((c) => c.trim()));
	if (first < 0) return rows;
	const head = rows[first].map(norm);
	const at = head.findIndex((h) => LOGIN.includes(h));
	const said = at < 0 ? [] : rows.slice(first + 1).map((r) => (r[at] ?? '').trim()).filter(Boolean);
	if (!said.length || head.some((h) => (COLUMNS[2].names as readonly string[]).includes(h)) || !said.every(isEmailAddress)) return rows;
	return rows.map((r, i) => (i === first ? r.map((c, j) => (j === at ? COLUMNS[2].label : c)) : r));
}

/** A sheet with First Name and Last Name in place of one name: put together under "Student name", as the Borrowers sheet
 *  does. Any other sheet is as it was. */
export function joinNames(rows: string[][]): string[][] {
	const first = rows.findIndex((r) => r.some((c) => c.trim()));
	if (first < 0) return rows;
	const head = rows[first].map(norm);
	const a = head.findIndex((h) => FIRST_NAME.includes(h));
	const b = head.findIndex((h) => LAST_NAME.includes(h));
	if (a < 0 || b < 0 || head.some((h) => (COLUMNS[1].names as readonly string[]).includes(h))) return rows;
	return rows.map((r, i) => (i < first ? r : r.map((c, j) => (j === a ? (i === first ? COLUMNS[1].label : [r[a], r[b] ?? ''].map((x) => x.trim()).filter(Boolean).join(' ')) : j === b ? '' : c))));
}

export interface HeaderCheck {
	/** Which column of the sheet holds each field. */
	at: Partial<Record<Key, number>>;
	missing: string[];
	ignored: string[];
	twice: string[];
	/** Two columns that could each be the Student ID: the file is refused, naming both. */
	idClash: string[];
	/** Columns read as an administrator said for an earlier file: “Sec” as Class. */
	asSaid?: string[];
}
/** Read a header row: where each field is, which needed ones are missing, which columns are ignored or given twice.
 *  `known`: headings an administrator said the meaning of. */
export function readHeader(row: string[], known: Headings = {}): HeaderCheck {
	const asSaid: string[] = [];
	const own = (n: string) => COLUMNS.find((c) => (c.names as readonly string[]).includes(n));
	const said = (n: string) => (own(n) ? undefined : COLUMNS.find((c) => c.key === known[n]));
	const classed = row.some((h) => (own(norm(h)) ?? said(norm(h)))?.key === 'class');
	const at: Partial<Record<Key, number>> = {};
	const ignored: string[] = [];
	const twice: string[] = [];
	const idClash: string[] = [];
	row.forEach((h, i) => {
		const n = norm(h);
		if (!n) return;
		const col = own(n) ?? said(n) ?? (!classed && ALSO_CLASS.includes(n) ? COLUMNS[0] : undefined);
		if (col && said(n)) asSaid.push(`“${h.trim()}” as ${col.label}`);
		if (!col) ignored.push(h.trim());
		else if (at[col.key] !== undefined) {
			if (col.key === 'student_id') idClash.push(...(idClash.length ? [] : [row[at.student_id!].trim()]), h.trim());
			else twice.push(h.trim());
		} else at[col.key] = i;
	});
	// A student ID says who somebody is as well as an email does, so a sheet with one needs no email column.
	return {
		at,
		missing: COLUMNS.filter((c) => c.required && at[c.key] === undefined && !(c.key === 'email' && at.student_id !== undefined)).map((c) => c.label),
		ignored, twice, idClash, ...(asSaid.length ? { asSaid } : {})
	};
}

export interface RosterRow {
	known?: number; line: number; class: string; name: string; email: string; instructor: string; term: string; studentId: string
}
/** Who a row is about: their email, or their student ID where the sheet has no email. */
const whoOf = (r: RosterRow) => r.email || r.studentId;
export interface Plan {
	header: HeaderCheck;
	rows: RosterRow[];
	problems: Array<{ line: number; message: string }>;
	/** Classes in the sheet: new or on file, each with how many students. */
	classes: Array<{ name: string; isNew: boolean; students: number; instructor: string; term: string }>;
	/** Students: already on file (by student ID, or by email), or to be added. */
	onFile: number;
	byId: number;
	toAdd: number;
	/** Students already in a class who are in it again (nothing changes for them). */
	already: number;
	/** Students found by student ID whose email or name in the sheet differs from what is on file: Import updates them. */
	changes: Array<{ line: number; borrowerId: number; name: string; email?: { from: string; to: string }; newName?: { from: string; to: string } }>;
	/** Classes whose instructor matches no staff account by name or email (Productions' instructor rule falls back). */
	noStaff: Array<{ instructor: string; class: string }>;
	/** Rows nobody is found for by ID or email, while somebody of that name is on file: Import asks who they are. */
	asks: Ask[];
	/** Students are matched by ID here, but this sheet has no ID column: it is matched by email. */
	byEmail?: boolean;
}
export interface Ask {
	line: number; name: string; people: Array<{ id: number; name: string; email: string; group: string }>; likely?: number
}

/** A roster as checked: its rows and their line numbers, each student ID cell already sealed. */
export interface Sheet {
	rows: string[][];
	numbers: number[];
	/** The header's columns that were dropped, so the check can still name them. */
	ignored?: string[];
	twice?: string[];
	idClash?: string[];
	asSaid?: string[];
}
export interface PlanOptions {
	/** Students are matched by ID, so every row needs one. A sheet with no ID column at all is matched by email instead,
	 *  and the check says so. */
	needId?: boolean;
	/** The person holding a (sealed) student ID, or null; with no finder, IDs match nobody. */
	find?: (id: string) => Promise<number | null>;
}
/** A student ID as the spreadsheet gives it, made one shape: the core's own rule, so a sheet's duplicate check and the
 *  stored key always agree. */
export const normId = normalizeStudentId;
const idOk = (v: string) => v.startsWith('#k:') || studentIdOk(v);

/** Read a roster file and keep only what Import needs: the columns it reads, each student ID sealed (with `seal`, the
 *  core's sealStudentId). Every other column is dropped (a "Notes" or an unread "SID" column may hold an ID), and a
 *  sheet whose header is refused keeps no rows at all, unless only the class is missing (then it is asked). A bad ID becomes "#bad" (the check says which line). */
export function sealSheet(text: string, seal: (id: string) => string | null, known: Headings = {}): Sheet {
	const file = parseCsvFull(text.replace(/^\uFEFF/, ''));
	const parsed = { rows: joinNames(loginEmails(file.rows)), numbers: file.numbers };
	const first = parsed.rows.findIndex((r) => r.some((c) => c.trim()));
	if (first < 0) return { rows: [], numbers: [] };
	const head = readHeader(parsed.rows[first], known);
	const kept = COLUMNS.filter((c) => head.at[c.key] !== undefined);
	const keep = kept.map((c) => head.at[c.key]!);
	// "Period" over a bare 3 is Period 3.
	const periods = head.at.class !== undefined && norm(parsed.rows[first][head.at.class]).endsWith('period') ? head.at.class : -1;
	const at = head.at.student_id;
	const extra = { ignored: head.ignored, twice: head.twice, idClash: head.idClash, asSaid: head.asSaid };
	// Under the names every later read knows, whatever the file calls them.
	const headerRow = kept.map((c) => c.label);
	if (head.missing.some((m) => m !== COLUMNS[0].label) || head.idClash.length) return { rows: [headerRow], numbers: [parsed.numbers[first] ?? first + 1], ...extra };
	const rows: string[][] = [];
	const numbers: number[] = [];
	parsed.rows.forEach((r, i) => {
		if (i < first || (i > first && !r.some((c) => c.trim()))) return;
		rows.push(
			i === first
				? headerRow
				: keep.map((k) => (k === at && (r[k] ?? '').trim() ? (seal(normId(r[k])) ?? '#bad') : k === periods && /^\s*\d{1,2}\s*$/.test(r[k] ?? '') ? `Period ${r[k].trim()}` : (r[k] ?? '')))
		);
		numbers.push(parsed.numbers[i] ?? i + 1);
	});
	return { rows, numbers, ...extra };
}

/** Check a roster spreadsheet against what is on file, without saving anything. */
export async function planRoster(db: PluginDb, input: string | Sheet, opts: PlanOptions = {}): Promise<Plan> {
	const file = typeof input === 'string' ? parseCsvFull(input.replace(/^\uFEFF/, '')) : input;
	const parsed = { rows: joinNames(loginEmails(file.rows)), numbers: file.numbers };
	// Each row with its line as the spreadsheet shows it (the parser counts lines, blank ones and quoted breaks too).
	const lineOf = new Map<string[], number>(parsed.rows.map((r, i) => [r, parsed.numbers[i] ?? i + 1]));
	const all = parsed.rows.filter((r) => r.some((c) => c.trim()));
	const header = readHeader(all[0] ?? []);
	if (typeof input !== 'string') {
		header.ignored = input.ignored ?? header.ignored;
		header.twice = input.twice ?? header.twice;
		header.idClash = input.idClash ?? header.idClash;
		header.asSaid = input.asSaid;
	}
	const needId = !!opts.needId && header.at.student_id !== undefined;
	const plan: Plan = { byEmail: !!opts.needId && !needId, header, rows: [], problems: [], classes: [], onFile: 0, byId: 0, toAdd: 0, already: 0, changes: [], noStaff: [], asks: [] };
	if (!all.length) {
		plan.problems.push({ line: 1, message: 'The file is empty. Download the template, fill it in, and choose it again.' });
		return plan;
	}
	if (header.missing.length || header.idClash.length) return plan;
	if (all.length - 1 > MAX_ROWS) {
		plan.problems.push({ line: MAX_ROWS + 2, message: `A roster can have up to ${MAX_ROWS} students at once. Split the file.` });
		return plan;
	}
	const cell = (r: string[], k: Key, max: number) => (header.at[k] === undefined ? '' : clean(r[header.at[k]!] ?? '', max));
	// The same student on two rows, the email on one of them only: it is theirs on both.
	const emailOfId = new Map<string, string>();
	for (const r of all.slice(1)) if (cell(r, 'student_id', 80)
		&& cell(r, 'email', 120)
		&& !emailOfId.has(cell(r, 'student_id', 80))) emailOfId.set(cell(r, 'student_id', 80), cell(r, 'email', 120).toLowerCase());
	const seen = new Map<string, number>();
	const idLine = new Map<string, { line: number; email: string }>();
	const emailLine = new Map<string, { line: number; id: string }>();
	for (const r of all.slice(1)) {
		const line = lineOf.get(r) ?? 0;
		const row: RosterRow = {
			line, class: cell(r, 'class', 80), name: plainName(cell(r, 'name', 120)),
			email: cell(r, 'email', 120).toLowerCase() || emailOfId.get(cell(r, 'student_id', 80)) || '', instructor: cell(r, 'instructor', 120),
			term: cell(r, 'term', 40), studentId: cell(r, 'student_id', 80)
		};
		const bad: string[] = [];
		if (!row.class) bad.push('no class');
		if (!row.name) bad.push('no student name');
		if (!row.email && !row.studentId) bad.push(needId || header.at.student_id === undefined ? 'no email' : 'no email or student ID');
		else if (row.email && !isEmailAddress(row.email)) bad.push(`“${row.email}” isn’t an email address`);
		if (row.studentId === '#bad' || (row.studentId && !idOk(row.studentId))) bad.push('its student ID isn’t 3 to 40 letters and digits');
		else if (!row.studentId && needId) bad.push('no student ID');
		const key = `${row.class.toLowerCase()}\u0001${whoOf(row)}`;
		if (!bad.length && seen.has(key)) bad.push(`the same student is in ${row.class} on line ${seen.get(key)} too`);
		// One ID is one person: the same ID with another email on another line is a mistake in the sheet.
		const prev = row.studentId ? idLine.get(row.studentId) : undefined;
		if (!bad.length && prev && prev.email !== row.email) bad.push(`its student ID is on line ${prev.line} too, with another email`);
		// And one email is one person: the same email with another ID on another line is a mistake too.
		const prevEmail = row.studentId && row.email ? emailLine.get(row.email) : undefined;
		if (!bad.length && prevEmail && prevEmail.id !== row.studentId) bad.push(`its email is on line ${prevEmail.line} too, with another student ID`);
		if (bad.length) {
			plan.problems.push({ line, message: `Line ${line}: ${bad.join('; ')}.` });
			continue;
		}
		seen.set(key, line);
		if (row.studentId && !idLine.has(row.studentId)) idLine.set(row.studentId, { line, email: row.email });
		if (row.studentId && row.email && !emailLine.has(row.email)) emailLine.set(row.email, { line, id: row.studentId });
		plan.rows.push(row);
	}
	// What is on file already: classes by name (any case), people by email.
	const classes = await db.all<{ id: number; name: string }>(`SELECT id, name FROM ${C}`);
	const byName = new Map(classes.map((c) => [c.name.toLowerCase(), c]));
	const emails = [...new Set(plan.rows.map((r) => r.email).filter(Boolean))];
	const known = new Map<string, number>();
	for (let i = 0; i < emails.length; i += 500) {
		const part = emails.slice(i, i + 500);
		for (const b of await db.all<{ id: number; email: string }>(
			`SELECT id, lower(email) AS email FROM borrowers WHERE lower(email) IN (${part.map(() => '?').join(', ')})`, ...part
		)) known.set(b.email, Number(b.id));
	}
	const byId = new Map<string, number>();
	if (opts.find) for (const id of [...new Set(plan.rows.map((r) => r.studentId).filter(Boolean))]) {
		const b = await opts.find(id);
		if (b) byId.set(id, b);
	}
	// A row whose ID matches nobody, while its email is someone on file who already has another ID: the import would
	// refuse it, so the check lists it as a problem now and it isn't counted in.
	if (opts.find) {
		const clash = plan.rows.filter((r) => r.studentId && !byId.has(r.studentId) && known.has(r.email));
		const withId = new Set<number>();
		for (const id of [...new Set(clash.map((r) => known.get(r.email)!))])
			if (await db.get(`SELECT 1 AS x FROM borrowers WHERE id = ? AND student_key IS NOT NULL`, id)) withId.add(id);
		const out = new Set(clash.filter((r) => withId.has(known.get(r.email)!)));
		for (const r of out) plan.problems.push({ line: r.line, message: `Line ${r.line}: ${r.email} is on file with another student ID.` });
		// No email, and nobody has the ID: the one person of that name already in the class is them.
		const unnamed = plan.rows.filter((r) => !r.email && !byId.has(r.studentId));
		if (unnamed.length) {
			const noId = new Map<string, number[]>();
			for (const b of await db.all<{ id: number; name: string }>(`SELECT id, name FROM borrowers WHERE student_key IS NULL`)) noId.set(
				nameWords(b.name), [...(noId.get(nameWords(b.name)) ?? []), Number(b.id)]
			);
			const inClass = new Set((await db.all<{ name: string; borrower_id: number }>(
				`SELECT c.name, m.borrower_id FROM ${M} m JOIN ${C} c ON c.id = m.class_id`
			)).map((m) => `${m.name.toLowerCase()}\u0001${m.borrower_id}`));
			// One person of that name, already in this very class, and one ID for the name in the sheet: it is them. That is
			// how IDs come back after the server started with a new key.
			for (const r of unnamed) {
				const same = noId.get(nameWords(r.name)) ?? [];
				const ids = new Set(plan.rows.filter((x) => nameWords(x.name) === nameWords(r.name)).map((x) => x.studentId));
				if (same.length === 1 && ids.size === 1 && inClass.has(`${r.class.toLowerCase()}\u0001${same[0]}`)) byId.set(r.studentId, same[0]);
			}
			for (const r of unnamed)
				if (byId.has(r.studentId)) r.known = byId.get(r.studentId);
		}
		// A row whose ID finds one person while its email is another's: a pasted-wrong ID, most likely. Neither person
		// is guessed at; the row is left out and both names are said.
		const people = new Map<number, { name: string; email: string }>();
		for (const id of [...new Set(byId.values())]) {
			const b = await db.get<{ name: string; email: string }>(`SELECT name, email FROM borrowers WHERE id = ?`, id);
			if (b) people.set(id, { name: b.name, email: b.email });
		}
		const nameOf = async (id: number) => people.get(id)?.name ?? (await db.get<{ name: string }>(`SELECT name FROM borrowers WHERE id = ?`, id))?.name ?? 'someone else';
		const changed = new Set<number>();
		for (const r of plan.rows) {
			const viaId = r.studentId ? byId.get(r.studentId) : undefined;
			if (!viaId) continue;
			const viaEmail = known.get(r.email);
			if (viaEmail !== undefined && viaEmail !== viaId) {
				out.add(r);
				plan.problems.push({ line: r.line, message: `Line ${r.line}: that student ID is ${await nameOf(viaId)}’s, and the email is ${await nameOf(viaEmail)}’s.` });
				continue;
			}
			// Found by ID with another email (or name) in the sheet: the school's sheet is newer, so Import updates them.
			const had = people.get(viaId);
			if (!had || changed.has(viaId)) continue;
			const email = r.email && had.email.toLowerCase() !== r.email ? { from: had.email, to: r.email } : undefined;
			// "Park, Ada" is the same name as "Ada Park": only other words count as a new name.
			const newName = nameWords(had.name) !== nameWords(r.name) ? { from: had.name, to: r.name } : undefined;
			if (email || newName) {
				changed.add(viaId);
				plan.changes.push({ line: r.line, borrowerId: viaId, name: had.name, ...(email ? { email } : {}), ...(newName ? { newName } : {}) });
			}
		}
		if (out.size) {
			plan.rows = plan.rows.filter((r) => !out.has(r));
			plan.problems.sort((a, b) => a.line - b.line);
		}
	}
	// Nobody has the row's ID or email, but somebody of that name is on file (added by hand at the counter, say): Import
	// asks if it is them, so nobody is added twice without a word. Someone with an ID of their own is another person.
	const strangers = plan.rows.filter((r) => !(r.studentId && byId.has(r.studentId)) && !known.has(r.email));
	if (strangers.length) {
		const named = new Map<string, Array<{ id: number; name: string; email: string; group: string; hasId: boolean }>>();
		for (const b of await db.all<{ id: number; name: string; email: string; group_name: string; has_id: number }>(
			`SELECT id, name, email, group_name, CASE WHEN student_key IS NULL THEN 0 ELSE 1 END AS has_id FROM borrowers ORDER BY id`
		)) {
			const k = nameWords(b.name);
			named.set(k, [...(named.get(k) ?? []), { id: Number(b.id), name: b.name, email: b.email, group: b.group_name, hasId: !!Number(b.has_id) }]);
		}
		// Someone this very file finds by ID or email is spoken for.
		const found = new Set([...byId.values(), ...known.values()]);
		const asked = new Set<string>();
		for (const r of strangers) {
			if (asked.has(whoOf(r))) continue;
			asked.add(whoOf(r));
			const could = (named.get(nameWords(r.name)) ?? []).filter((b) => !(b.hasId && r.studentId) && !found.has(b.id));
			if (!could.length) continue;
			const namesakes = new Set(strangers.filter((x) => nameWords(x.name) === nameWords(r.name)).map(whoOf));
			const likely = could.length === 1 && namesakes.size === 1 && !could[0].email ? could[0].id : undefined;
			plan.asks.push({ line: r.line, name: r.name, people: could.map(({ hasId: _hasId, ...b }) => b), likely });
		}
	}
	const waiting = new Set(plan.asks.map((a) => whoOf(plan.rows.find((r) => r.line === a.line)!)));
	const members = new Set((await db.all<{ class_id: number; borrower_id: number }>(`SELECT class_id, borrower_id FROM ${M}`)).map((m) => `${m.class_id}:${m.borrower_id}`));
	const people = new Set<string>();
	const per = new Map<string, { name: string; isNew: boolean; students: number; instructor: string; term: string }>();
	for (const r of plan.rows) {
		const c = byName.get(r.class.toLowerCase());
		const k = r.class.toLowerCase();
		const p = per.get(k) ?? { name: c?.name ?? r.class, isNew: !c, students: 0, instructor: r.instructor, term: r.term };
		p.students++;
		if (!p.instructor && r.instructor) p.instructor = r.instructor;
		if (!p.term && r.term) p.term = r.term;
		per.set(k, p);
		const viaId = r.studentId ? byId.get(r.studentId) : undefined;
		const bid = viaId ?? known.get(r.email);
		if (c && bid && members.has(`${c.id}:${bid}`)) plan.already++;
		const who = r.studentId || r.email;
		if (!people.has(who)) {
			people.add(who);
			if (viaId) plan.byId++;
			if (!waiting.has(who) && !waiting.has(whoOf(r))) { if (bid) plan.onFile++; else plan.toAdd++; }
		}
	}
	plan.classes = [...per.values()].sort((a, b) => a.name.localeCompare(b.name));
	// An instructor is matched to a staff account by name or email (as Productions does); one that matches nobody is
	// said now, not when a production for that class goes to everyone who approves.
	for (const c of plan.classes) {
		if (!c.instructor) continue;
		const st = await db.get(`SELECT 1 AS x FROM staff WHERE removed_at IS NULL AND (lower(name) = lower(?) OR lower(email) = lower(?))`, c.instructor, c.instructor);
		if (!st) plan.noStaff.push({ instructor: c.instructor, class: c.name });
	}
	return plan;
}

export const answerable = (a: Ask, said: string) => said === 'new' || a.people.some((x) => String(x.id) === said);
/** The answers to a plan's questions ("same person?"), put on its rows: a person's id, or "new". Gives back the names still
 *  without one (nothing is guessed at Import). */
export function answerAsks(plan: Plan, answer: (line: number) => string): string[] {
	const left: string[] = [];
	for (const a of plan.asks) {
		const said = answer(a.line);
		const them = a.people.find((x) => String(x.id) === said);
		if (!answerable(a, said)) {
			left.push(a.name);
			continue;
		}
		const who = whoOf(plan.rows.find((r) => r.line === a.line)!);
		if (them) for (const r of plan.rows) if (whoOf(r) === who) r.known = them.id;
	}
	plan.asks = plan.asks.filter((a) => !answerable(a, answer(a.line)));
	return left;
}

/** Save a checked roster: classes made or updated, students found or added, each put in their class. */
export async function applyRoster(ctx: HookContext, plan: Plan): Promise<{
	classes: number; added: number; joined: number; grouped: number; ids: number; updated: number;
	failed: Array<{ line: number; message: string }>
}> {
	const out = { classes: 0, added: 0, joined: 0, grouped: 0, ids: 0, updated: 0, failed: [] as Array<{ line: number; message: string }> };
	// Students found by ID whose email or name changed: the sheet is the school's newer word, so they are updated
	// (an email someone else on file uses is left as it was, and said).
	for (const c of plan.changes ?? []) {
		const want = { ...(c.email ? { email: c.email.to } : {}), ...(c.newName ? { name: c.newName.to } : {}) };
		let u = await ctx.core.updateBorrower(c.borrowerId, want);
		if (!u.ok && u.field === 'email' && c.newName) u = await ctx.core.updateBorrower(c.borrowerId, { name: c.newName.to });
		if (u.ok && u.changed.length) out.updated++;
		if (!u.ok && u.field !== 'email') out.failed.push({ line: c.line, message: `Line ${c.line}: ${c.name} isn’t updated: ${u.message}` });
		else if (c.email && (!u.ok || !u.changed.includes('email'))) out.failed.push({
			line: c.line, message: `Line ${c.line}: ${c.name}’s email stays ${c.email.from}, because ${c.email.to} is someone else’s.`
		});
	}
	const now = ctx.now.toISOString();
	const groupFromClass = ctx.settings.groupFromClass !== false;
	const ids = new Map<string, number>();
	for (const c of plan.classes) {
		const had = await ctx.db.get<{ id: number }>(`SELECT id FROM ${C} WHERE lower(name) = lower(?)`, c.name);
		if (had) {
			// A roster names its instructor and term: kept when the sheet leaves them blank.
			await ctx.db.run(
				`UPDATE ${C} SET instructor = CASE WHEN ? <> '' THEN ? ELSE instructor END, term = CASE WHEN ? <> '' THEN ? ELSE term END WHERE id = ?`,
				c.instructor, c.instructor, c.term, c.term, had.id
			);
			ids.set(c.name.toLowerCase(), Number(had.id));
		} else {
			const r = await ctx.db.run(`INSERT INTO ${C} (name, instructor, term, created_at) VALUES (?, ?, ?, ?)`, c.name, c.instructor, c.term, now);
			ids.set(c.name.toLowerCase(), Number(r.lastInsertRowid));
			out.classes++;
		}
	}
	// A student in several classes takes the last one in the file as their group, set once (so importing again changes nothing).
	const nameOf = (c: string) => plan.classes.find((x) => x.name.toLowerCase() === c.toLowerCase())?.name ?? c;
	const lastClass = new Map<string, string>();
	for (const r of plan.rows) lastClass.set(whoOf(r), nameOf(r.class));
	const grouped = new Set<string>();
	// A question nobody answered adds nobody.
	const open = new Map(plan.asks.map((a) => [whoOf(plan.rows.find((r) => r.line === a.line)!), a]));
	for (const r of plan.rows) {
		if (open.has(whoOf(r))) {
			out.failed.push({ line: r.line, message: `Line ${r.line}: say whether ${r.name} is the person already here or someone new.` });
			continue;
		}
		const classId = ids.get(r.class.toLowerCase());
		if (!classId) continue;
		const className = lastClass.get(whoOf(r))!;
		// The student ID decides who this is; without one on file, the email does, and the person gets the ID.
		const viaId = r.studentId ? await ctx.core.findByStudentId(r.studentId) : null;
		const b = viaId || r.known
			? { ok: true as const, id: viaId?.id ?? r.known!, created: false }
			: await ctx.core.findOrCreateBorrower({ name: r.name, email: r.email, ...(r.email ? {} : { studentId: r.studentId }), group: groupFromClass ? className : undefined });
		if (!b.ok) {
			out.failed.push({ line: r.line, message: `Line ${r.line}: ${b.message}` });
			continue;
		}
		if (b.created) out.added++;
		if (b.created && !r.email) out.ids++;
		else if (r.studentId && !viaId) {
			const other = await ctx.db.get<{ x: number }>(`SELECT 1 AS x FROM borrowers WHERE id = ? AND student_key IS NOT NULL`, b.id);
			if (other) {
				out.failed.push({ line: r.line, message: `Line ${r.line}: ${r.email} is on file with another student ID.` });
				continue;
			}
			const set = await ctx.core.setStudentId(b.id, r.studentId);
			if (!set.ok) {
				out.failed.push({ line: r.line, message: `Line ${r.line}: ${set.message}` });
				continue;
			}
			out.ids++;
		}
		// Said to be someone on file who was found by neither: they get this row's email.
		if (r.known && r.email && !viaId) {
			const u = await ctx.core.updateBorrower(b.id, { email: r.email });
			if (u.ok && u.changed.includes('email')) out.updated++;
		}
		if (!b.created && groupFromClass && !grouped.has(whoOf(r))) {
			grouped.add(whoOf(r));
			const g = await ctx.core.updateBorrower(b.id, { group: className });
			if (g.ok && g.changed.includes('group')) out.grouped++;
		}
		const j = await ctx.db.run(`INSERT INTO ${M} (class_id, borrower_id, student_id, added_at) VALUES (?, ?, '', ?) ON CONFLICT (class_id, borrower_id) DO NOTHING`, classId, b.id, now);
		if (j.changes) out.joined++;
	}
	await ctx.core.audit('roster_imported', 'plugin', null, { classes: plan.classes.length, rows: plan.rows.length, added: out.added });
	return out;
}
