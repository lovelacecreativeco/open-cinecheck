// The page where a class list is checked before it is brought in.
import type { Block, PageContext } from '../../lib/plugin-api.ts';
import { day, intOf, lw, notice, toDay, when } from '../kit.ts';
import { C, M, COLUMNS, type HeaderCheck, type Plan, type Sheet, type PlanOptions, planRoster } from './plan.ts';

export const ID = 'rosters';
export const D = 'p_rosters_drafts';

/** "Read it as": a heading the roster doesn't know, and what it is. What was under it isn't kept (it may be anybody's
 *  ID, readable), so the file is chosen again; the answer is remembered for the next one. */
function matchForm(h: HeaderCheck): Block[] {
	const open = COLUMNS.filter((c) => h.at[c.key] === undefined);
	const ask = h.ignored.slice(0, 20);
	if (!ask.length || !open.length) return [];
	return [{ type: 'section', title: h.missing.length === 1 && h.missing[0] === COLUMNS[0].label ? 'Or say what a column is' : 'Say what a column is', id: 'match', blocks: [
		{ type: 'text', text: 'Choose the file again with your answer: a column it doesn’t know may hold anything, so nothing from it is kept. The answer is remembered for your next file.' },
		{ type: 'form', action: 'match', submit: 'Check the roster', fields: [
			...ask.flatMap((name, i) => [
				{ name: `head_${i}`, label: 'Column', type: 'hidden' as const, value: name },
				{ name: `as_${i}`, label: `Read “${name}” as`, type: 'select' as const, value: '', options: [{ value: '', label: 'Leave it out' }, ...open.map((c) => ({ value: c.key, label: c.label }))] }
			]),
			{ name: 'file', label: 'The same file again', type: 'file', accept: '.csv,text/csv' },
			{ name: 'text', label: 'Or paste the same rows', type: 'textarea' }
		] }
	] }];
}

function planBlocks(plan: Plan, token: string, instructorApproves = false): Block[] {
	const blocks: Block[] = [];
	const h = plan.header;
	if (h.idClash.length) {
		blocks.push({
			type: 'notice', tone: 'error', title: 'Two columns could be the Student ID',
			text: `${h.idClash.map((n) => `“${n}”`).join(' and ')} could each hold the student ID. Remove or rename one of them and check the file again. Nothing was imported.`
		});
		return blocks;
	}
	if (h.missing.length === 1 && h.missing[0] === COLUMNS[0].label) {
		// Everything else is there: a list of one class, most likely, with its name on the file and not in it.
		blocks.push({ type: 'section', title: 'Which class is this list?', id: 'check', blocks: [
			{ type: 'text', text: 'The file has no Class column. If it is one class, name it here and everyone in the file goes in it.' },
			{
				type: 'form', action: 'nameClass', submit: 'Check the roster',
				fields: [
					{ name: 'draft', label: 'Roster', type: 'hidden', value: token },
					{ name: 'class', label: 'Class', type: 'text', max: 200, required: true, hint: 'As it should show here, like Video Production 1. A class already here is added to.' }
				]
			},
			...matchForm(h)
		] });
		return blocks;
	}
	if (h.missing.length) {
		blocks.push({
			type: 'notice', tone: 'error', title: 'The header row is missing columns',
			text: `The first row must name these columns: ${h.missing.map((m) => (m === 'Student email' ? 'Student email (or Student ID)' : m)).join(', ')}. Nothing was imported.`,
			items: [
				`Columns it reads: ${COLUMNS.map((c) => `${c.label}${c.required || h.missing.includes(c.label) ? '' : ' (optional)'}`).join(', ')}.`,
				...(h.ignored.length ? [`Columns it doesn’t know: ${h.ignored.join(', ')}.`] : [])
			]
		});
		blocks.push(...matchForm(h));
		return blocks;
	}
	const ok = plan.rows.length;
	blocks.push({
		type: 'section',
		title: 'Check the roster before importing',
		id: 'check',
		blocks: [
			{
				type: 'stats',
				items: [
					{ label: 'Classes', value: plan.classes.length, hint: `${plan.classes.filter((c) => c.isNew).length} new` },
					{
						label: 'Matched by ID or email', value: plan.onFile,
						hint: plan.onFile === 0 ? 'none yet' : plan.byId ? `${plan.byId} by student ID, ${plan.onFile - plan.byId} by email` : 'all by email'
					},
					{ label: 'To add', value: plan.toAdd, hint: plan.asks.length ? `new people, and ${plan.asks.length} to say below` : 'new people' },
					{ label: 'Rows with problems', value: plan.problems.length, hint: plan.problems.length ? 'left out' : 'none' }
				]
			},
			...(h.ignored.length || h.twice.length
				? [notice(
					'info', 'Some columns are ignored',
					[h.ignored.length ? `Not read: ${h.ignored.join(', ')}.` : '', h.twice.length ? `Given twice (the first one is read): ${h.twice.join(', ')}.` : ''].filter(Boolean).join(' ')
				)]
				: []),
			...(h.asSaid?.length
				? [notice('info', 'Read as you said before', `${h.asSaid.join(', ')}.`), { type: 'form' as const, action: 'forget', submit: 'Stop reading them this way', tone: 'quiet' as const, fields: [] }]
				: []),
			...(plan.byEmail
				? [notice('info', 'No Student ID column, so these are matched by email', 'That works. With IDs in the file, a student whose email changes later is still known as the same person.')]
				: []),
			...(plan.problems.length
				? [{
					type: 'notice' as const, tone: 'warn' as const,
					title: `${plan.problems.length} ${plan.problems.length === 1 ? 'row is' : 'rows are'} left out`,
					text: `Fix ${plan.problems.length === 1 ? 'it' : 'them'} in the spreadsheet and import it again; the rest can go in now.`,
					items: plan.problems.slice(0, 50).map((p) => p.message).concat(plan.problems.length > 50 ? [`And ${plan.problems.length - 50} more.`] : [])
				}]
				: []),
			...(plan.changes.length ? [changesNotice(plan)] : []),
			...(instructorApproves && plan.noStaff.length ? [noStaffNotice(plan.noStaff)] : []),
			...(plan.asks.length
				? [notice(
					'info',
					plan.asks.length === 1 ? `${plan.asks[0].name} is already here. The same person?` : `${plan.asks.length} names are already here. The same people?`,
					`Say so ${ok ? 'beside Import' : 'below'}. The same person gets the email, student ID and class from this file; someone new is added.`
				)]
				: []),
			{
				type: 'table', caption: 'Classes in this file', columns: ['Class', 'Instructor', 'Term', 'Students', 'On file'], tags: [0],
				empty: 'No rows can be imported.',
				rows: plan.classes.map((c) =>
					({ cells: [c.name, c.instructor || '—', c.term || '—', c.students, c.isNew ? { text: 'New class', tone: 'info' as const } : { text: 'On file: updated', tone: 'ok' as const }] }))
			},
			...(ok ? [{ type: 'form' as const, action: 'import', submit: `Import ${ok} ${ok === 1 ? 'row' : 'rows'}`, fields: [
				{ name: 'draft', label: 'Roster', type: 'hidden' as const, value: token },
				...plan.asks.map((a) => ({
					name: `who_${a.line}`, label: `${a.name} (line ${a.line})`, type: 'select' as const, required: true, value: a.likely ?? '',
					options: [
						...a.people.map((x) => ({ value: x.id, label: `Same person: ${[x.name, x.email || 'no email yet', x.group].filter(Boolean).join(', ')}` })),
						{ value: 'new', label: 'Someone new with the same name' }
					]
				}))
			] }] : []),
			{ type: 'links' as const, style: 'plain' as const, items: [{ label: 'Start again with another file', href: `/p/${ID}#import` }] }
		]
	});
	return blocks;
}

/** Students found by their ID whose email or name in the sheet is new: Import updates them. */
function changesNotice(plan: Plan): Block {
	const emails = plan.changes.filter((c) => c.email).length;
	const names = plan.changes.filter((c) => c.newName).length;
	const title = [emails ? `${emails} ${emails === 1 ? 'email' : 'emails'} changed` : '', names ? `${names} ${names === 1 ? 'name' : 'names'} changed` : ''].filter(Boolean).join(', ');
	const items = plan.changes.slice(0, 50).map((c) =>
		[c.email ? `${c.name}: ${c.email.from || 'no email'} → ${c.email.to}` : '', c.newName ? `${c.newName.from} → ${c.newName.to}` : ''].filter(Boolean).join('; ') + ` (line ${c.line})`);
	if (plan.changes.length > 50) items.push(`And ${plan.changes.length - 50} more.`);
	return { type: 'notice', tone: 'info', title, text: 'Found by student ID with a new email or name in this file. Import updates them, so reminders go to the new address.', items };
}

/** With Productions set so the class's instructor approves: instructors no staff account matches. */
function noStaffNotice(list: Plan['noStaff']): Block {
	return {
		type: 'notice', tone: 'warn', title: `Instructors with no staff account: ${list.length}`,
		text: 'Productions for these classes go to everyone who can approve productions, not the instructor. Add a staff account with the instructor’s name or email (Settings → People), or write the name in the roster as it is on their account.',
		items: list.slice(0, 50).map((n) => `${n.instructor} (${n.class})`)
	};
}

/** With Productions' instructor rule on, a class whose instructor no staff account matches. */
async function instructorUnmatched(ctx: PageContext, c: { instructor: string }): Promise<boolean> {
	if (!c.instructor || (await ctx.core.use<boolean>('productions', 'instructorApproves')) !== true) return false;
	return !(await ctx.db.get(`SELECT 1 AS x FROM staff WHERE removed_at IS NULL AND (lower(name) = lower(?) OR lower(email) = lower(?))`, c.instructor, c.instructor));
}

export async function page(ctx: PageContext) {
	const staffWord = ctx.terms.borrowers || 'Students';
	const classId = intOf(ctx.url.searchParams, 'class');
	if (classId) {
		const c = await ctx.db.get<{ id: number; name: string; instructor: string; term: string }>(`SELECT id, name, instructor, term FROM ${C} WHERE id = ?`, classId);
		if (!c) return {
			title: 'Class rosters',
			blocks: [notice('warn', 'That class isn’t on file', 'It may have been removed.'), { type: 'links' as const, items: [{ label: 'All classes', href: `/p/${ID}` }] }]
		};
		const people = await ctx.db.all<{ id: number; name: string; email: string; group_name: string; student_hint: string; has_id: number; out: number }>(
			`SELECT b.id, b.name, b.email, b.group_name, b.student_hint, CASE WHEN b.student_key IS NULL THEN 0 ELSE 1 END AS has_id,
			   (SELECT count(*) FROM assignments a JOIN bookings k ON k.id = a.booking_id WHERE k.borrower_id = b.id AND a.in_at IS NULL) AS out
			 FROM ${M} m JOIN borrowers b ON b.id = m.borrower_id WHERE m.class_id = ? ORDER BY lower(b.name)`,
			c.id
		);
		// With Training and certifications: who holds what, and one form to grant one to the whole class (until the end
		// of the class's term, with Semesters). Without it, neither shows.
		const certs = await ctx.core.use<Array<{ id: number; name: string }>>('certifications', 'list');
		const held = certs ? ((await ctx.core.use<Record<number, string[]>>('certifications', 'held', { borrowerIds: people.map((p) => p.id) })) ?? {}) : null;
		const term = certs?.length && c.term ? await ctx.core.use<{ name: string; lastDay: string }>('semesters', 'termNamed', { name: c.term }) : null;
		const grantForm = certs?.length && people.length
			? [{ type: 'form' as const, id: 'grant', title: 'Grant a certification to the whole class', action: 'grantClass', submit: `Grant it to all ${people.length}`, fields: [
					{ name: 'class', label: 'Class', type: 'hidden' as const, value: c.id },
					{ name: 'cert', label: 'Certification', type: 'select' as const, required: true, options: certs.map((x) => ({ value: x.id, label: x.name })) },
					{ name: 'on', label: 'Granted on', type: 'date' as const, required: true, value: toDay(ctx.now, ctx.zone), hint: 'The day of the training. Anyone who already holds it is skipped.' },
					...(term
						? [{ name: 'term', label: `Valid until the end of ${term.name} (${day(term.lastDay + 'T12:00:00Z', 'UTC')})`, type: 'checkbox' as const, hint: 'Instead of its usual expiry.' }]
						: [])
				] }]
			: certs && !certs.length ? [{ type: 'text' as const, muted: true, text: 'To grant a certification to the whole class, add one under Training and certifications first.' }] : [];
		return {
			title: c.name,
			intro: [
				c.instructor && `Instructor: ${c.instructor}`, c.term && `Term: ${c.term}`,
				`${people.length} ${people.length === 1 ? lw(ctx.terms.borrower, 'student') : lw(ctx.terms.borrowers, 'students')}`
			].filter(Boolean).join(' • '),
			blocks: [
				...(await instructorUnmatched(ctx, c) ? [noStaffNotice([{ instructor: c.instructor, class: c.name }])] : []),
				{
					type: 'links' as const, style: 'plain' as const,
					items: [{ label: 'All classes', href: `/p/${ID}` }, { label: 'Download this roster (CSV)', href: `/p/${ID}/files/roster.csv?class=${c.id}` }]
				},
				{
					type: 'table' as const,
					caption: `${staffWord} in ${c.name}`,
					people: [0], columns: ['Name', 'Student ID', 'Gear out', ...(held ? ['Certifications'] : [])],
					empty: 'Nobody yet. Import a roster with this class in it.',
					rows: people.map((p) =>
						({
							cells: [
								{ text: p.name, href: `/borrowers/${p.id}`, note: p.email },
								p.student_hint ? `•••• ${p.student_hint}` : Number(p.has_id) ? 'On file' : '—',
								Number(p.out) ? { text: `${p.out} out`, tone: 'warn' as const } : 'None',
								...(held ? [held[p.id]?.join(', ') || 'None'] : [])
							],
							actions: ctx.staffRole === 'admin'
								? [{
									label: 'Remove', action: 'removeMember', values: { class: c.id, borrower: p.id }, name: `Remove ${p.name} from ${c.name}`,
									confirm: `${p.name} leaves ${c.name}. They stay on file with their bookings.`
								}]
								: []
						}))
				},
				...grantForm,
				...(ctx.staffRole === 'admin'
					? [{
						type: 'form' as const, action: 'removeClass', submit: 'Remove this class', tone: 'danger' as const,
						fields: [
							{ name: 'class', label: 'Class', type: 'hidden' as const, value: c.id },
							{ name: 'sure', label: `Yes, remove ${c.name}. Its ${lw(ctx.terms.borrowers, 'students')} stay on file.`, type: 'checkbox' as const, required: true }
						]
					}]
					: [])
			]
		};
	}
	const draft = ctx.staffRole === 'admin' ? (ctx.url.searchParams.get('check') ?? '').replace(/[^a-f0-9]/g, '').slice(0, 40) : '';
	const pre: Block[] = [];
	if (draft) {
		const d = await ctx.db.get<{ text: string }>(`SELECT text FROM ${D} WHERE token = ?`, draft);
		// An imported check is kept, emptied, until the day's cleanup: the page after Import shows its answer, not "expired".
		if (d?.text) pre.push(...planBlocks(await planRoster(ctx.db, sheetOf(d.text), planOpts(ctx)), draft, (await ctx.core.use<boolean>('productions', 'instructorApproves')) === true));
		else if (!d) pre.push(notice('warn', 'That check has expired', 'Choose the roster file again below.'));
	}
	const classes = await ctx.db.all<{ id: number; name: string; instructor: string; term: string; n: number; created_at: string }>(
		`SELECT c.id, c.name, c.instructor, c.term, c.created_at, (SELECT count(*) FROM ${M} m WHERE m.class_id = c.id) AS n FROM ${C} c ORDER BY lower(c.term) DESC, lower(c.name)`
	);
	const blocks: Block[] = [...pre];
	blocks.push({
		type: 'table', caption: 'Classes',
		columns: ['Class', 'Instructor', 'Term', lw(ctx.terms.borrowers, 'students').replace(/^./, (x) => x.toUpperCase()), 'Added'], tags: [0],
		empty: 'No classes yet. Import a roster below.',
		rows: classes.map((c) => ({ cells: [{ text: c.name, href: `/p/${ID}?class=${c.id}` }, c.instructor || '—', c.term || '—', Number(c.n), when(c.created_at, ctx.zone)] }))
	});
	if (ctx.staffRole === 'admin') {
		blocks.push({
			type: 'section',
			title: 'Import a roster',
			id: 'import',
			note: 'A spreadsheet saved as CSV, one row per student in a class. Nothing is saved until you check it and press Import.',
			blocks: [
				{
					type: 'text',
					text: `Columns: ${COLUMNS.map((c) => `${c.label}${c.required ? '' : ' (optional)'}`).join(', ')}. The header row names them; First name and Last name are read as the name, Section or Period as the class, and other columns are ignored. A file with no class column is asked for its class. Each student needs an email or a Student ID.${ctx.settings.matchBy !== 'email' ? ' If the file has IDs, they tie each person to their classes: an ID is kept scrambled, only the end of it shows, and a row with one needs no email (but can’t be sent reminders).' : ''} A student in two classes is on two rows. ${ctx.settings.groupFromClass !== false ? `Each ${lw(ctx.terms.borrower, 'student')}’s group becomes their class.` : ''}`
				},
				{ type: 'links', style: 'plain', items: [{ label: 'Download the template (CSV)', href: `/p/${ID}/files/template.csv` }] },
				{
					type: 'form', action: 'check', submit: 'Check the roster',
					fields: [
						{ name: 'file', label: 'Roster file (CSV)', type: 'file', accept: '.csv,text/csv', hint: 'Or paste it below.' },
						{ name: 'text', label: 'Or paste the roster', type: 'textarea', hint: 'Copied from a spreadsheet, header row first.' }
					]
				}
			]
		});
	}
	return { title: 'Class rosters', intro: `Classes and who is in each, from your school’s rosters.`, blocks };
}

/** How this program matches students, from the settings: by student ID (every row needs one) or by email. */
export const planOpts = (ctx: Pick<PageContext, 'settings' | 'core'>): PlanOptions => ({ needId: ctx.settings.matchBy !== 'email', find: async (id) => (await ctx.core.findByStudentId(id))?.id ?? null });
/** A kept check: the sealed sheet (or, from before IDs were sealed, the file's text). */
export const sheetOf = (text: string): string | Sheet => {
	if (!text.startsWith('{')) return text;
	try {
		const j = JSON.parse(text) as Sheet & { v?: number };
		return Array.isArray(j.rows) && Array.isArray(j.numbers) ? { rows: j.rows, numbers: j.numbers, ignored: j.ignored, twice: j.twice, idClash: j.idClash, asSaid: j.asSaid } : text;
	} catch {
		return text;
	}
};
